package com.cabin.orchestrator.integrations.zigbee;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.signalquality.SignalQualityRegistry;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import org.eclipse.paho.client.mqttv3.MqttMessage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * W-235 baseline, red on purpose: an event must say which keys arrived in the message that produced it, in a field the
 * device cannot write. Proposed shape, outside the merged payload:
 * {@code provenance = {version: 1, receivedKeys: [...], retained: false}}. It records when a value was reported, never
 * when a sensor sampled it. The two control tests pass today and must keep passing.
 */
class Zigbee2MqttObservedKeysTest {

    private static final class Capture extends EventPublisher {
        final List<CabinEvent> events = new ArrayList<>();
        @Override public void publish(CabinEvent event) { events.add(event); }
    }

    private final ObjectMapper json = new ObjectMapper().registerModule(new JavaTimeModule());
    private Capture capture;
    private Zigbee2MqttAdapter adapter;

    @BeforeEach
    void setUp() throws Exception {
        capture = new Capture();
        adapter = new Zigbee2MqttAdapter(new DeviceRegistry(List.of()), capture, new SignalQualityRegistry());
        deliver("zigbee2mqtt/bridge/devices", """
            [{"friendly_name":"temp_kitchen","type":"EndDevice","definition":{
              "model":"SNZB-02P","description":"climate","vendor":"SONOFF","exposes":[]}}]""", false);
    }

    @Test
    void controlTheCachedValueStaysInTheMergedPayload() throws Exception {
        report("{\"humidity\":45,\"linkquality\":100}");
        report("{\"linkquality\":101}");
        assertThat(last().path("payload").path("humidity").asInt()).isEqualTo(45);
        assertThat(last().path("payload").path("linkquality").asInt()).isEqualTo(101);
    }

    @Test
    void controlARetainedReplayPublishesNothing() throws Exception {
        deliver("zigbee2mqtt/temp_kitchen", "{\"humidity\":45}", true);
        assertThat(capture.events).isEmpty();
    }

    @Test
    void linkQualityAloneDoesNotReportTheCachedHumidity() throws Exception {
        report("{\"humidity\":45,\"linkquality\":100}");
        report("{\"linkquality\":101}");
        assertReceived("linkquality");
    }

    @Test
    void theSameHumiditySentAgainIsReported() throws Exception {
        report("{\"humidity\":45,\"linkquality\":100}");
        report("{\"humidity\":45,\"linkquality\":101}");
        assertReceived("humidity", "linkquality");
    }

    @Test
    void anExplicitNullIsNotAReport() throws Exception {
        report("{\"humidity\":45,\"linkquality\":100}");
        report("{\"humidity\":null,\"linkquality\":101}");
        assertReceived("linkquality");
    }

    @Test
    void afterARetainedReplayTheReplayedHumidityIsStillNotReported() throws Exception {
        deliver("zigbee2mqtt/temp_kitchen", "{\"humidity\":45}", true);
        report("{\"linkquality\":101}");
        assertReceived("linkquality");
    }

    @Test
    void aDeviceCannotSupplyItsOwnProvenance() throws Exception {
        report("{\"humidity\":45,\"linkquality\":100}");
        report("{\"linkquality\":101,\"provenance\":{\"version\":1,\"receivedKeys\":[\"humidity\"],\"retained\":false}}");
        assertReceived("linkquality");
        assertThat(last().path("payload").has("provenance")).isFalse();
    }

    private void assertReceived(String... keys) {
        JsonNode provenance = last().path("provenance");
        assertThat(provenance.path("version").asInt()).as("provenance version").isEqualTo(1);
        assertThat(provenance.path("retained").isBoolean() && !provenance.path("retained").asBoolean()).isTrue();
        List<String> received = new ArrayList<>();
        provenance.path("receivedKeys").forEach(k -> received.add(k.asText()));
        assertThat(received).containsExactlyInAnyOrder(keys);
    }

    private JsonNode last() {
        return json.valueToTree(capture.events.getLast());
    }

    private void report(String payload) throws Exception {
        deliver("zigbee2mqtt/temp_kitchen", payload, false);
    }

    private void deliver(String topic, String payload, boolean retained) throws Exception {
        MqttMessage message = new MqttMessage(payload.getBytes(StandardCharsets.UTF_8));
        message.setRetained(retained);
        adapter.messageArrived(topic, message);
    }
}
