package com.cabin.orchestrator.workflow;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.model.DeviceCapability;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceLifecycleAction;
import com.cabin.orchestrator.devices.model.DeviceType;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.workflow.model.WorkflowAction;
import com.cabin.orchestrator.workflow.model.WorkflowExecution;
import com.cabin.orchestrator.workflow.model.WorkflowRule;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * W-243: a freeze run under a rule with no device filter belongs to every source that is cold, not to whichever
 * reports next. Real Postgres and the real stores; a restart is a new service over the same database.
 */
@Testcontainers
class FreezeRunSourcesTest {

    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    private static final String COLD_TRIGGER = "trigger_freeze_risk_detected";
    private static final String CLEARED_TRIGGER = "trigger_freeze_risk_cleared";
    private static final double COLD = -10;
    private static final double WARM = 10;
    private static final Instant T0 = Instant.parse("2026-12-14T06:00:00Z");

    /** Each notify_critical action publishes once, so this counts actions. */
    private static class Recording extends EventPublisher {
        final List<CabinEvent> published = java.util.Collections.synchronizedList(new ArrayList<>());
        boolean failAfterRecording;
        Runnable duringNext;
        @Override public void publish(CabinEvent event) {
            published.add(event);
            if (duringNext != null) {
                Runnable now = duringNext;
                duringNext = null;
                now.run();
            }
            if (failAfterRecording) throw new IllegalStateException("publish outcome unknown");
        }
    }

    private JdbcTemplate jdbc;
    private JdbcWorkflowRuleStore rules;
    private JdbcWorkflowExecutionStore executions;
    private final Recording notices = new Recording();
    private final DeviceRegistry registry = new DeviceRegistry(List.of());
    private JdbcFreezeSourceStore sources;
    private WorkflowRuleService service;

    @BeforeEach
    void setUp() {
        jdbc = new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        restart();
        jdbc.execute("TRUNCATE TABLE freeze_source_state, freeze_pending_reading, workflow_execution, workflow_action, workflow_rule CASCADE");
        rules.save(rule("freeze", COLD_TRIGGER, null));
    }

    /** New stores and service over the same database, as after a backend restart. */
    private void restart() {
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        rules = new JdbcWorkflowRuleStore(jdbc, mapper);
        executions = new JdbcWorkflowExecutionStore(jdbc, mapper);
        sources = new JdbcFreezeSourceStore(jdbc);
        service = new WorkflowRuleService(rules, executions, registry, new CommandCatalogService(registry), notices,
            sources);
    }

    @Test
    void anotherSourceWarmingDoesNotClearAColdSourcesRun() {
        read("a", COLD, 1);
        read("b", WARM, 2);

        assertThat(active("freeze")).isTrue();
    }

    @Test
    void twoColdSourcesAreOneRunUntilBothAreWarmAcrossARestart() {
        rules.save(rule("warmed", CLEARED_TRIGGER, null));
        read("a", COLD, 1);
        read("b", COLD, 2);
        restart();
        read("a", WARM, 3);

        assertThat(runs("freeze")).hasSize(1);
        assertThat(active("freeze")).as("b is still cold").isTrue();
        assertThat(runs("warmed")).as("nothing has cleared yet").isEmpty();

        read("b", WARM, 4);
        assertThat(active("freeze")).isFalse();
        assertThat(runs("freeze")).hasSize(1);
        assertThat(runs("warmed")).as("the cleared notice fires once").hasSize(1);
    }

    @Test
    void aWarmReadingDeliveredAgainAfterANewerColdOneClearsNothing() {
        read("a", COLD, 1);
        CabinEvent warm = read("a", WARM, 2);
        read("a", COLD, 3);
        service.evaluate(warm);

        assertThat(active("freeze")).isTrue();
    }

    @Test
    void aColdReadingOlderThanTheWarmOneStartsNoRun() {
        read("a", COLD, 1);
        read("a", WARM, 3);
        read("a", COLD, 2);

        assertThat(active("freeze")).isFalse();
        assertThat(runs("freeze")).hasSize(1);
    }

    @Test
    void atTheSameTimeColdWins() {
        read("a", COLD, 1);
        read("a", WARM, 1);

        assertThat(active("freeze")).isTrue();
    }

    // ---- actions, people, caches, upgrades and failures ----

