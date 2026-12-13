package com.cabin.orchestrator.events;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/** The provenance column: an existing table is upgraded in place, and the previous backend keeps working on it. */
@Testcontainers
class CabinEventProvenanceStoreTest {

    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    // The statements the previous release runs, kept literally so that a rollback is exercised.
    private static final String PREVIOUS_TABLE = """
        CREATE TABLE IF NOT EXISTS cabin_event (
          event_id   TEXT PRIMARY KEY,
          time       TIMESTAMPTZ NOT NULL DEFAULT now(),
          device_id  TEXT,
          event_type TEXT NOT NULL,
          severity   TEXT NOT NULL,
          payload    JSONB
        )""";
    private static final String PREVIOUS_INSERT = """
        INSERT INTO cabin_event (event_id, time, device_id, event_type, severity, payload)
        VALUES (?,now(),'sensor','TELEMETRY','INFO','{"humidity":45}'::jsonb)
        ON CONFLICT (event_id) DO NOTHING""";

    private JdbcTemplate jdbc;

    @BeforeEach
    void setUp() {
        jdbc = new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        jdbc.execute("DROP TABLE IF EXISTS cabin_event");
    }

    @Test
    void anExistingTableIsUpgradedTwiceWithoutHarmAndItsRowsStayUnknown() {
        jdbc.execute(PREVIOUS_TABLE);
        jdbc.update(PREVIOUS_INSERT, "old");
        new CabinEventService(jdbc);
        CabinEventService restarted = new CabinEventService(jdbc);

        CabinEvent old = read(restarted).getFirst();
        assertThat(old.provenance()).isNull();
        assertThat(old.payload()).containsEntry("humidity", 45);
    }

    @Test
    void aFreshTableFromEitherSchemaMatchesAnUpgradedOne() throws Exception {
        jdbc.execute(PREVIOUS_TABLE);
        new CabinEventService(jdbc);
        var upgraded = columns();

        jdbc.execute("DROP TABLE cabin_event");
        new CabinEventService(jdbc);
        assertThat(columns()).isEqualTo(upgraded);

        jdbc.execute("DROP TABLE cabin_event");
        var statement = Pattern.compile("CREATE TABLE IF NOT EXISTS cabin_event \\(.*?\\n\\);", Pattern.DOTALL)
            .matcher(Files.readString(Path.of("../infra/init-db/001_schema.sql")));
        assertThat(statement.find()).isTrue();
        jdbc.execute(statement.group());
        assertThat(columns()).isEqualTo(upgraded);
    }

    @Test
    void saveStoresProvenanceAndUpsertReplacesIt() {
        CabinEventService service = new CabinEventService(jdbc);
        Instant at = Instant.now().minusSeconds(5);
        var first = new CabinEvent.Provenance(1, List.of("humidity"), false);
        var second = new CabinEvent.Provenance(1, List.of("linkquality"), false);

        service.save(event(at, first));
        service.save(event(at, second)); // same id: save keeps the first report
        assertThat(read(service)).singleElement().extracting(CabinEvent::provenance).isEqualTo(first);

        service.upsert(event(at, second));
        assertThat(read(service)).singleElement().extracting(CabinEvent::provenance).isEqualTo(second);

        service.upsert(event(at, null)); // the row now holds a report whose provenance is unknown
        assertThat(read(service)).singleElement().extracting(CabinEvent::provenance).isNull();
    }

    @Test
    void aStoredValueWithInexactTypesReadsAsUnknownAndKeepsTheEvent() {
        CabinEventService service = new CabinEventService(jdbc);
        service.save(event(Instant.now().minusSeconds(5), null));
        for (String stored : List.of(
                "{\"version\":1,\"receivedKeys\":[\"humidity\"]}",
                "{\"version\":1,\"receivedKeys\":[\"humidity\"],\"retained\":null}",
                "{\"version\":1,\"receivedKeys\":[\"humidity\"],\"retained\":\"false\"}",
                "{\"version\":1,\"receivedKeys\":[1],\"retained\":false}",
                "\"humidity\"")) {
            jdbc.update("UPDATE cabin_event SET provenance = ?::jsonb", stored);
            assertThat(read(service)).as(stored).singleElement().satisfies(event -> {
                assertThat(event.provenance()).isNull();
                assertThat(event.payload()).containsEntry("humidity", 45);
            });
        }
        jdbc.update("UPDATE cabin_event SET provenance = ?::jsonb",
            "{\"version\":1,\"receivedKeys\":[\"humidity\"],\"retained\":false}");
        assertThat(read(service)).singleElement().extracting(CabinEvent::provenance)
            .isEqualTo(new CabinEvent.Provenance(1, List.of("humidity"), false));
    }

    @Test
    void thePreviousBackendStillStartsAndInsertsAfterTheUpgrade() {
        CabinEventService service = new CabinEventService(jdbc);
        jdbc.execute(PREVIOUS_TABLE);
        jdbc.update(PREVIOUS_INSERT, "after-rollback");

        assertThat(read(service)).singleElement().extracting(CabinEvent::provenance).isNull();
    }

    private static CabinEvent event(Instant at, CabinEvent.Provenance provenance) {
        return new CabinEvent("same", "sensor", "TELEMETRY", "INFO", at, Map.of("humidity", 45), provenance);
    }

    private static List<CabinEvent> read(CabinEventService service) {
        return service.recent("sensor", 10, Instant.now().minusSeconds(60));
    }

    private List<Map<String, Object>> columns() {
        return jdbc.queryForList("""
            SELECT column_name, data_type, is_nullable FROM information_schema.columns
            WHERE table_name = 'cabin_event' ORDER BY column_name""");
    }
}
