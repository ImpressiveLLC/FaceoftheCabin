package com.cabin.orchestrator.events;

import com.cabin.orchestrator.devices.DeviceEventLookup;
import com.cabin.orchestrator.devices.DeviceReportingRelationshipRepository;
import com.cabin.orchestrator.devices.model.ConfirmationSource;
import com.cabin.orchestrator.devices.model.D7MeasurementTypes;
import com.cabin.orchestrator.devices.model.DeviceReportingRelationship;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;

/**
 * Same JdbcTemplate pattern as DeviceDisplayConfigService/FamilyNoteService/
 * ChoreCompletionService — the cabin_event table already existed (created
 * by an earlier session anticipating this) but had no reader or writer
 * until now; init() below is a no-op CREATE TABLE IF NOT EXISTS against
 * that existing schema, kept for consistency with the established pattern.
 */
@Service
public class CabinEventService implements DeviceEventLookup {

    private static final String STATUS_CHECK_TYPES = """
        starts_with(event_type, 'AUTOMATION_ALERT') OR starts_with(event_type, 'WORKFLOW_ACTION')
        OR starts_with(event_type, 'WORKFLOW_UNCONFIRMED') OR starts_with(event_type, 'STORAGE_')
        """;
    private final JdbcTemplate jdbc;
    private final DeviceReportingRelationshipRepository reportingRelationshipRepository;
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();

    @Autowired
    public CabinEventService(JdbcTemplate jdbc, DeviceReportingRelationshipRepository reportingRelationshipRepository) {
        this.jdbc = jdbc;
        this.reportingRelationshipRepository = reportingRelationshipRepository;
        jdbc.execute("""
            CREATE TABLE IF NOT EXISTS cabin_event (
              event_id   TEXT PRIMARY KEY,
              time       TIMESTAMPTZ NOT NULL DEFAULT now(),
              device_id  TEXT,
              event_type TEXT NOT NULL,
              severity   TEXT NOT NULL,
              payload    JSONB,
              provenance JSONB
            )""");
        // An existing table is not changed by the statement above. Nullable with no default: no rewrite, no
        // backfill, and a previous backend that names its columns keeps inserting.
        jdbc.execute("ALTER TABLE cabin_event ADD COLUMN IF NOT EXISTS provenance JSONB");
        jdbc.execute("CREATE INDEX IF NOT EXISTS cabin_event_time_idx ON cabin_event (\"time\" DESC)");
    }

    /** Convenience constructor for isolated unit tests that don't care about D7 persistence. */
    public CabinEventService(JdbcTemplate jdbc) {
        this(jdbc, new DeviceReportingRelationshipRepository() {
            @Override public void upsert(DeviceReportingRelationship relationship) { }
            @Override public List<DeviceReportingRelationship> findByDevice(String deviceId) { return List.of(); }
            @Override public Map<String, List<DeviceReportingRelationship>> loadAll() { return Map.of(); }
        });
    }

    public void save(CabinEvent event) {
        jdbc.update("""
            INSERT INTO cabin_event (event_id, time, device_id, event_type, severity, payload, provenance)
            VALUES (?,?,?,?,?,?::jsonb,?::jsonb)
            ON CONFLICT (event_id) DO NOTHING""",
            event.eventId(), java.sql.Timestamp.from(event.timestamp()), event.sourceDeviceId(),
            event.eventType(), event.severity(), toJson(event.payload()), toJson(event.provenance()));
    }