    @Test
    void aColdSourceReplayedAfterAPersonClearsStartsNothingAndAFreshReadingDoes() {
        read("a", COLD, 1);
        CabinEvent suppressed = read("b", COLD, 2);
        assertThat(service.clearByPerson(runs("freeze").getFirst().executionId(), "HUMAN:test")).isTrue();
        service.evaluate(suppressed);
        assertThat(active("freeze")).isFalse();

        read("b", -11, 3);
        assertThat(active("freeze")).isTrue();
        assertThat(notices.published).hasSize(2);
    }

    @Test
    void neitherOfTwoSuppressedReadingsFromOneMomentStartsARunAfterAPersonClears() {
        read("a", COLD, 1);
        CabinEvent first = read("b", COLD, 2);
        CabinEvent second = read("b", COLD, 2);
        restart();
        service.clearByPerson(runs("freeze").getFirst().executionId(), "HUMAN:test");
        for (CabinEvent replay : List.of(first, second, first, second)) {
            service.evaluate(replay);
            restart();
        }

        assertThat(notices.published).hasSize(1);
        assertThat(runs("freeze")).hasSize(1);
        read("b", COLD, 3);
        assertThat(runs("freeze")).hasSize(2);
    }

    @Test
    void aSameTimeColdDuplicateLeavesNothingPending() {
        read("a", COLD, 1);
        read("a", COLD, 1);

        assertThat(jdbc.queryForObject("SELECT count(*) FROM freeze_pending_reading", Integer.class)).isZero();
        read("a", WARM, 2);
        assertThat(active("freeze")).isFalse();
    }

    @Test
    void aColdReadingAtTheSameTimeAsAWarmOneStillCounts() {
        read("a", WARM, 1);
        read("a", COLD, 1);

        assertThat(active("freeze")).isTrue();
    }

    @Test
    void twoEpisodesRunEachActionOncePerTransitionAndABaselineWarmRunsNone() {
        rules.save(rule("warmed", CLEARED_TRIGGER, null));
        read("a", WARM, 1);
        read("b", WARM, 1);
        assertThat(notices.published).isEmpty();

        for (int start : new int[] {2, 10}) {
            read("a", COLD, start);
            read("b", COLD, start + 1);
            read("a", WARM, start + 2);
            read("b", WARM, start + 3);
            read("b", WARM + 1, start + 4);
        }

        assertThat(runs("freeze")).hasSize(2);
        assertThat(runs("warmed")).hasSize(2);
        assertThat(notices.published).hasSize(4);
    }

    @Test
    void aCachedOrRetainedTemperatureIsNotAReadingButUnknownProvenanceIs() {
        read("a", COLD, 1);
        // Cached warm: the message that made this event did not carry a temperature.
        service.evaluate(from(event("a", Map.of("temperature", WARM), 2),
            new CabinEvent.Provenance(1, List.of("linkquality"), false)));
        assertThat(active("freeze")).isTrue();
        service.evaluate(from(event("a", Map.of("temperature", WARM), 3),
            new CabinEvent.Provenance(1, List.of("temperature"), true)));
        assertThat(active("freeze")).isTrue();
        // A producer that says nothing about provenance, and one that received the key, both count.
        service.evaluate(from(event("a", Map.of("temperature", WARM), 4),
            new CabinEvent.Provenance(1, List.of("temperature"), false)));
        assertThat(active("freeze")).isFalse();
    }

    @Test
    void aRunFromBeforeTheUpgradeNeverClearsByItselfAndHoldsTheClearedNotice() {
        rules.save(rule("warmed", CLEARED_TRIGGER, null));
        executions.save(new WorkflowExecution("legacy", "freeze", "old-event", T0, null, null, List.of(), null));
        read("a", COLD, 1);
        read("a", WARM, 2);

        assertThat(active("freeze")).isTrue();
        assertThat(runs("warmed")).isEmpty();

        assertThat(service.clearByPerson("legacy", "HUMAN:test")).isTrue();
        read("a", COLD, 3);
        read("a", WARM, 4);
        assertThat(active("freeze")).isFalse();
        assertThat(runs("warmed")).hasSize(1);
    }

    @Test
    void concurrentColdReadingsRunTheActionOnce() throws Exception {
        var pool = java.util.concurrent.Executors.newFixedThreadPool(8);
        try {
            var start = new java.util.concurrent.CountDownLatch(1);
            var calls = new ArrayList<java.util.concurrent.Future<?>>();
            for (int i = 0; i < 8; i++) {
                CabinEvent cold = event("s" + i, Map.of("temperature", COLD), 1);
                calls.add(pool.submit(() -> {
                    start.await();
                    service.evaluate(cold);
                    return null;
                }));
            }
            start.countDown();
            for (var call : calls) call.get(30, java.util.concurrent.TimeUnit.SECONDS);
        } finally {
            pool.shutdownNow();
        }

        assertThat(runs("freeze")).hasSize(1);
        assertThat(notices.published).hasSize(1);
    }

