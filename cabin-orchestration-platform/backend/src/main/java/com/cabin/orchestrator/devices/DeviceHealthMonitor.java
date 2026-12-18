package com.cabin.orchestrator.devices;

import com.cabin.orchestrator.devices.model.CheckinStatus;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceStatus;
import com.cabin.orchestrator.devices.model.DeviceType;
import com.cabin.orchestrator.integrations.zigbee.Zigbee2MqttAdapter;
import com.cabin.orchestrator.ontology.DeviceCatalogService;
import com.cabin.orchestrator.ontology.DeviceCatalogService.CheckinCase;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Monitors device health and marks devices stale when they stop reporting.
 *
 * Stale thresholds by device type:
 *   - Zigbee mains devices: stale after 10 min
 *   - Zigbee battery devices: late after 26 hours (sleepy sensors commonly report daily)
 *   - Cameras/RTSP:      stale after 5 min  (Frigate sends motion events)
 *   - HA polled devices: stale after 15 min (HA bridge polls every ~30s)
 *   - Unknown:           stale after 30 min
 *
 * "Stale" is not the same claim as "actually unreachable" — a device that
 * simply hasn't pushed an update yet isn't necessarily broken, and telling
 * users "OFFLINE" the instant one interval is missed was actively
 * misleading (2026-08-08 user report). {@link CheckinStatus} is the
 * user-facing axis for this: ON_SCHEDULE → LATE (past its interval, not yet
 * confirmed dead — a grace tier, `DeviceStatus.state` is untouched here) →
 * MISSED (past a longer grace multiple; for `ha_rest` devices only after an
 * active poll also failed — `DeviceRegistry.activeFetch()`; a Z2M mains device
 * with a readable state is asked to report by a bounded /get read, see
 * probeZ2mState; everything else cannot be probed, so time alone decides).
 * `DeviceStatus.state` itself still only flips to OFFLINE at the MISSED
 * tier, same trigger point as before this change, so nothing that reads
 * `state` needs to change; CheckinStatus is additive.
 *
 * System health summary is exposed via getSystemHealth() for GET /api/system/health.
 */
@Component
public class DeviceHealthMonitor {

    private static final Logger log = LoggerFactory.getLogger(DeviceHealthMonitor.class);

    // deviceId → when the device first went off-schedule (null if healthy)
    private final Map<String, Instant> staleSince = new ConcurrentHashMap<>();
    // deviceId → last state before going offline
    private final Map<String, String> lastKnownState = new ConcurrentHashMap<>();
    // deviceId → current checkin status, recomputed every cycle
    private final Map<String, CheckinStatus> checkinStatuses = new ConcurrentHashMap<>();

    // Reconnect backoff per-device: attempt count
    private final Map<String, Integer> reconnectAttempts = new ConcurrentHashMap<>();
    // deviceId → when the backend last asked that Z2M device to report its state
    private final Map<String, Instant> lastStateProbe = new ConcurrentHashMap<>();

    private final DeviceRegistry registry;
    private final Zigbee2MqttAdapter z2mAdapter;
    private final DeviceEventLookup eventLookup;
    private final CheckinDeclarations declarations;
    private final DeviceCatalogService catalog;

    private static final Duration STALE_ZIGBEE  = Duration.ofMinutes(10);
    private static final Duration STALE_ZIGBEE_BATTERY = Duration.ofHours(26);
    private static final Duration STALE_CAMERA  = Duration.ofMinutes(5);
    private static final Duration STALE_HA      = Duration.ofMinutes(15);
    private static final Duration STALE_DEFAULT = Duration.ofMinutes(30);

    /** W-181: a declared interval for these may be shorter than the check-in window, never longer. */
    private static final Set<DeviceType> DECLARATION_CAPPED = EnumSet.of(DeviceType.WATER_LEAK_SENSOR,
        DeviceType.WATER_VALVE, DeviceType.LOCK, DeviceType.CO_ALARM, DeviceType.CO_SENSOR, DeviceType.SMOKE_ALARM);

