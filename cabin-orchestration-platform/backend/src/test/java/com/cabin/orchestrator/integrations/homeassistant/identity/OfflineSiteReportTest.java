package com.cabin.orchestrator.integrations.homeassistant.identity;

import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter.DiscoveredEntity;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter.Lookup;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter.Outcome;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Remembered;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityReport.Finding;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityReport.Verdict;
import com.cabin.orchestrator.integrations.homeassistant.identity.OfflineSiteReport.Observation;
import com.cabin.orchestrator.integrations.homeassistant.identity.OfflineSiteReport.Readiness;
import com.cabin.orchestrator.integrations.homeassistant.identity.OfflineSiteReport.Reason;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;

import java.time.Instant;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.LongFunction;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Named.named;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

/** W-84 A1: the three poll outcomes fed into the offline identity report. Synthetic ids only. */
class OfflineSiteReportTest {

    private static final String GONE = "sensor.gone";
    private static final String STAYS = "sensor.stays";
    private static final Remembered RECORD = new Remembered(GONE, "cabin", "dev-1", "temperature", "°C", null);

    private static final Instant T0 = Instant.parse("2026-01-01T00:00:00Z");

    /** Runs a quarter hour apart, so two consecutive misses already span the floor. */
    private static Instant at(long run) {
        return T0.plusSeconds(900 * run);
    }

    private final OfflineSiteReport report = new OfflineSiteReport();

    private static DiscoveredEntity entity(String id, String state) {
        return new DiscoveredEntity(id, state, Map.of("device_class", "temperature", "unit_of_measurement", "°C"));
    }

    /** A sound poll listing these ids, each on its own device unless named in {@code devices}. */
    private static Observation poll(String site, long run, Map<String, String> devices, String... ids) {
        Map<String, String> byEntity = new LinkedHashMap<>();
        for (String id : ids) byEntity.put(id, devices.getOrDefault(id, "dev-of-" + id));
        return new Observation(site, run, at(run), Readiness.READY,
            new HomeAssistantAdapter.Poll(Arrays.stream(ids).map(id -> entity(id, "1")).toList(), Outcome.PARSED),
            new Lookup(byEntity, Outcome.PARSED), new Lookup(Map.of(), Outcome.PARSED));
    }

    private static Observation with(long run, String... ids) {
        return poll("cabin", run, Map.of(GONE, "dev-1"), ids);
    }

    private Verdict see(Observation o) {
        return report.observe(List.of(RECORD), o).findings().getFirst().verdict();
    }

    /** Run 1 establishes the baseline, run 2 is the first miss. */
    private void baselineThenFirstMiss() {
        assertThat(see(with(1, GONE, STAYS))).isEqualTo(Verdict.PRESENT);
        assertThat(see(with(2, STAYS))).isEqualTo(Verdict.POLL_INSUFFICIENT);
    }

    @Test
    void absentOnlyAfterABaselineAndTwoConsecutiveStablePolls() {
        baselineThenFirstMiss();

        assertThat(see(with(3, STAYS))).isEqualTo(Verdict.ABSENT);
        assertThat(see(with(4, STAYS))).isEqualTo(Verdict.ABSENT);
    }

    @Test
    void withoutABaselineNothingIsEverAbsent() {
        for (long run = 1; run <= 4; run++) assertThat(see(with(run, STAYS))).isEqualTo(Verdict.POLL_INSUFFICIENT);
    }

    /** A failed site read, deconfiguration or a restart: what was known before no longer counts. */
    static Stream<Object> baselineLost() {
        List<Object> cases = new java.util.ArrayList<>();
        for (Outcome outcome : List.of(Outcome.NOT_CONFIGURED, Outcome.FAILED)) {
            cases.add(named("states " + outcome, (LongFunction<Observation>) run -> {
                Observation o = with(run, STAYS);
                return new Observation("cabin", run, at(run), Readiness.READY,
                    new HomeAssistantAdapter.Poll(List.of(), outcome), o.deviceIds(), o.zigbee());
            }));
        }
        cases.add(named("still starting", (LongFunction<Observation>) run -> ready(with(run, STAYS), Readiness.STARTING)));
        return cases.stream();
    }

