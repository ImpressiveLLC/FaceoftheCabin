package com.cabin.orchestrator.integrations.zigbee;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.signalquality.SignalQualityRegistry;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.events.CabinEvent;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.eclipse.paho.client.mqttv3.MqttMessage;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

/**
 * W-235 characterization: what the adapter publishes for the humidity sequences in the shared contract, which the UI test
 * bandCuesProvenance.test.js then reads. It pins current behaviour, including the known defect that a cached value is
 * republished under a new time, so that nothing downstream can tell it from a new observation. It cannot show whether the
 * upstream publisher repeats its own cache.
 */
class Zigbee2MqttHumidityProvenanceTest {

    private static final class Capture extends EventPublisher {
        final List<CabinEvent> events = new ArrayList<>();
        @Override public void publish(CabinEvent event) { events.add(event); }
    }

    @Test
    void theAdapterPublishesWhatTheSharedContractSays() throws Exception {
        ObjectMapper json = new ObjectMapper();
        JsonNode contract = json.readTree(Path.of("../contracts/w235-humidity-provenance.json").toFile());
        String name = contract.get("friendlyName").asText();
        String deviceId = contract.get("deviceId").asText();
        for (JsonNode testCase : contract.get("cases")) {
            String id = testCase.get("id").asText();
            DeviceRegistry registry = new DeviceRegistry(List.of());
            Capture capture = new Capture();
            Zigbee2MqttAdapter adapter = new Zigbee2MqttAdapter(registry, capture, new SignalQualityRegistry());
            deliver(adapter, "zigbee2mqtt/bridge/devices", """
                [{"friendly_name":"%s","type":"EndDevice","definition":{
                  "model":"SNZB-02P","description":"climate","vendor":"SONOFF","exposes":[]}}]
                """.formatted(name), false);
            Instant started = Instant.now();
            for (JsonNode message : testCase.get("messages")) {
                deliver(adapter, "zigbee2mqtt/" + name, message.get("payload").toString(), message.get("retained").asBoolean());
            }

            JsonNode expected = testCase.get("published");
            assertEquals(expected.size(), capture.events.size(), id + " published events");
            Instant previous = started;
            for (int i = 0; i < expected.size(); i++) {
                CabinEvent event = capture.events.get(i);
                assertEquals(deviceId, event.sourceDeviceId(), id);
                assertEquals("TELEMETRY", event.eventType(), id);
                assertFalse(event.timestamp().isBefore(previous), id + ": each publish is stamped with the current time");
                previous = event.timestamp();
                for (String key : List.of("humidity", "linkquality")) {
                    assertEquals(expected.get(i).get(key).asInt(), ((Number) event.payload().get(key)).intValue(), id + " " + key);
                }
            }
            assertEquals(testCase.get("snapshotHumidity").asInt(),
                ((Number) registry.get(deviceId).attributes().get("humidity")).intValue(), id + " snapshot");
        }
    }

    private static void deliver(Zigbee2MqttAdapter adapter, String topic, String payload, boolean retained) throws IOException {
        MqttMessage message = new MqttMessage(payload.getBytes(StandardCharsets.UTF_8));
        message.setRetained(retained);
        try {
            adapter.messageArrived(topic, message);
        } catch (Exception e) {
            throw new IOException(e);
        }
    }
}
