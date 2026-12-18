package com.cabin.orchestrator.api;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.JdbcDeviceDiscoveryStore;
import com.cabin.orchestrator.devices.model.*;
import com.cabin.orchestrator.integrations.discovery.DiscoveryServiceClient;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter;
import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.web.bind.annotation.*;

import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.function.Function;

/**
 * Self-discovery / assisted-onboarding endpoints. A discovery run never
 * touches the live device registry by itself -- it only produces a
 * proposal (JdbcDeviceDiscoveryStore), persisted separately from the
 * `device` table. Nothing here changes a real device until an explicit
 * .../discovery/apply call, driven by a person selecting fields in the
 * review overlay. See docs/ontology.yaml's device_discovery_result entity.
 */
@RestController
@RequestMapping("/api/devices")
@CrossOrigin
public class DeviceDiscoveryController {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(DeviceDiscoveryController.class);
    static final String UNKNOWN_RUN = "runId does not identify a completed discovery run for this device";
    static final String ALREADY_APPLIED =
        "This lookup was already applied. Check the device settings or look up again.";

    private final DeviceRegistry registry;
    private final JdbcDeviceDiscoveryStore discoveryStore;
    private final DiscoveryServiceClient discoveryClient;
    private final HomeAssistantAdapter ha;
    // Small fixed pool: discovery runs are person-paced (one review at a
    // time in practice), not a high-throughput path -- no need for a queue.
    private final Executor discoveryExecutor = Executors.newFixedThreadPool(2);
    // Basic rate-limit guard: each run is a real, costed external AI/search
    // call. Per-device cooldown stops an accidental double-click or a
    // reconnect storm re-triggering it for the same device; it's in-memory
    // (not persisted) since it only needs to survive this process's uptime.
    private final Map<String, Instant> lastRunRequestedAt = new ConcurrentHashMap<>();
    private static final Duration MIN_RUN_INTERVAL = Duration.ofSeconds(30);

    public DeviceDiscoveryController(DeviceRegistry registry, JdbcDeviceDiscoveryStore discoveryStore,
                                      DiscoveryServiceClient discoveryClient, HomeAssistantAdapter ha) {
        this.registry = registry;
        this.discoveryStore = discoveryStore;
        this.discoveryClient = discoveryClient;
        this.ha = ha;
    }

    public record HaLookupRequest(String vendor, String model, String deviceId) {
        // Require actual JSON strings instead of coercing numbers or booleans to identifiers.
        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
        static HaLookupRequest parse(JsonNode body) {
            if (!body.isObject()) throw new IllegalArgumentException("Expected lookup object");
            return new HaLookupRequest(field(body, "vendor"), field(body, "model"), field(body, "deviceId"));
        }

        private static String field(JsonNode body, String name) {
            JsonNode value = body.get(name);
            if (value == null) return null;
            if (!value.isTextual() || !validIdentifier(value.textValue())) {
                throw new IllegalArgumentException("Invalid " + name);
            }
            return value.textValue().strip();
        }
    }

    private static boolean validIdentifier(String value) {
        return value.length() <= 256 && value.chars().noneMatch(Character::isISOControl);
    }

    /** Informational only. No discovery run, proposal, activity or changes to the device. */
    @PostMapping("/discovery/ha-lookup")
    public DiscoveryServiceClient.HaLookupResult haLookup(@RequestBody HaLookupRequest request) {
        if (request.vendor() != null || request.model() != null) {
            return discoveryClient.haLookup(Objects.toString(request.vendor(), ""), Objects.toString(request.model(), ""));
        }
        if (!hasText(request.deviceId())) return discoveryClient.haLookup("", "");
        DeviceStatus device = registry.get(request.deviceId());
        Map<String, Object> identity = device == null ? Map.of() :
            lookupAttributes(device.deviceId(), device.attributes(), registry::get, registry::acceptedLookupPair, true);
        String vendor = identityField(identity, "vendor", "manufacturer");
        String model = identityField(identity, "model", "model_id");
        if (vendor.isEmpty() && model.isEmpty()) {
            Map<String, Object> fallback = registry.descriptor(request.deviceId())
                .filter(d -> "ha_rest".equals(d.protocolAdapter()))
                .map(ha::productIdentity).orElse(Map.of());
            vendor = identityField(fallback, "vendor", "manufacturer");
            model = identityField(fallback, "model", "model_id");
        }
        return discoveryClient.haLookup(vendor, model);
    }

