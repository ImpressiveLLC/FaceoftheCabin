package com.cabin.orchestrator.mqtt;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.model.DeviceStatus;
import com.cabin.orchestrator.devices.model.DeviceType;
import com.cabin.orchestrator.devices.model.DeviceCapability;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.events.AlertSeverityClassifier;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.integrations.cameras.BlinkLiveviewService;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.presence.PresenceService;
import com.cabin.orchestrator.presence.LocationRoleService;
import com.cabin.orchestrator.presence.PresenceSignalRegistry;
import com.cabin.orchestrator.security.SecurityStateRegistry;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.eclipse.paho.client.mqttv3.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.*;

/**
 * Subscribes to all cabin/device/# and cabin/camera/# MQTT topics.
 * Routes telemetry → DeviceRegistry.update() and → Kafka cabin.events.raw.
 *
 * Topic contract (from docs/device-topic-contract.md):
 *   cabin/device/{deviceId}/state      — full state snapshot
 *   cabin/device/{deviceId}/telemetry  — metric payload (psi, temp, etc.)
 *   cabin/event/{severity}             — direct event injection
 *   cabin/camera/{cameraId}/motion     — Frigate motion events
 *   cabin/system/health                — watchdog health reports
 *   {location}/presence/{personId}     — "home"/"not_home", per-person
 *                                         WiFi presence (see
 *                                         handlePresenceTopic) — one of two
 *                                         subscriptions here that isn't
 *                                         cabin/-prefixed, deliberately:
 *                                         PresenceService's derivation
 *                                         needs signals from every
 *                                         location this instance manages,
 *                                         not just cabin's own.
 *   {location}/presence/{personId}/last_seen
 *                                       — retained ISO-8601 UTC time the
 *                                         person's phone last reported to
 *                                         Home Assistant (W-23/W-34, see
 *                                         handlePresenceLastSeen). A
 *                                         heartbeat, not a presence value.
 *   {location}/security/armed_away     — "ON"/"OFF", real HA-published,
 *                                         retained, self-healing armed
 *                                         state (see handleArmedTopic) —
 *                                         the other location-agnostic
 *                                         subscription, same reasoning.
 *   cabin/kidde/co_alarm               — "ON"/"OFF", real HA-published
 *                                         push bridge (see
 *                                         handleKiddeCoAlarmTopic).
 *   cabin/blink/motion                 — plain camera name, real
 *                                         HA-published push bridge,
 *                                         deliberately NOT retained (see
 *                                         handleBlinkMotionTopic).
 *   home/network-scan/request          — published BY this backend (see
 *                                         requestNetworkScan()), consumed
 *                                         by a small standalone Node agent
 *                                         running on the Home Termux
 *                                         phone (the only thing this
 *                                         instance has with an actual
 *                                         presence on Home's LAN — mDNS
 *                                         can't cross Tailscale, so
 *                                         cabin-backend itself could never
 *                                         scan Home's network directly).
 *                                         {"enable":true,"durationSeconds":254}
 *                                         / {"enable":false}.
 *   home/network-scan/results          — one message per device the
 *                                         phone's mDNS scan finds (see
 *                                         handleNetworkScanResult), not
 *                                         retained -- a discovery event,
 *                                         not device state.
 */
@Service
public class MqttBridgeService implements MqttCallback {

    private static final Logger log = LoggerFactory.getLogger(MqttBridgeService.class);
    private record RejectedSource(String deviceId, String adapter) {}
    private final Set<RejectedSource> warnedSources = java.util.concurrent.ConcurrentHashMap.newKeySet();

    @Value("${cabin.mqtt.brokerUrl:tcp://localhost:1883}")
    private String brokerUrl;

    @Value("${cabin.mqtt.clientId:cabin-orchestrator}")
    private String clientId;

    private MqttClient client;
    private final DeviceRegistry registry;
    private final EventPublisher eventPublisher;
    private final PresenceService presenceService;
    private final PresenceSignalRegistry presenceSignalRegistry;
    private final SecurityStateRegistry securityStateRegistry;
    private final FrigateEventReconciliationService frigateReconciliation;
    private final BlinkLiveviewService blinkLiveviewService;
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private com.cabin.orchestrator.integrations.cameras.BlinkRelayPulse blinkRelayPulse;

    // The phone whose Companion-app heartbeat (cabin/presence/{person}/last_seen, W-34) doubles as the
    // Blink motion path's liveness: its Blink push reaches HA only while that phone reports.
    @Value("${cabin.blink.relay.presencePerson:nate}")
    private String blinkRelayPresencePerson = "nate";

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void setBlinkRelayPulse(com.cabin.orchestrator.integrations.cameras.BlinkRelayPulse pulse) {
        this.blinkRelayPulse = pulse;
    }