    /**
     * Same shape as save(), but updates the existing row on a collision
     * instead of silently keeping whatever was there first. Exists
     * specifically for Frigate-sourced events keyed by a deterministic id
     * (frigate:{frigateEventId}, see MqttBridgeService/
     * FrigateEventReconciliationService) -- the same underlying Frigate
     * tracked object is legitimately re-reported multiple times as it
     * evolves (hasClip/hasSnapshot can start false and flip true once the
     * clip finishes encoding; MQTT and the periodic REST reconciliation
     * can both observe the same event independently). DO NOTHING would
     * mean whichever report arrived first wins forever, even if it was
     * the least complete one -- the opposite of what's wanted here.
     * save() above stays untouched for every other event source
     * (motion/telemetry/direct-injection), which use a fresh random UUID
     * per event and have no reason to ever collide, let alone want a
     * later "duplicate" to overwrite an earlier one.
     */
    public void upsert(CabinEvent event) {
        jdbc.update("""
            INSERT INTO cabin_event (event_id, time, device_id, event_type, severity, payload, provenance)
            VALUES (?,?,?,?,?,?::jsonb,?::jsonb)
            ON CONFLICT (event_id) DO UPDATE SET
                time = EXCLUDED.time,
                device_id = EXCLUDED.device_id,
                event_type = EXCLUDED.event_type,
                severity = EXCLUDED.severity,
                payload = EXCLUDED.payload,
                provenance = EXCLUDED.provenance""",
            event.eventId(), java.sql.Timestamp.from(event.timestamp()), event.sourceDeviceId(),
            event.eventType(), event.severity(), toJson(event.payload()), toJson(event.provenance()));
    }

    /** Suppression reads need severity per key, not every event payload. Unknown
     * severity is conservatively critical; the shared key fixtures pin JS parity. */
    public Map<String, String> statusCheckSeverities(Instant since) {
        Map<String, String> result = new java.util.HashMap<>();
        jdbc.query("""
            SELECT 'automation:' || CASE WHEN jsonb_typeof(payload->'ruleId') = 'string'
                     THEN payload->>'ruleId' ELSE 'undefined' END || ':' ||
                   COALESCE(NULLIF(device_id, ''), 'none') AS alert_key,
                   CASE WHEN bool_or(severity IS NULL OR upper(severity) NOT IN ('INFO', 'WARN'))
                        THEN 'CRITICAL' WHEN bool_or(upper(severity) = 'WARN') THEN 'WARN'
                        ELSE 'INFO' END AS severity
            FROM cabin_event
            WHERE time >= ? AND (%s)
            GROUP BY alert_key
            """.formatted(STATUS_CHECK_TYPES), (org.springframework.jdbc.core.RowCallbackHandler) rs ->
                result.put(rs.getString("alert_key"), rs.getString("severity")), java.sql.Timestamp.from(since));
        return result;
    }

    /** Complete status-check window, shared by the display and suppression policy.
     * A display page limit must never remove a critical condition. */
    public List<CabinEvent> statusCheckEvents(Instant since) {
        return jdbc.queryForList("""
            SELECT * FROM cabin_event
            WHERE time >= ? AND (%s)
            ORDER BY time DESC, event_id
            """.formatted(STATUS_CHECK_TYPES), java.sql.Timestamp.from(since)).stream().map(this::fromRow).toList();
    }

    /** Most recent events, newest first, optionally filtered by camera/device and a lookback window. */
    public List<CabinEvent> recent(String deviceId, int limit, Instant since) {
        return recent(deviceId, limit, 0, since, null);
    }

    /**
     * WSJF bug #2 (Kidde false OFFLINE): DeviceHealthMonitor's own staleness
     * math is entirely a function of DeviceStatus.lastSeen, which for an
     * HA-polled device only refreshes when HomeAssistantDiscoveryService's
     * poll cycle actually sees that exact entity_id in /api/states -- Kidde
     * surfaces as several ungrouped HA entities (see that class's own
     * comment), so one entity going stale/renamed on the HA side can leave
     * its DeviceStatus row stuck while sibling entities for the "same"
     * physical device keep publishing real telemetry under their own
     * deviceIds. Rather than chase the exact HA-side cause, this gives
     * DeviceHealthMonitor a direct, adapter-agnostic way to ask "has
     * anything actually happened for this device recently" before ever
     * declaring it OFFLINE -- telemetry arrival is sufficient evidence of
     * liveness regardless of which adapter or availability mechanism
     * produced it.
     */
    @Override
    public boolean hasRecentEvent(String deviceId, String eventTypePrefix, Instant since) {
        return !recent(deviceId, 1, 0, since, List.of(eventTypePrefix)).isEmpty();
    }