    /**
     * Some mains Z2M devices with a readable on/off {@code state} report rarely: the TS0001 main water valve was
     * observed (2026-12-10, one device) with 89 events in four months, none on a timer, so silence alone does not show
     * it is unreachable. Once a Z2M device has been quiet this long, the adapter is asked to request its state; the
     * adapter sends only to a device that qualifies (mains power, GET access, enabled). Ask again no sooner than the
     * interval. Both are half the 10 minute window. A request is queued, not delivered or answered: the device's
     * answer, if any, is what refreshes lastSeen. A device that does not answer, or cannot be asked, is classified
     * LATE and then MISSED by time as before.
     */
    static final Duration PROBE_AFTER = Duration.ofMinutes(5);
    static final Duration PROBE_EVERY = Duration.ofMinutes(5);

    /** How many multiples of the stale threshold a device gets in the LATE grace tier before MISSED. */
    private static final int MISSED_MULTIPLIER = 3;

    // WSJF bug #2: telemetry arrival is sufficient evidence of liveness on
    // its own, independent of whatever adapter-specific mechanism normally
    // refreshes DeviceStatus.lastSeen (Z2M availability, HA polling, ...).
    // Suggested default per the bug report; overridable per-deployment.
    @Value("${cabin.deviceHealth.telemetryLivenessWindowMinutes:30}")
    private long telemetryLivenessWindowMinutes;

    @Autowired
    public DeviceHealthMonitor(DeviceRegistry registry, Zigbee2MqttAdapter z2mAdapter, DeviceEventLookup eventLookup,
                               CheckinDeclarations declarations, DeviceCatalogService catalog) {
        this.registry = registry;
        this.z2mAdapter = z2mAdapter;
        this.eventLookup = eventLookup;
        this.declarations = declarations;
        this.catalog = catalog;
    }

    /** Isolated tests without a catalog exercise the built-in fallback. */
    public DeviceHealthMonitor(DeviceRegistry registry, Zigbee2MqttAdapter z2mAdapter, DeviceEventLookup eventLookup,
                               CheckinDeclarations declarations) {
        this(registry, z2mAdapter, eventLookup, declarations, null);
    }

    /** For tests that store no declared intervals. */
    public DeviceHealthMonitor(DeviceRegistry registry, Zigbee2MqttAdapter z2mAdapter, DeviceEventLookup eventLookup) {
        this(registry, z2mAdapter, eventLookup, CheckinDeclarations.NONE);
    }

    /** Convenience constructor for isolated unit tests that don't exercise the telemetry-liveness cross-check (bug #2) -- defaults it to "never recent", i.e. the pre-fix behavior. */
    public DeviceHealthMonitor(DeviceRegistry registry, Zigbee2MqttAdapter z2mAdapter) {
        this(registry, z2mAdapter, (deviceId, eventTypePrefix, since) -> false);
    }

