package com.cabin.orchestrator.devices;

import com.cabin.orchestrator.devices.adapter.ProtocolAdapter;
import com.cabin.orchestrator.devices.model.*;
import com.cabin.orchestrator.integrations.zigbee.Zigbee2MqttAdapter;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.signalquality.SignalQualityRegistry;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Covers the 2026-08-08 checkin-status tiering: "offline" was misleading
 * users because it fired the instant one poll interval was missed, with no
 * distinction between "hasn't reported yet" and "actually unreachable."
 * See DeviceHealthMonitor's class comment for the full design.
 */
class DeviceHealthMonitorTest {

    private static final Duration THRESHOLD = Duration.ofMinutes(15); // STALE_HA
    private static final Duration MISSED = THRESHOLD.multipliedBy(3);

    // ── Pure classification ────────────────────────────────────────────────

    @Test
    void classifyReturnsNotConfiguredWhenDisabledRegardlessOfTiming() {
        assertEquals(CheckinStatus.NOT_CONFIGURED,
            DeviceHealthMonitor.classify(Duration.ofDays(1), THRESHOLD, MISSED, false));
    }

    @Test
    void classifyReturnsOnScheduleWithinThreshold() {
        assertEquals(CheckinStatus.ON_SCHEDULE,
            DeviceHealthMonitor.classify(Duration.ofMinutes(5), THRESHOLD, MISSED, true));
    }

    @Test
    void classifyReturnsLatePastThresholdButWithinMissedMultiple() {
        assertEquals(CheckinStatus.LATE,
            DeviceHealthMonitor.classify(Duration.ofMinutes(20), THRESHOLD, MISSED, true));
    }

    @Test
    void classifyReturnsMissedPastTheGraceMultiple() {
        assertEquals(CheckinStatus.MISSED,
            DeviceHealthMonitor.classify(Duration.ofMinutes(46), THRESHOLD, MISSED, true));
    }

    // ── Full cycle behavior ────────────────────────────────────────────────

    /** Controllable stand-in for HomeAssistantAdapter — no real HTTP call. */
    private static class FakeHaAdapter implements ProtocolAdapter {
        boolean respond = false;
        String respondState = "ONLINE";

        @Override public String adapterType() { return "ha_rest"; }

        @Override public Optional<DeviceStatus> fetchState(DeviceDescriptor d) {
            if (!respond) return Optional.empty();
            return Optional.of(new DeviceStatus(
                d.deviceId(), d.type(), d.name(), respondState, Instant.now(), Map.of(), d.location()));
        }

        @Override public boolean sendCommand(DeviceDescriptor d, String c, Object p) { return true; }
    }

    private DeviceHealthMonitor monitorWith(DeviceRegistry registry) {
        Zigbee2MqttAdapter z2m = new Zigbee2MqttAdapter(registry, new EventPublisher(), new SignalQualityRegistry());
        return new DeviceHealthMonitor(registry, z2m);
    }

    private DeviceHealthMonitor monitorWith(DeviceRegistry registry, DeviceEventLookup eventLookup) {
        Zigbee2MqttAdapter z2m = new Zigbee2MqttAdapter(registry, new EventPublisher(), new SignalQualityRegistry());
        return new DeviceHealthMonitor(registry, z2m, eventLookup);
    }

    private DeviceDescriptor haDescriptor(String id, boolean enabled) {
        return new DeviceDescriptor(id, "Test HA Lock", DeviceType.LOCK,
            Set.of(DeviceCapability.COMMAND), "ha_rest", "lock.test", enabled, "cabin");
    }

    @Test
    void disabledDeviceIsNotConfiguredAndNeverFlipsToOffline() {
        FakeHaAdapter ha = new FakeHaAdapter();
        DeviceRegistry registry = new DeviceRegistry(java.util.List.of(ha));
        registry.registerDescriptor(haDescriptor("dev-1", false));
        registry.update(new DeviceStatus("dev-1", DeviceType.LOCK, "Test HA Lock", "UNKNOWN",
            Instant.now().minus(Duration.ofDays(2)), Map.of(), "cabin"));

        DeviceHealthMonitor monitor = monitorWith(registry);
        monitor.checkHealth();

        assertEquals(CheckinStatus.NOT_CONFIGURED, monitor.getCheckinStatuses().get("dev-1"));
        assertEquals("UNKNOWN", registry.get("dev-1").state());
    }

