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
            // Each delivery gets its own time window, strictly after the one before, so a future or reused stamp fails.
            List<Instant[]> windows = new ArrayList<>();
            for (JsonNode message : testCase.get("messages")) {
                int before = capture.events.size();
                Instant from = tickPast(windows.isEmpty() ? Instant.MIN : windows.getLast()[1]);
                deliver(adapter, "zigbee2mqtt/" + name, message.get("payload").toString(), message.get("retained").asBoolean());
                Instant to = Instant.now();
                windows.add(new Instant[] {from, to});
                for (CabinEvent event : capture.events.subList(before, capture.events.size())) {
                    assertFalse(event.timestamp().isBefore(from) || event.timestamp().isAfter(to),
                        id + ": each publish is stamped during its own delivery, not " + event.timestamp());
                }
            }

            JsonNode expected = testCase.get("published");
            assertEquals(expected.size(), capture.events.size(), id + " published events");
            for (int i = 0; i < expected.size(); i++) {
                CabinEvent event = capture.events.get(i);
                assertEquals(deviceId, event.sourceDeviceId(), id);
                assertEquals("TELEMETRY", event.eventType(), id);
                for (String key : List.of("humidity", "linkquality")) {
                    assertEquals(expected.get(i).get(key).asDouble(), ((Number) event.payload().get(key)).doubleValue(), id + " " + key);
                }
            }
            assertEquals(testCase.get("snapshotHumidity").asDouble(),
                ((Number) registry.get(deviceId).attributes().get("humidity")).doubleValue(), id + " snapshot");
        }
    }

    /** The first clock reading later than the given one; spins for at most one clock step, no fixed sleep. */
    private static Instant tickPast(Instant previous) {
        Instant now = Instant.now();
        while (!now.isAfter(previous)) {
            Thread.onSpinWait();
            now = Instant.now();
        }
        return now;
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
