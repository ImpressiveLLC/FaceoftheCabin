package com.cabin.orchestrator.integrations.homeassistant;

import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter.Outcome;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter.Poll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.client.ResponseCreator;
import org.springframework.web.client.RestTemplate;

import java.io.IOException;
import java.util.List;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Named.named;
import static org.springframework.test.web.client.ExpectedCount.once;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withException;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

/** W-84: how a state poll ended, without changing what {@code discover} returns or how often Home Assistant is asked. */
class HomeAssistantPollOutcomeTest {

    private static final String GOOD = "{\"entity_id\":\"sensor.a\",\"state\":\"1\",\"attributes\":{}}";

    private record Case(Outcome outcome, List<String> entityIds, ResponseCreator response) {}

    static Stream<Object> responses() {
        return Stream.of(
            named("empty list", new Case(Outcome.PARSED, List.of(), json("[]"))),
            named("rows", new Case(Outcome.PARSED, List.of("sensor.a"), json("[" + GOOD + "]"))),
            named("row that is not an object", new Case(Outcome.PARTIAL, List.of("sensor.a"), json("[1," + GOOD + "]"))),
            named("row with no id", new Case(Outcome.PARTIAL, List.of("null"), json("[{\"state\":\"1\"}]"))),
            named("null id", new Case(Outcome.PARTIAL, List.of("null"), json("[{\"entity_id\":null}]"))),
            named("blank id", new Case(Outcome.PARTIAL, List.of(" "), json("[{\"entity_id\":\" \"}]"))),
            named("numeric id", new Case(Outcome.PARTIAL, List.of("5"), json("[{\"entity_id\":5}]"))),
            named("401", new Case(Outcome.FAILED, List.of(), withStatus(HttpStatus.UNAUTHORIZED))),
            named("500", new Case(Outcome.FAILED, List.of(), withStatus(HttpStatus.INTERNAL_SERVER_ERROR))),
            named("unreachable", new Case(Outcome.FAILED, List.of(), withException(new IOException("refused")))),
            named("body that is not a list", new Case(Outcome.FAILED, List.of(), json("{}"))),
            named("null body", new Case(Outcome.FAILED, List.of(), json("null"))),
            named("no content", new Case(Outcome.FAILED, List.of(), withStatus(HttpStatus.NO_CONTENT))),
            named("redirect", new Case(Outcome.FAILED, List.of(), withStatus(HttpStatus.FOUND))));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("responses")
    void readSaysHowThePollEndedInOneRequest(Case c) {
        HomeAssistantAdapter adapter = adapter("tok", "tok");
        MockRestServiceServer server = expectOneRead(adapter, "http://cabin.test", c.response());

        Poll poll = adapter.read("cabin");

        assertThat(poll.outcome()).isEqualTo(c.outcome());
        assertThat(poll.entities()).extracting(HomeAssistantAdapter.DiscoveredEntity::entityId)
            .isEqualTo(c.entityIds());
        server.verify();
    }

    /** Its own adapter and server: comparing the two methods must not be two requests in one poll. */
    @ParameterizedTest(name = "{0}")
    @MethodSource("responses")
    void discoverReturnsTheSameEntitiesInOneRequest(Case c) {
        HomeAssistantAdapter adapter = adapter("tok", "tok");
        MockRestServiceServer server = expectOneRead(adapter, "http://cabin.test", c.response());

        assertThat(adapter.discover("cabin")).extracting(HomeAssistantAdapter.DiscoveredEntity::entityId)
            .isEqualTo(c.entityIds());
        server.verify();
    }

    @Test
    void anUnconfiguredSiteMakesNoRequest() {
        HomeAssistantAdapter adapter = adapter("", " ");
        MockRestServiceServer server = MockRestServiceServer.bindTo(rest(adapter)).build();

        for (String site : List.of("cabin", "home")) {
            assertThat(adapter.read(site)).isEqualTo(new Poll(List.of(), Outcome.NOT_CONFIGURED));
            assertThat(adapter.discover(site)).isEmpty();
        }
        server.verify();
    }

    @Test
    void oneSiteFailingSaysNothingAboutTheOther() {
        HomeAssistantAdapter adapter = adapter("tok", "tok");
        MockRestServiceServer server = MockRestServiceServer.bindTo(rest(adapter)).build();
        server.expect(once(), requestTo("http://home.test/api/states"))
            .andRespond(withStatus(HttpStatus.INTERNAL_SERVER_ERROR));
        server.expect(once(), requestTo("http://cabin.test/api/states")).andRespond(json("[]"));

        assertThat(adapter.read("home").outcome()).isEqualTo(Outcome.FAILED);
        assertThat(adapter.read("cabin").outcome()).isEqualTo(Outcome.PARSED);
        server.verify();
    }

    private static ResponseCreator json(String body) {
        return withSuccess(body, MediaType.APPLICATION_JSON);
    }

    private static HomeAssistantAdapter adapter(String cabinToken, String homeToken) {
        HomeAssistantAdapter adapter = new HomeAssistantAdapter();
        ReflectionTestUtils.setField(adapter, "cabinHaUrl", "http://cabin.test");
        ReflectionTestUtils.setField(adapter, "homeHaUrl", "http://home.test");
        ReflectionTestUtils.setField(adapter, "cabinHaToken", cabinToken);
        ReflectionTestUtils.setField(adapter, "homeHaToken", homeToken);
        return adapter;
    }

    private static RestTemplate rest(HomeAssistantAdapter adapter) {
        return (RestTemplate) ReflectionTestUtils.getField(adapter, "rest");
    }

    private static MockRestServiceServer expectOneRead(HomeAssistantAdapter adapter, String url, ResponseCreator answer) {
        MockRestServiceServer server = MockRestServiceServer.bindTo(rest(adapter)).build();
        server.expect(once(), requestTo(url + "/api/states")).andRespond(answer);
        return server;
    }
}
