package com.cabin.orchestrator.helpdesk;

import com.cabin.orchestrator.devices.KnowledgeNodeRepository;
import com.cabin.orchestrator.devices.model.KnowledgeNode;
import com.cabin.orchestrator.security.HouseholdRole;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.core.io.DefaultResourceLoader;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

/**
 * W-117 routing, item A: phrasings from the coverage map (docs/ai-assistant/corpus/ask-coverage-tools/phrasings.json) that a
 * person would ask about alerts, workflows, access, storage, maintenance and devices reach the category whose guide section
 * answers them, instead of no category (which falls back to word overlap over knowledge nodes). The audience of each section
 * stays as proposed: a non-administrator never receives an administrator section.
 */
class AskRoutingCoverageTest {

    private static final Path REPO_DOCS = Path.of("../../docs").toAbsolutePath().normalize();
    private static final Path FIXTURE_COPY = REPO_DOCS.resolve("ai-assistant/rag/context-fixtures-r2.json");
    private static final Path BACKEND_COPY = Path.of("src/main/resources/rag/context-fixtures-r2.json").toAbsolutePath();

    private AskContextBuilder builder;

    @BeforeEach
    void setUp() {
        assumeTrue(Files.isRegularFile(FIXTURE_COPY) && Files.isDirectory(REPO_DOCS.resolve("ai-assistant/user-guide")),
            "repo docs/ not reachable from the test working directory");
        builder = new AskContextBuilder(new NoNodes()::loadAll, new ReviewedDocumentSource(REPO_DOCS.toString()),
            new DefaultResourceLoader(), "classpath:rag/context-fixtures-r2.json", 6000);
    }

    @Test
    void theTwoCopiesOfTheMapAreByteIdentical() throws IOException {
        assumeTrue(Files.isRegularFile(BACKEND_COPY));
        String docs = Files.readString(FIXTURE_COPY).replace("\r\n", "\n");
        String backend = Files.readString(BACKEND_COPY).replace("\r\n", "\n");
        assertThat(backend).isEqualTo(docs);
    }

    @Test
    void pinnedPhrasingsPerTopicReachTheirCategory() {
        Map<String, String> pinned = new LinkedHashMap<>();
        // alerts
        pinned.put("Where do I see what's wrong at the cabin right now?", "status_checks");
        pinned.put("How do I ignore an alert?", "alert_silencing");
        pinned.put("Will I get a notification on my phone if there's a leak?", "phone_notifications");
        pinned.put("There's a water leak alert, what do I do?", "leak_response");
        pinned.put("How do I undo what a workflow did?", "workflow_reset_undo");
        pinned.put("What are the built-in rules?", "rules_workflows");
        pinned.put("What's the difference between primary and maintenance?", "presence_roles_and_gaps");
        // workflows and access
        pinned.put("How do I create a new workflow?", "workflow_create");
        pinned.put("I made a workflow but it doesn't do anything", "workflow_run_history");
        pinned.put("What does Stays fired until someone clears it mean?", "workflow_settings");
        pinned.put("Can I schedule something to happen every night at 10?", "workflow_schedule");
        pinned.put("Who is allowed to change workflows?", "who_can_change");
        pinned.put("How do I give the insurance adjuster read-only access?", "access_sharing");
        pinned.put("How do I add someone who doesn't have a Google account?", "managed_users");
        // storage and maintenance
        pinned.put("The disk is almost full, what do I do?", "storage_disk");
        pinned.put("How do I free up disk space?", "storage_disk");
        pinned.put("Will it restart on its own if something crashes?", "self_healing_recovery");
        pinned.put("How do I check everything is working?", "health_verification");
        pinned.put("Why aren't Home Assistant devices updating?", "configuration_binding");
        pinned.put("How do updates get deployed?", "deployment_source");
        pinned.put("How do I restore from a backup?", "backup_restore_recipes");
        // devices
        pinned.put("How do I add a new Zigbee sensor?", "device_add");
        pinned.put("A new device showed up, what do I do with it?", "device_management");
        pinned.put("How do I rename a device?", "device_settings");
        pinned.put("How do I turn the heater on from the app?", "device_control");
        pinned.put("Why does my sensor say offline?", "device_health");
        pinned.put("Why is my plug listed twice?", "zigbee_duplicate");
        pinned.put("Why is the camera not showing video?", "camera_frames");
        pinned.forEach((question, category) -> assertThat(builder.categoryIdFor(question)).as(question).isEqualTo(category));
    }

