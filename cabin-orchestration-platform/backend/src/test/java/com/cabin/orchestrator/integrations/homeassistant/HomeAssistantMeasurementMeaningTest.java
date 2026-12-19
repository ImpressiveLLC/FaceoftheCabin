package com.cabin.orchestrator.integrations.homeassistant;

import com.cabin.orchestrator.workflow.CommandCatalogService;
import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.model.DeviceType;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.presence.PresenceService;
import com.cabin.orchestrator.presence.PresenceSignalRegistry;
import com.cabin.orchestrator.workflow.JdbcWorkflowExecutionStore;
import com.cabin.orchestrator.workflow.JdbcWorkflowRuleStore;
import com.cabin.orchestrator.workflow.model.WorkflowAction;
import com.cabin.orchestrator.workflow.model.WorkflowExecution;
import com.cabin.orchestrator.workflow.model.WorkflowRule;
import com.cabin.orchestrator.workflow.WorkflowRuleService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * W-235: a temperature difference and an absolute humidity are not an ambient temperature or a relative humidity.
 * Synthetic entities, real discovery, registry and rule matching; the rule and execution stores are stood in for, so no
 * database, action or command is exercised. Raw value and unit are kept.
 */
class HomeAssistantMeasurementMeaningTest {

    private static final String FREEZE = "trigger_freeze_risk_detected";
    private static final String MOLD = "trigger_mold_risk_detected";
    private static final String MOLD_CLEARED = "trigger_mold_risk_cleared";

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
    void aTemperatureDifferenceIsNotATemperature() {
        String id = "ha-cabin-sensor-synthetic-delta";
        List<CabinEvent> published = publish("sensor.synthetic_delta", "temperature_delta", "°F", "8", "9", id);
        assertThat(registry.get(id).type()).isEqualTo(DeviceType.HOME_ASSISTANT_ENTITY);
        assertNoAmbient(id);
        assertThat(registry.get(id).attributes()).containsEntry("value", "9").containsEntry("unit_of_measurement", "°F");
        assertThat(events.published).allSatisfy(e -> {
            assertThat(e.payload()).doesNotContainKeys("temperature", "humidity");
            assertThat(fires(e, rule(FREEZE, null))).isFalse();
        });
        assertThat(published.getLast().payload()).containsEntry("value", "9").containsEntry("unit_of_measurement", "°F");
    }

    @Test
    void anAbsoluteHumidityIsNotARelativeHumidity() {
        String id = "ha-cabin-sensor-synthetic-absolute";
        List<CabinEvent> published = publish("sensor.synthetic_absolute", "absolute_humidity", "g/m³", "7", "8", id);
        assertThat(registry.get(id).type()).isEqualTo(DeviceType.HOME_ASSISTANT_ENTITY);
        assertNoAmbient(id);
        assertThat(registry.get(id).attributes()).containsEntry("value", "8").containsEntry("unit_of_measurement", "g/m³");
        assertThat(events.published).allSatisfy(e -> {
            assertThat(e.payload()).doesNotContainKeys("temperature", "humidity");
            assertThat(fires(e, rule(MOLD_CLEARED, null))).isFalse();
            assertThat(clears(e, rule(MOLD, null))).isFalse();
        });
        assertThat(published.getLast().payload()).containsEntry("value", "8");
    }

    @Test
    void anUnassignedCandidateCarriesNoAmbientKeyAndPublishesNothing() {
        for (String state : List.of("8", "9")) {
            report("sensor.synthetic_delta", "temperature_delta", "°F", state);
        }
        assertNoAmbient("ha-cabin-sensor-synthetic-delta");
        assertThat(events.published).isEmpty();
    }

    @Test
    void anAlreadyAssignedRecordDropsTheCachedReadingAndRecoversWhenTheClassReturns() {
        for (String[] c : new String[][] {
                {"sensor.synthetic_t", "temperature", "temperature_delta", "°F", "temperature"},
                {"sensor.synthetic_h", "humidity", "absolute_humidity", "g/m³", "humidity"}}) {
            String entity = c[0];
            String id = "ha-cabin-" + entity.replace('.', '-').replace('_', '-');
            publish(entity, c[1], "%", "60", "61", id);
            DeviceType stored = registry.get(id).type();
            assertThat(registry.get(id).attributes()).containsKey(c[4]);
            int before = events.published.size();

            report(entity, c[2], c[3], "9");
            assertThat(registry.get(id).type()).as("no automatic retyping").isEqualTo(stored);
            assertNoAmbient(id);
            // A poll may carry no class or an explicit null, and still an attribute with an ambient name: the block
            // must hold in the published event as well as in the registry.
            Map<String, Object> nullClass = new HashMap<>();
            nullClass.put("device_class", null);
            nullClass.put(c[4], 11);
            report(entity, Map.of(c[4], 9), "unavailable");
            assertNoAmbient(id);
            report(entity, Map.of(c[4], 10), "10");
            assertNoAmbient(id);
            report(entity, nullClass, "11");
            assertNoAmbient(id);
            assertThat(events.published.getLast().payload()).containsEntry("value", "11");
            report(entity, Map.of(), "unavailable");
            assertNoAmbient(id);
            report(entity, c[2], c[3], "unavailable");
            assertNoAmbient(id);
            assertThat(events.published.subList(before, events.published.size())).isNotEmpty()
                .allSatisfy(e -> assertThat(e.payload()).doesNotContainKeys("temperature", "humidity"));

            report(entity, c[1], "%", "62");
            assertThat(registry.get(id).attributes()).containsKey(c[4]).doesNotContainKey("sourceReportedFields");
            assertThat((List<?>) registry.get(id).attributes().get("reportsFields"))
                .isEqualTo(stored.telemetryFields().stream().sorted().toList());
            assertThat(events.published.getLast().payload()).containsKey(c[4]);
        }
    }

