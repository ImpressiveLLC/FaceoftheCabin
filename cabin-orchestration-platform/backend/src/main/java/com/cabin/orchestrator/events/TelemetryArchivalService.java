package com.cabin.orchestrator.events;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.util.RawValue;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.IOException;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPOutputStream;

/**
 * Tiered retention for cabin_event's TELEMETRY rows (sensor readings --
 * temp, humidity, water_leak, battery, and anything else devices report
 * this way) -- added 2026-08-25 at the user's request: keep a rolling hot
 * window queryable in Postgres (on the M920q's NVMe SSD) for analytics
 * without unzipping anything, archive whole months older than that to a
 * gzipped JSONL file on /storage (the real, already-rotational HDD this
 * deployment already uses for every other bulk/long-term artifact --
 * camera recordings, Node-RED data, HA config), then delete those rows
 * from the live table.
 *
 * Scoped to event_type = TELEMETRY specifically, not every cabin_event row
 * -- camera events (DETECTION_ and MOTION_ prefixed; Frigate owns its own
 * clip retention), workflow/alert events (WORKFLOW_ prefixed and
 * AUTOMATION_ALERT; operational/audit history with a different
 * useful lifetime), and discrete state-change events (SECURITY_ARMED_CHANGED,
 * PRESENCE_CHANGED, KIDDE_CO_ALARM_CHANGED) all have different retention
 * needs than a continuous sensor reading and are deliberately left alone
 * here -- broadening this scope is a real, separate decision, not an
 * oversight.
 *
 * Data volume checked live before designing this, not assumed: the whole
 * table was 33MB for 36k rows after 19 days of real production traffic
 * (~2,200 events/day) -- a 3-month hot window is on the order of a couple
 * hundred MB, trivial to keep live. This is why there's no need for
 * anything fancier than gzip + JSONL.
 *
 * D19 (Cabin Platform Decisions artifact), Option A -- added 2026-09-14
 * after the 2026-09-13 Zigbee mesh outage found that the hot tier this
 * class defers archiving on has exactly one copy, full stop, until a row
 * ages 3+ months. {@link #exportIncremental()} is a second, hourly,
 * additive-only pass: it appends newly-written TELEMETRY rows to a plain
 * (non-gzipped -- see that method's own note) JSONL file, independent of
 * the monthly archive-and-delete job above, and never deletes anything
 * from the live table itself. This is explicitly a partial mitigation,
 * not the fix for the traced incident: it still depends on this very
 * process (cabin-backend) being alive to run its {@code @Scheduled} job,
 * which is exactly what was NOT true during that outage. See
 * {@code infra/telemetry-backup-agent/} (D19 Option B) for the
 * cabin-backend-independent side-car that actually closes that gap; the
 * two are complementary, not alternatives -- this one is cheap and reuses
 * existing export code, that one is the real redundancy.
 */
@Service
public class TelemetryArchivalService {

    private static final Logger log = LoggerFactory.getLogger(TelemetryArchivalService.class);
    private static final int DELETE_BATCH_SIZE = 1000;
    static final String ARCHIVED_EVENT_TYPE = "TELEMETRY";

    @Value("${cabin.telemetryArchival.enabled:true}")
    private boolean enabled;

    @Value("${cabin.telemetryArchival.hotRetentionMonths:3}")
    private int hotRetentionMonths;

    @Value("${cabin.telemetryArchival.archiveDir:/app/archives/cabin_event}")
    private String archiveDir;

    private Clock evidenceClock = Clock.systemUTC();
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();

    public TelemetryArchivalService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Runs monthly (2am on the 1st, matching "on the first of every month"
     * -- the exact cadence asked for) and archives every whole calendar
     * month that has fully aged out of the hot window. Not just "last
     * month" -- if a run is ever missed (downtime, a config change), this
     * catches up every eligible month, not just the most recent one.
     */
    @Scheduled(cron = "${cabin.telemetryArchival.cron:0 0 2 1 * *}")
    public void archiveOldMonths() {
        if (!enabled) return;
        YearMonth cutoff = YearMonth.now(ZoneOffset.UTC).minusMonths(hotRetentionMonths);
        YearMonth earliest = earliestEventMonth();
        if (earliest == null) return;
        for (YearMonth month = earliest; month.isBefore(cutoff); month = month.plusMonths(1)) {
            archiveMonth(month);
        }
    }

    private YearMonth earliestEventMonth() {
        Timestamp earliest = jdbc.queryForObject(
            "SELECT min(time) FROM cabin_event WHERE event_type = ?", Timestamp.class, ARCHIVED_EVENT_TYPE);
        return earliest == null ? null : YearMonth.from(earliest.toInstant().atZone(ZoneOffset.UTC));
    }

