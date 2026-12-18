package com.cabin.orchestrator.api;

import com.cabin.orchestrator.devices.*;
import com.cabin.orchestrator.devices.model.*;
import com.cabin.orchestrator.integrations.discovery.DiscoveryServiceClient;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executor;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

@Testcontainers
class ColdDiscoveryLookupTest {
    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");
    private final JdbcTemplate jdbc = new JdbcTemplate(new SimpleDriverDataSource(
        new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
    private final JdbcDeviceLifecycleStore lifecycle = new JdbcDeviceLifecycleStore(jdbc, new ObjectMapper());
    private final JdbcDeviceRepository metadata = new JdbcDeviceRepository(jdbc);
    private final DiscoveryServiceClient client = mock(DiscoveryServiceClient.class);
    private static final String SOURCE = "Zigbee2MQTT bridge/devices";
    private static final Map<String, Object> PAIR = Map.of("discoveredFrom", SOURCE, "vendor", "Acme", "model", "M1");

    private DeviceRegistry restart() {
        return new DeviceRegistry(List.of(), lifecycle, metadata);
    }

    private DeviceDescriptor device(String id, String topic) {
        return new DeviceDescriptor(id, "Private display", DeviceType.TEMPERATURE_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "mqtt", topic, false, "cabin");
    }

    private DeviceRegistry accept(String id, Map<String, Object> observation) {
        DeviceRegistry registry = restart();
        registry.registerCandidate(device(id, "fixture/" + id), observation);
        registry.applyLifecycleAction(id, DeviceLifecycleAction.ACCEPT);
        return restart();
    }

    private DeviceDiscoveryController controller(DeviceRegistry registry) {
        var controller = new DeviceDiscoveryController(registry, mock(JdbcDeviceDiscoveryStore.class),
            client, mock(HomeAssistantAdapter.class));
        ReflectionTestUtils.setField(controller, "discoveryExecutor", (Executor) Runnable::run);
        return controller;
    }

    private void checkBoth(DeviceRegistry registry, String id) {
        registry.dismissDiscoverySuggestion(id);
        var before = registry.get(id).attributes();
        var controller = controller(registry);
        controller.haLookup(new DeviceDiscoveryController.HaLookupRequest(null, null, id));
        verify(client).haLookup("Acme", "M1");
        var result = controller.runDiscovery(id);
        verify(client).runDiscovery(eq((String) result.get("runId")), argThat(d -> id.equals(d.deviceId())
                && d.name().isEmpty() && d.connectionString().isEmpty() && d.location().isEmpty()),
            eq(Map.of("vendor", "Acme", "model", "M1", "description", "", "identitySource", "stored")));
        assertEquals(before, registry.get(id).attributes());
        assertFalse(before.containsKey("vendor"));
        assertFalse(before.containsKey("model"));
        assertFalse(before.containsKey("_z2mLookupV1"));
    }

    @Test void acceptedObservationIsPrivateAndSurvivesRestartAndRename() {
        var registry = accept("z2m-own", PAIR);
        registry.saveConfiguration("z2m-own", "Private room", true);
        assertFalse(lifecycle.loadAll().get("z2m-own").extraAttributes().containsKey("_z2mLookupV1"));
        checkBoth(restart(), "z2m-own");
    }

    @Test void coldWireBodyHasNoTopicNameProofOrStatus() {
        var registry = accept("z2m-wire", PAIR);
        var realClient = new DiscoveryServiceClient();
        ReflectionTestUtils.setField(realClient, "discoveryUrl", "http://fixture.test");
        var server = MockRestServiceServer.bindTo((RestTemplate) ReflectionTestUtils.getField(realClient, "rest")).build();
        server.expect(content().json("""
            {"vendor":"Acme","model":"M1","description":"","protocolAdapter":"mqtt","connectionString":"",
             "deviceType":"TEMPERATURE_SENSOR","capabilities":["TELEMETRY"],
             "discoveryAttributes":{"vendor":"Acme","model":"M1","description":"","identitySource":"stored"}}
            """, true)).andRespond(withSuccess());
        var controller = new DeviceDiscoveryController(registry, mock(JdbcDeviceDiscoveryStore.class),
            realClient, mock(HomeAssistantAdapter.class));
        ReflectionTestUtils.setField(controller, "discoveryExecutor", (Executor) Runnable::run);
        controller.runDiscovery("z2m-wire");
        server.verify();
    }

    @Test void coldParentOnlyWithinHomeAssistantWalk() {
        var registry = accept("z2m-parent", PAIR);
        registry.registerCandidate(new DeviceDescriptor("child", "Private display", DeviceType.TEMPERATURE_SENSOR,
            Set.of(), "ha_rest", "sensor.fixture", false, "cabin"), Map.of("discoveredFrom", "Home Assistant",
            "parentDeviceId", "z2m-parent", "description", "Private room Battery"));
        checkBoth(registry, "child");
        registry.registerCandidate(device("other", "fixture/other"), Map.of("parentDeviceId", "z2m-parent"));
        controller(registry).haLookup(new DeviceDiscoveryController.HaLookupRequest(null, null, "other"));
        verify(client).haLookup("", "");
    }

    @Test void coldWalkStopsAtFiveParents() {
        var registry = accept("z2m-limit", PAIR);
        String parent = "z2m-limit";
        for (int hop = 1; hop <= 6; hop++) {
            String id = "service-" + hop;
            registry.registerCandidate(device(id, "fixture/" + id), Map.of("discoveredFrom", "Home Assistant",
                "parentDeviceId", parent, "description", "Private room"));
            parent = id;
        }
        checkBoth(registry, "service-5");
        var controller = controller(registry);
        controller.haLookup(new DeviceDiscoveryController.HaLookupRequest(null, null, "service-6"));
        verify(client).haLookup("", "");
        controller.runDiscovery("service-6");
        verify(client).runDiscovery(anyString(), any(), argThat(a -> "".equals(a.get("description"))
            && !a.containsKey("vendor") && !a.containsKey("model")));
    }

    @Test void liveEvenPartialAncestorWinsBeforeColdPair() {
        var registry = accept("z2m-bridge", PAIR);
        registry.registerCandidate(device("live", "fixture/live"), Map.of("model", "M2"));
        registry.saveConfiguration("z2m-bridge", "Bridge", true, Map.of("parentDeviceId", "live"));
        registry.registerCandidate(device("service", "fixture/service"), Map.of("discoveredFrom", "Home Assistant",
            "parentDeviceId", "z2m-bridge"));
        var controller = controller(registry);
        controller.haLookup(new DeviceDiscoveryController.HaLookupRequest(null, null, "service"));
        verify(client).haLookup("", "M2");
        controller.runDiscovery("service");
        verify(client).runDiscovery(anyString(), any(), argThat(a -> "M2".equals(a.get("model"))
            && "".equals(a.get("vendor")) && !a.containsKey("identitySource")));
    }

    @Test void changedColumnUnprovenRowsAndConflictingAliasesCannotSupplyAPair() {
        var registry = accept("z2m-mixed", PAIR);
        jdbc.update("UPDATE device SET manufacturer = 'Other' WHERE device_id = 'z2m-mixed'");
        assertTrue(registry.acceptedLookupPair("z2m-mixed").isEmpty());
        assertTrue(accept("z2m-legacy", Map.of("vendor", "Acme", "model", "M1")).acceptedLookupPair("z2m-legacy").isEmpty());
        assertTrue(accept("z2m-alias", Map.of("discoveredFrom", SOURCE, "vendor", "Acme", "manufacturer", "Other",
            "model", "M1")).acceptedLookupPair("z2m-alias").isEmpty());
        assertTrue(accept("z2m-long", Map.of("discoveredFrom", SOURCE, "vendor", "Acme", "model", "x".repeat(257)))
            .acceptedLookupPair("z2m-long").isEmpty());
    }

    @Test void partialLiveObservationAndReplacementDoNotReusePriorFields() {
        var registry = restart();
        String id = "z2m-replaced";
        registry.registerCandidate(device(id, "fixture/old"), PAIR);
        registry.registerCandidate(device(id, "fixture/new"), Map.of("discoveredFrom", SOURCE, "model", "M2"));
        var controller = controller(registry);
        controller.haLookup(new DeviceDiscoveryController.HaLookupRequest(null, null, id));
        verify(client).haLookup("", "M2");
        DeviceStatus delayed = registry.get(id);
        registry.registerConfiguredDevice(device(id, "fixture/third"));
        registry.update(delayed);
        controller.haLookup(new DeviceDiscoveryController.HaLookupRequest(null, null, id));
        verify(client).haLookup("", "");
        assertTrue(restart().acceptedLookupPair(id).isEmpty());
    }

    @Test void endpointReplacementAndPartialRediscoveryRevokeProofAcrossRestarts() {
        var registry = accept("z2m-move", PAIR);
        registry.registerConfiguredDevice(device("z2m-move", "fixture/new"));
        assertTrue(restart().acceptedLookupPair("z2m-move").isEmpty());
        registry.registerConfiguredDevice(device("z2m-move", "fixture/z2m-move"));
        assertTrue(restart().acceptedLookupPair("z2m-move").isEmpty());
        registry = accept("z2m-partial", PAIR);
        registry.registerCandidate(device("z2m-partial", "fixture/z2m-partial"), Map.of("discoveredFrom", SOURCE, "model", "M1"));
        assertTrue(restart().acceptedLookupPair("z2m-partial").isEmpty());
        registry = accept("z2m-passive", PAIR);
        registry.registerCandidate(device("z2m-passive", "fixture/new"), PAIR);
        assertTrue(restart().acceptedLookupPair("z2m-passive").isEmpty());
    }

    @Test void disabledRenameBeforeAcceptancePreservesTheObservedPair() {
        var registry = restart();
        String id = "z2m-rename-before";
        registry.registerCandidate(device(id, "fixture/rename"), PAIR);
        registry.saveConfiguration(id, "Renamed", false);
        assertEquals(DeviceLifecycleState.CANDIDATE, registry.lifecycleState(id));
        assertTrue(registry.acceptedLookupPair(id).isEmpty());
        registry.applyLifecycleAction(id, DeviceLifecycleAction.ACCEPT);
        checkBoth(restart(), id);
    }

    private void checkFieldRemoval(String id, DeviceDescriptor replacement) {
        var registry = restart();
        var descriptor = device(id, "fixture/first");
        registry.registerCandidate(descriptor, Map.of("discoveredFrom", SOURCE,
            "vendorReportedFields", List.of("old_field"), "vendor", "Old", "model", "M0"));
        var delayed = registry.get(id);
        assertTrue(delayed.attributes().containsKey("vendorReportedFields"));
        if (replacement != null) registry.registerConfiguredDevice(replacement);
        else registry.registerCandidate(descriptor, PAIR);
        assertFalse(registry.get(id).attributes().containsKey("vendorReportedFields"));
        registry.update(delayed);
        var after = registry.get(id).attributes();
        assertFalse(after.containsKey("vendorReportedFields"));
        if (replacement != null) {
            assertFalse(after.containsKey("vendor"));
            assertFalse(after.containsKey("model"));
        } else {
            assertEquals("Acme", after.get("vendor"));
            assertEquals("M1", after.get("model"));
        }
    }

    @Test void bridgeRepublishClearsPreviousFields() {
        checkFieldRemoval("z2m-fields-republish", null);
    }

    @Test void explicitReplacementClearsPreviousFields() {
        String id = "z2m-fields-replace";
        checkFieldRemoval(id, device(id, "fixture/next"));
    }

    @Test void changingAdaptersRejectsDelayedZigbeeEvidence() {
        String id = "z2m-fields-adapter";
        checkFieldRemoval(id, new DeviceDescriptor(id, "Replacement", DeviceType.TEMPERATURE_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "http_poll", "http://fixture.invalid", false, "cabin"));
    }

    @Test void bridgeCannotRetakeAManuallyReplacedAdapter() {
        String id = "z2m-bridge-replay";
        var registry = accept(id, PAIR);
        var replacement = new DeviceDescriptor(id, "Replacement", DeviceType.TEMPERATURE_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "http_poll", "http://fixture.invalid", true, "cabin");
        registry.registerConfiguredDevice(replacement);
        registry.registerCandidate(device(id, "fixture/" + id), PAIR);
        assertEquals(replacement, registry.descriptor(id).orElseThrow());
        assertFalse(registry.get(id).attributes().containsKey("vendor"));
        assertTrue(registry.acceptedLookupPair(id).isEmpty());
        assertTrue(restart().acceptedLookupPair(id).isEmpty());
    }
}