    // Catalog S3b rule shadow (observation only). Optional so existing constructors and tests need no catalog.
    private com.cabin.orchestrator.ontology.DeviceCatalogService catalogService;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setCatalogService(com.cabin.orchestrator.ontology.DeviceCatalogService catalogService) {
        this.catalogService = catalogService;
    }

    public MqttBridgeService(DeviceRegistry registry, EventPublisher eventPublisher,
                              PresenceService presenceService, PresenceSignalRegistry presenceSignalRegistry,
                              SecurityStateRegistry securityStateRegistry,
                              FrigateEventReconciliationService frigateReconciliation,
                              BlinkLiveviewService blinkLiveviewService) {
        this.registry = registry;
        this.eventPublisher = eventPublisher;
        this.presenceService = presenceService;
        this.presenceSignalRegistry = presenceSignalRegistry;
        this.securityStateRegistry = securityStateRegistry;
        this.frigateReconciliation = frigateReconciliation;
        this.blinkLiveviewService = blinkLiveviewService;
    }

    @PostConstruct
    public void connect() {
        try {
            // 2026-08-15: was clientId + "-" + UUID.randomUUID() -- a fresh
            // random suffix on every connect, which silently defeated
            // setCleanSession(false) below. A persistent MQTT session (QoS
            // 1/2 messages queued by the broker while this client is briefly
            // offline) is keyed on the exact client id staying the same
            // across reconnects/restarts; a new id each time means the
            // broker sees a brand-new client with no session to resume,
            // every single time. Stable id now, so the persistent-session
            // machinery actually does something -- though see
            // FrigateEventReconciliationService's own comment for why this
            // alone still isn't sufficient for Frigate's detection events
            // specifically (those publish at QoS 0 on Frigate's end; a
            // subscriber's QoS doesn't retroactively upgrade a publisher's).
            client = new MqttClient(brokerUrl, clientId);
            client.setCallback(this);
            MqttConnectOptions opts = new MqttConnectOptions();
            opts.setAutomaticReconnect(true);
            opts.setCleanSession(false);
            client.connect(opts);
            client.subscribe("cabin/device/#", 1);
            client.subscribe("cabin/camera/#", 1);
            client.subscribe("cabin/event/#", 1);
            client.subscribe("cabin/system/#", 0);
            // Wildcarded on location (+), not hardcoded to cabin/ -- see
            // this class's javadoc. Only cabin/presence/nate exists live
            // today (home-hub isn't deployed yet), but this subscription
            // and everything downstream of it (PresenceSignalRegistry,
            // PresenceService.recomputeFromSignals) already treat
            // location as data, not an assumption, so a future
            // home/presence/{anyone} publisher needs zero backend changes
            // to be picked up.
            client.subscribe("+/presence/#", 1);
            // Same wildcard reasoning as presence above. Only
            // cabin/security/armed_away is real today (home-hub isn't
            // deployed), but nothing downstream (SecurityStateRegistry,
            // the /api/security endpoint) assumes cabin-only.
            client.subscribe("+/security/armed_away", 1);
            // Added 2026-08-21 -- real push bridge for docs/ontology.yaml's
            // trigger_kidde_co_alarm, published by a new HA automation
            // (infra/cabin-security/homeassistant/cabin_security.yaml,
            // cabin_security_publish_kidde_co_alarm) through the same
            // allow-listed shell_command as armed_away/presence. Not
            // wildcarded -- unlike those two, there's exactly one Kidde
            // device on this instance today, not a per-location family of
            // topics.
            client.subscribe("cabin/kidde/co_alarm", 1);
            // Added 2026-09-05 -- real push bridge replacing the phone-side
            // MacroDroid listener (validated working, since uninstalled)
            // that used to call BlinkMotionWebhookController's HTTP endpoint
            // directly. New source: an HA automation
            // (infra/cabin-security/homeassistant/cabin_security.yaml,
            // cabin_security_publish_blink_motion) watching the HA Companion
            // App's own Last Notification sensor for the Blink app, through
            // the same allow-listed shell_command as the topics above. Not
            // wildcarded -- exactly one bridge-wide topic carries the
            // camera name in its payload (see handleBlinkMotionTopic), same
            // reasoning as Kidde's single fixed topic.
            client.subscribe("cabin/blink/motion", 1);
            // Blink relay heartbeat (retained) -> BlinkRelayPulse dead-man alert.
            client.subscribe("cabin/blink/relay/heartbeat", 1);
            // Added 2026-09-11 -- see this class's own javadoc for why this
            // has to be a phone-side agent rather than a scan run from
            // cabin-backend itself.
            client.subscribe("home/network-scan/results", 1);
            log.info("MQTT bridge connected to {}", brokerUrl);
        } catch (MqttException e) {
            log.error("MQTT connect failed: {}", e.getMessage());
        }
    }

