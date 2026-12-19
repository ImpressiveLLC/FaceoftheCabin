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
 * W-117 E15-2: asking why Ask says it does not know gets the reviewed section on how Ask answers. Three narrow
 * phrases only; "know" on its own captures nothing. Offline routing and delivery, no model.
 */
class AskDoesNotKnowRoutingTest {

    private static final String GUIDE = "ai-assistant/user-guide/ask-and-helpdesk.md";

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

    @Test
    void theThreeWordingsDeliverTheCurrentBehaviorSectionWholeToEveryAudience() {
        String section = documents.section(GUIDE, "current-behavior").orElseThrow().text();
        for (String question : List.of("Why does Ask say it doesn't know?",
                "Why does Ask say it doesn\u2019t know?", "Why does Ask say it does not know?")) {
            assertThat(builder.categoryIdsFor(question)).as(question).containsExactly("ask_helpdesk_behavior");
            List<String> admin = contents(question, HouseholdRole.ADMINISTRATOR);
            assertThat(admin).as(question).contains(section);
            for (HouseholdRole role : Arrays.asList(HouseholdRole.ADULT_HOUSEHOLD_MEMBER, HouseholdRole.CHILD, null)) {
                assertThat(contents(question, role)).as(question + " " + role).isEqualTo(admin);
            }
        }
    }

    @Test
    void aQuestionThatAlsoAsksSomethingElseKeepsThatAnswer() {
        for (String other : List.of("I have a water leak. What do I do?", "Is there a leak right now?",
                "Why does my sensor say offline?", "How do I add a new Zigbee sensor?",
                "The disk is almost full, what do I do?")) {
            assertThat(builder.categoryIdsFor(other)).as(other).isNotEmpty();
            for (String wording : List.of("Why does Ask say it doesn't know?", "Why does Ask say it doesn\u2019t know?",
                    "Why does Ask say it does not know?")) {
                for (String question : List.of(wording + " " + other, other + " " + wording)) {
                    assertThat(builder.categoryIdsFor(question)).as(question).isEqualTo(builder.categoryIdsFor(other));
                    for (HouseholdRole role : Arrays.asList(HouseholdRole.ADMINISTRATOR,
                            HouseholdRole.ADULT_HOUSEHOLD_MEMBER, HouseholdRole.CHILD, null)) {
                        assertThat(contents(question, role)).as(question + " " + role).isEqualTo(contents(other, role));
                    }
                }
            }
        }
    }

    @Test
    void notKnowingOnItsOwnAndUnrelatedStatusOrLeakQuestionsAreNotCaptured() {
        for (String question : List.of("Why doesn't the thermostat know the outside temperature?",
                "My wife doesn't know the alarm code.", "The hub does not know about my new sensor.",
                "It says it doesn't know where the leak is.", "Is there a leak right now?",
                "Why does my sensor say offline?", "What does the app say when the freezer is warm?")) {
            assertThat(builder.categoryIdsFor(question)).as(question).doesNotContain("ask_helpdesk_behavior");
        }
    }

    private static List<String> contents(String question, HouseholdRole role) {
        return builder.buildContext(question, role).stream().map(KnowledgeNode::content).toList();
    }
}