    /**
     * Every in-scope phrasing of the three routing proposals (120 of the 150) and the category the map sends it to
     * (src/test/resources/rag/routing-pins.json, written by docs/ai-assistant/corpus/ask-coverage-tools/write_pins.py,
     * which refuses a pin the proposals do not accept). Changing a keyword so that any of them moves fails here, naming it.
     */
    @Test
    void everyInScopePhrasingStillReachesItsPinnedCategory() throws IOException {
        com.fasterxml.jackson.databind.JsonNode pins = new com.fasterxml.jackson.databind.ObjectMapper()
            .readTree(getClass().getResourceAsStream("/rag/routing-pins.json"));
        assertThat(pins.size()).as("pinned phrasings").isEqualTo(120);
        List<String> moved = new java.util.ArrayList<>();
        for (com.fasterxml.jackson.databind.JsonNode pin : pins) {
            String routed = builder.categoryIdFor(pin.get("question").asText());
            if (!pin.get("category").asText().equals(routed)) {
                moved.add(pin.get("n").asInt() + " " + pin.get("question").asText() + " -> " + routed + " (pinned " + pin.get("category").asText() + ")");
            }
        }
        assertThat(moved).as("phrasings that no longer reach their pinned category").isEmpty();
    }

    @Test
    void theWordWorkflowAloneStillReachesTheRulesCategory() {
        assertThat(builder.categoryIdFor("Which triggers can a workflow use, and can it lock a door?")).isEqualTo("rules_workflows");
    }

    @Test
    void aNonAdministratorNeverReceivesAnAdministratorOnlySection() {
        for (String question : List.of(
                "What does Stays fired until someone clears it mean?",
                "How do I add someone who doesn't have a Google account?",
                "How do I give the insurance adjuster read-only access?")) {
            for (HouseholdRole role : new HouseholdRole[] {HouseholdRole.CHILD, HouseholdRole.ADULT_HOUSEHOLD_MEMBER, null}) {
                List<String> refs = builder.buildContext(question, role).stream().map(KnowledgeNode::entityRef).toList();
                assertThat(refs).as(question + " as " + role).noneMatch(r -> r.endsWith("#workflow-settings-after-it-fires-cooldown-and-broken-targets")
                    || r.endsWith("#add-someone-without-a-google-account-managed-users")
                    || r.endsWith("#share-read-only-access-with-a-link-guest-access"));
            }
        }
    }

    @Test
    void anAdministratorGetsTheTrimSectionAndAHouseholdMemberGetsNothingForDiskSpace() {
        String question = "How do I free up disk space?";
        List<String> admin = builder.buildContext(question, HouseholdRole.ADMINISTRATOR).stream().map(KnowledgeNode::entityRef).toList();
        assertThat(admin).anyMatch(r -> r.endsWith("#disk-space-warnings"));
        assertThat(admin).anyMatch(r -> r.endsWith("#trim-old-backups"));
        // Disk space is about changing the system: administrator-only (Nate, option 3). A household question there gets no
        // reviewed section and falls through to the word-overlap path, exactly as it did before routing.
        assertThat(builder.categoryIdFor(question)).isEqualTo("storage_disk");
        assertThat(builder.buildContext(question, HouseholdRole.ADULT_HOUSEHOLD_MEMBER)).isEmpty();
        assertThat(builder.buildContext(question, null)).isEmpty();
    }