    @Override
    public void messageArrived(String topic, MqttMessage message) {
        try {
            String payload = new String(message.getPayload());
            log.debug("MQTT message arrived: topic={} payload={}", topic, payload);
            String[] parts = topic.split("/");

            if (parts.length >= 3 && "camera".equals(parts[1])) {
                // Frigate's camera/# topics are NOT uniformly JSON — `available`
                // and `{camera}/motion` are plain text ("online"/"ON"), only
                // `events` is JSON. Parsing happens per-branch below, not here.
                handleCameraTopic(parts, payload);
                return;
            }

            if (parts.length == 4 && "presence".equals(parts[1]) && "last_seen".equals(parts[3])) {
                // W-34 heartbeat: a timestamp, not a presence value, so it must
                // never reach handlePresenceTopic (which would read it as
                // not-"home" and mark the person absent).
                handlePresenceLastSeen(parts[0], parts[2], payload);
                if (blinkRelayPulse != null && "cabin".equals(parts[0]) && parts[2].equals(blinkRelayPresencePerson)) {
                    blinkRelayPulse.record(payload, java.time.Instant.now());
                }
                return;
            }

            if (parts.length == 3 && "presence".equals(parts[1])) {
                // Plain text ("home"/"not_home"), same reasoning as camera
                // topics above -- must be handled before the generic
                // JSON-parse fallback below, not through it.
                handlePresenceTopic(parts, payload, message.isRetained());
                return;
            }

            if (parts.length == 3 && "security".equals(parts[1]) && "armed_away".equals(parts[2])) {
                // Plain text ("ON"/"OFF"), same reasoning as presence above.
                handleArmedTopic(parts[0], payload);
                return;
            }

            if ("cabin/kidde/co_alarm".equals(topic)) {
                // Plain text ("ON"/"OFF"), same reasoning as armed_away above.
                handleKiddeCoAlarmTopic(payload);
                return;
            }

            if ("home/network-scan/results".equals(topic)) {
                handleNetworkScanResult(payload);
                return;
            }

            if ("cabin/blink/relay/heartbeat".equals(topic)) {
                if (blinkRelayPulse != null) blinkRelayPulse.record(payload, java.time.Instant.now());
                return;
            }

            if ("cabin/blink/motion".equals(topic)) {
                // Plain text camera name, deliberately never retained on
                // publish (see handleBlinkMotionTopic's own doc) -- but
                // guard here too in case a future misconfiguration of the
                // publish script ever re-enables retain for this topic.
                // Replaying a stale "motion happened" message on our own
                // restart/resubscribe would incorrectly re-open a liveview
                // session for a notification that may be long over --
                // exactly the retained-message mistake
                // Zigbee2MqttAdapter.messageArrived() made before it started
                // checking message.isRetained().
                if (message.isRetained()) {
                    log.debug("Ignoring retained cabin/blink/motion message (stale replay, not a live event): {}", payload);
                    return;
                }
                handleBlinkMotionTopic(payload);
                return;
            }

            Map<String, Object> data = mapper.readValue(payload, Map.class);
            if (parts.length >= 3 && "device".equals(parts[1])) {
                String deviceId = parts[2];
                handleDeviceMessage(deviceId, data);
            } else if (parts.length >= 3 && "event".equals(parts[1])) {
                handleDirectEvent(parts[2], data);
            }
        } catch (Exception e) {
            log.warn("Failed to process MQTT message on {}: {}", topic, e.getMessage());
        }
    }

    private void handleDeviceMessage(String deviceId, Map<String, Object> data) {
        if (!registry.withDeviceLock(deviceId, () -> applyDeviceReport(deviceId, data))) return;

        // Publish to Kafka for rules engine consumption
        CabinEvent event = new CabinEvent(
            UUID.randomUUID().toString(), deviceId, "TELEMETRY",
            AlertSeverityClassifier.classify(data), Instant.now(), data);
        eventPublisher.publish(event);
    }

    // A stale generic topic must not overwrite a configured adapter. Serialize
    // the snapshot, catalog observation and write with moves, never publication.
    private boolean applyDeviceReport(String deviceId, Map<String, Object> data) {
        DeviceStatus existing = registry.get(deviceId);
        var descriptor = registry.descriptor(deviceId).orElse(null);
        if (descriptor != null && !"mqtt".equals(descriptor.protocolAdapter())) {
            var source = new RejectedSource(deviceId, descriptor.protocolAdapter());
            var level = warnedSources.add(source) ? log.atWarn() : log.atDebug();
            level.log("Ignoring generic MQTT report for {} owned by {}", deviceId, source.adapter());
            return false;
        }
        if (existing == null) {
            // Auto-register unknown device — type inferred from payload keys, location from topic prefix
            DeviceType type = inferType(data);
            String loc = deviceId.startsWith("home-") ? "home" : "cabin";
            DeviceDescriptor candidate = new DeviceDescriptor(deviceId, deviceId, type,
                inferCapabilities(data), "mqtt", loc + "/device/" + deviceId, false, loc);
            registry.registerCandidate(candidate, Map.of("discoveredFrom", "MQTT topic"));
            existing = registry.get(deviceId);
            if (existing == null) return false;
            log.info("Auto-registered new device: {} as {} at {}", deviceId, type, loc);
        }
        if (catalogService != null) {
            // S3b: inferType runs only for an unknown device, so an existing device's messages would never be
            // evaluated. Observe every accepted report: the pure key-presence inferType and the catalog's rules on the same
            // keys. Nothing here reaches the registry; the persisted type and registration are untouched.
            catalogService.observe(deviceId, com.cabin.orchestrator.ontology.CatalogRuleEvaluator.SiteInput.mqtt(data),
                inferType(data), data.keySet().stream().map(String::valueOf).sorted().toList());
        }
        Map<String, Object> attrs = new LinkedHashMap<>(existing.attributes());
        attrs.putAll(data);
        String state = determineState(data);
        registry.update(new DeviceStatus(deviceId, existing.type(), existing.name(), state,
            Instant.now(), attrs, existing.location()));
        return true;
    }

