package com.cabin.orchestrator.api;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.JdbcDeviceDiscoveryStore;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceStatus;
import com.cabin.orchestrator.devices.model.DeviceType;
import com.cabin.orchestrator.integrations.discovery.DiscoveryServiceClient;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter;
import com.cabin.orchestrator.security.GoogleAuthInterceptor;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.client.RestTemplate;

import java.net.SocketTimeoutException;
import java.time.Instant;
import java.util.Collections;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.mockito.Mockito.*;
import static org.springframework.http.HttpMethod.POST;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class HaLookupTest {
    private static final String PATH = "/api/devices/discovery/ha-lookup";
    private static final String REV = "abcdef0123456789abcdef0123456789abcdef01";
    private static final String SOURCE = "https://github.com/home-assistant/works-with.home-assistant.io/blob/"
        + REV + "/src/data/devices/acme-1.json";
    private static final String PRODUCT = """
        {"brand":"Acme","model":"M1","name":"Meter","protocols":["zigbee"],"regions":["US"],
         "category":"sensor","sourceUrl":"%s"}
        """.formatted(SOURCE);
    private static final String PAIR = """
        {"vendor":"Acme","model":"M1"}
        """;
    private static final String EXACT = result("exact", PRODUCT);
    private static final String UNAVAILABLE = """
        {"status":"unavailable","revision":"","products":[]}
        """;

    private final DeviceRegistry registry = mock(DeviceRegistry.class);
    private final JdbcDeviceDiscoveryStore store = mock(JdbcDeviceDiscoveryStore.class);
    private final DiscoveryServiceClient client = new DiscoveryServiceClient();
    private final HomeAssistantAdapter ha = new HomeAssistantAdapter();
    private final MockRestServiceServer templates;
    private final DeviceDiscoveryController controller = new DeviceDiscoveryController(registry, store, client, ha);
    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(controller).build();
    private final MockRestServiceServer server;

    HaLookupTest() {
        ReflectionTestUtils.setField(ha, "homeHaUrl", "http://home.test");
        ReflectionTestUtils.setField(ha, "cabinHaUrl", "http://cabin.test");
        ReflectionTestUtils.setField(ha, "homeHaToken", "synthetic");
        ReflectionTestUtils.setField(ha, "cabinHaToken", "synthetic");
        templates = MockRestServiceServer.bindTo((RestTemplate) ReflectionTestUtils.getField(ha, "identityRest")).build();
        ReflectionTestUtils.setField(client, "discoveryUrl", "http://discovery.test");
        server = MockRestServiceServer.bindTo((RestTemplate) ReflectionTestUtils.getField(client, "lookupRest")).build();
    }

    @AfterEach
    void noSideEffects() {
        verifyNoInteractions(store);
        verifyNoMoreInteractions(registry);
        templates.verify();
        server.verify();
    }

    private static String result(String status, String products) {
        return """
            {"status":"%s","revision":"%s","products":[%s]}
            """.formatted(status, REV, products);
    }

    private void lookup(String body, String vendor, String model, String response, String expected) throws Exception {
        server.expect(requestTo("http://discovery.test/ha-lookup")).andExpect(method(POST))
            .andExpect(org.springframework.test.web.client.match.MockRestRequestMatchers.content()
                .json("""
                    {"vendor":"%s","model":"%s"}
                    """.formatted(vendor, model), true))
            .andRespond(withSuccess(response, APPLICATION_JSON));
        mvc.perform(post(PATH).contentType(APPLICATION_JSON).content(body))
            .andExpect(status().isOk()).andExpect(content().json(expected, true));
    }

    @Test
    void explicitPairWinsAndOnlyIdentityLeavesBackend() throws Exception {
        lookup("""
            {"vendor":" Acme ","model":" M1 ","deviceId":"child","description":"private"}
            """, "Acme", "M1", EXACT, EXACT);
    }

    @Test
    void modelOnlyNeverUpgradesToExactOrBorrowsVendor() throws Exception {
        lookup("""
            {"model":"M1","deviceId":"child"}
            """, "", "M1", EXACT, result("ambiguous", PRODUCT));
    }

    @Test
    void vendorOnlyStaysIncomplete() throws Exception {
        lookup("""
            {"vendor":"Acme","deviceId":"child"}
            """, "Acme", "", EXACT, result("incomplete", ""));
    }

    @Test
    void missingIdentity() throws Exception {
        lookup("{}", "", "", result("incomplete", ""), result("incomplete", ""));
    }

    @Test
    void namedListingWithoutModelCanOnlyBeAmbiguous() throws Exception {
        String named = PRODUCT.replace("\"M1\"", "\"\"");
        lookup(PAIR, "Acme", "M1", result("exact", named), result("ambiguous", named));
    }

    @Test
    void preservesNamedAmbiguousListingWithoutInventingModel() throws Exception {
        String named = PRODUCT.replace("\"M1\"", "\"\"");
        lookup(PAIR, "Acme", "M1", result("ambiguous", named), result("ambiguous", named));
    }

    @Test
    void noModelAndNoNameIsNotACandidate() throws Exception {
        String empty = PRODUCT.replace("\"M1\"", "\"\"").replace("\"Meter\"", "\"  \"");
        lookup(PAIR, "Acme", "M1", result("ambiguous", empty), UNAVAILABLE);
    }

    @Test
    void noMatch() throws Exception {
        lookup(PAIR, "Acme", "M1", result("none", ""), result("none", ""));
    }

    private void device(String id, Map<String, Object> attributes) {
        when(registry.get(id)).thenReturn(new DeviceStatus(id, DeviceType.TEMPERATURE_SENSOR, id,
            "ONLINE", Instant.EPOCH, attributes, "cabin"));
    }

    @Test
    void nearestIdentifiedAncestorWithAliases() throws Exception {
        device("child", Map.of("discoveredFrom", "Home Assistant", "parentDeviceId", "bridge", "description", "private"));
        device("bridge", Map.of("parentDeviceId", "parent"));
        device("parent", Map.of("manufacturer", "Acme", "model_id", "M1", "serial", "private"));
        lookup("{\"deviceId\":\"child\"}", "Acme", "M1", EXACT, EXACT);
        verify(registry).get("child");
        verify(registry).get("bridge");
        verify(registry).get("parent");
    }

    private void descriptor(String adapter, String entity, String location) {
        device("child", Map.of("discoveredFrom", "Home Assistant", "description", "private"));
        when(registry.descriptor("child")).thenReturn(Optional.of(new DeviceDescriptor(
            "child", "private", DeviceType.TEMPERATURE_SENSOR, Set.of(), adapter, entity, false, location)));
    }

    private void lookupChild(String vendor, String model, String result) throws Exception {
        lookup("{\"deviceId\":\"child\"}", vendor, model, result, result);
        verify(registry).get("child");
        verify(registry).descriptor("child");
    }

    @Test
    void oneRegisteredEntityOnlyPrefersModelId() throws Exception {
        descriptor("ha_rest", "sensor.meter_1", "home");
        templates.expect(requestTo("http://home.test/api/template")).andExpect(method(POST))
            .andExpect(org.springframework.test.web.client.match.MockRestRequestMatchers.content().json("""
                {"template":"{% set d = device_id('sensor.meter_1') %}{{ dict(manufacturer=device_attr(d, 'manufacturer'), model_id=device_attr(d, 'model_id'), model=device_attr(d, 'model')) | tojson if d else '{}' }}"}
                """, true))
            .andRespond(withSuccess("""
                {"manufacturer":"Acme","model_id":"M1","model":"Meter","serial":"private"}
                """, APPLICATION_JSON));
        lookupChild("Acme", "M1", EXACT);
    }

    @Test
    void cabinTemplateUsesModelIfModelIdAbsent() throws Exception {
        descriptor("ha_rest", "sensor.meter_1", "cabin");
        templates.expect(requestTo("http://cabin.test/api/template")).andRespond(withSuccess("""
            {"manufacturer":"Acme","model_id":null,"model":"M1"}
            """, APPLICATION_JSON));
        lookupChild("Acme", "M1", EXACT);
    }

    @Test
    void absentDeviceDoesNotGuessAnEntity() throws Exception {
        lookupChild("", "", result("incomplete", ""));
    }

    @Test
    void partialAncestorDoesNotBorrowFromAnotherDeviceOrTriggerTemplate() throws Exception {
        device("child", Map.of("discoveredFrom", "Home Assistant", "parentDeviceId", "bridge"));
        device("bridge", Map.of("vendor", "Acme", "parentDeviceId", "parent"));
        lookup("{\"deviceId\":\"child\"}", "Acme", "", result("incomplete", ""), result("incomplete", ""));
        verify(registry).get("child");
        verify(registry).get("bridge");
    }

    @Test
    void malformedTemplateResponseIsSoft() throws Exception {
        descriptor("ha_rest", "sensor.meter_1", "home");
        templates.expect(requestTo("http://home.test/api/template")).andRespond(withSuccess("not json", APPLICATION_JSON));
        lookupChild("", "", result("incomplete", ""));
    }

    @Test
    void templateTimeoutIsSoft() throws Exception {
        descriptor("ha_rest", "sensor.meter_1", "cabin");
        templates.expect(requestTo("http://cabin.test/api/template")).andRespond(withException(new SocketTimeoutException()));
        lookupChild("", "", result("incomplete", ""));
    }

    @ParameterizedTest
    @ValueSource(strings = {"sensor.a' }}", "sensor.a.b", "sensor.A", "sensor.", "sensor.a\n", "a", "sensor.__a"})
    void invalidEntityNeverRendered(String id) throws Exception {
        descriptor("ha_rest", id, "home");
        lookupChild("", "", result("incomplete", ""));
    }

    @Test
    void unknownLocationNeverDefaultsToCabin() throws Exception {
        descriptor("ha_rest", "sensor.meter", "other");
        lookupChild("", "", result("incomplete", ""));
    }

    @Test
    void nonHaAdapterNeverUsesTemplate() throws Exception {
        descriptor("mqtt", "sensor.meter", "cabin");
        lookupChild("", "", result("incomplete", ""));
    }

    @Test
    void explicitBlankFieldsStillBypassDeviceLookup() throws Exception {
        lookup("""
            {"deviceId":"child","model":""}
            """, "", "", result("incomplete", ""), result("incomplete", ""));
    }

    @Test
    void partialAliasStopsAtChild() throws Exception {
        device("child", Map.of("discoveredFrom", "Home Assistant", "parentDeviceId", "parent", "model_id", "M1"));
        lookup("{\"deviceId\":\"child\"}", "", "M1", EXACT, result("ambiguous", PRODUCT));
        verify(registry).get("child");
    }

    @Test
    void conflictingManufacturersDoNotSupplyVendor() throws Exception {
        device("child", Map.of("vendor", "Acme", "manufacturer", "Other", "model", "M1"));
        lookup("{\"deviceId\":\"child\"}", "", "M1", EXACT, result("ambiguous", PRODUCT));
        verify(registry).get("child");
    }

    @ParameterizedTest
    @ValueSource(strings = {"{\"model\":42}", "{\"vendor\":[]}", "{\"deviceId\":true}", "{\"vendor\":\"a\\nb\"}"})
    void invalidInputNeverSent(String input) throws Exception {
        mvc.perform(post(PATH).contentType(APPLICATION_JSON).content(input)).andExpect(status().isBadRequest());
    }

    @Test
    void anonymousPostIsDenied() throws Exception {
        MockMvcBuilders.standaloneSetup(controller).addInterceptors(new GoogleAuthInterceptor(null, null, null))
            .build().perform(post(PATH).contentType(APPLICATION_JSON).content(PAIR)).andExpect(status().isUnauthorized());
    }

    @Test
    void timeoutHasNoFallback() throws Exception {
        server.expect(requestTo("http://discovery.test/ha-lookup")).andRespond(withException(new SocketTimeoutException()));
        mvc.perform(post(PATH).contentType(APPLICATION_JSON).content(PAIR))
            .andExpect(status().isOk()).andExpect(content().json(UNAVAILABLE, true));
    }

    @ParameterizedTest
    @ValueSource(strings = {"http://example.org/", "ACME.json", "../acme.json", "acme.json?x", "meter_1.json"})
    void unsafeSourceRejected(String replacement) throws Exception {
        lookup(PAIR, "Acme", "M1", EXACT.replace("acme-1.json", replacement), UNAVAILABLE);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "abc123", "ABCDE0123456789ABCDE0123456789ABCDE01234", "aabbccddeeff00112233445566778899aabbccddee"})
    void invalidRevisionRejectedEvenWhenUrlAgrees(String revision) throws Exception {
        lookup(PAIR, "Acme", "M1", EXACT.replace(REV, revision), UNAVAILABLE);
    }

    @Test
    void wrongSourceOriginRejected() throws Exception {
        lookup(PAIR, "Acme", "M1", EXACT.replace("github.com", "example.org"), UNAVAILABLE);
    }

    @Test
    void malformedCatalogResponseIsUnavailable() throws Exception {
        lookup(PAIR, "Acme", "M1", "not json", UNAVAILABLE);
    }

    @Test
    void unexpectedStatusIsUnavailable() throws Exception {
        lookup(PAIR, "Acme", "M1", result("maybe", PRODUCT), UNAVAILABLE);
    }

    @Test
    void mismatchedRevisionRejected() throws Exception {
        lookup(PAIR, "Acme", "M1", EXACT.replaceFirst(REV, "0".repeat(40)), UNAVAILABLE);
    }

    @Test
    void tooManyCandidatesRejected() throws Exception {
        lookup(PAIR, "Acme", "M1", result("ambiguous", String.join(",", Collections.nCopies(6, PRODUCT))), UNAVAILABLE);
    }
}