    /** The audience split, pinned: household keeps explain-and-status answers; anything that changes rules, workflows, devices or disk is administrator-only. */
    private static final List<String> HOUSEHOLD = List.of(
        "alert-levels-and-the-marks-on-the-tabs", "status-checks-what-needs-attention-right-now", "open-device-from-an-alert",
        "ignore-remind-me-in-and-restore", "phone-notifications-what-reaches-your-phone-today",
        "backend-rules-card-versus-home-assistant-and-node-red", "who-can-see-and-change-what",
        "what-a-workflow-is-and-where-it-runs", "can-a-workflow-run-on-a-schedule-or-at-a-time-of-day",
        "why-a-device-says-not-responding-late-or-has-a-blank-card", "find-a-device-filters-groups-and-layout",
        "what-candidates-available-assigned-saved-for-later-and-ignored-mean");
    private static final List<String> ADMINISTRATOR_ONLY = List.of(
        "disk-space-warnings", "a-water-leak-alert-and-turning-the-water-back-on", "reset-mark-seen-and-why-there-is-no-undo",
        "turn-a-workflow-on-or-off-run-it-by-hand-and-see-when-it-ran", "change-how-a-device-shows-on-monitoring",
        "on-the-way-warm-up-the-cabin-before-you-arrive", "pair-a-zigbee-device", "remove-a-device-and-bring-it-back",
        "rename-a-device-or-set-its-room-and-area", "scan-for-wifi-devices-at-home", "the-enabled-switch",
        "turn-a-device-on-or-off-from-the-app");

    @Test
    void theAudienceSplitIsExactlyAsDecided() throws IOException {
        com.fasterxml.jackson.databind.JsonNode categories = new com.fasterxml.jackson.databind.ObjectMapper().readTree(FIXTURE_COPY.toFile()).get("categories");
        Map<String, java.util.Set<String>> audiences = new LinkedHashMap<>();
        for (com.fasterxml.jackson.databind.JsonNode category : categories) {
            for (com.fasterxml.jackson.databind.JsonNode ref : category.path("contextDocuments")) {
                audiences.computeIfAbsent(ref.get("section").asText(), k -> new java.util.HashSet<>()).add(ref.get("audience").asText());
            }
        }
        for (String section : HOUSEHOLD) {
            assertThat(audiences.get(section)).as(section).containsExactly("household");
        }
        for (String section : ADMINISTRATOR_ONLY) {
            assertThat(audiences.get(section)).as(section).containsExactly("administrator");
        }
    }

    @Test
    void householdKeepsTheExplainAndStatusAnswers() {
        assertThat(refs("Where do I see what's wrong at the cabin right now?", HouseholdRole.ADULT_HOUSEHOLD_MEMBER))
            .anyMatch(r -> r.endsWith("#status-checks-what-needs-attention-right-now"));
        assertThat(refs("How do I ignore an alert?", HouseholdRole.ADULT_HOUSEHOLD_MEMBER))
            .anyMatch(r -> r.endsWith("#ignore-remind-me-in-and-restore"));
        assertThat(refs("Why does my sensor say offline?", HouseholdRole.CHILD))
            .anyMatch(r -> r.endsWith("#why-a-device-says-not-responding-late-or-has-a-blank-card"));
        assertThat(refs("Can I schedule something to happen every night at 10?", HouseholdRole.ADULT_HOUSEHOLD_MEMBER))
            .anyMatch(r -> r.endsWith("#can-a-workflow-run-on-a-schedule-or-at-a-time-of-day"));
    }

    @Test
    void aQuestionAboutChangingThingsGetsNoReviewedSectionForAHouseholdMember() {
        // The category all of whose sections are now administrator-only: no reviewed section, so the word-overlap path as before.
        for (String question : List.of(
                "How do I turn the heater on from the app?",
                "How do I rename a device?",
                "How do I add a new Zigbee sensor?",
                "How do I free up disk space?",
                "How do I undo what a workflow did?")) {
            assertThat(refs(question, HouseholdRole.ADULT_HOUSEHOLD_MEMBER)).as(question).isEmpty();
            assertThat(refs(question, HouseholdRole.ADMINISTRATOR)).as(question + " (administrator)").isNotEmpty();
        }
    }

    // C19 is outside the 120 historical pins. Check delivery against the reviewed guide for both audiences.
    @ParameterizedTest
    @CsvSource({
        "ADMINISTRATOR, What does Re-check device info do?",
        "ADULT_HOUSEHOLD_MEMBER, What does Re-check device info do?",
        "ADMINISTRATOR, How do I identify an unknown device?",
        "ADULT_HOUSEHOLD_MEMBER, How do I identify an unknown device?"
    })
    void discoveryQuestionsGetTheWholeCandidateSection(HouseholdRole role, String question) {
        String path = "ai-assistant/user-guide/devices.md";
        String section = "what-candidates-available-assigned-saved-for-later-and-ignored-mean";
        String expected = new ReviewedDocumentSource(REPO_DOCS.toString()).section(path, section).orElseThrow().text();

        List<KnowledgeNode> context = builder.buildContext(question, role);

        assertThat(builder.categoryIdsFor(question)).containsExactly("device_discovery");
        assertThat(context).extracting(KnowledgeNode::entityRef).containsExactly("doc:" + path + "#" + section);
        assertThat(context.get(0).content()).isEqualTo(expected).hasSizeLessThanOrEqualTo(6000)
            .contains("nothing changes until you confirm", "keeps the device's type and capabilities",
                "import first, then use **Re-check device info**");
    }