    /** Runs every 60 seconds. Checks all registered devices for staleness. */
    @Scheduled(fixedDelay = 60_000)
    public void checkHealth() {
        Instant now = Instant.now();
        for (DeviceStatus status : registry.visible()) {
            String id = status.deviceId();
            Optional<DeviceDescriptor> descriptor = registry.descriptor(id);

            if (descriptor.isPresent() && (!descriptor.get().enabled()
                || !registry.lifecycleState(id).allowsActiveUse())) {
                checkinStatuses.put(id, CheckinStatus.NOT_CONFIGURED);
                continue;
            }

            // D13 (Service-Level Data Lineage) -- a "reporting_mode: event_driven"
            // service entity is exempt from time-based staleness entirely, not
            // just given a longer grace window: Kidde's CO sensor (electrochemical,
            // not the continuous MOX temp/humidity sensors on the same physical
            // unit) only emits a new reading on a real state change (Clear ->
            // Warning -> Alarm) -- Kidde's own cloud API strips continuous CO
            // telemetry, so days of silence at Clear is the expected, healthy
            // state, never evidence of failure. The non-negotiable rule this
            // implements: "A device's online/offline status MUST be inferred
            // from its continuous-mode service entities only." No reporting_mode
            // property exists in the schema yet (a larger ontology change than
            // this bug-fix scope) -- CO_SENSOR is the one type known to need
            // this today; extend this set if another event_driven type is
            // onboarded later, don't wait for the full property to exist first.
            if (isEventDriven(status.type())) {
                checkinStatuses.put(id, CheckinStatus.ON_SCHEDULE);
                recoverIfNeeded(id, "event-driven service -- resting silence is healthy, not evidence of failure");
                if ("OFFLINE".equals(status.state())) {
                    registry.update(new DeviceStatus(id, status.type(), status.name(), "ONLINE",
                        status.lastSeen(), status.attributes(), status.location()));
                }
                continue;
            }

            Duration staleThreshold = resolveWindow(id, status).duration();
            Duration sinceLastSeen = Duration.between(status.lastSeen(), now);

            if (sinceLastSeen.compareTo(PROBE_AFTER) >= 0) probeZ2mState(id, status, descriptor, now);

            if (sinceLastSeen.compareTo(staleThreshold) <= 0) {
                checkinStatuses.put(id, CheckinStatus.ON_SCHEDULE);
                recoverIfNeeded(id, "on schedule again");
                continue;
            }

            if (tryActiveRecovery(id, descriptor, now)) {
                checkinStatuses.put(id, CheckinStatus.ON_SCHEDULE);
                recoverIfNeeded(id, "active check confirmed it's actually reachable");
                continue;
            }

            if (hasRecentTelemetry(id, now)) {
                checkinStatuses.put(id, CheckinStatus.ON_SCHEDULE);
                recoverIfNeeded(id, "recent telemetry confirms it's alive");
                if ("OFFLINE".equals(status.state())) {
                    registry.update(new DeviceStatus(id, status.type(), status.name(), "ONLINE",
                        now, status.attributes(), status.location()));
                }
                continue;
            }

            Duration missedThreshold = staleThreshold.multipliedBy(MISSED_MULTIPLIER);
            CheckinStatus classified = classify(sinceLastSeen, staleThreshold, missedThreshold, true);
            checkinStatuses.put(id, classified);

            if (!staleSince.containsKey(id)) {
                staleSince.put(id, now);
                lastKnownState.put(id, status.state());
                log.warn("Device {} went off-schedule after {} (last seen {})", id, sinceLastSeen, status.lastSeen());
            }

            if (classified == CheckinStatus.MISSED && !"OFFLINE".equals(status.state())) {
                Map<String, Object> attrs = new LinkedHashMap<>(status.attributes());
                attrs.put("staleSince", staleSince.get(id).toString());
                attrs.put("lastKnownState", lastKnownState.get(id));
                registry.update(new DeviceStatus(
                    id, status.type(), status.name(), "OFFLINE",
                    status.lastSeen(), attrs, status.location()));
            }
            scheduleReconnect(id, status);
        }
    }

    /**
     * Reclassify one device immediately after a persisted lifecycle or enabled
     * change. Without this, a previously cached NOT_CONFIGURED value can remain
     * visible until the next 60-second scheduled cycle even though the device is
     * now enabled and assigned. This deliberately does not actively fetch or
     * command the device; it only classifies the last observation already held
     * by the registry.
     */
    public void refreshAfterConfigurationChange(String deviceId) {
        Optional<DeviceDescriptor> descriptor = registry.descriptor(deviceId);
        if (descriptor.isEmpty() || registry.lifecycleState(deviceId).isPreviouslyExposed()) {
            clearTracking(deviceId);
            return;
        }

        if (!descriptor.get().enabled() || !registry.lifecycleState(deviceId).allowsActiveUse()) {
            checkinStatuses.put(deviceId, CheckinStatus.NOT_CONFIGURED);
            staleSince.remove(deviceId);
            lastKnownState.remove(deviceId);
            reconnectAttempts.remove(deviceId);
            return;
        }

        DeviceStatus status = registry.get(deviceId);
        Duration staleThreshold = resolveWindow(deviceId, status).duration();
        Duration sinceLastSeen = Duration.between(status.lastSeen(), Instant.now());
        CheckinStatus classified = classify(
            sinceLastSeen, staleThreshold, staleThreshold.multipliedBy(MISSED_MULTIPLIER), true);
        checkinStatuses.put(deviceId, classified);
        if (classified == CheckinStatus.ON_SCHEDULE) recoverIfNeeded(deviceId, "configuration changed");
    }

