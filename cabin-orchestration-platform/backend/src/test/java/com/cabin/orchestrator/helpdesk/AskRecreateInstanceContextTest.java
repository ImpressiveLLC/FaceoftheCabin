package com.cabin.orchestrator.helpdesk;

import com.cabin.orchestrator.devices.KnowledgeNodeRepository;
import com.cabin.orchestrator.devices.model.KnowledgeNode;
import com.cabin.orchestrator.security.HouseholdRole;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.DefaultResourceLoader;

import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * C2 tail installation phrasings, part 1 (#498 plan, Cowork's #493 review questions). "How do I recreate the instance on a
 * new machine?" used to match nothing, and "What are the acceptance checks for recreating the instance?" went to device
 * onboarding. Each now delivers the existing administrator plan or acceptance section whole. The two clean-machine and
 * blank-machine phrasings were initially known gaps. The accepted C1 condensation and acceptance-record tie now deliver
 * both complete setup bundles within budget. Other roles receive nothing, credential questions keep
 * credentials-and-access whole, and ordinary device-import acceptance questions keep their category.
 */
class AskRecreateInstanceContextTest {

    private static final Path REPO_DOCS = Path.of("../../docs").toAbsolutePath().normalize();
    private static final String GUIDE = "ai-assistant/user-guide/independent-installation.md";

    private AskContextBuilder builder;
    private ReviewedDocumentSource source;

    @BeforeEach
    void setUp() {
        assertThat(REPO_DOCS.resolve("ai-assistant/user-guide")).isDirectory();
        source = new ReviewedDocumentSource(REPO_DOCS.toString());
        builder = new AskContextBuilder(new NoNodes()::loadAll, source, new DefaultResourceLoader(), "classpath:rag/context-fixtures-r2.json", 6000);
    }

    @Test
    void theReportedQuestionsDeliverTheirSectionWholeToAnAdministratorOnly() {
        assertWhole("How do I recreate the instance on a new machine?", "recreation_instance_plan", "establish-the-actual-installation-plan");
        assertWhole("What are the acceptance checks for recreating the instance?", "recreation_instance_acceptance", "acceptance-record");
    }

    /** #507 review (Codex HOLD 6985833440): recreating something other than the instance must not get installation guidance. */
    @Test
    void recreatingADeviceGuestLinkOrRuleIsNotCaptured() {
        for (String q : List.of("What are the acceptance checks for recreating a Zigbee device?",
                "What are the checks for recreating a guest link?",
                "What are the checks for recreating a rule?",
                "How do I recreate a workflow after deleting it?")) {
            assertThat(builder.categoryIdsFor(q)).as(q).doesNotContain("recreation_instance_plan", "recreation_instance_acceptance");
            for (HouseholdRole role : HouseholdRole.values()) {
                assertThat(builder.buildContext(q, role)).as(q + " " + role)
                    .noneMatch(n -> n.entityRef().endsWith("#acceptance-record") || n.entityRef().endsWith("#establish-the-actual-installation-plan"));
            }
        }
        assertThat(builder.categoryIdFor("What are the acceptance checks for recreating a Zigbee device?")).isEqualTo("device_import_lifecycle");
    }

    @Test
    void ordinaryAcceptanceAndInstallQuestionsKeepTheirCategory() {
        for (String q : List.of("What does acceptance mean for an imported device?", "How do I install on a clean machine?")) {
            assertThat(builder.categoryIdsFor(q)).as(q).doesNotContain("recreation_instance_plan", "recreation_instance_acceptance");
        }
        assertThat(builder.categoryIdFor("How do I install on a clean machine?")).isEqualTo("installation");
    }

    @Test
    void credentialQuestionsKeepCredentialGuidanceWhole() {
        String guidance = source.section("ai-assistant/user-guide/configuration.md", "credentials-and-access").orElseThrow().text();
        for (String q : List.of("When I recreate the instance, where is the database password?",
                "Where is the token for the acceptance checks for recreating the instance?")) {
            assertThat(builder.categoryIdsFor(q)).as(q).contains("credential_redaction");
            List<KnowledgeNode> nodes = builder.buildContext(q, HouseholdRole.ADMINISTRATOR);
            assertThat(nodes).as(q).anyMatch(n -> n.entityRef().endsWith("#credentials-and-access") && n.content().equals(guidance));
            assertThat(total(nodes)).as(q).isLessThanOrEqualTo(6000);
        }
    }

    /** C1 #512: preserve both setup sections while adding the whole acceptance record within the fixed budget. */
    @Test
    void blankMachineAcceptanceKeepsTheWholeSetupBundleWithinBudget() {
        assertSetupBundle("What goes in the installation acceptance record when I install on a blank machine?",
            "recreation_acceptance_record", "acceptance-record", 6000);
    }

    @Test
    void acceptanceRecordCredentialOverlapRetainsWholeCredentialGuidance() {
        String guidance = source.section("ai-assistant/user-guide/configuration.md", "credentials-and-access").orElseThrow().text();
        for (String credential : List.of("password", "token", "secret")) {
            String question = "Where is the " + credential + " for the installation acceptance record?";
            assertThat(builder.categoryIdsFor(question)).containsExactly("credential_redaction", "recreation_acceptance_record");
            List<KnowledgeNode> nodes = builder.buildContext(question, HouseholdRole.ADMINISTRATOR);
            assertThat(nodes).anyMatch(n -> n.entityRef().endsWith("#credentials-and-access") && n.content().equals(guidance));
            assertThat(total(nodes)).isLessThanOrEqualTo(6000);
            for (HouseholdRole role : Arrays.asList(HouseholdRole.ADULT_HOUSEHOLD_MEMBER, HouseholdRole.CHILD,
                    HouseholdRole.KIOSK_DISPLAY, HouseholdRole.SERVICE, null)) {
                assertThat(builder.buildContext(question, role)).as(question + " / " + role).isEmpty();
            }
        }
    }

    @Test
    void otherProductsAcceptanceRecordsDoNotSelectTheInstanceRecord() {
        for (String subject : List.of("a Zigbee device", "a guest link", "a rule", "Home Assistant", "Frigate")) {
            String question = "What goes in the acceptance record for " + subject + "?";
            assertThat(builder.categoryIdsFor(question)).as(question).doesNotContain("recreation_acceptance_record");
            for (HouseholdRole role : Arrays.asList(HouseholdRole.ADMINISTRATOR, HouseholdRole.ADULT_HOUSEHOLD_MEMBER,
                    HouseholdRole.CHILD, HouseholdRole.KIOSK_DISPLAY, HouseholdRole.SERVICE, null)) {
                assertThat(builder.buildContext(question, role)).as(question + " / " + role)
                    .noneMatch(n -> n.entityRef().endsWith(GUIDE + "#acceptance-record"));
            }
        }
    }

    @Test
    void installationPlanKeepsTheWholeSetupBundleAndFortyCharactersOfHeadroom() {
        assertSetupBundle("What is the installation plan for a clean machine?",
            "recreation_plan_for", "establish-the-actual-installation-plan", 5960);
    }

    @Test
    void planCredentialOverlapKeepsCredentialGuidanceWhole() {
        String guidance = source.section("ai-assistant/user-guide/configuration.md", "credentials-and-access").orElseThrow().text();
        for (String credential : List.of("password", "token", "secret")) {
            String question = "Where is the " + credential + " in the installation plan for a clean machine?";
            assertThat(builder.categoryIdsFor(question)).containsExactly("credential_redaction", "installation", "recreation_plan_for");
            List<KnowledgeNode> nodes = builder.buildContext(question, HouseholdRole.ADMINISTRATOR);
            assertThat(nodes).anyMatch(n -> n.entityRef().endsWith("#credentials-and-access") && n.content().equals(guidance));
            assertThat(total(nodes)).isLessThanOrEqualTo(6000);
            for (HouseholdRole role : Arrays.asList(HouseholdRole.ADULT_HOUSEHOLD_MEMBER, HouseholdRole.CHILD,
                    HouseholdRole.KIOSK_DISPLAY, HouseholdRole.SERVICE, null)) {
                assertThat(builder.buildContext(question, role)).as(question + " / " + role).isEmpty();
            }
        }
    }

    @Test
    void crossProductPlanQuestionsKeepTheirExistingWholePlanAndPlainSharingIsUnchanged() {
        for (String subject : List.of("a Zigbee device", "a rule", "Home Assistant", "Frigate")) {
            String question = "What is the installation plan for " + subject + "?";
            assertWhole(question, "recreation_plan_for", "establish-the-actual-installation-plan");
            assertThat(builder.buildContext(question, HouseholdRole.ADMINISTRATOR)).hasSize(1);
        }
        String question = "How do I make a guest link?";
        assertThat(builder.categoryIdsFor(question)).containsExactly("access_sharing");
        List<KnowledgeNode> nodes = builder.buildContext(question, HouseholdRole.ADMINISTRATOR);
        for (String section : List.of("share-read-only-access-with-a-link-guest-access", "give-someone-a-demo-link")) {
            String expected = source.section("ai-assistant/user-guide/access-and-storage.md", section).orElseThrow().text();
            assertThat(nodes).anyMatch(n -> n.entityRef().endsWith("#" + section) && n.content().equals(expected));
        }
    }

    /** Known limitation accepted in #515 and Cowork #244 comment 6991093994; this is not a preservation negative. */
    @Test
    void knownLimitationMixedGuestLinkPlanOmitsSharingContext() {
        String question = "What is the installation plan for a guest link?";
        assertWhole(question, "recreation_plan_for", "establish-the-actual-installation-plan");
        List<KnowledgeNode> nodes = builder.buildContext(question, HouseholdRole.ADMINISTRATOR);
        assertThat(nodes).hasSize(1).noneMatch(n -> n.entityRef().contains("access-and-storage.md#"));
    }

    private void assertSetupBundle(String question, String category, String requestedSection, int maximumChars) {
        assertThat(builder.categoryIdsFor(question)).containsExactly("installation", category);
        List<String> sections = List.of("minimum-inputs", "verified-clean-host-limitations", requestedSection);
        List<KnowledgeNode> nodes = builder.buildContext(question, HouseholdRole.ADMINISTRATOR);
        assertThat(nodes.stream().map(KnowledgeNode::entityRef)).containsExactlyElementsOf(
            sections.stream().map(section -> "doc:" + GUIDE + "#" + section).toList());
        for (String section : sections) {
            String expected = source.section(GUIDE, section).orElseThrow().text();
            assertThat(nodes).anyMatch(n -> n.entityRef().endsWith("#" + section) && n.content().equals(expected));
        }
        // Source growth must fail visibly rather than silently hide a required section.
        int sourceBundle = sections.stream().mapToInt(section -> source.section(GUIDE, section).orElseThrow().text().length()).sum();
        assertThat(sourceBundle).isLessThanOrEqualTo(maximumChars);
        assertThat(total(nodes)).isEqualTo(sourceBundle);
        for (HouseholdRole role : Arrays.asList(HouseholdRole.ADULT_HOUSEHOLD_MEMBER, HouseholdRole.CHILD,
                HouseholdRole.KIOSK_DISPLAY, HouseholdRole.SERVICE, null)) {
            assertThat(builder.buildContext(question, role)).as(question + " / " + role).isEmpty();
        }
    }

    private void assertWhole(String question, String category, String section) {
        assertThat(builder.categoryIdFor(question)).as(question).isEqualTo(category);
        String expected = source.section(GUIDE, section).orElseThrow().text();
        List<KnowledgeNode> admin = builder.buildContext(question, HouseholdRole.ADMINISTRATOR);
        assertThat(admin).as(question).anyMatch(n -> n.entityRef().endsWith(GUIDE + "#" + section) && n.content().equals(expected));
        assertThat(total(admin)).as(question).isLessThanOrEqualTo(6000);
        for (HouseholdRole role : Arrays.asList(HouseholdRole.ADULT_HOUSEHOLD_MEMBER, HouseholdRole.CHILD,
                HouseholdRole.KIOSK_DISPLAY, HouseholdRole.SERVICE, null)) {
            assertThat(builder.buildContext(question, role)).as(question + " " + role).noneMatch(n -> n.entityRef().endsWith("#" + section));
        }
    }

    private static int total(List<KnowledgeNode> nodes) {
        return nodes.stream().mapToInt(n -> n.content().length()).sum();
    }

    private static final class NoNodes implements KnowledgeNodeRepository {
        @Override public void upsert(KnowledgeNode node) { }
        @Override public List<KnowledgeNode> findByEntityRef(String entityRef) { return List.of(); }
        @Override public List<KnowledgeNode> loadAll() { return List.of(); }
    }
}