    /**
     * W-65: per (ruleId, device) count of automation alerts in a window, for
     * the noisy-alert detector. Grouped in SQL because recent()'s 500-row
     * cap would silently undercount exactly the case this exists to find (a
     * very noisy rule). deviceId is nullable (null = every device). Events
     * with no device are skipped: an opportunity is per device.
     */
    public List<AlertEventCount> alertEventCounts(List<String> eventTypes, Instant since, String deviceId) {
        StringBuilder sql = new StringBuilder("""
            SELECT payload->>'ruleId' AS rule_id, device_id, COUNT(*) AS n, MIN(time) AS first_at, MAX(time) AS last_at
            FROM cabin_event
            WHERE time >= ? AND device_id IS NOT NULL AND event_type IN (""");
        java.util.List<Object> args = new java.util.ArrayList<>();
        args.add(java.sql.Timestamp.from(since));
        for (int i = 0; i < eventTypes.size(); i++) {
            sql.append(i == 0 ? "?" : ",?");
            args.add(eventTypes.get(i));
        }
        sql.append(")");
        if (deviceId != null && !deviceId.isBlank()) {
            sql.append(" AND device_id = ?");
            args.add(deviceId);
        }
        sql.append(" GROUP BY 1, 2");
        return jdbc.query(sql.toString(), (rs, i) -> new AlertEventCount(
            rs.getString("rule_id"), rs.getString("device_id"), rs.getLong("n"),
            rs.getTimestamp("first_at").toInstant(), rs.getTimestamp("last_at").toInstant()), args.toArray());
    }

