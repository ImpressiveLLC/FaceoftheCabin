package com.cabin.orchestrator.devices;

import com.cabin.orchestrator.devices.adapter.ProtocolAdapter;
import com.cabin.orchestrator.devices.model.*;
import com.cabin.orchestrator.ontology.DeviceCatalogService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Central registry for all devices across all locations.
 * - DeviceDescriptor: static config (capabilities, adapter, connection, location)
 * - DeviceStatus: runtime state (updated by MQTT bridge and HA polling)
 * Dispatches commands to the correct ProtocolAdapter.
 */
@Component
public class DeviceRegistry {

    private static final Set<String> PRODUCT_FIELDS = Set.of("vendor", "manufacturer", "model", "model_id", "vendorReportedFields");
    // A discovery-only snapshot, never populated from a runtime report.
    private record PendingIdentity(String adapter, String connection, String location, String ieee,
                                   boolean zigbeePair, Map<String, Object> fields) {}
    private final Map<String, PendingIdentity> pendingIdentities = new ConcurrentHashMap<>();
    private final Map<String, DeviceStatus> statuses = new ConcurrentHashMap<>();
    private final Map<String, DeviceDescriptor> descriptors = new ConcurrentHashMap<>();
    private final Map<String, ProtocolAdapter> adapters = new ConcurrentHashMap<>();
    private final Map<String, DeviceLifecycleState> lifecycleStates = new ConcurrentHashMap<>();
    // W-162: counts each time a device gains or loses assignment, so a publisher can tell that its history broke.
    private final Map<String, Long> assignmentGenerations = new ConcurrentHashMap<>();
    private final Set<String> configurationAsserted = ConcurrentHashMap.newKeySet();
    private final DeviceLifecycleStore lifecycleStore;
    private final DeviceRepository deviceRepository;
    // Device configuration arrives on HTTP threads while discovery arrives on
    // MQTT callback and scheduler threads. Both descriptor and status must be
    // decided and written under the same per-device lock; two independent
    // ConcurrentHashMaps do not make a cross-map transaction atomic.
    private final Map<String, Object> deviceLocks = new ConcurrentHashMap<>();
    // Catalog S3 shadow read (W-161). Optional so the plain unit-test constructors need no catalog; a null
    // service means device reads carry no catalog fields, exactly as before S3.
    private DeviceCatalogService catalogService;

    @Autowired(required = false)
    public void setCatalogService(DeviceCatalogService catalogService) {
        this.catalogService = catalogService;
    }

    /** Attribute on a row that has not reported since this start. */
    public static final String AWAITING_FIRST_REPORT = "awaitingFirstReport";

    /** What a restore replaced (the start-time placeholder) and the report time it put there. */
    private record Restored(Instant placeholder, Instant reportedAt) {}
    private final Map<String, Restored> restoredReports = new java.util.concurrent.ConcurrentHashMap<>();

    @Autowired
    public DeviceRegistry(List<ProtocolAdapter> adapterList, DeviceLifecycleStore lifecycleStore,
                           DeviceRepository deviceRepository) {
        this.lifecycleStore = lifecycleStore;
        this.deviceRepository = deviceRepository;
        adapterList.forEach(a -> adapters.put(a.adapterType(), a));
        seedDefaults();
        restorePersistedDevices();
    }

    /** Convenience constructor for isolated unit tests that do care about lifecycle persistence. */
    public DeviceRegistry(List<ProtocolAdapter> adapterList, DeviceLifecycleStore lifecycleStore) {
        this(adapterList, lifecycleStore, noOpDeviceRepository());
    }

    /** Convenience constructor for isolated unit tests. */
    public DeviceRegistry(List<ProtocolAdapter> adapterList) {
        this(adapterList, new DeviceLifecycleStore() {
            @Override public Map<String, DeviceLifecycleRecord> loadAll() { return Map.of(); }
            @Override public void save(DeviceLifecycleRecord record) { }
            @Override public void delete(String deviceId) { }
        });
    }

    /** Empty-string values ("" -- an adapter's own JSON default for an absent field) count as absent, not a real fact worth persisting. */
    private static String stringAttr(Map<String, Object> attrs, String key) {
        Object value = attrs.get(key);
        if (!(value instanceof String s) || s.isBlank()) return null;
        return s;
    }

    private static DeviceRepository noOpDeviceRepository() {
        return new DeviceRepository() {
            @Override public void upsert(String deviceId, DeviceMetadata metadata) { }
            @Override public Optional<DeviceMetadata> find(String deviceId) { return Optional.empty(); }
            @Override public Map<String, DeviceMetadata> loadAll() { return Map.of(); }
        };
    }

    private void seedDefaults() {
        // ── Cabin devices — real paired hardware as of 2026-07-25 ────────────
        // Zigbee devices auto-registered by Zigbee2MqttAdapter (z2m- prefix).
        // Seeds here are non-Zigbee cabin devices only.

        // Future: add cabin thermostat, smoke alarm, cameras when installed
        // Future: add home hub devices when home-hub is deployed

        // ── Home devices — first-boot seeds only (disabled) ──────────────────
        // Corrected 2026-10-27: there is no home-hub (D23); Home is a collector reporting to this head. These
        // rows are disabled seeds for a first boot. A persisted record overrides a seed, so a seed's enabled
        // flag says nothing about the live row: home-cam-driveway is persisted ASSIGNED and enabled and a camera
        // exists at Home behind it (Nate, 2026-10-27). The other four cameras are not confirmed.

        // Reolink RLC-810A PoE cameras (5× — Frigate, home LAN 192.168.1.20–24)
        registerDescriptor(new DeviceDescriptor(
            "home-cam-front", "Home Front Door Camera", DeviceType.CAMERA,
            Set.of(DeviceCapability.STREAM, DeviceCapability.PRESENCE),
            "rtsp", "rtsp://admin:{FRIGATE_RTSP_PASSWORD}@192.168.1.20:554/h264Preview_01_main",
            false, "home"));

        registerDescriptor(new DeviceDescriptor(
            "home-cam-driveway", "Home Driveway Camera", DeviceType.CAMERA,
            Set.of(DeviceCapability.STREAM, DeviceCapability.PRESENCE),
            "rtsp", "rtsp://admin:{FRIGATE_RTSP_PASSWORD}@192.168.1.21:554/h264Preview_01_main",
            false, "home"));

        registerDescriptor(new DeviceDescriptor(
            "home-cam-backyard", "Home Backyard Camera", DeviceType.CAMERA,
            Set.of(DeviceCapability.STREAM, DeviceCapability.PRESENCE),
            "rtsp", "rtsp://admin:{FRIGATE_RTSP_PASSWORD}@192.168.1.22:554/h264Preview_01_main",
            false, "home"));

        registerDescriptor(new DeviceDescriptor(
            "home-cam-garage", "Home Garage Camera", DeviceType.CAMERA,
            Set.of(DeviceCapability.STREAM, DeviceCapability.PRESENCE),
            "rtsp", "rtsp://admin:{FRIGATE_RTSP_PASSWORD}@192.168.1.23:554/h264Preview_01_main",
            false, "home"));

        registerDescriptor(new DeviceDescriptor(
            "home-cam-side", "Home Side Door Camera", DeviceType.CAMERA,
            Set.of(DeviceCapability.STREAM, DeviceCapability.PRESENCE),
            "rtsp", "rtsp://admin:{FRIGATE_RTSP_PASSWORD}@192.168.1.24:554/h264Preview_01_main",
            false, "home"));

        registerDescriptor(new DeviceDescriptor(
            "home-lock-front", "Home Front Door Lock", DeviceType.LOCK,
            Set.of(DeviceCapability.COMMAND, DeviceCapability.ACCESS_CONTROL),
            "ha_rest", "lock.home_front_door", false, "home"));

        registerDescriptor(new DeviceDescriptor(
            "home-lock-back", "Home Back Door Lock", DeviceType.LOCK,
            Set.of(DeviceCapability.COMMAND, DeviceCapability.ACCESS_CONTROL),
            "ha_rest", "lock.home_back_door", false, "home"));

        registerDescriptor(new DeviceDescriptor(
            "home-thermostat-main", "Home Thermostat", DeviceType.THERMOSTAT,
            Set.of(DeviceCapability.TELEMETRY, DeviceCapability.COMMAND, DeviceCapability.CLIMATE),
            "ha_rest", "climate.home_thermostat", false, "home"));

        registerDescriptor(new DeviceDescriptor(
            "home-smoke-co-main", "Home Smoke/CO Alarm", DeviceType.SMOKE_ALARM,
            Set.of(DeviceCapability.TELEMETRY, DeviceCapability.ALARM),
            "ha_rest", "binary_sensor.home_kidde_smoke_co", false, "home"));

        registerDescriptor(new DeviceDescriptor(
            "home-energy-main", "Home Energy Monitor", DeviceType.POWER_METER,
            Set.of(DeviceCapability.TELEMETRY, DeviceCapability.POWER_MONITOR),
            "ha_rest", "sensor.home_emporia_total_power_w", false, "home"));

        registerDescriptor(new DeviceDescriptor(
            "home-lg-washer", "Home LG Washer", DeviceType.WASHING_MACHINE,
            Set.of(DeviceCapability.TELEMETRY, DeviceCapability.APPLIANCE),
            "ha_rest", "sensor.home_lg_washer_state", false, "home"));

        registerDescriptor(new DeviceDescriptor(
            "home-lg-dryer", "Home LG Dryer", DeviceType.DRYER,
            Set.of(DeviceCapability.TELEMETRY, DeviceCapability.APPLIANCE),
            "ha_rest", "sensor.home_lg_dryer_state", false, "home"));

        registerDescriptor(new DeviceDescriptor(
            "home-bosch-dishwasher", "Home Bosch Dishwasher", DeviceType.DISHWASHER,
            Set.of(DeviceCapability.TELEMETRY, DeviceCapability.COMMAND, DeviceCapability.APPLIANCE),
            "ha_rest", "sensor.home_bosch_dishwasher_door", false, "home"));

        registerDescriptor(new DeviceDescriptor(
            "home-daikin-hvac", "Home Daikin Aurora HVAC", DeviceType.THERMOSTAT,
            Set.of(DeviceCapability.TELEMETRY, DeviceCapability.COMMAND, DeviceCapability.CLIMATE),
            "ha_rest", "climate.home_daikin_aurora", false, "home"));
    }