    private static String identityField(Map<String, Object> attributes, String key, String alias) {
        String result = "";
        for (String name : List.of(key, alias)) {
            Object value = attributes.get(name);
            if (value == null) continue;
            if (!(value instanceof String text) || !validIdentifier(text)) return "";
            if (text.isBlank()) continue;
            if (!result.isEmpty() && !result.equalsIgnoreCase(text.strip())) return "";
            result = text.strip();
        }
        return result;
    }

    /** Kick off a self-discovery lookup. Returns immediately with a runId; poll .../discovery/latest. */
    @PostMapping("/{deviceId}/discovery/run")
    public Map<String, Object> runDiscovery(@PathVariable String deviceId) {
        DeviceStatus status = registry.get(deviceId);
        Optional<DeviceDescriptor> descriptor = registry.descriptor(deviceId);
        if (status == null || descriptor.isEmpty()) {
            return Map.of("error", "not found");
        }

        Instant requestedAt = Instant.now();
        Instant previousRequest = lastRunRequestedAt.get(deviceId);
        if (previousRequest != null) {
            Duration sinceLast = Duration.between(previousRequest, requestedAt);
            if (sinceLast.compareTo(MIN_RUN_INTERVAL) < 0) {
                long retryAfterSeconds = Math.max(1, MIN_RUN_INTERVAL.minus(sinceLast).toSeconds());
                return Map.of("error", "A discovery run for this device was started recently -- try again in "
                    + retryAfterSeconds + "s", "retryAfterSeconds", retryAfterSeconds);
            }
        }
        lastRunRequestedAt.put(deviceId, requestedAt);
        registry.dismissDiscoverySuggestion(deviceId);

        String runId = UUID.randomUUID().toString();
        // A pending row (empty matches, no appliedAt) lets the frontend
        // distinguish "still running" from "no discovery has ever been run
        // for this device" while polling latest().
        discoveryStore.save(new DeviceDiscoveryResult(runId, deviceId, requestedAt, null, List.of()));

        CompletableFuture.runAsync(() -> {
            DeviceStatus current = registry.get(deviceId);
            Map<String, Object> lookup = current == null ? Map.of() :
                lookupAttributes(deviceId, current.attributes(), registry::get, registry::acceptedLookupPair, false);
            DeviceDescriptor target = descriptor.get();
            boolean changed = current == null || !descriptor.equals(registry.descriptor(deviceId));
            if (changed) lookup = Map.of();
            if (changed || "stored".equals(lookup.get("identitySource"))) {
                // The client forwards connectionString and uses name in its local fallback.
                // Neither the topic nor the display name belongs in a cold product lookup.
                target = new DeviceDescriptor(deviceId, "", target.type(), target.capabilities(),
                    target.protocolAdapter(), "", target.enabled(), "");
            }
            DeviceDiscoveryResult result = discoveryClient.runDiscovery(runId, target, lookup);
            discoveryStore.save(result);
        }, discoveryExecutor);

        return Map.of("runId", runId, "deviceId", deviceId, "requestedAt", requestedAt.toString());
    }

