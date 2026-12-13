package com.cabin.orchestrator.api;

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
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

/**
 * W-222: one completed lookup is applied once. A second sequential submission of the same run writes nothing and
 * leaves the first application time where it was. Concurrent submissions and partial failure are not covered.
 */
@Testcontainers
class DeviceDiscoveryReplayTest {

    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    private static final String ID = "test-1";
    private static final Instant FIRST = Instant.parse("2026-12-01T10:00:00Z");

    private JdbcTemplate jdbc;
    private JdbcDeviceDiscoveryStore store;
    private DeviceRegistry registry;
    private DeviceDiscoveryController controller;

    @BeforeEach
    void setUp() {
        jdbc = new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        jdbc.execute("DROP TABLE IF EXISTS device_discovery_result");
        store = new JdbcDeviceDiscoveryStore(jdbc, new ObjectMapper().findAndRegisterModules());
        registry = new DeviceRegistry(List.of());
        registry.registerCandidate(new DeviceDescriptor(ID, "Invented device", DeviceType.CONTACT_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "mqtt", "zigbee2mqtt/test-1", false, "cabin"), Map.of());
        store.save(completed("run-1", ID, null));
    }

    @Test
    void aSecondImportOfTheSameRunSaysItWasAlreadyApplied() {
        Map<String, Object> fields = Map.of("name", "Front door", "enabled", true);
        assertNull(apply("run-1", "new", fields).get("error"));
        Marks first = marks("run-1");

        Map<String, Object> second = apply("run-1", "new", fields);

        assertEquals(DeviceDiscoveryController.ALREADY_APPLIED, second.get("error"));
        assertEquals(first, marks("run-1"));
    }

    @Test
    void aFirstApplyThatChangesNothingStillUsesTheRun() {
        assertEquals(false, apply("run-1", "new", Map.of()).get("changed"));
        Marks first = marks("run-1");

        assertEquals(DeviceDiscoveryController.ALREADY_APPLIED, apply("run-1", "new", Map.of()).get("error"));
        assertEquals(first, marks("run-1"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"new", "replace"})
    void aManualRenameSurvivesASecondSubmissionOfTheRun(String mode) {
        assertNull(apply(null, "new", Map.of()).get("error"));
        assertNull(apply("run-1", mode, Map.of("name", "Suggested")).get("error"));
        // A rename assigns the device, so the later correction goes through replace in both cases.
        assertNull(apply(null, "replace", Map.of("name", "Chosen by hand")).get("error"));

        apply("run-1", mode, Map.of("name", "Suggested"));

        assertEquals("Chosen by hand", registry.descriptor(ID).orElseThrow().name());
    }

    @ParameterizedTest
    @ValueSource(strings = {"sql", "json"})
    void eitherMarkAloneRefusesAndIsNotMoved(String marker) {
        if (marker.equals("sql")) {
            jdbc.update("UPDATE device_discovery_result SET applied_at = ?::timestamptz WHERE run_id = 'run-1'",
                FIRST.toString());
        } else {
            jdbc.update("UPDATE device_discovery_result SET result = jsonb_set(result, '{appliedAt}', to_jsonb(?::text)) "
                + "WHERE run_id = 'run-1'", FIRST.toString());
        }
        Marks before = marks("run-1");

        assertEquals(DeviceDiscoveryController.ALREADY_APPLIED,
            apply("run-1", "new", Map.of("name", "Suggested")).get("error"));
        store.markApplied("run-1", FIRST.plusSeconds(60));

        assertEquals(before, marks("run-1"));
        assertEquals("Invented device", registry.descriptor(ID).orElseThrow().name());
        assertEquals(DeviceLifecycleState.CANDIDATE, registry.lifecycleState(ID));
    }

    @Test
    void theFirstApplicationTimeStaysInTheColumnAndInTheDocument() {
        store.markApplied("run-1", FIRST);
        Marks first = marks("run-1");

        store.markApplied("run-1", FIRST.plusSeconds(60));

        assertEquals(first, marks("run-1"));
        assertEquals(FIRST, store.latestFor(ID).orElseThrow().appliedAt());
    }

    @Test
    void anotherDevicesUsedRunGetsTheGenericRefusal() {
        store.save(completed("run-other", "test-2", FIRST));

        assertEquals(DeviceDiscoveryController.UNKNOWN_RUN, apply("run-other", "new", Map.of()).get("error"));
    }

    @Test
    void manualCorrectionsAlwaysApplyAndMarkNothing() {
        assertNull(apply(null, "new", Map.of()).get("error"));
        assertNull(apply(null, "replace", Map.of("name", "One")).get("error"));
        assertNull(apply(null, "replace", Map.of("name", "Two")).get("error"));

        assertEquals("Two", registry.descriptor(ID).orElseThrow().name());
        assertEquals(new Marks(null, null), marks("run-1"));
    }

    private record Marks(String column, String document) {}

    private Marks marks(String runId) {
        return jdbc.queryForObject(
            "SELECT applied_at::text, result->>'appliedAt' FROM device_discovery_result WHERE run_id = ?",
            (rs, n) -> new Marks(rs.getString(1), rs.getString(2)), runId);
    }

    private Map<String, Object> apply(String runId, String mode, Map<String, Object> fields) {
        if (controller == null) {
            controller = new DeviceDiscoveryController(registry, store, mock(DiscoveryServiceClient.class),
                new HomeAssistantAdapter());
        }
        Map<String, Object> body = runId == null
            ? Map.of("mode", mode, "fields", fields)
            : Map.of("runId", runId, "mode", mode, "fields", fields);
        return controller.applyDiscovery(ID, body);
    }

    private static DeviceDiscoveryResult completed(String runId, String deviceId, Instant appliedAt) {
        var match = new DeviceDiscoveryResult.Match("Invented sensor", "high", "Suggested",
            DeviceType.CONTACT_SENSOR, Set.of(DeviceCapability.TELEMETRY), List.of(), null, null, List.of());
        return new DeviceDiscoveryResult(runId, deviceId, FIRST.minusSeconds(60), appliedAt, List.of(match));
    }
}
