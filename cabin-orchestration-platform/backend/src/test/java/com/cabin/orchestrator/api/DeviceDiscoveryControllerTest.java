package com.cabin.orchestrator.api;

import com.cabin.orchestrator.devices.DeviceLifecycleRecord;
import com.cabin.orchestrator.devices.DeviceLifecycleStore;
import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.JdbcDeviceDiscoveryStore;
import com.cabin.orchestrator.devices.model.DeviceCapability;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceDiscoveryResult;
import com.cabin.orchestrator.devices.model.DeviceLifecycleState;
import com.cabin.orchestrator.devices.model.DeviceType;
import com.cabin.orchestrator.integrations.discovery.DiscoveryServiceClient;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

/**
 * DeviceDiscoveryController's own logic (rate limiting, the
 * discoverySuggested dismiss hook) is covered here directly against the
 * controller, not through DeviceRegistryTest or
 * JdbcDeviceDiscoveryStoreIntegrationTest, since neither of those exercise
 * the request-shaping code that lives in the controller itself. Same
 * no-Spring-context Testcontainers pattern as
 * JdbcDeviceDiscoveryStoreIntegrationTest -- DiscoveryServiceClient is
 * real, not mocked: with no cabin-discovery host reachable in this
 * environment, it deterministically falls through to its own
 * local-only-fallback path, which is enough to exercise the controller
 * without a live Python service.
 */
@Testcontainers
class DeviceDiscoveryControllerTest {

    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    private JdbcDeviceDiscoveryStore newStore() {
        JdbcTemplate jdbc = new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        return new JdbcDeviceDiscoveryStore(jdbc, new ObjectMapper().findAndRegisterModules());
    }

    private DeviceRegistry newRegistry() {
        DeviceLifecycleStore inMemory = new DeviceLifecycleStore() {
            private final Map<String, DeviceLifecycleRecord> records = new LinkedHashMap<>();
            @Override public Map<String, DeviceLifecycleRecord> loadAll() { return Map.copyOf(records); }
            @Override public void save(DeviceLifecycleRecord record) { records.put(record.descriptor().deviceId(), record); }
            @Override public void delete(String deviceId) { records.remove(deviceId); }
        };
        return new DeviceRegistry(List.of(), inMemory);
    }

    private DeviceDiscoveryController newController(DeviceRegistry registry) {
        return new DeviceDiscoveryController(registry, newStore(), new DiscoveryServiceClient(), new HomeAssistantAdapter());
    }

    @Test
    void secondRunWithinCooldownIsRateLimitedAndDoesNotStartANewRun() {
        DeviceRegistry registry = newRegistry();
        registry.registerCandidate(new DeviceDescriptor(
            "rl-1", "Mystery", DeviceType.TEMPERATURE_SENSOR, Set.of(DeviceCapability.TELEMETRY),
            "mqtt", "zigbee2mqtt/rl-1", false, "cabin"), Map.of());
        DeviceDiscoveryController controller = newController(registry);

        Map<String, Object> first = controller.runDiscovery("rl-1");
        assertNotNull(first.get("runId"));
        assertNull(first.get("error"));

        Map<String, Object> second = controller.runDiscovery("rl-1");
        assertNotNull(second.get("error"), "an immediate repeat run must be rejected, not silently re-queued");
        assertNull(second.get("runId"));
        assertNotNull(second.get("retryAfterSeconds"));
    }

    @Test
    void rateLimitIsPerDeviceNotGlobal() {
        DeviceRegistry registry = newRegistry();
        registry.registerCandidate(new DeviceDescriptor(
            "rl-a", "A", DeviceType.TEMPERATURE_SENSOR, Set.of(DeviceCapability.TELEMETRY),
            "mqtt", "zigbee2mqtt/rl-a", false, "cabin"), Map.of());
        registry.registerCandidate(new DeviceDescriptor(
            "rl-b", "B", DeviceType.TEMPERATURE_SENSOR, Set.of(DeviceCapability.TELEMETRY),
            "mqtt", "zigbee2mqtt/rl-b", false, "cabin"), Map.of());
        DeviceDiscoveryController controller = newController(registry);

        Map<String, Object> a = controller.runDiscovery("rl-a");
        Map<String, Object> b = controller.runDiscovery("rl-b");

        assertNotNull(a.get("runId"));
        assertNotNull(b.get("runId"));
        assertNull(a.get("error"));
        assertNull(b.get("error"));
    }

    @Test
    void runDiscoveryClearsTheDiscoverySuggestedNudge() {
        DeviceRegistry registry = newRegistry();
        registry.registerCandidate(new DeviceDescriptor(
            "rl-2", "Mystery 2", DeviceType.MOTION_SENSOR, Set.of(DeviceCapability.PRESENCE),
            "mqtt", "zigbee2mqtt/rl-2", false, "cabin"), Map.of());
        assertEquals(true, registry.get("rl-2").attributes().get("discoverySuggested"));
        DeviceDiscoveryController controller = newController(registry);

        controller.runDiscovery("rl-2");

        assertNull(registry.get("rl-2").attributes().get("discoverySuggested"));
    }

    @Test
    void runDiscoveryOnUnknownDeviceReturnsErrorWithoutThrowing() {
        DeviceDiscoveryController controller = newController(newRegistry());

        Map<String, Object> result = controller.runDiscovery("does-not-exist");

        assertEquals("not found", result.get("error"));
    }

    // --- W-222: a supplied runId must name a completed run of this device before anything is written ---

    private static final class CountingLifecycleStore implements DeviceLifecycleStore {
        private final Map<String, DeviceLifecycleRecord> records = new LinkedHashMap<>();
        int saves;
        @Override public Map<String, DeviceLifecycleRecord> loadAll() { return Map.copyOf(records); }
        @Override public void save(DeviceLifecycleRecord record) { saves++; records.put(record.descriptor().deviceId(), record); }
        @Override public void delete(String deviceId) { records.remove(deviceId); }
    }