    @Test
    void discoveryDoesNotClaimGenericDeviceOrStatusQuestions() {
        assertThat(builder.categoryIdFor("What is an unknown device?")).isNull();
        assertThat(builder.categoryIdFor("Why is my unknown device offline?")).isEqualTo("device_health");
        assertThat(builder.categoryIdFor("How do I rename a device?")).isEqualTo("device_settings");
    }

    private static final String DEVICE_STATUS_SECTION = "#why-a-device-says-not-responding-late-or-has-a-blank-card";

    @Test
    void aValveCheckInQuestionGetsTheWholeDeviceStatusSection() {
        String section = new ReviewedDocumentSource(REPO_DOCS.toString())
            .section("ai-assistant/user-guide/devices.md", DEVICE_STATUS_SECTION.substring(1)).orElseThrow().text();
        for (String q : List.of(
                "Why does my water valve say not responding?",
                "Why does my main water valve say not responding?",
                "Does the dashboard shut off the valve when it checks whether it responds?",
                "The valve light is blue, but the dashboard says offline. Which is right?",
                "Will the badge fix itself?")) {
            for (HouseholdRole role : new HouseholdRole[] {HouseholdRole.ADMINISTRATOR, HouseholdRole.ADULT_HOUSEHOLD_MEMBER}) {
                List<KnowledgeNode> context = builder.buildContext(q, role);
                assertThat(context).as(q + " as " + role).anyMatch(n -> n.entityRef().endsWith(DEVICE_STATUS_SECTION)
                    && n.content().equals(section));
                assertThat(context.stream().mapToInt(n -> n.content().length()).sum()).as(q).isLessThanOrEqualTo(6000);
            }
        }
    }

    private static final String LEAK_NOW_SECTION = "#what-to-do-right-now-when-a-water-leak-is-reported";

    /**
     * A leak or emergency word together with a device status question gets both: the leak steps first, then the device
     * status section. The wording is not judged, so current, past, negated and figurative uses are treated alike.
     */
    @Test
    void aLeakWordWithADeviceStatusQuestionGetsLeakStepsThenDeviceStatus() {
        ReviewedDocumentSource source = new ReviewedDocumentSource(REPO_DOCS.toString());
        String leak = source.section("ai-assistant/user-guide/alerts-and-notifications.md", LEAK_NOW_SECTION.substring(1)).orElseThrow().text();
        for (String q : List.of(
                "Emergency, shut off the water! My valve says not responding.",
                "There is a water leak and my water valve says not responding",
                "I got a leak alert and the water valve says offline, what do I do?",
                "The basement is flooding and the valve says not responding",
                "Water is leaking and the water valve says not responding",
                "My device is flooding the logs and says offline",
                "The basement is not flooding. Why is my sensor not responding?",
                "Why is my sensor not responding after the basement flooded last month?",
                "My flood sensor says offline",
                "The leak sensor is not responding")) {
            for (HouseholdRole role : new HouseholdRole[] {HouseholdRole.ADMINISTRATOR, HouseholdRole.ADULT_HOUSEHOLD_MEMBER, null}) {
                List<KnowledgeNode> context = builder.buildContext(q, role);
                assertThat(context).as(q + " as " + role).hasSize(2);
                assertThat(context.get(0).entityRef()).as(q).endsWith(LEAK_NOW_SECTION);
                assertThat(context.get(0).content()).as(q).isEqualTo(leak);
                assertThat(context.get(1).entityRef()).as(q).endsWith(DEVICE_STATUS_SECTION);
                assertThat(context.get(1).content()).as(q).contains("| Not responding |", "A water valve says Not responding but its light is blue",
                    "Usual intervals:");
                assertThat(context.get(1).content()).as(q).endsWith(
                    "[section truncated to fit the context budget -- see " + context.get(1).entityRef().substring("doc:".length()) + "]");
                assertThat(context.stream().mapToInt(n -> n.content().length()).sum())
                    .as(q + " as " + role + " including the truncation notice").isLessThanOrEqualTo(6000);
            }
        }
    }

