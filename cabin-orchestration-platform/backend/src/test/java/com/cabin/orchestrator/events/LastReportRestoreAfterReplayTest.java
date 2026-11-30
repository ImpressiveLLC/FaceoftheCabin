package com.cabin.orchestrator.events;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.model.DeviceCapability;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceStatus;
import com.cabin.orchestrator.devices.model.DeviceType;
import com.cabin.orchestrator.integrations.zigbee.Zigbee2MqttAdapter;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.signalquality.SignalQualityRegistry;
import org.eclipse.paho.client.mqttv3.MqttMessage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** The broker replays retained topics on subscribe, which can happen before the startup restore runs. */
class LastReportRestoreAfterReplayTest {

    private static final String ID = "z2m-synthetic_leak";
    private static final String TOPIC = "zigbee2mqtt/synthetic_leak";
    private static final String DEVICES = "[{\"friendly_name\":\"synthetic_leak\",\"ieee_address\":\"0x00000000000000aa\","
        + "\"type\":\"EndDevice\",\"definition\":{\"model\":\"SYN\",\"vendor\":\"Synthetic\",\"exposes\":[]}}]";

    private final Instant reportedAt = Instant.now().minusSeconds(600);
    private final DeviceRegistry registry = new DeviceRegistry(List.of());
    private final CabinEventService events = mock(CabinEventService.class);
    private final LastReportRestore restore = new LastReportRestore(registry, events);
    private final List<CabinEvent> published = new ArrayList<>();
    private Zigbee2MqttAdapter adapter;

    @BeforeEach
    void aPersistedRowAfterRestart() throws Exception {
        adapter = new Zigbee2MqttAdapter(registry, new EventPublisher() {
            @Override public void publish(CabinEvent event) { published.add(event); }
        }, new SignalQualityRegistry());
        registry.registerDescriptor(new DeviceDescriptor(ID, "Synthetic Leak", DeviceType.WATER_LEAK_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "mqtt", TOPIC, true, "cabin"));
        send("zigbee2mqtt/bridge/devices", DEVICES, true);
    }

    private void send(String topic, String payload, boolean retained) throws Exception {
        MqttMessage message = new MqttMessage(payload.getBytes());
        message.setRetained(retained);
        adapter.messageArrived(topic, message);
    }

    private DeviceStatus restoreWith(Map<String, Object> logged) {
        when(events.latestTelemetryByDevice(any())).thenReturn(List.of(
            new CabinEvent("e-synthetic", ID, "TELEMETRY", "INFO", reportedAt, logged)));
        restore.restore();
        return registry.get(ID);
    }

    @Test
    void aRetainedAvailabilityReplayDoesNotHideTheRealReportTime() throws Exception {
        send(TOPIC + "/availability", "{\"state\":\"online\"}", true);
        assertThat(registry.get(ID).state()).isEqualTo("ONLINE");

        DeviceStatus status = restoreWith(Map.of("water_leak", false, "linkquality", 80));

        assertThat(status.lastSeen()).isEqualTo(reportedAt);
        assertThat(status.state()).isEqualTo("ONLINE");
        assertThat(status.attributes()).doesNotContainKey(DeviceRegistry.AWAITING_FIRST_REPORT);
    }

    @Test
    void replayedValuesStayAndTheRealTimeStillComesBack() throws Exception {
        send(TOPIC, "{\"water_leak\":false,\"battery\":55,\"linkquality\":90}", true);

        DeviceStatus status = restoreWith(Map.of("water_leak", false, "battery", 60, "voltage", 3000));

        assertThat(status.lastSeen()).isEqualTo(reportedAt);
        assertThat(status.attributes()).containsEntry("battery", 55).containsEntry("voltage", 3000);
        assertThat(published).isEmpty();
    }

    @Test
    void anOfflineReplayStaysOffline() throws Exception {
        send(TOPIC + "/availability", "{\"state\":\"offline\"}", true);

        DeviceStatus status = restoreWith(Map.of("water_leak", false));

        assertThat(status.state()).isEqualTo("OFFLINE");
        assertThat(status.lastSeen()).isEqualTo(reportedAt);
    }

    @Test
    void aLoggedLeakSurvivesAnAvailabilityReplay() throws Exception {
        send(TOPIC + "/availability", "{\"state\":\"online\"}", true);

        assertThat(restoreWith(Map.of("water_leak", true)).state()).isEqualTo("ALARM");
    }

    @Test
    void aReplayedLeakStaysAnAlarm() throws Exception {
        send(TOPIC, "{\"water_leak\":true,\"linkquality\":90}", true);

        DeviceStatus status = restoreWith(Map.of("water_leak", false));

        assertThat(status.state()).isEqualTo("ALARM");
        assertThat(status.lastSeen()).isEqualTo(reportedAt);
    }