    @Test
    void enabledCandidateSaveImmediatelyReplacesCachedNotConfiguredStatus() {
        DeviceRegistry registry = new DeviceRegistry(java.util.List.of());
        registry.registerCandidate(new DeviceDescriptor(
            "candidate-enable", "Leak sensor", DeviceType.WATER_LEAK_SENSOR,
            Set.of(DeviceCapability.TELEMETRY, DeviceCapability.ALARM),
            "mqtt", "zigbee2mqtt/leak", false, "cabin"), Map.of());
        registry.update(new DeviceStatus(
            "candidate-enable", DeviceType.WATER_LEAK_SENSOR, "Leak sensor", "ONLINE",
            Instant.now(), Map.of(), "cabin"));
        DeviceHealthMonitor monitor = monitorWith(registry);
        monitor.checkHealth();
        assertEquals(CheckinStatus.NOT_CONFIGURED,
            monitor.getCheckinStatuses().get("candidate-enable"));

        registry.saveConfiguration("candidate-enable", "Leak sensor", true);
        monitor.refreshAfterConfigurationChange("candidate-enable");

        assertEquals(DeviceLifecycleState.ASSIGNED, registry.lifecycleState("candidate-enable"));
        assertEquals(CheckinStatus.ON_SCHEDULE,
            monitor.getCheckinStatuses().get("candidate-enable"));
        assertEquals("ON_SCHEDULE",
            monitor.getCheckinDetails().get("candidate-enable").get("status"));
    }

    @Test
    void lateDeviceDoesNotFlipStateToOfflineYet() {
        FakeHaAdapter ha = new FakeHaAdapter(); // active fetch fails (respond=false)
        DeviceRegistry registry = new DeviceRegistry(java.util.List.of(ha));
        registry.registerDescriptor(haDescriptor("dev-2", true));
        registry.update(new DeviceStatus("dev-2", DeviceType.LOCK, "Test HA Lock", "ONLINE",
            Instant.now().minus(Duration.ofMinutes(20)), Map.of(), "cabin")); // past 15min threshold, within 45min missed

        DeviceHealthMonitor monitor = monitorWith(registry);
        monitor.checkHealth();

        assertEquals(CheckinStatus.LATE, monitor.getCheckinStatuses().get("dev-2"));
        assertEquals("ONLINE", registry.get("dev-2").state(),
            "a device that's merely late shouldn't be relabeled OFFLINE — that's the exact bug this fixes");
    }

    @Test
    void missedDeviceFlipsToOfflineAfterActivePingAlsoFails() {
        FakeHaAdapter ha = new FakeHaAdapter(); // active fetch fails
        DeviceRegistry registry = new DeviceRegistry(java.util.List.of(ha));
        registry.registerDescriptor(haDescriptor("dev-3", true));
        registry.update(new DeviceStatus("dev-3", DeviceType.LOCK, "Test HA Lock", "ONLINE",
            Instant.now().minus(Duration.ofMinutes(46)), Map.of(), "cabin")); // past 45min missed threshold

        DeviceHealthMonitor monitor = monitorWith(registry);
        monitor.checkHealth();

        assertEquals(CheckinStatus.MISSED, monitor.getCheckinStatuses().get("dev-3"));
        assertEquals("OFFLINE", registry.get("dev-3").state());
    }