    /** Pure classification: given how late a device is, which tier is it in. Package-private for tests. */
    static CheckinStatus classify(Duration sinceLastSeen, Duration staleThreshold, Duration missedThreshold, boolean enabled) {
        if (!enabled) return CheckinStatus.NOT_CONFIGURED;
        if (sinceLastSeen.compareTo(staleThreshold) <= 0) return CheckinStatus.ON_SCHEDULE;
        if (sinceLastSeen.compareTo(missedThreshold) <= 0) return CheckinStatus.LATE;
        return CheckinStatus.MISSED;
    }

    /**
     * For ha_rest devices only: actively poll HA directly rather than wait for the
     * next passive update. MQTT/RTSP adapters don't support request/response, so
     * this is always a no-op (returns false) for them — time-based tiering is all
     * that's available there.
     */
    private boolean tryActiveRecovery(String id, Optional<DeviceDescriptor> descriptor, Instant now) {
        String adapterType = descriptor.map(DeviceDescriptor::protocolAdapter).orElse("unknown");
        if (!"ha_rest".equals(adapterType)) return false;

        Optional<DeviceStatus> live = registry.activeFetch(id);
        if (live.isEmpty()) return false;

        DeviceStatus fresh = live.get();
        registry.update(new DeviceStatus(
            id, fresh.type(), fresh.name(), fresh.state(), now, fresh.attributes(), fresh.location(),
            fresh.haEntityReport()));
        return true;
    }

    /**
     * For a quiet Z2M device: ask the adapter to request a state read (see {@link Zigbee2MqttAdapter#requestState}),
     * which sends one only to a mains device with a readable state, on its own bridge. The answer arrives as a normal
     * state message and refreshes lastSeen. No answer leaves the usual LATE and MISSED tiers in force.
     */
    private void probeZ2mState(String id, DeviceStatus status, Optional<DeviceDescriptor> descriptor, Instant now) {
        if (descriptor.isEmpty() || !"mqtt".equals(descriptor.get().protocolAdapter())) return;
        if (!isZ2mDevice(id, descriptor)) return;
        Instant last = lastStateProbe.get(id);
        if (last != null && Duration.between(last, now).compareTo(PROBE_EVERY) < 0) return;
        lastStateProbe.put(id, now);
        // The adapter decides eligibility (mains power, readable state) and the exact bridge; it never blocks.
        try {
            if (z2mAdapter.requestState(id)) {
                log.debug("Asked Z2M device {} to report its state (quiet for {})", id, Duration.between(status.lastSeen(), now));
            }
        } catch (RuntimeException e) {
            log.warn("State request for {} failed, classification continues: {}", id, e.getMessage());
        }
    }

    private static boolean isBatteryPowered(DeviceStatus status) {
        return "battery".equalsIgnoreCase(String.valueOf(status.attributes().get("powerSource")))
            || (status.deviceId().startsWith("z2m-")
                && (status.attributes().containsKey("battery") || status.attributes().containsKey("battery_low")));
    }

    private void recoverIfNeeded(String id, String reason) {
        if (staleSince.containsKey(id)) {
            log.info("Device {} recovered — {}", id, reason);
            staleSince.remove(id);
            lastKnownState.remove(id);
            reconnectAttempts.remove(id);
        }
    }

