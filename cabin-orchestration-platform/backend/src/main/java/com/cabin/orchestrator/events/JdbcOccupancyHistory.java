package com.cabin.orchestrator.events;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Optional;

/** Reads the most recent stored occupancy value for a sensor. Never throws: ingest must not depend on it. */
@Component
public class JdbcOccupancyHistory implements OccupancyHistory {

    private static final Logger log = LoggerFactory.getLogger(JdbcOccupancyHistory.class);

    private final JdbcTemplate jdbc;

    public JdbcOccupancyHistory(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public Optional<Boolean> lastKnown(String deviceId) {
        try {
            List<String> rows = jdbc.queryForList("""
                SELECT payload->>'occupancy'
                FROM cabin_event
                WHERE device_id = ? AND event_type = 'TELEMETRY' AND jsonb_exists(payload, 'occupancy')
                ORDER BY time DESC LIMIT 1""", String.class, deviceId);
            // A payload holding an explicit JSON null passes jsonb_exists and comes back as SQL NULL: a successful read of "unknown",
            // not a failure. Do not look further back for an older value.
            if (rows.isEmpty() || rows.get(0) == null) return Optional.empty();
            return switch (rows.get(0)) {
                case "true" -> Optional.of(true);
                case "false" -> Optional.of(false);
                default -> Optional.empty();
            };
        } catch (Exception e) {
            // Unknown is still the answer (ingest must not depend on this), but a database failure is no longer silent. Only the
            // device id and the exception class are logged: no message, SQL or payload. The adapter asks whenever the previous
            // occupancy is unavailable (after a restart, or after the attribute was removed), so volume follows those events and is
            // bounded by the number of occupancy sensors reporting.
            log.warn("occupancy history unavailable for {}: {}", deviceId, e.getClass().getSimpleName());
            return Optional.empty();
        }
    }
}
