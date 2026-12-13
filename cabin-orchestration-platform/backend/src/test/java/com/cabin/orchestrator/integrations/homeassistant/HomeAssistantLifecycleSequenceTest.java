package com.cabin.orchestrator.integrations.homeassistant;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.model.DeviceCapability;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceLifecycleAction;
import com.cabin.orchestrator.devices.model.DeviceLifecycleState;
import com.cabin.orchestrator.devices.model.DeviceStatus;
import com.cabin.orchestrator.devices.model.DeviceType;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.presence.PresenceService;
import com.cabin.orchestrator.presence.PresenceSignalRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * W-235 rank 3: one synthetic device through its legal lifecycle transitions, checking three things separately at each
 * step: the recorded state and enabled flag, whether the normal device list (what GET /api/devices returns) carries it,
 * and whether a changed reading is published. Hiding a disabled device on Monitoring is a UI rule and is not tested
 * here.
 */
class HomeAssistantLifecycleSequenceTest {

    private static final String ENTITY = "sensor.synthetic_lifecycle_humidity";
    private static final String ID = "ha-cabin-sensor-synthetic-lifecycle-humidity";
    private static final String PARENT = "z2m-synthetic_parent";

    private static class Recording extends EventPublisher {
        final List<CabinEvent> published = new ArrayList<>();
        @Override public void publish(CabinEvent event) { published.add(event); }
    }

    private HomeAssistantAdapter adapter;
    private DeviceRegistry registry;
    private Recording events;
    private HomeAssistantDiscoveryService discovery;
    private int reading = 40;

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
    void oneDeviceThroughItsLegalTransitions() {
        poll();
        expect(DeviceLifecycleState.CANDIDATE, false, true);
        assertThat(publishedForAChange()).isFalse();
        assertThatThrownBy(() -> act(DeviceLifecycleAction.REVIEW)).isInstanceOf(IllegalStateException.class);

        assertThat(act(DeviceLifecycleAction.ACCEPT)).isTrue();
        expect(DeviceLifecycleState.AVAILABLE, false, true);
        assertThat(publishedForAChange()).isFalse();

        // Saving nothing new neither changes nor assigns it.
        assertThat(registry.saveConfiguration(ID, null, false).changed()).isFalse();
        expect(DeviceLifecycleState.AVAILABLE, false, true);
        assertThat(act(DeviceLifecycleAction.ACCEPT)).isFalse();

        registry.saveConfiguration(ID, "Synthetic humidity", false);
        expect(DeviceLifecycleState.ASSIGNED, false, true);
        assertThat(publishedForAChange()).as("the first poll after assignment is the baseline").isFalse();
        assertThat(publishedForAChange()).as("enabled is not part of publication").isTrue();

        for (boolean enabled : new boolean[] {true, false, true}) {
            registry.saveConfiguration(ID, null, enabled);
            expect(DeviceLifecycleState.ASSIGNED, enabled, true);
            assertThat(publishedForAChange()).isTrue();
        }

        for (DeviceLifecycleAction away : List.of(DeviceLifecycleAction.DEFER, DeviceLifecycleAction.IGNORE)) {
            assertThat(act(away)).isTrue();
            expect(away.targetState(), false, false);
            assertThat(registry.previouslyExposed()).extracting(DeviceStatus::deviceId).contains(ID);
            assertThat(publishedForAChange()).isFalse();
            assertThat(publishedForAChange()).isFalse();
            assertThatThrownBy(() -> registry.saveConfiguration(ID, null, true))
                .isInstanceOf(IllegalStateException.class);

            act(DeviceLifecycleAction.REVIEW);
            expect(DeviceLifecycleState.CANDIDATE, false, true);
            assertThat(publishedForAChange()).isFalse();

            // Enabling a reviewed candidate assigns it in one step; nothing from the gap is replayed.
            registry.saveConfiguration(ID, null, true);
            expect(DeviceLifecycleState.ASSIGNED, true, true);
            assertThat(publishedForAChange()).isFalse();
            assertThat(publishedForAChange()).isTrue();
        }
    }

    @Test
    void aDisabledParentDoesNotDisableOrSilenceItsEnabledService() {
        registry.registerCandidate(new DeviceDescriptor(PARENT, "Synthetic parent", DeviceType.HOME_ASSISTANT_ENTITY,
            Set.of(DeviceCapability.TELEMETRY), "mqtt", "zigbee2mqtt/synthetic_parent", false, "cabin"), Map.of());
        registry.applyLifecycleAction(PARENT, DeviceLifecycleAction.ACCEPT);
        registry.saveConfiguration(PARENT, "Synthetic parent renamed", false);
        poll();
        registry.saveConfiguration(ID, null, true);
        registry.setDiscoveredParent(ID, PARENT);
        assertThat(publishedForAChange()).as("the first poll after assignment is the baseline").isFalse();

        expect(DeviceLifecycleState.ASSIGNED, true, true);
        assertThat(listed(PARENT).attributes()).containsEntry("enabled", false);
        assertThat(listed(ID).attributes()).containsEntry("parentDeviceId", PARENT);
        assertThat(publishedForAChange()).isTrue();

        // Current behaviour, recorded for the list's readers: putting the parent aside does not cascade. The service
        // stays listed, enabled and publishing, and still names a parent that the list no longer carries.
        registry.applyLifecycleAction(PARENT, DeviceLifecycleAction.DEFER);
        assertThat(registry.visible()).extracting(DeviceStatus::deviceId).contains(ID).doesNotContain(PARENT);
        expect(DeviceLifecycleState.ASSIGNED, true, true);
        assertThat(listed(ID).attributes()).containsEntry("parentDeviceId", PARENT);
        assertThat(publishedForAChange()).isTrue();
    }

    private boolean act(DeviceLifecycleAction action) {
        return registry.applyLifecycleAction(ID, action).changed();
    }

    private void poll() {
        when(adapter.discover("cabin")).thenReturn(List.of(new HomeAssistantAdapter.DiscoveredEntity(
            ENTITY, String.valueOf(reading), Map.of("device_class", "humidity", "unit_of_measurement", "%"))));
        discovery.discoverLocation("cabin");
    }

    /**
     * Report a new value. A refused or baseline poll must publish nothing for this device at all, and a publishing
     * poll exactly one event carrying the new value, so a replayed or extra event fails either way.
     */
    private boolean publishedForAChange() {
        int before = events.published.size();
        reading++;
        poll();
        List<CabinEvent> mine = events.published.subList(before, events.published.size()).stream()
            .filter(e -> ID.equals(e.sourceDeviceId())).toList();
        if (mine.isEmpty()) return false;
        assertThat(mine).singleElement()
            .satisfies(e -> assertThat(e.payload()).containsEntry("humidity", (double) reading));
        return true;
    }

    private DeviceStatus listed(String id) {
        return registry.visible().stream().filter(s -> s.deviceId().equals(id)).findFirst().orElseThrow();
    }

    private void expect(DeviceLifecycleState state, boolean enabled, boolean listed) {
        assertThat(registry.lifecycleState(ID)).isEqualTo(state);
        assertThat(registry.descriptor(ID).orElseThrow().enabled()).isEqualTo(enabled);
        assertThat(registry.visible().stream().anyMatch(s -> s.deviceId().equals(ID))).isEqualTo(listed);
        if (listed) {
            assertThat(listed(ID).attributes())
                .containsEntry("deviceLifecycle", state.name()).containsEntry("enabled", enabled);
        }
    }
}