    /** WSJF bug #2: true if a TELEMETRY-type cabin_event exists for this device within the configured liveness window, regardless of what DeviceStatus.lastSeen itself says. */
    private boolean hasRecentTelemetry(String deviceId, Instant now) {
        return eventLookup.hasRecentEvent(deviceId, "TELEMETRY", now.minus(Duration.ofMinutes(telemetryLivenessWindowMinutes)));
    }

    /** D13: true for a device type whose service entity only reports on a state change, never continuously. */
    private static boolean isEventDriven(DeviceType type) {
        return type == DeviceType.CO_SENSOR;
    }

    private void clearTracking(String deviceId) {
        checkinStatuses.remove(deviceId);
        staleSince.remove(deviceId);
        lastKnownState.remove(deviceId);
        reconnectAttempts.remove(deviceId);
        lastStateProbe.remove(deviceId);
    }

    /**
     * Exponential backoff reconnect for MQTT-based devices.
     * On each stale check cycle: only attempt reconnect on cycles that are
     * a power-of-two multiple of the first-stale time (1min, 2min, 4min, 8min…).
     */
    private void scheduleReconnect(String deviceId, DeviceStatus status) {
        Optional<DeviceDescriptor> descriptor = registry.descriptor(deviceId);
        String adapter = descriptor.map(d -> d.protocolAdapter()).orElse("unknown");
        if (!"mqtt".equals(adapter)) return; // HA/RTSP reconnect is handled by their own adapters
        // Cameras also use the "mqtt" adapter (Frigate topics), but nothing
        // reconnects them through the Z2M bridge, so the Z2M wording below
        // would be false for them (2026-10-19, driveway).
        if (!isZ2mDevice(deviceId, descriptor)) return;

        int attempts = reconnectAttempts.merge(deviceId, 1, Integer::sum);
        // Only log/act on power-of-two attempts to avoid log spam
        if (attempts == 1 || (attempts & (attempts - 1)) == 0) {
            log.info("Z2M device {} off-schedule, reconnect attempt #{} — waiting for Z2M bridge to push state",
                deviceId, attempts);
        }
    }

    private static boolean isZ2mDevice(String deviceId, Optional<DeviceDescriptor> descriptor) {
        if (deviceId.startsWith("z2m-")) return true;
        String connection = descriptor.map(DeviceDescriptor::connectionString).orElse("");
        return connection != null
            && (connection.startsWith("zigbee2mqtt/") || connection.startsWith("home_z2m/"));
    }

    private record Window(Duration duration, String source) {}

    // Both the stale window and its missed threshold must fit in Duration.
    private static final long MAX_WINDOW_MINUTES = Long.MAX_VALUE / 60 / MISSED_MULTIPLIER;

    private Window resolveWindow(String deviceId, DeviceStatus status) {
        // Wide JSON numbers can wrap to a small positive long. Preserve fractional hint truncation.
        if (status.attributes().get("expectedCheckinMinutes") instanceof Number hint
                && hint.doubleValue() > 0 && hint.doubleValue() < Long.MAX_VALUE) {
            long minutes = hint.longValue();
            if (minutes > 0 && minutes <= MAX_WINDOW_MINUTES) {
                return new Window(Duration.ofMinutes(minutes), "adapter");
            }
        }
        CheckinCase selected = CheckinCase.NON_ZIGBEE;
        if (deviceId.startsWith("z2m-")) {
            selected = isBatteryPowered(status) ? CheckinCase.ZIGBEE_BATTERY : CheckinCase.ZIGBEE_MAINS;
        }
        Duration builtIn = builtInWindow(status, selected);
        if (catalog != null) {
            Optional<Duration> hit = catalog.checkinWindow(status.type(), selected);
            // A bad mount must not relax a capped device's lateness window or declaration limit.
            if (hit.isPresent() && hit.get().toMinutes() <= MAX_WINDOW_MINUTES
                    && (!DECLARATION_CAPPED.contains(status.type()) || hit.get().compareTo(builtIn) <= 0)) {
                return new Window(hit.get(), "catalog_default");
            }
        }
        return new Window(builtIn, "unknown");
    }