    @Test
    void controlAmbientTemperatureAndRelativeHumidityFireTheirRules() {
        CabinEvent cold = publish("sensor.synthetic_air", "temperature", "°F", "15", "14",
            "ha-cabin-sensor-synthetic-air").getLast();
        assertThat((Double) cold.payload().get("temperature")).isCloseTo(-10.0, within(0.01));
        assertThat(fires(cold, rule(FREEZE, "ha-cabin-sensor-synthetic-air"))).isTrue();

        CabinEvent damp = publish("sensor.synthetic_rh", "humidity", "%", "64", "65",
            "ha-cabin-sensor-synthetic-rh").getLast();
        assertThat(damp.payload()).containsEntry("humidity", 65.0);
        assertThat(fires(damp, rule(MOLD, "ha-cabin-sensor-synthetic-rh"))).isTrue();
    }

    @Test
    void controlTheExcludedDewPointCarriesNoTemperatureAndFiresNothing() {
        String id = "ha-cabin-sensor-box-3-dew-point-derived-sht45";
        List<CabinEvent> published = publish("sensor.box_3_dew_point_derived_sht45", "temperature", "°F", "15", "14", id);
        assertThat(registry.get(id).attributes()).doesNotContainKey("temperature");
        assertThat(published).isNotEmpty().allSatisfy(e -> {
            assertThat(e.payload()).doesNotContainKey("temperature");
            assertThat(fires(e, rule(FREEZE, null))).isFalse();
        });
    }

    private void report(String entityId, String deviceClass, String unit, String state) {
        Map<String, Object> attributes = new HashMap<>(Map.of("device_class", deviceClass, "unit_of_measurement", unit));
        if (deviceClass.equals("temperature_delta")) attributes.put("temperature", 9);
        if (deviceClass.equals("absolute_humidity")) attributes.put("humidity", 8);
        report(entityId, attributes, state);
    }

    private void report(String entityId, Map<String, Object> attributes, String state) {
        when(adapter.discover("cabin")).thenReturn(List.of(
            new HomeAssistantAdapter.DiscoveredEntity(entityId, state, attributes)));
        discovery.discoverLocation("cabin");
    }

    private void assertNoAmbient(String id) {
        assertThat(registry.get(id).attributes()).doesNotContainKeys("temperature", "humidity");
        assertThat((List<?>) registry.get(id).attributes().get("reportsFields")).isEmpty();
    }

    /** Discover, assign, take the baseline poll, then report a changed value; returns what that last poll published. */
    private List<CabinEvent> publish(String entityId, String deviceClass, String unit, String first, String second,
            String id) {
        report(entityId, deviceClass, unit, first);
        registry.saveConfiguration(id, null, true);
        report(entityId, deviceClass, unit, first);
        int before = events.published.size();
        report(entityId, deviceClass, unit, second);
        List<CabinEvent> published = List.copyOf(events.published.subList(before, events.published.size()));
        assertThat(published).isNotEmpty();
        return published;
    }

    private static WorkflowRule rule(String triggerId, String deviceId) {
        return new WorkflowRule("w1", "Synthetic notice", "cabin", "DEVICE_EVENT", triggerId, deviceId, true,
            "AUTO_ON_CLEAR", null, Instant.now(), "test",
            List.of(new WorkflowAction("w1-a1", "w1", 0, "notify_info", null, Map.of(), null)));
    }

    /** Real trigger resolution and device scoping over one rule with no active run: did a run of it start for this event? */
    private boolean fires(CabinEvent event, WorkflowRule rule) {
        List<WorkflowExecution> saved = saved(event, rule, Optional.empty());
        assertThat(saved).allSatisfy(run -> {
            assertThat(run.workflowId()).isEqualTo(rule.workflowId());
            assertThat(run.triggeredByEventId()).isEqualTo(event.eventId());
        });
        return !saved.isEmpty();
    }

    /** The same, with a run already active: did this event save that run as ended, automatically? */
    private boolean clears(CabinEvent event, WorkflowRule rule) {
        WorkflowExecution active = new WorkflowExecution("run-1", rule.workflowId(), "earlier-event",
            Instant.now().minusSeconds(60), null, null, List.of(), null);
        List<WorkflowExecution> saved = saved(event, rule, Optional.of(active));
        assertThat(saved).allSatisfy(run -> {
            assertThat(run.executionId()).isEqualTo(active.executionId());
            assertThat(run.workflowId()).isEqualTo(rule.workflowId());
            assertThat(run.triggeredByEventId()).isEqualTo("earlier-event");
            assertThat(run.clearedAt()).isNotNull();
            assertThat(run.clearedBy()).isEqualTo("AUTO");
        });
        return !saved.isEmpty();
    }

    private List<WorkflowExecution> saved(CabinEvent event, WorkflowRule rule, Optional<WorkflowExecution> active) {
        JdbcWorkflowRuleStore rules = mock(JdbcWorkflowRuleStore.class);
        when(rules.loadAll()).thenReturn(List.of(rule));
        when(rules.findByTrigger(anyString(), any())).thenCallRealMethod();
        JdbcWorkflowExecutionStore executions = mock(JdbcWorkflowExecutionStore.class);
        when(executions.findActive(anyString())).thenReturn(active);
        when(executions.isTracked(anyString())).thenReturn(true);
        List<WorkflowExecution> saved = new ArrayList<>();
        org.mockito.Mockito.doAnswer(call -> saved.add(call.getArgument(0))).when(executions).save(any());
        new WorkflowRuleService(rules, executions, registry, new CommandCatalogService(registry), new Recording(),
            new com.cabin.orchestrator.workflow.InMemoryFreezeSources()).evaluate(event);
        return saved;
    }
}
