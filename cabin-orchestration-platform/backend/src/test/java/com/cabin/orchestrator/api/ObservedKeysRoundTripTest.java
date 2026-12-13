package com.cabin.orchestrator.api;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.events.CabinEventService;
import com.cabin.orchestrator.integrations.zigbee.Zigbee2MqttAdapter;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.signalquality.SignalQualityRegistry;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import org.eclipse.paho.client.mqttv3.MqttMessage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * W-235: adapter, real event store and the events query Monitoring uses. One test fixes the cached value; the
 * other shows provenance surviving the store and the query.
 */
@Testcontainers
class ObservedKeysRoundTripTest {

    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    private final ObjectMapper json = new ObjectMapper().registerModule(new JavaTimeModule());
    private JsonNode answer;

    @BeforeEach
    void storeTwoReportsAndReadThemBack() throws Exception {
        JdbcTemplate jdbc = new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        jdbc.execute("DROP TABLE IF EXISTS cabin_event");
        CabinEventService store = new CabinEventService(jdbc);
        List<CabinEvent> published = new ArrayList<>();
        DeviceRegistry registry = new DeviceRegistry(List.of());
        Zigbee2MqttAdapter adapter = new Zigbee2MqttAdapter(registry, new EventPublisher() {
            @Override public void publish(CabinEvent event) { published.add(event); }
        }, new SignalQualityRegistry());
        deliver(adapter, "zigbee2mqtt/bridge/devices", """
            [{"friendly_name":"temp_kitchen","type":"EndDevice","definition":{
              "model":"SNZB-02P","description":"climate","vendor":"SONOFF","exposes":[]}}]""");
        deliver(adapter, "zigbee2mqtt/temp_kitchen", "{\"humidity\":45,\"linkquality\":100}");
        Thread.sleep(5); // the query orders by time; keep the two apart at database precision
        deliver(adapter, "zigbee2mqtt/temp_kitchen", "{\"linkquality\":101}");
        published.forEach(store::save);
        answer = json.valueToTree(new EventController(store, registry, null)
            .recentEvents("z2m-temp_kitchen", 5, 0, "48h", "TELEMETRY", null, null));
    }

    @Test
    void controlTheQueryReturnsBothEventsNewestFirstWithTheCachedValue() {
        assertThat(answer).hasSize(2);
        assertThat(answer.get(0).path("payload").path("linkquality").asInt()).isEqualTo(101);
        assertThat(answer.get(0).path("payload").path("humidity").asInt()).isEqualTo(45);
    }

    @Test
    void theAnswerSaysWhichKeysEachMessageCarried() {
        assertProvenance(answer.get(0), "linkquality");
        assertProvenance(answer.get(1), "humidity", "linkquality");
    }

    private static void assertProvenance(JsonNode event, String... keys) {
        JsonNode provenance = event.path("provenance");
        assertThat(provenance.path("version").asInt()).isEqualTo(1);
        assertThat(provenance.path("retained").isBoolean() && !provenance.path("retained").asBoolean()).isTrue();
        List<String> received = new ArrayList<>();
        provenance.path("receivedKeys").forEach(k -> received.add(k.asText()));
        assertThat(received).containsExactlyInAnyOrder(keys);
    }

    private static void deliver(Zigbee2MqttAdapter adapter, String topic, String payload) throws Exception {
        adapter.messageArrived(topic, new MqttMessage(payload.getBytes(StandardCharsets.UTF_8)));
    }
}