    /**
     * What a lookup may search for. A Home Assistant entity (a battery, a humidity reading, a
     * calibration number) has no vendor or model of its own, so its generated description
     * ("temp_kitchen Battery (battery)") went to the web search as-is and came back as cooking
     * thermometers and doorbell batteries (found 2026-10-29). Such a service now searches as its
     * nearest ancestor that does carry a vendor or model (the Zigbee device it belongs to), and
     * with no description at all when none does, which keeps the lookup local. A device that
     * reports its own vendor or model, and a description-only device from the network scan, are
     * unchanged.
     */
    static Map<String, Object> lookupAttributes(Map<String, Object> attributes,
                                                Function<String, DeviceStatus> byId) {
        return lookupAttributes("", attributes, byId, id -> Map.of(), false);
    }

    // Collect only the existing HA walk. Even a partial live identity stops the
    // search. HA aliases can identify catalog products but never expand web search.
    private static Map<String, Object> lookupAttributes(String id, Map<String, Object> attributes,
            Function<String, DeviceStatus> byId, Function<String, Map<String, Object>> saved, boolean catalog) {
        boolean service = "Home Assistant".equals(attributes.get("discoveredFrom"));
        Set<String> chain = new LinkedHashSet<>();
        chain.add(id);
        Map<String, Object> source = attributes;
        while (true) {
            if (hasText(source.get("vendor")) || hasText(source.get("model"))
                    || hasText(source.get("manufacturer")) || hasText(source.get("model_id"))) {
                if (catalog) return source;
                if (source == attributes && !source.containsKey("manufacturer") && !source.containsKey("model_id")
                        && (hasText(source.get("vendor")) || hasText(source.get("model")))) return attributes;
                Map<String, Object> lookup = new LinkedHashMap<>(attributes);
                lookup.put("vendor", hasText(source.get("vendor")) ? identityField(source, "vendor", "manufacturer") : "");
                lookup.put("model", hasText(source.get("model")) ? identityField(source, "model", "model_id") : "");
                if (service) lookup.put("description", "");
                return lookup;
            }
            Object next = source.get("parentDeviceId");
            if (!service || chain.size() > 5 || !hasText(next)) break;
            String parentId = String.valueOf(next).trim();
            if (chain.contains(parentId)) break;
            DeviceStatus parent = byId.apply(parentId);
            if (parent == null) break;
            chain.add(parentId);
            source = parent.attributes();
        }
        for (String candidate : chain) {
            if (!candidate.startsWith("z2m-")) continue;
            Map<String, Object> pair = saved.apply(candidate);
            String vendor = identityField(pair, "vendor", "manufacturer");
            String model = identityField(pair, "model", "model_id");
            if (!vendor.isEmpty() && !model.isEmpty()) {
                return Map.of("vendor", vendor, "model", model, "description", "", "identitySource", "stored");
            }
        }
        if (!service) return attributes;
        Map<String, Object> lookup = new LinkedHashMap<>(attributes);
        lookup.put("description", "");
        return lookup;
    }

    private static boolean hasText(Object value) {
        return value != null && !String.valueOf(value).isBlank();
    }

    /** Most recent discovery result for a device. pending=true while a run is still in flight. */
    @GetMapping("/{deviceId}/discovery/latest")
    public Map<String, Object> latestDiscovery(@PathVariable String deviceId) {
        return discoveryStore.latestFor(deviceId)
            .<Map<String, Object>>map(result -> {
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("runId", result.runId());
                out.put("deviceId", result.deviceId());
                out.put("requestedAt", result.requestedAt().toString());
                out.put("appliedAt", result.appliedAt() == null ? null : result.appliedAt().toString());
                out.put("pending", result.matches().isEmpty() && result.appliedAt() == null);
                out.put("matches", result.matches());
                return out;
            })
            .orElseGet(() -> Map.of("pending", false, "matches", List.of()));
    }