    private void restorePersistedDevices() {
        lifecycleStore.loadAll().forEach((deviceId, record) -> {
            synchronized (lockFor(deviceId)) {
                DeviceDescriptor descriptor = record.descriptor();
                descriptors.put(deviceId, descriptor);
                setLifecycle(deviceId, record.lifecycleState());
                if (record.configurationAsserted()) configurationAsserted.add(deviceId);
                else configurationAsserted.remove(deviceId);
                statuses.put(deviceId, statusWithLifecycle(
                    descriptor, statuses.get(deviceId), record.lifecycleState(), record.extraAttributes(), record.updatedAt()));
            }
        });
    }

    /**
     * Register trusted code-defined configuration (seeds and tests). A new
     * descriptor is assigned; updating an existing candidate records that its
     * configuration was asserted without silently accepting it into scope.
     * Person-authored API writes use saveConfiguration/registerConfiguredDevice
     * below so persistence happens before memory changes.
     */
    public void registerDescriptor(DeviceDescriptor desc) {
        synchronized (lockFor(desc.deviceId())) {
            DeviceLifecycleState lifecycle = lifecycleStates.getOrDefault(
                desc.deviceId(), DeviceLifecycleState.ASSIGNED);
            descriptors.put(desc.deviceId(), desc);
            setLifecycle(desc.deviceId(), lifecycle);
            configurationAsserted.add(desc.deviceId());
            statuses.put(desc.deviceId(), statusWithLifecycle(desc, statuses.get(desc.deviceId()), lifecycle));
        }
    }

    /** A bridge replay cannot reclaim a Zigbee id moved to another adapter. */
    public boolean movedOffZigbeeBridge(String id) {
        var current = descriptors.get(id);
        return id.startsWith("z2m-") && current != null && !"mqtt".equals(current.protocolAdapter());
    }

    /**
     * Register a device seen by an integration without pretending a person has
     * configured it. Discovery metadata travels with the status so every UI can
     * render the candidate and explain where it came from.
     */
    public boolean registerCandidate(DeviceDescriptor desc, Map<String, Object> discoveryAttributes) {
        synchronized (lockFor(desc.deviceId())) {
            DeviceDescriptor existingDescriptor = descriptors.get(desc.deviceId());
            boolean firstSeen = existingDescriptor == null;
            if ("mqtt".equals(desc.protocolAdapter()) && movedOffZigbeeBridge(desc.deviceId())) return false;

            DeviceLifecycleState lifecycle = lifecycleStates.getOrDefault(
                desc.deviceId(), DeviceLifecycleState.CANDIDATE);
            // The network scan id comes from a name. A new service under that name
            // cannot silently replace an accepted endpoint through an unrelated save.
            if (!firstSeen && (isNetworkScan(existingDescriptor) || isNetworkScan(desc))
                    && (lifecycle != DeviceLifecycleState.CANDIDATE || configurationAsserted.contains(desc.deviceId()))
                    && conflictsWithNetworkIdentity(existingDescriptor, desc, discoveryAttributes)) {
                statuses.computeIfPresent(desc.deviceId(), (id, prior) -> {
                    Map<String, Object> attrs = new LinkedHashMap<>(prior.attributes());
                    attrs.put("identityReview", true);
                    return new DeviceStatus(id, prior.type(), prior.name(), prior.state(), prior.lastSeen(),
                        attrs, prior.location(), prior.haEntityReport());
                });
                return false;
            }
            DeviceStatus previous = statuses.get(desc.deviceId());
            boolean unverifiedScan = !firstSeen && isNetworkScan(existingDescriptor)
                && lifecycle != DeviceLifecycleState.CANDIDATE
                && (previous == null || !previous.attributes().containsKey("serviceType"));
            // Human-authored fields become sticky independently from lifecycle:
            // a renamed candidate remains a candidate until an explicit action,
            // but discovery must not erase the saved name meanwhile.
            boolean configured = existingDescriptor != null
                && (configurationAsserted.contains(desc.deviceId()) || lifecycle != DeviceLifecycleState.CANDIDATE);
            DeviceDescriptor merged = mergeDiscoveryDescriptor(existingDescriptor, desc, configured);
            boolean zigbee = desc.deviceId().startsWith("z2m-");
            boolean zigbeePair = zigbee && "mqtt".equals(desc.protocolAdapter())
                && discoveryAttributes != null
                && "Zigbee2MQTT bridge/devices".equals(discoveryAttributes.get("discoveredFrom"))
                && stringAttr(discoveryAttributes, "vendor") != null && stringAttr(discoveryAttributes, "model") != null
                && !discoveryAttributes.containsKey("manufacturer") && !discoveryAttributes.containsKey("model_id");
            // An incomplete republish can leave both old columns intact. An endpoint
            // move can also be transient (passive discovery does not save config).
            if (configured && zigbee && "mqtt".equals(existingDescriptor.protocolAdapter())
                    && (!zigbeePair || !sameEndpoint(existingDescriptor, desc))) {
                lifecycleStore.forgetLookupPair(desc.deviceId());
            }
            descriptors.put(desc.deviceId(), merged);
            setLifecycle(desc.deviceId(), lifecycle);

            statuses.compute(desc.deviceId(), (id, existing) -> {
                Map<String, Object> attrs = new LinkedHashMap<>(existing == null ? Map.of() : existing.attributes());
                // A partial bridge report must not inherit the previous product's other half.
                if (zigbee) PRODUCT_FIELDS.forEach(attrs::remove);
                // A candidate may have been replaced before it was accepted. Do not
                // combine details from two endpoints that advertise the same name.
                if (!configured && !firstSeen && isNetworkScan(desc)
                        && (!Objects.equals(desc.connectionString(), existingDescriptor.connectionString())
                            || differentScanField(attrs, discoveryAttributes, "serviceType")
                            || differentScanField(attrs, discoveryAttributes, "host"))) {
                    NETWORK_IDENTITY.forEach(attrs::remove);
                    attrs.remove("txt");
                }
                if (discoveryAttributes != null) {
                    discoveryAttributes.forEach((key, value) -> {
                        if (value == null) attrs.remove(key);
                        else attrs.put(key, value);
                    });
                }
                // A nudge for a device new to this process's memory. Passive
                // discovery deliberately never persists (see the comment
                // below on descriptors/statuses) -- an undecided candidate
                // does not survive a restart, so firstSeen legitimately
                // goes true again on the next republish after a deploy.
                // That's acceptable here: it re-surfaces a still-undecided
                // device rather than losing the prompt permanently. Cleared
                // within this process's lifetime by statusWithLifecycle
                // once the device leaves CANDIDATE, or explicitly by
                // DeviceDiscoveryController when a lookup is run for it.
                if (firstSeen && lifecycle == DeviceLifecycleState.CANDIDATE) {
                    attrs.put("discoverySuggested", true);
                }
                if (unverifiedScan) attrs.put("identityReview", true);
                putLifecycleAttributes(attrs, lifecycle, merged.enabled());
                attrs.put("source", merged.protocolAdapter());
                attrs.put("capabilities", merged.capabilities().stream().map(Enum::name).sorted().toList());
                // Discovery stages attributes before the status update. Keep only the previous poll order.
                var prior = existing == null ? null : existing.reportFor(merged);
                return new DeviceStatus(id, merged.type(), merged.name(), existing == null ? "UNKNOWN" : existing.state(),
                    existing == null ? Instant.now() : existing.lastSeen(), attrs, merged.location(),
                    prior == null ? null : prior.unknown());
            });
            rememberIdentity(desc, discoveryAttributes, lifecycle, zigbeePair);
            // A no-op for a still-undecided candidate with no `device` row
            // yet (see the comment above on why passive discovery doesn't
            // persist) -- upsert() only updates an existing row. Manufacturer/
            // model ride whatever key each adapter already populates
            // ("vendor"/"model" for Zigbee2MqttAdapter); other adapters that
            // don't populate them just leave metadata unchanged, not nulled.
            if (discoveryAttributes != null) {
                upsertMetadataIfPresent(desc.deviceId(), discoveryAttributes);
                fillHomeAssistantManufacturer(desc, discoveryAttributes);
            }
            return firstSeen;
        }
    }

