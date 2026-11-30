package com.cabin.orchestrator.alerts;

import org.junit.jupiter.api.Test;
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

/** The owner script's SQL and the health query against a real Postgres: they must keep the same rows. */
@Testcontainers
class AlertHistoryRetentionIntegrationTest {

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine");

    private static void row(JdbcTemplate jdbc, String key, String action, long daysAgo) {
        jdbc.update("INSERT INTO alert_history (occurred_at, alert_key, kind, action) VALUES (?,?,?,?)",
            Timestamp.from(Instant.now().minus(daysAgo, ChronoUnit.DAYS)), key, "device", action);
    }

    private static String pruneSql(int days) throws IOException {
        Path dir = Path.of("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve("scripts/host/alert-history-prune.sql"))) dir = dir.getParent();
        if (dir == null) throw new IOException("scripts/host/alert-history-prune.sql not found above the module");
        return Files.readAllLines(dir.resolve("scripts/host/alert-history-prune.sql")).stream()
            .filter(line -> !line.startsWith("--")).collect(Collectors.joining("\n"))
            .replace("__DAYS__", String.valueOf(days));
    }

    @Test
    void oldRowsGoButEachAlertsLatestTransitionStays() throws IOException {
        JdbcTemplate jdbc = new JdbcTemplate(new DriverManagerDataSource(
            POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword()));
        JdbcAlertHistoryStore store = new JdbcAlertHistoryStore(jdbc);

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
