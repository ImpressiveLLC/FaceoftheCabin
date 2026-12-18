package com.cabin.orchestrator.integrations.homeassistant;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.model.*;
import com.cabin.orchestrator.events.AlertSeverityClassifier;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.presence.PresenceService;
import com.cabin.orchestrator.presence.PresenceSignalRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Turns recognized Home Assistant entities into visible candidates and consumes
 * HA person/device-tracker/occupancy entities as presence signals. Discovery is
 * intentionally non-destructive: candidates cannot receive commands until a
 * user enables them in Device Manager.
 */
@Service
public class HomeAssistantDiscoveryService {
    private static final Logger log = LoggerFactory.getLogger(HomeAssistantDiscoveryService.class);
    // number/select added 2026-08-18: found live that the Liebherr fridge's
    // two setpoint entities (number.*) and its icemaker mode (select.*)
    // were silently skipped by this allowlist every discovery cycle,
    // forever -- no error, no log line, they just never became candidates.
    // 6 of the fridge's 9 real entities were already discoverable
    // (sensor/switch); this closes the remaining gap rather than leaving
    // a third of one real device permanently invisible regardless of what
    // a user does in Device Manager.
    private static final Set<String> DEVICE_DOMAINS = Set.of(
        "binary_sensor", "sensor", "lock", "climate", "switch", "light", "cover", "camera",
        "number", "select");

    // Micrograms per cubic metre as Home Assistant writes it (Greek mu, U+03BC), with the micro sign
    // (U+00B5) and in ASCII. No other unit is accepted and nothing is converted.
    private static final Set<String> PM2_5_UNITS =
        Set.of("\u03bcg/m\u00b3", "\u00b5g/m\u00b3", "ug/m3");

    // SEN66 relative gas indexes (#244 7251776937 item 3), bound by exact "location|entity_id". These
    // entities carry no device_class, and a name is never used to classify one. Renaming one in Home
    // Assistant removes the binding until this list names the new id.
    // The SEN66 PM1.0, PM4.0 and PM10 mass concentrations (W-165, box-3 enrollment), bound by exact
    // "location|entity_id" too. PM1 and PM10 carry a device_class and PM4 carries none, so the class alone
    // cannot classify all three; a unit other than micrograms per cubic metre, or a different class, makes
    // the entity generic again.
    private static final Map<String, PmChannel> PM_CHANNELS = Map.of(
        "cabin|sensor.box_3_sen66_pm1_0", new PmChannel(DeviceType.PM1_SENSOR, "pm1"),
        "cabin|sensor.box_3_sen66_pm4_0", new PmChannel(DeviceType.PM4_SENSOR, ""),
        "cabin|sensor.box_3_sen66_pm10", new PmChannel(DeviceType.PM10_SENSOR, "pm10"));

    private record PmChannel(DeviceType type, String deviceClass) {}

    // W-165b: derived sources that carry the temperature device class but are not an ambient temperature
    // (a dew point is a property of the air, not the air's temperature), by exact "location|entity_id".
    // Discovery never stores such a reading under "temperature", and clears one already stored, so no chart
    // field, freeze-risk workflow trigger or temperature tile can read it as ambient. Live history is not
    // rewritten and an assigned record keeps its type until its owner retypes it. A dew-point field of its
    // own waits for the derived-channel gate (provenance and both-input freshness).
    private static final Set<String> NOT_AMBIENT_TEMPERATURE =
        Set.of("cabin|sensor.box_3_dew_point_derived_sht45");

    private static final Map<String, DeviceType> INDEX_CHANNELS = Map.of(
        "cabin|sensor.box_3_sen66_voc_index", DeviceType.VOC_INDEX_SENSOR,
        "cabin|sensor.box_3_sen66_nox_index", DeviceType.NOX_INDEX_SENSOR);

    // C2 aurora (W-167): the binary entities whose on/off state is exposed as "value", keyed
    // "location|entity_id". Device reads need no sign-in, so this is an explicit list of public
    // provider data. Door, motion and occupancy sensors must never be added by a domain-wide rule.
    private static final Set<String> EXPOSED_BINARY_VALUES =
        Set.of("cabin|binary_sensor.aurora_visibility_visibility_alert");

    // W-235: sensor classes whose names contain "temperature" or "humidity" but measure neither: a difference between
    // two temperatures, and water mass per volume. Exact names only. Their raw value and unit are kept; they are never
    // stored under an ambient key.
    private static final Set<String> NOT_AMBIENT_CLASSES = Set.of("temperature_delta", "absolute_humidity");
    private static final String UNSUPPORTED_CLASS = "unsupported_class";

    private final HomeAssistantAdapter adapter;
    private final DeviceRegistry registry;
    private final PresenceSignalRegistry presenceSignals;
    private final PresenceService presenceService;
    private final EventPublisher eventPublisher;