    /**
     * Apply person-selected fields from a discovery result.
     * mode=new     -- accept a CANDIDATE and configure it in one step
     *                 (applyLifecycleAction(ACCEPT) then saveConfiguration()
     *                 -- the exact same two calls the manual review flow
     *                 makes, just pre-filled from the discovery result).
     *                 Takes name and enabled only; a request that would also
     *                 change type or capabilities is rejected whole (W-178).
     * mode=replace -- "replace device settings with new definitions" for an
     *                 already-configured device's re-sync
     *                 (DeviceRegistry.replaceConfiguration()).
     * Neither ever runs without this explicit call.
     *
     * A request that names a runId must name a completed run of this device, checked before anything is
     * written (W-222); null, blank and non-string values are refused too. A run is applied once: a later
     * request for it is refused. Leaving runId out stays a manual correction.
     *
     * The whole read, check, save and mark sequence holds the device's lock, so overlapping requests for one device
     * run one after the other. A mark that fails after a save is reported as receiptUnconfirmed and not recovered:
     * the run stays unmarked, so a lost response or a direct second request can still apply it again.
     */
    @PostMapping("/{deviceId}/discovery/apply")
    public Map<String, Object> applyDiscovery(@PathVariable String deviceId, @RequestBody Map<String, Object> body) {
        // An unknown id is refused first: asking for its lock would keep one for every id ever sent. The read that
        // decides anything about a known device is the one inside the lock.
        if (registry.descriptor(deviceId).isEmpty()) return Map.of("error", "not found");
        return registry.withDeviceLock(deviceId, () -> applyWhileLocked(deviceId, body));
    }

    private Map<String, Object> applyWhileLocked(String deviceId, Map<String, Object> body) {
        Object runId = body.get("runId");
        String mode = String.valueOf(body.get("mode"));
        Object rawFields = body.getOrDefault("fields", Map.of());
        if ("replace".equals(mode) && !(rawFields instanceof Map<?, ?>)) {
            return Map.of("error", "Expected replacement fields as an object");
        }
        @SuppressWarnings("unchecked")
        Map<String, Object> fields = (Map<String, Object>) rawFields;

        Optional<DeviceDescriptor> existingOpt = registry.descriptor(deviceId);
        if (existingOpt.isEmpty()) return Map.of("error", "not found");
        DeviceDescriptor existing = existingOpt.get();

        // One message for every refusal, so a caller cannot learn which run ids exist.
        if (body.containsKey("runId") && !(runId instanceof String id && !id.isBlank()
                && discoveryStore.hasCompletedRun(id, deviceId))) {
            return Map.of("error", UNKNOWN_RUN);
        }
        // Asked only once the run is known to be this device's. A used run writes nothing: what it applied is
        // not stored, so matching current values would not show that this is the same request.
        if (runId instanceof String id && discoveryStore.wasApplied(id)) {
            return Map.of("error", ALREADY_APPLIED);
        }

        try {
            DeviceRegistry.ConfigurationSaveResult saved = switch (mode) {
                case "new" -> applyNew(deviceId, existing, fields);
                case "replace" -> applyReplace(deviceId, existing, fields);
                default -> throw new IllegalArgumentException("mode must be 'new' or 'replace'");
            };
            // A replacement that no longer changes anything leaves the lookup available for review.
            if (runId != null && "replace".equals(mode) && !saved.changed()) {
                return Map.of("error", "Select a setting that differs from the current device.");
            }
            boolean recorded = runId == null || recordApplication((String) runId);
            Map<String, Object> answer = new LinkedHashMap<>();
            answer.put("deviceId", deviceId);
            answer.put("changed", saved.changed());
            answer.put("deviceLifecycle", saved.lifecycleState());
            if (!recorded) answer.put("receiptUnconfirmed", true);
            return answer;
        } catch (IllegalStateException | IllegalArgumentException e) {
            return Map.of("error", e.getMessage());
        }
    }

