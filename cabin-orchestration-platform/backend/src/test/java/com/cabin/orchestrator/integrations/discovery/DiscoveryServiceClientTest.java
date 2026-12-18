package com.cabin.orchestrator.integrations.discovery;

import com.cabin.orchestrator.devices.model.DeviceCapability;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceDiscoveryResult;
import com.cabin.orchestrator.devices.model.DeviceType;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;

import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

class DiscoveryServiceClientTest {
    private final DiscoveryServiceClient client = new DiscoveryServiceClient();
    private final MockRestServiceServer server = MockRestServiceServer.bindTo(
        (RestTemplate) ReflectionTestUtils.getField(client, "rest")).build();

    private DeviceDiscoveryResult.Match run(String name, Map<String, Object> attributes) {
        ReflectionTestUtils.setField(client, "discoveryUrl", "http://discovery");
        var device = new DeviceDescriptor("sensor", name, DeviceType.TEMPERATURE_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "mqtt", "topic", true, "cabin");
        var match = client.runDiscovery("run", device, attributes).matches().getFirst();
        server.verify();
        assertEquals("low", match.confidence());
        assertNull(match.suggestedName());
        assertNull(match.suggestedType());
        assertTrue(match.suggestedCapabilities().isEmpty());
        assertTrue(match.suggestedReportedFields().isEmpty());
        assertTrue(match.sources().isEmpty());
        return match;
    }

    @Test
    void nameOnlyIsSeparateFromAllSearchFieldsAndSurvivesEmptyResponse() {
        server.expect(requestTo("http://discovery/discover"))
            .andExpect(jsonPath("$.displayName").value("Private room"))
            .andExpect(jsonPath("$.vendor").value(""))
            .andExpect(jsonPath("$.model").value(""))
            .andExpect(jsonPath("$.description").value(" "))
            .andRespond(withSuccess("{\"matches\":[]}", MediaType.APPLICATION_JSON));
        assertEquals("Private room", run(" Private room ", Map.of("description", " ")).summary());
    }

    @Test
    void anyIdentitySuppressesNameEvenDuringOutage() {
        for (String key : Set.of("vendor", "model", "description")) {
            server.reset();
            server.expect(requestTo("http://discovery/discover"))
                .andExpect(jsonPath("$.displayName").doesNotExist())
                .andExpect(jsonPath("$." + key).value("Product"))
                .andRespond(withServerError());
            assertEquals("Product", run("Private room", Map.of(key, "Product")).summary());
        }
    }

    @Test
    void blankNameDoesNotBecomeAProposal() {
        server.expect(requestTo("http://discovery/discover"))
            .andExpect(jsonPath("$.displayName").doesNotExist()).andRespond(withServerError());
        assertEquals("An unidentified device", run("  ", Map.of()).summary());
    }
}
