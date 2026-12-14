package com.cabin.orchestrator.integrations.homeassistant;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.presence.PresenceService;
import com.cabin.orchestrator.presence.PresenceSignalRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * W-84: which identity keeps a derived temperature out of the ambient key, and what slips past it. Offline and
 * characterization only. The one excluded identity is the one already in the code; every other entity is synthetic,
 * and no live mapping is assumed.
 *
 * <p>As in {@link W84AmbientCharacterizationTest}, each observation states what happens today and what is wanted.
 * Where they differ the case is a known defect, and a repair has to change the assertion on purpose. The dew point
 * with the excluded identity at its own site, a stored reading being cleared, and the same identity's stored value at
 * another site are covered in {@code HomeAssistantDiscoveryServiceTest} and {@code HomeAssistantMeasurementMeaningTest}.
 */
class W84IdentityContractTest {

    private static final String EXCLUDED = "sensor.box_3_dew_point_derived_sht45";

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
    void aNewDisplayNameDoesNotUndoTheExclusion() {
        join("cabin", EXCLUDED, "Dew point");
        CabinEvent reading = read("cabin", EXCLUDED, "Basement air", "-10");

        observe("publishes as ambient temperature", ambient(reading), false, false);
    }

    @Test
    void aNewEntityIdPublishesNothingUntilAssignedAndThenPublishesAsTemperature() {
        String renamed = "sensor.synthetic_renamed_dew_point";
        join("cabin", EXCLUDED, "Dew point");
        int before = events.published.size();
        poll("cabin", renamed, "Dew point", "-10");
        poll("cabin", renamed, "Dew point", "-11");
        observe("publishes while still a candidate", events.published.size() > before, false, false);

        registry.saveConfiguration(id("cabin", renamed), null, true);
        poll("cabin", renamed, "Dew point", "-11");
        CabinEvent reading = read("cabin", renamed, "Dew point", "-12");

        observe("publishes as ambient temperature", ambient(reading), true, false);
    }

    @Test
    void anUnlistedDerivedChannelPublishesAsTemperature() {
        String unlisted = "sensor.synthetic_other_box_dew_point";
        join("cabin", unlisted, "Other box dew point");

        observe("publishes as ambient temperature",
            ambient(read("cabin", unlisted, "Other box dew point", "-10")), true, false);
    }

    @Test
    void theExclusionDoesNotReachAnotherSite() {
        join("home", EXCLUDED, "Dew point");

        // Nothing shows the other site's entity is the same source, so its identity is not borrowed.
        observe("publishes as ambient temperature", ambient(read("home", EXCLUDED, "Dew point", "-10")), true, true);
    }

    @Test
    void controlAnAmbientSensorWithDewPointInItsNameStaysAmbient() {
        // A rule that matched names or suffixes would take this real sensor's reading away.
        String ambientSensor = "sensor.synthetic_dew_point_room_sht45";
        join("cabin", ambientSensor, "Dew point room");

        observe("publishes as ambient temperature",
            ambient(read("cabin", ambientSensor, "Dew point room", "-10")), true, true);
    }

    // ---- helpers ----

    /** Today's behaviour is asserted; wanted differs from it exactly where the case is a known defect. */
    private static void observe(String what, boolean observed, boolean today, boolean wanted) {
        assertThat(observed).as("%s: today %s, wanted %s%s", what, today, wanted,
            today == wanted ? "" : " (known defect)").isEqualTo(today);
    }

    private static boolean ambient(CabinEvent event) {
        return event.payload().containsKey("temperature");
    }

    private static String id(String site, String entityId) {
        return "ha-" + site + "-" + entityId.replace('.', '-').replace('_', '-');
    }

    private void poll(String site, String entityId, String name, String state) {
        Map<String, Object> attributes = new HashMap<>(Map.of(
            "device_class", "temperature", "unit_of_measurement", "°C", "friendly_name", name));
        when(adapter.discover(site)).thenReturn(List.of(
            new HomeAssistantAdapter.DiscoveredEntity(entityId, state, attributes)));
        discovery.discoverLocation(site);
    }

    /** Discover, assign and take the unpublished baseline poll. */
    private void join(String site, String entityId, String name) {
        poll(site, entityId, name, "5");
        registry.saveConfiguration(id(site, entityId), null, true);
        poll(site, entityId, name, "5");
    }

    private CabinEvent read(String site, String entityId, String name, String state) {
        int before = events.published.size();
        poll(site, entityId, name, state);
        assertThat(events.published).hasSize(before + 1);
        return events.published.getLast();
    }
}