    /**
     * The device is already saved when this runs, so a failure here is not a failure to apply. It is logged and the
     * caller says the history is unconfirmed; the exception text stays on the server.
     */
    private boolean recordApplication(String runId) {
        try {
            if (discoveryStore.markApplied(runId, Instant.now())) return true;
            log.warn("Lookup {} was applied but no readable run could be marked", runId);
        } catch (RuntimeException e) {
            log.warn("Lookup {} was applied but marking it failed", runId, e);
        }
        return false;
    }

    private DeviceRegistry.ConfigurationSaveResult applyNew(String deviceId, DeviceDescriptor existing,
                                                              Map<String, Object> fields) {
        DeviceLifecycleState current = registry.lifecycleState(deviceId);
        if (current == DeviceLifecycleState.ASSIGNED) {
            throw new IllegalStateException("Device is already assigned -- use mode=replace to update its configuration");
        }
        // Before ACCEPT, so a rejected request leaves the candidate untouched. Type decides
        // whether this is a safety device, so it only ever changes through mode=replace.
        if (changesTypeOrCapabilities(existing, fields)) {
            throw new IllegalArgumentException("mode=new cannot change type or capabilities -- "
                + "import the device first, then use mode=replace");
        }
        String name = DeviceRegistry.configurationName(
            fields.containsKey("name") ? String.valueOf(fields.get("name")) : existing.name(), existing.name());
        if (current == DeviceLifecycleState.CANDIDATE) {
            registry.applyLifecycleAction(deviceId, DeviceLifecycleAction.ACCEPT);
        }
        boolean enabled = Boolean.TRUE.equals(fields.get("enabled"));
        return registry.saveConfiguration(deviceId, name, enabled);
    }

    /** A value that only restates the current one is not a change: the local-only fallback suggests exactly that. */
    private static boolean changesTypeOrCapabilities(DeviceDescriptor existing, Map<String, Object> fields) {
        if (fields.containsKey("type") && !existing.type().name().equals(fields.get("type"))) return true;
        if (!fields.containsKey("capabilities")) return false;
        Set<Object> current = new HashSet<>();
        existing.capabilities().forEach(capability -> current.add(capability.name()));
        return !(fields.get("capabilities") instanceof List<?> requested && current.equals(new HashSet<>(requested)));
    }

    private DeviceRegistry.ConfigurationSaveResult applyReplace(String deviceId, DeviceDescriptor existing,
                                                                  Map<String, Object> fields) {
        if (!Set.of("name", "type", "capabilities", "location").containsAll(fields.keySet())) {
            throw new IllegalArgumentException("Unsupported replacement field");
        }
        for (String key : List.of("name", "location")) {
            if (fields.containsKey(key) && (!(fields.get(key) instanceof String value) || value.isBlank())) {
                throw new IllegalArgumentException("Invalid replacement " + key);
            }
        }
        DeviceDescriptor proposed = new DeviceDescriptor(
            existing.deviceId(),
            fields.containsKey("name") ? String.valueOf(fields.get("name")) : existing.name(),
            fields.containsKey("type") ? DeviceType.valueOf(String.valueOf(fields.get("type"))) : existing.type(),
            fields.containsKey("capabilities") ? parseCapabilities(fields.get("capabilities")) : existing.capabilities(),
            existing.protocolAdapter(), existing.connectionString(), existing.enabled(),
            fields.containsKey("location") ? String.valueOf(fields.get("location")) : existing.location());
        return registry.replaceConfiguration(deviceId, proposed, fields.keySet());
    }

    private Set<DeviceCapability> parseCapabilities(Object raw) {
        if (!(raw instanceof List<?> list) || list.isEmpty()) {
            throw new IllegalArgumentException("Select at least one supported capability");
        }
        // Reject the entire change instead of silently removing capabilities on a partial parse.
        EnumSet<DeviceCapability> caps = EnumSet.noneOf(DeviceCapability.class);
        for (Object item : list) {
            caps.add(DeviceCapability.valueOf(String.valueOf(item)));
        }
        return caps;
    }
}
