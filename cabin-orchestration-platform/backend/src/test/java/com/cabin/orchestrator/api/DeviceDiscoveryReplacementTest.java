package com.cabin.orchestrator.api;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.JdbcDeviceDiscoveryStore;
import com.cabin.orchestrator.devices.model.*;
import com.cabin.orchestrator.integrations.discovery.DiscoveryServiceClient;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class DeviceDiscoveryReplacementTest {
    static Stream<Object> refused() {
        return Stream.of("invalid", Map.of(), Map.of("enabled", true), Map.of("name", "Original"),
            Map.of("type", "CONTACT_SENSOR"), Map.of("capabilities", List.of("COMMAND", "TELEMETRY")),
            Map.of("name", "Renamed", "connectionString", "other"), Map.of("name", "  "),
            Map.of("name", false), Map.of("capabilities", "COMMAND"), Map.of("capabilities", List.of()),
            Map.of("capabilities", List.of("UNKNOWN")), Map.of("capabilities", List.of("COMMAND", "UNKNOWN")));
    }

    @ParameterizedTest
    @MethodSource("refused")
    void refusedReplacementLeavesTheRunAvailableForARealChange(Object fields) {
        var registry = new DeviceRegistry(List.of());
        var original = new DeviceDescriptor("test", "Original", DeviceType.CONTACT_SENSOR,
            Set.of(DeviceCapability.TELEMETRY, DeviceCapability.COMMAND), "mqtt", "fixture", false, "cabin");
        registry.registerCandidate(original, Map.of());
        registry.applyLifecycleAction("test", DeviceLifecycleAction.ACCEPT);
        var store = mock(JdbcDeviceDiscoveryStore.class);
        when(store.hasCompletedRun("run", "test")).thenReturn(true);
        when(store.markApplied(eq("run"), any())).thenReturn(true);
        var controller = new DeviceDiscoveryController(registry, store,
            mock(DiscoveryServiceClient.class), mock(HomeAssistantAdapter.class));

        var result = controller.applyDiscovery("test", Map.of("mode", "replace", "runId", "run", "fields", fields));
        assertNotNull(result.get("error"));
        assertEquals(original, registry.descriptor("test").orElseThrow());
        assertEquals(DeviceLifecycleState.AVAILABLE, registry.lifecycleState("test"));
        verify(store, never()).markApplied(any(), any());

        var retry = controller.applyDiscovery("test", Map.of("mode", "replace", "runId", "run",
            "fields", Map.of("capabilities", List.of("TELEMETRY"), "location", "home")));
        assertEquals(true, retry.get("changed"));
        var updated = registry.descriptor("test").orElseThrow();
        assertEquals(Set.of(DeviceCapability.TELEMETRY), updated.capabilities());
        assertEquals("home", updated.location());
        assertFalse(updated.enabled());
        verify(store).markApplied(eq("run"), any());
    }
}