    // deviceId -> the raw, as-discovered attrs (+ normalized state) from the
    // PREVIOUS poll cycle -- deliberately NOT compared against
    // DeviceRegistry.get()'s own return value. DeviceRegistry.withOntologyMetadata()
    // layers freshly-recomputed capabilities/category onto every .get() call,
    // and this class's own `merged` (built from that decorated view) then
    // gets written straight back via registry.update() -- comparing against
    // that decorated/round-tripped shape produced a false "changed" on the
    // very first poll of every entity (found writing this class's own test).
    // Tracking a private, undecorated snapshot sidesteps DeviceRegistry's
    // internal bookkeeping entirely.
    private final Map<String, Map<String, Object>> lastPolledAttrs = new ConcurrentHashMap<>();
    private final Map<String, String> lastPolledState = new ConcurrentHashMap<>();
    // W-162: why a source is currently refused publication, so each reason is logged once.
    private final Map<String, String> refusedSources = new ConcurrentHashMap<>();
    // W-162: the assignment generation each baseline belongs to.
    private final Map<String, Long> baselineGenerations = new ConcurrentHashMap<>();

    // Catalog S3b rule shadow (observation only). Optional so existing constructors and tests need no catalog.
    private com.cabin.orchestrator.ontology.DeviceCatalogService catalogService;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setCatalogService(com.cabin.orchestrator.ontology.DeviceCatalogService catalogService) {
        this.catalogService = catalogService;
    }

    public HomeAssistantDiscoveryService(HomeAssistantAdapter adapter, DeviceRegistry registry,
            PresenceSignalRegistry presenceSignals, PresenceService presenceService, EventPublisher eventPublisher) {
        this.adapter = adapter;
        this.registry = registry;
        this.presenceSignals = presenceSignals;
        this.presenceService = presenceService;
        this.eventPublisher = eventPublisher;
    }

    @Scheduled(fixedDelayString = "${cabin.homeassistant.discovery-interval-ms:60000}")
    public void discover() {
        discoverLocation("cabin");
        discoverLocation("home");
        presenceService.recomputeFromSignals();
    }

