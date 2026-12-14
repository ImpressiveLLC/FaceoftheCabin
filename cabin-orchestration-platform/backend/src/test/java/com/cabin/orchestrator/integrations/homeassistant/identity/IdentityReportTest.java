package com.cabin.orchestrator.integrations.homeassistant.identity;

import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Outcome;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Poll;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Quantity;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Remembered;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Seen;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityReport.Finding;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityReport.Verdict;
import org.junit.jupiter.api.Test;

import java.util.Arrays;
import java.util.List;

import static com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Quantity.AMBIENT_TEMPERATURE;
import static com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Quantity.DEW_POINT;
import static org.assertj.core.api.Assertions.assertThat;

/** W-84: what an identity report may claim, on synthetic fixtures. */
class IdentityReportTest {

    private static final String OLD = "sensor.old";

    // ---- presence ----

    @Test
    void theSameEntityOnTheSameDeviceIsPresent() {
        assertThat(one(remembered(null), complete(seen(OLD, "5", "d1", null)))).isEqualTo(Verdict.PRESENT);
    }

    @Test
    void anUnavailableOrUnknownEntityIsPresentWithoutProofOfHealth() {
        for (String state : List.of("unavailable", "unknown")) {
            assertThat(one(remembered(null), complete(new Seen(OLD, state, "d1", null, null, null))))
                .isEqualTo(Verdict.PRESENT_UNAVAILABLE);
        }
    }

    @Test
    void theSameEntityIdWithoutADeviceIdOnEitherSideIsUnverified() {
        assertThat(one(remembered(null), complete(seen(OLD, "5", null, null)))).isEqualTo(Verdict.PRESENT_UNVERIFIED);
        assertThat(one(new Remembered(OLD, "cabin", null, "temperature", "°C", null),
            complete(seen(OLD, "5", "d1", null)))).isEqualTo(Verdict.PRESENT_UNVERIFIED);
    }

    @Test
    void aReusedEntityIdIsFlaggedByDeviceClassOrQuantity() {
        assertThat(one(remembered(null), complete(seen(OLD, "5", "d2", null)))).isEqualTo(Verdict.IDENTITY_CHANGED);
        assertThat(one(remembered(null), complete(new Seen(OLD, "5", "d1", "humidity", "%", null))))
            .isEqualTo(Verdict.IDENTITY_CHANGED);
        assertThat(one(remembered(AMBIENT_TEMPERATURE), complete(seen(OLD, "5", "d1", DEW_POINT))))
            .isEqualTo(Verdict.IDENTITY_CHANGED);
    }

    @Test
    void aChangedUnitAloneIsUnverifiedNotChanged() {
        assertThat(one(remembered(null), complete(new Seen(OLD, "41", "d1", "temperature", "°F", null))))
            .isEqualTo(Verdict.PRESENT_UNVERIFIED);
    }

    // ---- what a poll can say about absence ----

    @Test
    void aFailedOrPartialPollSaysNothingAboutAbsence() {
        for (Outcome outcome : List.of(Outcome.FAILED, Outcome.PARTIAL)) {
            assertThat(one(remembered(null), new Poll("cabin", outcome, List.of())))
                .isEqualTo(Verdict.POLL_INSUFFICIENT);
        }
    }

    @Test
    void aPartialPollStillShowsPresenceButProposesNothing() {
        List<Seen> listed = List.of(seen("sensor.new", "5", "d1", AMBIENT_TEMPERATURE));

        assertThat(one(remembered(AMBIENT_TEMPERATURE), new Poll("cabin", Outcome.PARTIAL, listed)))
            .isEqualTo(Verdict.POLL_INSUFFICIENT);
        assertThat(one(remembered(null), new Poll("cabin", Outcome.PARTIAL, List.of(seen(OLD, "5", "d1", null)))))
            .isEqualTo(Verdict.PRESENT);
    }

    @Test
    void aCompleteEmptyPollMeansAbsent() {
        assertThat(one(remembered(null), complete())).isEqualTo(Verdict.ABSENT);
    }

    @Test
    void anotherSitesPollSaysNothingAndSuppliesNoSuccessor() {
        assertThat(one(remembered(AMBIENT_TEMPERATURE),
            new Poll("home", Outcome.COMPLETE, List.of(seen("sensor.new", "5", "d1", AMBIENT_TEMPERATURE)))))
            .isEqualTo(Verdict.POLL_INSUFFICIENT);
    }

    // ---- successors ----

    @Test
    void classUnitAndDeviceAloneNeverProposeASuccessor() {
        // The dew point and the ambient channel of one device look the same.
        Finding finding = report(remembered(null), complete(seen("sensor.new", "5", "d1", null))).getFirst();

        assertThat(finding.verdict()).isEqualTo(Verdict.AMBIGUOUS);
        assertThat(finding.candidates()).containsExactly("sensor.new");
    }