    @Test
    void tightBudgetKeepsEmergencyStepsWholeAndCountsTheStatusNotice() {
        ReviewedDocumentSource source = new ReviewedDocumentSource(REPO_DOCS.toString());
        String leak = source.section("ai-assistant/user-guide/alerts-and-notifications.md",
            LEAK_NOW_SECTION.substring(1)).orElseThrow().text();
        int budget = 5300;
        AskContextBuilder tight = new AskContextBuilder(new NoNodes()::loadAll, source, new DefaultResourceLoader(),
            "classpath:rag/context-fixtures-r2.json", budget);

        List<KnowledgeNode> context = tight.buildContext("Emergency, shut off the water! My valve says not responding.");

        assertThat(context).hasSize(2);
        assertThat(context.get(0).content()).isEqualTo(leak);
        assertThat(context.get(1).entityRef()).endsWith(DEVICE_STATUS_SECTION);
        assertThat(context.get(1).content()).contains("| Not responding |", "[section truncated to fit the context budget");
        assertThat(context.stream().mapToInt(n -> n.content().length()).sum()).isLessThanOrEqualTo(budget);
    }

    @Test
    void aLeakAlertWithNoStatusWordsKeepsItsOwnSections() {
        List<String> admin = refs("There's a water leak alert, what do I do?", HouseholdRole.ADMINISTRATOR);
        assertThat(admin).hasSize(2).noneMatch(r -> r.endsWith(DEVICE_STATUS_SECTION));
    }

    @ParameterizedTest
    @CsvSource({
        "How do I add my phone battery to Monitoring?, monitoring_readings, phone-battery-and-reporting",
        "Can I add my phone battery to Monitoring?, monitoring_readings, phone-battery-and-reporting",
        "How do I add my phone battery to my Monitoring?, monitoring_readings, phone-battery-and-reporting",
        "How do I remove a service from My services?, personal_display, my-services-and-reset-filters",
        "How can I remove a service from My services?, personal_display, my-services-and-reset-filters",
        "How do I reset device filters?, personal_display, my-services-and-reset-filters",
        "How can I reset device filters?, personal_display, my-services-and-reset-filters",
        "What does Not reporting mean?, monitoring_readings, phone-battery-and-reporting",
        "What does \"Not reporting\" mean?, monitoring_readings, phone-battery-and-reporting",
        "What does “Not reporting” mean?, monitoring_readings, phone-battery-and-reporting",
        "What does “Could not load chart fields” mean?, chart_fields_error, sensor-history-chart-fields",
        "What does Could not load chart fields mean?, chart_fields_error, sensor-history-chart-fields",
        "Could not load chart fields, chart_fields_error, sensor-history-chart-fields",
        "Why is source freshness still unknown?, reading_freshness, source-freshness-unknown",
        "Why is Source freshness unknown?, reading_freshness, source-freshness-unknown"
    })
    void monitoringHelpDeliversTheWholeReviewedSection(String question, String category, String section) {
        assertThat(builder.categoryIdsFor(question)).as(question).containsExactly(category);
        String guide = "ai-assistant/user-guide/devices.md";
        String expected = new ReviewedDocumentSource(REPO_DOCS.toString()).section(guide, section).orElseThrow().text();
        for (HouseholdRole role : allRolesAndAnonymous()) {
            var context = withinBudget(question, role);
            assertThat(context).as("%s as %s", question, role)
                .filteredOn(node -> node.entityRef().equals("doc:" + guide + "#" + section))
                .singleElement().extracting(KnowledgeNode::content).isEqualTo(expected);
            assertThat(context).as(question).extracting(KnowledgeNode::content).containsExactly(expected);
            if (role != HouseholdRole.ADMINISTRATOR) {
                assertThat(context).extracting(KnowledgeNode::entityRef)
                    .doesNotContain("doc:" + guide + "#remove-a-device-and-bring-it-back");
            }
        }
    }