    /**
     * D19 Option A. Runs hourly, on the hour -- appends every TELEMETRY row
     * written since the last run to a plain JSONL file (not gzipped: this
     * file is appended-to incrementally, and gzip's own stream framing
     * doesn't support that safely the way a flat text append does; the
     * monthly job above already provides the compressed long-term copy).
     * Purely additive -- never deletes from the live table, unlike
     * {@link #archiveOldMonths()}, since the point here is a redundant
     * *copy* of recent data, not a retention/cutoff mechanism.
     *
     * Watermark-based, not a fixed lookback window, so a missed run (a
     * restart, a slow query) never drops rows -- the next run simply
     * exports everything since the last row it actually wrote, however
     * long that gap turns out to be.
     */
    @Scheduled(cron = "${cabin.telemetryArchival.incrementalCron:0 0 * * * *}")
    public void exportIncremental() {
        if (!enabled) return;
        var evidence = HourlyExportEvidence.begin(archiveDir, evidenceClock);
        var outcome = HourlyExportEvidence.Outcome.FAILED;
        try {
            Path dir = Path.of(archiveDir, "incremental");
            Files.createDirectories(dir);
            Path watermarkFile = dir.resolve(".watermark");
            Instant since = readWatermark(watermarkFile);

            List<Map<String, Object>> rows = jdbc.queryForList(
                """
                SELECT event_id, time, device_id, event_type, severity, payload, provenance FROM cabin_event
                WHERE event_type = ? AND time > ? ORDER BY time
                """,
                ARCHIVED_EVENT_TYPE, Timestamp.from(since));

            if (rows.isEmpty()) {
                outcome = HourlyExportEvidence.Outcome.QUIET;
                return;
            }

            // Serialized to a staging file first and appended only when every row succeeded: a row that cannot be
            // serialized must not leave earlier rows appended, to be appended again on every retry from the unmoved
            // watermark. A file, not memory, because a missing watermark exports the whole history at once.
            Path file = dir.resolve("incremental-" + LocalDate.now(ZoneOffset.UTC) + ".jsonl");
            Path staged = dir.resolve(".incremental.tmp");
            try {
                try (var writer = Files.newBufferedWriter(staged, StandardCharsets.UTF_8)) {
                    for (Map<String, Object> row : rows) {
                        writer.write(mapper.writeValueAsString(rowToExportMap(row)));
                        writer.write("\n");
                    }
                }
                try (var out = Files.newOutputStream(file,
                        java.nio.file.StandardOpenOption.CREATE, java.nio.file.StandardOpenOption.APPEND)) {
                    Files.copy(staged, out);
                }
            } finally {
                Files.deleteIfExists(staged);
            }

            Object lastTime = rows.get(rows.size() - 1).get("time");
            Instant newWatermark = lastTime instanceof Timestamp t ? t.toInstant() : since;
            writeWatermark(watermarkFile, newWatermark);
            outcome = HourlyExportEvidence.Outcome.WRITTEN;

            log.info("Incrementally exported {} {} row(s) to {} (watermark now {})",
                rows.size(), ARCHIVED_EVENT_TYPE, file, newWatermark);
        } catch (IOException e) {
            log.error("Incremental telemetry export failed -- will retry from the same watermark next run", e);
        } finally {
            if (evidence != null) evidence.finish(outcome);
        }
    }

    private Instant readWatermark(Path watermarkFile) throws IOException {
        if (!Files.exists(watermarkFile)) return Instant.EPOCH;
        try {
            return Instant.parse(Files.readString(watermarkFile, StandardCharsets.UTF_8).strip());
        } catch (Exception e) {
            log.warn("Watermark file {} unreadable ({}), falling back to Instant.EPOCH -- next run may re-export a wider range", watermarkFile, e.getMessage());
            return Instant.EPOCH;
        }
    }