    @Test
    void aFailedWriteRunsNoActionRecordsNothingAndHoldsClearingUntilThatSourceReports() {
        read("a", COLD, 1);
        service.clearByPerson(runs("freeze").getFirst().executionId(), "HUMAN:test");
        jdbc.execute("ALTER TABLE workflow_execution ADD CONSTRAINT refuse CHECK (cleared_at IS NOT NULL) NOT VALID");
        CabinEvent lost = event("b", Map.of("temperature", COLD), 2);
        try {
            service.evaluate(lost);
        } finally {
            jdbc.execute("ALTER TABLE workflow_execution DROP CONSTRAINT refuse");
        }
        assertThat(notices.published).hasSize(1);
        assertThat(sources.heldSources()).as("b is held though nothing about it was recorded").containsExactly("a", "b");

        read("a", -11, 3);
        read("a", WARM, 4);
        assertThat(active("freeze")).as("b's reading was lost, so it is not known to be warm").isTrue();

        read("b", WARM, 5);
        read("a", WARM + 1, 6);
        assertThat(active("freeze")).isFalse();
    }

    @Test
    void aFailureAfterTheActionNeverRepeatsIt() {
        notices.failAfterRecording = true;
        CabinEvent cold = read("a", COLD, 1);
        notices.failAfterRecording = false;
        service.evaluate(cold);
        read("a", -11, 2);

        assertThat(notices.published).hasSize(1);
        assertThat(runs("freeze")).hasSize(1);
    }

    @Test
    void aClearMadeWhileTheActionsRunIsKeptWhenTheirResultsAreRecorded() {
        notices.duringNext = () -> service.clearByPerson(runs("freeze").getFirst().executionId(), "HUMAN:test");
        read("a", COLD, 1);

        WorkflowExecution run = runs("freeze").getFirst();
        assertThat(run.clearedBy()).isEqualTo("HUMAN:test");
        assertThat(run.actionResults()).allSatisfy(r -> assertThat(r).containsEntry("success", true));
    }

    @Test
    void deviceFilteredAndPersonClearedRulesIgnoreTheOtherSources() {
        rules.save(rule("only-b", COLD_TRIGGER, "b"));
        rules.save(new WorkflowRule("manual", "manual", "cabin", "DEVICE_EVENT", COLD_TRIGGER, null, true,
            "MANUAL_ONLY", null, Instant.now(), "test", List.of()));
        read("a", COLD, 1);
        read("b", COLD, 2);
        read("b", WARM, 3);
        read("a", WARM, 4);

        assertThat(active("only-b")).isFalse();
        assertThat(active("manual")).isTrue();
        assertThat(active("freeze")).isFalse();
    }

    @Test
    void aPersonClearingForgetsAnIgnoredSourceAndKeepsAnUnknownOne() {
        registry.registerCandidate(new DeviceDescriptor("gone", "Gone", DeviceType.TEMPERATURE_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "mqtt", "zigbee2mqtt/gone", true, "cabin"), Map.of());
        read("gone", COLD, 1);
        read("unknown", COLD, 1);
        registry.applyLifecycleAction("gone", DeviceLifecycleAction.IGNORE);

        service.clearByPerson(runs("freeze").getFirst().executionId(), "HUMAN:test");

        assertThat(sources.heldSources()).containsExactly("unknown");
    }

    // ---- a lost cold reading ----

    @Test
    void aRejectedReadingDoesNotResolveALostColdOne() {
        read("a", COLD, 1);
        CabinEvent earlierWarm = read("b", WARM, 2);
        lose("b", 3);
        service.evaluate(earlierWarm);
        service.evaluate(event("b", Map.of("temperature", WARM), 1));
        restart();
        read("a", WARM, 4);

        assertThat(active("freeze")).as("b's cold reading is still unaccounted for").isTrue();
    }

    @Test
    void theLostSourceReportingWarmAfterARestartClearsOnceAndSaysSoOnce() {
        rules.save(rule("warmed", CLEARED_TRIGGER, null));
        read("a", COLD, 1);
        lose("b", 2);
        restart();
        read("a", WARM, 3);
        assertThat(active("freeze")).isTrue();
        assertThat(runs("warmed")).isEmpty();

        read("b", WARM, 4);
        read("b", WARM + 1, 5);
        assertThat(active("freeze")).isFalse();
        assertThat(runs("warmed")).hasSize(1);
    }