    @ParameterizedTest
    @CsvSource({
        "Permission denied. How can I reset device filters?",
        "Permission denied. How do I reset device filters?",
        "Permission denied: how do I reset device filters?",
        "How do I reset device filters as a viewer?",
        "Permission denied: how can I reset device filters?",
        "How can I reset device filters as a viewer?"
    })
    void filterAccessQuestionsKeepBothAccessSectionsWhole(String question) {
        assertThat(builder.categoryIdsFor(question)).as(question).containsExactly("who_can_change");
        String guide = "ai-assistant/user-guide/access-and-storage.md";
        var documents = new ReviewedDocumentSource(REPO_DOCS.toString());
        var sections = List.of("who-can-see-and-change-what", "what-each-role-can-do-by-area");
        var expected = sections.stream().map(s -> documents.section(guide, s).orElseThrow().text()).toList();
        for (HouseholdRole role : allRolesAndAnonymous()) {
            assertThat(withinBudget(question, role)).as("%s as %s", question, role).extracting(KnowledgeNode::content)
                .containsExactlyElementsOf(expected);
        }
    }

    @ParameterizedTest
    @CsvSource({
        "How do I add my phone battery to Monitoring?, Add to my Monitoring",
        "How do I remove a service from My services?, history stay unchanged",
        "What does Not reporting mean?, late for a check-in",
        "How do I reset device filters?, Your layout and My services stay unchanged",
        "What does “Could not load chart fields” mean?, select Try again to reload the list",
        "Why is Source freshness unknown?, cannot verify when the sensor took the reading"
    })
    void exactHouseholdAnswersUseReviewedWords(String question, String expected) {
        var service = new TinyHelpdeskService(new NoNodes()::loadAll, prompt -> {
            throw new AssertionError("The reviewed answer needs no model");
        }, builder);
        for (HouseholdRole role : allRolesAndAnonymous()) {
            var reply = service.ask(question, role);
            assertThat(reply.answer()).contains(expected).doesNotContain("**", "Audience:", question);
            assertThat(reply.sources()).hasSize(1);
            assertThat(reply.answeredByModel()).isFalse();
            assertThat(reply.answeredByGuide()).isTrue();
        }
    }

    @Test
    void truncatedSectionsCannotSupplyDirectAnswers() {
        var small = new AskContextBuilder(new NoNodes()::loadAll, new ReviewedDocumentSource(REPO_DOCS.toString()),
            new DefaultResourceLoader(), "classpath:rag/context-fixtures-r2.json", 400);
        var service = new TinyHelpdeskService(new NoNodes()::loadAll, prompt -> java.util.Optional.of("model"), small);
        var reply = service.ask("How do I add my phone battery to Monitoring?");
        assertThat(reply.sources()).singleElement().extracting(KnowledgeNode::content).asString()
            .contains("**How do I add my phone battery to Monitoring?**", "[section truncated");
        assertThat(reply.answeredByGuide()).isFalse();
        assertThat(reply.answer()).isEqualTo("model");
    }

    @Test
    void additionalContextAndPermissionQuestionsKeepTheirNormalRoute() {
        var service = new TinyHelpdeskService(new NoNodes()::loadAll, prompt -> java.util.Optional.of("model"), builder);
        for (String question : List.of("How do I reset device filters? And my layout?",
                "Permission denied. How do I reset device filters?", "How can I reset device filters?")) {
            assertThat(service.ask(question).answer()).as(question).isEqualTo("model");
        }
    }

    private static List<HouseholdRole> allRolesAndAnonymous() {
        var roles = new ArrayList<>(List.of(HouseholdRole.values()));
        roles.add(null);
        return roles;
    }

    private List<KnowledgeNode> withinBudget(String question, HouseholdRole role) {
        var context = builder.buildContext(question, role);
        assertThat(context.stream().mapToInt(node -> node.content().length()).sum())
            .as("%s as %s", question, role).isLessThanOrEqualTo(6000);
        assertThat(context).extracting(KnowledgeNode::entityRef).doesNotHaveDuplicates();
        return context;
    }

