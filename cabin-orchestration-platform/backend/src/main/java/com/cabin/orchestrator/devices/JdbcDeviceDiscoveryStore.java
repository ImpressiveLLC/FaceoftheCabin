package com.cabin.orchestrator.devices;

import com.cabin.orchestrator.devices.model.DeviceDiscoveryResult;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Optional;

/**
 * Persists device self-discovery results independently from the live
 * `device` table (see JdbcDeviceLifecycleStore) -- a discovery run is a
 * proposal, never authoritative, until a person explicitly applies
 * selected fields through DeviceRegistry.
 */
@Repository
public class JdbcDeviceDiscoveryStore {

    private static final Logger log = LoggerFactory.getLogger(JdbcDeviceDiscoveryStore.class);
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;

    public JdbcDeviceDiscoveryStore(JdbcTemplate jdbc, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        jdbc.execute("""
            CREATE TABLE IF NOT EXISTS device_discovery_result (
              run_id       TEXT PRIMARY KEY,
              device_id    TEXT NOT NULL,
              requested_at TIMESTAMPTZ NOT NULL,
              applied_at   TIMESTAMPTZ,
              result       JSONB NOT NULL
            )""");
        jdbc.execute("""
            CREATE INDEX IF NOT EXISTS device_discovery_result_device_idx
            ON device_discovery_result (device_id, requested_at DESC)""");
    }

    public void save(DeviceDiscoveryResult result) {
        jdbc.update("""
            INSERT INTO device_discovery_result (run_id, device_id, requested_at, applied_at, result)
            VALUES (?, ?, ?, ?, ?::jsonb)
            ON CONFLICT (run_id) DO UPDATE SET
              applied_at = EXCLUDED.applied_at,
              result = EXCLUDED.result
            """,
            result.runId(), result.deviceId(),
            Timestamp.from(result.requestedAt()),
            result.appliedAt() == null ? null : Timestamp.from(result.appliedAt()),
            toJson(result));
    }

    public Optional<DeviceDiscoveryResult> latestFor(String deviceId) {
        List<DeviceDiscoveryResult> rows = jdbc.query("""
            SELECT result::text AS result FROM device_discovery_result
            WHERE device_id = ? ORDER BY requested_at DESC LIMIT 1
            """, (rs, rowNum) -> fromJson(rs.getString("result")), deviceId);
        return rows.stream().filter(Objects::nonNull).findFirst();
    }

    /**
     * True only for a finished run of this device: the row is keyed by this run and device, the stored
     * result names the same two, and it has at least one match. A pending or unreadable row is false.
     */
    public boolean hasCompletedRun(String runId, String deviceId) {
        List<DeviceDiscoveryResult> rows = jdbc.query("""
            SELECT result::text AS result FROM device_discovery_result WHERE run_id = ? AND device_id = ?
            """, (rs, rowNum) -> fromJson(rs.getString("result")), runId, deviceId);
        return rows.stream().filter(Objects::nonNull).anyMatch(r -> runId.equals(r.runId())
            && deviceId.equals(r.deviceId()) && r.matches() != null && r.matches().stream().anyMatch(Objects::nonNull));
    }

    /** Either mark counts: the column and the document are written together, but a row holding one was still used. */
    public boolean wasApplied(String runId) {
        return !jdbc.queryForList("""
            SELECT 1 FROM device_discovery_result
            WHERE run_id = ? AND (applied_at IS NOT NULL OR result->>'appliedAt' IS NOT NULL)
            """, runId).isEmpty();
    }

    /**
     * Records the first application only; a run that already has a mark keeps it. False when there is no readable run
     * to mark, so nothing records that it was used.
     */
    public boolean markApplied(String runId, Instant appliedAt) {
        if (wasApplied(runId)) return true;
        // The `applied_at` SQL column and the JSONB `result` blob's own
        // appliedAt field must stay in sync -- latestFor() deserializes the
        // blob, not the column, so a raw column-only UPDATE here would
        // silently never be visible to a caller. Round-trip through save()
        // so both are rewritten from one updated record.
        List<DeviceDiscoveryResult> rows = jdbc.query("""
            SELECT result::text AS result FROM device_discovery_result WHERE run_id = ?
            """, (rs, rowNum) -> fromJson(rs.getString("result")), runId);
        Optional<DeviceDiscoveryResult> found = rows.stream().filter(Objects::nonNull).findFirst();
        found.ifPresent(existing ->
            save(new DeviceDiscoveryResult(existing.runId(), existing.deviceId(),
                existing.requestedAt(), appliedAt, existing.matches())));
        return found.isPresent();
    }

    private String toJson(DeviceDiscoveryResult result) {
        try {
            return mapper.writeValueAsString(result);
        } catch (Exception e) {
            throw new IllegalStateException("Could not serialize discovery result", e);
        }
    }

    private DeviceDiscoveryResult fromJson(String json) {
        try {
            return mapper.readValue(json, DeviceDiscoveryResult.class);
        } catch (Exception e) {
            // A malformed or future-version row must not prevent the rest
            // of the app from working -- same defensive pattern as
            // JdbcDeviceLifecycleStore.loadAll().
            log.warn("Skipping invalid persisted discovery result: {}", e.getMessage());
            return null;
        }
    }
}