    private static Duration builtInWindow(DeviceStatus status, CheckinCase selected) {
        if (selected == CheckinCase.ZIGBEE_BATTERY) return STALE_ZIGBEE_BATTERY;
        if (selected == CheckinCase.ZIGBEE_MAINS) return STALE_ZIGBEE;
        if (status.type() == null) return STALE_DEFAULT;
        return switch (status.type()) {
            case CAMERA -> STALE_CAMERA;
            case THERMOSTAT, LOCK, SMOKE_ALARM, CO_ALARM,
                 DISHWASHER, WASHING_MACHINE, DRYER, POWER_METER -> STALE_HA;
            default -> STALE_DEFAULT;
        };
    }

    /** The longest interval a person may declare for this device, when its type has a limit (W-181). */
    public Optional<Long> declarationCapMinutes(DeviceStatus status) {
        return DECLARATION_CAPPED.contains(status.type())
            ? Optional.of(resolveWindow(status.deviceId(), status).duration().toMinutes()) : Optional.empty();
    }

    /**
     * W-181: expectedMinutes (lateness, unchanged by any declaration), source, and freshnessMinutes. The last is present
     * only when someone actually stated an interval: a person ("declared") or the device's adapter. A built-in default
     * or the fallback never says how long a reading stays current.
     */
    public Map<String, Object> intervalSource(DeviceStatus status) {
        return intervalSource(status, declarationsOrNone(), resolveWindow(status.deviceId(), status));
    }

    private Map<String, Object> intervalSource(DeviceStatus status,
                                               Map<String, CheckinDeclarations.Declaration> declared, Window window) {
        long expected = window.duration().toMinutes();
        CheckinDeclarations.Declaration declaration = declared == null ? null : declared.get(status.deviceId());
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("expectedMinutes", expected);
        if (declared == null) {
            // The declarations could not be read: a shorter one may exist, so no interval counts for freshness.
            out.put("source", "unknown");
        } else if (declaration != null) {
            long minutes = DECLARATION_CAPPED.contains(status.type())
                ? Math.min(expected, declaration.minutes()) : declaration.minutes();
            out.put("source", "declared");
            out.put("freshnessMinutes", minutes);
        } else {
            String source = window.source();
            out.put("source", source);
            if ("adapter".equals(source)) out.put("freshnessMinutes", expected);
        }
        return out;
    }

    /**
     * Null when the table cannot be read, which is not the same as empty: health still answers, and freshness is
     * withheld for every device rather than falling back to a possibly longer interval.
     */
    private Map<String, CheckinDeclarations.Declaration> declarationsOrNone() {
        try {
            return declarations.all();
        } catch (RuntimeException e) {
            log.warn("Declared check-in intervals could not be read: {}", e.getMessage());
            return null;
        }
    }

    /** Returns a structured health summary for GET /api/system/health. */
    public Map<String, Object> getSystemHealth() {
        List<DeviceStatus> all = registry.visible();
        Set<String> visibleIds = all.stream().map(DeviceStatus::deviceId).collect(java.util.stream.Collectors.toSet());
        long online  = all.stream().filter(d -> "ONLINE".equals(d.state())).count();
        long offline = all.stream().filter(d -> "OFFLINE".equals(d.state())).count();
        long alarm   = all.stream().filter(d -> "ALARM".equals(d.state())).count();
        long unknown = all.stream().filter(d -> "UNKNOWN".equals(d.state())).count();

        List<Map<String, Object>> staleDevices = staleSince.entrySet().stream()
            .filter(e -> visibleIds.contains(e.getKey()))
            .map(e -> Map.<String, Object>of(
                "deviceId", e.getKey(),
                "staleSince", e.getValue().toString(),
                "lastKnownState", lastKnownState.getOrDefault(e.getKey(), "UNKNOWN"),
                "checkinStatus", checkinStatuses.getOrDefault(e.getKey(), CheckinStatus.LATE).name()
            ))
            .toList();

        Map<String, Long> checkinCounts = new LinkedHashMap<>();
        for (CheckinStatus s : CheckinStatus.values()) {
            checkinCounts.put(s.name(), checkinStatuses.entrySet().stream()
                .filter(entry -> visibleIds.contains(entry.getKey()))
                .filter(entry -> entry.getValue() == s).count());
        }

        return Map.of(
            "total", all.size(),
            "online", online,
            "offline", offline,
            "alarm", alarm,
            "unknown", unknown,
            "zigbeeBridge", z2mAdapter.getBridgeState(),
            "staleDevices", staleDevices,
            "checkinStatusCounts", checkinCounts,
            "checkedAt", Instant.now().toString()
        );
    }