    private Set<DeviceCapability> inferCapabilities(Map<String, Object> data) {
        Set<DeviceCapability> capabilities = new HashSet<>();
        capabilities.add(DeviceCapability.TELEMETRY);
        if (data.containsKey("locked")) {
            capabilities.add(DeviceCapability.COMMAND);
            capabilities.add(DeviceCapability.ACCESS_CONTROL);
        }
        if (data.containsKey("alarm") || data.containsKey("smoke") || data.containsKey("co")) {
            capabilities.add(DeviceCapability.ALARM);
        }
        if (data.containsKey("motion") || data.containsKey("occupancy") || data.containsKey("presence")) {
            capabilities.add(DeviceCapability.PRESENCE);
        }
        return capabilities;
    }

    // Frigate's real topic shapes under cabin/camera/ (confirmed against a
    // live Frigate deployment 2026-08-02, not assumed from docs alone):
    //   cabin/camera/available          -- "online"/"offline", plain text
    //   cabin/camera/{name}/motion      -- "ON"/"OFF", plain text
    //   cabin/camera/{name}/{label}     -- object count, plain text number
    //   cabin/camera/events             -- the rich JSON detection stream;
    //                                       camera/label live INSIDE the
    //                                       payload, not the topic path
    // The previous version of this bridge treated whatever followed
    // cabin/camera/ as a camera ID and JSON-parsed every payload — wrong
    // for all four of these (parts[2]=="events" isn't a camera name, and
    // three of the four payloads aren't JSON at all).
    //
    // Found 2026-08-07: none of these branches ever called
    // registry.update() for the camera itself -- only handleDeviceMessage
    // (cabin/device/#) did. A camera's DeviceStatus.lastSeen was therefore
    // set once (whenever/however it first got registered) and never
    // refreshed, so DeviceHealthMonitor's 5-minute camera stale threshold
    // always fired exactly 5 minutes after that one registration and the
    // camera could never recover -- matching the reported "loads, then
    // disappears after ~5 min" symptom. Motion and per-label count topics
    // both name a real camera and both fire far more often than every 5
    // minutes whenever Frigate is actually seeing frames, so either is a
    // good liveness signal; touchCamera() is called from both.
    private void handleCameraTopic(String[] parts, String payload) {
        if (parts.length == 3 && "events".equals(parts[2])) {
            handleFrigateDetectionEvent(payload);
        } else if (parts.length == 3 && "stats".equals(parts[2])) {
            handleFrigateStats(payload);
        } else if (parts.length == 4 && "motion".equals(parts[3])) {
            String cameraId = parts[2];
            touchCamera(cameraId);
            String state = "ON".equalsIgnoreCase(payload.trim()) ? "MOTION_ON" : "MOTION_OFF";
            eventPublisher.publish(new CabinEvent(
                UUID.randomUUID().toString(), cameraId, state,
                "INFO", Instant.now(), Map.of("camera", cameraId)));
        } else if (parts.length == 4) {
            // per-label object-count topic, e.g. cabin/camera/driveway/car —
            // not published as a CabinEvent (fires too often to be useful,
            // see below), but still real evidence the camera is alive.
            touchCamera(parts[2]);
        }
        // `available` is deliberately still not handled here: it's
        // Frigate's single bridge-wide topic (parts.length==2), doesn't
        // name any one camera, and per-label count topics still aren't
        // published as CabinEvents — they'd mirror the JSON stream
        // cabin/camera/events already sends and fire far too often to be
        // useful "events", even though they're useful for touchCamera().
    }