    void discoverLocation(String location) {
        // One bulk lookup per cycle, not one per entity -- see
        // HomeAssistantAdapter.deviceIdsByEntity's own javadoc for what
        // this is and why it fails safe to an empty map (blank token,
        // unreachable HA, template error). Composite grouping is then
        // just "these entities share the same haDeviceId attribute" --
        // no device_id resolved for an entity (helpers/templates
        // genuinely have none, or the lookup failed entirely) simply
        // means it stays ungrouped, exactly like every entity did before
        // this existed. Real device/UI grouping into a single expandable
        // card lives client-side (Device Manager) -- this only supplies
        // the raw fact.
        Map<String, String> deviceIds = adapter.deviceIdsByEntity(location);
        Map<String, String> zigbeeLocations = nativeZigbeeLocationsBySlug();
        Map<String, List<String>> nativeIdsBySlug = nativeZigbeeIdsBySlug(location);
        Map<String, String> zigbeeAddresses = adapter.zigbeeAddressesByEntity(location);
        Map<String, String> nativeIdsByAddress = nativeZigbeeIdsByAddress(location);
        for (HomeAssistantAdapter.DiscoveredEntity entity : adapter.discover(location)) {
            String domain = domain(entity.entityId());
            if (isPresence(entity, domain)) {
                presenceSignals.recordSnapshot(location, entity.entityId(), isPresent(entity.state()));
            }
            if (!DEVICE_DOMAINS.contains(domain)) continue;
            if (belongsToZigbeeDeviceAtAnotherLocation(entity.entityId(), location, zigbeeLocations)) continue;

            String generatedId = "ha-" + location + "-" + entity.entityId().replace('.', '-').replace('_', '-');
            String id = registry.descriptorByConnection("ha_rest", entity.entityId(), location)
                .map(DeviceDescriptor::deviceId).orElse(generatedId);
            DeviceType inferred = inferType(domain, entity.attributes());
            if (catalogService != null) {
                // S3b: the catalog's rules on the identical input; only a hash of the read fields is kept.
                Map<String, Object> read = new java.util.LinkedHashMap<>();
                read.put("domain", domain);
                for (String key : List.of("device_class", "unit_of_measurement", "friendly_name")) {
                    if (entity.attributes() != null && entity.attributes().containsKey(key)) read.put(key, entity.attributes().get(key));
                }
                catalogService.observe(id, com.cabin.orchestrator.ontology.CatalogRuleEvaluator.SiteInput
                    .homeAssistant(domain, entity.attributes()), inferred, read);
            }
            // An explicit channel binding wins over the rules; the comparison above stays rules against rules.
            DeviceType type = boundType(location, entity, inferred);
            Set<DeviceCapability> capabilities = inferCapabilities(domain, type);
            String name = String.valueOf(entity.attributes().getOrDefault("friendly_name", entity.entityId()));
            boolean notAmbient = NOT_AMBIENT_TEMPERATURE.contains(location + "|" + entity.entityId());
            DeviceDescriptor descriptor = new DeviceDescriptor(id, name, type, capabilities,
                "ha_rest", entity.entityId(), false, location);
            Map<String, Object> attrs = new LinkedHashMap<>(entity.attributes());
            attrs.put("entityId", entity.entityId());
            attrs.put("discoveredFrom", "Home Assistant");
            // Found 2026-09-14, live: an HA-discovered entity's attrs never
            // carried "description" (or "vendor"/"model" -- HA's own
            // per-entity state attributes don't expose device-registry
            // manufacturer/model at all, unlike Zigbee2MqttAdapter's own
            // Z2M-sourced attrs) -- cabin-discovery's DeviceDiscoveryController
            // looks for exactly those three keys, so every HA-discovered
            // candidate silently got "nothing to search for" regardless of
            // ANTHROPIC_API_KEY/web_lookup being configured. Same fix shape
            // as e052c4a's netscan/mDNS description fix: friendly_name +
            // device_class is what's actually known here, so it's what
            // gets searched -- not always a real product name (an
            // HA-invented label like "motion_entry Occupancy" won't find
            // anything), but honest about what discovery actually knows,
            // and a real product-ish friendly_name (Kidde/Liebherr's own
            // integration-provided names) now gets a genuine chance at a
            // real result instead of never trying at all.
            String deviceClass = String.valueOf(entity.attributes().getOrDefault("device_class", "")).trim();
            attrs.put("description", deviceClass.isEmpty() ? name : name + " (" + deviceClass + ")");
            // 2026-08-25: a sensor-domain entity's real reading IS HA's own
            // state field (e.g. "72.5" for a temperature sensor, "415" for
            // a CO2 sensor) -- HA's own convention, not a nested attribute
            // the way Zigbee's temperature/humidity/etc. are. Confirmed
            // live this was never captured anywhere: Kidde's indoor-
            // temperature/co2-level/humidity/etc. entities only ever
            // published metadata (device_class, unit_of_measurement,
            // friendly_name), never the actual number. mapHaState() below
            // stays a categorical device-HEALTH classifier (ONLINE/
            // UNKNOWN/ALARM) for DeviceStatus.state -- a different concern
            // from the reading itself, untouched here.
            if ("sensor".equals(domain)) {
                attrs.put("value", entity.state());
                // See semanticFieldFor()'s own doc: makes this reading
                // chartable/trigger-able exactly like a native Zigbee
                // device's payload, with no downstream special-casing.
                // Silently skipped (not stored as a string/NaN) when the
                // state genuinely isn't numeric yet -- e.g. HA reports
                // "unavailable" during a brief cloud-poll gap -- so a
                // stray non-numeric value never lands in a numeric column.
                String semanticField = semanticFieldFor(type);
                if (notAmbient && "temperature".equals(semanticField)) semanticField = null;
                if (type == DeviceType.PM2_5_SENSOR || type == DeviceType.PM1_SENSOR
                        || type == DeviceType.PM4_SENSOR || type == DeviceType.PM10_SENSOR) {
                    Double concentration = concentrationOrNull(entity.state());
                    if (concentration != null) attrs.put(semanticField, concentration);
                } else if (type == DeviceType.VOC_INDEX_SENSOR || type == DeviceType.NOX_INDEX_SENSOR) {
                    Double index = indexOrNull(entity.state());
                    if (index != null) attrs.put(semanticField, index);
                } else if (semanticField != null) {
                    try {
                        double reading = Double.parseDouble(entity.state());
                        // "temperature" is the one semantic field this app's
                        // existing convention (native Zigbee2MQTT payloads,
                        // always Celsius) assumes a fixed unit for -- HA
                        // itself has no such guarantee: this cabin's HA
                        // instance reports temperature sensors in the
                        // instance's configured unit system, confirmed
                        // live as °F for Kidde/this Zigbee-via-HA duplicate
                        // path. Storing an already-Fahrenheit reading
                        // unconverted under "temperature" made the
                        // frontend's Celsius->display-unit conversion
                        // apply a SECOND time (65.12°F rendered as
                        // 149.2°F) -- found live, from real device tiles,
                        // immediately after this normalization shipped.
                        if ("temperature".equals(semanticField)
                                && isFahrenheit(attrs.get("unit_of_measurement"))) {
                            reading = (reading - 32) * 5 / 9;
                        }
                        attrs.put(semanticField, reading);
                    } catch (NumberFormatException ignored) {
                        // not a number right now -- next poll cycle retries
                    }
                }
            }
            // 2026-10-02 (W-27): a switch's on/off is HA's state field, which
            // mapHaState() collapses to ONLINE for device health -- so the
            // dashboard had no way to show or toggle it. Stored as "state":
            // "ON"/"OFF", the same key and casing Zigbee2MQTT plugs already
            // publish (and WorkflowRuleService's command confirmation reads).
            // Anything else (unavailable/unknown) is left out, not guessed.
            if ("switch".equals(domain)) {
                String s = String.valueOf(entity.state()).toLowerCase();
                if (s.equals("on") || s.equals("off")) attrs.put("state", s.toUpperCase());
            }
            String haDeviceId = deviceIds.get(entity.entityId());
            if (haDeviceId != null && !haDeviceId.isBlank()) {
                attrs.put("haDeviceId", haDeviceId);
            }
            if (attrs.containsKey("battery_level") && !attrs.containsKey("battery")) {
                attrs.put("battery", attrs.get("battery_level"));
            }
            ElectricalMeasurement.normalize(entity.entityId(), entity.state(), attrs);
            if (notAmbient) attrs.remove("temperature");
            boolean unsupported = isNotAmbientClass(domain, entity.attributes());
            // A poll with no class, or a null one (an unavailable entity), says nothing new, so an earlier block holds.
            boolean classAbsent = entity.attributes().get("device_class") == null
                || String.valueOf(entity.attributes().get("device_class")).isBlank();
            DeviceStatus before = registry.get(id);
            boolean blocked = unsupported || classAbsent && before != null
                && UNSUPPORTED_CLASS.equals(before.attributes().get("measurementStatus"));
            // Removed from this poll's attributes too: they are what gets published.
            if (blocked) {
                attrs.remove("temperature");
                attrs.remove("humidity");
            }
            if (unsupported) {
                // Declares no quantity, so a record still typed as a temperature sensor offers no temperature trigger.
                attrs.put("sourceReportedFields", List.of());
                attrs.put("measurementStatus", UNSUPPORTED_CLASS);
            }
            // Keep the original HA attribute map for publishIfChanged. Evidence lives only on status.
            Map<String, Object> registryAttrs = new LinkedHashMap<>(attrs);
            HomeAssistantAdapter.removeReportAliases(registryAttrs);
            registry.registerCandidate(descriptor, registryAttrs);
            DeviceStatus current = registry.get(id);
            if (current == null) continue; // device was removed concurrently
            DeviceDescriptor registered = registry.descriptor(id).orElse(descriptor);
            Map<String, Object> merged = new LinkedHashMap<>(current.attributes());
            HomeAssistantAdapter.removeReportAliases(merged);
            merged.putAll(registryAttrs);
            ElectricalMeasurement.normalize(entity.entityId(), entity.state(), merged);
            // An unavailable reading or a changed unit or class must not leave the last value shown.
            for (String field : List.of("pm2_5", "pm1", "pm4", "pm10", "voc_index", "nox_index")) {
                if (!attrs.containsKey(field)) merged.remove(field);
            }
            if (notAmbient) merged.remove("temperature");
            if (blocked) {
                merged.remove("temperature");
                merged.remove("humidity");
            } else if (UNSUPPORTED_CLASS.equals(merged.get("measurementStatus"))) {
                // Another class is reported again: withdraw the empty declaration.
                merged.remove("measurementStatus");
                merged.remove("sourceReportedFields");
            }
            // Written to the registry only, not to `attrs`: no event payload or workflow input changes.
            exposeBinaryValue(location, entity, merged);
            boolean safetyAlarm = Set.of(DeviceType.SMOKE_ALARM, DeviceType.CO_ALARM,
                DeviceType.WATER_LEAK_SENSOR).contains(registered.type()) && isPresent(entity.state());
            String newState = safetyAlarm ? "ALARM" : adapter.normalizedState(entity.state());
            registry.update(new DeviceStatus(id, registered.type(), registered.name(),
                newState, Instant.now(), merged, registered.location(),
                Objects.equals(location, registered.location()) ? entity.haEntityReport() : null));
            // W-88: the Zigbee device is the parent, its Home Assistant entities are its services.
            // The hardware address is exact and survives a rename in Home Assistant; the name prefix is the
            // fallback when HA's device identifiers are unavailable.
            String nativeId = nativeIdsByAddress.get(zigbeeAddresses.get(entity.entityId()));
            if (nativeId == null) nativeId = nativeParentFor(entity.entityId(), nativeIdsBySlug);
            if (nativeId != null) linkUnderNative(id, nativeId);
            // W-162 (D29 N2): only a source with an explicit ASSIGNED record publishes. Decided here, from the
            // registry as it is now, and before duplicate suppression, so no exception below can admit one.
            if (!admittedToTelemetry(id)) continue;
            // A sensor entity of a Zigbee device repeats readings the native device already logs
            // (found 2026-10-21: the attic sensor charted twice, once per device id). The entity
            // keeps its live state above; only the duplicate TELEMETRY row is skipped, and only when
            // the native device reports that same measurement_type (D13 A1, condition C-A1-1): a
            // derived, template or statistics sensor under the same device keeps logging under its own
            // id. Switches and binary sensors still publish so workflows watching them keep firing.
            if (nativeId != null && "sensor".equals(domain) && nativeReportsSameMeasurement(nativeId, entity)) continue;
            publishIfChanged(id, attrs, newState);
        }
    }