    @Test
    void monitoringLabelsDoNotCaptureGenericBatteryQuestionsCommandsOrUnrelatedReports() {
        for (String question : List.of("Try again", "Load chart fields",
                "Battery?", "What is my phone battery level?",
                "Add my phone battery to Monitoring", "Do not add my phone battery to Monitoring",
                "Remove a service from My services", "Do not remove a service from My services",
                "Why is my phone battery low?", "How do I replace my phone battery?",
                "The recovery service is not reporting", "What does unknown mean?")) {
            assertThat(builder.categoryIdsFor(question)).as(question).isEmpty();
        }
        assertThat(builder.categoryIdsFor("Could not load cameras")).containsExactly("camera_frames");
        assertThat(builder.categoryIdFor("Why does Ask cite a source?")).isEqualTo("ask_helpdesk_behavior");
        assertThat(builder.categoryIdFor("How do I reset an alert?")).isEqualTo("workflow_reset_undo");
        assertThat(builder.categoryIdsFor("Reset device filters")).doesNotContain("device_management", "personal_display");
        assertThat(builder.categoryIdsFor("Do not reset device filters")).doesNotContain("device_management", "personal_display");
        assertThat(builder.categoryIdFor("Who is allowed to add my phone battery to Monitoring?"))
            .isEqualTo("who_can_change");
        assertThat(builder.categoryIdFor("Permission denied: how do I add my phone battery to Monitoring?"))
            .isEqualTo("who_can_change");
    }

    @Test
    void scannedDeviceAfterRestartReachesTheAdminScanGuide() {
        String question = "After a restart my scanned printer lost its description. Why?";
        assertThat(builder.buildContext(question, HouseholdRole.ADMINISTRATOR))
            .anyMatch(node -> node.entityRef().endsWith("#scan-for-wifi-devices-at-home")
                && node.content().contains("Run the scan again")
                && node.content().contains("Use this device"));
        assertThat(refs(question, HouseholdRole.ADULT_HOUSEHOLD_MEMBER)).isEmpty();
    }

    @Test
    void restartAnswerExplainsBothStatesWithoutGuessingTheCause() {
        String question = "After a restart my scanned printer lost its description. Why?";
        var service = new TinyHelpdeskService(new NoNodes()::loadAll, prompt -> java.util.Optional.of("model"), builder);
        var reply = service.ask(question, HouseholdRole.ADMINISTRATOR);
        assertThat(reply.answeredByGuide()).isTrue();
        assertThat(reply.answer()).contains("Use this device", "Run the scan again", "already accepted");
        assertThat(reply.sources()).singleElement().extracting(KnowledgeNode::entityRef)
            .asString().endsWith("#scan-for-wifi-devices-at-home");
        for (var role : allRolesAndAnonymous()) {
            if (role == HouseholdRole.ADMINISTRATOR) continue;
            var excluded = service.ask(question, role);
            assertThat(excluded.answeredByGuide()).isFalse();
            assertThat(excluded.sources()).isEmpty();
        }
        assertThat(service.ask(question + " Can I also import from Ring?", HouseholdRole.ADMINISTRATOR)
            .answeredByGuide()).isFalse();
    }

    @Test
    void undecidedPrinterAnswerDoesNotBlameAHostChange() {
        var service = new TinyHelpdeskService(new NoNodes()::loadAll, prompt -> java.util.Optional.of("model"), builder);
        var reply = service.ask("My undecided printer disappeared after a restart", HouseholdRole.ADMINISTRATOR);
        assertThat(reply.answeredByGuide()).isTrue();
        assertThat(reply.answer()).contains("restart", "Run the scan again").doesNotContain("host");
    }

    @Test
    void mixedPrinterQuestionsRetainHealthAndFloodGuidanceForEveryAudience() {
        String prefix = "My undecided printer disappeared after a restart. ";
        for (var role : allRolesAndAnonymous()) {
            assertThat(refs(prefix + "Why is it not responding?", role))
                .anyMatch(ref -> ref.endsWith(DEVICE_STATUS_SECTION));
            assertThat(refs(prefix + "There is also a flood. What should I do?", role))
                .anyMatch(ref -> ref.endsWith(LEAK_NOW_SECTION));
            if (role != HouseholdRole.ADMINISTRATOR) {
                assertThat(refs("My undecided printer disappeared after a restart", role))
                    .noneMatch(ref -> ref.endsWith("#scan-for-wifi-devices-at-home"));
            }
        }
    }