    /**
     * cabin/camera/stats -- Frigate's periodic stats JSON. Refreshes only the
     * Blink-relayed cameras (cabin.devices.cameras.blinkCameraMap): they are
     * motion-gated, so their motion/count topics stay silent on a quiet day
     * and a backend restart would otherwise age them to off-schedule (see
     * FrigateStatsLiveness). Other cameras are left alone on purpose -- stats
     * names are Frigate's own and can differ from the platform's device ids,
     * and touching an unknown name would register a stray candidate.
     */
    private void handleFrigateStats(String payload) {
        Set<String> blinkCameras = blinkLiveviewService.blinkCameraMap().keySet();
        for (String camera : FrigateStatsLiveness.cameraNames(payload)) {
            if (blinkCameras.contains(camera)) touchCamera(camera);
        }
    }

    /**
     * Marks a camera as seen right now — auto-registers it (same pattern
     * handleDeviceMessage uses for cabin/device/# devices) if this is the
     * first time this camera ID has appeared, otherwise just refreshes
     * lastSeen/state on the existing entry without touching its other
     * attributes.
     */
    private void touchCamera(String cameraId) {
        DeviceStatus existing = registry.get(cameraId);
        if (existing == null) {
            String location = deriveCameraLocation(cameraId);
            DeviceDescriptor descriptor = new DeviceDescriptor(cameraId, cameraId, DeviceType.CAMERA,
                Set.of(DeviceCapability.STREAM, DeviceCapability.PRESENCE), "mqtt",
                "cabin/camera/" + cameraId, false, location);
            registry.registerCandidate(descriptor, Map.of("discoveredFrom", "Frigate MQTT"));
            DeviceStatus candidate = registry.get(cameraId);
            registry.update(new DeviceStatus(cameraId, DeviceType.CAMERA, cameraId, "ONLINE",
                Instant.now(), candidate.attributes(), location));
            log.info("Auto-registered new camera: {} (location={})", cameraId, location);
            return;
        }
        registry.update(new DeviceStatus(existing.deviceId(), existing.type(), existing.name(),
            "ONLINE", Instant.now(), existing.attributes(), existing.location()));
    }

    /**
     * Cameras all arrive on the same cabin/camera/# MQTT subscription
     * regardless of where they physically live (2026-08-15: AldrichFront
     * is a Home-location Blink camera relayed through the cabin M920q's
     * own blinkbridge/Frigate, on the same Blink account/sync module as
     * the cabin's driveway camera -- there is no separate home-location
     * MQTT broker or backend instance for it to arrive on instead). The
     * camera id's home_ prefix is the only signal available here for
     * which location it actually belongs to.
     */
    private String deriveCameraLocation(String cameraId) {
        return cameraId.startsWith("home_") ? "home" : "cabin";
    }

    /**
     * {location}/presence/{personId} -- plain text "home"/"not_home",
     * same payload convention the underlying HA automation already
     * publishes (see docs/ontology.yaml's automation_cabin_security_
     * publish_nate_presence_from_phone). location comes from the topic
     * itself, not a constant -- this is what makes presence derivation
     * N-people x M-locations rather than assuming a single person at a
     * single site. Every message here both records the raw signal and
     * immediately re-derives the aggregate PresenceProfile, so the
     * toolbar's presence pin reflects reality within one MQTT round trip
     * of a phone joining or leaving the WiFi, not just whatever was last
     * manually picked.
     */
    private void handlePresenceTopic(String[] parts, String payload, boolean retained) {
        String location = parts[0];
        String personId = parts[2];
        boolean present = "home".equalsIgnoreCase(payload.trim());
        LocationRoleService.Treatment treatment = presenceSignalRegistry.record(location, personId, present, retained);
        presenceService.recomputeFromSignals();
        // D24 R-LR-2: a maintenance-only person is a guest for presence, so their arrival is not a presence change and
        // must not fire presence-arrived workflows. The registry has already recorded it as a MAINTENANCE_VISIT.
        if (treatment == LocationRoleService.Treatment.MAINTENANCE_ONLY) return;
        // Added 2026-08-21 -- this only ever updated PresenceSignalRegistry
        // before, so WorkflowRuleService (which only reacts to real
        // CabinEvents) had no way to see a presence change at all, real or
        // otherwise. Additive only: the two calls above are untouched, so
        // the toolbar presence pin/PresenceProfile derivation this feeds
        // keeps working exactly as before this line existed.
        // sourceDeviceId is a synthetic per-person id (not a real
        // DeviceRegistry entry) -- presence signals aren't devices, but
        // WorkflowRuleService.handleTriggerMatch()'s optional
        // triggerDeviceId scoping still needs something stable to key on.
        eventPublisher.publish(new CabinEvent(
            UUID.randomUUID().toString(), "presence:" + location + ":" + personId, "PRESENCE_CHANGED",
            "INFO", Instant.now(), Map.of("present", present, "personId", personId, "location", location)));
    }

