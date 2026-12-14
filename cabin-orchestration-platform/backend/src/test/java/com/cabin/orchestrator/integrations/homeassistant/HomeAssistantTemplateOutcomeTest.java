package com.cabin.orchestrator.integrations.homeassistant;

import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter.Lookup;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter.Outcome;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.client.ResponseCreator;
import org.springframework.web.client.RestTemplate;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Named.named;
import static org.springframework.test.web.client.ExpectedCount.once;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withException;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

/** W-84: how a template lookup ended, without changing the maps callers get or how often Home Assistant is asked. */
class HomeAssistantTemplateOutcomeTest {

    private static final String ZIGBEE = "{('mqtt', 'zigbee2mqtt_0x00124B00AAAAAAAA')}";
    private static final String ADDRESS = "0x00124b00aaaaaaaa";

    private record Case(Outcome outcome, Map<String, String> values, Map<String, String> addresses,
                        ResponseCreator response) {}

    static Stream<Object> responses() {
        return Stream.of(
            named("empty object", parsed(Map.of(), "{}")),
            named("text and an expected null", new Case(Outcome.PARSED,
                Map.of("sensor.a", ZIGBEE), Map.of("sensor.a", ADDRESS),
                body("{\"sensor.a\":\"" + ZIGBEE + "\",\"sensor.b\":null}"))),
            named("only nulls", parsed(Map.of(), "{\"sensor.a\":null}")),
            named("number value", partial(Map.of("sensor.b", "x"), "{\"sensor.a\":5,\"sensor.b\":\"x\"}")),
            named("object value", partial(Map.of(), "{\"sensor.a\":{}}")),
            named("boolean value", partial(Map.of(), "{\"sensor.a\":true}")),
            named("blank value", partial(Map.of("sensor.a", ""), "{\"sensor.a\":\"\"}")),
            named("blank entity id", partial(Map.of(" ", "x"), "{\" \":\"x\"}")),
            named("text after the object", partial(Map.of("sensor.a", "x"), "{\"sensor.a\":\"x\"} oops")),
            named("second object", partial(Map.of(), "{}{}")),
            named("array", failed(body("[]"))),
            named("string", failed(body("\"x\""))),
            named("number", failed(body("5"))),
            named("null", failed(body("null"))),
            named("truncated", failed(body("{\"sensor.a\":"))),
            named("blank body", failed(body("  "))),
            named("empty body", failed(body(""))),
            named("401", failed(withStatus(HttpStatus.UNAUTHORIZED))),
            named("500", failed(withStatus(HttpStatus.INTERNAL_SERVER_ERROR))),
            named("unreachable", failed(withException(new IOException("refused")))),
            named("no content", failed(withStatus(HttpStatus.NO_CONTENT))),
            named("redirect", failed(withStatus(HttpStatus.FOUND))));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("responses")
    void readDeviceIdsSaysHowTheLookupEnded(Case c) {
        HomeAssistantAdapter adapter = adapter("tok", "tok");
        MockRestServiceServer server = expectOneLookup(adapter, c.response());

        assertThat(adapter.readDeviceIds("cabin")).isEqualTo(new Lookup(c.values(), c.outcome()));
        server.verify();
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("responses")
    void readZigbeeAddressesSaysHowTheLookupEnded(Case c) {
        HomeAssistantAdapter adapter = adapter("tok", "tok");
        MockRestServiceServer server = expectOneLookup(adapter, c.response());

        assertThat(adapter.readZigbeeAddresses("cabin")).isEqualTo(new Lookup(c.addresses(), c.outcome()));
        server.verify();
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("responses")
    void deviceIdsByEntityReturnsTheSameMapInOneRequest(Case c) {
        HomeAssistantAdapter adapter = adapter("tok", "tok");
        MockRestServiceServer server = expectOneLookup(adapter, c.response());

        assertThat(adapter.deviceIdsByEntity("cabin")).isEqualTo(c.values());
        server.verify();
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("responses")
    void zigbeeAddressesByEntityReturnsTheSameMapInOneRequest(Case c) {
        HomeAssistantAdapter adapter = adapter("tok", "tok");
        MockRestServiceServer server = expectOneLookup(adapter, c.response());

        assertThat(adapter.zigbeeAddressesByEntity("cabin")).isEqualTo(c.addresses());
        server.verify();
    }

    @Test
    void anUnconfiguredSiteMakesNoRequest() {
        HomeAssistantAdapter adapter = adapter("", " ");
        MockRestServiceServer server = MockRestServiceServer.bindTo(rest(adapter)).build();

        for (String site : List.of("cabin", "home")) {
            assertThat(adapter.readDeviceIds(site)).isEqualTo(new Lookup(Map.of(), Outcome.NOT_CONFIGURED));
            assertThat(adapter.readZigbeeAddresses(site)).isEqualTo(new Lookup(Map.of(), Outcome.NOT_CONFIGURED));
            assertThat(adapter.deviceIdsByEntity(site)).isEmpty();
            assertThat(adapter.zigbeeAddressesByEntity(site)).isEmpty();
        }
        server.verify();
    }

    @Test
    void oneSiteFailingSaysNothingAboutTheOther() {
        HomeAssistantAdapter adapter = adapter("tok", "tok");
        MockRestServiceServer server = MockRestServiceServer.bindTo(rest(adapter)).build();
        server.expect(once(), requestTo("http://home.test/api/template"))
            .andRespond(withStatus(HttpStatus.INTERNAL_SERVER_ERROR));
        server.expect(once(), requestTo("http://cabin.test/api/template")).andRespond(body("{}"));

        assertThat(adapter.readDeviceIds("home").outcome()).isEqualTo(Outcome.FAILED);
        assertThat(adapter.readDeviceIds("cabin").outcome()).isEqualTo(Outcome.PARSED);
        server.verify();
    }

    private static Case parsed(Map<String, String> values, String json) {
        return new Case(Outcome.PARSED, values, Map.of(), body(json));
    }

    private static Case partial(Map<String, String> values, String json) {
        return new Case(Outcome.PARTIAL, values, Map.of(), body(json));
    }

    private static Case failed(ResponseCreator response) {
        return new Case(Outcome.FAILED, Map.of(), Map.of(), response);
    }

    private static ResponseCreator body(String text) {
        return withSuccess(text, MediaType.TEXT_PLAIN);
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

    private static MockRestServiceServer expectOneLookup(HomeAssistantAdapter adapter, ResponseCreator answer) {
        MockRestServiceServer server = MockRestServiceServer.bindTo(rest(adapter)).build();
        server.expect(once(), requestTo("http://cabin.test/api/template"))
            .andExpect(method(HttpMethod.POST))
            .andRespond(answer);
        return server;
    }
}