    /**
     * Register a candidate that must survive a backend restart before a
     * person gets to Accept or reject it -- for sources with no ongoing
     * rediscovery loop of their own. registerCandidate() above is designed
     * around Z2M/HA's continuous re-announce (an undecided candidate simply
     * reappears on the next republish, so skipping persistence there is
     * deliberate, not an oversight -- see that method's own comment).
     * Platform imports (D10: SmartThings/Ring via PlatformImportController)
     * have no such loop -- a device confirmed here and left un-Accepted
     * would otherwise silently vanish on the next deploy.
     *
     * Reuses the same DeviceLifecycleStore/extraAttributes plumbing every
     * other lifecycle state already persists through (see
     * DeviceLifecycleRecord's own doc comment on extraAttributes being
     * deliberately generic for exactly this kind of reuse -- "room" was
     * the first tenant, this is the second) rather than a new scheduled
     * re-sync subsystem against each platform's live API, which couldn't
     * even run today: the Vaultwarden one-time operator setup that
     * OAuth-backed re-sync would depend on is still pending. "vendor"/
     * "model" in attributes are upserted into DeviceMetadata exactly like
     * registerCandidate() does; everything else (e.g. "importedFrom")
     * becomes a durable extraAttributes entry on the lifecycle record, so
     * it round-trips through a restart the same way "room" does.
     */
    public void registerPersistentCandidate(DeviceDescriptor desc, Map<String, Object> attributes) {
        synchronized (lockFor(desc.deviceId())) {
            if (descriptors.containsKey(desc.deviceId())) {
                throw new IllegalStateException("Device already registered: " + desc.deviceId());
            }
            Map<String, Object> extraAttributes = new LinkedHashMap<>(attributes);
            extraAttributes.remove("vendor");
            extraAttributes.remove("model");
            DeviceLifecycleRecord record = new DeviceLifecycleRecord(
                desc, DeviceLifecycleState.CANDIDATE, false, extraAttributes);
            lifecycleStore.save(record);
            applyPersistedRecord(record);
            upsertMetadataIfPresent(desc.deviceId(), attributes);
            fillHomeAssistantManufacturer(desc, attributes);
        }
    }

    // A friendly MQTT topic may be reused. A blank observation is not a
    // replacement, but a different IEEE address invalidates even a deferred retry.
    private void rememberIdentity(DeviceDescriptor desc, Map<String, Object> attrs, DeviceLifecycleState lifecycle, boolean zigbeePair) {
        String id = desc.deviceId();
        if (isNetworkScan(desc)) {
            pendingIdentities.remove(id);
            return;
        }
        var prior = pendingIdentities.get(id);
        String ieee = attrs == null ? null : stringAttr(attrs, "ieeeAddress");
        if (prior != null && (!Objects.equals(desc.protocolAdapter(), prior.adapter())
                || !Objects.equals(desc.location(), prior.location())
                || !Objects.equals(desc.connectionString(), prior.connection())
                || (ieee != null && prior.ieee() != null && !ieee.equalsIgnoreCase(prior.ieee())))) {
            pendingIdentities.remove(id);
            prior = null;
        }
        if (attrs == null || (prior == null && lifecycle != DeviceLifecycleState.CANDIDATE)) return;
        Map<String, Object> fields = new LinkedHashMap<>();
        for (String key : List.of("vendor", "model", "manufacturer")) {
            String value = stringAttr(attrs, key);
            if (value != null && value.length() <= 256 && value.chars().noneMatch(Character::isISOControl)) {
                fields.put(key, value);
            }
        }
        if (prior != null) {
            if (ieee == null) ieee = prior.ieee();
            if (fields.isEmpty()) fields.putAll(prior.fields());
        }
        if (!fields.isEmpty()) pendingIdentities.put(id,
            new PendingIdentity(desc.protocolAdapter(), desc.connectionString(), desc.location(), ieee, zigbeePair, Map.copyOf(fields)));
    }

    // Passive discovery cannot update a missing row. Reuse the reported identity
    // once a person saves that candidate, never replaying it onto another endpoint.
    private void saveCandidateDecision(DeviceLifecycleRecord record) {
        lifecycleStore.save(record);
        applyPersistedRecord(record);
        // A disabled rename can persist a candidate before the user accepts it.
        if (record.lifecycleState().isInScope()) fillAcceptedIdentity(record.descriptor());
    }

    // Called under the same device lock as discovery. Retry only the observation
    // for the accepted endpoint, never attributes copied from a runtime writer.
    private void fillAcceptedIdentity(DeviceDescriptor device) {
        String id = device.deviceId();
        PendingIdentity pending = pendingIdentities.remove(id);
        if (pending == null || !Objects.equals(device.protocolAdapter(), pending.adapter())
                || !Objects.equals(device.connectionString(), pending.connection())
                || !Objects.equals(device.location(), pending.location())) return;
        var attrs = pending.fields();
        String vendor = stringAttr(attrs, "vendor");
        String model = stringAttr(attrs, "model");
        try {
            String maker = vendor != null ? vendor : "ha_rest".equals(device.protocolAdapter())
                ? stringAttr(attrs, "manufacturer") : null;
            if (maker == null && model == null) return;
            var stored = deviceRepository.find(id);
            String oldMaker = stored.map(DeviceMetadata::manufacturer).filter(v -> !v.isBlank()).orElse(null);
            String oldModel = stored.map(DeviceMetadata::model).filter(v -> !v.isBlank()).orElse(null);
            // Never complete a partial identity unless the observation agrees on the known field.
            if (oldMaker != null && !oldMaker.equalsIgnoreCase(maker)) return;
            if (oldModel != null && !oldModel.equalsIgnoreCase(model)) return;
            if (oldMaker != null) vendor = null;
            if (oldModel != null) model = null;
            if (vendor != null || model != null) {
                deviceRepository.upsertDiscovered(id, new DeviceMetadata(
                    vendor, model, null, Instant.now(), null, null, "system", null, 0));
            }
            if (oldMaker == null) fillHomeAssistantManufacturer(device, attrs);
            if (pending.zigbeePair() && attrs.containsKey("vendor") && attrs.containsKey("model")
                    && device.connectionString() != null && !device.connectionString().isBlank()) {
                lifecycleStore.rememberLookupPair(device, (String) attrs.get("vendor"), (String) attrs.get("model"));
            }
        } catch (RuntimeException failure) {
            pendingIdentities.put(id, pending);
            org.slf4j.LoggerFactory.getLogger(DeviceRegistry.class).warn(
                "Device saved but identity enrichment failed ({}). Retry acceptance or rediscover.",
                failure.getClass().getSimpleName());
        }
    }

    private static boolean sameEndpoint(DeviceDescriptor previous, DeviceDescriptor next) {
        return Objects.equals(previous.protocolAdapter(), next.protocolAdapter())
            && Objects.equals(previous.connectionString(), next.connectionString())
            && Objects.equals(previous.location(), next.location());
    }

    /** Lookup only. Never merge saved identity into a status or expose the proof. */
    public Map<String, Object> acceptedLookupPair(String id) {
        synchronized (lockFor(id)) {
            DeviceDescriptor device = descriptors.get(id);
            if (device == null || !id.startsWith("z2m-") || !"mqtt".equals(device.protocolAdapter())
                    || !lifecycleState(id).isInScope() || device.connectionString() == null
                    || device.connectionString().isBlank()) return Map.of();
            return lifecycleStore.lookupPair(device);
        }
    }

