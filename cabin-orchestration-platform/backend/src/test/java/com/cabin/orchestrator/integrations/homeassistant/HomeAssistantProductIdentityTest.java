package com.cabin.orchestrator.integrations.homeassistant;

import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter.Outcome;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter.ProductIdentity;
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
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Named.named;
import static org.springframework.test.web.client.ExpectedCount.once;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withException;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

/** W-84 B1: how the on-demand vendor and model read ended, without changing what {@code productIdentity} returns. */
class HomeAssistantProductIdentityTest {

    private static final Map<String, Object> BLANK = pair("", "");
    private static final Map<String, Object> NONE = Map.of();

    private record Case(Outcome outcome, Map<String, Object> identity, ResponseCreator response) {}

    private static Map<String, Object> pair(String vendor, String model) {
        return Map.of("vendor", vendor, "model", model);
    }

    static Stream<Object> responses() {
        return Stream.of(
            named("no device", read(Outcome.PARSED, BLANK, "{}")),
            named("all fields", read(Outcome.PARSED, pair("Acme", "M1"),
                "{\"manufacturer\":\"Acme\",\"model_id\":\"M1\",\"model\":\"Meter\"}")),
            named("null model_id falls back", read(Outcome.PARSED, pair("Acme", "Meter"),
                "{\"manufacturer\":\"Acme\",\"model_id\":null,\"model\":\"Meter\"}")),
            named("all null", read(Outcome.PARSED, BLANK, "{\"manufacturer\":null,\"model_id\":null,\"model\":null}")),
            named("blank model_id falls back", read(Outcome.PARTIAL, pair("Acme", "Meter"),
                "{\"manufacturer\":\"Acme\",\"model_id\":\" \",\"model\":\"Meter\"}")),
            named("number model_id falls back", read(Outcome.PARTIAL, pair("Acme", "Meter"),
                "{\"manufacturer\":\"Acme\",\"model_id\":5,\"model\":\"Meter\"}")),
            named("blank vendor", read(Outcome.PARTIAL, pair("", "M1"), "{\"manufacturer\":\"\",\"model_id\":\"M1\"}")),
            named("number vendor", read(Outcome.PARTIAL, pair("", "M1"), "{\"manufacturer\":7,\"model_id\":\"M1\"}")),
            named("object model", read(Outcome.PARTIAL, pair("Acme", "M1"),
                "{\"manufacturer\":\"Acme\",\"model_id\":\"M1\",\"model\":{}}")),
            named("text after the object", read(Outcome.PARTIAL, BLANK, "{} oops")),
            named("array", read(Outcome.FAILED, BLANK, "[]")),
            named("string", read(Outcome.FAILED, BLANK, "\"x\"")),
            named("number", read(Outcome.FAILED, BLANK, "5")),
            named("null", read(Outcome.FAILED, BLANK, "null")),
            named("blank body", read(Outcome.FAILED, BLANK, "  ")),
            named("empty body", read(Outcome.FAILED, NONE, "")),
            named("truncated", read(Outcome.FAILED, NONE, "{\"manufacturer\":")),
            named("401", failed(withStatus(HttpStatus.UNAUTHORIZED))),
            named("500", failed(withStatus(HttpStatus.INTERNAL_SERVER_ERROR))),
            named("unreachable", failed(withException(new IOException("refused")))),
            named("no content", failed(withStatus(HttpStatus.NO_CONTENT))),
            named("redirect", failed(withStatus(HttpStatus.FOUND))));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("responses")
    void readSaysHowItEndedInOnePost(Case c) {
        HomeAssistantAdapter adapter = adapter("tok", "tok");
        MockRestServiceServer server = expectOnePost(adapter, "http://cabin.test", "tok", c.response());

        assertThat(adapter.readProductIdentity(sensor("cabin"))).isEqualTo(new ProductIdentity(c.identity(), c.outcome()));
        server.verify();
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("responses")
    void productIdentityReturnsTheSameMapInOnePost(Case c) {
        HomeAssistantAdapter adapter = adapter("tok", "tok");
        MockRestServiceServer server = expectOnePost(adapter, "http://cabin.test", "tok", c.response());

        assertThat(adapter.productIdentity(sensor("cabin"))).isEqualTo(c.identity());
        server.verify();
    }

    static Stream<Object> invalid() {
        return Stream.of(
            named("another adapter", descriptor("mqtt", "sensor.a", "cabin")),
            named("another site", descriptor("ha_rest", "sensor.a", "lake")),
            named("no entity", descriptor("ha_rest", null, "cabin")),
            named("long entity", descriptor("ha_rest", "sensor." + "a".repeat(250), "cabin")),
            named("expression in the id", descriptor("ha_rest", "sensor.a') }}{{ states", "cabin")));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("invalid")
    void anInvalidDescriptorMakesNoRequest(DeviceDescriptor descriptor) {
        HomeAssistantAdapter adapter = adapter("tok", "tok");
        MockRestServiceServer server = MockRestServiceServer.bindTo(rest(adapter)).build();

        assertThat(adapter.readProductIdentity(descriptor))
            .isEqualTo(new ProductIdentity(NONE, Outcome.NOT_APPLICABLE));
        assertThat(adapter.productIdentity(descriptor)).isEmpty();
        server.verify();
    }

    @Test
    void anUnconfiguredSiteMakesNoRequest() {
        HomeAssistantAdapter adapter = adapter("", " ");
        MockRestServiceServer server = MockRestServiceServer.bindTo(rest(adapter)).build();

        for (String site : java.util.List.of("cabin", "home")) {
            assertThat(adapter.readProductIdentity(sensor(site)))
                .isEqualTo(new ProductIdentity(NONE, Outcome.NOT_CONFIGURED));
            assertThat(adapter.productIdentity(sensor(site))).isEmpty();
        }
        server.verify();
    }

    @Test
    void eachSiteUsesItsOwnInstanceAndToken() {
        HomeAssistantAdapter adapter = adapter("cabin-tok", "home-tok");
        MockRestServiceServer server = expectOnePost(adapter, "http://home.test", "home-tok",
            withStatus(HttpStatus.INTERNAL_SERVER_ERROR));

        assertThat(adapter.readProductIdentity(sensor("home")).outcome()).isEqualTo(Outcome.FAILED);
        server.verify();
    }

    private static Case read(Outcome outcome, Map<String, Object> identity, String body) {
        return new Case(outcome, identity, withSuccess(body, MediaType.TEXT_PLAIN));
    }

    private static Case failed(ResponseCreator response) {
        return new Case(Outcome.FAILED, NONE, response);
    }

    private static DeviceDescriptor descriptor(String adapter, String entity, String site) {
        return new DeviceDescriptor("d", "n", null, Set.of(), adapter, entity, true, site);
    }

    private static DeviceDescriptor sensor(String site) {
        return descriptor("ha_rest", "sensor.a", site);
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
        return (RestTemplate) ReflectionTestUtils.getField(adapter, "identityRest");
    }

    private static MockRestServiceServer expectOnePost(HomeAssistantAdapter adapter, String url, String token,
                                                       ResponseCreator answer) {
        MockRestServiceServer server = MockRestServiceServer.bindTo(rest(adapter)).build();
        server.expect(once(), requestTo(url + "/api/template"))
            .andExpect(method(HttpMethod.POST))
            .andExpect(header("Authorization", "Bearer " + token))
            .andRespond(answer);
        return server;
    }
}