    /**
     * {location}/presence/{personId}/last_seen -- retained ISO-8601 UTC, the
     * time the phone last reported to Home Assistant (W-23 publishes it).
     * Only recorded: it changes no presence value and publishes no event,
     * since "the phone is still reporting" is not a presence change. An
     * unparseable payload is ignored (and logged) rather than throwing, so a
     * bad publisher can never take the subscription down or reset the age.
     */
    private void handlePresenceLastSeen(String location, String personId, String payload) {
        try {
            presenceSignalRegistry.recordSeen(location, personId, Instant.parse(payload.trim()));
        } catch (java.time.format.DateTimeParseException e) {
            log.warn("Ignoring unparseable presence heartbeat for {}: '{}'", personId, payload);
        }
    }

    /**
     * {location}/security/armed_away -- plain text "ON"/"OFF", published
     * by a real HA automation (see docs/ontology.yaml's automation_
     * cabin_security_publish_arm_state) that republishes on every toggle
     * AND on every HA restart, so this is already self-healing on the
     * publisher side -- cabin-backend just needs to actually listen.
     * Found 2026-08-08: nothing here ever did, despite this being exactly
     * the kind of "is this actually armed" answer a user asking about an
     * ambiguous alert needs and couldn't get from the UI at all.
     */
    private void handleArmedTopic(String location, String payload) {
        boolean armed = "ON".equalsIgnoreCase(payload.trim());
        securityStateRegistry.record(location, armed);
        // Added 2026-08-21 -- same reasoning as handlePresenceTopic()'s own
        // new publish call: this only ever updated SecurityStateRegistry
        // before, invisible to WorkflowRuleService. Additive only, the
        // record() call above (and the toolbar SecurityBadge it feeds) is
        // untouched. Real risk considered, not just assumed safe: this
        // topic republishes on every HA restart, not just a real toggle
        // (see this method's own doc comment) -- a repeat "armed" message
        // with no real state change can't cause a spurious re-fire storm
        // because trigger_security_armed's edge-detection (findActive() in
        // WorkflowRuleService.handleTriggerMatch()) already suppresses a
        // repeat detected-side match while a workflow's execution is still
        // active, the same protection trigger_water_leak_detected already
        // relies on for repeated telemetry.
        eventPublisher.publish(new CabinEvent(
            UUID.randomUUID().toString(), "security:" + location, "SECURITY_ARMED_CHANGED",
            "INFO", Instant.now(), Map.of("armed", armed, "location", location)));
    }

    /**
     * cabin/kidde/co_alarm -- plain text "ON"/"OFF", published by the new
     * cabin_security_publish_kidde_co_alarm HA automation (added
     * 2026-08-21, same allow-listed shell_command pattern as armed_away/
     * presence above). Deliberately a dedicated eventType/synthetic
     * sourceDeviceId, same shape as handleArmedTopic()/handlePresenceTopic(),
     * not an attempt to line up with HomeAssistantDiscoveryService's
     * generatedId convention for this same entity via the slower,
     * pull-based trigger_ha_entity_state_changed path -- both can fire
     * independently for the same real alarm without conflicting; this one
     * is the fast, real push path docs/ontology.yaml's
     * trigger_kidde_co_alarm was a candidate for until this shipped.
     * severity is CRITICAL only when alarm=true -- an active CO alarm is
     * never merely informational.
     */
    private void handleKiddeCoAlarmTopic(String payload) {
        boolean alarm = "ON".equalsIgnoreCase(payload.trim());
        eventPublisher.publish(new CabinEvent(
            UUID.randomUUID().toString(), "kidde-co-alarm", "KIDDE_CO_ALARM_CHANGED",
            alarm ? "CRITICAL" : "INFO", Instant.now(), Map.of("alarm", alarm)));
    }

    /**
     * cabin/blink/motion -- plain text camera name (one of
     * BlinkLiveviewService.blinkCameraMap()'s own keys, e.g. "driveway" /
     * "home_aldrich_front"), published by the new
     * cabin_security_publish_blink_motion HA automation watching the HA
     * Companion App's own Last Notification sensor for the Blink app.
     * Replaces the phone-side MacroDroid listener that used to call
     * BlinkMotionWebhookController's HTTP endpoint directly -- that
     * endpoint still exists and still works (manual/fallback trigger,
     * "start" is idempotent per BlinkLiveviewService's own doc), it just
     * isn't the primary path anymore.
     *
     * This is a distinct signal from MOTION_ON/trigger_blink_motion_detected
     * (Frigate re-detecting motion on the relayed stream once frames are
     * flowing) -- this one is Blink's OWN cloud-side detection, arriving via
     * the phone's push notification because Blink's motion/clip API is a
     * confirmed dead end for this account (see BlinkMotionWebhookController's
     * javadoc). Its actual job is to bootstrap the on-demand liveview
     * session in the first place: these are battery-powered Blink cameras
     * with no continuous stream, so Frigate has nothing to detect motion IN
     * until something starts that session. Not wired into
     * WorkflowRuleService as a trigger -- unlike Kidde's CO alarm, there's
     * no user-configurable "what should happen" question here, only "wake
     * the camera up," exactly matching the single, fixed action the
     * replaced webhook always performed.
     *
     * Deliberately BLINK_PUSH_MOTION_DETECTED, not MOTION_ON -- conflating
     * "Blink's cloud said motion happened" with "Frigate saw motion in the
     * relayed stream" would blur two materially different claims the same
     * way D13/D16 already learned not to for CO/CO2 and the OCCUPANCY
     * naming trap.
     */
    private void handleBlinkMotionTopic(String payload) {
        String camera = payload.trim();
        if (!blinkLiveviewService.blinkCameraMap().containsKey(camera)) {
            log.warn("Blink motion push for unrecognized camera '{}' -- ignoring", camera);
            return;
        }
        BlinkLiveviewService.Result result = blinkLiveviewService.start(camera);
        log.info("Blink motion push (HA notification bridge) triggered liveview start for {}: ok={}", camera, result.ok());
        eventPublisher.publish(new CabinEvent(
            UUID.randomUUID().toString(), "blink-" + camera, "BLINK_PUSH_MOTION_DETECTED",
            "INFO", Instant.now(), Map.of("camera", camera, "liveviewStarted", result.ok())));
    }