    /** Manufacturer/model ride whatever key each caller already populates ("vendor"/"model"). */
    private void upsertMetadataIfPresent(String deviceId, Map<String, Object> attrs) {
        String manufacturer = stringAttr(attrs, "vendor");
        String model = stringAttr(attrs, "model");
        if (manufacturer != null || model != null) {
            deviceRepository.upsertDiscovered(deviceId, new DeviceMetadata(
                manufacturer, model, null, Instant.now(), null, null, "system", null, 0));
        }
    }

    /**
     * Home Assistant names the maker "manufacturer". It is weaker than "vendor": used only when vendor is absent or
     * blank, and only to fill an empty column. The adapter comes from the descriptor, not from the attributes.
     */
    private void fillHomeAssistantManufacturer(DeviceDescriptor desc, Map<String, Object> attrs) {
        if (!"ha_rest".equals(desc.protocolAdapter())) return;
        Object vendor = attrs.get("vendor");
        if (vendor != null && !(vendor instanceof String text && text.isBlank())) return;
        if (attrs.get("manufacturer") instanceof String name && !name.isBlank() && name.length() <= 256
                && name.chars().noneMatch(Character::isISOControl)) {
            deviceRepository.fillManufacturer(desc.deviceId(), name.strip());
        }
    }

    /**
     * Clear the one-time "new device -- want to look it up?" nudge once a
     * person has acted on it, whether by explicitly running a discovery
     * lookup or by deciding the candidate outright. Doesn't touch
     * lifecycle, descriptor, or any persisted state -- attrs.
     */
    public void dismissDiscoverySuggestion(String deviceId) {
        synchronized (lockFor(deviceId)) {
            DeviceStatus existing = statuses.get(deviceId);
            if (existing == null || !existing.attributes().containsKey("discoverySuggested")) return;
            Map<String, Object> attrs = new LinkedHashMap<>(existing.attributes());
            attrs.remove("discoverySuggested");
            statuses.put(deviceId, new DeviceStatus(existing.deviceId(), existing.type(), existing.name(),
                existing.state(), existing.lastSeen(), attrs, existing.location(), existing.haEntityReport()));
        }
    }

    /**
     * Merge ownership for repeated integration discovery.
     *
     * Sticky after configuration: enabled, name, location, type and
     * capabilities. The last two are safety-relevant and require a future
     * explicit re-detect action rather than trusting a degraded discovery
     * snapshot. Adapter/connection remain source-owned and refreshable.
     * A never-configured candidate accepts all corrected discovery fields.
     */
    private DeviceDescriptor mergeDiscoveryDescriptor(DeviceDescriptor existing,
                                                        DeviceDescriptor discovered,
                                                        boolean configured) {
        if (existing == null) return discovered;
        return new DeviceDescriptor(
            discovered.deviceId(),
            configured ? existing.name() : discovered.name(),
            configured ? existing.type() : discovered.type(),
            configured ? existing.capabilities() : discovered.capabilities(),
            discovered.protocolAdapter(),
            discovered.connectionString(),
            configured ? existing.enabled() : discovered.enabled(),
            configured ? existing.location() : discovered.location());
    }

    /** Persist and register a manually-created or fully configured device. */
    public DeviceDescriptor registerConfiguredDevice(DeviceDescriptor descriptor) {
        synchronized (lockFor(descriptor.deviceId())) {
            DeviceLifecycleRecord record = new DeviceLifecycleRecord(
                descriptor, DeviceLifecycleState.ASSIGNED, true, networkIdentity(descriptor, Map.of()));
            saveCandidateDecision(record);
            return descriptor;
        }
    }

    /**
     * Persist only an actual configuration change. Candidate configuration can
     * be reviewed and renamed without implying acceptance. Explicitly saving a
     * candidate as enabled is itself a person-authored decision to use it, so
     * that write atomically accepts and assigns the device. The separate ACCEPT
     * lifecycle action remains useful when the person only wants the device in
     * scope as AVAILABLE without assigning or enabling it yet.
     */
    public ConfigurationSaveResult saveConfiguration(String deviceId, String name, boolean enabled) {
        return saveConfiguration(deviceId, name, enabled, Map.of());
    }

    /** Discovery must check the same name rule before it persists a separate ACCEPT. */
    public static String configurationName(String name, String currentName) {
        String nextName = name == null ? currentName : name.trim();
        if (nextName.isBlank()) throw new IllegalArgumentException("Device name cannot be blank");
        return nextName;
    }

    /**
     * extraAttributes (added 2026-08-18, UX rework's room field) rides the
     * same DeviceLifecycleRecord slot saveConfiguration already persists
     * name/enabled through -- see DeviceLifecycleRecord's own comment for
     * why this wasn't added as a real DeviceDescriptor field instead.
     * Always treated as a real change when non-empty: unlike name/enabled,
     * the registry has no cheap prior value to diff extraAttributes
     * against here (it's not part of `existing`, a DeviceDescriptor), so
     * a caller explicitly passing extraAttributes is trusted to mean "save
     * this" rather than optimized away as a possible no-op.
     */
    public ConfigurationSaveResult saveConfiguration(String deviceId, String name, boolean enabled,
                                                       Map<String, Object> extraAttributes) {
        synchronized (lockFor(deviceId)) {
            DeviceDescriptor existing = descriptors.get(deviceId);
            if (existing == null) throw new NoSuchElementException("Device not found: " + deviceId);
            DeviceLifecycleState current = lifecycleState(deviceId);
            if (current.isPreviouslyExposed()) {
                throw new IllegalStateException("Review this previously exposed device before configuring it");
            }
            String nextName = configurationName(name, existing.name());
            if (extraAttributes.containsKey("parentDeviceId")) {
                validateParentDeviceId(deviceId, existing.location(), extraAttributes.get("parentDeviceId"));
            }
            if (extraAttributes.containsKey("formerDeviceIds")) {
                extraAttributes = new java.util.LinkedHashMap<>(extraAttributes);
                extraAttributes.put("formerDeviceIds",
                    validateFormerDeviceIds(deviceId, extraAttributes.get("formerDeviceIds")));
            }
            boolean changed = !Objects.equals(existing.name(), nextName) || existing.enabled() != enabled
                || !extraAttributes.isEmpty();
            if (!changed) return new ConfigurationSaveResult(false, current, existing);

            DeviceDescriptor updated = new DeviceDescriptor(
                existing.deviceId(), nextName, existing.type(), existing.capabilities(),
                existing.protocolAdapter(), existing.connectionString(), enabled, existing.location());
            DeviceLifecycleState target = current == DeviceLifecycleState.AVAILABLE
                || (current == DeviceLifecycleState.CANDIDATE && !existing.enabled() && enabled)
                ? DeviceLifecycleState.ASSIGNED : current;
            DeviceLifecycleRecord record = new DeviceLifecycleRecord(updated, target, true,
                networkIdentity(updated, extraAttributes));
            saveCandidateDecision(record);
            return new ConfigurationSaveResult(true, target, updated);
        }
    }

    /**
     * W-88: link a discovered device under its parent without treating the link as a person
     * accepting or configuring the device. Unlike {@link #saveConfiguration} this leaves the
     * descriptor, the lifecycle state and the "configuration asserted" flag exactly as they are,
     * so a candidate stays a candidate and later discovery can still refresh it. The parent is
     * validated like any other (exists, same location, no self or cycle). Returns whether
     * anything changed; a blank parent clears the link.
     */
    public boolean setDiscoveredParent(String deviceId, String parentDeviceId) {
        synchronized (lockFor(deviceId)) {
            DeviceDescriptor existing = descriptors.get(deviceId);
            if (existing == null) return false;
            DeviceLifecycleState current = lifecycleState(deviceId);
            if (current.isPreviouslyExposed()) return false;
            String next = parentDeviceId == null ? "" : parentDeviceId.trim();
            DeviceStatus status = statuses.get(deviceId);
            Object have = status == null ? null : status.attributes().get("parentDeviceId");
            if (next.equals(have == null ? "" : String.valueOf(have).trim())) return false;
            validateParentDeviceId(deviceId, existing.location(), next);
            DeviceLifecycleRecord record = new DeviceLifecycleRecord(
                existing, current, configurationAsserted.contains(deviceId), Map.of("parentDeviceId", next));
            lifecycleStore.save(record);
            applyPersistedRecord(record);
            return true;
        }
    }