    @Test
    void aWarmReadingAtTheSameTimeAsALostColdOneDoesNotResolveIt() {
        rules.save(rule("warmed", CLEARED_TRIGGER, null));
        read("a", COLD, 1);
        lose("b", 3);
        restart();
        read("b", WARM, 3);
        read("a", WARM, 4);

        assertThat(active("freeze")).isTrue();
        assertThat(runs("warmed")).isEmpty();

        read("b", WARM, 5);
        read("b", WARM + 1, 6);
        assertThat(active("freeze")).isFalse();
        assertThat(runs("warmed")).hasSize(1);
    }

    @Test
    void aColdReadingAtTheSameTimeConfirmsALostOne() {
        read("a", COLD, 1);
        lose("b", 3);
        read("b", COLD, 3);
        read("a", WARM, 4);
        assertThat(active("freeze")).isTrue();

        read("b", WARM, 5);
        assertThat(active("freeze")).isFalse();
    }

    @Test
    void anOlderReplayNeverDisplacesTheNewestColdReadingThatCouldNotBeWritten() {
        read("a", COLD, 1);
        read("b", WARM, 3);
        jdbc.execute("ALTER TABLE freeze_pending_reading ADD CONSTRAINT refuse_note CHECK (false) NOT VALID");
        try {
            lose("b", 5);
        } finally {
            jdbc.execute("ALTER TABLE freeze_pending_reading DROP CONSTRAINT refuse_note");
        }
        service.evaluate(event("b", Map.of("temperature", COLD), 2));
        read("a", WARM, 6);
        assertThat(active("freeze")).as("b's newest cold reading is still unaccounted for").isTrue();

        read("b", WARM, 7);
        assertThat(active("freeze")).isFalse();
    }

    // ---- a person's clear ----

    @Test
    void clearingAHistoricalRunAgainChangesNothing() {
        registerAt("gone", "cabin");
        read("gone", COLD, 1);
        String first = runs("freeze").getFirst().executionId();
        service.clearByPerson(first, "HUMAN:first");
        WorkflowExecution receipt = executions.findById(first).orElseThrow();
        read("other", COLD, 2);
        registry.applyLifecycleAction("gone", DeviceLifecycleAction.IGNORE);

        assertThat(service.clearByPerson(first, "HUMAN:second")).isTrue();

        assertThat(sources.heldSources()).containsExactly("gone", "other");
        assertThat(executions.findById(first).orElseThrow()).isEqualTo(receipt);
        assertThat(active("freeze")).isTrue();
    }

    @Test
    void clearingAnotherWorkflowLeavesFreezeStateAlone() {
        registerAt("gone", "cabin");
        read("gone", COLD, 1);
        registry.applyLifecycleAction("gone", DeviceLifecycleAction.IGNORE);
        rules.save(rule("leak", "trigger_water_leak_detected", null));
        executions.save(new WorkflowExecution("leak-run", "leak", "leak-event", T0, null, null, List.of(), null));

        service.clearByPerson("leak-run", "HUMAN:test");

        assertThat(sources.heldSources()).containsExactly("gone");
    }

    @Test
    void aRetiredSourcesEarlierReadingsStayRejected() {
        registerAt("gone", "cabin");
        CabinEvent first = read("gone", COLD, 2);
        registry.applyLifecycleAction("gone", DeviceLifecycleAction.IGNORE);
        service.clearByPerson(runs("freeze").getFirst().executionId(), "HUMAN:test");

        service.evaluate(first);
        service.evaluate(event("gone", Map.of("temperature", COLD), 1));

        assertThat(sources.heldSources()).isEmpty();
        assertThat(active("freeze")).isFalse();
    }

    @Test
    void aRetiredSourcesSameTimeReadingStaysRejected() {
        registerAt("gone", "cabin");
        read("gone", COLD, 2);
        CabinEvent suppressed = read("gone", COLD, 2);
        registry.applyLifecycleAction("gone", DeviceLifecycleAction.IGNORE);
        service.clearByPerson(runs("freeze").getFirst().executionId(), "HUMAN:test");

        service.evaluate(suppressed);

        assertThat(sources.heldSources()).isEmpty();
        assertThat(active("freeze")).isFalse();
    }

    // ---- boundary, locations ----

