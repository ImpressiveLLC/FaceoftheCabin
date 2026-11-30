package com.cabin.orchestrator.alerts;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.util.List;

/**
 * Persists alert acknowledgments (ignore/snooze). Same idempotent
 * CREATE TABLE IF NOT EXISTS + upsert pattern as JdbcWorkflowRuleStore --
 * see that class for the precedent this follows.
 */
@Repository
public class JdbcAlertAcknowledgmentStore {

    private final JdbcTemplate jdbc;
    private final JdbcAlertHistoryStore history;

    public JdbcAlertAcknowledgmentStore(JdbcTemplate jdbc, JdbcAlertHistoryStore history) {
        this.jdbc = jdbc;
        this.history = history;
        jdbc.execute("""
            CREATE TABLE IF NOT EXISTS alert_acknowledgment (
              alert_key        TEXT PRIMARY KEY,
              mode             TEXT NOT NULL,
              snoozed_until    TIMESTAMPTZ,
              acknowledged_by  TEXT,
              acknowledged_at  TIMESTAMPTZ NOT NULL DEFAULT now()
            )""");
        jdbc.execute("ALTER TABLE alert_acknowledgment ADD COLUMN IF NOT EXISTS acknowledged_severity TEXT");
    }

    public void save(AlertAcknowledgment ack) {
        jdbc.update("""
            INSERT INTO alert_acknowledgment (alert_key, mode, snoozed_until, acknowledged_by, acknowledged_at, acknowledged_severity)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT (alert_key) DO UPDATE SET
              mode = EXCLUDED.mode, snoozed_until = EXCLUDED.snoozed_until,
              acknowledged_by = EXCLUDED.acknowledged_by, acknowledged_at = EXCLUDED.acknowledged_at, acknowledged_severity = EXCLUDED.acknowledged_severity
            """,
            ack.alertKey(), ack.mode(),
            ack.snoozedUntil() == null ? null : Timestamp.from(ack.snoozedUntil()),
            ack.acknowledgedBy(), Timestamp.from(ack.acknowledgedAt()), ack.acknowledgedSeverity());
    }

    /** True when there was an acknowledgment to remove. */
    public boolean clear(String alertKey) {
        return jdbc.update("DELETE FROM alert_acknowledgment WHERE alert_key = ?", alertKey) > 0;
    }

    /**
     * Active = IGNORED (no expiry) or SNOOZED with snoozed_until still in
     * the future. An expired SNOOZED row is deleted here, not just
     * filtered out of the result -- the table stays a live "currently
     * suppressed" set. The history of every acknowledgment lives in
     * alert_history (W-64): each expiry deleted here is logged there as
     * SNOOZE_EXPIRED, stamped with the time it actually expired. RETURNING
     * prevents two concurrent readers from claiming the same expiry.
     * The transaction also rolls back the delete if its history write fails.
     */
    @Transactional
    public List<AlertAcknowledgment> activeAcknowledgments() {
        jdbc.query("""
            DELETE FROM alert_acknowledgment WHERE mode = 'SNOOZED' AND snoozed_until < now()
            RETURNING alert_key, snoozed_until""",
            rs -> {
                Timestamp until = rs.getTimestamp("snoozed_until");
                history.append(AlertHistoryEntry.ofAcknowledgment(rs.getString("alert_key"), "SNOOZE_EXPIRED", null,
                    until.toInstant(), until.toInstant()));
            });
        return jdbc.query(
            "SELECT alert_key, mode, snoozed_until, acknowledged_by, acknowledged_at, acknowledged_severity FROM alert_acknowledgment",
            (rs, i) -> new AlertAcknowledgment(
                rs.getString("alert_key"),
                rs.getString("mode"),
                rs.getTimestamp("snoozed_until") == null ? null : rs.getTimestamp("snoozed_until").toInstant(),
                rs.getString("acknowledged_by"),
                rs.getTimestamp("acknowledged_at").toInstant(), rs.getString("acknowledged_severity")));
    }
}