    /**
     * Real invariants for the device→services hierarchy's MVP
     * parentDeviceId link (2026-08-25): a blank value clears the parent
     * and is always valid. A non-blank value must name a real, existing
     * device, at the same location, that isn't this device itself and
     * doesn't already lead back to this device through its own parent
     * chain. Deliberately checked here rather than left to the frontend
     * -- extraAttributes is otherwise opaque to this class, but a
     * dangling or cyclic parent reference is a real data-integrity bug,
     * not a cosmetic one.
     */
    /**
     * W-101b D3: {@code formerDeviceIds} is history only. Each entry is a non-blank id that is not this device,
     * not any live row's id (a former id that is still a device would fold that device's history in), not
     * repeated, and not already claimed by another device. A null or empty list clears it. Returns the cleaned list.
     */
    private List<String> validateFormerDeviceIds(String deviceId, Object raw) {
        if (raw == null) return List.of();
        if (!(raw instanceof List<?> list)) throw new IllegalArgumentException("formerDeviceIds must be a list of ids");
        List<String> out = new ArrayList<>();
        for (Object o : list) {
            if (!(o instanceof String text)) throw new IllegalArgumentException("formerDeviceIds must hold strings only");
            String id = text.trim();
            if (id.isEmpty()) throw new IllegalArgumentException("formerDeviceIds cannot hold a blank id");
            if (id.equals(deviceId)) throw new IllegalArgumentException("A device cannot list its own id as a former id");
            if (descriptors.containsKey(id)) throw new IllegalArgumentException("Former id is a live device: " + id);
            if (out.contains(id)) throw new IllegalArgumentException("Duplicate former id: " + id);
            out.add(id);
        }
        for (Map.Entry<String, DeviceStatus> e : statuses.entrySet()) {
            if (e.getKey().equals(deviceId) || !(e.getValue().attributes().get("formerDeviceIds") instanceof List<?> other)) continue;
            for (String id : out) {
                if (other.contains(id)) throw new IllegalArgumentException("Former id " + id + " already belongs to " + e.getKey());
            }
        }
        return out;
    }

    private void validateParentDeviceId(String deviceId, String location, Object parentDeviceIdRaw) {
        String parentDeviceId = parentDeviceIdRaw == null ? "" : String.valueOf(parentDeviceIdRaw).trim();
        if (parentDeviceId.isEmpty()) return;
        if (parentDeviceId.equals(deviceId)) {
            throw new IllegalArgumentException("A device cannot be its own parent");
        }
        DeviceDescriptor parent = descriptors.get(parentDeviceId);
        if (parent == null) {
            throw new IllegalArgumentException("Parent device not found: " + parentDeviceId);
        }
        if (!Objects.equals(parent.location(), location)) {
            throw new IllegalArgumentException("Parent device must be at the same location");
        }
        Set<String> visited = new HashSet<>();
        String current = parentDeviceId;
        while (current != null && visited.add(current)) {
            if (current.equals(deviceId)) {
                throw new IllegalArgumentException("Setting this parent would create a cycle");
            }
            DeviceStatus currentStatus = statuses.get(current);
            Object next = currentStatus == null ? null : currentStatus.attributes().get("parentDeviceId");
            current = next == null || String.valueOf(next).isBlank() ? null : String.valueOf(next).trim();
        }
    }

    /**
     * Apply a person-approved subset of freshly re-discovered fields onto an
     * already-configured device -- the "replace device settings with new
     * definitions" step of a self-discovery re-sync. Unlike
     * saveConfiguration() (name/enabled only, from the manual edit form),
     * this can also replace type/capabilities/location, because the person
     * has explicitly reviewed and approved a discovery result field by
     * field rather than typing a value. Only touches the fields named in
     * selectedFields; enabled state is never touched by this path. A
     * CANDIDATE must go through applyLifecycleAction(ACCEPT) +
     * saveConfiguration() instead (that's what discovery/apply's mode=new
     * does) -- this method is specifically the mode=replace path for a
     * device that's already AVAILABLE or ASSIGNED.
     */
    public ConfigurationSaveResult replaceConfiguration(String deviceId, DeviceDescriptor proposed,
                                                          Set<String> selectedFields) {
        synchronized (lockFor(deviceId)) {
            DeviceDescriptor existing = descriptors.get(deviceId);
            if (existing == null) throw new NoSuchElementException("Device not found: " + deviceId);
            DeviceLifecycleState current = lifecycleState(deviceId);
            if (current == DeviceLifecycleState.CANDIDATE) {
                throw new IllegalStateException("Accept this candidate before replacing its configuration");
            }
            if (current.isPreviouslyExposed()) {
                throw new IllegalStateException("Review this previously exposed device before configuring it");
            }

            String nextName = selectedFields.contains("name") ? proposed.name() : existing.name();
            if (nextName == null || nextName.isBlank()) throw new IllegalArgumentException("Device name cannot be blank");

            DeviceDescriptor updated = new DeviceDescriptor(
                existing.deviceId(),
                nextName,
                selectedFields.contains("type") ? proposed.type() : existing.type(),
                selectedFields.contains("capabilities") ? proposed.capabilities() : existing.capabilities(),
                existing.protocolAdapter(),   // source-owned, not replaceable through this path
                existing.connectionString(),  // source-owned, not replaceable through this path
                existing.enabled(),           // this path never changes enabled state
                selectedFields.contains("location") ? proposed.location() : existing.location());

            if (updated.equals(existing)) return new ConfigurationSaveResult(false, current, existing);

            // A real person-approved change takes an AVAILABLE device into use, as the manual edit does.
            DeviceLifecycleState target = current == DeviceLifecycleState.AVAILABLE
                ? DeviceLifecycleState.ASSIGNED : current;
            DeviceLifecycleRecord record = new DeviceLifecycleRecord(updated, target, true);
            lifecycleStore.save(record);
            applyPersistedRecord(record);
            return new ConfigurationSaveResult(true, target, updated);
        }
    }

    private static final List<String> NETWORK_IDENTITY = List.of("description", "serviceType", "host");

    private static boolean isNetworkScan(DeviceDescriptor device) {
        return device.deviceId().startsWith("netscan-") && "http_poll".equals(device.protocolAdapter());
    }

    private static boolean differentScanField(Map<String, Object> known, Map<String, Object> seen, String key) {
        return seen != null && seen.get(key) instanceof String value
            && known.get(key) instanceof String previous && !previous.equalsIgnoreCase(value);
    }

    private boolean conflictsWithNetworkIdentity(DeviceDescriptor prior, DeviceDescriptor next,
                                                 Map<String, Object> discovery) {
        if (!isNetworkScan(prior) || !isNetworkScan(next)) return true;
        DeviceStatus status = statuses.get(prior.deviceId());
        boolean moved = !Objects.equals(prior.connectionString(), next.connectionString());
        if (moved && status != null && Boolean.TRUE.equals(status.attributes().get("identityReview"))) return true;
        for (String key : List.of("serviceType", "host")) {
            Object known = status == null ? null : status.attributes().get(key);
            Object seen = discovery == null ? null : discovery.get(key);
            if (known instanceof String oldValue && !oldValue.isBlank()) {
                if (seen == null && !moved) continue;
                if (!(seen instanceof String value) || !oldValue.equalsIgnoreCase(value)) return true;
            } else if (moved && (key.equals("serviceType") || seen != null)) {
                return true; // A move needs a known service and matching hosts, or neither host.
            }
        }
        return false;
    }

    // Only retain mDNS identity. Runtime readings and raw TXT records stay transient.
    private Map<String, Object> networkIdentity(DeviceDescriptor device, Map<String, Object> extras) {
        String id = device.deviceId();
        DeviceDescriptor prior = descriptors.get(id);
        if (prior != null && isNetworkScan(prior) && (!isNetworkScan(device)
                || !Objects.equals(device.connectionString(), prior.connectionString()))) {
            // The lifecycle store merges JSON keys. Overwrite old values on explicit replacement.
            Map<String, Object> cleared = new LinkedHashMap<>(extras);
            for (String key : NETWORK_IDENTITY) cleared.put(key, "");
            return cleared;
        }
        if (!isNetworkScan(device)) return extras;
        if (prior == null || lifecycleState(id) == DeviceLifecycleState.ASSIGNED
                || !device.protocolAdapter().equals(prior.protocolAdapter())
                || !Objects.equals(device.connectionString(), prior.connectionString())) return extras;
        DeviceStatus status = statuses.get(id);
        if (status == null || Boolean.TRUE.equals(status.attributes().get("identityReview"))) return extras;
        Map<String, Object> identity = new LinkedHashMap<>(extras);
        for (String key : NETWORK_IDENTITY) {
            if (status.attributes().get(key) instanceof String value && !value.isBlank()
                    && value.length() <= 256 && value.chars().noneMatch(Character::isISOControl)) {
                identity.put(key, value);
            }
        }
        return identity;
    }