    /**
     * W-88: ids of the native Zigbee devices at this location, by friendly-name slug. More than
     * one id under a slug means the name is ambiguous, so nothing is linked to it.
     */
    private Map<String, List<String>> nativeZigbeeIdsBySlug(String location) {
        Map<String, List<String>> bySlug = new HashMap<>();
        for (DeviceStatus status : registry.all()) {
            if (!status.deviceId().startsWith("z2m-")) continue;
            Optional<DeviceDescriptor> descriptor = registry.descriptor(status.deviceId());
            if (descriptor.isEmpty() || !location.equals(descriptor.get().location())) continue;
            String slug = nativeSlug(descriptor.get());
            if (!slug.isEmpty()) bySlug.computeIfAbsent(slug, k -> new ArrayList<>()).add(status.deviceId());
        }
        return bySlug;
    }

    /** Native Zigbee device ids by hardware address; an address two devices claim is ambiguous and left out. */
    private Map<String, String> nativeZigbeeIdsByAddress(String location) {
        Map<String, String> byAddress = new HashMap<>();
        Set<String> ambiguous = new HashSet<>();
        for (DeviceStatus status : registry.all()) {
            if (!status.deviceId().startsWith("z2m-")) continue;
            Optional<DeviceDescriptor> descriptor = registry.descriptor(status.deviceId());
            if (descriptor.isEmpty() || !location.equals(descriptor.get().location())) continue;
            Object address = status.attributes().get("ieeeAddress");
            if (!(address instanceof String text) || text.isBlank()) continue;
            String key = text.trim().toLowerCase(Locale.ROOT);
            if (byAddress.putIfAbsent(key, status.deviceId()) != null) ambiguous.add(key);
        }
        ambiguous.forEach(byAddress::remove);
        return byAddress;
    }

