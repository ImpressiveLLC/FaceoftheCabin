package com.cabin.orchestrator.integrations.homeassistant;

import com.cabin.orchestrator.devices.DeviceHealthMonitor;
import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceStatus;
import com.cabin.orchestrator.devices.model.DeviceType;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.presence.PresenceService;
import com.cabin.orchestrator.presence.PresenceSignalRegistry;
import com.cabin.orchestrator.workflow.JdbcWorkflowRuleStore;
import com.cabin.orchestrator.workflow.WorkflowRuleService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class HomeAssistantReportEvidenceTest {
    private static final String URL = "http://ha.invalid/api/states";
    private static final String ENTITY = "sensor.fixture";
    private static final String ID = "ha-cabin-sensor-fixture";
    private static final String REPORT = "2024-03-12T12:30:45.123456-05:00";
    private static final DeviceDescriptor DEVICE = new DeviceDescriptor(ID, "Fixture",
        DeviceType.HOME_ASSISTANT_ENTITY, Set.of(), "ha_rest", ENTITY, true, "cabin");

    private final HomeAssistantAdapter adapter = new HomeAssistantAdapter() {
        @Override public Map<String, String> deviceIdsByEntity(String location) { return Map.of(); }
        @Override public Map<String, String> zigbeeAddressesByEntity(String location) { return Map.of(); }
    };
    private final DeviceRegistry registry = new DeviceRegistry(List.of(adapter));
    private final List<CabinEvent> published = new ArrayList<>();
    private final HomeAssistantDiscoveryService discovery = new HomeAssistantDiscoveryService(
        adapter, registry, new PresenceSignalRegistry(), mock(PresenceService.class), new EventPublisher() {
            @Override public void publish(CabinEvent event) { published.add(event); }
        });

    @BeforeEach void setup() {
        ReflectionTestUtils.setField(adapter, "cabinHaUrl", "http://ha.invalid");
        ReflectionTestUtils.setField(adapter, "cabinHaToken", "fixture");
        registry.registerConfiguredDevice(DEVICE);
    }

    private String entity(String report) {
        return """
            {"entity_id":"sensor.fixture","state":"52","attributes":{"device_class":"battery"},
             "last_changed":"2022-01-01T00:00:00Z","last_updated":"2023-01-01T00:00:00Z",
             "last_reported":"%s"}
            """.formatted(report);
    }

    private MockRestServiceServer response(boolean bulk, String body) {
        var server = MockRestServiceServer.bindTo((RestTemplate) ReflectionTestUtils.getField(adapter, "rest")).build();
        server.expect(requestTo(bulk ? URL : URL + "/" + ENTITY))
            .andRespond(withSuccess(bulk ? "[" + body + "]" : body, MediaType.APPLICATION_JSON));
        return server;
    }

    private DeviceStatus poll(boolean bulk, String body) {
        var server = response(bulk, body);
        Instant start = Instant.now();
        DeviceStatus status;
        if (bulk) {
            discovery.discoverLocation("cabin");
            status = registry.get(ID);
        } else {
            status = registry.activeFetch(ID).orElseThrow();
        }
        Instant end = Instant.now();
        server.verify();
        assertFalse(status.lastSeen().isBefore(start) || status.lastSeen().isAfter(end));
        return status;
    }

    @Test void identicalReadingMayHaveANewerHaReportButNeverUsesThePollAsEvidence() throws Exception {
        for (boolean bulk : List.of(false, true)) {
            var first = poll(bulk, entity(REPORT));
            assertEquals(Instant.parse("2024-03-12T17:30:45.123456Z"), first.haLastReportedAt());
            assertEquals(first.haLastReportedAt(), poll(bulk, entity(REPORT)).haLastReportedAt());
            var next = poll(bulk, entity("2025-01-01T00:00:00Z"));
            assertEquals(Instant.parse("2025-01-01T00:00:00Z"), next.haLastReportedAt());
            assertFalse(next.attributes().containsKey("haLastReportedAt"));
            var json = new ObjectMapper().findAndRegisterModules().valueToTree(next);
            assertFalse(json.has("haLastReportedAt"));
            assertFalse(json.has("haEntityReport"));
        }
        assertTrue(published.isEmpty());
    }

    @Test void activeRecoveryForwardsReportWithoutChangingCheckinClassification() {
        var monitor = new DeviceHealthMonitor(registry, null);
        for (String report : List.of(REPORT, "invalid")) {
            var old = poll(true, entity(REPORT));
            registry.update(new DeviceStatus(ID, old.type(), old.name(), old.state(), Instant.EPOCH,
                old.attributes(), old.location(), old.haEntityReport()));
            var server = response(false, entity(report));
            Instant start = Instant.now();
            monitor.checkHealth();
            server.verify();
            DeviceStatus current = registry.get(ID);
            assertFalse(current.lastSeen().isBefore(start));
            assertEquals("ON_SCHEDULE", monitor.getCheckinStatuses().get(ID).name());
            assertEquals(REPORT.equals(report) ? Instant.parse(REPORT) : null, current.haLastReportedAt());
        }
        assertTrue(published.isEmpty());
    }

    @ParameterizedTest
    @ValueSource(strings = {"missing", "null", "numeric", "invalid", "future", "noOffset", "badDate",
        "unavailable", "unknown", "empty", "restored", "restoredAttribute", "restoredTop", "spoof",
        "missingState", "nullState", "badAttributes", "shortTime", "emptyFraction"})
    void absentOrUntrustedEvidenceClearsAfterAValidPoll(String fault) {
        String valid = entity(REPORT);
        String missing = valid.replace(",\n \"last_reported\":\"" + REPORT + "\"", "");
        assertFalse(missing.contains("last_reported"));
        String bad = switch (fault) {
            case "missing" -> missing;
            case "null" -> valid.replace("\"" + REPORT + "\"", "null");
            case "numeric" -> valid.replace("\"" + REPORT + "\"", "1234");
            case "invalid" -> entity("not a timestamp");
            case "future" -> entity("2999-01-01T00:00:00Z");
            case "noOffset" -> entity("2020-01-01T00:00:00");
            case "badDate" -> entity("2024-02-30T00:00:00Z");
            case "shortTime" -> entity("2024-03-12T12:30Z");
            case "emptyFraction" -> entity("2024-03-12T12:30:45.Z");
            case "missingState" -> valid.replace("\"state\":\"52\",", "");
            case "nullState" -> valid.replace("\"52\"", "null");
            case "badAttributes" -> valid.replace("{\"device_class\":\"battery\"}", "null");
            case "restoredAttribute" -> valid.replace("\"battery\"", "\"battery\",\"restored\":true");
            case "restoredTop" -> valid.replace("\"52\"", "\"52\",\"restored\":true");
            case "spoof" -> missing.replace("\"battery\"", "\"battery\",\"haEntityReport\":{},\"haLastReportedAt\":\"" + REPORT
                + "\",\"last_reported\":\"" + REPORT + "\"");
            default -> valid.replace("\"52\"", fault.equals("empty") ? "\"\"" : "\"" + fault + "\"");
        };
        for (boolean bulk : List.of(false, true)) {
            assertNotNull(poll(bulk, valid).haLastReportedAt());
            var observed = poll(bulk, bad);
            assertNull(observed.haLastReportedAt());
            if (fault.equals("spoof")) {
                assertEquals(REPORT, observed.attributes().get("haLastReportedAt"));
                assertEquals(Map.of(), observed.attributes().get("haEntityReport"));
                assertEquals(REPORT, observed.attributes().get("last_reported"));
            }
            assertEquals(Instant.parse(REPORT), poll(bulk, valid).haLastReportedAt());
        }
    }

    @Test void assigningANativeParentInTheSamePollKeepsOnlyTheHaEntityReport() {
        registry.registerCandidate(new DeviceDescriptor("z2m-fixture", "fixture", DeviceType.POWER_METER,
            Set.of(), "mqtt", "zigbee2mqtt/fixture", false, "cabin"), Map.of());
        var status = poll(true, entity(REPORT));
        assertEquals("z2m-fixture", status.attributes().get("parentDeviceId"));
        assertEquals(Instant.parse(REPORT), status.haLastReportedAt());
        assertNull(registry.get("z2m-fixture").haLastReportedAt());
    }

    @Test void replacingTheBindingDoesNotTransferThePreviousReport() {
        var old = poll(true, entity(REPORT));
        assertNotNull(old.haLastReportedAt());
        registry.registerConfiguredDevice(new DeviceDescriptor(ID, "Other", DEVICE.type(),
            Set.of(), "ha_rest", "sensor.other", true, "cabin"));
        assertNull(registry.get(ID).haLastReportedAt());
        registry.update(old); // old fetch completed after reassignment
        assertNull(registry.get(ID).haLastReportedAt());
    }

    @Test void mismatchedSingleEntityCannotSupplyReportTime() {
        assertNull(poll(false, entity(REPORT).replace(ENTITY, "sensor.other")).haLastReportedAt());
    }

    @Test void sameEntityIdInAnotherLocationCannotInheritTheReport() {
        var cabin = poll(true, entity(REPORT));
        assertNotNull(cabin.haLastReportedAt());
        registry.registerConfiguredDevice(new DeviceDescriptor(ID, DEVICE.name(), DEVICE.type(),
            Set.of(), "ha_rest", ENTITY, true, "home"));
        registry.update(cabin);
        assertNull(registry.get(ID).haLastReportedAt());
    }

    @Test void oldStatusCannotRestoreEvidenceAfterANewerUnknown() {
        var old = poll(true, entity(REPORT));
        var newer = poll(true, entity("invalid"));
        assertNull(newer.haLastReportedAt());
        registry.update(new DeviceStatus(ID, old.type(), old.name(), old.state(), newer.lastSeen().minusSeconds(1),
            old.attributes(), old.location(), old.haEntityReport()));
        assertNull(registry.get(ID).haLastReportedAt());
    }

    @Test void trustedEnvelopeWinsOverNestedAliases() {
        String body = entity(REPORT).replace("\"battery\"", "\"battery\",\"haLastReported\":\"fake\","
            + "\"last_reported\":\"2020-01-01T00:00:00Z\",\"restored\":false");
        for (boolean bulk : List.of(false, true)) {
            var observed = poll(bulk, body);
            assertEquals(Instant.parse(REPORT), observed.haLastReportedAt());
            assertEquals("fake", observed.attributes().get("haLastReported"));
            assertEquals("2020-01-01T00:00:00Z", observed.attributes().get("last_reported"));
            var json = new ObjectMapper().findAndRegisterModules().valueToTree(observed);
            assertEquals("fake", json.path("attributes").path("haLastReported").asText());
            assertFalse(json.has("haEntityReport"));
        }
    }

    @Test void nestedAttributeChangesRetainExistingWorkflowInputButCannotSupplyEvidence() {
        var body = entity("invalid").replace("\"battery\"", "\"battery\",\"last_reported\":\"raw A\"");
        poll(true, body);
        var status = poll(true, body.replace("raw A", "raw B"));
        assertNull(status.haLastReportedAt());
        assertEquals("raw B", status.attributes().get("last_reported"));
        assertEquals(1, published.size());
        assertEquals("raw B", published.getFirst().payload().get("last_reported"));
        var rules = mock(JdbcWorkflowRuleStore.class);
        new WorkflowRuleService(rules, null, registry, null, null).evaluate(published.getFirst());
        verify(rules).findByTrigger("trigger_ha_entity_state_changed", ID);
        verifyNoMoreInteractions(rules);
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void requestStartedBeforeANewerUnknownCannotRestoreEvidenceEvenIfItFinishesLast(boolean bulk) {
        var server = MockRestServiceServer.bindTo((RestTemplate) ReflectionTestUtils.getField(adapter, "rest")).build();
        server.expect(requestTo(bulk ? URL : URL + "/" + ENTITY)).andRespond(request -> {
            assertNull(poll(true, entity("invalid")).haLastReportedAt());
            String old = entity(REPORT);
            return withSuccess(bulk ? "[" + old + "]" : old, MediaType.APPLICATION_JSON).createResponse(request);
        });
        if (bulk) discovery.discoverLocation("cabin");
        else registry.update(registry.activeFetch(ID).orElseThrow());
        server.verify();
        assertNull(registry.get(ID).haLastReportedAt());
        assertTrue(published.isEmpty());
        assertEquals(Instant.parse(REPORT), poll(true, entity(REPORT)).haLastReportedAt());
    }

    @Test void anOmittedEntityLeavesOnlyThePriorHistoricalStatus() {
        var initial = poll(true, entity(REPORT));
        var server = response(true, "");
        discovery.discoverLocation("cabin");
        server.verify();
        assertEquals(initial.lastSeen(), registry.get(ID).lastSeen());
        assertEquals(initial.haLastReportedAt(), registry.get(ID).haLastReportedAt());
        assertTrue(published.isEmpty());
    }

    @Test void delayedResponsesCannotRollBackThePollOrderOrDateMixedState() {
        var first = poll(false, entity(REPORT));
        var second = poll(false, entity("2025-01-01T00:00:00Z"));
        var newest = poll(true, entity("2026-01-01T00:00:00Z"));
        assertNotNull(newest.haLastReportedAt());
        for (var delayed : List.of(first, second)) {
            // A late application can have a more recent hub timestamp than the winning request.
            registry.update(new DeviceStatus(ID, delayed.type(), delayed.name(), delayed.state(), Instant.now(),
                delayed.attributes(), delayed.location(), delayed.haEntityReport()));
            assertNull(registry.get(ID).haLastReportedAt());
        }
        assertEquals(Instant.parse(REPORT), poll(true, entity(REPORT)).haLastReportedAt());
    }

    @Test void lastSeenIsHubPollTimeAndReportOnlyChangesDoNotPublish() throws Exception {
        for (boolean bulk : List.of(false, true)) {
            var first = poll(bulk, entity(REPORT));
            var later = poll(bulk, entity("2025-01-01T00:00:00Z"));
            assertEquals(first.attributes(), later.attributes());
            var invalid = poll(bulk, entity("invalid"));
            assertEquals(first.attributes(), invalid.attributes());
            assertFalse(new ObjectMapper().findAndRegisterModules().writeValueAsString(first).contains("2024-03-12"));
        }
        assertTrue(published.isEmpty());
        poll(true, entity(REPORT).replace("\"52\"", "\"53\""));
        assertEquals(1, published.size());
        assertEquals("53", published.getFirst().payload().get("value"));
        assertTrue(java.util.Collections.disjoint(published.getFirst().payload().keySet(),
            Set.of("last_reported", "last_changed", "last_updated", "haLastReportedAt", "haEntityReport")));
        assertFalse(published.getFirst().payload().toString().contains("2024-03-12"));
    }
}