    @Test
    void quantityEvidencePicksTheOneChannelAmongSeveral() {
        Finding finding = report(remembered(AMBIENT_TEMPERATURE), complete(
            seen("sensor.new_air", "5", "d1", AMBIENT_TEMPERATURE), seen("sensor.new_dew", "2", "d1", DEW_POINT)))
            .getFirst();

        assertThat(finding.verdict()).isEqualTo(Verdict.POSSIBLE_SUCCESSOR);
        assertThat(finding.candidates()).containsExactly("sensor.new_air");
    }

    @Test
    void aSecondChannelWithoutQuantityEvidenceKeepsItAmbiguous() {
        Finding finding = report(remembered(AMBIENT_TEMPERATURE), complete(
            seen("sensor.new_air", "5", "d1", AMBIENT_TEMPERATURE), seen("sensor.other", "2", "d1", null)))
            .getFirst();

        assertThat(finding.verdict()).isEqualTo(Verdict.AMBIGUOUS);
        assertThat(finding.candidates()).containsExactlyInAnyOrder("sensor.new_air", "sensor.other");
    }

    @Test
    void aChannelOfADifferentQuantityIsNotACandidate() {
        assertThat(one(remembered(AMBIENT_TEMPERATURE), complete(seen("sensor.new_dew", "2", "d1", DEW_POINT))))
            .isEqualTo(Verdict.ABSENT);
    }

    @Test
    void anUnavailableEntityThatLostItsClassStaysAPossibility() {
        Finding finding = report(remembered(AMBIENT_TEMPERATURE),
            complete(new Seen("sensor.new", "unavailable", "d1", null, null, null))).getFirst();

        assertThat(finding.verdict()).isEqualTo(Verdict.AMBIGUOUS);
    }

    @Test
    void aRecordWithNoDeviceIdIsNeverGivenASuccessor() {
        assertThat(one(new Remembered(OLD, "cabin", null, "temperature", "°C", AMBIENT_TEMPERATURE),
            complete(seen("sensor.new", "5", "d1", AMBIENT_TEMPERATURE)))).isEqualTo(Verdict.ABSENT);
    }

    @Test
    void namesAndSuffixesPlayNoPart() {
        assertThat(one(remembered(AMBIENT_TEMPERATURE),
            complete(seen("sensor.old_2", "5", "d9", AMBIENT_TEMPERATURE)))).isEqualTo(Verdict.ABSENT);
    }

    @Test
    void anEntityThatAlreadyHasARecordIsNoSuccessor() {
        Remembered other = new Remembered("sensor.other", "cabin", "d1", "temperature", "°C", AMBIENT_TEMPERATURE);

        List<Finding> findings = IdentityReport.of(List.of(remembered(AMBIENT_TEMPERATURE), other),
            complete(seen("sensor.other", "5", "d1", AMBIENT_TEMPERATURE)));

        assertThat(findings).extracting(Finding::verdict).containsExactly(Verdict.ABSENT, Verdict.PRESENT);
    }

    @Test
    void twoLostRecordsClaimingOneEntityAreBothAmbiguous() {
        Remembered twin = new Remembered("sensor.twin", "cabin", "d1", "temperature", "°C", AMBIENT_TEMPERATURE);

        List<Finding> findings = IdentityReport.of(List.of(remembered(AMBIENT_TEMPERATURE), twin),
            complete(seen("sensor.new", "5", "d1", AMBIENT_TEMPERATURE)));

        assertThat(findings).extracting(Finding::verdict).containsExactly(Verdict.AMBIGUOUS, Verdict.AMBIGUOUS);
    }

    // ---- blank and missing values ----

    @Test
    void blankDeviceIdsNeverMatchEachOther() {
        for (String blank : new String[] {"", "  "}) {
            Remembered gone = new Remembered(OLD, "cabin", blank, "temperature", "°C", AMBIENT_TEMPERATURE);
            assertThat(one(gone, complete(seen("sensor.new", "5", blank, AMBIENT_TEMPERATURE))))
                .isEqualTo(Verdict.ABSENT);
            assertThat(one(gone, complete(seen(OLD, "5", "d1", AMBIENT_TEMPERATURE))))
                .isEqualTo(Verdict.PRESENT_UNVERIFIED);
        }
    }

