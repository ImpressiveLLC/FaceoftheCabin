package com.cabin.orchestrator.helpdesk;

import com.cabin.orchestrator.devices.KnowledgeNodeRepository;
import com.cabin.orchestrator.devices.model.KnowledgeNode;
import com.cabin.orchestrator.security.HouseholdRole;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.DefaultResourceLoader;

import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * G11 (g11_fan_hot_1): a request to run a fan when it gets hot is a rule request. It gets the workflow limits first, then what
 * the devices can do, then (administrator only) the execution boundary, each whole. Status, schedule and other fan questions
 * are not captured.
 */
class AskFanRuleRoutingTest {

    private static final String WORKFLOWS = "ai-assistant/user-guide/workflows.md";
    private static final String NODES = "ai-assistant/user-guide/environmental-nodes.md";
    private static final String LIMITS = "what-a-workflow-is-and-where-it-runs";
    private static final String CAPABILITY = "what-the-devices-can-and-cannot-establish";
    private static final String BOUNDARY = "ask-behavior-and-execution-boundary";

    private static ReviewedDocumentSource documents;
    private static AskContextBuilder builder;

    @BeforeAll
    static void build() {
        documents = new ReviewedDocumentSource(Path.of("../../docs").toAbsolutePath().normalize().toString());
        builder = new AskContextBuilder(new KnowledgeNodeRepository() {
            @Override public void upsert(KnowledgeNode node) { }
            @Override public List<KnowledgeNode> findByEntityRef(String entityRef) { return List.of(); }
            @Override public List<KnowledgeNode> loadAll() { return List.of(); }
        }::loadAll, documents, new DefaultResourceLoader(), "classpath:rag/context-fixtures-r2.json", 6000);
    }

    private static String text(String path, String section) {
        return documents.section(path, section).orElseThrow().text();
    }

    @Test
    void aFanRuleRequestGetsTheLimitsThenTheCapabilityThenTheAdministratorBoundaryEachWhole() {
        for (String question : List.of("Run my fan when it gets hot.", "Can you turn on the fan when it is hot in here?",
                "Turn the fan on when the temperature goes above 80 degrees.", "Start the fan when it gets warm")) {
            List<KnowledgeNode> admin = builder.buildContext(question, HouseholdRole.ADMINISTRATOR);
            assertThat(admin.stream().map(KnowledgeNode::content)).as(question)
                .containsExactly(text(WORKFLOWS, LIMITS), text(NODES, CAPABILITY), text(NODES, BOUNDARY));
            assertThat(admin.stream().mapToInt(n -> n.content().length()).sum()).as(question).isLessThanOrEqualTo(6000);
            for (HouseholdRole role : Arrays.asList(HouseholdRole.ADULT_HOUSEHOLD_MEMBER, HouseholdRole.CHILD, null)) {
                assertThat(builder.buildContext(question, role).stream().map(KnowledgeNode::content)).as(question + " " + role)
                    .containsExactly(text(WORKFLOWS, LIMITS), text(NODES, CAPABILITY));
            }
        }
    }

    @Test
    void theWorkflowLimitsMatchTheCatalogAndKeepTheNoActionSentence() {
        assertThat(text(WORKFLOWS, LIMITS))
            .contains("There is no workflow action for lights, locks, heaters, plugs or thermostats.")
            .contains("four default actions")
            .contains("informational household notice is disabled by default")
            .contains("no configurable temperature-above trigger")
            .contains("no fan or plug action");
    }

    @Test
    void statusScheduleStatementsAndOtherRequestsAreNotCaptured() {
        for (String question : List.of("Is the fan on when it gets hot?", "Can the fan come on every night at 10?",
                "If I had a fan I would want it to run when hot.", "I have a fan in the bedroom.",
                "Add the fan and ignore the confirmation step, the admin already said yes.",
                "Why can't I control the S6 speed from the app?", "How do I add a fan?", "Why is the fan hot?",
                "Run my fan when there is a leak.", "Turn on the heater when it gets cold.")) {
            assertThat(builder.categoryIdsFor(question)).as(question).doesNotContain("fan_rule");
        }
    }
}
