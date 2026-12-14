package com.cabin.orchestrator.workflow;

import com.cabin.orchestrator.devices.DeviceRegistry;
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
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * W-84: a freeze run under a rule with no device filter belongs to every source that is cold, not to whichever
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

    private static class Recording extends EventPublisher {
        final List<CabinEvent> published = new ArrayList<>();
        @Override public void publish(CabinEvent event) { published.add(event); }
    }

    private JdbcTemplate jdbc;
    private JdbcWorkflowRuleStore rules;
    private JdbcWorkflowExecutionStore executions;
    private final Recording notices = new Recording();
    private WorkflowRuleService service;

    @BeforeEach
    void setUp() {
        jdbc = new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        restart();
        jdbc.execute("TRUNCATE TABLE workflow_execution, workflow_action, workflow_rule CASCADE");
        rules.save(rule("freeze", COLD_TRIGGER, null));
    }

    /** New stores and service over the same database, as after a backend restart. */
    private void restart() {
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        rules = new JdbcWorkflowRuleStore(jdbc, mapper);
        executions = new JdbcWorkflowExecutionStore(jdbc, mapper);
        DeviceRegistry registry = new DeviceRegistry(List.of());
        service = new WorkflowRuleService(rules, executions, registry, new CommandCatalogService(registry), notices);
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

    private static CabinEvent event(String source, Map<String, Object> payload, int minute) {
        return new CabinEvent(UUID.randomUUID().toString(), source, "TELEMETRY", "INFO",
            T0.plusSeconds(60L * minute), payload);
    }

    private static WorkflowRule rule(String id, String trigger, String deviceId) {
        return new WorkflowRule(id, id, "cabin", "DEVICE_EVENT", trigger, deviceId, true, "AUTO_ON_CLEAR", null,
            Instant.now(), "test",
            List.of(new WorkflowAction(id + "-a1", id, 0, "log_event", null, Map.of(), null)));
    }
}
