package com.cabin.orchestrator.integrations.homeassistant;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.model.DeviceType;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.presence.PresenceService;
import com.cabin.orchestrator.presence.PresenceSignalRegistry;
import com.cabin.orchestrator.workflow.CommandCatalogService;
import com.cabin.orchestrator.workflow.InMemoryFreezeSources;
import com.cabin.orchestrator.workflow.JdbcWorkflowExecutionStore;
import com.cabin.orchestrator.workflow.JdbcWorkflowRuleStore;
import com.cabin.orchestrator.workflow.WorkflowRuleService;
import com.cabin.orchestrator.workflow.model.WorkflowAction;
import com.cabin.orchestrator.workflow.model.WorkflowExecution;
import com.cabin.orchestrator.workflow.model.WorkflowRule;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * W-84: what the platform does today with a derived channel that declares the temperature class, and with a freeze
 * rule that watches every temperature source.
 *
 * <p>As in the W-235 contract, each observation states what happens today and what is wanted. Where they differ the
 * case is a known defect. The assertions are on today, so a repair has to change them on purpose. "Wanted" is a
 * proposal and is not asserted against the platform. Entities are synthetic; real discovery, registry, lifecycle and
 * rule matching are used, with in-memory rule and execution stores.
 */
class W84AmbientCharacterizationTest {

    private static final String FREEZE = "trigger_freeze_risk_detected";
    private static final String COLD = "-10";
    private static final String MILD = "5";
    private static final String WARM = "10";

    private static final String A = "sensor.synthetic_a";
    private static final String B = "sensor.synthetic_b";
    private static final String DERIVED = "sensor.synthetic_derived";

    private static class Recording extends EventPublisher {
        final List<CabinEvent> published = new ArrayList<>();
        @Override public void publish(CabinEvent event) { published.add(event); }
    }

    private HomeAssistantAdapter adapter;
    private DeviceRegistry registry;
    private Recording events;
    private HomeAssistantDiscoveryService discovery;
    private final List<WorkflowRule> rules = new ArrayList<>();
    private final Map<String, WorkflowExecution> runs = new LinkedHashMap<>();
    private final Set<String> tracked = new HashSet<>();
    private WorkflowRuleService workflows;

    @BeforeEach
    void setUp() {
        adapter = mock(HomeAssistantAdapter.class);
        registry = new DeviceRegistry(List.of());
        events = new Recording();
        discovery = new HomeAssistantDiscoveryService(adapter, registry, new PresenceSignalRegistry(),
            mock(PresenceService.class), events);
        when(adapter.normalizedState(anyString())).thenReturn("ONLINE");

        JdbcWorkflowRuleStore ruleStore = mock(JdbcWorkflowRuleStore.class);
        when(ruleStore.loadAll()).thenAnswer(call -> List.copyOf(rules));
        when(ruleStore.findByTrigger(anyString(), any())).thenCallRealMethod();
        JdbcWorkflowExecutionStore executions = mock(JdbcWorkflowExecutionStore.class);
        doAnswer(call -> {
            WorkflowExecution run = call.getArgument(0);
            runs.put(run.executionId(), run);
            return null;
        }).when(executions).save(any());
        when(executions.findActive(anyString())).thenAnswer(call -> active(call.getArgument(0)));
        doAnswer(call -> tracked.add(call.getArgument(0))).when(executions).markTracked(anyString());
        when(executions.isTracked(anyString())).thenAnswer(call -> tracked.contains(call.<String>getArgument(0)));
        when(executions.findById(anyString())).thenAnswer(call -> Optional.ofNullable(runs.get(call.<String>getArgument(0))));
        workflows = new WorkflowRuleService(ruleStore, executions, registry, new CommandCatalogService(registry),
            new Recording(), new InMemoryFreezeSources());
    }

    // ---- candidate and assigned ----

    @Test
    void aDerivedChannelWithTheTemperatureClassIsStoredAsTemperatureWhileStillACandidate() {
        poll(DERIVED, COLD);
        poll(DERIVED, "-11");

        observe("stored under temperature", registry.get(id(DERIVED)).attributes().containsKey("temperature"),
            true, false);
        observe("typed as a temperature sensor", registry.get(id(DERIVED)).type() == DeviceType.TEMPERATURE_SENSOR,
            true, false);
        // The assignment gate holds: nothing is published, so no history and no rule.
        observe("publishes telemetry", !events.published.isEmpty(), false, false);
    }

    @Test
    void onceAssignedItPublishesAsTemperatureAndStartsAFreezeRun() {
        unfiltered("any");
        join(DERIVED);
        CabinEvent reading = read(DERIVED, COLD);

        observe("payload carries temperature", reading.payload().containsKey("temperature"), true, false);
        observe("a freeze run is active", active("any").isPresent(), true, false);
    }

    @Test
    void controlARealTemperatureSourceStartsAndClearsItsRun() {
        unfiltered("any");
        join(A);
        read(A, COLD);
        observe("a freeze run is active", active("any").isPresent(), true, true);
        read(A, WARM);
        observe("a freeze run is active after it warms", active("any").isPresent(), false, false);
    }