    @Test
    void twoSourcesClearAtThirtySixFahrenheitAndNotJustBelow() {
        double thirtySix = (36.0 - 32.0) * 5.0 / 9.0;
        read("a", COLD, 1);
        read("b", COLD, 2);
        read("a", thirtySix, 3);
        read("b", thirtySix - 0.01, 4);
        assertThat(active("freeze")).isTrue();

        read("b", thirtySix, 5);
        assertThat(active("freeze")).isFalse();
    }

    @Test
    void aColdSourceAtAnotherLocationHoldsAnUnfilteredRun() {
        registerAt("in-cabin", "cabin");
        registerAt("at-home", "home");
        read("in-cabin", COLD, 1);
        read("at-home", COLD, 2);
        read("in-cabin", WARM, 3);

        // The rule names the cabin, but matching has never looked at location.
        assertThat(active("freeze")).isTrue();
    }

    // ---- controls: true on main and after the repair ----

    @Test
    void controlAReadingWithoutATemperatureClearsNothing() {
        read("a", COLD, 1);
        service.evaluate(event("a", Map.of("humidity", 40), 2));

        assertThat(active("freeze")).isTrue();
    }

    @Test
    void controlTheSameColdReadingTwiceIsOneRun() {
        CabinEvent cold = read("a", COLD, 1);
        service.evaluate(cold);

        assertThat(runs("freeze")).hasSize(1);
    }

    @Test
    void controlADeviceScopedRuleFollowsItsOwnSourceOnly() {
        rules.save(rule("only-a", COLD_TRIGGER, "a"));
        read("a", COLD, 1);
        read("b", COLD, 2);
        read("a", WARM, 3);

        assertThat(active("only-a")).isFalse();
    }

    @Test
    void controlAfterAPersonClearsItTheNextColdReadingStartsANewRun() {
        read("a", COLD, 1);
        WorkflowExecution run = runs("freeze").getFirst();
        executions.save(new WorkflowExecution(run.executionId(), run.workflowId(), run.triggeredByEventId(),
            run.firedAt(), Instant.now(), "HUMAN:test", run.actionResults(), null));
        read("a", -11, 2);

        assertThat(active("freeze")).isTrue();
        assertThat(runs("freeze")).hasSize(2);
    }

    // ---- helpers ----

    private void registerAt(String id, String location) {
        registry.registerCandidate(new DeviceDescriptor(id, id, DeviceType.TEMPERATURE_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "mqtt", "zigbee2mqtt/" + id, true, location), Map.of());
    }

    /** A cold reading whose transaction fails: the run it would start cannot be written. */
    private void lose(String source, int minute) {
        WorkflowExecution current = executions.findActive("freeze").orElseThrow();
        jdbc.update("UPDATE workflow_execution SET cleared_at = now() WHERE execution_id = ?", current.executionId());
        jdbc.execute("ALTER TABLE workflow_execution ADD CONSTRAINT refuse CHECK (cleared_at IS NOT NULL) NOT VALID");
        try {
            read(source, COLD, minute);
        } finally {
            jdbc.execute("ALTER TABLE workflow_execution DROP CONSTRAINT refuse");
            jdbc.update("UPDATE workflow_execution SET cleared_at = NULL WHERE execution_id = ?", current.executionId());
        }
    }

    private boolean active(String workflowId) {
        return executions.findActive(workflowId).isPresent();
    }

    private List<WorkflowExecution> runs(String workflowId) {
        return executions.recentFor(workflowId, 20);
    }

    private CabinEvent read(String source, double celsius, int minute) {
        CabinEvent event = event(source, Map.of("temperature", celsius), minute);
        service.evaluate(event);
        return event;
    }

    private static CabinEvent from(CabinEvent e, CabinEvent.Provenance provenance) {
        return new CabinEvent(e.eventId(), e.sourceDeviceId(), e.eventType(), e.severity(), e.timestamp(), e.payload(),
            provenance);
    }

    private static CabinEvent event(String source, Map<String, Object> payload, int minute) {
        return new CabinEvent(UUID.randomUUID().toString(), source, "TELEMETRY", "INFO",
            T0.plusSeconds(60L * minute), payload);
    }

    private static WorkflowRule rule(String id, String trigger, String deviceId) {
        return new WorkflowRule(id, id, "cabin", "DEVICE_EVENT", trigger, deviceId, true, "AUTO_ON_CLEAR", null,
            Instant.now(), "test",
            List.of(new WorkflowAction(id + "-a1", id, 0, "notify_critical", null, Map.of(), null)));
    }
}
