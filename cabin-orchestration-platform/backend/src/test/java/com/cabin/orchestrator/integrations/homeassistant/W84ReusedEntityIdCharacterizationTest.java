package com.cabin.orchestrator.integrations.homeassistant;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.model.DeviceLifecycleState;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.presence.PresenceService;
import com.cabin.orchestrator.presence.PresenceSignalRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * W-84: a different physical device that takes over an assigned entity id. Characterization only, on synthetic
 * entities with real discovery, registry and lifecycle. Today is asserted; the wanted behaviour is named beside it.
 */
class W84ReusedEntityIdCharacterizationTest {

    private static final String ENTITY = "sensor.synthetic_reused";
    private static final String ID = "ha-cabin-sensor-synthetic-reused";

    private static class Recording extends EventPublisher {
        final List<CabinEvent> published = new ArrayList<>();
        @Override public void publish(CabinEvent event) { published.add(event); }
    }

    private HomeAssistantAdapter adapter;
    private DeviceRegistry registry;
    private Recording events;
    private HomeAssistantDiscoveryService discovery;

    @BeforeEach
    void setUp() {
        adapter = mock(HomeAssistantAdapter.class);
        registry = new DeviceRegistry(List.of());
        events = new Recording();
        discovery = new HomeAssistantDiscoveryService(adapter, registry, new PresenceSignalRegistry(),
            mock(PresenceService.class), events);
        when(adapter.normalizedState(anyString())).thenReturn("ONLINE");
    }

    @Test
    void anotherDeviceUnderTheSameEntityIdInheritsTheAssignmentAndPublishes() {
        poll("device-one", "5");
        registry.saveConfiguration(ID, "Saved name", true);
        poll("device-one", "5");

        poll("device-two", "-10");

        // Today: same record, still assigned, the saved name kept, the new device's reading published under it.
        // Wanted: a changed device is flagged and nothing is inherited until a person confirms (known defect).
        assertThat(registry.lifecycleState(ID)).isEqualTo(DeviceLifecycleState.ASSIGNED);
        assertThat(registry.get(ID).name()).isEqualTo("Saved name");
        assertThat(events.published).hasSize(1);
        assertThat(events.published.getFirst().sourceDeviceId()).isEqualTo(ID);
        assertThat(events.published.getFirst().payload()).containsEntry("temperature", -10.0);
        // The earlier device id is overwritten, so the record no longer shows that anything changed.
        assertThat(registry.get(ID).attributes()).containsEntry("haDeviceId", "device-two");
    }

    private void poll(String haDeviceId, String state) {
        when(adapter.deviceIdsByEntity("cabin")).thenReturn(Map.of(ENTITY, haDeviceId));
        when(adapter.discover("cabin")).thenReturn(List.of(new HomeAssistantAdapter.DiscoveredEntity(
            ENTITY, state, Map.of("device_class", "temperature", "unit_of_measurement", "°C"))));
        discovery.discoverLocation("cabin");
    }
}
