package com.cabin.orchestrator.api;

import com.cabin.orchestrator.devices.DeviceLifecycleRecord;
import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.JdbcDeviceDiscoveryStore;
import com.cabin.orchestrator.devices.JdbcDeviceLifecycleStore;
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
import org.springframework.dao.DataAccessResourceFailureException;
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
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

/**
 * W-222: the device is saved and then recording that the lookup was used fails. The answer must say what was saved
 * and that the history is unconfirmed, never that nothing was applied. A lost response and a direct second request
 * are not covered: the run stays unmarked.
 */
@Testcontainers
class DeviceDiscoveryReceiptTest {

    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    private static final String ID = "test-1";

    private JdbcTemplate jdbc;
    private JdbcDeviceDiscoveryStore store;
    private DeviceRegistry registry;
    private DeviceDiscoveryController controller;

    @BeforeEach
    void setUp() {
        jdbc = new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        jdbc.execute("DROP TABLE IF EXISTS device_discovery_result");
        store = spy(new JdbcDeviceDiscoveryStore(jdbc, new ObjectMapper().findAndRegisterModules()));
        build(new DeviceRegistry(List.of()));
        var match = new DeviceDiscoveryResult.Match("Invented sensor", "high", "Suggested",
            DeviceType.CONTACT_SENSOR, Set.of(DeviceCapability.TELEMETRY), List.of(), null, null, List.of());
        store.save(new DeviceDiscoveryResult("run-1", ID, Instant.parse("2026-12-01T10:00:00Z"), null, List.of(match)));
    }

    @ParameterizedTest
    @ValueSource(strings = {"write fails", "row gone"})
    void aSavedChangeWithAnUnrecordedLookupSaysBoth(String fault) {
        breakTheReceipt(fault);

        Map<String, Object> result = apply("new", Map.of("name", "Suggested"));

        assertEquals(Map.of("deviceId", ID, "changed", true, "deviceLifecycle", DeviceLifecycleState.ASSIGNED,
            "receiptUnconfirmed", true), result);
        assertEquals("Suggested", registry.descriptor(ID).orElseThrow().name());
    }

    @ParameterizedTest
    @ValueSource(strings = {"write fails", "row gone"})
    void anUnchangedDeviceIsNeverReportedAsChanged(String fault) {
        breakTheReceipt(fault);

        Map<String, Object> result = apply("new", Map.of());

        assertEquals(false, result.get("changed"));
        assertEquals(true, result.get("receiptUnconfirmed"));
    }

    @Test
    void aRecordedApplyAnswersAsBefore() {
        assertEquals(Map.of("deviceId", ID, "changed", true, "deviceLifecycle", DeviceLifecycleState.ASSIGNED),
            apply("new", Map.of("name", "Suggested")));
    }

    @Test
    void aManualCorrectionRecordsNothing() {
        Map<String, Object> result = controller.applyDiscovery(ID, Map.of("mode", "new", "fields", Map.of()));

        assertFalse(result.containsKey("receiptUnconfirmed"));
        verify(store, never()).markApplied(anyString(), any());
    }

    @Test
    void aFailedDeviceSaveIsStillAFailure() {
        var lifecycle = spy(new JdbcDeviceLifecycleStore(deviceTable(), new ObjectMapper().findAndRegisterModules()));
        build(new DeviceRegistry(List.of(), lifecycle));
        doThrow(new DataAccessResourceFailureException("synthetic")).when(lifecycle).save(any(DeviceLifecycleRecord.class));

        assertThrows(DataAccessResourceFailureException.class, () -> apply("new", Map.of("name", "Suggested")));

        verify(store, never()).markApplied(anyString(), any());
    }

    private JdbcTemplate deviceTable() {
        jdbc.execute("DROP TABLE IF EXISTS device CASCADE");
        return jdbc;
    }

    private void build(DeviceRegistry built) {
        registry = built;
        registry.registerCandidate(new DeviceDescriptor(ID, "Invented device", DeviceType.CONTACT_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "mqtt", "zigbee2mqtt/test-1", false, "cabin"), Map.of());
        controller = new DeviceDiscoveryController(registry, store, mock(DiscoveryServiceClient.class),
            new HomeAssistantAdapter());
    }

    private void breakTheReceipt(String fault) {
        if (fault.equals("write fails")) {
            doThrow(new DataAccessResourceFailureException("synthetic")).when(store).markApplied(anyString(), any());
        } else {
            doAnswer(invocation -> {
                jdbc.update("DELETE FROM device_discovery_result");
                return invocation.callRealMethod();
            }).when(store).markApplied(anyString(), any());
        }
    }

    private Map<String, Object> apply(String mode, Map<String, Object> fields) {
        return controller.applyDiscovery(ID, Map.of("runId", "run-1", "mode", mode, "fields", fields));
    }
}
