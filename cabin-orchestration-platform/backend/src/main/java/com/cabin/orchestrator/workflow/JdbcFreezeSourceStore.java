package com.cabin.orchestrator.workflow;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.function.Supplier;

@Repository
public class JdbcFreezeSourceStore implements FreezeSources {

    // Any fixed number no other advisory lock in this database uses.
    private static final long LOCK = 8_400_001L;

    private final JdbcTemplate jdbc;
    private final TransactionTemplate transaction;

    public JdbcFreezeSourceStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
        // Statements made through any JdbcTemplate on this data source, on this thread, join the transaction.
        this.transaction = new TransactionTemplate(new DataSourceTransactionManager(jdbc.getDataSource()));
        jdbc.execute("""
            CREATE TABLE IF NOT EXISTS freeze_source_state (
              source_device_id TEXT PRIMARY KEY,
              cold             BOOLEAN NOT NULL,
              observed_at      TIMESTAMPTZ NOT NULL,
              event_id         TEXT NOT NULL
            )""");
    }

    @Override
    public <T> T locked(Supplier<T> work) {
        return transaction.execute(status -> {
            jdbc.query("SELECT pg_advisory_xact_lock(?)", rs -> { }, LOCK);
            return work.get();
        });
    }

    @Override
    public boolean apply(String sourceDeviceId, Boolean cold, Instant observedAt, String eventId) {
        // A source first seen inside the band is not cold. Postgres keeps microseconds.
        return jdbc.update("""
            INSERT INTO freeze_source_state AS s (source_device_id, cold, observed_at, event_id)
            VALUES (?, COALESCE(?::boolean, FALSE), ?, ?)
            ON CONFLICT (source_device_id) DO UPDATE SET
              cold = COALESCE(?::boolean, s.cold), observed_at = EXCLUDED.observed_at, event_id = EXCLUDED.event_id
            WHERE s.event_id <> EXCLUDED.event_id
              AND (EXCLUDED.observed_at > s.observed_at
                   OR (EXCLUDED.observed_at = s.observed_at AND (NOT s.cold OR COALESCE(?::boolean, FALSE))))
            """,
            sourceDeviceId, cold, Timestamp.from(observedAt.truncatedTo(ChronoUnit.MICROS)), eventId, cold, cold) > 0;
    }

    @Override
    public boolean isCold(String sourceDeviceId) {
        return jdbc.queryForList("SELECT cold FROM freeze_source_state WHERE source_device_id = ?", Boolean.class,
            sourceDeviceId).contains(Boolean.TRUE);
    }

    @Override
    public boolean anyCold() {
        return !coldSources().isEmpty();
    }

    @Override
    public List<String> coldSources() {
        return jdbc.queryForList("SELECT source_device_id FROM freeze_source_state WHERE cold", String.class);
    }

    @Override
    public void forget(String sourceDeviceId) {
        jdbc.update("DELETE FROM freeze_source_state WHERE source_device_id = ?", sourceDeviceId);
    }
}