    private static String nativeSlug(DeviceDescriptor descriptor) {
        String connection = descriptor.connectionString();
        if (connection == null || connection.indexOf('/') < 0) return "";
        return slug(connection.substring(connection.indexOf('/') + 1));
    }

    /** The one native Zigbee device whose longest name slug starts this entity's object id, or null. */
    private static String nativeParentFor(String entityId, Map<String, List<String>> bySlug) {
        String objectId = entityId.substring(entityId.indexOf('.') + 1);
        String bestSlug = null;
        for (String slug : bySlug.keySet()) {
            boolean matches = objectId.equals(slug) || objectId.startsWith(slug + "_");
            if (matches && (bestSlug == null || slug.length() > bestSlug.length())) bestSlug = slug;
        }
        if (bestSlug == null) return null;
        List<String> ids = bySlug.get(bestSlug);
        return ids.size() == 1 ? ids.get(0) : null;
    }

    /**
     * Make the native Zigbee device the parent of one of its Home Assistant entities. It only
     * ever replaces a link that discovery itself would have drawn the other way round (no parent,
     * or a sibling entity of the same Zigbee device, which is how the attic sensor ended up as
     * its own entity's child); a parent a person chose elsewhere is left alone.
     */
    private void linkUnderNative(String entityDeviceId, String nativeId) {
        try {
            DeviceStatus nativeStatus = registry.get(nativeId);
            Optional<DeviceDescriptor> nativeDescriptor = registry.descriptor(nativeId);
            if (nativeStatus == null || nativeDescriptor.isEmpty()) return;
            String slug = nativeSlug(nativeDescriptor.get());
            String nativeParent = parentOf(nativeStatus);
            if (!nativeParent.isEmpty() && (isEntityOfNative(nativeParent, slug) || sharesHaDevice(nativeParent, entityDeviceId))) {
                registry.setDiscoveredParent(nativeId, "");
            }
            String current = parentOf(registry.get(entityDeviceId));
            if (current.isEmpty() || (!current.equals(nativeId)
                    && (isEntityOfNative(current, slug) || sharesHaDevice(current, entityDeviceId)))) {
                registry.setDiscoveredParent(entityDeviceId, nativeId);
            }
        } catch (RuntimeException e) {
            // A parent link is a convenience; never let one bad record stop the discovery cycle.
            log.debug("Could not link {} under {}: {}", entityDeviceId, nativeId, e.getMessage());
        }
    }

    /**
     * D13 A1 / C-A1-1: does the native Zigbee device itself report the measurement this HA sensor
     * carries? The sensor's measurement_type comes from its HA device_class through the closed D7
     * vocabulary; the native device reports it when its vendor-reported fields name it or its own
     * state already carries a reading under that key. A sensor with no recognised device_class
     * (dew point, a template or statistics sensor) is never treated as a duplicate.
     */
    private boolean nativeReportsSameMeasurement(String nativeId, HomeAssistantAdapter.DiscoveredEntity entity) {
        Object deviceClass = entity.attributes().get("device_class");
        if (!(deviceClass instanceof String cls) || cls.isBlank()) return false;
        Optional<String> measurement = D7MeasurementTypes.toMeasurementType(cls.trim().toLowerCase(Locale.ROOT));
        if (measurement.isEmpty()) return false;
        DeviceStatus nativeStatus = registry.get(nativeId);
        if (nativeStatus == null) return false;
        Object reported = nativeStatus.attributes().get("vendorReportedFields");
        if (reported instanceof Collection<?> fields && fields.contains(measurement.get())) return true;
        return nativeStatus.attributes().get(measurement.get()) instanceof Number;
    }

    /** Two registry entries are entities of the same Home Assistant device (a sibling is not a parent). */
    private boolean sharesHaDevice(String deviceId, String otherDeviceId) {
        DeviceStatus a = registry.get(deviceId);
        DeviceStatus b = registry.get(otherDeviceId);
        Object haA = a == null ? null : a.attributes().get("haDeviceId");
        Object haB = b == null ? null : b.attributes().get("haDeviceId");
        return haA != null && !String.valueOf(haA).isBlank() && String.valueOf(haA).equals(String.valueOf(haB));
    }

    private static String parentOf(DeviceStatus status) {
        Object parent = status == null ? null : status.attributes().get("parentDeviceId");
        return parent == null ? "" : String.valueOf(parent).trim();
    }

    private boolean isEntityOfNative(String deviceId, String nativeSlug) {
        DeviceStatus status = registry.get(deviceId);
        Object entityId = status == null ? null : status.attributes().get("entityId");
        if (!(entityId instanceof String id) || id.indexOf('.') < 0) return false;
        String objectId = id.substring(id.indexOf('.') + 1);
        return objectId.equals(nativeSlug) || objectId.startsWith(nativeSlug + "_");
    }