    /** Per-device checkin status, keyed by deviceId. Devices not yet checked this cycle are omitted. */
    public Map<String, CheckinStatus> getCheckinStatuses() {
        Map<String, CheckinStatus> visible = new LinkedHashMap<>();
        checkinStatuses.forEach((deviceId, status) -> {
            if (!registry.lifecycleState(deviceId).isPreviouslyExposed()) visible.put(deviceId, status);
        });
        return Map.copyOf(visible);
    }

    /** User-facing lifecycle explanation; avoids a status badge with no reason or next step. */
    public Map<String, Map<String, Object>> getCheckinDetails() {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        Instant now = Instant.now();
        Map<String, CheckinDeclarations.Declaration> declared = declarationsOrNone();
        for (DeviceStatus status : registry.visible()) {
            Window window = resolveWindow(status.deviceId(), status);
            Duration expected = window.duration();
            CheckinStatus checkin = checkinStatuses.getOrDefault(status.deviceId(),
                registry.descriptor(status.deviceId()).filter(DeviceDescriptor::enabled).isPresent()
                    && registry.lifecycleState(status.deviceId()).allowsActiveUse()
                    ? CheckinStatus.ON_SCHEDULE : CheckinStatus.NOT_CONFIGURED);
            boolean battery = isBatteryPowered(status);
            String reason = switch (checkin) {
                case NOT_CONFIGURED -> switch (registry.lifecycleState(status.deviceId())) {
                    case CANDIDATE -> "Discovered as a candidate; make an explicit review decision before health monitoring starts.";
                    case AVAILABLE -> "Accepted and available, but not assigned; save an actual configuration change to start monitoring.";
                    case ASSIGNED -> "Assigned but disabled; enable it to start health monitoring.";
                    case DEFERRED, IGNORED -> "Previously exposed devices are not actively monitored.";
                };
                case ON_SCHEDULE -> Boolean.TRUE.equals(status.attributes().get(DeviceRegistry.AWAITING_FIRST_REPORT))
                    ? "No report since the hub restarted. Waiting for the next one."
                    : isEventDriven(status.type())
                    ? "Event-driven service; resting silence between state changes is expected and healthy, not a sign of failure."
                    : battery
                        ? "Battery device is within its expected reporting window; it may sleep between reports."
                        : "Device checked in within its expected reporting window.";
                case LATE -> "Expected report has not arrived yet; this does not prove the device is offline.";
                case MISSED -> "No report arrived during the full grace window and the device is treated as not responding.";
            };
            Map<String, Object> detail = new LinkedHashMap<>(intervalSource(status, declared, window));
            detail.put("status", checkin.name());
            detail.put("missedAfterMinutes", expected.multipliedBy(MISSED_MULTIPLIER).toMinutes());
            detail.put("minutesSinceLastSeen", Math.max(0, Duration.between(status.lastSeen(), now).toMinutes()));
            detail.put("reason", reason);
            out.put(status.deviceId(), Collections.unmodifiableMap(detail));
        }
        return out;
    }

    public Optional<Instant> getStaleSince(String deviceId) {
        return Optional.ofNullable(staleSince.get(deviceId));
    }
}