    /** Apply a persisted, explicit person-authored lifecycle decision. */
    public LifecycleChangeResult applyLifecycleAction(String deviceId, DeviceLifecycleAction action) {
        synchronized (lockFor(deviceId)) {
            DeviceDescriptor existing = descriptors.get(deviceId);
            if (existing == null) throw new NoSuchElementException("Device not found: " + deviceId);
            DeviceLifecycleState current = lifecycleState(deviceId);
            DeviceLifecycleState target = action.targetState();
            if (action == DeviceLifecycleAction.REVIEW && !current.isPreviouslyExposed()) {
                throw new IllegalStateException("Only previously exposed devices need to return to review");
            }
            if (current == target) {
                if (action == DeviceLifecycleAction.ACCEPT) fillAcceptedIdentity(existing);
                return new LifecycleChangeResult(false, target);
            }
            // "Use this device" on one already in use is satisfied: a stale review screen must not unassign and
            // disable it (W-235). Unassigning stays with DEFER and IGNORE.
            if (action == DeviceLifecycleAction.ACCEPT && current == DeviceLifecycleState.ASSIGNED) {
                fillAcceptedIdentity(existing);
                return new LifecycleChangeResult(false, current);
            }

            // None of the review dispositions grants active use. AVAILABLE is
            // accepted/in-scope but deliberately unassigned and disabled.
            DeviceDescriptor inactive = new DeviceDescriptor(
                existing.deviceId(), existing.name(), existing.type(), existing.capabilities(),
                existing.protocolAdapter(), existing.connectionString(), false, existing.location());
            DeviceLifecycleRecord record = new DeviceLifecycleRecord(
                inactive, target, configurationAsserted.contains(deviceId),
                action == DeviceLifecycleAction.ACCEPT ? networkIdentity(existing, Map.of()) : Map.of());
            if (action == DeviceLifecycleAction.ACCEPT) {
                saveCandidateDecision(record);
            } else {
                lifecycleStore.save(record);
                applyPersistedRecord(record);
            }
            return new LifecycleChangeResult(true, target);
        }
    }

    public DeviceLifecycleState lifecycleState(String deviceId) {
        DeviceLifecycleState lifecycle = lifecycleStates.get(deviceId);
        if (lifecycle != null) return lifecycle;
        DeviceStatus status = statuses.get(deviceId);
        return status != null && Boolean.TRUE.equals(status.attributes().get("candidate"))
            ? DeviceLifecycleState.CANDIDATE : DeviceLifecycleState.ASSIGNED;
    }

    /**
     * W-162: one consistent read for a publication decision. {@code recorded} is the lifecycle this registry
     * explicitly holds for a registered device, never {@link #lifecycleState}'s ASSIGNED fallback.
     * {@code generation} changes whenever the device gains or loses assignment, also between two reads.
     */
    public TelemetryAdmission telemetryAdmission(String deviceId) {
        synchronized (lockFor(deviceId)) {
            DeviceLifecycleState recorded = descriptors.containsKey(deviceId) && statuses.containsKey(deviceId)
                ? lifecycleStates.get(deviceId) : null;
            return new TelemetryAdmission(Optional.ofNullable(recorded),
                assignmentGenerations.getOrDefault(deviceId, 0L));
        }
    }

    public record TelemetryAdmission(Optional<DeviceLifecycleState> recorded, long generation) {}

    /** Every lifecycle write goes through here; the caller holds the device's lock. */
    private void setLifecycle(String deviceId, DeviceLifecycleState next) {
        DeviceLifecycleState previous = lifecycleStates.put(deviceId, next);
        if ((previous != null && previous.allowsActiveUse()) != next.allowsActiveUse()) {
            assignmentGenerations.merge(deviceId, 1L, Long::sum);
        }
    }

    public record ConfigurationSaveResult(
        boolean changed, DeviceLifecycleState lifecycleState, DeviceDescriptor descriptor) {}

    public record LifecycleChangeResult(boolean changed, DeviceLifecycleState lifecycleState) {}

    private void applyPersistedRecord(DeviceLifecycleRecord record) {
        DeviceDescriptor descriptor = record.descriptor();
        DeviceDescriptor previous = descriptors.put(descriptor.deviceId(), descriptor);
        DeviceStatus status = statuses.get(descriptor.deviceId());
        if (previous != null && status != null && descriptor.deviceId().startsWith("z2m-")
                && !sameEndpoint(previous, descriptor)) {
            Map<String, Object> attrs = new LinkedHashMap<>(status.attributes());
            PRODUCT_FIELDS.forEach(attrs::remove);
            status = new DeviceStatus(status.deviceId(), status.type(), status.name(), status.state(),
                status.lastSeen(), attrs, status.location(), status.haEntityReport());
        }
        setLifecycle(descriptor.deviceId(), record.lifecycleState());
        if (record.configurationAsserted()) configurationAsserted.add(descriptor.deviceId());
        else configurationAsserted.remove(descriptor.deviceId());
        statuses.put(descriptor.deviceId(), statusWithLifecycle(
            descriptor, status, record.lifecycleState(), record.extraAttributes(), record.updatedAt()));
    }

    /** Every registered descriptor whose connection string is this one (case-insensitive), whatever its adapter or location. */
    public List<DeviceDescriptor> descriptorsByConnectionString(String connection) {
        if (connection == null) return List.of();
        return descriptors.values().stream()
            .filter(d -> d.connectionString() != null && d.connectionString().equalsIgnoreCase(connection))
            .toList();
    }

    public Optional<DeviceDescriptor> descriptorByConnection(String adapter, String connection, String location) {
        return descriptors.values().stream()
            .filter(d -> Objects.equals(adapter, d.protocolAdapter()))
            .filter(d -> Objects.equals(connection, d.connectionString()))
            .filter(d -> Objects.equals(location, d.location()))
            .findFirst();
    }

    public void register(DeviceStatus status) {
        synchronized (lockFor(status.deviceId())) {
            DeviceLifecycleState lifecycle = lifecycleState(status.deviceId());
            Map<String, Object> attrs = new LinkedHashMap<>(status.attributes());
            DeviceDescriptor descriptor = descriptors.get(status.deviceId());
            boolean enabled = descriptor != null
                ? descriptor.enabled() : Boolean.TRUE.equals(attrs.get("enabled"));
            putLifecycleAttributes(attrs, lifecycle, enabled);
            statuses.put(status.deviceId(), new DeviceStatus(
                status.deviceId(), descriptor == null ? status.type() : descriptor.type(),
                descriptor == null ? status.name() : descriptor.name(), status.state(),
                status.lastSeen(), attrs,
                descriptor == null ? status.location() : descriptor.location()));
        }
    }

    public void update(DeviceStatus status) {
        synchronized (lockFor(status.deviceId())) {
            DeviceStatus current = statuses.get(status.deviceId());
            if (current == null) return; // deleted devices are not resurrected by a stale runtime write
            Restored restored = restoredReports.get(status.deviceId());
            if (restored != null && restored.placeholder().equals(status.lastSeen())) {
                status = onTopOfRestore(current, status, current.lastSeen().equals(restored.reportedAt()));
            }
            DeviceDescriptor descriptor = descriptors.get(status.deviceId());
            Map<String, Object> attrs = new LinkedHashMap<>(status.attributes());
            // A runtime update may have been assembled just before a concurrent
            // config save. Keep the lifecycle keys and configured descriptor
            // authoritative when the write finally obtains this device's lock.
            if (descriptor != null && isNetworkScan(descriptor)) {
                // Runtime observations never decide which network identity was approved.
                for (String key : List.of("identityReview", "description", "host", "serviceType")) {
                    if (current.attributes().containsKey(key)) attrs.put(key, current.attributes().get(key));
                    else attrs.remove(key);
                }
            }
            // A delayed MQTT report may carry attributes copied before a topic
            // or adapter replacement. Discovery owns product fields across both changes.
            if (status.deviceId().startsWith("z2m-")) {
                for (String key : PRODUCT_FIELDS) {
                    if (current.attributes().containsKey(key)) attrs.put(key, current.attributes().get(key));
                    else attrs.remove(key);
                }
            }
            if (current.attributes().containsKey("candidate")) {
                attrs.put("candidate", current.attributes().get("candidate"));
            }
            if (current.attributes().containsKey("deviceLifecycle")) {
                attrs.put("deviceLifecycle", current.attributes().get("deviceLifecycle"));
            }
            if (current.attributes().containsKey("enabled")) {
                attrs.put("enabled", current.attributes().get("enabled"));
            }
            if (status.lastSeen().isAfter(current.lastSeen())) attrs.remove(AWAITING_FIRST_REPORT);
            // A delayed status must not reattach old HA evidence after a newer poll withdrew it.
            // Do not change the existing lastSeen, lifecycle or state update policy.
            var prior = current.reportFor(descriptor);
            var report = status.reportFor(descriptor);
            if (prior != null && (report == null || report.poll() <= prior.poll())) {
                report = prior.unknown();
            } else if (report != null && status.lastSeen().isBefore(current.lastSeen())) {
                report = report.unknown();
            }
            statuses.put(status.deviceId(), new DeviceStatus(
                status.deviceId(), descriptor == null ? status.type() : descriptor.type(),
                descriptor == null ? status.name() : descriptor.name(), status.state(),
                status.lastSeen(), attrs,
                descriptor == null ? status.location() : descriptor.location(), report));
        }
    }