    @Test
    void controlTheExcludedDewPointAtItsOwnSiteStartsNoRun() {
        String excluded = "sensor.box_3_dew_point_derived_sht45";
        unfiltered("any");
        join(excluded);
        CabinEvent reading = read(excluded, COLD);

        observe("payload carries temperature", reading.payload().containsKey("temperature"), false, false);
        observe("a freeze run is active", active("any").isPresent(), false, false);
    }

    // ---- a rule with no device filter, two sources ----

    @Test
    void anotherWarmSensorDoesNotClearARunStartedByAColdOne() {
        unfiltered("any");
        join(A);
        join(B);
        read(A, COLD);
        read(B, WARM);

        observe("the run is still active while the first source is cold", active("any").isPresent(), true, true);
    }

    @Test
    void aWarmDerivedChannelDoesNotClearARunStartedByAColdSensor() {
        unfiltered("any");
        join(A);
        join(DERIVED);
        read(A, COLD);
        read(DERIVED, WARM);

        observe("the run is still active while the sensor is cold", active("any").isPresent(), true, true);
    }

    @Test
    void aSecondColdSourceHoldsTheOneRunAfterTheFirstWarms() {
        unfiltered("any");
        join(A);
        join(B);
        CabinEvent first = read(A, COLD);
        read(B, COLD);
        observe("runs recorded for two cold sources", runs.size(), 1, 1);
        assertThat(runs.values()).allSatisfy(run -> assertThat(run.triggeredByEventId()).isEqualTo(first.eventId()));

        read(A, WARM);
        observe("a run is active while the second source is cold", active("any").isPresent(), true, true);

        // An unchanged reading publishes nothing and the earlier run is simply retained.
        int before = events.published.size();
        poll(B, COLD);
        evaluateFrom(before);
        observe("an unchanged cold poll keeps the run", active("any").isPresent(), true, true);

        read(B, WARM);
        observe("a run is active once every source is warm", active("any").isPresent(), false, false);
        observe("runs recorded for the whole episode", runs.size(), 1, 1);
    }

    // ---- control: rules scoped to one device ----

    @Test
    void controlRulesScopedToADeviceKeepEachSourcesOwnRun() {
        rules.add(freezeRule("only-a", id(A)));
        rules.add(freezeRule("only-b", id(B)));
        join(A);
        join(B);
        read(A, COLD);
        read(B, COLD);
        observe("each cold source has a run", active("only-a").isPresent() && active("only-b").isPresent(),
            true, true);

        read(A, WARM);
        observe("the warmed source's run is cleared", active("only-a").isEmpty(), true, true);
        observe("the still cold source's run is active", active("only-b").isPresent(), true, true);
    }

    // ---- helpers ----

    /** Today's behaviour is asserted; wanted differs from it exactly where the case is a known defect. */
    private static <T> void observe(String what, T observed, T today, T wanted) {
        assertThat(observed).as("%s: today %s, wanted %s%s", what, today, wanted,
            today.equals(wanted) ? "" : " (known defect)").isEqualTo(today);
    }

    private static String id(String entityId) {
        return "ha-cabin-" + entityId.replace('.', '-').replace('_', '-');
    }

    private void poll(String entityId, String state) {
        when(adapter.discover("cabin")).thenReturn(List.of(new HomeAssistantAdapter.DiscoveredEntity(
            entityId, state, Map.of("device_class", "temperature", "unit_of_measurement", "°C"))));
        discovery.discoverLocation("cabin");
    }

    /** Discover, assign and take the unpublished baseline poll. */
    private void join(String entityId) {
        poll(entityId, MILD);
        registry.saveConfiguration(id(entityId), null, true);
        poll(entityId, MILD);
    }

    /** A changed reading: what it published goes through the real rule service. */
    private CabinEvent read(String entityId, String state) {
        int before = events.published.size();
        // Real polls are seconds apart. Back to back here they can share a clock tick, and equal times keep cold.
        Instant earlier = before == 0 ? Instant.MIN : events.published.getLast().timestamp();
        while (!Instant.now().isAfter(earlier)) Thread.onSpinWait();
        poll(entityId, state);
        assertThat(events.published).hasSize(before + 1);
        evaluateFrom(before);
        return events.published.getLast();
    }

    private void evaluateFrom(int index) {
        List.copyOf(events.published.subList(index, events.published.size())).forEach(workflows::evaluate);
    }

    private Optional<WorkflowExecution> active(String workflowId) {
        return runs.values().stream()
            .filter(run -> run.workflowId().equals(workflowId) && run.clearedAt() == null)
            .findFirst();
    }

    private void unfiltered(String workflowId) {
        rules.add(freezeRule(workflowId, null));
    }

    private static WorkflowRule freezeRule(String workflowId, String deviceId) {
        return new WorkflowRule(workflowId, "Synthetic freeze notice", "cabin", "DEVICE_EVENT", FREEZE, deviceId, true,
            "AUTO_ON_CLEAR", null, Instant.now(), "test",
            List.of(new WorkflowAction(workflowId + "-a1", workflowId, 0, "notify_info", null, Map.of(), null)));
    }
}