    @Test
    void activePingSuccessRecoversTheDeviceEvenThoughItsPastThreshold() {
        FakeHaAdapter ha = new FakeHaAdapter();
        ha.respond = true;
        ha.respondState = "ONLINE";
        DeviceRegistry registry = new DeviceRegistry(java.util.List.of(ha));
        registry.registerDescriptor(haDescriptor("dev-4", true));
        registry.update(new DeviceStatus("dev-4", DeviceType.LOCK, "Test HA Lock", "ONLINE",
            Instant.now().minus(Duration.ofMinutes(50)), Map.of(), "cabin")); // well past both thresholds

        DeviceHealthMonitor monitor = monitorWith(registry);
        monitor.checkHealth();

        assertEquals(CheckinStatus.ON_SCHEDULE, monitor.getCheckinStatuses().get("dev-4"),
            "an active HA poll that actually succeeds means the device is fine, not MISSED");
        assertEquals("ONLINE", registry.get("dev-4").state());
    }

    @Test
    void mqttDeviceHasNoActiveCheckAndFollowsTimeBasedTieringOnly() {
        DeviceRegistry registry = new DeviceRegistry(java.util.List.of());
        registry.registerDescriptor(new DeviceDescriptor("z2m-motion", "Motion", DeviceType.MOTION_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "mqtt", "zigbee2mqtt/motion", true, "cabin"));
        registry.update(new DeviceStatus("z2m-motion", DeviceType.MOTION_SENSOR, "Motion", "ONLINE",
            Instant.now().minus(Duration.ofMinutes(11)), Map.of(), "cabin")); // past 10min Zigbee threshold

        DeviceHealthMonitor monitor = monitorWith(registry);
        monitor.checkHealth();

        assertEquals(CheckinStatus.LATE, monitor.getCheckinStatuses().get("z2m-motion"));
        assertEquals("ONLINE", registry.get("z2m-motion").state());
    }

    @Test
    void batteryZigbeeUsesSleepAwareScheduleInsteadOfTenMinuteFalseOffline() {
        DeviceRegistry registry = new DeviceRegistry(java.util.List.of());
        registry.registerDescriptor(new DeviceDescriptor("z2m-battery-motion", "Battery Motion", DeviceType.MOTION_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "mqtt", "zigbee2mqtt/battery_motion", true, "cabin"));
        registry.update(new DeviceStatus("z2m-battery-motion", DeviceType.MOTION_SENSOR, "Battery Motion", "ONLINE",
            Instant.now().minus(Duration.ofHours(12)), Map.of("battery", 87), "cabin"));

        DeviceHealthMonitor monitor = monitorWith(registry);
        monitor.checkHealth();

        assertEquals(CheckinStatus.ON_SCHEDULE, monitor.getCheckinStatuses().get("z2m-battery-motion"));
        assertEquals(1560L, monitor.getCheckinDetails().get("z2m-battery-motion").get("expectedMinutes"));
    }

    // ── WSJF bug #2: telemetry-liveness cross-check ─────────────────────────
    // Real root cause found for the Kidde false-OFFLINE report:
    // HomeAssistantDiscoveryService's own comment confirms Kidde surfaces as
    // several ungrouped HA entities, so one entity going stale on the HA
    // side can leave ITS DeviceStatus row stuck (never refreshing lastSeen)
    // while sibling entities for the "same" physical device keep publishing
    // real TELEMETRY events under their own deviceIds. These tests exercise
    // DeviceHealthMonitor's own cross-check directly via a fake
    // DeviceEventLookup rather than standing up a real CabinEventService --
    // see that interface's own javadoc for why it exists.

    @Test
    void aDeviceWithRecentTelemetryIsNeverShownOfflineEvenPastTheMissedThreshold() {
        FakeHaAdapter ha = new FakeHaAdapter(); // active fetch fails -- telemetry evidence is the only thing saving this device
        DeviceRegistry registry = new DeviceRegistry(java.util.List.of(ha));
        registry.registerDescriptor(haDescriptor("dev-5", true));
        registry.update(new DeviceStatus("dev-5", DeviceType.LOCK, "Test HA Lock", "ONLINE",
            Instant.now().minus(Duration.ofMinutes(50)), Map.of(), "cabin")); // well past the 45min missed threshold

        DeviceHealthMonitor monitor = monitorWith(registry, (deviceId, eventTypePrefix, since) -> true);
        monitor.checkHealth();

        assertEquals(CheckinStatus.ON_SCHEDULE, monitor.getCheckinStatuses().get("dev-5"),
            "recent telemetry is direct evidence of liveness, independent of the adapter's own lastSeen mechanism");
        assertEquals("ONLINE", registry.get("dev-5").state());
    }

