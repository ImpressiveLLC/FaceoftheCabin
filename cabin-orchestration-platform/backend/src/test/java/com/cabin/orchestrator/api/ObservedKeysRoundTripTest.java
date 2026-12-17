package com.cabin.orchestrator.api;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.events.CabinEventService;
import com.cabin.orchestrator.integrations.zigbee.Zigbee2MqttAdapter;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.signalquality.SignalQualityRegistry;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.eclipse.paho.client.mqttv3.MqttMessage;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.StreamSupport;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** W-235: compare the HTTP response to the same synthetic rows that Monitoring consumes in Vitest. */
@Testcontainers
class ObservedKeysRoundTripTest {

    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    // Same wire configuration as EventPublisher and EventConsumer. MVC uses ISO instants.
    private static final ObjectMapper wire = new ObjectMapper().findAndRegisterModules();

    private static CabinEventService newStore() {
        JdbcTemplate jdbc = new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        jdbc.execute("DROP TABLE IF EXISTS cabin_event");
        return new CabinEventService(jdbc);
    }

    private static JsonNode contract(String name) throws Exception {
        return wire.readTree(Path.of("../contracts/w235-humidity-" + name + ".json").toFile());
    }

    static List<String> cases() throws Exception {
        List<String> names = new ArrayList<>();
        for (JsonNode c : contract("provenance").required("cases")) names.add(c.required("id").asText());
        names.add("missing-keys");
        names.add("missing-latest-keys");
        return names;
    }

    @ParameterizedTest
    @MethodSource("cases")
    void reportedHumidity(String id) throws Exception {
        exercise(id, newStore());
    }

    private static void exercise(String id, CabinEventService store) throws Exception {
        JsonNode source = contract("provenance");
        JsonNode fixture = contract("responses");
        String device = source.required("deviceId").asText();
        String name = source.required("friendlyName").asText();
        String input = id.startsWith("missing-") ? "genuine-repeat" : id;
        JsonNode scenario = StreamSupport.stream(source.required("cases").spliterator(), false)
            .filter(c -> input.equals(c.path("id").asText())).findFirst().orElseThrow();
        DeviceRegistry registry = new DeviceRegistry(List.of());
        List<CabinEvent> published = publish(registry, name, scenario);
        assertThat(((Number) registry.get(device).attributes().get("humidity")).doubleValue())
            .isEqualTo(scenario.required("snapshotHumidity").asDouble());
        persist(id, published, store);

        MockMvc mvc = MockMvcBuilders.standaloneSetup(new EventController(store, registry, null))
            .setMessageConverters(new MappingJackson2HttpMessageConverter(
                wire.copy().disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS))).build();
        checkHistory(mvc, device, published, id);
        JsonNode rows = wire.readTree(mvc.perform(get("/api/events").param("camera", device)
            .param("reportedField", "humidity").param("window", "48h").param("limit", "1"))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        // Identify the actual publication before replacing either generated field. Never use expected response time.
        for (JsonNode row : rows) {
            String eventId = row.required("eventId").asText();
            int index = published.stream().map(CabinEvent::eventId).toList().indexOf(eventId);
            assertThat(index).isNotNegative();
            Instant actual = Instant.parse(row.required("timestamp").asText());
            assertThat(Duration.between(published.get(index).timestamp(), actual).abs()).isLessThan(Duration.ofNanos(1000));
            int age = scenario.required("published").get(index).required("ageMinutes").asInt();
            Instant normalized = Instant.parse(fixture.required("now").asText()).minus(Duration.ofMinutes(age));
            ((ObjectNode) row).put("eventId", "publish-" + (index + 1)).put("timestamp", normalized.toString());
        }
        assertThat(rows).isEqualTo(fixture.required("responses").required(id));
    }

    private static List<CabinEvent> publish(DeviceRegistry registry, String name, JsonNode scenario) throws Exception {
        List<CabinEvent> published = new ArrayList<>();
        Zigbee2MqttAdapter adapter = new Zigbee2MqttAdapter(registry, new EventPublisher() {
            @Override public void publish(CabinEvent event) { published.add(event); }
        }, new SignalQualityRegistry());
        deliver(adapter, "zigbee2mqtt/bridge/devices", """
            [{"friendly_name":"%s","type":"EndDevice","definition":{
              "model":"SNZB-02P","description":"climate","vendor":"SONOFF","exposes":[]}}]""".formatted(name), false);
        for (JsonNode message : scenario.required("messages")) {
            int before = published.size();
            boolean retained = message.required("retained").asBoolean();
            if (before > 0) Thread.sleep(5); // separate deliveries at PostgreSQL precision
            deliver(adapter, "zigbee2mqtt/" + name, message.required("payload").toString(), retained);
            assertThat(published).hasSize(before + (retained ? 0 : 1));
        }
        assertThat(published).hasSize(scenario.required("published").size());
        assertThat(published).extracting(CabinEvent::eventId).doesNotHaveDuplicates();
        return published;
    }

    private static void persist(String id, List<CabinEvent> published, CabinEventService store) throws Exception {
        for (int i = 0; i < published.size(); i++) {
            CabinEvent event = published.get(i);
            String encoded;
            boolean strip = id.equals("missing-keys") || (id.equals("missing-latest-keys") && i == 1);
            if (strip) {
                ObjectNode damaged = wire.valueToTree(event);
                assertThat(((ObjectNode) damaged.required("provenance")).remove("receivedKeys")).isNotNull();
                encoded = wire.writeValueAsString(damaged);
            } else {
                encoded = wire.writeValueAsString(event);
            }
            CabinEvent decoded = wire.readValue(encoded, CabinEvent.class);
            assertThat(decoded.timestamp()).isEqualTo(event.timestamp());
            assertThat(decoded.provenance()).isEqualTo(strip ? null : event.provenance());
            store.save(decoded);
        }
    }

    // Keep the unfiltered cached-value control. A missing key must not cause the event itself to disappear.
    private static void checkHistory(MockMvc mvc, String device, List<CabinEvent> published, String id) throws Exception {
        JsonNode all = wire.readTree(mvc.perform(get("/api/events").param("camera", device)
            .param("eventTypePrefix", "TELEMETRY").param("window", "48h").param("limit", "5"))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        assertThat(all).hasSize(published.size());
        for (int i = 0; i < all.size(); i++) {
            assertThat(all.get(i).path("eventId").asText()).isEqualTo(published.reversed().get(i).eventId());
        }
        if (id.equals("omitted")) {
            assertThat(all.get(0).path("payload").path("linkquality").asInt()).isEqualTo(101);
            assertThat(all.get(0).path("payload").path("humidity").asInt()).isEqualTo(45);
            assertProvenance(all.get(0), "linkquality");
            assertProvenance(all.get(1), "humidity", "linkquality");
        }
    }

    private static void assertProvenance(JsonNode event, String... keys) {
        JsonNode provenance = event.path("provenance");
        assertThat(provenance.path("version").asInt()).isEqualTo(1);
        assertThat(provenance.path("retained").isBoolean() && !provenance.path("retained").asBoolean()).isTrue();
        List<String> received = new ArrayList<>();
        provenance.path("receivedKeys").forEach(k -> received.add(k.asText()));
        assertThat(received).containsExactlyInAnyOrder(keys);
    }

    private static void deliver(Zigbee2MqttAdapter adapter, String topic, String payload, boolean retained) throws Exception {
        MqttMessage message = new MqttMessage(payload.getBytes(StandardCharsets.UTF_8));
        message.setRetained(retained);
        adapter.messageArrived(topic, message);
    }
}