    @Test
    void blankClassOrUnitProvesNothing() {
        for (String blank : new String[] {"", " ", null}) {
            assertThat(one(new Remembered(OLD, "cabin", "d1", blank, "°C", AMBIENT_TEMPERATURE),
                complete(new Seen("sensor.new", "5", "d1", blank, "°C", AMBIENT_TEMPERATURE))))
                .isEqualTo(Verdict.AMBIGUOUS);
            assertThat(one(new Remembered(OLD, "cabin", "d1", "temperature", blank, AMBIENT_TEMPERATURE),
                complete(new Seen("sensor.new", "5", "d1", "temperature", blank, AMBIENT_TEMPERATURE))))
                .isEqualTo(Verdict.AMBIGUOUS);
        }
    }

    @Test
    void aMissingUnitOnBothSidesIsUnverified() {
        assertThat(one(new Remembered(OLD, "cabin", "d1", "temperature", null, null),
            complete(new Seen(OLD, "5", "d1", "temperature", null, null)))).isEqualTo(Verdict.PRESENT_UNVERIFIED);
    }

    @Test
    void aMissingStateIsNoProofOfHealth() {
        for (String state : new String[] {null, "", " "}) {
            assertThat(one(remembered(null), complete(new Seen(OLD, state, "d1", "temperature", "°C", null))))
                .isEqualTo(Verdict.PRESENT_UNAVAILABLE);
        }
    }

    @Test
    void aMissingSiteOrEntityIdNeverMatches() {
        for (String blank : new String[] {"", null}) {
            Remembered noSite = new Remembered(OLD, blank, "d1", "temperature", "°C", null);
            assertThat(one(noSite, new Poll(blank, Outcome.COMPLETE, List.of(seen(OLD, "5", "d1", null)))))
                .isEqualTo(Verdict.POLL_INSUFFICIENT);
            Remembered noId = new Remembered(blank, "cabin", "d1", "temperature", "°C", null);
            assertThat(one(noId, complete(seen(blank, "5", "d1", null)))).isEqualTo(Verdict.POLL_INSUFFICIENT);
        }
    }

    @Test
    void aRowWithoutAnEntityIdMakesAbsenceUnknownAndIsNoSuccessor() {
        assertThat(one(remembered(AMBIENT_TEMPERATURE), complete(seen(" ", "5", "d1", AMBIENT_TEMPERATURE))))
            .isEqualTo(Verdict.POLL_INSUFFICIENT);
    }

    // ---- conflicting rows ----

    @Test
    void conflictingRowsForOneEntityAreAmbiguousInEitherOrder() {
        Seen mine = seen(OLD, "5", "d1", null);
        Seen other = seen(OLD, "5", "d2", null);

        assertThat(one(remembered(null), complete(mine, other))).isEqualTo(Verdict.AMBIGUOUS);
        assertThat(one(remembered(null), complete(other, mine))).isEqualTo(Verdict.AMBIGUOUS);
    }

    @Test
    void aRepeatedIdWithConflictingRowsIsNeverAProvenSuccessor() {
        Seen match = seen("sensor.new", "5", "d1", AMBIENT_TEMPERATURE);
        Seen other = seen("sensor.new", "5", "d9", DEW_POINT);

        for (Poll poll : List.of(complete(match, other), complete(other, match))) {
            Finding finding = report(remembered(AMBIENT_TEMPERATURE), poll).getFirst();
            assertThat(finding.verdict()).isEqualTo(Verdict.AMBIGUOUS);
            assertThat(finding.candidates()).containsExactly("sensor.new");
        }
    }

    @Test
    void identicalRepeatedRowsChangeNothing() {
        assertThat(one(remembered(null), complete(seen(OLD, "5", "d1", null), seen(OLD, "5", "d1", null))))
            .isEqualTo(Verdict.PRESENT);
    }

    @Test
    void aRepeatedRecordDoesNotClaimASuccessorAlone() {
        List<Finding> findings = IdentityReport.of(
            List.of(remembered(AMBIENT_TEMPERATURE), remembered(AMBIENT_TEMPERATURE)),
            complete(seen("sensor.new", "5", "d1", AMBIENT_TEMPERATURE)));

        assertThat(findings).extracting(Finding::verdict).containsExactly(Verdict.AMBIGUOUS, Verdict.AMBIGUOUS);
    }

    // ---- helpers ----

    private static Remembered remembered(Quantity quantity) {
        return new Remembered(OLD, "cabin", "d1", "temperature", "°C", quantity);
    }

    private static Seen seen(String entityId, String state, String haDeviceId, Quantity quantity) {
        return new Seen(entityId, state, haDeviceId, "temperature", "°C", quantity);
    }

    private static Poll complete(Seen... seen) {
        return new Poll("cabin", Outcome.COMPLETE, Arrays.asList(seen));
    }

    private static List<Finding> report(Remembered remembered, Poll poll) {
        return IdentityReport.of(List.of(remembered), poll);
    }

    private static Verdict one(Remembered remembered, Poll poll) {
        return report(remembered, poll).getFirst().verdict();
    }
}