    @Test
    void aDeviceAlreadyMarkedOfflineRecoversTheMomentRecentTelemetryIsSeen() {
        FakeHaAdapter ha = new FakeHaAdapter();
        DeviceRegistry registry = new DeviceRegistry(java.util.List.of(ha));
        registry.registerDescriptor(haDescriptor("dev-6", true));
        // Simulates the live bug: DeviceStatus is already stuck at OFFLINE
        // from an earlier cycle, exactly like the Kidde sensor card.
        registry.update(new DeviceStatus("dev-6", DeviceType.LOCK, "Test HA Lock", "OFFLINE",
            Instant.now().minus(Duration.ofMinutes(50)), Map.of(), "cabin"));

        DeviceHealthMonitor monitor = monitorWith(registry, (deviceId, eventTypePrefix, since) -> true);
        monitor.checkHealth();

        assertEquals("ONLINE", registry.get("dev-6").state(),
            "an already-incorrectly-OFFLINE device must self-correct once telemetry evidence is found, not just stay stuck");
    }

    @Test
    void telemetryLivenessCheckOnlyLooksAtTelemetryTypeEvents() {
        FakeHaAdapter ha = new FakeHaAdapter();
        DeviceRegistry registry = new DeviceRegistry(java.util.List.of(ha));
        registry.registerDescriptor(haDescriptor("dev-7", true));
        registry.update(new DeviceStatus("dev-7", DeviceType.LOCK, "Test HA Lock", "ONLINE",
            Instant.now().minus(Duration.ofMinutes(50)), Map.of(), "cabin"));
        java.util.List<String> seenPrefixes = new java.util.ArrayList<>();

        DeviceHealthMonitor monitor = monitorWith(registry, (deviceId, eventTypePrefix, since) -> {
            seenPrefixes.add(eventTypePrefix);
            return false;
        });
        monitor.checkHealth();

        assertEquals(java.util.List.of("TELEMETRY"), seenPrefixes);
        assertEquals("OFFLINE", registry.get("dev-7").state(),
            "no matching telemetry -- falls through to the existing MISSED->OFFLINE behavior unchanged");
    }

    // D13 (Service-Level Data Lineage): Kidde's CO service entity is
    // event_driven (electrochemical, only reports on a real Clear/Warning/
    // Alarm state change) -- resting silence for days is the expected,
    // healthy state, never evidence the device stopped working. These tests
    // prove CO_SENSOR-typed devices are exempt from time-based staleness
    // entirely, unlike the 30-minute recent-telemetry cross-check above
    // (which still isn't enough on its own for a device that can legitimately
    // go far longer than 30 minutes between events while perfectly healthy).

    @Test
    void aCoSensorWithNoRecentTelemetryForDaysIsNeverShownOfflineOrLate() {
        FakeHaAdapter ha = new FakeHaAdapter(); // respond=false -- active recovery can't save this either
        DeviceRegistry registry = new DeviceRegistry(java.util.List.of(ha));
        DeviceDescriptor coDescriptor = new DeviceDescriptor("kidde-co", "Kidde CO Level", DeviceType.CO_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "ha_rest", "sensor.kidde_co_level", true, "cabin");
        registry.registerDescriptor(coDescriptor);
        registry.update(new DeviceStatus("kidde-co", DeviceType.CO_SENSOR, "Kidde CO Level", "ONLINE",
            Instant.now().minus(Duration.ofDays(5)), Map.of(), "cabin"));

        DeviceHealthMonitor monitor = monitorWith(registry, (deviceId, eventTypePrefix, since) -> false);
        monitor.checkHealth();

        assertEquals(CheckinStatus.ON_SCHEDULE, monitor.getCheckinStatuses().get("kidde-co"),
            "an event-driven service's resting silence must never be classified LATE/MISSED, no matter how long it's been");
        assertEquals("ONLINE", registry.get("kidde-co").state());
    }

