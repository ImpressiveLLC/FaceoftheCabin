package com.cabin.orchestrator.api;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.events.CabinEventService;
import com.cabin.orchestrator.events.EventStreamBroadcaster;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** GET /api/events?reportedField=humidity: only events whose own message carried a numeric humidity. */
@Testcontainers
class ReportedFieldQueryTest {

    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    private static final String GOOD = "{\"version\":1,\"receivedKeys\":[\"humidity\",\"linkquality\"],\"retained\":false}";
    private static final String NUMBER = "{\"humidity\":45}";

    private final Instant now = Instant.now();
    private JdbcTemplate jdbc;
    private CabinEventService store;
    private EventController controller;

    @BeforeEach
    void setUp() {
        jdbc = new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        jdbc.execute("DROP TABLE IF EXISTS cabin_event");
        store = new CabinEventService(jdbc);
        controller = new EventController(store, new DeviceRegistry(List.of()), new EventStreamBroadcaster());
    }

    @Test
    void fiveLaterReportsOfOtherFieldsDoNotHideTheLastRealOne() {
        row("real", "sensor", "TELEMETRY", 600, NUMBER, GOOD);
        for (int i = 0; i < 5; i++) {
            row("meta-" + i, "sensor", "TELEMETRY", 100 - i, "{\"humidity\":45,\"linkquality\":9}",
                "{\"version\":1,\"receivedKeys\":[\"linkquality\"],\"retained\":false}");
        }

        assertThat(ids(reported(1, 0))).containsExactly("real");
        // the query without reportedField is what it was: the newest five, none of them a humidity report
        assertThat(ids(plain(5, null))).containsExactly("meta-4", "meta-3", "meta-2", "meta-1", "meta-0");
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', quoteCharacter = '`', nullValues = "none", value = {
        "{\"humidity\":45} | none",
        "{\"humidity\":45} | \"humidity\"",
        "{\"humidity\":45} | []",
        "{\"humidity\":45} | {\"receivedKeys\":[\"humidity\"],\"retained\":false}",
        "{\"humidity\":45} | {\"version\":\"1\",\"receivedKeys\":[\"humidity\"],\"retained\":false}",
        "{\"humidity\":45} | {\"version\":1.0,\"receivedKeys\":[\"humidity\"],\"retained\":false}",
        "{\"humidity\":45} | {\"version\":2,\"receivedKeys\":[\"humidity\"],\"retained\":false}",
        "{\"humidity\":45} | {\"version\":1,\"receivedKeys\":[\"humidity\"]}",
        "{\"humidity\":45} | {\"version\":1,\"receivedKeys\":[\"humidity\"],\"retained\":null}",
        "{\"humidity\":45} | {\"version\":1,\"receivedKeys\":[\"humidity\"],\"retained\":\"false\"}",
        "{\"humidity\":45} | {\"version\":1,\"receivedKeys\":[\"humidity\"],\"retained\":true}",
        "{\"humidity\":45} | {\"version\":1,\"retained\":false}",
        "{\"humidity\":45} | {\"version\":1,\"receivedKeys\":\"humidity\",\"retained\":false}",
        "{\"humidity\":45} | {\"version\":1,\"receivedKeys\":[\"humidity\",1],\"retained\":false}",
        "{\"humidity\":45} | {\"version\":1,\"receivedKeys\":[\"humidity\",[\"x\"]],\"retained\":false}",
        "{\"humidity\":45} | {\"version\":1,\"receivedKeys\":[\"temperature\"],\"retained\":false}",
        "{\"temperature\":4} | {\"version\":1,\"receivedKeys\":[\"humidity\"],\"retained\":false}",
        "{\"humidity\":\"45\"} | {\"version\":1,\"receivedKeys\":[\"humidity\"],\"retained\":false}",
        "{\"humidity\":null} | {\"version\":1,\"receivedKeys\":[\"humidity\"],\"retained\":false}",
    })
    void anythingShortOfValidEvidenceIsLeftOutAndDoesNotUseUpTheLimit(String payload, String provenance) {
        row("real", "sensor", "TELEMETRY", 600, NUMBER, GOOD);
        row("not-evidence", "sensor", "TELEMETRY", 10, payload, provenance);

        assertThat(ids(reported(1, 0))).containsExactly("real");
    }

    @Test
    void onlyTheExactDeviceAndTelemetryNewestFirstInsideTheWindow() {
        row("older", "sensor", "TELEMETRY", 600, NUMBER, GOOD);
        row("newer", "sensor", "TELEMETRY", 300, NUMBER, GOOD);
        row("other-device", "sensor-2", "TELEMETRY", 20, NUMBER, GOOD);
        row("other-type", "sensor", "STATE_CHANGE", 20, NUMBER, GOOD);
        row("other-prefix", "sensor", "TELEMETRY_EXTRA", 20, NUMBER, GOOD);
        row("too-old", "sensor", "TELEMETRY", Duration.ofHours(49).toSeconds(), NUMBER, GOOD);

        assertThat(ids(reported(5, 0))).containsExactly("newer", "older");
        assertThat(ids(reported(5, 1))).containsExactly("older");
        assertThat(ids(controller.recentEvents("sensor", 5, 0, "48h", "TELEMETRY", null, "humidity")))
            .containsExactly("newer", "older");
        assertThat(reported(1, 0).getFirst().provenance().receivedKeys()).contains("humidity");
    }

    // Events received in the same instant have no order of their own. The id only makes paging repeatable.
    @ParameterizedTest
    @CsvSource({"humidity,1", "humidity,2", "humidity,3", "humidity,7", "power,1", "power,2", "power,3", "power,7"})
    void equalTimesPageOnceEachNewestFirstThenByEventId(String field, int pageSize) {
        String evidence = "{\"version\":1,\"receivedKeys\":[\"" + field + "\"],\"retained\":false}";
        String payload = "{\"" + field + "\":45}";
        for (String id : List.of("t2-c", "t1-b", "t2-a", "t3-b", "t1-a", "t2-d", "t3-a", "t2-b")) {
            row(id, "sensor", "TELEMETRY", 600 - 100 * (id.charAt(1) - '0'), payload, evidence);
            row("cached-" + id, "sensor", "TELEMETRY", 600 - 100 * (id.charAt(1) - '0'), payload,
                "{\"version\":1,\"receivedKeys\":[\"linkquality\"],\"retained\":false}");
        }

        List<String> paged = new ArrayList<>();
        for (int offset = 0; offset < 8 + pageSize; offset += pageSize) {
            paged.addAll(ids(controller.recentEvents("sensor", pageSize, offset, "48h", null, null, field)));
        }

        assertThat(paged).containsExactly("t3-a", "t3-b", "t2-a", "t2-b", "t2-c", "t2-d", "t1-a", "t1-b");
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', nullValues = "none", value = {
        "temperature | sensor | 48h | none           | none",
        "''          | sensor | 48h | none           | none",
        "humidity    | none   | 48h | none           | none",
        "humidity    | ''     | 48h | none           | none",
        "humidity    | sensor | 49h | none           | none",
        "humidity    | sensor | 3d  | none           | none",
        "humidity    | sensor | 48h | MOTION         | none",
        "humidity    | sensor | 48h | TELEMETRY,ALARM| none",
        "humidity    | sensor | 48h | ''             | none",
        "humidity    | sensor | 48h | none           | cabin",
    })
    void aRequestThatWouldWidenOrBlurTheQueryIsRefused(String field, String device, String window, String prefix,
                                                       String location) {
        assertThatThrownBy(() -> controller.recentEvents(device, 5, 0, window, prefix, location, field))
            .isInstanceOfSatisfying(ResponseStatusException.class,
                e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
    }

    @ParameterizedTest
    @CsvSource({"''", "garbage", "h", "24", "24w", "-1h", "+1h", "0h", "0s", "1.5h", "172801s", "2881m", "49h", "3d",
        "9223372036854775807s", "9223372036854775807d", "92233720368547758070h"})
    void aWindowThatIsNotAPositiveDurationUpTo48hIsRefused(String window) {
        assertThatThrownBy(() -> controller.recentEvents("sensor", 5, 0, window, null, null, "humidity"))
            .isInstanceOfSatisfying(ResponseStatusException.class,
                e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
    }

    @ParameterizedTest
    @CsvSource({"172800s", "2880m", "48h", "2d"})
    void theLargestWindowInEachUnitIsAccepted(String window) {
        row("real", "sensor", "TELEMETRY", Duration.ofHours(47).toSeconds(), NUMBER, GOOD);

        assertThat(ids(controller.recentEvents("sensor", 5, 0, window, null, null, "humidity"))).containsExactly("real");
    }

    @Test
    void theDefaultQueryStillReturnsEveryType() {
        row("state", "sensor", "STATE_CHANGE", 30, NUMBER, null);
        row("legacy", "sensor", "TELEMETRY", 20, NUMBER, null);

        assertThat(ids(plain(5, null))).containsExactly("legacy", "state");
    }

    private void row(String id, String device, String type, long secondsAgo, String payload, String provenance) {
        jdbc.update("INSERT INTO cabin_event (event_id, time, device_id, event_type, severity, payload, provenance) "
                + "VALUES (?,?,?,?,'INFO',?::jsonb,?::jsonb)",
            id, java.sql.Timestamp.from(now.minusSeconds(secondsAgo)), device, type, payload, provenance);
    }

    private List<CabinEvent> reported(int limit, int offset) {
        return controller.recentEvents("sensor", limit, offset, "48h", null, null, "humidity");
    }

    private List<CabinEvent> plain(int limit, String prefix) {
        return controller.recentEvents("sensor", limit, 0, "48h", prefix, null, null);
    }

    private static List<String> ids(List<CabinEvent> events) {
        return events.stream().map(CabinEvent::eventId).toList();
    }
}