    /**
     * Single event by its own id, or null if it doesn't exist. Added for
     * CameraMediaController's clip-by-time fallback (2026-08-18): a
     * motion-only event (MOTION_ON/OFF) has no frigateEventId to key the
     * existing /events/{frigateEventId}/clip endpoint off, so that
     * fallback needs to look the event back up by cabin-backend's own id
     * to recover its camera/timestamp instead.
     */
    public CabinEvent findById(String eventId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
            "SELECT * FROM cabin_event WHERE event_id = ?", eventId);
        return rows.isEmpty() ? null : fromRow(rows.get(0));
    }

    /** The newest TELEMETRY row of each device at or after {@code since}. */
    public List<CabinEvent> latestTelemetryByDevice(Instant since) {
        return jdbc.queryForList("""
            SELECT DISTINCT ON (device_id) * FROM cabin_event
            WHERE event_type = 'TELEMETRY' AND time >= ? AND device_id IS NOT NULL
            ORDER BY device_id, time DESC
            """, java.sql.Timestamp.from(since)).stream().map(this::fromRow).toList();
    }

    /**
     * Same as recent(), plus real server-side pagination (offset) and an
     * eventType-prefix filter -- added 2026-08-07 (Phase 7 §4a/§4c) so
     * CameraEventsPanel can ask for "just camera events" (DETECTION_*,
     * MOTION_*) directly instead of fetching everything and filtering
     * client-side (isCameraEvent, App.jsx), which was the original fast
     * fix. eventTypePrefixes is nullable/empty for "no filter", matching
     * every other optional-filter param on this method.
     */
    public List<CabinEvent> recent(String deviceId, int limit, int offset, Instant since, List<String> eventTypePrefixes) {
        StringBuilder sql = new StringBuilder("SELECT * FROM cabin_event WHERE time >= ?");
        java.util.List<Object> args = new java.util.ArrayList<>();
        args.add(java.sql.Timestamp.from(since));
        if (deviceId != null && !deviceId.isBlank()) {
            sql.append(" AND device_id = ?");
            args.add(deviceId);
        }
        if (eventTypePrefixes != null && !eventTypePrefixes.isEmpty()) {
            sql.append(" AND (");
            for (int i = 0; i < eventTypePrefixes.size(); i++) {
                if (i > 0) sql.append(" OR ");
                sql.append("event_type LIKE ?");
                args.add(eventTypePrefixes.get(i) + "%");
            }
            sql.append(")");
        }
        sql.append(" ORDER BY time DESC LIMIT ? OFFSET ?");
        args.add(limit);
        args.add(offset);
        return jdbc.queryForList(sql.toString(), args.toArray())
            .stream().map(this::fromRow).toList();
    }

    // Only substitute fixed SQL expressions here. User-supplied field names remain JDBC parameters.
    private static final String RECEIVED_NUMBER = """
            jsonb_typeof(provenance->'version') = 'number' AND provenance->>'version' = '1'
              AND provenance->'retained' = 'false'::jsonb
              AND jsonb_typeof(provenance->'receivedKeys') = 'array'
              AND NOT jsonb_path_exists(provenance, 'strict $.receivedKeys[*] ? (@.type() != "string")', '{}', true)
              AND provenance->'receivedKeys' @> jsonb_build_array(%1$s::text)
              AND jsonb_typeof(payload->%1$s::text) = 'number'
            """;

    /**
     * TELEMETRY events of one device whose message carried {@code field} as a number, per valid version 1, not retained
     * provenance. Filtered before ordering and limit. The type tests are as strict as CabinEvent's reader: jsonb alone
     * would treat the version 1.0 as 1, and a key list holding anything but strings is no evidence. Events with the same
     * time are ordered by id so that pages of an unchanged set do not repeat or skip one; the id says nothing about
     * which happened first.
     */
    public List<CabinEvent> reported(String deviceId, String field, int limit, int offset, Instant since) {
        return jdbc.queryForList("""
            SELECT * FROM cabin_event
            WHERE time >= ? AND device_id = ? AND event_type = 'TELEMETRY'
              AND (%s)
            ORDER BY time DESC, event_id LIMIT ? OFFSET ?
            """.formatted(RECEIVED_NUMBER.formatted("?")), java.sql.Timestamp.from(since), deviceId, field, field, limit, offset)
            .stream().map(this::fromRow).toList();
    }

    /**
     * Day-bucketed min/avg/max for one numeric TELEMETRY payload field on
     * one device, over the last N days -- built for a real historical
     * trend view (Monitoring panel's "History" section), not raw event
     * replay: recent()'s 200-row cap can't cover weeks of ~10-15min-
     * interval readings, and a chart wants day buckets, not thousands of
     * raw points. jsonb_exists(payload, ?) is used instead of the
     * `payload ? ?` operator -- the bare `?` operator collides with
     * JDBC's own placeholder syntax, a well-known Postgres+JDBC gotcha;
     * the function form sidesteps it entirely. The numeric-format regex
     * guards against a payload field that's sometimes non-numeric (mirrors
     * the same guard the Grafana dashboard panels already use for Kidde's
     * fields, cabin-telemetry.json).
     */
    public List<TelemetryDailyPoint> dailyAggregates(String deviceId, String payloadField, int days) {
        return dailyAggregates(List.of(deviceId), payloadField, days);
    }

    /**
     * The same aggregation over the rows of several device ids at once: a Zigbee device and the Home
     * Assistant sensor entities linked under it (see {@link ServiceHistory}), so a series does not stop
     * at the day the link was made.
     */
    public List<TelemetryDailyPoint> dailyAggregates(List<String> deviceIds, String payloadField, int days) {
        if (deviceIds.isEmpty()) return List.of();
        int cappedDays = Math.min(Math.max(days, 1), 366);
        Instant since = Instant.now().minus(java.time.Duration.ofDays(cappedDays));
        String sql = """
            SELECT date_trunc('day', time) AS day,
                   AVG((payload->>?)::numeric) AS avg_val,
                   MIN((payload->>?)::numeric) AS min_val,
                   MAX((payload->>?)::numeric) AS max_val,
                   COUNT(*) AS sample_count
            FROM cabin_event
            WHERE device_id IN (%s)
              AND jsonb_exists(payload, ?)
              AND payload->>? ~ '^-?[0-9]+\\.?[0-9]*$'
              AND time >= ?
            GROUP BY 1 ORDER BY 1
            """.formatted(String.join(",", java.util.Collections.nCopies(deviceIds.size(), "?")));
        // W-21: `since` is a precise instant ("N days ago from right now"),
        // not a day boundary, so the earliest day this query can ever
        // return is almost always partial -- it only has samples from
        // `since` onward within that day, not the whole day. Marked
        // here (once, from `since` itself) rather than trusting each row's
        // own sample_count, since a fully-reported partial day and a
        // sparsely-reported full day are not distinguishable by count alone.
        // The boundary is asked of the database, not truncated in Java: the
        // query's date_trunc('day', time) buckets by the JDBC session's
        // timezone (the connecting JVM's default -- America/Chicago on the
        // M920q), so a UTC-based truncation here would never equal a row's
        // `day` there and `partial` would silently never be set.
        Instant sinceDayStart = jdbc.queryForObject(
            "SELECT date_trunc('day', ?::timestamptz)", java.sql.Timestamp.class,
            java.sql.Timestamp.from(since)).toInstant();
        boolean sinceIsMidExactly = since.equals(sinceDayStart);
        List<Object> args = new java.util.ArrayList<>(List.of(payloadField, payloadField, payloadField));
        args.addAll(deviceIds);
        args.addAll(List.of(payloadField, payloadField, java.sql.Timestamp.from(since)));
        return jdbc.queryForList(sql, args.toArray())
            .stream().map(row -> toDailyPoint(row, sinceDayStart, sinceIsMidExactly)).toList();
    }

    /**
     * W-173: min/avg/max per intraday bucket for the same rows {@link #dailyAggregates} reads, so a spike
     * inside one day can be seen and timed. Buckets are the wall clock of {@code zone} (see
     * {@link HistoryBucket#startOf}); the zone is a parameter of the query, so neither the JVM default nor
     * the database session's zone moves a boundary. Read only.
     */
    public List<TelemetryDailyPoint> intradayAggregates(List<String> deviceIds, String payloadField, int days,
                                                        HistoryBucket bucket, ZoneId zone) {
        return intradayAggregates(deviceIds, payloadField, days, bucket, zone, Instant.now());
    }

    /** As above with the end of the window given, for fixtures at fixed dates. */
    List<TelemetryDailyPoint> intradayAggregates(List<String> deviceIds, String payloadField, int days,
                                                 HistoryBucket bucket, ZoneId zone, Instant now) {
        if (!bucket.intraday()) throw new IllegalArgumentException("not an intraday bucket: " + bucket.code());
        if (deviceIds.isEmpty()) return List.of();
        int cappedDays = Math.min(Math.max(days, 1), 366);
        Instant since = now.minus(java.time.Duration.ofDays(cappedDays));
        String sql = """
            SELECT to_timestamp(floor((EXTRACT(EPOCH FROM time) + utc_offset) / ?) * ? - utc_offset) AS bucket_start,
                   AVG(val) AS avg_val,
                   MIN(val) AS min_val,
                   MAX(val) AS max_val,
                   COUNT(*) AS sample_count,
                   (array_agg(time ORDER BY val DESC, time ASC))[1] AS max_at
            FROM (
              SELECT time,
                     (payload->>?)::numeric AS val,
                     EXTRACT(EPOCH FROM ((time AT TIME ZONE ?) - (time AT TIME ZONE 'UTC'))) AS utc_offset
              FROM cabin_event
              WHERE device_id IN (%s)
                AND jsonb_exists(payload, ?)
                AND payload->>? ~ '^-?[0-9]+\\.?[0-9]*$'
                AND time >= ?
            ) readings
            GROUP BY 1 ORDER BY 1
            """.formatted(String.join(",", java.util.Collections.nCopies(deviceIds.size(), "?")));
        List<Object> args = new java.util.ArrayList<>(
            List.of(bucket.seconds(), bucket.seconds(), payloadField, zone.getId()));
        args.addAll(deviceIds);
        args.addAll(List.of(payloadField, payloadField, java.sql.Timestamp.from(since)));
        Instant firstBucket = bucket.startOf(since, zone);
        boolean sinceIsBoundary = since.equals(firstBucket);
        return jdbc.queryForList(sql, args.toArray()).stream().map(row -> {
            Instant start = ((java.sql.Timestamp) row.get("bucket_start")).toInstant();
            return new TelemetryDailyPoint(start,
                ((Number) row.get("avg_val")).doubleValue(),
                ((Number) row.get("min_val")).doubleValue(),
                ((Number) row.get("max_val")).doubleValue(),
                ((Number) row.get("sample_count")).longValue(),
                !sinceIsBoundary && start.equals(firstBucket),
                ((java.sql.Timestamp) row.get("max_at")).toInstant());
        }).toList();
    }

    /**
     * The real, per-device ground truth for "which numeric telemetry
     * fields has this device ever actually logged" -- added 2026-08-27
     * after DeviceType.telemetryFields()'s static per-type guess turned
     * out too blunt: it assumes every TEMPERATURE_SENSOR reports humidity
     * too (true for the Sonoff SNZB-02WD combo units this rule was
     * written around), but z2m-temp_outside_lowest (model SNZB-02LD, also
     * typed TEMPERATURE_SENSOR) has never once logged a humidity reading
     * in its full history -- confirmed via this exact query returning zero
     * rows for it. A type-level assumption can't tell those two apart;
     * only observed data can. Feeds SensorHistoryPanel's field/device
     * picker (App.jsx) so a device only ever appears as an option for a
     * field it has actually reported, not one its type happens to be
     * associated with elsewhere. Same numeric-format guard as
     * dailyAggregates() -- a payload field that's sometimes non-numeric
     * (or a stray non-telemetry key) must not count as "reports this
     * field."
     */
    public Map<String, List<String>> reportedFieldsByDevice() {
        String sql = """
            SELECT device_id, key AS field,
                   MAX(time) FILTER (WHERE provenance IS NULL OR (%s)) AS observed_at
            FROM cabin_event, jsonb_object_keys(payload) AS key
            WHERE event_type = 'TELEMETRY'
              AND device_id IS NOT NULL
              AND payload ->> key ~ '^-?[0-9]+\\.?[0-9]*$'
            GROUP BY device_id, key
            """.formatted(RECEIVED_NUMBER.formatted("key"));
        Map<String, List<String>> result = new java.util.LinkedHashMap<>();
        for (Map<String, Object> row : jdbc.queryForList(sql)) {
            String deviceId = (String) row.get("device_id");
            String field = (String) row.get("field");
            result.computeIfAbsent(deviceId, k -> new java.util.ArrayList<>()).add(field);
            // History includes cached fields. Only advance evidence on a qualifying event.
            // For HA and legacy rows without provenance this is last logged, not verified receipt.
            var observedAt = (java.sql.Timestamp) row.get("observed_at");
            if (observedAt == null) continue;
            D7MeasurementTypes.toMeasurementType(field).ifPresent(measurementType ->
                reportingRelationshipRepository.upsert(new DeviceReportingRelationship(
                    deviceId, field, measurementType, ConfirmationSource.EMPIRICAL_OBSERVATION, observedAt.toInstant())));
        }
        return result;
    }

    /**
     * Most recent TELEMETRY event for one numeric payload field whose value
     * is at or below a threshold, within a lookback window -- built for
     * OptimizationAnalyticsService's continuous-power-draw check ("when did
     * this device last report near-zero power, if ever, in the window").
     * Same numeric-format guard as dailyAggregates().
     */
    public java.util.Optional<Instant> mostRecentAtOrBelow(String deviceId, String payloadField, double threshold, Instant since) {
        String sql = """
            SELECT time FROM cabin_event
            WHERE device_id = ? AND event_type = 'TELEMETRY'
              AND jsonb_exists(payload, ?)
              AND payload->>? ~ '^-?[0-9]+\\.?[0-9]*$'
              AND (payload->>?)::numeric <= ?
              AND time >= ?
            ORDER BY time DESC LIMIT 1
            """;
        List<Map<String, Object>> rows = jdbc.queryForList(sql,
            deviceId, payloadField, payloadField, payloadField, threshold, java.sql.Timestamp.from(since));
        return rows.isEmpty() ? java.util.Optional.empty() : rowTime(rows.get(0));
    }

    /**
     * Earliest TELEMETRY event reporting this numeric field within a
     * lookback window -- the anchor used when a device has never reported
     * at/below the "off" threshold anywhere in that window (see
     * mostRecentAtOrBelow above), so a continuous-draw duration has *some*
     * real timestamp to measure from rather than assuming Instant.MIN.
     */
    public java.util.Optional<Instant> earliestInWindow(String deviceId, String payloadField, Instant since) {
        String sql = """
            SELECT time FROM cabin_event
            WHERE device_id = ? AND event_type = 'TELEMETRY'
              AND jsonb_exists(payload, ?)
              AND payload->>? ~ '^-?[0-9]+\\.?[0-9]*$'
              AND time >= ?
            ORDER BY time ASC LIMIT 1
            """;
        List<Map<String, Object>> rows = jdbc.queryForList(sql,
            deviceId, payloadField, payloadField, java.sql.Timestamp.from(since));
        return rows.isEmpty() ? java.util.Optional.empty() : rowTime(rows.get(0));
    }

    // Same defensive instanceof pattern as fromRow()/toDailyPoint() below --
    // a query returning only a "time" column still goes through the
    // driver's generic row mapping, so treat a surprising type as "no
    // timestamp" rather than risking a ClassCastException.
    private java.util.Optional<Instant> rowTime(Map<String, Object> row) {
        Object timeVal = row.get("time");
        return timeVal instanceof java.sql.Timestamp t ? java.util.Optional.of(t.toInstant()) : java.util.Optional.empty();
    }

    private TelemetryDailyPoint toDailyPoint(Map<String, Object> row, Instant sinceDayStart, boolean sinceIsMidnightExactly) {
        Object dayVal = row.get("day");
        Instant day = dayVal instanceof java.sql.Timestamp t ? t.toInstant() : Instant.now();
        Number avg = (Number) row.get("avg_val");
        Number min = (Number) row.get("min_val");
        Number max = (Number) row.get("max_val");
        Number count = (Number) row.get("sample_count");
        boolean partial = !sinceIsMidnightExactly && day.equals(sinceDayStart);
        return new TelemetryDailyPoint(day,
            avg == null ? null : avg.doubleValue(),
            min == null ? null : min.doubleValue(),
            max == null ? null : max.doubleValue(),
            count == null ? 0 : count.longValue(),
            partial);
    }

    private CabinEvent fromRow(Map<String, Object> row) {
        Object timeVal = row.get("time");
        Instant ts = timeVal instanceof java.sql.Timestamp t ? t.toInstant() : Instant.now();
        return new CabinEvent(
            (String) row.get("event_id"),
            (String) row.get("device_id"),
            (String) row.get("event_type"),
            (String) row.get("severity"),
            ts,
            parseJson(row.get("payload")),
            parseProvenance(row.get("provenance")));
    }

    // The jsonb column comes back from the JDBC driver as a PGobject, not a
    // String — same "the driver's default row mapping doesn't match what
    // the column actually is" issue would trip up any jsonb column read via
    // queryForList's generic Map<String,Object>, not specific to this table.
    private Map<String, Object> parseJson(Object payload) {
        if (payload == null) return Map.of();
        String json = payload.toString();
        if (json.isBlank()) return Map.of();
        try { return mapper.readValue(json, new TypeReference<>() {}); }
        catch (Exception e) { return Map.of(); }
    }

    // Unreadable provenance is unknown provenance, never a reason to lose the event.
    private CabinEvent.Provenance parseProvenance(Object stored) {
        if (stored == null) return null;
        try { return mapper.readValue(stored.toString(), CabinEvent.Provenance.class); }
        catch (Exception e) { return null; }
    }

    private String toJson(CabinEvent.Provenance provenance) {
        if (provenance == null) return null;
        try { return mapper.writeValueAsString(provenance); }
        catch (Exception e) { return null; }
    }

    private String toJson(Map<String, Object> payload) {
        if (payload == null || payload.isEmpty()) return "{}";
        try { return mapper.writeValueAsString(payload); }
        catch (Exception e) { return "{}"; }
    }
}