    @Test
    void aCoSensorAlreadyMarkedOfflineFromBeforeThisFixIsRecoveredOnTheNextCycle() {
        FakeHaAdapter ha = new FakeHaAdapter();
        DeviceRegistry registry = new DeviceRegistry(java.util.List.of(ha));
        DeviceDescriptor coDescriptor = new DeviceDescriptor("kidde-co-2", "Kidde CO Level", DeviceType.CO_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "ha_rest", "sensor.kidde_co_level", true, "cabin");
        registry.registerDescriptor(coDescriptor);
        registry.update(new DeviceStatus("kidde-co-2", DeviceType.CO_SENSOR, "Kidde CO Level", "OFFLINE",
            Instant.now().minus(Duration.ofDays(5)), Map.of(), "cabin"));

        DeviceHealthMonitor monitor = monitorWith(registry, (deviceId, eventTypePrefix, since) -> false);
        monitor.checkHealth();

        assertEquals(CheckinStatus.ON_SCHEDULE, monitor.getCheckinStatuses().get("kidde-co-2"),
            "the event-driven exemption applies regardless of whatever checkin status a device was previously stuck at");
        assertEquals("ONLINE", registry.get("kidde-co-2").state(),
            "a device incorrectly left OFFLINE from before this fix must self-correct, not stay stuck");
    }

