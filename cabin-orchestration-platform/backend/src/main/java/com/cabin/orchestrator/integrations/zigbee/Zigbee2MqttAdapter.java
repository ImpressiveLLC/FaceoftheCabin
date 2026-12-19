package com.cabin.orchestrator.integrations.zigbee;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.DeviceReportingRelationshipRepository;
import com.cabin.orchestrator.devices.model.*;
import com.cabin.orchestrator.events.AlertSeverityClassifier;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.events.OccupancyEdges;
import com.cabin.orchestrator.events.OccupancyHistory;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.signalquality.SignalQualityRegistry;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.eclipse.paho.client.mqttv3.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Bridges one or more Zigbee2MQTT instances into the DeviceRegistry.
 *
 * Every configured bridge shares the same MQTT broker connection
 * ({@code cabin.mqtt.brokerUrl}) but has its own topic prefix and location
 * (see {@code cabin.zigbee.topicPrefixes}/{@code cabin.zigbee.locations},
 * comma-separated and matched by index) — this is how Home's Termux
 * collector (its own Z2M instance, published to this same broker over
 * Tailscale) and Cabin's real 13-device mesh coexist without colliding on
 * retained topics like {@code bridge/state}/{@code bridge/devices}. Each
 * bridge has its own {@code knownFriendlyNames} scope so a friendly name
 * reused across two physical meshes can't cross-contaminate device state.
 *
 * Subscriptions (per bridge, {@code <prefix>} e.g. "zigbee2mqtt"):
 *   {@code <prefix>/bridge/devices}        — device list (device discovery)
 *   {@code <prefix>/bridge/state}          — bridge health (retained; can go stale, see below)
 *   {@code <prefix>/bridge/health}         — periodic non-retained self-report, cross-checks bridge/state
 *   {@code <prefix>/{friendly_name}}       — per-device state updates
 *
 * Publishes (to every configured bridge):
 *   {@code <prefix>/bridge/request/permit_join}   — open/close pairing window
 *   {@code <prefix>/{friendly_name}/set}          — commands to device
 *
 * Device IDs are prefixed with "z2m-" to avoid collision with MQTT/HA
 * devices. Cabin's bridge keeps the original unqualified "z2m-<friendlyName>"
 * scheme (every already-persisted cabin device id — DeviceLifecycleRecord
 * rows, ontology mappings, display configs — stays byte-identical); any
 * other location gets a "z2m-<location>-<friendlyName>" id instead. See
 * {@link #deviceId(ZigbeeBridge, String)}.
 */
@Service
public class Zigbee2MqttAdapter implements MqttCallback {

    private static final Logger log = LoggerFactory.getLogger(Zigbee2MqttAdapter.class);
    private static final String DEVICE_ID_PREFIX = "z2m-";

    @Value("${cabin.mqtt.brokerUrl:tcp://localhost:1883}")
    private String brokerUrl;

    // Comma-separated, same order/count as locationsConfig -- e.g.
    // "zigbee2mqtt,home_z2m" / "cabin,home". Field initializers
    // (not just the @Value default) matter here: plain `new
    // Zigbee2MqttAdapter(...)` unit tests never go through Spring's
    // property injection, so without a literal default these would stay
    // null and buildBridges() would have nothing to parse.
    @Value("${cabin.zigbee.topicPrefixes:zigbee2mqtt}")
    private String topicPrefixesConfig = "zigbee2mqtt";

    @Value("${cabin.zigbee.locations:cabin}")
    private String locationsConfig = "cabin";

    // Found 2026-09-13 (live incident -- cabin's entire 13-device Zigbee
    // mesh silently stopped reaching DeviceRegistry from the moment this
    // class's multi-bridge refactor (67f9745) first deployed, 2026-09-11
    // ~20:14 UTC, surviving 7+ subsequent redeploys with zero live/retained
    // messages ever processed again despite Z2M itself publishing
    // continuously and every subscribe() call being acknowledged without
    // error): this field was still "z2m-adapter-" + UUID.randomUUID() --
    // the exact same anti-pattern MqttBridgeService.connect() documents
    // fixing on 2026-08-15 for the identical reason (setCleanSession(false)
    // below is meaningless if the client id is never the same twice, so
    // the broker never resumes anything, and every restart leaves behind
    // one more abandoned persistent (non-clean) session the broker keeps
    // forever). Never applied here when that fix landed. Root cause of
    // the actual silent-message-loss symptom is not fully confirmed by
    // static review alone -- this is shipped alongside the diagnostic
    // counter below specifically so the next deploy proves (not assumes)
    // whether this was sufficient.
    @Value("${cabin.mqtt.zigbeeClientId:cabin-z2m-adapter}")
    private String clientId = "cabin-z2m-adapter";

    // Diagnostic, added alongside the client-id fix above for the same
    // incident: proves whether messageArrived() is being invoked at all
    // post-connect, rather than leaving that as an assumption the way the
    // original incident investigation had to infer it indirectly (via
    // absence of vendor/model attributes and cabin_event rows). Logged at
    // INFO so it survives without DEBUG enabled; safe to remove once this
    // incident is confirmed resolved across a real restart.
    private final java.util.concurrent.atomic.AtomicLong messagesReceived = new java.util.concurrent.atomic.AtomicLong();

    private List<ZigbeeBridge> bridges;

    private MqttClient client;
    private final DeviceRegistry registry;
    private final EventPublisher eventPublisher;
    private final SignalQualityRegistry signalQualityRegistry;
    private final DeviceReportingRelationshipRepository reportingRelationshipRepository;
    private final OccupancyHistory occupancyHistory;
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();

    // Bridge health is intentionally still a single, shared value across
    // every configured bridge (not per-bridge) -- DeviceHealthMonitor's
    // /api/system/health "zigbeeBridge" field and PlatformInfoService's
    // platform-info panel both consume it as one scalar today, and giving
    // Home its own bridge health surface is a separate, UI-facing change
    // this pass deliberately doesn't take on. Whichever bridge last
    // published wins; device-level state/location correctness (the actual
    // goal here) doesn't depend on this.
    private volatile String bridgeState = "offline";
    private volatile String bridgeVersion = null;

    // Found 2026-09-11: cabin's real bridge/state topic was retained
    // "offline" for at least 4+ days while the bridge was demonstrably up
    // and actively publishing all 13 devices' telemetry the whole time
    // (docker logs showed a continuous stream, container never restarted).
    // Root-caused via the container's own MQTT publish log: Z2M published
    // "online" at 00:04:53 and again at 00:05:49 on 2026-09-07, then BOTH
    // the mosquitto and zigbee2mqtt containers restarted together at
    // 05:04:42 that same morning (docker inspect StartedAt matches to the
    // second) -- and no further "MQTT publish: topic '.../bridge/state'"
    // line appears anywhere in the log after that restart. Whatever
    // mosquitto's persisted retained-message store held at that restart
    // (mosquitto.conf here has `persistence true` with no autosave_interval
    // override, i.e. the 1800s/on-clean-shutdown default) won the race
    // against Z2M's fresh publish, and nothing since has re-asserted the
    // correct value -- the exact same class of bug as the 2026-09-01
    // main_water_valve retained-replay incident below, just triggered by a
    // broker-side restart instead of an adapter-side resubscribe. Mosquitto's
    // own docker logs only went back about 15 minutes when this was
    // investigated (stdout log driver, no retention configured), so the
    // precise trigger at 05:04:42 couldn't be forensically confirmed further
    // -- see docs/MAINTENANCE.md's entry for the full writeup.
    //
    // Rather than chase exactly when a retained flag can silently desync
    // (broker restart ordering, a dropped initial publish before CONNACK,
    // etc.), treat it as unreliable by design and cross-check it against a
    // signal that can't get stuck: zigbee2mqtt/bridge/health, a periodic,
    // NON-retained self-report Z2M has published every ~10 minutes on this
    // install (confirmed live, v2.12.1) containing its own live
    // mqtt.connected view. A stale retained "offline" can't survive more
    // than one of these cycles once this is wired in.
    private volatile Instant lastBridgeHealthOnlineAt = null;

    @Value("${cabin.zigbee.bridgeHealthLivenessWindowMinutes:20}")
    private long bridgeHealthLivenessWindowMinutes = 20;

    /** One configured Zigbee2MQTT instance: its own topic namespace, location, and known-device set. */
    private static final class ZigbeeBridge {
        final String topicPrefix;
        final String location;
        final Set<String> knownFriendlyNames = ConcurrentHashMap.newKeySet();
        /** friendly name -> the registry id its state and availability messages belong to. */
        final Map<String, String> idByFriendlyName = new ConcurrentHashMap<>();
        /** lower-case IEEE address -> the registry id of the device that owns it. Zigbee2MQTT accepts an address wherever a name goes. */
        final Map<String, String> idByIeee = new ConcurrentHashMap<>();
        /** registry id -> friendly name, only for mains devices that expose a readable (GET) state. Bound to this bridge. */
        final Map<String, String> stateReadNameByDeviceId = new ConcurrentHashMap<>();

        ZigbeeBridge(String topicPrefix, String location) {
            this.topicPrefix = topicPrefix;
            this.location = location;
        }

        String prefix() { return topicPrefix + "/"; }
    }

    // Catalog S3b rule shadow (observation only). Optional so existing constructors and tests need no catalog.
    private com.cabin.orchestrator.ontology.DeviceCatalogService catalogService;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setCatalogService(com.cabin.orchestrator.ontology.DeviceCatalogService catalogService) {
        this.catalogService = catalogService;
    }

    @Autowired
    public Zigbee2MqttAdapter(DeviceRegistry registry, EventPublisher eventPublisher,
                               SignalQualityRegistry signalQualityRegistry,
                               DeviceReportingRelationshipRepository reportingRelationshipRepository,
                               OccupancyHistory occupancyHistory) {
        this.registry = registry;
        this.eventPublisher = eventPublisher;
        this.signalQualityRegistry = signalQualityRegistry;
        this.reportingRelationshipRepository = reportingRelationshipRepository;
        this.occupancyHistory = occupancyHistory;
    }

    /** Convenience constructor for tests that don't need occupancy history to survive a restart. */
    public Zigbee2MqttAdapter(DeviceRegistry registry, EventPublisher eventPublisher,
                               SignalQualityRegistry signalQualityRegistry,
                               DeviceReportingRelationshipRepository reportingRelationshipRepository) {
        this(registry, eventPublisher, signalQualityRegistry, reportingRelationshipRepository,
            deviceId -> java.util.Optional.empty());
    }

    /** Convenience constructor for isolated unit tests that don't care about D7 persistence. */
    public Zigbee2MqttAdapter(DeviceRegistry registry, EventPublisher eventPublisher,
                               SignalQualityRegistry signalQualityRegistry) {
        this(registry, eventPublisher, signalQualityRegistry, new DeviceReportingRelationshipRepository() {
            @Override public void upsert(DeviceReportingRelationship relationship) { }
            @Override public List<DeviceReportingRelationship> findByDevice(String deviceId) { return List.of(); }
            @Override public Map<String, List<DeviceReportingRelationship>> loadAll() { return Map.of(); }
        });
    }

    /**
     * Lazily built, then cached. Safe to call from either connect() or a
     * messageArrived() callback regardless of ordering: Spring resolves
     * every @Value field before @PostConstruct runs, and no MQTT message
     * can arrive before connect() has a client to receive it on, so by the
     * time this is first called the config fields already hold their real
     * values (Spring-injected in production, the literal field defaults in
     * a bare `new Zigbee2MqttAdapter(...)` unit test).
     */
    private List<ZigbeeBridge> bridges() {
        if (bridges == null) {
            bridges = buildBridges(topicPrefixesConfig, locationsConfig);
        }
        return bridges;
    }

    /** Package-private test hook: configures multiple bridges without a Spring context/property injection. */
    void configureBridgesForTest(String topicPrefixesCsv, String locationsCsv) {
        this.topicPrefixesConfig = topicPrefixesCsv;
        this.locationsConfig = locationsCsv;
        this.bridges = null;
    }

    private static List<ZigbeeBridge> buildBridges(String prefixesCsv, String locationsCsv) {
        List<String> prefixes = splitCsv(prefixesCsv);
        List<String> locations = splitCsv(locationsCsv);
        if (prefixes.isEmpty()) prefixes = List.of("zigbee2mqtt");
        List<ZigbeeBridge> result = new ArrayList<>();
        for (int i = 0; i < prefixes.size(); i++) {
            String location = i < locations.size() ? locations.get(i) : "cabin";
            result.add(new ZigbeeBridge(prefixes.get(i), location));
        }
        return result;
    }

    private static List<String> splitCsv(String csv) {
        List<String> out = new ArrayList<>();
        if (csv == null) return out;
        for (String part : csv.split(",")) {
            String trimmed = part.trim();
            if (!trimmed.isEmpty()) out.add(trimmed);
        }
        return out;
    }

    /** Which configured bridge a topic belongs to, or null if it matches none of them. */
    private ZigbeeBridge resolveBridge(String topic) {
        for (ZigbeeBridge bridge : bridges()) {
            if (topic.startsWith(bridge.prefix())) return bridge;
        }
        return null;
    }

    private static String deviceId(ZigbeeBridge bridge, String friendlyName) {
        String slug = friendlyName.replace(" ", "_");
        return "cabin".equals(bridge.location)
            ? DEVICE_ID_PREFIX + slug
            : DEVICE_ID_PREFIX + bridge.location + "-" + slug;
    }

    /** The id a friendly name's messages belong to: the identity-reconciled id, else the name's own slug. */
    private static String knownDeviceId(ZigbeeBridge bridge, String friendlyName) {
        String known = bridge.idByFriendlyName.get(friendlyName);
        return known != null ? known : deviceId(bridge, friendlyName);
    }

    /**
     * A Zigbee device keeps its registry id when its Z2M friendly name changes (2026-10-24, the
     * Sonoff S61 dehumidifier switch: renamed in Z2M after it was assigned as z2m-0xa4c1...).
     * Slugging the new name registered a second, candidate row that received every reading
     * while the assigned, canonical row stayed empty, so its Monitoring card lost power and
     * ON/OFF. The assigned row is found by IEEE address: a legacy id named by the address, or a
     * registered Zigbee row of this location that records the same address.
     */
    private String reconcileDeviceId(ZigbeeBridge bridge, String friendlyName, String ieee) {
        String slugId = deviceId(bridge, friendlyName);
        if (!ieee.matches("0x[0-9a-f]{16}")) return slugId;
        String legacyId = deviceId(bridge, ieee);
        if (!legacyId.equals(slugId) && registry.get(legacyId) != null) return legacyId;
        List<String> matches = registry.all().stream()
            .filter(s -> s.deviceId().startsWith(DEVICE_ID_PREFIX) && !s.deviceId().equals(slugId))
            .filter(s -> bridge.location.equals(s.location()))
            .filter(s -> ieee.equalsIgnoreCase(String.valueOf(s.attributes().get("ieeeAddress"))))
            .filter(s -> "ASSIGNED".equals(s.attributes().get("deviceLifecycle")))
            .map(DeviceStatus::deviceId).toList();
        return matches.size() == 1 ? matches.get(0) : slugId;
    }

    /** What the adapter's own inference proposes for a device, from its latest bridge/devices. */
    public record InferredShape(DeviceType type, Set<DeviceCapability> capabilities) {}

    private final Map<String, InferredShape> inferredShapes = new ConcurrentHashMap<>();

    /** W-93: the proposed type and capabilities for a registered Zigbee device; empty until bridge/devices arrived. */
    public Optional<InferredShape> inferredShape(String deviceId) {
        return Optional.ofNullable(inferredShapes.get(deviceId));
    }

    @PostConstruct
    public void connect() {
        try {
            client = new ProbeClient(brokerUrl, clientId);
            client.setCallback(this);
            MqttConnectOptions opts = new MqttConnectOptions();
            opts.setAutomaticReconnect(true);
            opts.setCleanSession(false);
            client.connect(opts);
            for (ZigbeeBridge bridge : bridges()) {
                client.subscribe(bridge.prefix() + "bridge/devices", 1);
                client.subscribe(bridge.prefix() + "bridge/state", 1);
                client.subscribe(bridge.prefix() + "#", 0);
            }
            log.info("Zigbee2MQTT adapter connected to {} ({} bridge(s): {})",
                brokerUrl, bridges().size(), bridges().stream().map(b -> b.topicPrefix + "=" + b.location).toList());
        } catch (MqttException e) {
            log.warn("Zigbee2MQTT adapter connect failed (Z2M may not be running): {}", e.getMessage());
        }
    }

    @Override
    public void messageArrived(String topic, MqttMessage message) {
        long count = messagesReceived.incrementAndGet();
        // 2026-09-13 incident (see docs/MAINTENANCE.md's Zigbee mesh silent
        // outage entry): logged every message at full verbosity while
        // diagnosing that outage; dialed back to this cadence now that it's
        // confirmed resolved. A permanent low-noise liveness signal --
        // count staying frozen (no new log line for several minutes while
        // Z2M's own logs keep showing publishes) is the same "callback
        // stopped receiving anything" symptom that incident had, and is
        // the fastest first check for a repeat.
        if (count == 1 || count % 500 == 0) {
            log.info("Z2M messageArrived count={} (most recent topic: {})", count, topic);
        }
        try {
            String payload = new String(message.getPayload());
            // isRetained() is true only when the broker is replaying its last-known
            // value because we just (re)subscribed -- e.g. after a cabin-backend
            // restart -- not when a device genuinely publishes something new while
            // we're already listening. Found 2026-09-01: a backend redeploy
            // resubscribed this adapter to zigbee2mqtt/#, Mosquitto replayed
            // main_water_valve's old retained availability/state, and this handler
            // stamped it with Instant.now() same as a live message -- making a
            // physically-dead valve (silent since 2026-08-21) briefly show a fresh
            // lastSeen and "back online" for exactly one health-check cycle before
            // going stale again. See handleAvailability/handleDeviceState below.
            boolean retained = message.isRetained();
            ZigbeeBridge bridge = resolveBridge(topic);
            if (bridge == null) return; // not one of our configured bridges
            String prefix = bridge.prefix();
            if (topic.equals(prefix + "bridge/devices")) {
                handleBridgeDeviceList(bridge, payload);
            } else if (topic.equals(prefix + "bridge/state")) {
                handleBridgeState(payload);
            } else if (topic.equals(prefix + "bridge/info")) {
                handleBridgeInfo(payload);
            } else if (topic.equals(prefix + "bridge/health")) {
                handleBridgeHealth(payload, retained);
            } else if (!topic.contains("/set") && !topic.contains("/get")) {
                String friendlyName = topic.substring(prefix.length());
                if (friendlyName.endsWith("/availability")) {
                    // Z2M availability is the authoritative online/offline signal — use it directly
                    String name = friendlyName.substring(0, friendlyName.lastIndexOf("/availability"));
                    if (bridge.knownFriendlyNames.contains(name)) handleAvailability(bridge, name, payload, retained);
                } else if (!friendlyName.startsWith("bridge/") && bridge.knownFriendlyNames.contains(friendlyName)) {
                    handleDeviceState(bridge, friendlyName, payload, retained);
                }
            }
        } catch (Exception e) {
            log.warn("Z2M message processing error on {}: {}", topic, e.getMessage());
        }
    }

    private void handleBridgeState(String payload) {
        try {
            JsonNode node = mapper.readTree(payload);
            bridgeState = node.has("state") ? node.get("state").asText() : payload.trim();
            log.debug("Z2M bridge state: {}", bridgeState);
        } catch (Exception e) {
            bridgeState = payload.trim();
        }
    }

    /**
     * zigbee2mqtt/bridge/health -- periodic (this install: ~every 10 min),
     * NOT retained. Z2M generates this fresh each cycle from its own live
     * mqtt.connected view, so unlike bridge/state it can never be "handed
     * back stale by the broker" -- there's no old copy to hand back. Used
     * by getBridgeState() to override a retained bridge/state that's stuck
     * "offline" behind a genuinely healthy connection (see this class's own
     * 2026-09-11 comment above lastBridgeHealthOnlineAt). A retained==true
     * health message would be surprising (Z2M doesn't retain this topic),
     * but is still rejected defensively since the whole point is that only
     * a fresh report proves anything "just now".
     */
    private void handleBridgeHealth(String payload, boolean retained) {
        if (retained) return;
        try {
            JsonNode node = mapper.readTree(payload);
            if (node.path("mqtt").path("connected").asBoolean(false)) {
                lastBridgeHealthOnlineAt = Instant.now();
            }
        } catch (Exception e) {
            log.warn("Failed to parse Z2M bridge/health: {}", e.getMessage());
        }
    }

    /** zigbee2mqtt/bridge/info -- retained, published on startup/config change. Version only, for the platform-info panel. */
    private void handleBridgeInfo(String payload) {
        try {
            JsonNode node = mapper.readTree(payload);
            if (node.has("version")) {
                bridgeVersion = node.get("version").asText();
                log.debug("Z2M bridge version: {}", bridgeVersion);
            }
        } catch (Exception e) {
            log.warn("Failed to parse Z2M bridge/info: {}", e.getMessage());
        }
    }

    // The bridge name cache can outlive a configuration move. Serialize the final
    // ownership check and status write with that move, keeping publication outside.
    private boolean updateIfStillOnBridge(DeviceStatus status) {
        return registry.withDeviceLock(status.deviceId(), () -> {
            if (registry.movedOffZigbeeBridge(status.deviceId())) return false;
            registry.update(status);
            return true;
        });
    }

    private void handleAvailability(ZigbeeBridge bridge, String friendlyName, String payload, boolean retained) {
        String deviceId = knownDeviceId(bridge, friendlyName);
        try {
            JsonNode node = mapper.readTree(payload);
            String avail = node.has("state") ? node.get("state").asText() : payload.trim();
            DeviceStatus existing = registry.get(deviceId);
            if (existing == null) return;
            String newState = "online".equalsIgnoreCase(avail) ? "ONLINE" : "OFFLINE";
            // A retained replay only proves what the broker last cached, not that
            // the device said anything just now -- keep the prior lastSeen so a
            // reconnect/resubscribe can't reset the staleness clock on its own.
            Instant lastSeen = retained ? existing.lastSeen() : Instant.now();
            // Only update state, preserve existing attributes
            if (!updateIfStillOnBridge(new DeviceStatus(
                deviceId, existing.type(), existing.name(), newState,
                lastSeen, existing.attributes(), existing.location()))) return;
            log.debug("Z2M availability: {} -> {}{}", friendlyName, newState, retained ? " (retained replay)" : "");
        } catch (Exception e) {
            log.warn("Failed to parse Z2M availability for {}: {}", friendlyName, e.getMessage());
        }
    }

    /**
     * Parses the zigbee2mqtt/bridge/devices array and refreshes every device.
     * Each element has: ieee_address, friendly_name, type, definition.exposes[]
     */
    private void handleBridgeDeviceList(ZigbeeBridge bridge, String payload) {
        try {
            JsonNode devices = mapper.readTree(payload);
            if (!devices.isArray()) return;
            log.debug("Z2M bridge/devices for {}: processing {} device(s)", bridge.topicPrefix, devices.size());
            int processed = 0;
            Set<String> listedIds = new java.util.HashSet<>();
            for (JsonNode device : devices) {
                String friendlyName = device.path("friendly_name").asText(null);
                if (friendlyName == null || friendlyName.equals("Coordinator")) continue;
                processed++;
                String ieee = device.path("ieee_address").asText("").toLowerCase(Locale.ROOT);
                String deviceId = reconcileDeviceId(bridge, friendlyName, ieee);
                if (registry.movedOffZigbeeBridge(deviceId)) {
                    bridge.knownFriendlyNames.remove(friendlyName);
                    bridge.stateReadNameByDeviceId.remove(deviceId);
                    continue;
                }
                bridge.knownFriendlyNames.add(friendlyName);
                bridge.idByFriendlyName.put(friendlyName, deviceId);
                listedIds.add(deviceId);
                if (ieee.matches("0x[0-9a-f]{16}")) bridge.idByIeee.put(ieee, deviceId);

                JsonNode definition = device.path("definition");
                Set<DeviceCapability> caps = inferCapabilities(definition);
                DeviceType type = inferType(definition, caps, friendlyName);
                if (catalogService != null) {
                    // S3b: the catalog's rules on the identical input; only a hash of the read fields is kept.
                    Map<String, Object> read = new java.util.LinkedHashMap<>();
                    for (String key : List.of("model", "description", "vendor", "exposes")) read.put(key, definition.path(key));
                    read.put("caps", caps.stream().map(Enum::name).sorted().toList());
                    read.put("friendly_name", friendlyName);
                    catalogService.observe(deviceId, com.cabin.orchestrator.ontology.CatalogRuleEvaluator.SiteInput
                        .zigbee(definition, caps, friendlyName), type, read);
                }
                inferredShapes.put(deviceId, new InferredShape(type, Set.copyOf(caps)));
                List<String> vendorReportedFields = extractVendorReportedFields(definition, type);

                DeviceDescriptor desc = new DeviceDescriptor(
                    deviceId,
                    friendlyName,
                    type,
                    caps,
                    "mqtt",
                    bridge.prefix() + friendlyName,
                    false,
                    bridge.location
                );
                Map<String, Object> discovery = new LinkedHashMap<>();
                discovery.put("discoveredFrom", "Zigbee2MQTT bridge/devices");
                discovery.put("model", definition.path("model").asText(""));
                discovery.put("vendor", definition.path("vendor").asText(""));
                if (ieee.matches("0x[0-9a-f]{16}")) discovery.put("ieeeAddress", ieee);
                discovery.put("smartSwitch", isSmartSwitch(definition, friendlyName));
                discovery.put("sourceReportedFields", vendorReportedFields);
                // D7 (docs/ontology/DECISIONS.md): forwarded wholesale to
                // cabin-discovery via DiscoveryServiceClient's discoveryAttributes
                // passthrough -- its LocalCatalogProvider uses this for a free,
                // vendor-confirmed match with zero network call, before ever
                // trying a paid/AI lookup. Omitted entirely (not an empty list)
                // when there's nothing real to report, so the Python side's
                // simple truthiness check can't mistake "we checked and found
                // nothing" for "we never checked."
                if (!vendorReportedFields.isEmpty()) {
                    discovery.put("vendorReportedFields", vendorReportedFields);
                }
                String powerSource = device.path("power_source").asText(
                    definition.path("power_source").asText("unknown"));
                discovery.put("powerSource", powerSource);
                if (powerSource.toLowerCase(Locale.ROOT).startsWith("mains") && hasReadableState(definition.path("exposes"))) {
                    bridge.stateReadNameByDeviceId.put(deviceId, friendlyName);
                } else {
                    bridge.stateReadNameByDeviceId.remove(deviceId);
                }
                if ("battery".equalsIgnoreCase(powerSource)) {
                    discovery.put("expectedCheckinMinutes", 1560); // 26h: accommodates daily sleepy-device reports
                } else {
                    // A nullable discovery value is an explicit removal in the
                    // registry. Otherwise a device reclassified as mains-powered
                    // would retain its stale 26-hour battery grace window.
                    discovery.put("expectedCheckinMinutes", null);
                }
                // #965: a configuration move must wait until this device's evidence is committed.
                // Reuse the registry monitor, then take the database write, never the reverse.
                registry.withDeviceLock(deviceId, () -> {
                    boolean firstSeen = registry.registerCandidate(desc, discovery);
                    if (registry.movedOffZigbeeBridge(deviceId)) return null;
                    if (firstSeen) log.info("Z2M discovered new device: {} ({})", friendlyName, type);
                    else log.debug("Z2M refreshed device: {} ({})", friendlyName, type);

                    // Composite exposes can repeat a field. PostgreSQL may update each key only once.
                    Instant now = Instant.now();
                    reportingRelationshipRepository.upsertAll(vendorReportedFields.stream().distinct()
                        .map(field -> new DeviceReportingRelationship(
                            deviceId, field, field, ConfirmationSource.VENDOR_SPEC, now))
                        .toList());
                    return null;
                });
            }
            // A device this list no longer carries loses state-read eligibility at once (fails closed).
            bridge.stateReadNameByDeviceId.keySet().retainAll(listedIds);
            // 2026-09-13 incident: Z2M's own retained bridge/devices had
            // gone stale at "just the Coordinator" (its on-disk database.db
            // still had all 13 real devices -- confirmed live -- Z2M simply
            // hadn't re-published a fresh list in a long time), which
            // silently starved knownFriendlyNames and made every real
            // device-state message get dropped by the gate in
            // messageArrived() even after the client-id fix restored the
            // MQTT connection itself. processed==0 on a non-empty bridge
            // that has ever had real devices is exactly that symptom --
            // surfaced at WARN so it doesn't take another live outage
            // report to notice. Fixed live by restarting the zigbee2mqtt
            // container (forces a fresh republish from its intact
            // database) -- see docs/MAINTENANCE.md for the full incident
            // and the self-healing question of whether this should become
            // an automated periodic check instead.
            if (processed == 0 && devices.size() > 0) {
                log.warn("Z2M bridge/devices for {}: payload had {} entrie(s) but 0 real devices (Coordinator-only?) -- "
                    + "if this bridge previously had known devices, Z2M's own retained device list may be stale; "
                    + "see docs/MAINTENANCE.md's 2026-09-13 Zigbee mesh outage entry", bridge.topicPrefix, devices.size());
            } else {
                log.debug("Z2M bridge/devices for {}: all {} device(s) processed successfully", bridge.topicPrefix, processed);
            }
        } catch (Exception e) {
            log.warn("Failed to parse Z2M device list: {}", e.getMessage(), e);
        }
    }

    /**
     * Handles per-device state messages. The Z2M payload is a flat JSON object
     * with property names matching the 'property' fields from definition.exposes.
     * Unknown properties are stored in attributes as-is.
     */
    private void handleDeviceState(ZigbeeBridge bridge, String friendlyName, String payload, boolean retained) {
        String deviceId = knownDeviceId(bridge, friendlyName);
        try {
            JsonNode node = mapper.readTree(payload);
            if (!node.isObject()) return;

            DeviceStatus existing = registry.get(deviceId);
            if (existing == null) return; // not registered yet; bridge/devices will handle it

            Boolean previousOccupancy = existing.attributes().get("occupancy") instanceof Boolean b ? b : null;
            Map<String, Object> attrs = new LinkedHashMap<>(existing.attributes());
            // Z2M publishes null for a property the device has not reported yet (a new plug's
            // power, voltage, current and energy). Storing the text "null" over a real earlier
            // reading, or as a "reading" at all, is what showed "unknown" on the dashboard.
            // "provenance" is the adapter's own word for what arrived (CabinEvent.Provenance); a device cannot set it.
            attrs.remove("provenance");
            List<String> receivedKeys = new ArrayList<>();
            node.fields().forEachRemaining(e -> {
                if ("provenance".equals(e.getKey())) return;
                if (!e.getValue().isNull()) receivedKeys.add(e.getKey());
                if (!e.getValue().isNull()) attrs.put(e.getKey(), jsonNodeToValue(e.getValue()));
                else if (Set.of("power", "energy", "voltage", "current").contains(e.getKey()))
                    attrs.remove(e.getKey());
            });

            String state = deriveState(attrs, existing.type());
            // See messageArrived's own comment: a retained replay is Mosquitto
            // handing back its last cached value on (re)subscribe, not a fresh
            // report -- preserve the prior lastSeen instead of resetting the
            // staleness clock, and skip the cabin_event write below since
            // nothing actually happened just now.
            Instant lastSeen = retained ? existing.lastSeen() : Instant.now();
            if (!updateIfStillOnBridge(new DeviceStatus(
                deviceId, existing.type(), existing.name(), state,
                lastSeen, attrs, existing.location()))) return;
            // PROTOTYPE, 2026-08-08 -- see SignalQualityRegistry's own
            // comment. linkquality was already parsed into attrs on every
            // message (deriveState below already reads it); this just
            // also trends it so a future evaluation pass has real history
            // to look at, not just the always-overwritten latest value.
            if (attrs.get("linkquality") instanceof Number lqi) {
                signalQualityRegistry.record(deviceId, lqi.intValue());
            }

            if (retained) return;

            // Same publish MqttBridgeService.handleDeviceMessage() does for
            // non-Zigbee devices — this adapter was updating DeviceRegistry
            // (live state) without ever writing to cabin_event, so Zigbee
            // motion/contact/etc. activity never showed up in event history.
            Instant now = Instant.now();
            CabinEvent event = new CabinEvent(
                UUID.randomUUID().toString(), deviceId, "TELEMETRY",
                AlertSeverityClassifier.classify(attrs), now, attrs,
                // A retained replay returned above, so whatever reaches here is a live message.
                new CabinEvent.Provenance(1, List.copyOf(receivedKeys), false));
            eventPublisher.publish(event);

            // Z2M repeats the sensor's whole state -- occupancy included -- on
            // every battery/linkquality report, so the TELEMETRY row above can't
            // say when motion actually started. Publish the transition itself
            // as its own durable event; see OccupancyEdges.
            if (attrs.get("occupancy") instanceof Boolean current) {
                Boolean previous = previousOccupancy;
                if (previous == null) previous = occupancyHistory.lastKnown(deviceId).orElse(null);
                OccupancyEdges.edge(deviceId, previous, current, now, existing.location())
                    .ifPresent(eventPublisher::publish);
            }
        } catch (Exception e) {
            log.warn("Failed to parse Z2M state for {}: {}", friendlyName, e.getMessage());
        }
    }

    /**
     * Smart-switch evidence (#248, UC-21 / W-102): a writable on/off relay state, not any
     * writable setting and not power-like numbers. Counts a binary {@code state} (or a
     * per-endpoint {@code state_l1}, {@code state_left}...) with set access, at the top level or
     * inside a {@code switch}/composite expose. Lights, locks, covers, fans and climate controls
     * also carry a writable binary state but are not smart switches, so their subtrees are
     * skipped, and so are configuration/diagnostic settings. A water-valve actuator exposes the
     * same on/off shape; it is a safety shut-off, not a smart switch, so it is excluded by its
     * definition text or friendly name. A leak or smoke sensor with a siren state is excluded too.
     */
    /** A valve actuator can be a plain "1 gang switch" to Z2M (Tuya TS0001), so the friendly name counts. */
    private boolean isValveActuator(JsonNode definition, String friendlyName) {
        return (definition.path("description").asText("") + " " + definition.path("model").asText("")
            + " " + friendlyName).toLowerCase(Locale.ROOT).contains("valve");
    }

    private boolean isSmartSwitch(JsonNode definition, String friendlyName) {
        // A leak or smoke sensor's siren "state" is not a load relay either.
        if (isValveActuator(definition, friendlyName)) return false;
        if (hasExposeProperty(definition.path("exposes"), "water_leak")
                || hasExposeProperty(definition.path("exposes"), "smoke")) return false;
        return hasRelay(definition.path("exposes"));
    }

    private static final Set<String> NON_RELAY_EXPOSE_TYPES = Set.of("light", "lock", "cover", "fan", "climate");

    private boolean hasRelay(JsonNode exposes) {
        if (!exposes.isArray()) return false;
        for (JsonNode expose : exposes) {
            String type = expose.path("type").asText("");
            if (NON_RELAY_EXPOSE_TYPES.contains(type)) continue;
            String category = expose.path("category").asText("");
            if ("binary".equals(type) && !"config".equals(category) && !"diagnostic".equals(category)
                    && (expose.path("access").asInt(1) & 2) != 0
                    && (isRelayStateKey(expose.path("name").asText(""))
                        || isRelayStateKey(expose.path("property").asText("")))) return true;
            if (hasRelay(expose.path("features"))) return true;
        }
        return false;
    }

    private static boolean isRelayStateKey(String key) {
        return key.equals("state") || key.matches("state_[a-z0-9]+");
    }

    /**
     * Infers DeviceCapabilities from definition.exposes[].
     * Handles generic feature types ('binary', 'numeric', 'enum') and
     * composite features that have sub-features (e.g. water_leak_buzzer
     * nested under a composite).
     *
     * #248: a writable configuration setting (category "config", e.g. temperature_calibration)
     * is not a command, and a diagnostic or battery voltage is not power monitoring. Voltage
     * counts toward POWER_MONITOR only on a device that also reports power, energy or current
     * (D13 / D15: voltage and current are dual-use and need device context).
     */
    private Set<DeviceCapability> inferCapabilities(JsonNode definition) {
        Set<DeviceCapability> caps = new HashSet<>();
        if (definition.isMissingNode()) {
            caps.add(DeviceCapability.TELEMETRY);
            return caps;
        }
        JsonNode exposes = definition.path("exposes");
        if (!exposes.isArray()) {
            caps.add(DeviceCapability.TELEMETRY);
            return caps;
        }
        for (JsonNode expose : exposes) {
            processExpose(expose, caps);
        }
        if (caps.contains(DeviceCapability.POWER_MONITOR) && !hasElectricalMetering(exposes)) {
            caps.remove(DeviceCapability.POWER_MONITOR);
        }
        if (caps.isEmpty()) caps.add(DeviceCapability.TELEMETRY);
        return caps;
    }

    /** Power, energy or current reported as a measurement (not a config limit, not diagnostic). */
    private boolean hasElectricalMetering(JsonNode exposes) {
        if (!exposes.isArray()) return false;
        for (JsonNode expose : exposes) {
            String category = expose.path("category").asText("");
            String property = expose.path("property").asText(expose.path("name").asText(""));
            if ("numeric".equals(expose.path("type").asText("")) && !"config".equals(category)
                    && !"diagnostic".equals(category)
                    && (property.equals("power") || property.startsWith("power_")
                        || property.equals("energy") || property.startsWith("energy_")
                        || property.equals("current") || property.startsWith("current_"))
                    && !property.contains("limit") && !property.contains("threshold")
                    && !property.contains("calibration") && !property.contains("outage")) return true;
            if (hasElectricalMetering(expose.path("features"))) return true;
        }
        return false;
    }

    private void processExpose(JsonNode expose, Set<DeviceCapability> caps) {
        String type = expose.path("type").asText("");
        String property = expose.path("property").asText("");
        String name = expose.path("name").asText("");
        int access = expose.path("access").asInt(1);
        String category = expose.path("category").asText("");
        // A configuration setting is writable but is not a command (#248).
        boolean writable = (access & 2) != 0 && !"config".equals(category);

        switch (type) {
            case "binary" -> {
                if (property.contains("water_leak") || property.contains("smoke") ||
                    property.contains("alarm") || property.contains("tamper")) {
                    caps.add(DeviceCapability.ALARM);
                } else if (property.contains("occupancy") || property.contains("presence")) {
                    caps.add(DeviceCapability.PRESENCE);
                } else if (property.contains("contact")) {
                    // A reed contact reports open/closed; it controls no access (a door contact
                    // was typed LOCK from ACCESS_CONTROL when its description lacked "contact").
                    caps.add(DeviceCapability.TELEMETRY);
                    if (writable) caps.add(DeviceCapability.COMMAND);
                } else if (property.contains("lock")) {
                    if (writable) caps.add(DeviceCapability.COMMAND);
                    caps.add(DeviceCapability.ACCESS_CONTROL);
                } else {
                    caps.add(DeviceCapability.TELEMETRY);
                    if (writable) caps.add(DeviceCapability.COMMAND);
                }
            }
            case "numeric" -> {
                caps.add(DeviceCapability.TELEMETRY);
                if (writable) caps.add(DeviceCapability.COMMAND);
                if (property.contains("power") || property.contains("energy") ||
                    property.contains("current") || property.contains("voltage")) {
                    caps.add(DeviceCapability.POWER_MONITOR);
                }
            }
            case "enum" -> {
                caps.add(DeviceCapability.TELEMETRY);
                if (writable) caps.add(DeviceCapability.COMMAND);
            }
            case "climate" -> {
                caps.add(DeviceCapability.TELEMETRY);
                caps.add(DeviceCapability.COMMAND);
                caps.add(DeviceCapability.CLIMATE);
            }
            case "lock" -> {
                caps.add(DeviceCapability.COMMAND);
                caps.add(DeviceCapability.ACCESS_CONTROL);
            }
            case "switch", "light", "fan", "cover" -> {
                // Z2M groups a controllable device's writable state under one of these
                // specific types; the top level carries no access flag. Without recursing,
                // a plug with no other writable setting (Sonoff S61SZBTPB, found
                // 2026-10-21) was registered with no COMMAND capability at all.
                JsonNode features = expose.path("features");
                if (features.isArray()) {
                    for (JsonNode sub : features) processExpose(sub, caps);
                }
                caps.add(DeviceCapability.TELEMETRY);
            }
            case "composite" -> {
                // Recurse into sub-features (e.g. water_leak_buzzer on THIRDREALITY)
                JsonNode features = expose.path("features");
                if (features.isArray()) {
                    for (JsonNode sub : features) processExpose(sub, caps);
                }
            }
            default -> {
                caps.add(DeviceCapability.TELEMETRY);
                if (writable) caps.add(DeviceCapability.COMMAND);
            }
        }
    }

    // D7 (docs/ontology/DECISIONS.md), Option B: the real reporting-
    // relationship names docs/ontology/schema/device-reporting-relationship.schema.json
    // recognizes -- deliberately closed, matching that schema's own enum,
    // not every numeric key Z2M happens to expose. Confirmed live against
    // z2m-temp_kitchen's real exposes[] (2026-08-29) that a naive "every
    // numeric expose" mapping would have wrongly included temperature_calibration/
    // humidity_calibration (category: "config", i.e. a writable setting, not
    // a reported measurement) and linkquality (a real diagnostic value, not
    // an environmental/utility measurement type this schema models) --
    // filtering on both category and the closed D7MeasurementTypes vocabulary
    // is why the exclusion holds even for a device whose exposes happen to
    // use the same "numeric" type for a setting as for a real reading.
    // (voltage/current used to be excluded here too, on the same
    // "diagnostic, not measurement" reasoning -- D15, 2026-09-05, ratifies
    // them as real measurement types specifically for power-monitoring
    // devices, so they're now in D7MeasurementTypes like everything else.)
    //
    // Fixed 2026-09-05: this used to be a second, independent Set literal
    // instead of calling D7MeasurementTypes -- despite that class's own doc
    // comment already claiming this adapter used it, it never actually did,
    // so the two vocabularies could silently drift. Found while adding D15's
    // three new values; now there is exactly one place to extend.

    // D16 (Reporting Topics IA), Cowork ratification 2026-09-05: motion/
    // contact/leak service entities never existed at all before this --
    // confirmed live no device_reporting_relationship row existed for any
    // of z2m-motion_entry/z2m-door_front_contact/z2m-leak_mech_room's actual
    // binary reading (only their incidental numeric battery/voltage rows
    // did), because this method only ever captured "numeric" exposes.
    // DeviceType-keyed, not bare-field-name-keyed, per Cowork's own
    // refinement (same reasoning as the voltage/current device-context fix
    // right below in the vocabulary comment): a field name alone isn't a
    // safe signal on its own, so this only recognizes a device's binary
    // presence reading when the device is actually classified as the
    // matching DeviceType -- not "every binary expose named occupancy/
    // contact/water_leak regardless of what kind of device sent it."
    private static final Map<DeviceType, String> PRESENCE_FIELD_BY_DEVICE_TYPE = Map.of(
        DeviceType.MOTION_SENSOR, "occupancy",
        DeviceType.CONTACT_SENSOR, "contact",
        DeviceType.WATER_LEAK_SENSOR, "water_leak"
    );

    private List<String> extractVendorReportedFields(JsonNode definition, DeviceType deviceType) {
        List<String> fields = new ArrayList<>();
        JsonNode exposes = definition.path("exposes");
        if (exposes.isArray()) {
            for (JsonNode expose : exposes) collectVendorReportedFields(expose, fields, deviceType);
        }
        return fields;
    }

    private void collectVendorReportedFields(JsonNode expose, List<String> fields, DeviceType deviceType) {
        String type = expose.path("type").asText("");
        if ("composite".equals(type)) {
            JsonNode features = expose.path("features");
            if (features.isArray()) {
                for (JsonNode sub : features) collectVendorReportedFields(sub, fields, deviceType);
            }
            return;
        }
        String category = expose.path("category").asText("");
        String name = expose.path("name").asText("");
        boolean recognizedNumeric = "numeric".equals(type) && !"config".equals(category);
        boolean recognizedPresenceSignal = "binary".equals(type) && name.equals(PRESENCE_FIELD_BY_DEVICE_TYPE.get(deviceType));
        if ((recognizedNumeric || recognizedPresenceSignal) && D7MeasurementTypes.toMeasurementType(name).isPresent()) {
            fields.add(name);
        }
    }

    private boolean hasExposeProperty(JsonNode exposes, String name) {
        if (!exposes.isArray()) return false;
        for (JsonNode expose : exposes) {
            String property = expose.path("property").asText(expose.path("name").asText(""));
            if (property.equals(name) && !"config".equals(expose.path("category").asText(""))) return true;
            if (hasExposeProperty(expose.path("features"), name)) return true;
        }
        return false;
    }

    private DeviceType inferType(JsonNode definition, Set<DeviceCapability> caps, String friendlyName) {
        String model = definition.path("model").asText("").toLowerCase();
        String desc = definition.path("description").asText("").toLowerCase();
        String vendor = definition.path("vendor").asText("").toLowerCase();

        if (model.contains("snzb-05") || desc.contains("water leak")) return DeviceType.WATER_LEAK_SENSOR;
        if (model.contains("snzb-03") || desc.contains("motion"))      return DeviceType.MOTION_SENSOR;
        if (model.contains("snzb-04") || desc.contains("contact"))     return DeviceType.CONTACT_SENSOR;
        if (model.contains("snzb-02") || desc.contains("temperature")) return DeviceType.TEMPERATURE_SENSOR;
        // A switch or plug that also measures power is a power meter (the dashboard's power
        // tile, the power monitoring page and the power-draw suggestions all key on this type).
        // Checked before the generic switch rule below, which would otherwise win because most
        // Z2M descriptions say "switch".
        if (isValveActuator(definition, friendlyName) && hasRelay(definition.path("exposes")))
            return DeviceType.WATER_VALVE;
        if (isSmartSwitch(definition, friendlyName)
                || (caps.contains(DeviceCapability.POWER_MONITOR)
                    && (desc.contains("switch") || desc.contains("plug") || desc.contains("outlet") || desc.contains("relay"))))
            return DeviceType.POWER_METER;
        if (model.contains("zbminir") || desc.contains("switch"))      return DeviceType.HOME_ASSISTANT_ENTITY;
        if (desc.contains("smoke") || desc.contains("co alarm"))       return DeviceType.SMOKE_ALARM;
        if (desc.contains("smart plug") || desc.contains("outlet"))    return DeviceType.POWER_METER;
        if (caps.contains(DeviceCapability.CLIMATE))                   return DeviceType.THERMOSTAT;
        if (caps.contains(DeviceCapability.ACCESS_CONTROL))            return DeviceType.LOCK;
        if (caps.contains(DeviceCapability.ALARM))                     return DeviceType.WATER_LEAK_SENSOR;
        // No description rule matched: classify from what the device actually exposes, so a
        // Zigbee parent is not left generic merely because its description is unusual.
        JsonNode exposes = definition.path("exposes");
        if (hasExposeProperty(exposes, "occupancy"))                   return DeviceType.MOTION_SENSOR;
        if (hasExposeProperty(exposes, "contact"))                     return DeviceType.CONTACT_SENSOR;
        if (hasExposeProperty(exposes, "temperature"))                 return DeviceType.TEMPERATURE_SENSOR;
        if (hasExposeProperty(exposes, "humidity"))                    return DeviceType.HUMIDITY_SENSOR;
        // Nothing identified this Zigbee parent. It stays generic only because the vocabulary has
        // no class for it yet (a light, cover or fan); say so rather than hide the gap.
        log.warn("Z2M device '{}' (model {}) matched no device class; left as a generic entity",
            friendlyName, model);
        return DeviceType.HOME_ASSISTANT_ENTITY;
    }

    private String deriveState(Map<String, Object> attrs, DeviceType type) {
        // Water leak / alarm sensors
        Object waterLeak = attrs.get("water_leak");
        if (Boolean.TRUE.equals(waterLeak)) return "ALARM";
        Object smoke = attrs.get("smoke");
        if (Boolean.TRUE.equals(smoke)) return "ALARM";
        // Generic alarm property
        Object alarm = attrs.get("alarm");
        if (Boolean.TRUE.equals(alarm)) return "ALARM";
        // Contact/motion: report as ONLINE but leave state informational in attrs
        Object linkquality = attrs.get("linkquality");
        if (linkquality == null) return "UNKNOWN";
        return "ONLINE";
    }

    private Object jsonNodeToValue(JsonNode node) {
        if (node.isBoolean()) return node.booleanValue();
        if (node.isNumber())  return node.numberValue();
        if (node.isTextual()) return node.textValue();
        return node.toString();
    }

    /**
     * Open or close the Zigbee pairing window on every configured bridge.
     * duration=254 = max (4m14s). Broadcasting to every bridge rather than
     * targeting one is deliberate and safe: a Zigbee join is RF-proximity
     * bound, so opening pairing on a coordinator the new device physically
     * can't reach is a no-op there, not a wrong-mesh pairing risk. This
     * keeps the existing single-argument /api/devices/permit-join endpoint
     * working unchanged even once a second (Home) bridge is configured.
     */
    public void permitJoin(boolean enable, int duration) {
        if (client == null || !client.isConnected()) {
            log.warn("Z2M not connected — cannot permit_join");
            return;
        }
        try {
            Map<String, Object> body = new LinkedHashMap<>();
            // Z2M 2.x rejects a request with no "time" ("Invalid payload", verified
            // against 2.14.1's bridge.js and live 2026-10-16) and ignores "value";
            // 1.x reads "value". Send both: time 0 is how 2.x closes the window.
            body.put("value", enable);
            body.put("time", enable ? duration : 0);
            String json = mapper.writeValueAsString(body);
            for (ZigbeeBridge bridge : bridges()) {
                client.publish(bridge.prefix() + "bridge/request/permit_join",
                    new MqttMessage(json.getBytes()));
            }
            log.info("Z2M permit_join={} duration={}s ({} bridge(s))", enable, duration, bridges().size());
        } catch (Exception e) {
            log.error("Z2M permit_join failed: {}", e.getMessage());
        }
    }

    /**
     * The registry ids a command to this Zigbee2MQTT name reaches: the device with that friendly name and the device that
     * owns that IEEE address, because Zigbee2MQTT treats an address in a set topic like a name. Accepts the bare name or
     * a topic-style "prefix/name". Empty means no known device, which a caller that guards commands must treat as unsafe.
     */
    public Set<String> deviceIdsReachedBy(String target) {
        Set<String> ids = new java.util.LinkedHashSet<>();
        if (target == null || target.isBlank()) return ids;
        String name = target.strip();
        for (ZigbeeBridge bridge : bridges()) {
            if (name.startsWith(bridge.prefix())) name = name.substring(bridge.prefix().length());
        }
        for (ZigbeeBridge bridge : bridges()) {
            String byName = bridge.idByFriendlyName.get(name);
            if (byName != null) ids.add(byName);
            String byIeee = bridge.idByIeee.get(name.toLowerCase(Locale.ROOT));
            if (byIeee != null) ids.add(byIeee);
        }
        return ids;
    }

    /** Send a property update to a Zigbee device (e.g. water_leak_buzzer: true). */
    public boolean sendCommand(String friendlyName, Map<String, Object> payload) {
        if (client == null || !client.isConnected()) return false;
        try {
            String json = mapper.writeValueAsString(payload);
            client.publish(bridgeForFriendlyName(friendlyName).prefix() + friendlyName + "/set",
                new MqttMessage(json.getBytes()));
            return true;
        } catch (Exception e) {
            log.error("Z2M sendCommand to {} failed: {}", friendlyName, e.getMessage());
            return false;
        }
    }

    /** True when the exposes list has a {@code state} property with the GET access bit (4), at top level or in a composite. */
    private static boolean hasReadableState(JsonNode exposes) {
        if (!exposes.isArray()) return false;
        for (JsonNode expose : exposes) {
            if ("state".equals(expose.path("property").asText("")) && (expose.path("access").asInt(0) & 4) != 0) return true;
            if (hasReadableState(expose.path("features"))) return true;
        }
        return false;
    }

    /**
     * The shared connection, with one extra method: a publish that goes straight to the underlying asynchronous client.
     * {@code MqttClient.getTopic(..).publish(..)} waits until the message has been handed to the transport before it
     * returns its token (pinned Paho 1.2.5, reproduced by the PR 753 reviewer), so it cannot be bounded from outside.
     * The async overload returns at once and reports completion through a listener. Everything inherited, including
     * options, persistence and every synchronous operation, is untouched. Same connection, no reflection, no new client.
     */
    static class ProbeClient extends MqttClient {
        ProbeClient(String url, String id) throws MqttException { super(url, id); }
        ProbeClient(String url, String id, org.eclipse.paho.client.mqttv3.MqttClientPersistence persistence) throws MqttException {
            super(url, id, persistence);
        }
        void probePublish(String topic, MqttMessage message, org.eclipse.paho.client.mqttv3.IMqttActionListener listener)
            throws MqttException {
            aClient.publish(topic, message, null, listener);
        }
    }

    /** How long the sender thread waits for one probe's completion callback (10 s in production). It never cancels or abandons the Paho token. */
    private volatile long stateReadWaitMillis = 10_000;
    void setStateReadWaitMillisForTest(long millis) { this.stateReadWaitMillis = millis; }
    boolean stateReadWorkerBusy() { return ((java.util.concurrent.ThreadPoolExecutor) stateReadSender).getActiveCount() > 0; }

    /** The one probe that has been submitted and not yet confirmed complete or retired. */
    private static final class Probe {
        final String deviceId;
        final java.util.concurrent.CompletableFuture<Void> done = new java.util.concurrent.CompletableFuture<>();
        Probe(String deviceId) { this.deviceId = deviceId; }
    }

    private final java.util.concurrent.atomic.AtomicReference<Probe> unresolved = new java.util.concurrent.atomic.AtomicReference<>();

    private volatile Runnable afterReserveHookForTest;
    void setAfterReserveHookForTest(Runnable r) { this.afterReserveHookForTest = r; }

    void setClientForTest(ProbeClient c) { this.client = c; }

    /** True while a submitted probe has not been confirmed complete or retired. Further probes are skipped meanwhile. */
    boolean probeUnresolved() { return unresolved.get() != null; }

    private volatile boolean closed;

    /** One thread and a short queue: a broker that stops answering can hold up state reads, never the caller. */
    private final java.util.concurrent.ExecutorService stateReadSender = new java.util.concurrent.ThreadPoolExecutor(
        1, 1, 0L, java.util.concurrent.TimeUnit.MILLISECONDS, new java.util.concurrent.ArrayBlockingQueue<>(8),
        runnable -> { Thread t = new Thread(runnable, "z2m-state-read"); t.setDaemon(true); return t; },
        new java.util.concurrent.ThreadPoolExecutor.AbortPolicy());

    /**
     * Whether a state read for this device is still allowed right now: not shut down, the owning bridge still lists it
     * under the same friendly name with mains power and GET access, and the registry has it enabled for active use.
     * Checked when the read is requested and again just before it is sent, because it may have waited in the queue.
     */
    private boolean stateReadStillAllowed(ZigbeeBridge bridge, String deviceId, String name) {
        if (closed || !name.equals(bridge.stateReadNameByDeviceId.get(deviceId))) return false;
        if (registry.movedOffZigbeeBridge(deviceId)) return false;
        return registry.descriptor(deviceId).map(DeviceDescriptor::enabled).orElse(false)
            && registry.lifecycleState(deviceId).allowsActiveUse();
    }

    /**
     * Ask one Zigbee device, by registry id, to report its current state. A read, never a command: it publishes
     * {@code {"state":""}} to that device's own {@code /get} topic on the bridge that listed it. Only a device whose
     * bridge list reported a mains power source and a {@code state} property with GET access, and that the registry
     * has enabled for active use, qualifies; anything else returns false and nothing is sent. The publish is queued
     * on a separate bounded sender, so this returns at once. True means queued only: not sent, delivered or answered.
     * An answer, if one comes, arrives as a normal state message and is what refreshes lastSeen. A send that fails or
     * outlasts its 10 second wait is logged as unresolved; its outcome is unknown and is never reported as delivered. While one probe is unresolved no other is sent, and only its own completion clears that. Added
     * 2026-12-10 after one TS0001 valve was observed reporting only on a toggle or a restart.
     */
    public boolean requestState(String deviceId) {
        for (ZigbeeBridge bridge : bridges()) {
            String name = bridge.stateReadNameByDeviceId.get(deviceId);
            if (name == null) continue;
            if (!stateReadStillAllowed(bridge, deviceId, name)) return false;
            String topic = bridge.prefix() + name + "/get";
            byte[] payload = "{\"state\":\"\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8);
            try {
                stateReadSender.execute(() -> sendProbe(bridge, deviceId, name, topic, payload));
                return true;
            } catch (java.util.concurrent.RejectedExecutionException e) {
                log.warn("Z2M state read for {} skipped: sender busy or shut down", deviceId);
                return false;
            }
        }
        return false;
    }

    private void sendProbe(ZigbeeBridge bridge, String deviceId, String name, String topic, byte[] payload) {
        if (!(client instanceof ProbeClient c)) { log.warn("Z2M state read for {} skipped: no connection", deviceId); return; }
        MqttMessage message = new MqttMessage(payload);
        message.setQos(1);
        Probe probe = new Probe(deviceId);
        if (!unresolved.compareAndSet(null, probe)) {
            log.debug("Z2M state read for {} skipped: an earlier probe is unresolved", deviceId);
            return;
        }
        // Recheck after reservation. A refusal here is known unsent. Once handed
        // to Paho, only a definitive refusal or callback may release the slot.
        boolean allowed = false;
        try {
            Runnable hook = afterReserveHookForTest;
            if (hook != null) hook.run();
            allowed = stateReadStillAllowed(bridge, deviceId, name);
        } finally {
            if (!allowed) unresolved.compareAndSet(probe, null);
        }
        if (!allowed) return;
        try {
            c.probePublish(topic, message, new org.eclipse.paho.client.mqttv3.IMqttActionListener() {
                @Override public void onSuccess(org.eclipse.paho.client.mqttv3.IMqttToken t) {
                    unresolved.compareAndSet(probe, null); // clears only its own record, never a newer one
                    probe.done.complete(null);
                }
                @Override public void onFailure(org.eclipse.paho.client.mqttv3.IMqttToken t, Throwable e) {
                    // Not retirement: with a persistent session Paho can keep the incomplete token and its persisted
                    // message after reporting failure (connection loss). The guard stays until this probe's own success.
                    probe.done.completeExceptionally(e == null ? new MqttException(MqttException.REASON_CODE_CLIENT_EXCEPTION) : e);
                }
            });
        } catch (MqttException e) {
            int rc = e.getReasonCode();
            if (rc == MqttException.REASON_CODE_CLIENT_NOT_CONNECTED || rc == MqttException.REASON_CODE_MAX_INFLIGHT
                    || rc == MqttException.REASON_CODE_CLIENT_CLOSED) {
                unresolved.compareAndSet(probe, null); // refused before anything was queued
                log.warn("Z2M state read for {} not accepted by the client: {}", deviceId, e.getMessage());
            } else {
                // Acceptance is not established, so the guard stays: no further probes until a callback clears it.
                log.warn("Z2M state read for {} outcome unknown after a client error: {}", deviceId, e.getMessage());
            }
            return;
        }
        try {
            probe.done.get(stateReadWaitMillis, java.util.concurrent.TimeUnit.MILLISECONDS);
        } catch (java.util.concurrent.TimeoutException e) {
            log.warn("Z2M state read for {} delivery UNRESOLVED after {} ms; no further probes until it completes", deviceId, stateReadWaitMillis);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            log.warn("Z2M state read for {} interrupted while waiting; delivery unresolved", deviceId);
        } catch (java.util.concurrent.ExecutionException e) {
            log.warn("Z2M state read for {} failed, outcome unknown: {}", deviceId, String.valueOf(e.getCause()));
        }
    }

    /** Falls back to the first/default bridge for a name none of them have seen yet -- matches pre-multi-bridge behavior. */
    private ZigbeeBridge bridgeForFriendlyName(String friendlyName) {
        for (ZigbeeBridge bridge : bridges()) {
            if (bridge.knownFriendlyNames.contains(friendlyName)) return bridge;
        }
        return bridges().get(0);
    }

    /**
     * The retained bridge/state topic, EXCEPT when it says "offline" but a
     * recent (non-retained) bridge/health ping proved the connection is
     * actually live -- see lastBridgeHealthOnlineAt's own comment. A bridge
     * that has never sent bridge/health (an older Z2M version, or one with
     * it disabled) falls straight through to the raw retained value, same
     * as before this override existed.
     */
    public String getBridgeState() {
        if ("online".equalsIgnoreCase(bridgeState)) return bridgeState;
        Instant lastOnline = lastBridgeHealthOnlineAt;
        if (lastOnline != null && Duration.between(lastOnline, Instant.now())
                .compareTo(Duration.ofMinutes(bridgeHealthLivenessWindowMinutes)) <= 0) {
            return "online";
        }
        return bridgeState;
    }
    public Optional<String> getBridgeVersion() { return Optional.ofNullable(bridgeVersion); }

    public Set<String> getKnownFriendlyNames() {
        Set<String> all = new LinkedHashSet<>();
        for (ZigbeeBridge bridge : bridges()) all.addAll(bridge.knownFriendlyNames);
        return Collections.unmodifiableSet(all);
    }

    @Override public void connectionLost(Throwable cause) {
        log.warn("Z2M adapter connection lost: {}", cause.getMessage());
    }

    @Override public void deliveryComplete(IMqttDeliveryToken token) {}

    @PreDestroy
    public void disconnect() {
        closed = true;
        stateReadSender.shutdownNow(); // queued state reads are discarded, an in-flight one is interrupted
        try { if (client != null && client.isConnected()) client.disconnect(); }
        catch (MqttException ignored) {}
    }
}