    /**
     * Opens or closes a time-boxed mDNS scan window on Home's actual LAN,
     * mirroring Zigbee2MqttAdapter.permitJoin()'s exact shape. Published
     * to home/network-scan/request, consumed by the phone-side scan agent
     * (network-scan-agent/agent.js) -- this backend has no way to run the
     * scan itself (see class javadoc), it can only ask the one thing that
     * actually sits on Home's network to do it.
     */
    public void requestNetworkScan(boolean enable, int durationSeconds) {
        if (client == null || !client.isConnected()) {
            log.warn("MQTT not connected — cannot request network scan");
            return;
        }
        try {
            Map<String, Object> body = new LinkedHashMap<>();
            body.put("enable", enable);
            if (enable) body.put("durationSeconds", durationSeconds);
            String json = mapper.writeValueAsString(body);
            client.publish("home/network-scan/request", new MqttMessage(json.getBytes()));
            log.info("Home network scan request: enable={} durationSeconds={}", enable, durationSeconds);
        } catch (Exception e) {
            log.error("Failed to publish network scan request: {}", e.getMessage());
        }
    }

    /**
     * One message per mDNS service the phone-side agent found this scan
     * window: {name, host, address, port, type, txt}. Registered the same
     * way every other discovery path does (registerCandidate), so a
     * repeat scan finding the same device refreshes rather than
     * duplicates it. type is always the generic HOME_ASSISTANT_ENTITY
     * catch-all -- same fallback Zigbee2MqttAdapter.inferType() and this
     * class's own inferType() already use for "found something real, no
     * way to classify it further yet" -- a raw mDNS record alone doesn't
     * carry enough to infer a real DeviceType, and guessing wrong would be
     * worse than an honest "unclassified."
     */
    @SuppressWarnings("unchecked")
    private void handleNetworkScanResult(String payload) {
        try {
            Map<String, Object> data = mapper.readValue(payload, Map.class);
            String name = String.valueOf(data.get("name"));
            String address = String.valueOf(data.getOrDefault("address", ""));
            Object port = data.get("port");
            if (name == null || name.isBlank() || name.equals("null")) {
                log.debug("Network scan result with no name, skipping: {}", payload);
                return;
            }
            String slug = name.toLowerCase().replaceAll("[^a-z0-9]+", "_").replaceAll("^_+|_+$", "");
            String deviceId = "netscan-" + slug;
            String connectionString = port != null ? address + ":" + port : address;

            DeviceDescriptor descriptor = new DeviceDescriptor(
                deviceId, name, DeviceType.HOME_ASSISTANT_ENTITY,
                Set.of(DeviceCapability.TELEMETRY), "http_poll", connectionString, false, "home");

            Map<String, Object> discovery = new LinkedHashMap<>();
            discovery.put("discoveredFrom", "Home network scan (mDNS)");
            if (data.get("type") != null) discovery.put("serviceType", data.get("type"));
            if (data.get("host") != null) discovery.put("host", data.get("host"));
            if (data.get("txt") != null) discovery.put("txt", data.get("txt"));
            // Found 2026-09-12: DiscoveryServiceClient/cabin-discovery only ever
            // look at attributes["vendor"/"model"/"description"] to decide
            // whether there's anything to identify -- descriptor.name() (the
            // mDNS instance name itself, e.g. "Linksys07040" or "Brother MFC-L2750DW")
            // was never one of those, so every netscan candidate hit
            // has_local_identity()==false and got refused a lookup ("nothing to
            // search for") regardless of whether ANTHROPIC_API_KEY was even set.
            // The instance name is exactly the kind of raw, mDNS-reported string
            // that field exists for -- not a guess, just relaying what the scan
            // already found -- so it belongs in "description", not left out.
            discovery.put("description", data.get("type") != null ? name + " (" + data.get("type") + ")" : name);

            boolean firstSeen = registry.registerCandidate(descriptor, discovery);
            if (firstSeen) log.info("Home network scan discovered new device: {} ({})", name, connectionString);
            else log.debug("Home network scan refreshed device: {} ({})", name, connectionString);
        } catch (Exception e) {
            log.warn("Failed to parse network scan result: {}", e.getMessage());
        }
    }

