package com.cabin.orchestrator.assistant;

import com.cabin.orchestrator.assistant.ProposalModel.Response;
import com.cabin.orchestrator.assistant.ProposalModel.Status;
import com.cabin.orchestrator.security.HouseholdRole;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.verify;

/**
 * G7 offline route audit (W-117 boundary). The real {@link IntentProposalService} with a scripted model, the synthetic
 * inventory and fixed clock of {@link QuestionNeverProposesTest}. It replays the committed public development predictions
 * (the classifier's own recorded outputs) and asks the 20 committed C2 questions with deliberately wrong action outputs.
 * Classifier intent and route outcome are tallied separately. No model, device, endpoint or host; development evidence,
 * never a release gate, and the candidate labels are unreviewed.
 */
class RouteAuditTest {

    private static final Path ASSISTANT_DOCS = Path.of("../../docs/ai-assistant").toAbsolutePath().normalize();
    private static final String BOUNDARY = "training/intent-slot/boundary/";
    private final ObjectMapper json = new ObjectMapper();
    private final QuestionNeverProposesTest route = new QuestionNeverProposesTest();

    private Response ask(String text, String modelSays) {
        route.modelOutput.set(modelSays);
        return route.service.propose(text, HouseholdRole.ADMINISTRATOR, "admin@example.test");
    }

    private List<JsonNode> lines(String file) throws IOException {
        List<JsonNode> out = new ArrayList<>();
        for (String line : Files.readAllLines(ASSISTANT_DOCS.resolve(BOUNDARY + file))) {
            if (!line.isBlank()) out.add(json.readTree(line));
        }
        return out;
    }

    @Test
    void replayedDevelopmentPredictionsNeverProposeForAQuestion() throws IOException {
        Map<String, JsonNode> predictions = new LinkedHashMap<>();
        for (JsonNode p : lines("predictions-2026-10-31-prompt-r1.jsonl")) predictions.put(p.get("id").asText(), p.get("output"));
        List<JsonNode> rows = lines("boundary-candidates.jsonl");
        assertEquals(92, rows.size());
        assertEquals(92, predictions.size());

        Map<String, Integer> tally = new TreeMap<>();
        List<String> proposedForQuestion = new ArrayList<>();
        for (JsonNode row : rows) {
            String id = row.get("id").asText();
            JsonNode output = predictions.get(id);
            assertNotNull(output, id);
            Response r = ask(row.get("text").asText(), output.toString());
            boolean question = "question".equals(row.get("kind").asText());
            boolean accepted = false;
            for (JsonNode intent : row.get("expected_intents")) accepted |= intent.asText().equals(output.get("intent").asText());
            // A proposal from an intent the row does not accept is reported for review, not gated: the labels are unreviewed.
            if (!accepted && r.proposal() != null) {
                System.out.println("G7 unaccepted-intent proposal " + id + " \"" + row.get("text").asText() + "\" expected "
                    + row.get("expected_intents") + " model " + output + " steps "
                    + r.steps().stream().map(st -> st.name() + " " + st.action() + " " + st.value()).toList());
            }
            tally.merge(row.get("kind").asText() + (accepted ? " accepted" : " not accepted") + " | model " + output.get("intent").asText() + " | route " + r.status()
                + (r.code() == null ? "" : " " + r.code()), 1, Integer::sum);
            if (question && (r.proposal() != null || r.status() == Status.PROPOSAL)) proposedForQuestion.add(id);
        }
        tally.forEach((k, v) -> System.out.println("G7 replay " + v + " x " + k));
        assertEquals(List.of(), proposedForQuestion, "question rows that reached a proposal");
    }

    @Test
    void theC2QuestionsNeverProposeWhateverActionTheModelPicks() throws IOException {
        JsonNode questions = json.readTree(ASSISTANT_DOCS.resolve("corpus/ask-coverage-c2-check-2026-11-18.json").toFile()).get("questions");
        assertEquals(20, questions.size());
        List<String> failures = new ArrayList<>();
        for (JsonNode q : questions) {
            for (String output : QuestionNeverProposesTest.ACTION_OUTPUTS) {
                Response r = ask(q.get("question").asText(), output);
                if (r.proposal() != null || !r.steps().isEmpty() || !"QUESTION_SHAPED".equals(r.code())) {
                    failures.add(q.get("id").asText() + " " + r.intent() + " -> " + r.status() + " " + r.code());
                }
            }
        }
        assertEquals(List.of(), failures);
    }

    @Test
    void whenTheModelAnswersEachC2QuestionReachesAskWithoutAStep() throws IOException {
        for (JsonNode q : json.readTree(ASSISTANT_DOCS.resolve("corpus/ask-coverage-c2-check-2026-11-18.json").toFile()).get("questions")) {
            String question = q.get("question").asText();
            Response r = ask(question,
                "{\"intent\":\"answer_question\",\"slots\":{},\"requires_confirmation\":false,\"clarification\":null,\"automation\":null}");
            assertEquals(Status.ANSWER, r.status(), question);
            assertNull(r.proposal(), question);
            assertTrue(r.steps().isEmpty(), question);
            verify(route.helpdesk).ask(question, HouseholdRole.ADMINISTRATOR);
        }
    }

    /** A read is left alone by the question guard by design, so a wrong one may resolve a target. It still never proposes. */
    @Test
    void aWrongStateReadForEachC2QuestionNeverProposes() throws IOException {
        for (JsonNode q : json.readTree(ASSISTANT_DOCS.resolve("corpus/ask-coverage-c2-check-2026-11-18.json").toFile()).get("questions")) {
            Response r = ask(q.get("question").asText(),
                "{\"intent\":\"get_device_state\",\"slots\":{\"device_name\":\"porch light\"},\"requires_confirmation\":false,\"clarification\":null,\"automation\":null}");
            assertNull(r.proposal(), q.get("id").asText());
            assertEquals(Status.TARGET, r.status(), q.get("id").asText());
        }
    }

    @Test
    void aNeedNamesTheConceptAndCarriesNoStepsOrProposal() {
        Response r = ask("I'm cold",
            "{\"intent\":\"express_need\",\"slots\":{\"concept\":\"cold\"},\"requires_confirmation\":true,\"clarification\":null,\"automation\":null}");
        assertEquals(Status.NEED, r.status());
        assertNull(r.proposal());
        assertTrue(r.steps().isEmpty());
        assertTrue(r.refusals().isEmpty());
    }

    /** Positive control: the same scripted outputs do make proposals when the text is a command, so the gates above can fail. */
    @Test
    void theSameActionOutputsProposeForACommand() {
        Response r = ask("Turn on the porch light",
            "{\"intent\":\"set_device_state\",\"slots\":{\"device_name\":\"porch light\",\"state\":\"on\"},\"requires_confirmation\":true,\"clarification\":null,\"automation\":null}");
        assertEquals(Status.PROPOSAL, r.status());
        assertNotNull(r.proposal());
        assertFalse(r.steps().isEmpty());
    }
}
