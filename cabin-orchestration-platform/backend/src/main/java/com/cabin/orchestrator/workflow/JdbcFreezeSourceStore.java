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
        // A cold reading is noted here, and committed, before it is processed; what remains was never recorded.
        jdbc.execute("""
            CREATE TABLE IF NOT EXISTS freeze_pending_reading (
              source_device_id TEXT PRIMARY KEY,
              observed_at      TIMESTAMPTZ NOT NULL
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
        // At the same time, only a source not already cold takes another event: cold wins a tie, and a second cold
        // event never displaces the first, whose replay must stay rejected.
        return jdbc.update("""
            INSERT INTO freeze_source_state AS s (source_device_id, cold, observed_at, event_id)
            VALUES (?, COALESCE(?::boolean, FALSE), ?, ?)
            ON CONFLICT (source_device_id) DO UPDATE SET
              cold = COALESCE(?::boolean, s.cold), observed_at = EXCLUDED.observed_at, event_id = EXCLUDED.event_id
            WHERE s.event_id <> EXCLUDED.event_id
              AND (EXCLUDED.observed_at > s.observed_at
                   OR (EXCLUDED.observed_at = s.observed_at AND NOT s.cold))
            """,
            sourceDeviceId, cold, Timestamp.from(observedAt.truncatedTo(ChronoUnit.MICROS)), eventId, cold) > 0;
    }

    @Override
    public void pend(String sourceDeviceId, Instant observedAt, String eventId) {
        Timestamp at = Timestamp.from(observedAt.truncatedTo(ChronoUnit.MICROS));
        jdbc.update("""
            INSERT INTO freeze_pending_reading AS p (source_device_id, observed_at)
            SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM freeze_source_state
              WHERE source_device_id = ? AND (event_id = ? OR observed_at > ? OR (cold AND observed_at = ?)))
            ON CONFLICT (source_device_id) DO UPDATE SET
              observed_at = GREATEST(p.observed_at, EXCLUDED.observed_at)
            """, sourceDeviceId, at, sourceDeviceId, eventId, at, at);
    }

    @Override
    public void resolve(String sourceDeviceId, boolean cold) {
        jdbc.update("""
            DELETE FROM freeze_pending_reading p USING freeze_source_state s
            WHERE p.source_device_id = ? AND s.source_device_id = p.source_device_id
              AND (s.observed_at > p.observed_at OR (?::boolean AND s.observed_at = p.observed_at))
            """, sourceDeviceId, cold);
    }

    @Override
    public boolean held() {
        return !heldSources().isEmpty();
    }

    @Override
    public List<String> heldSources() {
        return jdbc.queryForList("""
            SELECT source_device_id FROM freeze_source_state WHERE cold
            UNION SELECT source_device_id FROM freeze_pending_reading
            ORDER BY 1
            """, String.class);
    }

    @Override
    public void retire(String sourceDeviceId) {
        // A source known only from an unrecorded reading gets a state row just after it.
        jdbc.update("""
            INSERT INTO freeze_source_state AS s (source_device_id, cold, observed_at, event_id)
            SELECT source_device_id, FALSE, observed_at + INTERVAL '1 microsecond', ''
              FROM freeze_pending_reading WHERE source_device_id = ?
            ON CONFLICT (source_device_id) DO UPDATE SET observed_at = GREATEST(s.observed_at, EXCLUDED.observed_at)
            """, sourceDeviceId);
        // Moved just past its last time: an unstored event from that same moment must not count again.
        jdbc.update("""
            UPDATE freeze_source_state SET cold = FALSE, observed_at = observed_at + INTERVAL '1 microsecond'
            WHERE source_device_id = ? AND cold
            """, sourceDeviceId);
        jdbc.update("DELETE FROM freeze_pending_reading WHERE source_device_id = ?", sourceDeviceId);
    }
}