    // Sibling-tmp + atomic move, same discipline as writeGzippedJsonl below --
    // a crash mid-write must never leave a corrupt watermark that then
    // silently skips real rows on the next run.
    private void writeWatermark(Path watermarkFile, Instant value) throws IOException {
        Path tmp = watermarkFile.resolveSibling(".watermark.tmp");
        Files.writeString(tmp, value.toString(), StandardCharsets.UTF_8);
        Files.move(tmp, watermarkFile, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
    }

    /**
     * Publish the selected UTC month's TELEMETRY rows before removing only those same row versions.
     * An existing file always skips both steps. Late arrivals, replacements and rows retained after
     * a failed delete remain live even when the month has an archive.
     */
    void archiveMonth(YearMonth month) {
        try {
            Path dir = Path.of(archiveDir);
            Files.createDirectories(dir);
            Path file = dir.resolve(month + ".jsonl.gz");
            if (Files.exists(file)) {
                log.debug("Telemetry archive for {} already exists at {}, skipping", month, file);
                return;
            }

            Instant start = month.atDay(1).atStartOfDay(ZoneOffset.UTC).toInstant();
            Instant end = month.plusMonths(1).atDay(1).atStartOfDay(ZoneOffset.UTC).toInstant();

            List<Map<String, Object>> rows = jdbc.queryForList(
                """
                SELECT event_id, time, device_id, event_type, severity, payload, provenance, xmin::text AS archive_xmin FROM cabin_event
                WHERE event_type = ? AND time >= ? AND time < ? ORDER BY time
                """,
                ARCHIVED_EVENT_TYPE, Timestamp.from(start), Timestamp.from(end));

            if (rows.isEmpty()) {
                log.info("No {} events for {} -- nothing to archive", ARCHIVED_EVENT_TYPE, month);
                return;
            }

            writeGzippedJsonl(file, rows);

            int deleted = deletePublishedRows(rows);

            log.info("Archived {} {} row(s) for {} to {} (deleted {} matching live row versions)",
                rows.size(), ARCHIVED_EVENT_TYPE, month, file, deleted);
        } catch (IOException e) {
            log.error("Failed to archive telemetry for {} -- leaving the live rows in place, will retry next run", month, e);
        }
    }

    // xmin identifies the inserting transaction of this row version. Only compare it during this
    // archive pass: an update or delete/reinsert can reuse the event ID after the SELECT.
    // Keep gzip I/O outside the transaction, then commit all bounded deletes together.
    private int deletePublishedRows(List<Map<String, Object>> rows) {
        var transaction = new TransactionTemplate(new DataSourceTransactionManager(jdbc.getDataSource()));
        return transaction.execute(status -> {
            int deleted = 0;
            for (int start = 0; start < rows.size(); start += DELETE_BATCH_SIZE) {
                int count = Math.min(DELETE_BATCH_SIZE, rows.size() - start);
                String values = String.join(",", Collections.nCopies(count, "(?, ?)"));
                Object[] args = new Object[2 * count + 1];
                for (int i = 0; i < count; i++) {
                    Map<String, Object> row = rows.get(start + i);
                    args[2 * i] = row.get("event_id");
                    args[2 * i + 1] = row.get("archive_xmin");
                }
                args[2 * count] = ARCHIVED_EVENT_TYPE;
                deleted += jdbc.update("""
                    DELETE FROM cabin_event AS live
                    USING (VALUES %s) AS published(event_id, row_version)
                    WHERE live.event_id = published.event_id
                      AND live.xmin = published.row_version::xid
                      AND live.event_type = ?
                    """.formatted(values), args);
            }
            return deleted;
        });
    }


    /**
     * Writes to a sibling .tmp file and only atomically moves it onto the
     * real path once the export has fully succeeded -- a crash or failure
     * mid-write must never leave a partial file at the real path, since
     * that would make archiveMonth()'s exists()-based idempotency check
     * wrongly treat an incomplete export as "already done" on the next run.
     */
    private void writeGzippedJsonl(Path file, List<Map<String, Object>> rows) throws IOException {
        Path tmp = file.resolveSibling(file.getFileName().toString() + ".tmp");
        try {
            try (var out = Files.newOutputStream(tmp);
                 var gzip = new GZIPOutputStream(out);
                 Writer writer = new OutputStreamWriter(gzip, StandardCharsets.UTF_8)) {
                for (Map<String, Object> row : rows) {
                    writer.write(mapper.writeValueAsString(rowToExportMap(row)));
                    writer.write("\n");
                }
            }
            Files.move(tmp, file, StandardCopyOption.ATOMIC_MOVE);
        } finally {
            Files.deleteIfExists(tmp);
        }
    }

    /**
     * device_id is nullable in the real schema, so this can't use Map.of()
     * (throws on a null value) -- same reasoning CabinEventService's own
     * row-mapping code already works around for the same column.
     * <p>
     * "provenance" is written as stored, whatever its version or shape, and left out for a row that has none: it is
     * the only record of which payload values the message carried, and it is never worked out from the payload.
     */
    private Map<String, Object> rowToExportMap(Map<String, Object> row) throws IOException {
        Object time = row.get("time");
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("eventId", row.get("event_id"));
        out.put("time", time instanceof Timestamp t ? t.toInstant().toString() : String.valueOf(time));
        out.put("deviceId", row.get("device_id"));
        out.put("eventType", row.get("event_type"));
        out.put("severity", row.get("severity"));
        out.put("payload", storedJson(row.get("payload")));
        if (row.get("provenance") != null) out.put("provenance", storedJson(row.get("provenance")));
        return out;
    }

    // A jsonb column comes back from the JDBC driver as a PGobject whose text is the stored value. That text is
    // written as it is, so no number passes through a double: every digit survives and 1.0 never becomes 1. It is
    // parsed only to check it can be read back; a value that cannot fails the export, because writing an empty
    // object in its place would count the row as exported and the monthly job would then delete the only copy.
    private Object storedJson(Object column) throws IOException {
        if (column == null) return Map.of();
        String json = column.toString();
        if (json.isBlank()) return Map.of();
        mapper.readTree(json);
        return new RawValue(json);
    }
}
