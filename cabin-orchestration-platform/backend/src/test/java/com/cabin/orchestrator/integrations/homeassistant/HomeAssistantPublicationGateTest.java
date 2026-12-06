package com.cabin.orchestrator.integrations.homeassistant;

import com.cabin.orchestrator.devices.DeviceLifecycleRecord;
import com.cabin.orchestrator.devices.DeviceLifecycleStore;
import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.model.*;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.presence.PresenceService;
import com.cabin.orchestrator.presence.PresenceSignalRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentMatchers;

import java.util.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

/**
 * W-162 (D29 N2): the acceptance fixtures of
 * docs/governance/proposals/2026-12-05-w162-ha-publication-boundary.md. The publisher is the only path from
 * Home Assistant discovery to persistence and workflow evaluation, so "nothing published" is the boundary.
 * Duplicate-measurement fixtures for assigned sensors are in HomeAssistantDiscoveryServiceTest.
 */
class HomeAssistantPublicationGateTest {

    private static final String ENTITY = "sensor.synthetic_reading";
    private static final String ID = "ha-cabin-sensor-synthetic-reading";

    private static class Recorder extends EventPublisher {
        final List<CabinEvent> published = new ArrayList<>();
        @Override public void publish(CabinEvent event) { published.add(event); }
    }

    private static class MemoryStore implements DeviceLifecycleStore {
        final Map<String, DeviceLifecycleRecord> records = new LinkedHashMap<>();
        @Override public Map<String, DeviceLifecycleRecord> loadAll() { return new LinkedHashMap<>(records); }
        @Override public void save(DeviceLifecycleRecord record) { records.put(record.descriptor().deviceId(), record); }
        @Override public void delete(String deviceId) { records.remove(deviceId); }
    }

    private HomeAssistantAdapter adapter;
    private MemoryStore store;
    private DeviceRegistry registry;
    private Recorder publisher;
    private HomeAssistantDiscoveryService service;

    @BeforeEach
    void setUp() {
        adapter = mock(HomeAssistantAdapter.class);
        when(adapter.normalizedState(ArgumentMatchers.anyString())).thenReturn("ONLINE");
        store = new MemoryStore();
        publisher = new Recorder();
        start(new DeviceRegistry(List.of(), store));
    }

    private void start(DeviceRegistry next) {
        registry = next;
        service = new HomeAssistantDiscoveryService(adapter, registry, new PresenceSignalRegistry(),
            mock(PresenceService.class), publisher);
    }

    private static HomeAssistantAdapter.DiscoveredEntity entity(String entityId, String state, String deviceClass) {
        return new HomeAssistantAdapter.DiscoveredEntity(entityId, state,
            Map.of("friendly_name", "Synthetic", "device_class", deviceClass));
    }

    private void poll(String value) {
        poll("cabin", entity(ENTITY, value, "humidity"));
    }

    private void poll(String location, HomeAssistantAdapter.DiscoveredEntity... entities) {
        when(adapter.discover(location)).thenReturn(List.of(entities));
        service.discoverLocation(location);
    }

    private void assign(String id) {
        registry.saveConfiguration(id, null, true);
        assertThat(registry.lifecycleState(id)).isEqualTo(DeviceLifecycleState.ASSIGNED);
    }

    private void assertRefused(String id, DeviceLifecycleState expected) {
        publisher.published.clear();
        poll("41");
        poll("42");
        poll("42");
        assertThat(publisher.published).isEmpty();
        assertThat(registry.lifecycleState(id)).isEqualTo(expected);
        assertThat(registry.get(id).attributes()).containsEntry("value", "42");
    }

    @Test
    void anUnmatchedCandidateRefreshesTheRegistryAndPublishesNothing() {
        assertRefused(ID, DeviceLifecycleState.CANDIDATE);
        assertThat(registry.descriptor(ID).orElseThrow().enabled()).isFalse();
    }

    @Test
    void renamedAssertedParentLinkedAndRestoredCandidatesStayRefused() {
        poll("40");
        registry.saveConfiguration(ID, "Renamed", false);
        registry.registerDescriptor(registry.descriptor(ID).orElseThrow());
        poll("cabin", entity(ENTITY, "40", "humidity"), entity("sensor.synthetic_parent", "1", "temperature"));
        registry.setDiscoveredParent(ID, "ha-cabin-sensor-synthetic-parent");
        assertRefused(ID, DeviceLifecycleState.CANDIDATE);
        start(new DeviceRegistry(List.of(), store));
        assertRefused(ID, DeviceLifecycleState.CANDIDATE);
        assertThat(registry.descriptor(ID).orElseThrow().enabled()).isFalse();
        assertThat(registry.descriptor(ID).orElseThrow().name()).isEqualTo("Renamed");
    }

    @Test
    void aRecognisedTypeIsNotEnrollment() {
        poll("cabin", entity("binary_sensor.synthetic_leak", "off", "moisture"));
        poll("cabin", entity("binary_sensor.synthetic_leak", "on", "moisture"));
        assertThat(registry.get("ha-cabin-binary-sensor-synthetic-leak").type()).isEqualTo(DeviceType.WATER_LEAK_SENSOR);
        assertThat(publisher.published).isEmpty();
    }

    @Test
    void anEnabledCandidateIsStillRefused() {
        store.save(new DeviceLifecycleRecord(new DeviceDescriptor(ID, "Synthetic", DeviceType.HUMIDITY_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "ha_rest", ENTITY, true, "cabin"), DeviceLifecycleState.CANDIDATE, true));
        start(new DeviceRegistry(List.of(), store));
        assertRefused(ID, DeviceLifecycleState.CANDIDATE);
        assertThat(registry.descriptor(ID).orElseThrow().enabled()).isTrue();
    }

