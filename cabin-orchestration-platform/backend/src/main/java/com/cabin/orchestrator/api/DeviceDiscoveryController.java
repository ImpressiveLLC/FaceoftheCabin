package com.cabin.orchestrator.api;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.JdbcDeviceDiscoveryStore;
import com.cabin.orchestrator.devices.model.*;
import com.cabin.orchestrator.integrations.discovery.DiscoveryServiceClient;
import org.springframework.web.bind.annotation.*;

import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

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

    static final String UNKNOWN_RUN = "runId does not identify a completed discovery run for this device";

    private final DeviceRegistry registry;
    private final JdbcDeviceDiscoveryStore discoveryStore;
    private final DiscoveryServiceClient discoveryClient;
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
                                      DiscoveryServiceClient discoveryClient) {
        this.registry = registry;
        this.discoveryStore = discoveryStore;
        this.discoveryClient = discoveryClient;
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
            DeviceDiscoveryResult result = discoveryClient.runDiscovery(
                runId, descriptor.get(), lookupAttributes(status.attributes(), registry::get));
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
                                                java.util.function.Function<String, DeviceStatus> byId) {
        if (!"Home Assistant".equals(attributes.get("discoveredFrom")) || hasText(attributes.get("vendor"))
                || hasText(attributes.get("model"))) {
            return attributes;
        }
        Map<String, Object> lookup = new LinkedHashMap<>(attributes);
        Set<String> seen = new HashSet<>();
        Object next = attributes.get("parentDeviceId");
        while (hasText(next) && seen.add(String.valueOf(next).trim()) && seen.size() <= 5) {
            DeviceStatus parent = byId.apply(String.valueOf(next).trim());
            if (parent == null) break;
            Map<String, Object> parentAttributes = parent.attributes();
            if (hasText(parentAttributes.get("vendor")) || hasText(parentAttributes.get("model"))) {
                lookup.put("vendor", parentAttributes.getOrDefault("vendor", ""));
                lookup.put("model", parentAttributes.getOrDefault("model", ""));
                return lookup;
            }
            next = parentAttributes.get("parentDeviceId");
        }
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
     * written (W-222); null, blank and non-string values are refused too. Leaving runId out stays a
     * manual correction.
     */
    @PostMapping("/{deviceId}/discovery/apply")
    public Map<String, Object> applyDiscovery(@PathVariable String deviceId, @RequestBody Map<String, Object> body) {
        Object runId = body.get("runId");
        String mode = String.valueOf(body.get("mode"));
        @SuppressWarnings("unchecked")
        Map<String, Object> fields = (Map<String, Object>) body.getOrDefault("fields", Map.of());

        Optional<DeviceDescriptor> existingOpt = registry.descriptor(deviceId);
        if (existingOpt.isEmpty()) return Map.of("error", "not found");
        DeviceDescriptor existing = existingOpt.get();

        // One message for every refusal, so a caller cannot learn which run ids exist.
        if (body.containsKey("runId") && !(runId instanceof String id && !id.isBlank()
                && discoveryStore.hasCompletedRun(id, deviceId))) {
            return Map.of("error", UNKNOWN_RUN);
        }

        try {
            DeviceRegistry.ConfigurationSaveResult saved = switch (mode) {
                case "new" -> applyNew(deviceId, existing, fields);
                case "replace" -> applyReplace(deviceId, existing, fields);
                default -> throw new IllegalArgumentException("mode must be 'new' or 'replace'");
            };
            if (runId != null) discoveryStore.markApplied((String) runId, Instant.now());
            return Map.of("deviceId", deviceId, "changed", saved.changed(), "deviceLifecycle", saved.lifecycleState());
        } catch (IllegalStateException | IllegalArgumentException e) {
            return Map.of("error", e.getMessage());
        }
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
        if (!(raw instanceof List<?> list)) return Set.of();
        EnumSet<DeviceCapability> caps = EnumSet.noneOf(DeviceCapability.class);
        for (Object item : list) {
            try {
                caps.add(DeviceCapability.valueOf(String.valueOf(item)));
            } catch (IllegalArgumentException ignored) {
                // An unrecognized capability name from the discovery service
                // is silently dropped rather than failing the whole apply --
                // matches DeviceRegistry's own tolerance elsewhere (e.g.
                // JdbcDeviceLifecycleStore.capabilities()).
            }
        }
        return caps;
    }
}
