package com.cabin.orchestrator.alerts;

import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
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
import static org.junit.jupiter.api.Assertions.assertNotEquals;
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
        Pruned pruned = pruneAtTheBoundary(pruneSql(365));

        assertEquals(1, pruned.removed());
        assertEquals(List.of("cutoff", "inside"), pruned.kept());
    }

    /** The boundary test has to notice a prune that also takes the row exactly at the cutoff. Edits a copy only. */
    @Test
    void theBoundaryTestSeesAnInclusiveCutoff() throws IOException {
        String inclusive = pruneSql(365).replace("occurred_at < now()", "occurred_at <= now()");
        assertNotEquals(pruneSql(365), inclusive);

        Pruned pruned = pruneAtTheBoundary(inclusive);

        assertEquals(2, pruned.removed());
        assertEquals(List.of("inside"), pruned.kept());
    }

    private record Pruned(int removed, List<String> kept) {}

    /**
     * One transaction, so the fixture and the prune read the same now(): it is the transaction's start, on the
     * database's own clock. The rows sit at the cutoff and one microsecond to either side of it.
     */
    private static Pruned pruneAtTheBoundary(String sql) {
        DriverManagerDataSource source = new DriverManagerDataSource(
            POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        JdbcTemplate jdbc = new JdbcTemplate(source);
        new JdbcAlertHistoryStore(jdbc);
        jdbc.update("TRUNCATE alert_history");
        return new TransactionTemplate(new DataSourceTransactionManager(source)).execute(status -> {
            atCutoff(jdbc, "older", "- interval '1 microsecond'");
            atCutoff(jdbc, "cutoff", "");
            atCutoff(jdbc, "inside", "+ interval '1 microsecond'");
            int removed = jdbc.update(sql);
            return new Pruned(removed,
                jdbc.queryForList("SELECT alert_key FROM alert_history ORDER BY alert_key", String.class));
        });
    }

    private static void atCutoff(JdbcTemplate jdbc, String key, String offset) {
        jdbc.update("INSERT INTO alert_history (occurred_at, alert_key, kind, action) "
            + "VALUES (now() - make_interval(days => 365) " + offset + ", ?, 'device', 'SNOOZED')", key);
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