    /**
     * 2026-08-15: no longer builds/publishes its own CabinEvent. Frigate
     * publishes this topic at its own QoS 0 with no redelivery guarantee --
     * whatever arrives here is a best-effort, low-latency hint that
     * something just happened, not something this backend can treat as the
     * only chance to record it. FrigateEventReconciliationService.
     * upsertDetection() is the single write path both this handler and that
     * service's own REST-backed periodic reconciliation call, keyed on
     * Frigate's own event id (not a fresh random UUID per message) so
     * whichever of the two sees a given detection first doesn't matter and
     * neither can leave stale hasClip/hasSnapshot data the other would have
     * corrected. See that class's javadoc for the full rationale.
     */
    @SuppressWarnings("unchecked")
    private void handleFrigateDetectionEvent(String payload) {
        try {
            Map<String, Object> data = mapper.readValue(payload, Map.class);
            String type = String.valueOf(data.getOrDefault("type", "unknown"));
            Map<String, Object> after = (Map<String, Object>) data.getOrDefault("after", Map.of());
            String camera = String.valueOf(after.getOrDefault("camera", "unknown"));
            String label = String.valueOf(after.getOrDefault("label", "object"));
            // Frigate's own event id (TrackedObject.to_dict()'s "id" field) --
            // required both to fetch that specific event's snapshot/clip via
            // Frigate's /api/events/{id}/... endpoints and to build the
            // deterministic frigate:{id} CabinEvent id upsertDetection()
            // uses. Without one there's nothing to key an upsert on and
            // nothing to ever fetch a clip for, so such a message (seen on
            // Frigate's intermediate "new" event states in practice) isn't
            // useful to record at all.
            Object frigateEventId = after.get("id");
            if (frigateEventId == null) {
                log.debug("Frigate detection event has no id, skipping: {}", payload);
                return;
            }
            double score = after.get("score") instanceof Number n ? n.doubleValue() : 0;
            boolean hasSnapshot = Boolean.TRUE.equals(after.get("has_snapshot"));
            boolean hasClip = Boolean.TRUE.equals(after.get("has_clip"));
            // Frigate's own start_time (unix epoch seconds, fractional) --
            // when the detection actually happened, not whenever this
            // backend happened to be connected and receive the message.
            Object startTime = after.get("start_time");
            Instant occurredAt = startTime instanceof Number n
                ? Instant.ofEpochMilli((long) (n.doubleValue() * 1000)) : Instant.now();
            frigateReconciliation.upsertDetection(String.valueOf(frigateEventId), camera, label, score,
                hasSnapshot, hasClip, occurredAt, type, after);
        } catch (Exception e) {
            log.warn("Failed to parse Frigate detection event: {}", e.getMessage());
        }
    }

    private void handleDirectEvent(String severity, Map<String, Object> data) {
        String deviceId = String.valueOf(data.getOrDefault("deviceId", "system"));
        String eventType = String.valueOf(data.getOrDefault("event", "UNKNOWN"));
        CabinEvent event = new CabinEvent(
            UUID.randomUUID().toString(), deviceId, eventType,
            severity.toUpperCase(), Instant.now(), data);
        eventPublisher.publish(event);
    }

    private DeviceType inferType(Map<String, Object> data) {
        if (data.containsKey("psi"))     return DeviceType.WATER_PRESSURE_SENSOR;
        if (data.containsKey("temp_f"))  return DeviceType.TEMPERATURE_SENSOR;
        if (data.containsKey("alarm"))   return DeviceType.SMOKE_ALARM;
        if (data.containsKey("locked"))  return DeviceType.LOCK;
        if (data.containsKey("motion"))  return DeviceType.MOTION_SENSOR;
        return DeviceType.HOME_ASSISTANT_ENTITY;
    }

    private String determineState(Map<String, Object> data) {
        Object alarm = data.get("alarm");
        if (Boolean.TRUE.equals(alarm)) return "ALARM";
        return "ONLINE";
    }

    @Override public void connectionLost(Throwable cause) {
        log.warn("MQTT connection lost: {}", cause.getMessage());
    }

    @Override public void deliveryComplete(IMqttDeliveryToken token) {}

    @PreDestroy
    public void disconnect() {
        try { if (client != null && client.isConnected()) client.disconnect(); }
        catch (MqttException ignored) {}
    }
}