    public List<DeviceStatus> all() {
        return statuses.values().stream().toList();
    }

    public List<DeviceStatus> inScope() {
        return statuses.values().stream()
            .filter(status -> lifecycleState(status.deviceId()).isInScope())
            .toList();
    }

    /**
     * Devices worth showing on read-only monitoring/dashboard surfaces (the
     * main device list, health/checkin counts, My Places) -- everything
     * except what a person explicitly deferred or ignored. A device sitting
     * in CANDIDATE can still be online and reporting real telemetry; hiding
     * it from monitoring just because nobody has reviewed it yet made every
     * already-working device invisible the moment lifecycle review shipped,
     * with no migration path (found 2026-08-13, live user report: health
     * dashboard and My Places went to zero devices even though the real
     * hardware was online). Command dispatch and active polling stay gated
     * by lifecycleState(...).allowsActiveUse() separately -- that's a
     * control decision, not a visibility one, and is deliberately unchanged.
     */
    public List<DeviceStatus> visible() {
        return statuses.values().stream()
            .filter(status -> !lifecycleState(status.deviceId()).isPreviouslyExposed())
            .map(this::withOntologyMetadata)
            .toList();
    }

    public List<DeviceStatus> candidates() {
        return statuses.values().stream()
            .filter(status -> lifecycleState(status.deviceId()) == DeviceLifecycleState.CANDIDATE)
            .map(this::withOntologyMetadata)
            .toList();
    }

    public List<DeviceStatus> previouslyExposed() {
        return statuses.values().stream()
            .filter(status -> lifecycleState(status.deviceId()).isPreviouslyExposed())
            .map(this::withOntologyMetadata)
            .toList();
    }

    public List<DeviceStatus> byLocation(String location) {
        return statuses.values().stream()
            .filter(s -> location.equals(s.location()))
            .map(this::withOntologyMetadata)
            .toList();
    }

    public DeviceStatus get(String deviceId) {
        return withOntologyMetadata(statuses.get(deviceId));
    }

    /**
     * Attaches capabilities/category to every DeviceStatus this registry
     * ever returns to a caller -- added 2026-08-19 to close a real gap: a
     * device's DeviceCapability set lives only on DeviceDescriptor and was
     * never serialized into DeviceStatus, the one shape the frontend
     * actually receives (App.jsx's own comment on WORKFLOW_BY_TYPE says so
     * explicitly), so the UI built a second, hand-maintained, drifting
     * shadow of this exact taxonomy instead of ever seeing the real thing.
     *
     * Computed fresh on every read rather than cached in `attrs` at write
     * time (registerCandidate()/statusWithLifecycle() already stuff a
     * capabilities snapshot into attrs at a few specific mutation points,
     * left as-is, harmless redundancy) -- capabilities/category are a
     * static fact of the descriptor/type, fixed at registration, so
     * deriving them here is both simpler and can never go stale the way a
     * cached copy could if some future write path forgot to refresh it.
     */
    private DeviceStatus withOntologyMetadata(DeviceStatus status) {
        if (status == null) return null;
        Map<String, Object> attrs = new LinkedHashMap<>(status.attributes());
        attrs.put("category", status.type().category().name());
        SmartSwitchMetadata.enrich(status, attrs, statuses.values());
        DeviceDescriptor sourceDescriptor = descriptors.get(status.deviceId());
        if (sourceDescriptor != null && "ha_rest".equals(sourceDescriptor.protocolAdapter())
                && status.type() == DeviceType.POWER_METER && !attrs.containsKey("sourceReportedFields")) {
            // A saved service absent from current HA discovery has no verified quantity.
            attrs.putIfAbsent("entityId", sourceDescriptor.connectionString());
            attrs.put("sourceReportedFields", List.of());
            attrs.put("serviceRole", "unresolved");
        }
        Object sourceFields = attrs.get("sourceReportedFields");
        if (sourceFields == null && status.deviceId().startsWith("z2m-")) sourceFields = attrs.get("vendorReportedFields");
        attrs.put("reportsFields", sourceFields instanceof List<?> fields
            ? fields : status.type().telemetryFields().stream().sorted().toList());
        if (catalogService != null) addCatalogShadow(status, attrs);
        DeviceDescriptor descriptor = descriptors.get(status.deviceId());
        if (descriptor != null) {
            attrs.put("capabilities", descriptor.capabilities().stream().map(Enum::name).sorted().toList());
        }
        // D15/Sprint 5 Area pipe (ratified 2026-09-05): show Area when known,
        // omit gracefully when null -- no "area": null key at all, so the
        // frontend's existing "omit gracefully" handling never has to special-
        // case an empty string vs. absent. Sourced from DeviceMetadata.area
        // (a real column, populated only via the admin PATCH endpoint -- Z2M's
        // own bridge/devices payload carries no location field to auto-derive
        // this from, and friendly_name is the same string that already
        // becomes this device's entity_id, so parsing it would be exactly the
        // "fabricate area from entity_id" anti-pattern this feature's own
        // hard rule forbids).
        deviceRepository.find(status.deviceId())
            .map(DeviceMetadata::area)
            .filter(area -> area != null && !area.isBlank())
            .ifPresent(area -> attrs.put("area", area));
        return new DeviceStatus(status.deviceId(), status.type(), status.name(), status.state(),
            status.lastSeen(), attrs, status.location(), status.haEntityReport());
    }

    /**
     * Catalog S3 (W-161): stamps the catalog the read was checked against and the entry the assigned type maps to.
     * Observation only: the assigned type, capabilities, telemetry and every other field are untouched.
     */
    static final List<String> SHADOW_KEYS = List.of("catalogSource", "catalogHash", "matchedBy", "ontologyTypeId",
        "ontologyContentHash", "catalogDisagreement", "ruleEvaluation", "catalogRuleId", "catalogRuleType",
        "ruleIndependence", "ruleWorkaround", "ruleInputSha256", "ruleInputCapturedAt", "ruleInferenceComparison",
        "assignedTypeComparison");

    private void addCatalogShadow(DeviceStatus status, Map<String, Object> attrs) {
        // Owned keys are cleared first: a stored or incoming attribute map may carry a previous result, and a stale
        // disagreement or ontology id must never survive next to the current one (Codex HOLD on #584).
        SHADOW_KEYS.forEach(attrs::remove);
        DeviceCatalogService.ShadowMatch match = catalogService.shadow(status.type());
        attrs.put("catalogSource", catalogService.source());
        catalogService.catalogHash().ifPresent(hash -> attrs.put("catalogHash", hash));
        if (match.matchedBy() != null) attrs.put("matchedBy", match.matchedBy());
        if (match.ontologyTypeId() != null) attrs.put("ontologyTypeId", match.ontologyTypeId());
        if (match.ontologyContentHash() != null) attrs.put("ontologyContentHash", match.ontologyContentHash());
        if (match.disagreement() != null) {
            attrs.put("catalogDisagreement", match.disagreement().name());
            catalogService.logDisagreement(status.deviceId(), status.type(), match.disagreement());
        }
        // S3b: the catalog's own rules on the classifier input, compared two ways and kept apart: with inferType on the
        // identical input (inference parity) and with the persisted, deliberately sticky assigned type (drift).
        java.util.Optional<DeviceCatalogService.RuleObservation> observed = catalogService.observation(status.deviceId());
        if (observed.isEmpty()) {
            attrs.put("ruleEvaluation", "NOT_EVALUATED");
        } else if (!DeviceCatalogService.RuleObservation.EVALUATED.equals(observed.get().status())) {
            attrs.put("ruleEvaluation", observed.get().status());
        } else {
            DeviceCatalogService.RuleObservation o = observed.get();
            attrs.put("ruleEvaluation", o.status());
            attrs.put("catalogRuleId", o.ruleId());
            attrs.put("catalogRuleType", o.ruleType().name());
            attrs.put("ruleIndependence", o.independent() ? "INDEPENDENT" : "NOT_INDEPENDENT");
            if (o.workaround()) attrs.put("ruleWorkaround", true);
            attrs.put("ruleInputSha256", o.inputSha256());
            attrs.put("ruleInputCapturedAt", o.capturedAt().toString());
            attrs.put("ruleInferenceComparison", o.ruleType() == o.inferredType() ? "MATCH" : "RULE_INFERENCE_DIFFERS");
            attrs.put("assignedTypeComparison", o.ruleType() == status.type() ? "MATCH" : "ASSIGNED_TYPE_DIFFERS");
        }
    }