    @Test
    void aLiveReportBeforeTheRestoreIsKept() throws Exception {
        Instant before = registry.get(ID).lastSeen();
        Thread.sleep(5);
        send(TOPIC, "{\"water_leak\":false,\"battery\":52,\"linkquality\":90}", false);

        DeviceStatus status = restoreWith(Map.of("water_leak", true, "battery", 60));

        assertThat(status.lastSeen()).isAfter(before);
        assertThat(status.state()).isEqualTo("ONLINE");
        assertThat(status.attributes()).containsEntry("battery", 52);
    }

    /** A write built from the row before the restore, applied after it (a replay callback overtaken). */
    private void applyLate(DeviceStatus captured, String state, Map<String, Object> extra) {
        Map<String, Object> attrs = new java.util.LinkedHashMap<>(captured.attributes());
        attrs.putAll(extra);
        registry.update(new DeviceStatus(ID, captured.type(), captured.name(), state, captured.lastSeen(), attrs,
            captured.location()));
    }

    @Test
    void aWriteCapturedBeforeTheRestoreCannotBringBackTheStartTime() {
        DeviceStatus captured = registry.get(ID);
        restoreWith(Map.of("water_leak", false, "battery", 60));

        applyLate(captured, "ONLINE", Map.of());

        DeviceStatus status = registry.get(ID);
        assertThat(status.lastSeen()).isEqualTo(reportedAt);
        assertThat(status.state()).isEqualTo("ONLINE");
        assertThat(status.attributes()).containsEntry("battery", 60)
            .doesNotContainKey(DeviceRegistry.AWAITING_FIRST_REPORT);
    }

    @Test
    void aCapturedReplaysValuesLandOnTopOfTheRestoredOnes() {
        DeviceStatus captured = registry.get(ID);
        restoreWith(Map.of("water_leak", false, "battery", 60, "voltage", 3000));

        applyLate(captured, "ONLINE", Map.of("battery", 55));

        assertThat(registry.get(ID).attributes()).containsEntry("battery", 55).containsEntry("voltage", 3000);
        assertThat(registry.get(ID).lastSeen()).isEqualTo(reportedAt);
    }

    @Test
    void aCapturedAvailabilityWriteDoesNotClearARestoredLeak() {
        DeviceStatus captured = registry.get(ID);
        restoreWith(Map.of("water_leak", true));

        applyLate(captured, "ONLINE", Map.of());

        assertThat(registry.get(ID).state()).isEqualTo("ALARM");
        assertThat(registry.get(ID).attributes()).containsEntry("water_leak", true);
    }

    @Test
    void aCapturedLeakReplayRaisesTheAlarmAfterTheRestore() {
        DeviceStatus captured = registry.get(ID);
        restoreWith(Map.of("water_leak", false));

        applyLate(captured, "ALARM", Map.of("water_leak", true));

        assertThat(registry.get(ID).state()).isEqualTo("ALARM");
        assertThat(registry.get(ID).lastSeen()).isEqualTo(reportedAt);
    }

    @Test
    void aCapturedOfflineWriteIsStillOffline() {
        DeviceStatus captured = registry.get(ID);
        restoreWith(Map.of("water_leak", false));

        applyLate(captured, "OFFLINE", Map.of());

        assertThat(registry.get(ID).state()).isEqualTo("OFFLINE");
        assertThat(registry.get(ID).lastSeen()).isEqualTo(reportedAt);
    }

    @Test
    void aLiveReportAfterTheRestoreBeatsACapturedWrite() throws Exception {
        DeviceStatus captured = registry.get(ID);
        restoreWith(Map.of("water_leak", false, "battery", 60));
        Thread.sleep(5);
        send(TOPIC, "{\"water_leak\":false,\"battery\":52,\"linkquality\":90}", false);
        Instant live = registry.get(ID).lastSeen();

        applyLate(captured, "ALARM", Map.of("battery", 55, "water_leak", true));

        DeviceStatus status = registry.get(ID);
        assertThat(status.lastSeen()).isEqualTo(live);
        assertThat(status.state()).isEqualTo("ONLINE");
        assertThat(status.attributes()).containsEntry("battery", 52).containsEntry("water_leak", false);
    }

    @Test
    void aLiveReportAssembledBeforeTheRestoreStillWins() throws Exception {
        DeviceStatus captured = registry.get(ID);
        restoreWith(Map.of("water_leak", true));
        Thread.sleep(5);
        Instant live = Instant.now();

        registry.update(new DeviceStatus(ID, captured.type(), captured.name(), "ONLINE", live,
            captured.attributes(), captured.location()));

        assertThat(registry.get(ID).lastSeen()).isEqualTo(live);
        assertThat(registry.get(ID).state()).isEqualTo("ONLINE");
        assertThat(registry.get(ID).attributes()).doesNotContainKey(DeviceRegistry.AWAITING_FIRST_REPORT);
    }

    @Test
    void aReplayAfterTheRestoreKeepsTheRestoredTime() throws Exception {
        restoreWith(Map.of("water_leak", false, "linkquality", 80));

        send(TOPIC + "/availability", "{\"state\":\"online\"}", true);

        assertThat(registry.get(ID).lastSeen()).isEqualTo(reportedAt);
    }
}
