package com.cabin.orchestrator.api;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.events.CabinEventService;
import com.cabin.orchestrator.integrations.zigbee.Zigbee2MqttAdapter;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.signalquality.SignalQualityRegistry;
import org.eclipse.paho.client.mqttv3.MqttMessage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * W-231: GET /api/events?reportedField=power over a synthetic metered plug, from the Zigbee adapter to PostgreSQL.
 * Only events whose own live message carried a numeric power are returned. Everything here is synthetic.
 */
@Testcontainers
class ReportedPowerQueryTest {

    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    private static final String ID = "z2m-heater";

    private final Instant start = Instant.now().minusSeconds(3600);
    private JdbcTemplate jdbc;
    private CabinEventService store;
    private EventController controller;

    @BeforeEach
    void eightMessagesFromOnePlug() throws Exception {
        jdbc = new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        jdbc.execute("DROP TABLE IF EXISTS cabin_event");
        store = new CabinEventService(jdbc);
        DeviceRegistry registry = new DeviceRegistry(List.of());
        List<CabinEvent> published = new ArrayList<>();
        Zigbee2MqttAdapter adapter = new Zigbee2MqttAdapter(registry, new EventPublisher() {
            @Override public void publish(CabinEvent event) { published.add(event); }
        }, new SignalQualityRegistry());
        controller = new EventController(store, registry, null);
        deliver(adapter, "zigbee2mqtt/bridge/devices", """
            [{"friendly_name":"heater","type":"Router","definition":{
              "model":"SYN-PLUG","description":"plug","vendor":"Invented","exposes":[]}}]""", false);
        String[] live = {
            "{\"power\":0,\"state\":\"ON\"}",
            "{\"power\":1500}",
            "{\"linkquality\":90}",
            "{\"state\":\"OFF\"}",
            "{\"power\":null}",
            "{\"power\":\"1500\"}",
        };
        for (String payload : live) report(adapter, published, payload, false);
        report(adapter, published, "{\"power\":800}", true);
        report(adapter, published, "{\"linkquality\":92}", false);
    }

    @Test
    void onlyTheTwoMeasuredNumbersAreSelectedZeroIncluded() {
        assertThat(powers(power(10, 0))).containsExactly("1500", "0");
        assertThat(powers(power(1, 0))).containsExactly("1500");
        assertThat(powers(power(1, 1))).containsExactly("0");
        // control: the plain read still has all seven stored events, cached and textual values included
        assertThat(controller.recentEvents(ID, 20, 0, "48h", null, null, null)).hasSize(7);
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', quoteCharacter = '`', nullValues = "none", value = {
        "{\"power\":5} | none",
        "{\"power\":5} | {\"version\":2,\"receivedKeys\":[\"power\"],\"retained\":false}",
        "{\"power\":5} | {\"version\":1,\"receivedKeys\":[\"power\"]}",
        "{\"power\":5} | {\"version\":1,\"receivedKeys\":[\"power\"],\"retained\":true}",
        "{\"power\":5} | {\"version\":1,\"receivedKeys\":[\"humidity\"],\"retained\":false}",
        "{\"power\":\"5\"} | {\"version\":1,\"receivedKeys\":[\"power\"],\"retained\":false}",
        "{\"power\":null} | {\"version\":1,\"receivedKeys\":[\"power\"],\"retained\":false}",
    })
    void missingOrInvalidEvidenceAndNonNumbersAreLeftOut(String payload, String provenance) {
        jdbc.update("INSERT INTO cabin_event (event_id, time, device_id, event_type, severity, payload, provenance) "
                + "VALUES ('not-evidence',?,?,'TELEMETRY','INFO',?::jsonb,?::jsonb)",
            java.sql.Timestamp.from(Instant.now()), ID, payload, provenance);

        assertThat(powers(power(10, 0))).containsExactly("1500", "0");
    }

    @ParameterizedTest
    @ValueSource(strings = {"energy", "voltage", "current", "temperature", "Power", "power ", "humidity,power", ""})
    void everyOtherFieldIsStillRefused(String field) {
        assertThatThrownBy(() -> controller.recentEvents(ID, 5, 0, "48h", null, null, field))
            .isInstanceOfSatisfying(ResponseStatusException.class,
                e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
    }

    @Test
    void anotherDeviceAndHumidityDoNotReadThisPlug() {
        assertThat(controller.recentEvents("z2m-other", 5, 0, "48h", null, null, "power")).isEmpty();
        assertThat(controller.recentEvents(ID, 5, 0, "48h", null, null, "humidity")).isEmpty();
    }

    private void report(Zigbee2MqttAdapter adapter, List<CabinEvent> published, String payload, boolean retained)
            throws Exception {
        int before = published.size();
        deliver(adapter, "zigbee2mqtt/heater", payload, retained);
        assertThat(published).hasSize(retained ? before : before + 1);
        if (!retained) {
            // The adapter stamps receipt time; the query orders by it, so each stored event gets its own fixed second.
            CabinEvent event = published.get(before);
            store.save(new CabinEvent(event.eventId(), event.sourceDeviceId(), event.eventType(), event.severity(),
                start.plusSeconds(before), event.payload(), event.provenance()));
        }
    }

    private static void deliver(Zigbee2MqttAdapter adapter, String topic, String payload, boolean retained)
            throws Exception {
        MqttMessage message = new MqttMessage(payload.getBytes(StandardCharsets.UTF_8));
        message.setRetained(retained);
        adapter.messageArrived(topic, message);
    }

    private List<CabinEvent> power(int limit, int offset) {
        return controller.recentEvents(ID, limit, offset, "48h", "TELEMETRY", null, "power");
    }

    private static List<String> powers(List<CabinEvent> events) {
        return events.stream().map(e -> String.valueOf(e.payload().get("power"))).toList();
    }
}
