package com.cabin.orchestrator.alerts;

import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

/** The owner script's SQL and the health query against a real Postgres: they must keep the same rows. */
@Testcontainers
class AlertHistoryRetentionIntegrationTest {

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine");

    private static void row(JdbcTemplate jdbc, String key, String action, long daysAgo) {
        jdbc.update("INSERT INTO alert_history (occurred_at, alert_key, kind, action) VALUES (?,?,?,?)",
            Timestamp.from(Instant.now().minus(daysAgo, ChronoUnit.DAYS)), key, "device", action);
    }

    private static String sqlFile(String name) throws IOException {
        Path dir = Path.of("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve("scripts/host/" + name))) dir = dir.getParent();
        if (dir == null) throw new IOException("scripts/host/" + name + " not found above the module");
        return Files.readAllLines(dir.resolve("scripts/host/" + name)).stream()
            .filter(line -> !line.startsWith("--")).collect(Collectors.joining("\n"));
    }

    private static String pruneSql(int days) throws IOException {
        return sqlFile("alert-history-prune.sql").replace("__DAYS__", String.valueOf(days));
    }

    /** The statement the owner script runs: the delete, undone unless it removes exactly the confirmed rows. */
    private static String guardedSql(int days, long confirmed) throws IOException {
        return sqlFile("alert-history-prune-guarded.sql")
            .replace("__DELETE__", pruneSql(days)).replace("__CONFIRMED__", String.valueOf(confirmed));
    }

    private static JdbcTemplate jdbc() {
        return new JdbcTemplate(new DriverManagerDataSource(
            POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword()));
    }

    @Test
    void rowsAreRemovedOnlyPastTheRetentionBoundary() throws IOException {
        JdbcTemplate jdbc = jdbc();
        new JdbcAlertHistoryStore(jdbc);
        jdbc.update("TRUNCATE alert_history");
        row(jdbc, "inside", "SNOOZED", 364);
        row(jdbc, "boundary", "SNOOZED", 365);   // inserted 365 days before an earlier now(), so just past it

        assertEquals(1, jdbc.update(pruneSql(365)));
        assertEquals(List.of("inside"), jdbc.queryForList("SELECT alert_key FROM alert_history", String.class));
    }

    @Test
    void aCountThatNoLongerMatchesDeletesNothing() throws IOException {
        JdbcTemplate jdbc = jdbc();
        new JdbcAlertHistoryStore(jdbc);
        jdbc.update("TRUNCATE alert_history");
        row(jdbc, "a", "SNOOZED", 400);
        row(jdbc, "b", "SNOOZED", 401);

        String confirmedOne = guardedSql(365, 1);
        assertThrows(DataAccessException.class, () -> jdbc.execute(confirmedOne));
        assertEquals(2, jdbc.queryForObject("SELECT count(*) FROM alert_history", Integer.class));

        jdbc.execute(guardedSql(365, 2));
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM alert_history", Integer.class));
    }

    @Test
    void oldRowsGoButEachAlertsLatestTransitionStays() throws IOException {
        JdbcTemplate jdbc = jdbc();
        JdbcAlertHistoryStore store = new JdbcAlertHistoryStore(jdbc);
        jdbc.update("TRUNCATE alert_history");

        row(jdbc, "open", "RAISED", 500);        // latest transition of a still-open alert: kept
        row(jdbc, "cycled", "RAISED", 480);      // old, superseded: removed
        row(jdbc, "cycled", "RESOLVED", 470);    // old, superseded: removed
        row(jdbc, "cycled", "RAISED", 10);       // recent: kept
        row(jdbc, "acked", "SNOOZED", 400);      // old acknowledgment: removed
        row(jdbc, "young", "IGNORED", 364);      // inside retention: kept

        assertEquals(480, ChronoUnit.DAYS.between(store.oldestRemovable().orElseThrow(), Instant.now()));
        assertEquals(3, jdbc.update(pruneSql(365)));
        assertEquals(List.of("cycled", "open", "young"),
            jdbc.queryForList("SELECT alert_key FROM alert_history ORDER BY alert_key", String.class));
        assertEquals("RAISED", store.latestTransitionByKey().get("open"));
        assertEquals(364, ChronoUnit.DAYS.between(store.oldestRemovable().orElseThrow(), Instant.now()));
    }
}