    // 2026-10-19: cameras use the "mqtt" adapter too, and the off-schedule
    // log told operators a camera was "waiting for Z2M bridge to push state".
    private List<String> logMessagesWhileChecking(DeviceRegistry registry) {
        Logger monitorLog = (Logger) LoggerFactory.getLogger(DeviceHealthMonitor.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        monitorLog.addAppender(appender);
        try {
            monitorWith(registry).checkHealth();
        } finally {
            monitorLog.detachAppender(appender);
        }
        return appender.list.stream().map(ILoggingEvent::getFormattedMessage).toList();
    }

    @Test
    void offScheduleCameraIsNotDescribedAsAZ2mDevice() {
        DeviceRegistry registry = new DeviceRegistry(java.util.List.of());
        registry.registerDescriptor(new DeviceDescriptor("driveway", "driveway", DeviceType.CAMERA,
            Set.of(DeviceCapability.STREAM), "mqtt", "cabin/camera/driveway", true, "cabin"));
        registry.update(new DeviceStatus("driveway", DeviceType.CAMERA, "driveway", "ONLINE",
            Instant.now().minus(Duration.ofMinutes(6)), Map.of(), "cabin"));

        List<String> messages = logMessagesWhileChecking(registry);

        assertTrue(messages.stream().anyMatch(m -> m.contains("Device driveway went off-schedule")));
        assertTrue(messages.stream().noneMatch(m -> m.contains("Z2M")),
            "a camera is not reconnected through the Z2M bridge: " + messages);
    }

    @Test
    void offScheduleZigbeeDeviceStillGetsTheZ2mReconnectLine() {
        DeviceRegistry registry = new DeviceRegistry(java.util.List.of());
        registry.registerDescriptor(new DeviceDescriptor("z2m-motion", "Motion", DeviceType.MOTION_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "mqtt", "zigbee2mqtt/motion", true, "cabin"));
        registry.update(new DeviceStatus("z2m-motion", DeviceType.MOTION_SENSOR, "Motion", "ONLINE",
            Instant.now().minus(Duration.ofMinutes(11)), Map.of(), "cabin"));

        List<String> messages = logMessagesWhileChecking(registry);

        assertTrue(messages.stream().anyMatch(m -> m.contains("Z2M device z2m-motion off-schedule")), messages.toString());
    }

    @Test
    void ignoredDeviceIsExcludedFromAutomaticCheckinAndSystemHealthViews() {
        DeviceRegistry registry = new DeviceRegistry(java.util.List.of());
        int visibleBeforeDiscovery = registry.visible().size();
        registry.registerCandidate(new DeviceDescriptor(
            "cached-device", "Cached", DeviceType.MOTION_SENSOR,
            Set.of(DeviceCapability.PRESENCE), "mqtt", "zigbee2mqtt/cached", false, "cabin"), Map.of());
        registry.applyLifecycleAction("cached-device", DeviceLifecycleAction.IGNORE);

        DeviceHealthMonitor monitor = monitorWith(registry);
        monitor.checkHealth();

        assertFalse(monitor.getCheckinStatuses().containsKey("cached-device"));
        assertFalse(monitor.getCheckinDetails().containsKey("cached-device"));
        // IGNORED is excluded from visibility just like it's excluded from
        // scope -- the total should be unchanged from before this device was
        // ever discovered, not just "unaffected by being in/out of scope".
        assertEquals(visibleBeforeDiscovery, monitor.getSystemHealth().get("total"));
    }

    @Test
    void undecidedCandidateIsCountedInSystemHealthTotalsButNotInScope() {
        // Found 2026-08-13, live user report: the health dashboard and My
        // Places went to zero devices the moment lifecycle review shipped,
        // because GET /api/devices and getSystemHealth() both switched to
        // inScope() (Accepted+Assigned only) with no migration for devices
        // that were already online and reporting -- a device sitting
        // reviewable as CANDIDATE must still show up on read-only
        // monitoring surfaces. Command/control (sendCommand, activeFetch)
        // stays gated separately; this test is about visibility only.
        DeviceRegistry registry = new DeviceRegistry(java.util.List.of());
        registry.registerCandidate(new DeviceDescriptor(
            "candidate-online", "Discovered", DeviceType.MOTION_SENSOR,
            Set.of(DeviceCapability.PRESENCE), "mqtt", "zigbee2mqtt/discovered", false, "cabin"), Map.of());
        registry.update(new DeviceStatus("candidate-online", DeviceType.MOTION_SENSOR, "Discovered",
            "ONLINE", Instant.now(), Map.of(), "cabin"));

        DeviceHealthMonitor monitor = monitorWith(registry);

        assertFalse(registry.inScope().stream().anyMatch(d -> d.deviceId().equals("candidate-online")),
            "a never-reviewed candidate is not in scope");
        assertEquals(1L, monitor.getSystemHealth().get("online"),
            "but it must still be counted as an online device on the health dashboard");
    }

    // 2026-12-10: the TS0001 main water valve only reports on a toggle or a restart, so after ten quiet minutes it was shown
    // "Not responding" while healthy (Z2M answered a state read at once). The monitor now asks Z2M mains devices with a plain
    // `state` to report once they have been quiet for five minutes, and a device that does not answer still goes LATE.

    private static class ProbeRecordingZ2m extends Zigbee2MqttAdapter {
        final java.util.List<String> asked = new java.util.ArrayList<>();
        ProbeRecordingZ2m(DeviceRegistry registry) { super(registry, new EventPublisher(), new SignalQualityRegistry()); }
        @Override public boolean requestState(String deviceId) { asked.add(deviceId); return true; }
    }

    private DeviceRegistry registryWithValveQuietFor(Duration quiet, Map<String, Object> attributes) {
        DeviceRegistry registry = new DeviceRegistry(java.util.List.of());
        registry.registerDescriptor(new DeviceDescriptor("z2m-main_water_valve", "Main water valve", DeviceType.WATER_VALVE,
            Set.of(DeviceCapability.COMMAND, DeviceCapability.TELEMETRY), "mqtt", "zigbee2mqtt/main_water_valve", true, "cabin"));
        registry.update(new DeviceStatus("z2m-main_water_valve", DeviceType.WATER_VALVE, "Main water valve", "ONLINE",
            Instant.now().minus(quiet), attributes, "cabin"));
        return registry;
    }

    @Test
    void aQuietMainsValveIsAskedToReportOnceAndNotAgainWithinTheInterval() {
        DeviceRegistry registry = registryWithValveQuietFor(Duration.ofMinutes(6), Map.of("state", "ON", "linkquality", 168));
        ProbeRecordingZ2m z2m = new ProbeRecordingZ2m(registry);
        DeviceHealthMonitor monitor = new DeviceHealthMonitor(registry, z2m);

        monitor.checkHealth();
        monitor.checkHealth();

        assertEquals(java.util.List.of("z2m-main_water_valve"), z2m.asked, "one read request, by registry id, and none on the next cycle");
        assertEquals(CheckinStatus.ON_SCHEDULE, monitor.getCheckinStatuses().get("z2m-main_water_valve"));
    }

    @Test
    void aValveThatReportedRecentlyIsNotAskedYet() {
        DeviceRegistry registry = registryWithValveQuietFor(Duration.ofMinutes(2), Map.of("state", "ON"));
        ProbeRecordingZ2m z2m = new ProbeRecordingZ2m(registry);
        new DeviceHealthMonitor(registry, z2m).checkHealth();
        assertEquals(java.util.List.of(), z2m.asked);
    }

    @Test
    void aValveThatNeverAnswersStillGoesLateThenMissed() {
        DeviceRegistry registry = registryWithValveQuietFor(Duration.ofMinutes(11), Map.of("state", "ON"));
        ProbeRecordingZ2m z2m = new ProbeRecordingZ2m(registry);
        DeviceHealthMonitor monitor = new DeviceHealthMonitor(registry, z2m);
        monitor.checkHealth();
        assertEquals(java.util.List.of("z2m-main_water_valve"), z2m.asked, "it is asked, and silence afterwards is still counted");
        assertEquals(CheckinStatus.LATE, monitor.getCheckinStatuses().get("z2m-main_water_valve"));

        DeviceRegistry registry2 = registryWithValveQuietFor(Duration.ofMinutes(40), Map.of("state", "ON"));
        DeviceHealthMonitor monitor2 = new DeviceHealthMonitor(registry2, new ProbeRecordingZ2m(registry2));
        monitor2.checkHealth();
        assertEquals(CheckinStatus.MISSED, monitor2.getCheckinStatuses().get("z2m-main_water_valve"));
        assertEquals("OFFLINE", registry2.get("z2m-main_water_valve").state());
    }

    @Test
    void aStalledOrFailingRequestNeverStopsTheCycle() {
        DeviceRegistry registry = registryWithValveQuietFor(Duration.ofMinutes(40), Map.of("state", "ON"));
        ProbeRecordingZ2m z2m = new ProbeRecordingZ2m(registry) {
            @Override public boolean requestState(String deviceId) { throw new IllegalStateException("broker stalled"); }
        };
        DeviceHealthMonitor monitor = new DeviceHealthMonitor(registry, z2m);
        monitor.checkHealth();
        assertEquals(CheckinStatus.MISSED, monitor.getCheckinStatuses().get("z2m-main_water_valve"),
            "a failing request must not stop classification of this or any other device");
    }

    @Test
    void anHaDeviceIsNeverSentAZ2mRead() {
        FakeHaAdapter ha = new FakeHaAdapter();
        DeviceRegistry registry = new DeviceRegistry(java.util.List.of(ha));
        registry.registerDescriptor(haDescriptor("ha-lock", true));
        registry.update(new DeviceStatus("ha-lock", DeviceType.LOCK, "Lock", "ONLINE",
            Instant.now().minus(Duration.ofMinutes(8)), Map.of("state", "locked"), "cabin"));
        ProbeRecordingZ2m z2m = new ProbeRecordingZ2m(registry);
        new DeviceHealthMonitor(registry, z2m).checkHealth();
        assertEquals(java.util.List.of(), z2m.asked);
    }
}