    /**
     * Home's Zigbee2MQTT (a phone collector) publishes Home Assistant discovery
     * to the shared broker, so the single HA instance on the M920q also sees
     * Home's devices and every discovery pass here would import them as
     * candidates labeled with that HA instance's location (cabin). The native
     * z2m device already carries all of its readings at its true location, so
     * the HA copies are skipped rather than mislabeled. Maps each native
     * Zigbee device's friendly-name slug to its location ("" when two
     * locations share a slug: ambiguous, never skipped).
     */
    private Map<String, String> nativeZigbeeLocationsBySlug() {
        Map<String, String> bySlug = new HashMap<>();
        for (DeviceStatus status : registry.all()) {
            if (!status.deviceId().startsWith("z2m-")) continue;
            Optional<DeviceDescriptor> descriptor = registry.descriptor(status.deviceId());
            if (descriptor.isEmpty() || descriptor.get().location() == null) continue;
            String connection = descriptor.get().connectionString();
            if (connection == null || connection.indexOf('/') < 0) continue;
            String slug = slug(connection.substring(connection.indexOf('/') + 1));
            if (slug.isEmpty()) continue;
            bySlug.merge(slug, descriptor.get().location(), (a, b) -> a.equals(b) ? a : "");
        }
        return bySlug;
    }

    private static boolean belongsToZigbeeDeviceAtAnotherLocation(
            String entityId, String location, Map<String, String> bySlug) {
        String objectId = entityId.substring(entityId.indexOf('.') + 1);
        String bestSlug = null;
        for (String slug : bySlug.keySet()) {
            boolean matches = objectId.equals(slug) || objectId.startsWith(slug + "_");
            if (matches && (bestSlug == null || slug.length() > bestSlug.length())) bestSlug = slug;
        }
        if (bestSlug == null) return false;
        String owner = bySlug.get(bestSlug);
        return !owner.isEmpty() && !owner.equals(location);
    }