    private static Observation ready(Observation o, Readiness readiness) {
        return new Observation(o.site(), o.run(), o.at(), readiness, o.states(), o.deviceIds(), o.zigbee());
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("baselineLost")
    void losingTheSiteDropsTheBaseline(LongFunction<Observation> lost) {
        baselineThenFirstMiss();
        see(lost.apply(3));

        for (long run = 4; run <= 6; run++) assertThat(see(with(run, STAYS))).isEqualTo(Verdict.POLL_INSUFFICIENT);
    }

    static Stream<Object> insufficient() {
        List<Object> cases = new java.util.ArrayList<>();
        for (Outcome outcome : List.of(Outcome.PARTIAL)) {
            cases.add(named("states " + outcome, (LongFunction<Observation>) run -> {
                Observation o = with(run, STAYS);
                return new Observation("cabin", run, at(run), Readiness.READY,
                    new HomeAssistantAdapter.Poll(o.states().entities(), outcome), o.deviceIds(), o.zigbee());
            }));
            cases.add(named("device ids " + outcome, (LongFunction<Observation>) run -> {
                Observation o = with(run, STAYS);
                return new Observation("cabin", run, at(run), Readiness.READY, o.states(), new Lookup(Map.of(), outcome), o.zigbee());
            }));
            cases.add(named("zigbee " + outcome, (LongFunction<Observation>) run -> {
                Observation o = with(run, STAYS);
                return new Observation("cabin", run, at(run), Readiness.READY, o.states(), o.deviceIds(), new Lookup(Map.of(), outcome));
            }));
        }
        cases.add(named("empty inventory", (LongFunction<Observation>) run -> with(run)));
        for (Outcome outcome : List.of(Outcome.NOT_CONFIGURED, Outcome.FAILED)) {
            cases.add(named("device ids " + outcome, (LongFunction<Observation>) run -> {
                Observation o = with(run, STAYS);
                return new Observation("cabin", run, at(run), Readiness.READY, o.states(), new Lookup(Map.of(), outcome),
                    o.zigbee());
            }));
            cases.add(named("zigbee " + outcome, (LongFunction<Observation>) run -> {
                Observation o = with(run, STAYS);
                return new Observation("cabin", run, at(run), Readiness.READY, o.states(), o.deviceIds(),
                    new Lookup(Map.of(), outcome));
            }));
        }
        cases.add(named("readiness unknown", (LongFunction<Observation>) run -> ready(with(run, STAYS), Readiness.UNKNOWN)));
        return cases.stream();
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("insufficient")
    void anInsufficientPollNeverCountsAndResets(LongFunction<Observation> bad) {
        baselineThenFirstMiss();

        assertThat(see(bad.apply(3))).isEqualTo(Verdict.POLL_INSUFFICIENT);
        assertThat(see(with(4, STAYS))).isEqualTo(Verdict.POLL_INSUFFICIENT);
        assertThat(see(with(5, STAYS))).isEqualTo(Verdict.ABSENT);
    }

    @Test
    void aRepeatedOrOlderRunDoesNotCount() {
        baselineThenFirstMiss();

        assertThat(see(with(2, STAYS))).isEqualTo(Verdict.POLL_INSUFFICIENT);
        assertThat(see(with(1, STAYS))).isEqualTo(Verdict.POLL_INSUFFICIENT);
        assertThat(see(with(3, STAYS))).isEqualTo(Verdict.ABSENT);
    }

    @Test
    void aFailedRetryOfTheSameRunResets() {
        baselineThenFirstMiss();
        Observation o = with(2, STAYS);
        see(new Observation("cabin", 2, at(2), Readiness.READY,
            new HomeAssistantAdapter.Poll(List.of(), Outcome.FAILED), o.deviceIds(), o.zigbee()));

        assertThat(see(with(3, STAYS))).isEqualTo(Verdict.POLL_INSUFFICIENT);
    }

    @Test
    void aMissedRunBreaksTheSequence() {
        baselineThenFirstMiss();

        assertThat(see(with(4, STAYS))).isEqualTo(Verdict.POLL_INSUFFICIENT);
        assertThat(see(with(5, STAYS))).isEqualTo(Verdict.ABSENT);
    }

    @Test
    void anInventoryThatIsStillChangingIsNotStable() {
        baselineThenFirstMiss();

        assertThat(see(with(3, STAYS, "sensor.late"))).isEqualTo(Verdict.POLL_INSUFFICIENT);
        assertThat(see(with(4, STAYS, "sensor.late"))).isEqualTo(Verdict.ABSENT);
    }

    @Test
    void reappearanceStartsOver() {
        baselineThenFirstMiss();
        assertThat(see(with(3, GONE, STAYS))).isEqualTo(Verdict.PRESENT);

        assertThat(see(with(4, STAYS))).isEqualTo(Verdict.POLL_INSUFFICIENT);
        assertThat(see(with(5, STAYS))).isEqualTo(Verdict.ABSENT);
    }

    @Test
    void afterARestartThereIsNoBaseline() {
        baselineThenFirstMiss();
        OfflineSiteReport restarted = new OfflineSiteReport();

        for (long run = 3; run <= 5; run++) {
            assertThat(restarted.observe(List.of(RECORD), with(run, STAYS)).findings())
                .extracting(Finding::verdict).containsExactly(Verdict.POLL_INSUFFICIENT);
        }
    }

    @Test
    void anotherSiteNeitherCountsNorResets() {
        baselineThenFirstMiss();
        assertThat(see(poll("home", 3, Map.of(), STAYS))).isEqualTo(Verdict.POLL_INSUFFICIENT);
        see(new Observation("home", 4, at(4), Readiness.READY, new HomeAssistantAdapter.Poll(List.of(), Outcome.FAILED),
            new Lookup(Map.of(), Outcome.FAILED), new Lookup(Map.of(), Outcome.FAILED)));

        assertThat(see(with(3, STAYS))).isEqualTo(Verdict.ABSENT);
    }

    @Test
    void anUnnamedSiteKeepsNothing() {
        for (long run = 1; run <= 2; run++) see(poll(" ", run, Map.of(GONE, "dev-1"), GONE, STAYS));

        assertThat(see(with(3, STAYS))).isEqualTo(Verdict.POLL_INSUFFICIENT);
        assertThat(see(with(4, STAYS))).isEqualTo(Verdict.POLL_INSUFFICIENT);
    }

    @Test
    void unavailableIsPresentNotAbsent() {
        for (String state : List.of("unavailable", "unknown", "null")) {
            Observation o = with(1, GONE);
            assertThat(see(new Observation("cabin", 1, at(1), Readiness.READY,
                new HomeAssistantAdapter.Poll(List.of(entity(GONE, state)), Outcome.PARSED), o.deviceIds(), o.zigbee())))
                .as(state).isEqualTo(Verdict.PRESENT_UNAVAILABLE);
        }
    }

    /** Nothing read today says what a channel measures, so a new id on the same device is never proposed. */
    @Test
    void aNewIdOnTheSameDeviceIsAmbiguousNotASuccessor() {
        Map<String, String> devices = Map.of(GONE, "dev-1", "sensor.new", "dev-1");
        see(poll("cabin", 1, devices, GONE, STAYS));
        assertThat(see(poll("cabin", 2, devices, STAYS, "sensor.new"))).isEqualTo(Verdict.POLL_INSUFFICIENT);

        assertThat(report.observe(List.of(RECORD), poll("cabin", 3, devices, STAYS, "sensor.new")).findings())
            .containsExactly(new Finding(GONE, Verdict.AMBIGUOUS, List.of("sensor.new")));
    }

    private Set<Reason> whyNot(Observation o) {
        return report.observe(List.of(RECORD), o).why().getOrDefault(GONE, Set.of());
    }

    private static Observation minute(long run, String... ids) {
        Observation o = with(run, ids);
        return new Observation(o.site(), run, T0.plusSeconds(60 * run), o.readiness(), o.states(), o.deviceIds(),
            o.zigbee());
    }

    @Test
    void absenceNeedsFifteenMinutesFromTheFirstMiss() {
        see(minute(1, GONE, STAYS));
        for (long run = 2; run <= 16; run++) {
            assertThat(see(minute(run, STAYS))).as("run " + run).isEqualTo(Verdict.POLL_INSUFFICIENT);
        }

        assertThat(see(minute(17, STAYS))).isEqualTo(Verdict.ABSENT);
    }

    /** The review's counterexample: a retry that shows the record again must not be thrown away. */
    @Test
    void aRetryOfTheSameRunThatContradictsItStartsOver() {
        see(with(1, GONE, STAYS));
        see(with(2, STAYS));
        see(with(2, GONE, STAYS));

        assertThat(see(with(3, STAYS))).isEqualTo(Verdict.POLL_INSUFFICIENT);
        assertThat(see(with(4, STAYS))).isEqualTo(Verdict.ABSENT);
    }

    @Test
    void aRetryThatDisagreesOnlyOnDeviceIdsStartsOver() {
        see(with(1, GONE, STAYS));
        see(with(2, STAYS));
        see(poll("cabin", 2, Map.of(STAYS, "dev-other"), STAYS));

        assertThat(see(with(3, STAYS))).isEqualTo(Verdict.POLL_INSUFFICIENT);
    }

    @Test
    void severalMissingTogetherIsNeverAbsence() {
        see(with(1, GONE, "sensor.gone_too", STAYS));
        for (long run = 2; run <= 5; run++) assertThat(see(with(run, STAYS))).isEqualTo(Verdict.POLL_INSUFFICIENT);

        assertThat(whyNot(with(6, STAYS))).containsExactly(Reason.SEVERAL_MISSING);
    }

    @Test
    void theSnapshotIsNotRatchetedDownByLosingOneAtATime() {
        see(with(1, GONE, "sensor.gone_too", STAYS));
        see(with(2, "sensor.gone_too", STAYS));
        assertThat(see(with(3, "sensor.gone_too", STAYS))).isEqualTo(Verdict.ABSENT);
        see(with(4, STAYS));

        assertThat(see(with(5, STAYS))).isEqualTo(Verdict.POLL_INSUFFICIENT);
    }

    @Test
    void deviceIdsCollapsingToNothingBlocks() {
        see(with(1, GONE, STAYS));
        for (long run = 2; run <= 4; run++) {
            Observation o = with(run, STAYS);
            Observation none = new Observation("cabin", run, at(run), Readiness.READY, o.states(),
                new Lookup(Map.of(), Outcome.PARSED), o.zigbee());
            assertThat(whyNot(none)).as("run " + run).contains(Reason.DEVICE_ID_COVERAGE_LOST);
        }
    }

    @Test
    void theReasonForNotJudgingIsReported() {
        assertThat(whyNot(with(1, STAYS))).containsExactlyInAnyOrder(Reason.NO_BASELINE, Reason.NOT_YET_CONFIRMED);
        assertThat(whyNot(ready(with(2, STAYS), Readiness.UNKNOWN))).contains(Reason.NOT_KNOWN_READY);
        Observation o = with(3, STAYS);
        assertThat(whyNot(new Observation("cabin", 3, at(3), Readiness.READY,
            new HomeAssistantAdapter.Poll(o.states().entities(), Outcome.PARTIAL), o.deviceIds(),
            new Lookup(Map.of(), Outcome.FAILED))))
            .contains(Reason.STATES_NOT_PARSED, Reason.ZIGBEE_NOT_PARSED)
            .doesNotContain(Reason.DEVICE_IDS_NOT_PARSED);
        assertThat(report.observe(List.of(RECORD), with(4, GONE, STAYS)).why()).isEmpty();
    }

    private static final String NEW = "sensor.new";
    private static final String OTHER = "sensor.other";

    /** A sound poll in which the named ids have no device id. */
    private static Observation without(Observation o, String... unmapped) {
        Map<String, String> byEntity = new LinkedHashMap<>(o.deviceIds().byEntity());
        for (String id : unmapped) byEntity.remove(id);
        return new Observation(o.site(), o.run(), o.at(), o.readiness(), o.states(),
            new Lookup(byEntity, Outcome.PARSED), o.zigbee());
    }

    @Test
    void aRenameWhoseNewIdHasNoDeviceIdIsNotAbsence() {
        see(with(1, GONE, STAYS));
        for (long run = 2; run <= 6; run++) {
            Observation o = without(with(run, STAYS, NEW), NEW);
            assertThat(see(o)).as("run " + run).isEqualTo(Verdict.POLL_INSUFFICIENT);
        }

        assertThat(whyNot(without(with(7, STAYS, NEW), NEW))).contains(Reason.NEW_ENTITY_WITHOUT_DEVICE_ID);
    }

    @Test
    void aRemainingEntityLosingItsDeviceIdBlocks() {
        see(with(1, GONE, STAYS, OTHER));
        for (long run = 2; run <= 6; run++) {
            assertThat(see(without(with(run, STAYS, OTHER), OTHER))).as("run " + run)
                .isEqualTo(Verdict.POLL_INSUFFICIENT);
        }
        assertThat(whyNot(without(with(7, STAYS, OTHER), OTHER))).contains(Reason.DEVICE_ID_LOST);

        assertThat(see(with(8, STAYS, OTHER))).isEqualTo(Verdict.POLL_INSUFFICIENT);
        assertThat(see(with(9, STAYS, OTHER))).isEqualTo(Verdict.ABSENT);
    }

    /** Once the new id is mapped the sequence starts again, and the mapping decides. */
    @ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({"dev-1,AMBIGUOUS", "dev-9,ABSENT"})
    void theNewIdGainingItsDeviceIdRestartsTheSequence(String device, Verdict then) {
        Map<String, String> devices = Map.of(GONE, "dev-1", NEW, device);
        see(with(1, GONE, STAYS));
        see(without(with(2, STAYS, NEW), NEW));
        see(without(with(3, STAYS, NEW), NEW));

        assertThat(see(poll("cabin", 4, devices, STAYS, NEW))).isEqualTo(Verdict.POLL_INSUFFICIENT);
        assertThat(see(poll("cabin", 5, devices, STAYS, NEW))).isEqualTo(then);
    }

    @Test
    void anEntityThatNeverHadADeviceIdDoesNotBlock() {
        see(without(with(1, GONE, STAYS, OTHER), OTHER));
        see(without(with(2, STAYS, OTHER), OTHER));

        assertThat(see(without(with(3, STAYS, OTHER), OTHER))).isEqualTo(Verdict.ABSENT);
    }

    @Test
    void anUnmappedEntityAtAnotherSiteDoesNotBlock() {
        baselineThenFirstMiss();
        see(without(poll("home", 3, Map.of(), STAYS, NEW), NEW));

        assertThat(see(with(3, STAYS))).isEqualTo(Verdict.ABSENT);
    }

    @Test
    void theAdaptersOwnReadsFeedTheReport() {
        HomeAssistantAdapter adapter = new HomeAssistantAdapter();
        ReflectionTestUtils.setField(adapter, "cabinHaUrl", "http://cabin.test");
        ReflectionTestUtils.setField(adapter, "cabinHaToken", "tok");
        MockRestServiceServer server = MockRestServiceServer
            .bindTo((RestTemplate) ReflectionTestUtils.getField(adapter, "rest")).build();
        server.expect(requestTo("http://cabin.test/api/states")).andRespond(withSuccess(
            "[{\"entity_id\":\"sensor.gone\",\"state\":\"1\",\"attributes\":{\"device_class\":\"temperature\","
                + "\"unit_of_measurement\":\"°C\"}}]", MediaType.APPLICATION_JSON));
        server.expect(requestTo("http://cabin.test/api/template"))
            .andRespond(withSuccess("{\"sensor.gone\":\"dev-1\"}", MediaType.APPLICATION_JSON));
        server.expect(requestTo("http://cabin.test/api/template"))
            .andRespond(withSuccess("{\"sensor.gone\":null}", MediaType.APPLICATION_JSON));

        Observation o = new Observation("cabin", 1, at(1), Readiness.READY, adapter.read("cabin"),
            adapter.readDeviceIds("cabin"), adapter.readZigbeeAddresses("cabin"));

        assertThat(see(o)).isEqualTo(Verdict.PRESENT);
        server.verify();
    }
}
