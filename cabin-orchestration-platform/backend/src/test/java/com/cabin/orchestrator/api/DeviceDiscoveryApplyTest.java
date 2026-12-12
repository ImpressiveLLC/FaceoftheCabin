package com.cabin.orchestrator.api;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.JdbcDeviceDiscoveryStore;
import com.cabin.orchestrator.devices.model.DeviceCapability;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceLifecycleState;
import com.cabin.orchestrator.devices.model.DeviceType;
import com.cabin.orchestrator.integrations.discovery.DiscoveryServiceClient;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * W-178: POST .../discovery/apply with mode=new never changes a device's type or capabilities, and
 * says so instead of reporting success after ignoring them. Kept apart from
 * DeviceDiscoveryControllerTest because nothing here needs a database.
 */
class DeviceDiscoveryApplyTest {

    private final DeviceRegistry registry = new DeviceRegistry(List.of());
    private final JdbcDeviceDiscoveryStore store = mock(JdbcDeviceDiscoveryStore.class);
    private final DeviceDiscoveryController controller =
        new DeviceDiscoveryController(registry, store, mock(DiscoveryServiceClient.class));

    private void candidate(DeviceType type) {
        registry.registerCandidate(new DeviceDescriptor(
            "test-1", "Invented device", type, Set.of(DeviceCapability.TELEMETRY, DeviceCapability.ALARM),
            "mqtt", "zigbee2mqtt/test-1", false, "cabin"), Map.of());
    }

    private Map<String, Object> applyNew(Map<String, Object> fields) {
        return controller.applyDiscovery("test-1", Map.of("runId", "run-1", "mode", "new", "fields", fields));
    }

    private void assertRejectedWithNothingChanged(Map<String, Object> result, DeviceDescriptor before) {
        assertNotNull(result.get("error"), "a change that will not happen must not be reported as applied");
        assertEquals(before, registry.descriptor("test-1").orElseThrow());
        assertEquals(DeviceLifecycleState.CANDIDATE, registry.lifecycleState("test-1"));
        verify(store, never()).markApplied(any(), any());
    }

    @Test
    void newModeRejectsBlankNameBeforeAcceptingCandidate() {
        candidate(DeviceType.TEMPERATURE_SENSOR);
        DeviceDescriptor before = registry.descriptor("test-1").orElseThrow();

        Map<String, Object> result = applyNew(Map.of("name", "   "));

        assertEquals("Device name cannot be blank", result.get("error"));
        assertRejectedWithNothingChanged(result, before);
    }

    @Test
    void manualImportWithoutChangesLeavesDisabledCandidateAvailable() {
        candidate(DeviceType.TEMPERATURE_SENSOR);

        Map<String, Object> result = controller.applyDiscovery("test-1", Map.of("mode", "new"));

        assertNull(result.get("error"));
        assertEquals(DeviceLifecycleState.AVAILABLE, registry.lifecycleState("test-1"));
        assertFalse(registry.descriptor("test-1").orElseThrow().enabled());
        verify(store, never()).markApplied(any(), any());
    }

    @ParameterizedTest
    @EnumSource(value = DeviceType.class, names = {"WATER_LEAK_SENSOR", "WATER_VALVE", "LOCK", "CO_ALARM"})
    void newModeRejectsATypeChangeOnASafetyDeviceBeforeAcceptingIt(DeviceType type) {
        candidate(type);
        DeviceDescriptor before = registry.descriptor("test-1").orElseThrow();

        Map<String, Object> result = applyNew(Map.of("name", "Renamed", "type", "TEMPERATURE_SENSOR", "enabled", true));

        assertRejectedWithNothingChanged(result, before);
    }

    @Test
    void newModeRejectsACapabilityChange() {
        candidate(DeviceType.WATER_LEAK_SENSOR);
        DeviceDescriptor before = registry.descriptor("test-1").orElseThrow();

        Map<String, Object> result = applyNew(Map.of("capabilities", List.of("TELEMETRY")));

        assertRejectedWithNothingChanged(result, before);
    }

    /** The local-only fallback suggests the current values, and an already-open page still sends them. */
    @Test
    void newModeAcceptsTypeAndCapabilitiesThatRestateTheCurrentOnes() {
        candidate(DeviceType.CO_ALARM);

        Map<String, Object> result = applyNew(Map.of(
            "name", "  Hall CO alarm  ", "type", "CO_ALARM", "capabilities", List.of("ALARM", "TELEMETRY"),
            "enabled", false));

        assertNull(result.get("error"));
        DeviceDescriptor after = registry.descriptor("test-1").orElseThrow();
        assertEquals(DeviceLifecycleState.ASSIGNED, registry.lifecycleState("test-1"));
        assertEquals("Hall CO alarm", after.name());
        assertEquals(DeviceType.CO_ALARM, after.type());
        assertEquals(Set.of(DeviceCapability.TELEMETRY, DeviceCapability.ALARM), after.capabilities());
        verify(store).markApplied(eq("run-1"), any());
    }
}