    private static String slug(String friendlyName) {
        return friendlyName.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "_").replaceAll("^_+|_+$", "");
    }

    /**
     * E5, 2026-08-21 -- the poll-to-event bridge. Before this, every HA
     * entity's live DeviceRegistry state refreshed every cycle
     * unconditionally, but nothing downstream (WorkflowRuleService
     * included) ever saw a *change* -- HomeAssistantAdapter has no
     * CabinEvent/eventPublisher reference anywhere. Diffs the raw,
     * as-discovered `attrs` against lastPolledAttrs (see that field's own
     * comment for why NOT DeviceRegistry.get()'s decorated view) and
     * publishes exactly one TELEMETRY event when the normalized state or
     * any attribute actually changed since the previous cycle. `haState`
     * is added to the payload alongside the raw attrs specifically because
     * an HA binary_sensor's meaningful value often *is* DeviceStatus.state
     * itself (on/off), not a nested attribute the way Zigbee's
     * water_leak/contact/etc. are -- trigger_ha_entity_state_changed
     * (docs/ontology.yaml) matches on it.
     *
     * delivery_mode: pull -- see that trigger's own ontology entry for the
     * full honesty note: this can only ever see what HA itself already
     * polls, on this method's own ~60s cycle, and is not a true push
     * channel. Also not verified against live Kidde/Liebherr attribute
     * payloads in this session -- if a given integration's `attributes`
     * happens to include something that legitimately changes every poll
     * (a raw timestamp, for instance), this would fire more often than a
     * real "something changed" signal should; a real running instance
     * should confirm this isn't spammy for a specific entity before
     * building anything rate-sensitive against it.
     */
    private void publishIfChanged(String deviceId, Map<String, Object> attrs, String newState) {
        Map<String, Object> previousAttrs = lastPolledAttrs.put(deviceId, attrs);
        String previousState = lastPolledState.put(deviceId, newState);
        if (previousAttrs == null) return; // first sight -- nothing to diff against yet
        if (Objects.equals(previousAttrs, attrs) && Objects.equals(previousState, newState)) return;
        Map<String, Object> payload = new LinkedHashMap<>(attrs);
        payload.put("haState", newState);
        eventPublisher.publish(new CabinEvent(
            UUID.randomUUID().toString(), deviceId, "TELEMETRY",
            AlertSeverityClassifier.classify(payload), Instant.now(), payload));
    }

    /**
     * W-162: may this source publish TELEMETRY? Enabled is not part of the answer. A source that is refused, or
     * that lost and regained assignment between polls, loses its diff baseline, so it starts fresh and replays
     * nothing.
     */
    private boolean admittedToTelemetry(String deviceId) {
        DeviceRegistry.TelemetryAdmission admission = registry.telemetryAdmission(deviceId);
        if (admission.recorded().filter(DeviceLifecycleState::allowsActiveUse).isPresent()) {
            refusedSources.remove(deviceId);
            Long previous = baselineGenerations.put(deviceId, admission.generation());
            if (previous != null && previous != admission.generation()) forgetBaseline(deviceId);
            return true;
        }
        forgetBaseline(deviceId);
        String reason = admission.recorded().map(Enum::name).orElse("NO_RECORD");
        if (!reason.equals(refusedSources.put(deviceId, reason))) {
            log.info("No telemetry for {}: lifecycle {}", deviceId, reason);
        }
        return false;
    }

    private void forgetBaseline(String deviceId) {
        lastPolledAttrs.remove(deviceId);
        lastPolledState.remove(deviceId);
    }

    /**
     * "on" or "off" for a listed binary entity. Any other reported state (unknown, empty) is stored
     * as "unavailable", so a missing value is never "off" and an old value is never kept.
     */
    private static void exposeBinaryValue(String location, HomeAssistantAdapter.DiscoveredEntity entity,
            Map<String, Object> merged) {
        if (!EXPOSED_BINARY_VALUES.contains(location + "|" + entity.entityId())) return;
        String state = String.valueOf(entity.state()).toLowerCase(Locale.ROOT);
        merged.put("value", state.equals("on") || state.equals("off") ? state : "unavailable");
    }

    private String domain(String entityId) {
        int dot = entityId.indexOf('.');
        return dot > 0 ? entityId.substring(0, dot) : "";
    }

    private boolean isPresence(HomeAssistantAdapter.DiscoveredEntity entity, String domain) {
        String deviceClass = String.valueOf(entity.attributes().getOrDefault("device_class", ""));
        return "person".equals(domain) || "device_tracker".equals(domain)
            || "presence".equals(deviceClass) || "occupancy".equals(deviceClass);
    }

    private boolean isPresent(String state) {
        return Set.of("home", "on", "present", "occupied").contains(state.toLowerCase(Locale.ROOT));
    }

    private static boolean isNotAmbientClass(String domain, Map<String, Object> attributes) {
        return "sensor".equals(domain) && NOT_AMBIENT_CLASSES.contains(
            String.valueOf(attributes.getOrDefault("device_class", "")).toLowerCase(Locale.ROOT));
    }

    private DeviceType inferType(String domain, Map<String, Object> attrs) {
        String deviceClass = String.valueOf(attrs.getOrDefault("device_class", "")).toLowerCase(Locale.ROOT);
        if ("lock".equals(domain)) return DeviceType.LOCK;
        if ("climate".equals(domain)) return DeviceType.THERMOSTAT;
        if ("camera".equals(domain)) return DeviceType.CAMERA;
        if (deviceClass.contains("smoke")) return DeviceType.SMOKE_ALARM;
        // "carbon_monoxide"/"co" here is the BINARY alarm device_class (HA's
        // own convention for a binary_sensor's true/false trip state) -- the
        // numeric CO ppm *level* is a separate sensor entity, handled by the
        // unit_of_measurement fallback below since (found live, 2026-08-21,
        // see docs/MAINTENANCE.md) Kidde's own integration doesn't set any
        // device_class at all on that specific entity -- a vendor gap, not
        // something to assume is universal, but common enough with
        // HACS-distributed integrations to guard for generically.
        if (deviceClass.contains("carbon_monoxide") || deviceClass.equals("co")) return DeviceType.CO_ALARM;
        if (deviceClass.contains("moisture")) return DeviceType.WATER_LEAK_SENSOR;
        if (deviceClass.contains("motion") || deviceClass.contains("occupancy")) return DeviceType.MOTION_SENSOR;
        if (deviceClass.contains("door") || deviceClass.contains("opening")) return DeviceType.CONTACT_SENSOR;
        // Exact names before the substring rules below, which would otherwise take them.
        if ("sensor".equals(domain) && deviceClass.equals("temperature_delta")) return DeviceType.HOME_ASSISTANT_ENTITY;
        if ("sensor".equals(domain) && deviceClass.equals("absolute_humidity")) return DeviceType.HOME_ASSISTANT_ENTITY;
        if (deviceClass.contains("temperature")) return DeviceType.TEMPERATURE_SENSOR;
        if (deviceClass.contains("humidity")) return DeviceType.HUMIDITY_SENSOR;
        if ("sensor".equals(domain) && Set.of("power", "energy", "voltage", "current").contains(deviceClass)) return DeviceType.POWER_METER;
        // Added 2026-08-27 for Kidde's HA-discovered air-quality entities
        // (indoor CO2/TVOC/air-quality-index) -- see
        // docs/ontology.yaml's smart_appliance_co_air_quality_kidde.
        if (deviceClass.contains("carbon_dioxide")) return DeviceType.CO2_SENSOR;
        if (deviceClass.contains("volatile_organic_compounds") || deviceClass.equals("aqi")) {
            return DeviceType.AIR_QUALITY_SENSOR;
        }
        // Fallback for a `sensor`-domain entity with NO device_class at all
        // -- unit_of_measurement is the next signal HA's own convention
        // guarantees. Deliberately generic (unit-based, not "if entity_id
        // contains kidde") so it also covers a future non-native integration
        // with the same vendor-side gap, not just this one device.
        if ("sensor".equals(domain)) {
            String unit = String.valueOf(attrs.getOrDefault("unit_of_measurement", "")).toLowerCase(Locale.ROOT);
            if ("ppm".equals(unit)) return DeviceType.CO_SENSOR;
            // Bug #3 (2026-09-03): confirmed live against the real M920q
            // Postgres (cabin_event payloads) that Kidde's actual CO-level
            // entity has BOTH device_class AND unit_of_measurement empty --
            // an even deeper vendor gap than the ppm-unit case above, so
            // neither prior fallback ever matched it, and this entity has
            // been silently falling through to generic HOME_ASSISTANT_ENTITY
            // this whole time: no Monitoring tile, no "co" semantic field
            // captured for Sensor History, despite reporting a real,
            // safety-relevant CO ppm value every ~11 minutes (visible only
            // via Grafana's own raw-payload SQL, which doesn't go through
            // this classification at all). Matches by name -- the same
            // device_id-substring fallback cabin-telemetry.json's Grafana
            // panel already uses for this identical entity, since a name
            // match is the only signal left once both HA-standard fields
            // are absent.
            String friendlyName = String.valueOf(attrs.getOrDefault("friendly_name", "")).toLowerCase(Locale.ROOT);
            if (friendlyName.contains("co level") || friendlyName.contains("co-level")) return DeviceType.CO_SENSOR;
        }
        // Exact domain, class and unit: another PM size, a mass-concentration unit this list does not
        // name, or a non-sensor entity stays a generic entity.
        if ("sensor".equals(domain) && deviceClass.equals("pm25")
                && PM2_5_UNITS.contains(String.valueOf(attrs.getOrDefault("unit_of_measurement", "")))) {
            return DeviceType.PM2_5_SENSOR;
        }
        return DeviceType.HOME_ASSISTANT_ENTITY;
    }

    /**
     * Reusable "3rd-party/non-native sensor onboarding" pattern (see
     * docs/ontology.yaml's smart_appliance_co_air_quality_kidde and the
     * cabin-3rd-party-device-onboarding skill): a native Zigbee2MQTT
     * device's payload already carries semantically-named fields
     * ("temperature", "humidity", ...) that WorkflowRuleService,
     * CabinEventService.dailyAggregates(), and the frontend's
     * SensorHistoryPanel all key off of directly. An HA-discovered entity's
     * only guaranteed reading is its raw `state` string (captured as
     * `value` in discoverLocation()) -- normalizing it into the SAME
     * semantic key here, keyed off the already-inferred DeviceType, means
     * every one of those downstream consumers treats a Kidde/Liebherr/etc.
     * reading exactly like a native one, with zero special-casing per
     * integration. Returns null for a type with no chartable numeric
     * reading (locks, cameras, ...), which callers must handle by skipping
     * the normalization rather than writing a null-valued field.
     */
    private boolean isFahrenheit(Object unitOfMeasurement) {
        String unit = String.valueOf(unitOfMeasurement).trim();
        return "°F".equals(unit) || "F".equalsIgnoreCase(unit);
    }

    private String semanticFieldFor(DeviceType type) {
        return switch (type) {
            case TEMPERATURE_SENSOR -> "temperature";
            case HUMIDITY_SENSOR -> "humidity";
            case CO2_SENSOR -> "co2";
            case AIR_QUALITY_SENSOR -> "airQualityIndex";
            case CO_SENSOR -> "co";
            case PM2_5_SENSOR -> "pm2_5";
            case PM1_SENSOR -> "pm1";
            case PM4_SENSOR -> "pm4";
            case PM10_SENSOR -> "pm10";
            case VOC_INDEX_SENSOR -> "voc_index";
            case NOX_INDEX_SENSOR -> "nox_index";
            default -> null;
        };
    }

    /**
     * A bound index channel is its index type only while it reports no unit and no device_class. Otherwise
     * it is a generic entity, so a changed channel is never read as a concentration or an air quality index.
     */
    private static DeviceType boundType(String location, HomeAssistantAdapter.DiscoveredEntity entity,
            DeviceType inferred) {
        PmChannel pm = PM_CHANNELS.get(location + "|" + entity.entityId());
        if (pm != null) {
            String unit = String.valueOf(entity.attributes().getOrDefault("unit_of_measurement", ""));
            String deviceClass = String.valueOf(entity.attributes().getOrDefault("device_class", "")).trim();
            return PM2_5_UNITS.contains(unit) && deviceClass.equals(pm.deviceClass())
                ? pm.type() : DeviceType.HOME_ASSISTANT_ENTITY;
        }
        DeviceType bound = INDEX_CHANNELS.get(location + "|" + entity.entityId());
        if (bound == null) return inferred;
        for (String key : List.of("unit_of_measurement", "device_class")) {
            if (!String.valueOf(entity.attributes().getOrDefault(key, "")).isBlank()) {
                return DeviceType.HOME_ASSISTANT_ENTITY;
            }
        }
        return bound;
    }

    /** A Sensirion gas index from 1 to 500, or null: 0 is the sensor's "not ready", not a reading. */
    private static Double indexOrNull(String state) {
        Double value = concentrationOrNull(state);
        return value != null && value >= 1 && value <= 500 ? value : null;
    }

    /** A finite concentration of zero or more, or null: "unavailable", "NaN" and negatives are not readings. */
    private static Double concentrationOrNull(String state) {
        try {
            double value = Double.parseDouble(state);
            return Double.isFinite(value) && value >= 0 ? value : null;
        } catch (NumberFormatException | NullPointerException notANumber) {
            return null;
        }
    }

    private Set<DeviceCapability> inferCapabilities(String domain, DeviceType type) {
        Set<DeviceCapability> caps = new HashSet<>();
        caps.add(DeviceCapability.TELEMETRY);
        if (Set.of("lock", "climate", "switch", "light", "cover").contains(domain)) caps.add(DeviceCapability.COMMAND);
        if (type == DeviceType.LOCK) caps.add(DeviceCapability.ACCESS_CONTROL);
        if (type == DeviceType.THERMOSTAT) caps.add(DeviceCapability.CLIMATE);
        if (type == DeviceType.CAMERA) caps.add(DeviceCapability.STREAM);
        if (Set.of(DeviceType.SMOKE_ALARM, DeviceType.CO_ALARM, DeviceType.WATER_LEAK_SENSOR).contains(type)) caps.add(DeviceCapability.ALARM);
        if (type == DeviceType.MOTION_SENSOR) caps.add(DeviceCapability.PRESENCE);
        return caps;
    }
}
