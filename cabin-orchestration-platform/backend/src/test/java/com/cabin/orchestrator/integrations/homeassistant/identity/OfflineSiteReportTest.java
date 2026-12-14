package com.cabin.orchestrator.integrations.homeassistant.identity;

import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter.DiscoveredEntity;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter.Lookup;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter.Outcome;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Remembered;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityReport.Finding;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityReport.Verdict;
import com.cabin.orchestrator.integrations.homeassistant.identity.OfflineSiteReport.Observation;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;

import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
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

    private final OfflineSiteReport report = new OfflineSiteReport();

    private static DiscoveredEntity entity(String id, String state) {
        return new DiscoveredEntity(id, state, Map.of("device_class", "temperature", "unit_of_measurement", "°C"));
    }

    /** A sound poll listing these ids, each on its own device unless named in {@code devices}. */
    private static Observation poll(String site, long run, Map<String, String> devices, String... ids) {
        Map<String, String> byEntity = new LinkedHashMap<>();
        for (String id : ids) byEntity.put(id, devices.getOrDefault(id, "dev-of-" + id));
        return new Observation(site, run, false,
            new HomeAssistantAdapter.Poll(Arrays.stream(ids).map(id -> entity(id, "1")).toList(), Outcome.PARSED),
            new Lookup(byEntity, Outcome.PARSED), new Lookup(Map.of(), Outcome.PARSED));
    }

    private static Observation with(long run, String... ids) {
        return poll("cabin", run, Map.of(GONE, "dev-1"), ids);
    }

    private Verdict see(Observation o) {
        return report.observe(List.of(RECORD), o).getFirst().verdict();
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

    static Stream<Object> insufficient() {
        List<Object> cases = new java.util.ArrayList<>();
        for (Outcome outcome : List.of(Outcome.NOT_CONFIGURED, Outcome.FAILED, Outcome.PARTIAL)) {
            cases.add(named("states " + outcome, (LongFunction<Observation>) run -> {
                Observation o = with(run, STAYS);
                return new Observation("cabin", run, false,
                    new HomeAssistantAdapter.Poll(o.states().entities(), outcome), o.deviceIds(), o.zigbee());
            }));
            cases.add(named("device ids " + outcome, (LongFunction<Observation>) run -> {
                Observation o = with(run, STAYS);
                return new Observation("cabin", run, false, o.states(), new Lookup(Map.of(), outcome), o.zigbee());
            }));
            cases.add(named("zigbee " + outcome, (LongFunction<Observation>) run -> {
                Observation o = with(run, STAYS);
                return new Observation("cabin", run, false, o.states(), o.deviceIds(), new Lookup(Map.of(), outcome));
            }));
        }
        cases.add(named("empty inventory", (LongFunction<Observation>) run -> with(run)));
        cases.add(named("still starting", (LongFunction<Observation>) run -> {
            Observation o = with(run, STAYS);
            return new Observation("cabin", run, true, o.states(), o.deviceIds(), o.zigbee());
        }));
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
        see(new Observation("cabin", 2, false,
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
            assertThat(restarted.observe(List.of(RECORD), with(run, STAYS)))
                .extracting(Finding::verdict).containsExactly(Verdict.POLL_INSUFFICIENT);
        }
    }

    @Test
    void anotherSiteNeitherCountsNorResets() {
        baselineThenFirstMiss();
        assertThat(see(poll("home", 3, Map.of(), STAYS))).isEqualTo(Verdict.POLL_INSUFFICIENT);
        see(new Observation("home", 4, false, new HomeAssistantAdapter.Poll(List.of(), Outcome.FAILED),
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
            assertThat(see(new Observation("cabin", 1, false,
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

        assertThat(report.observe(List.of(RECORD), poll("cabin", 3, devices, STAYS, "sensor.new")))
            .containsExactly(new Finding(GONE, Verdict.AMBIGUOUS, List.of("sensor.new")));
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

        Observation o = new Observation("cabin", 1, false, adapter.read("cabin"),
            adapter.readDeviceIds("cabin"), adapter.readZigbeeAddresses("cabin"));

        assertThat(see(o)).isEqualTo(Verdict.PRESENT);
        server.verify();
    }
}