    public Optional<DeviceDescriptor> descriptor(String deviceId) {
        return Optional.ofNullable(descriptors.get(deviceId));
    }

    /**
     * Runs work that reads this device and then writes it as one step: the registry's own changes to the same device
     * wait, and the work may call them. Other devices do not wait. One backend instance only.
     */
    public <T> T withDeviceLock(String deviceId, java.util.function.Supplier<T> work) {
        synchronized (lockFor(deviceId)) {
            return work.get();
        }
    }

    private Object lockFor(String deviceId) {
        return deviceLocks.computeIfAbsent(deviceId, ignored -> new Object());
    }

    private DeviceStatus statusWithLifecycle(DeviceDescriptor descriptor,
                                             DeviceStatus existing,
                                             DeviceLifecycleState lifecycle) {
        return statusWithLifecycle(descriptor, existing, lifecycle, Map.of(), null);
    }

    /**
     * extraAttributes (added 2026-08-18) layers DeviceLifecycleRecord's
     * durable per-device facts (room, and any future one riding the same
     * slot) onto the live runtime status -- called from both
     * restorePersistedDevices() (so a set room survives a restart) and
     * applyPersistedRecord() (so it's visible immediately on save, not
     * just after the next restart).
     *
     * lifecycleUpdatedAt (Part D, 2026-09-02) is set directly rather than
     * folded into extraAttributes -- see DeviceLifecycleRecord's own doc
     * for why it can't safely ride that channel. A null value (candidate/
     * never-persisted devices) simply omits the attribute rather than
     * writing a misleading "now."
     */
    private DeviceStatus statusWithLifecycle(DeviceDescriptor descriptor,
                                             DeviceStatus existing,
                                             DeviceLifecycleState lifecycle,
                                             Map<String, Object> extraAttributes,
                                             Instant lifecycleUpdatedAt) {
        Map<String, Object> attrs = new LinkedHashMap<>(existing == null ? Map.of() : existing.attributes());
        if (lifecycle != DeviceLifecycleState.CANDIDATE) attrs.remove("discoverySuggested");
        putLifecycleAttributes(attrs, lifecycle, descriptor.enabled());
        attrs.put("source", descriptor.protocolAdapter());
        attrs.put("capabilities", descriptor.capabilities().stream().map(Enum::name).sorted().toList());
        attrs.putAll(extraAttributes);
        if (descriptor.deviceId().startsWith("netscan-")) {
            for (String key : NETWORK_IDENTITY) {
                if ("".equals(extraAttributes.get(key))) attrs.remove(key);
            }
            if ("".equals(extraAttributes.get("serviceType"))) {
                attrs.remove("identityReview");
                attrs.remove("txt");
            }
        }
        // A row built with no live status has not been heard from since this start: its lastSeen is the start
        // time, not a report. update() drops the mark at the first later one.
        if (existing == null) attrs.put(AWAITING_FIRST_REPORT, true);
        if (lifecycleUpdatedAt != null) attrs.put("lifecycleUpdatedAt", lifecycleUpdatedAt.toString());
        else attrs.remove("lifecycleUpdatedAt");
        return new DeviceStatus(
            descriptor.deviceId(), descriptor.type(), descriptor.name(),
            existing == null ? "UNKNOWN" : existing.state(),
            existing == null ? Instant.now() : existing.lastSeen(),
            attrs, descriptor.location(), existing == null ? null : existing.reportFor(descriptor));
    }

    /**
     * After a restart, gives an MQTT device that has not reported yet its last logged report: the readings and
     * the time they arrived. "Not reported" is the awaiting mark, not the state: a broker's retained replay may
     * already have set a state and values without being a report, and those stay, being the broker's latest.
     * ALARM if the row is already in alarm, or the combined values hold a leak, smoke or alarm flag. Publishes
     * nothing. Does nothing once the device has reported, or for Home Assistant rows, which the next poll reads.
     */
    public boolean restoreLastReport(String deviceId, Instant reportedAt, Map<String, Object> reading) {
        synchronized (lockFor(deviceId)) {
            DeviceStatus current = statuses.get(deviceId);
            DeviceDescriptor descriptor = descriptors.get(deviceId);
            if (current == null || descriptor == null || !"mqtt".equals(descriptor.protocolAdapter())
                    || !Boolean.TRUE.equals(current.attributes().get(AWAITING_FIRST_REPORT))) {
                return false;
            }
            Map<String, Object> attrs = new LinkedHashMap<>(reading);
            attrs.values().removeIf(java.util.Objects::isNull);
            attrs.putAll(current.attributes()); // configuration and lifecycle stay authoritative
            attrs.remove(AWAITING_FIRST_REPORT);
            boolean alarm = "ALARM".equals(current.state()) || hasAlarmFlag(attrs);
            String state = alarm ? "ALARM" : "UNKNOWN".equals(current.state()) ? "ONLINE" : current.state();
            statuses.put(deviceId, new DeviceStatus(deviceId, current.type(), current.name(),
                state, reportedAt, attrs, current.location()));
            restoredReports.put(deviceId, new Restored(current.lastSeen(), reportedAt));
            return true;
        }
    }

    /**
     * A write assembled from the row as it stood before its restore, applied afterwards: it still carries the
     * start-time placeholder, so it is not a report and must not bring that time back. With nothing newer than
     * the restore, its values and state are the broker's latest and go on top of the restored ones, and an
     * alarm flag in the result stays an alarm. If a live report has arrived since, that report wins.
     */
    private static DeviceStatus onTopOfRestore(DeviceStatus current, DeviceStatus late, boolean nothingNewer) {
        Map<String, Object> attrs = new LinkedHashMap<>(nothingNewer ? current.attributes() : late.attributes());
        attrs.putAll(nothingNewer ? late.attributes() : current.attributes());
        attrs.remove(AWAITING_FIRST_REPORT);
        String state = current.state();
        if (nothingNewer) {
            if ("ALARM".equals(late.state()) || hasAlarmFlag(attrs)) state = "ALARM";
            else if (!"UNKNOWN".equals(late.state())) state = late.state();
        }
        return new DeviceStatus(late.deviceId(), late.type(), late.name(), state, current.lastSeen(), attrs,
            late.location());
    }

    private static boolean hasAlarmFlag(Map<String, Object> attrs) {
        return java.util.stream.Stream.of("water_leak", "smoke", "alarm")
            .anyMatch(key -> Boolean.TRUE.equals(attrs.get(key)));
    }

    private static void putLifecycleAttributes(Map<String, Object> attrs,
                                               DeviceLifecycleState lifecycle,
                                               boolean enabled) {
        attrs.put("deviceLifecycle", lifecycle.name());
        // Compatibility for older UI clients; deviceLifecycle is authoritative.
        attrs.put("candidate", lifecycle == DeviceLifecycleState.CANDIDATE);
        attrs.put("enabled", enabled);
    }

    public boolean sendCommand(String deviceId, String command, Object payload) {
        DeviceDescriptor desc = descriptors.get(deviceId);
        if (desc == null || !desc.enabled() || !lifecycleState(deviceId).allowsActiveUse()) return false;
        ProtocolAdapter adapter = adapters.get(desc.protocolAdapter());
        if (adapter == null) return false;
        return adapter.sendCommand(desc, command, payload);
    }

    /**
     * Actively poll a device's adapter for its current state, bypassing the
     * passive last-seen cache. Empty means the device didn't answer (or has
     * no descriptor/adapter, or its adapter doesn't support polling — e.g.
     * MQTT devices are push-only and always return empty here).
     */
    public Optional<DeviceStatus> activeFetch(String deviceId) {
        DeviceDescriptor desc = descriptors.get(deviceId);
        if (desc == null || !desc.enabled() || !lifecycleState(deviceId).allowsActiveUse()) {
            return Optional.empty();
        }
        ProtocolAdapter adapter = adapters.get(desc.protocolAdapter());
        if (adapter == null) return Optional.empty();
        return adapter.fetchState(desc);
    }
}
