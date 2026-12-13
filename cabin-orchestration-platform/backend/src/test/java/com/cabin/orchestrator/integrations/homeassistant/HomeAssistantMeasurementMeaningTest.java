package com.cabin.orchestrator.integrations.homeassistant;

import com.cabin.orchestrator.workflow.CommandCatalogService;
import com.cabin.orchestrator.devices.DeviceRegistry;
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
 * W-235 characterization: what a temperature difference and an absolute humidity become after Home Assistant
 * discovery, and what a freeze or mold rule then does with them. Synthetic entities, real discovery, registry and rule
 * matching; the rule and execution stores are stood in for, so no database, action or command is exercised.
 *
 * <p>It pins current behaviour, including known defects. Run with {@code -Dw235.desired=true} to assert what should
 * happen instead: the two defect tests then fail and the controls still pass.
 */
class HomeAssistantMeasurementMeaningTest {

    private static final boolean DESIRED = Boolean.getBoolean("w235.desired");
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
    void aTemperatureDifferenceIsReadAsAnAmbientTemperature() {
        String id = "ha-cabin-sensor-synthetic-delta";
        List<CabinEvent> published = publish("sensor.synthetic_delta", "temperature_delta", "°F", "8", "9", id);
        if (DESIRED) {
            assertThat(registry.get(id).attributes()).doesNotContainKey("temperature");
            assertThat(published).allSatisfy(e -> assertThat(e.payload()).doesNotContainKey("temperature"));
        } else {
            // Known defect: a 9 °F difference is converted as if it were 9 °F on the thermometer.
            assertThat((Double) registry.get(id).attributes().get("temperature")).isCloseTo(-12.78, within(0.01));
            assertThat((Double) published.getLast().payload().get("temperature")).isCloseTo(-12.78, within(0.01));
        }
        CabinEvent event = published.getLast();
        assertThat(fires(event, rule(FREEZE, null))).isEqualTo(!DESIRED);
        assertThat(fires(event, rule(FREEZE, id))).isEqualTo(!DESIRED);
        assertThat(fires(event, rule(FREEZE, "ha-cabin-sensor-another"))).isFalse();
    }

    @Test
    void anAbsoluteHumidityIsReadAsRelativeHumidity() {
        String id = "ha-cabin-sensor-synthetic-absolute";
        List<CabinEvent> published = publish("sensor.synthetic_absolute", "absolute_humidity", "g/m³", "7", "8", id);
        if (DESIRED) {
            assertThat(registry.get(id).attributes()).doesNotContainKey("humidity");
        } else {
            // Known defect: 8 g/m³ is stored and published as 8 % relative humidity.
            assertThat(registry.get(id).attributes()).containsEntry("humidity", 8.0);
            assertThat(published.getLast().payload()).containsEntry("humidity", 8.0);
        }
        CabinEvent event = published.getLast();
        // Below the clear threshold: it fires an unscoped "cleared" rule and clears an active unscoped mold rule.
        assertThat(fires(event, rule(MOLD_CLEARED, null))).isEqualTo(!DESIRED);
        assertThat(clears(event, rule(MOLD, null))).isEqualTo(!DESIRED);
        assertThat(clears(event, rule(MOLD, "ha-cabin-sensor-another"))).isFalse();
    }

    @Test
    void anUnassignedCandidateIsStoredButNeverPublishedSoNoRuleSeesIt() {
        for (String state : List.of("8", "9")) {
            report("sensor.synthetic_delta", "temperature_delta", "°F", state);
        }
        assertThat(registry.get("ha-cabin-sensor-synthetic-delta").attributes()).containsKey("temperature");
        assertThat(events.published).isEmpty();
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
        when(adapter.discover("cabin")).thenReturn(List.of(new HomeAssistantAdapter.DiscoveredEntity(
            entityId, state, Map.of("device_class", deviceClass, "unit_of_measurement", unit))));
        discovery.discoverLocation("cabin");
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
        List<WorkflowExecution> saved = new ArrayList<>();
        org.mockito.Mockito.doAnswer(call -> saved.add(call.getArgument(0))).when(executions).save(any());
        new WorkflowRuleService(rules, executions, registry, new CommandCatalogService(registry), new Recording())
            .evaluate(event);
        return saved;
    }
}
