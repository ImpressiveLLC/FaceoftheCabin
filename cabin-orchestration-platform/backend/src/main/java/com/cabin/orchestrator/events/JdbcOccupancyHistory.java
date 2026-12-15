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
            if (rows.isEmpty()) return Optional.empty();
            return switch (rows.get(0)) {
                case "true" -> Optional.of(true);
                case "false" -> Optional.of(false);
                default -> Optional.empty();
            };
        } catch (Exception e) {
            // Unknown is still the answer (ingest must not depend on this), but a database failure is no longer silent. Only the
            // device id and the exception class are logged: no message, SQL or payload. The adapter asks once per device after a
            // restart, so this is bounded by the device count.
            log.warn("occupancy history unavailable for {}: {}", deviceId, e.getClass().getSimpleName());
            return Optional.empty();
        }
    }
}