    @Test
    void anAssignedDevicePublishesOneEventPerChangeAlsoAfterARestartAndWhileDisabled() {
        poll("40");
        assign(ID);
        poll("40");
        start(new DeviceRegistry(List.of(), store));
        publisher.published.clear();
        poll("40");
        poll("40");
        assertThat(publisher.published).isEmpty();
        poll("41");
        assertThat(publisher.published).singleElement().satisfies(event -> {
            assertThat(event.eventType()).isEqualTo("TELEMETRY");
            assertThat(event.sourceDeviceId()).isEqualTo(ID);
            assertThat(event.payload()).containsEntry("value", "41").containsEntry("haState", "ONLINE");
        });
        registry.saveConfiguration(ID, null, false);
        publisher.published.clear();
        poll("42");
        assertThat(publisher.published).hasSize(1);
    }

    @Test
    void availableDeferredAndIgnoredAreRefused() {
        for (var step : List.of(Map.entry(DeviceLifecycleAction.ACCEPT, DeviceLifecycleState.AVAILABLE),
                Map.entry(DeviceLifecycleAction.DEFER, DeviceLifecycleState.DEFERRED),
                Map.entry(DeviceLifecycleAction.IGNORE, DeviceLifecycleState.IGNORED))) {
            poll("40");
            registry.applyLifecycleAction(ID, step.getKey());
            assertRefused(ID, step.getValue());
        }
    }

    @Test
    void aSourceWithoutARecordIsRefusedDespiteTheAssignedFallback() {
        registry.register(new DeviceStatus("no-record", DeviceType.HUMIDITY_SENSOR, "Synthetic", "ONLINE",
            java.time.Instant.now(), Map.of(), "cabin"));
        assertThat(registry.lifecycleState("no-record")).isEqualTo(DeviceLifecycleState.ASSIGNED);
        assertThat(registry.telemetryAdmission("no-record").recorded()).isEmpty();
        assertThat(registry.telemetryAdmission("never-seen").recorded()).isEmpty();

        DeviceRegistry spy = spy(registry);
        doReturn(new DeviceRegistry.TelemetryAdmission(Optional.empty(), 0)).when(spy).telemetryAdmission(ID);
        start(spy);
        poll("40");
        poll("41");
        assertThat(publisher.published).isEmpty();
    }

    @Test
    void acceptanceStartsAFreshBaselineAndReplaysNothing() {
        poll("40");
        poll("41");
        assign(ID);
        poll("41");
        assertThat(publisher.published).isEmpty();
        poll("42");
        assertThat(publisher.published).hasSize(1);
    }

    @Test
    void leavingAndReturningInvalidatesTheBaseline() {
        poll("40");
        assign(ID);
        poll("40");
        registry.applyLifecycleAction(ID, DeviceLifecycleAction.IGNORE);
        poll("55");
        registry.applyLifecycleAction(ID, DeviceLifecycleAction.REVIEW);
        poll("56");
        registry.applyLifecycleAction(ID, DeviceLifecycleAction.ACCEPT);
        registry.saveConfiguration(ID, null, true);
        poll("57");
        assertThat(publisher.published).isEmpty();
        poll("58");
        assertThat(publisher.published).hasSize(1);
    }

    @Test
    void aRoundTripBetweenTwoPollsAlsoStartsAFreshBaseline() {
        poll("40");
        assign(ID);
        poll("40");
        registry.applyLifecycleAction(ID, DeviceLifecycleAction.IGNORE);
        registry.applyLifecycleAction(ID, DeviceLifecycleAction.REVIEW);
        registry.applyLifecycleAction(ID, DeviceLifecycleAction.ACCEPT);
        registry.saveConfiguration(ID, null, true);
        publisher.published.clear();
        poll("57");
        assertThat(publisher.published).isEmpty();
        // Writes that keep the assignment keep the baseline.
        registry.saveConfiguration(ID, "Renamed", false);
        poll("58");
        assertThat(publisher.published).hasSize(1);
    }

    @Test
    void eligibilityAndBaselinesAreIndependentPerLocation() {
        for (String value : List.of("40", "41")) {
            poll("cabin", entity(ENTITY, value, "humidity"));
            poll("home", entity(ENTITY, value, "humidity"));
        }
        assign("ha-home-sensor-synthetic-reading");
        for (String value : List.of("42", "43")) {
            poll("cabin", entity(ENTITY, value, "humidity"));
            poll("home", entity(ENTITY, value, "humidity"));
        }
        assertThat(publisher.published).extracting(CabinEvent::sourceDeviceId)
            .containsExactly("ha-home-sensor-synthetic-reading");
    }

    @Test
    void theDecisionUsesTheRegistryAtPublicationNotAtDiscovery() {
        poll("40");
        assign(ID);
        poll("40");
        DeviceRegistry spy = spy(registry);
        doAnswer(call -> {
            call.callRealMethod();
            registry.applyLifecycleAction(ID, DeviceLifecycleAction.IGNORE);
            return null;
        }).when(spy).update(ArgumentMatchers.any());
        // Same service state (baseline "40"), a registry that revokes between the update and the publication.
        org.springframework.test.util.ReflectionTestUtils.setField(service, "registry", spy);
        publisher.published.clear();
        poll("41");
        assertThat(publisher.published).isEmpty();
    }
}