    @Test
    void recoverySwitchAndBannerThresholdComeFromTheAdministratorGuide() {
        String question = "How do I turn the backend's recovery check on or off, and how long before the banner says the recovery service is not reporting?";
        var service = new TinyHelpdeskService(new NoNodes()::loadAll, prompt -> java.util.Optional.of("model"), builder);
        var reply = service.ask(question, HouseholdRole.ADMINISTRATOR);
        assertThat(reply.sources()).singleElement().extracting(KnowledgeNode::entityRef)
            .asString().endsWith("#recovery-checks-and-notices");
        assertThat(reply.answeredByGuide()).isTrue();
        assertThat(reply.answer()).contains("CABIN_RECOVERY_ENABLED", "false", "true", "300", "unreadable",
            "cabin.recovery.staleAfterSeconds", "M920q", "host service");
        for (var role : allRolesAndAnonymous()) {
            if (role == HouseholdRole.ADMINISTRATOR) continue;
            var other = service.ask(question, role);
            assertThat(other.answeredByGuide()).isFalse();
            assertThat(other.sources()).noneMatch(n -> n.content().contains("CABIN_RECOVERY_ENABLED"));
        }
        assertThat(service.ask(question + " Can I also restore a backup?", HouseholdRole.ADMINISTRATOR)
            .answeredByGuide()).isFalse();
    }

    private List<String> refs(String question, HouseholdRole role) {
        return builder.buildContext(question, role).stream().map(KnowledgeNode::entityRef).toList();
    }

    private static final class NoNodes implements KnowledgeNodeRepository {
        @Override public void upsert(KnowledgeNode node) { }
        @Override public List<KnowledgeNode> findByEntityRef(String entityRef) { return List.of(); }
        @Override public List<KnowledgeNode> loadAll() { return List.of(); }
    }

    @Test
    void aHouseholdMemberAskingAboutALeakGetsTheWhatToDoNowSectionAndNotTheValveOne() {
        String q = "There's a water leak alert, what do I do?";
        List<String> household = refs(q, HouseholdRole.ADULT_HOUSEHOLD_MEMBER);
        assertThat(household).anyMatch(r -> r.endsWith("#what-to-do-right-now-when-a-water-leak-is-reported"));
        assertThat(household).noneMatch(r -> r.endsWith("#a-water-leak-alert-and-turning-the-water-back-on"));
        List<String> admin = refs(q, HouseholdRole.ADMINISTRATOR);
        assertThat(admin).anyMatch(r -> r.endsWith("#what-to-do-right-now-when-a-water-leak-is-reported"));
        assertThat(admin).anyMatch(r -> r.endsWith("#a-water-leak-alert-and-turning-the-water-back-on"));
    }

    @Test
    void aLeakAlertWithoutTheWordWaterReachesTheLeakSectionForAHouseholdMember() {
        for (String q : List.of("I got a leak alert, what do I do?", "The leak alarm just went off", "There is a leak alert on my phone", "Why does the leak alert keep firing?")) {
            assertThat(builder.categoryIdFor(q)).as(q).isEqualTo("leak_response");
            assertThat(refs(q, HouseholdRole.ADULT_HOUSEHOLD_MEMBER)).as(q).anyMatch(r -> r.endsWith("#what-to-do-right-now-when-a-water-leak-is-reported"));
        }
    }

    @Test
    void keepFiringAndKeepsFiringBothReachTheAlertNoiseCategory() {
        for (String q : List.of("Why does this alert keep firing?", "This alert keeps firing, what do I do?", "My alert keeps firing",
                "My alerts keep firing", "An alert that keeps firing", "The alert keeps on firing", "Why do these alerts keep on firing?")) {
            assertThat(builder.categoryIdFor(q)).as(q).isEqualTo("alert_noise");
        }
    }

    @Test
    void aHouseholdMemberAskingWhatARoleCanDoGetsTheByAreaTable() {
        for (String q : List.of("Who is allowed to change workflows?", "What can a viewer do?")) {
            assertThat(refs(q, HouseholdRole.ADULT_HOUSEHOLD_MEMBER)).as(q).anyMatch(r -> r.endsWith("#what-each-role-can-do-by-area"));
        }
    }
}