    private JdbcTemplate jdbc() {
        return new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
    }

    private static DeviceDiscoveryResult run(String runId, String deviceId, boolean completed) {
        // A local-only fallback match: low confidence, no sources.
        return new DeviceDiscoveryResult(runId, deviceId, Instant.now(), null, completed
            ? List.of(new DeviceDiscoveryResult.Match("local", "low", "Suggested", DeviceType.TEMPERATURE_SENSOR,
                Set.of(DeviceCapability.TELEMETRY), List.of(), null, null, List.of()))
            : List.of());
    }

    /** A candidate for mode=new, or the same device already assigned for mode=replace. */
    private DeviceRegistry deviceFor(String mode, String deviceId, CountingLifecycleStore lifecycle) {
        DeviceRegistry registry = new DeviceRegistry(List.of(), lifecycle);
        registry.registerCandidate(new DeviceDescriptor(deviceId, "Before", DeviceType.TEMPERATURE_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "mqtt", "zigbee2mqtt/" + deviceId, false, "cabin"), Map.of());
        if ("replace".equals(mode)) {
            assertNull(newController(registry).applyDiscovery(deviceId, Map.of("mode", "new")).get("error"));
        }
        return registry;
    }

    private static Map<String, Object> apply(DeviceDiscoveryController controller, String deviceId, String mode, Object runId) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("runId", runId);
        body.put("mode", mode);
        body.put("fields", Map.of("name", "After"));
        return controller.applyDiscovery(deviceId, body);
    }

    private int appliedRows() {
        return jdbc().queryForObject("SELECT count(*) FROM device_discovery_result "
            + "WHERE applied_at IS NOT NULL OR result->>'appliedAt' IS NOT NULL", Integer.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"new", "replace"})
    void aSuppliedRunIdThatIsNotThisDevicesCompletedRunChangesNothing(String mode) {
        String device = "v-" + mode;
        JdbcDeviceDiscoveryStore store = newStore();
        store.save(run("other-" + mode, "someone-else", true));
        store.save(run("pending-" + mode, device, false));
        store.save(run("json-run-" + mode, device, true));
        store.save(run("json-device-" + mode, device, true));
        store.save(run("sql-device-" + mode, device, true));
        store.save(run("sql-run-" + mode, device, true));
        store.save(run("null-match-" + mode, device, true));
        jdbc().update("UPDATE device_discovery_result SET run_id = ? WHERE run_id = ?", "moved-" + mode, "sql-run-" + mode);
        jdbc().update("UPDATE device_discovery_result SET result = jsonb_set(result, '{matches}', '[null]') WHERE run_id = ?",
            "null-match-" + mode);
        jdbc().update("UPDATE device_discovery_result SET result = jsonb_set(result, '{runId}', '\"else\"') WHERE run_id = ?",
            "json-run-" + mode);
        jdbc().update("UPDATE device_discovery_result SET result = jsonb_set(result, '{deviceId}', '\"else\"') WHERE run_id = ?",
            "json-device-" + mode);
        jdbc().update("UPDATE device_discovery_result SET device_id = 'else' WHERE run_id = ?", "sql-device-" + mode);
        CountingLifecycleStore lifecycle = new CountingLifecycleStore();
        DeviceRegistry registry = deviceFor(mode, device, lifecycle);
        DeviceDiscoveryController controller = newController(registry);
        DeviceDescriptor before = registry.descriptor(device).orElseThrow();
        DeviceLifecycleState stateBefore = registry.lifecycleState(device);
        int savesBefore = lifecycle.saves;
        int appliedBefore = appliedRows();

        for (Object runId : new Object[] {null, "", "  ", 7, true, Map.of(), "unknown", "other-" + mode,
                "pending-" + mode, "json-run-" + mode, "json-device-" + mode, "sql-device-" + mode,
                "sql-run-" + mode, "null-match-" + mode}) {
            assertEquals(Map.of("error", DeviceDiscoveryController.UNKNOWN_RUN), apply(controller, device, mode, runId),
                String.valueOf(runId));
            assertEquals(before, registry.descriptor(device).orElseThrow(), String.valueOf(runId));
            assertEquals(stateBefore, registry.lifecycleState(device), String.valueOf(runId));
            assertEquals(savesBefore, lifecycle.saves, String.valueOf(runId));
            assertEquals(appliedBefore, appliedRows(), String.valueOf(runId));
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"new", "replace"})
    void aCompletedRunOfThisDeviceAppliesAndIsMarked(String mode) {
        String device = "ok-" + mode;
        newStore().save(run("good-" + mode, device, true));
        DeviceRegistry registry = deviceFor(mode, device, new CountingLifecycleStore());

        assertNull(apply(newController(registry), device, mode, "good-" + mode).get("error"));

        assertEquals("After", registry.descriptor(device).orElseThrow().name());
        assertNotNull(newStore().latestFor(device).orElseThrow().appliedAt());
        assertEquals(1, jdbc().queryForObject(
            "SELECT count(*) FROM device_discovery_result WHERE run_id = ? AND applied_at IS NOT NULL", Integer.class,
            "good-" + mode));
    }

    @Test
    void leavingRunIdOutStaysAManualCorrection() {
        DeviceRegistry registry = deviceFor("replace", "manual-1", new CountingLifecycleStore());

        Map<String, Object> result = newController(registry).applyDiscovery("manual-1",
            Map.of("mode", "replace", "fields", Map.of("name", "Manual")));

        assertNull(result.get("error"));
        assertEquals("Manual", registry.descriptor("manual-1").orElseThrow().name());
    }
}
