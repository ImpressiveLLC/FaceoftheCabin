package com.cabin.orchestrator.events;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.test.util.ReflectionTestUtils;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPInputStream;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Real Postgres (Testcontainers), real gzip files on a real temp
 * directory -- see TelemetryArchivalService's own javadoc for why this
 * exists (tiered retention for sensor-reading TELEMETRY events, requested
 * 2026-08-25, real data volume checked live before designing it: 33MB for
 * 36k rows / 19 days of production traffic).
 */
@Testcontainers
class TelemetryArchivalServiceTest {

    private static final ObjectMapper JSON = new ObjectMapper();

    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    // @Container reuses one Postgres instance across every test method in
    // this class (not a fresh one per test) -- found live by two of this
    // file's own tests failing on stale rows from an earlier method before
    // this truncate existed. Each test starts from a genuinely clean table.
    private JdbcTemplate jdbc() {
        JdbcTemplate jdbc = new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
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
        jdbc.execute("TRUNCATE TABLE cabin_event");
        return jdbc;
    }

    private void insertEvent(JdbcTemplate jdbc, String id, String time, String deviceId, String eventType, String payloadJson) {
        jdbc.update("""
            INSERT INTO cabin_event (event_id, time, device_id, event_type, severity, payload)
            VALUES (?, ?::timestamptz, ?, ?, 'INFO', ?::jsonb)
            """, id, time, deviceId, eventType, payloadJson);
    }

    @Test
    void monthlyDeleteOnlyRemovesPublishedRowVersions(@TempDir Path dir) throws Exception {
        JdbcTemplate writer = jdbc();
        String first = "2026-05-01T00:00:00Z";
        String last = "2026-05-31T23:59:59.999999Z";
        insertEvent(writer, "kept-in-archive'?", first, null, "TELEMETRY", "{}");
        insertEvent(writer, "reused", last, "syn", "TELEMETRY", "{\"n\":1}");
        insertEvent(writer, "changed", first, "syn", "TELEMETRY", "{}");
        insertEvent(writer, "next", "2026-06-01T00:00:00Z", null, "TELEMETRY", "{}");
        insertEvent(writer, "previous", "2026-04-30T23:59:59.999999Z", null, "TELEMETRY", "{}");
        insertEvent(writer, "other", first, null, "MOTION_ON", "{}");

        // Deterministic interleaving: commit on another connection after the SELECT has materialized.
        JdbcTemplate archiver = new JdbcTemplate(writer.getDataSource()) {
            @Override
            public List<Map<String, Object>> queryForList(String sql, Object... args) {
                List<Map<String, Object>> selected = super.queryForList(sql, args);
                assertEquals(3, selected.size());
                insertEvent(writer, "late", first, null, "TELEMETRY", "{}");
                writer.update("DELETE FROM cabin_event WHERE event_id = 'reused'");
                insertEvent(writer, "reused", last, "syn", "TELEMETRY", "{\"n\":2}");
                writer.update("UPDATE cabin_event SET provenance = '{}'::jsonb WHERE event_id = 'changed'");
                return selected;
            }
        };

        List<String> lines = export(archiver, dir, false);
        assertEquals(3, lines.size());
        Map<String, JsonNode> published = new HashMap<>();
        for (String line : lines) {
            JsonNode row = JSON.readTree(line);
            assertFalse(row.has("archive_xmin"));
            published.put(row.get("eventId").asText(), row);
        }
        assertEquals(java.util.Set.of("kept-in-archive'?", "reused", "changed"), published.keySet());
        assertEquals(1, published.get("reused").at("/payload/n").asInt());
        assertFalse(published.get("changed").has("provenance"));
        assertEquals(List.of("changed", "late", "next", "other", "previous", "reused"),
            writer.queryForList("SELECT event_id FROM cabin_event ORDER BY event_id", String.class));
        assertEquals("2", writer.queryForObject("SELECT payload->>'n' FROM cabin_event WHERE event_id='reused'", String.class));
        assertTrue(writer.queryForObject("SELECT provenance IS NOT NULL FROM cabin_event WHERE event_id='changed'", Boolean.class));
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void monthlyDeleteIsBoundedAndAtomic(boolean failSecondBatch, @TempDir Path dir) throws Exception {
        JdbcTemplate writer = jdbc();
        writer.update("""
            INSERT INTO cabin_event (event_id, time, event_type, severity)
            SELECT 'syn-' || n, '2026-05-01T00:00:00Z'::timestamptz, 'TELEMETRY', 'INFO'
            FROM generate_series(1, 1001) n
            """);
        JdbcTemplate archiver = new JdbcTemplate(writer.getDataSource()) {
            int calls;

            @Override
            public int update(String sql, Object... args) {
                assertTrue(Files.isRegularFile(dir.resolve("2026-05.jsonl.gz")));
                assertFalse(sql.contains("syn-"));
                assertTrue(args.length <= 2001);
                if (++calls == 2 && failSecondBatch) throw new DataAccessResourceFailureException("batch fault");
                return super.update(sql, args);
            }
        };
        if (failSecondBatch) {
            assertThrows(DataAccessResourceFailureException.class, () -> export(archiver, dir, false));
        } else {
            export(archiver, dir, false);
        }
        assertEquals(1001, readGzippedLines(dir.resolve("2026-05.jsonl.gz")).size());
        assertEquals(failSecondBatch ? 1001 : 0, writer.queryForObject("SELECT count(*) FROM cabin_event", Integer.class));
    }


    @Test
    void archivesAWholeMonthOfTelemetryToAGzippedJsonlFileAndDeletesItFromTheLiveTable(@TempDir Path tempDir) throws Exception {
        JdbcTemplate jdbc = jdbc();
        insertEvent(jdbc, "e1", "2026-05-10T08:00:00Z", "z2m-leak_mech_room", "TELEMETRY", "{\"water_leak\": false}");
        insertEvent(jdbc, "e2", "2026-05-20T08:00:00Z", "z2m-temp_kitchen", "TELEMETRY", "{\"temperature\": 68.2}");
        // A different event type in the same month must not be touched.
        insertEvent(jdbc, "e3", "2026-05-15T08:00:00Z", "front_door", "DETECTION_NEW", "{\"label\": \"person\"}");

        TelemetryArchivalService service = new TelemetryArchivalService(jdbc);
        ReflectionTestUtils.setField(service, "archiveDir", tempDir.toString());
        service.archiveMonth(YearMonth.of(2026, 5));

        Path archiveFile = tempDir.resolve("2026-05.jsonl.gz");
        assertTrue(Files.exists(archiveFile), "expected an archive file to be written");
        List<String> lines = readGzippedLines(archiveFile);
        assertEquals(2, lines.size(), "only the 2 TELEMETRY rows, not the DETECTION_NEW row");
        assertTrue(lines.stream().anyMatch(l -> l.contains("z2m-leak_mech_room")));
        assertTrue(lines.stream().anyMatch(l -> l.contains("z2m-temp_kitchen")));

        Integer remainingTelemetry = jdbc.queryForObject(
            "SELECT count(*) FROM cabin_event WHERE event_type = 'TELEMETRY'", Integer.class);
        assertEquals(0, remainingTelemetry, "archived TELEMETRY rows must be deleted from the live table");
        Integer remainingDetection = jdbc.queryForObject(
            "SELECT count(*) FROM cabin_event WHERE event_type = 'DETECTION_NEW'", Integer.class);
        assertEquals(1, remainingDetection, "non-TELEMETRY rows are never touched by this service");
    }

    @Test
    void aMonthWithNoTelemetryRowsWritesNoFileAndDoesNotThrow(@TempDir Path tempDir) {
        JdbcTemplate jdbc = jdbc();
        TelemetryArchivalService service = new TelemetryArchivalService(jdbc);
        ReflectionTestUtils.setField(service, "archiveDir", tempDir.toString());

        assertDoesNotThrow(() -> service.archiveMonth(YearMonth.of(2026, 1)));
        assertFalse(Files.exists(tempDir.resolve("2026-01.jsonl.gz")));
    }

    @Test
    void aMonthAlreadyArchivedIsSkippedEntirelyOnASecondRun(@TempDir Path tempDir) throws Exception {
        JdbcTemplate jdbc = jdbc();
        insertEvent(jdbc, "e1", "2026-05-10T08:00:00Z", "z2m-leak_mech_room", "TELEMETRY", "{\"water_leak\": false}");
        TelemetryArchivalService service = new TelemetryArchivalService(jdbc);
        ReflectionTestUtils.setField(service, "archiveDir", tempDir.toString());
        service.archiveMonth(YearMonth.of(2026, 5));

        // Re-insert a row for the same month (simulating a hand-restored
        // row, or just proving the skip is by file presence, not an empty
        // table) and run again -- must not touch it or rewrite the file.
        insertEvent(jdbc, "e2", "2026-05-11T08:00:00Z", "z2m-leak_mech_room", "TELEMETRY", "{\"water_leak\": true}");
        long beforeMtime = Files.getLastModifiedTime(tempDir.resolve("2026-05.jsonl.gz")).toMillis();
        Thread.sleep(5);
        service.archiveMonth(YearMonth.of(2026, 5));

        long afterMtime = Files.getLastModifiedTime(tempDir.resolve("2026-05.jsonl.gz")).toMillis();
        assertEquals(beforeMtime, afterMtime, "an already-archived month's file must not be rewritten");
        Integer stillLive = jdbc.queryForObject(
            "SELECT count(*) FROM cabin_event WHERE event_type = 'TELEMETRY'", Integer.class);
        assertEquals(1, stillLive, "the row inserted after archiving must be left alone, not silently deleted");
    }

    @Test
    void archiveOldMonthsSkipsWhenDisabled(@TempDir Path tempDir) {
        JdbcTemplate jdbc = jdbc();
        insertEvent(jdbc, "e1", "2020-01-10T08:00:00Z", "z2m-leak_mech_room", "TELEMETRY", "{\"water_leak\": false}");
        TelemetryArchivalService service = new TelemetryArchivalService(jdbc);
        ReflectionTestUtils.setField(service, "archiveDir", tempDir.toString());
        ReflectionTestUtils.setField(service, "enabled", false);
        ReflectionTestUtils.setField(service, "hotRetentionMonths", 3);

        service.archiveOldMonths();

        Integer stillLive = jdbc.queryForObject(
            "SELECT count(*) FROM cabin_event WHERE event_type = 'TELEMETRY'", Integer.class);
        assertEquals(1, stillLive, "disabled means no archiving at all, regardless of how old the data is");
    }

    @Test
    void archiveOldMonthsCatchesUpEveryEligibleMonthNotJustTheLatest(@TempDir Path tempDir) {
        JdbcTemplate jdbc = jdbc();
        insertEvent(jdbc, "e1", "2020-01-10T08:00:00Z", "z2m-leak_mech_room", "TELEMETRY", "{\"water_leak\": false}");
        insertEvent(jdbc, "e2", "2020-02-10T08:00:00Z", "z2m-leak_mech_room", "TELEMETRY", "{\"water_leak\": false}");
        TelemetryArchivalService service = new TelemetryArchivalService(jdbc);
        ReflectionTestUtils.setField(service, "archiveDir", tempDir.toString());
        ReflectionTestUtils.setField(service, "enabled", true);
        ReflectionTestUtils.setField(service, "hotRetentionMonths", 3);

        service.archiveOldMonths();

        assertTrue(Files.exists(tempDir.resolve("2020-01.jsonl.gz")));
        assertTrue(Files.exists(tempDir.resolve("2020-02.jsonl.gz")));
        Integer stillLive = jdbc.queryForObject(
            "SELECT count(*) FROM cabin_event WHERE event_type = 'TELEMETRY'", Integer.class);
        assertEquals(0, stillLive);
    }

    @Test
    void archiveOldMonthsLeavesTheCurrentHotWindowAlone(@TempDir Path tempDir) {
        JdbcTemplate jdbc = jdbc();
        // "Now" for this test is whenever it actually runs -- insert a row
        // for the current month, which must never be archived regardless
        // of when this test executes.
        String thisMonthTimestamp = YearMonth.now(java.time.ZoneOffset.UTC).atDay(1).atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toString();
        insertEvent(jdbc, "e1", thisMonthTimestamp, "z2m-temp_kitchen", "TELEMETRY", "{\"temperature\": 70}");
        TelemetryArchivalService service = new TelemetryArchivalService(jdbc);
        ReflectionTestUtils.setField(service, "archiveDir", tempDir.toString());
        ReflectionTestUtils.setField(service, "enabled", true);
        ReflectionTestUtils.setField(service, "hotRetentionMonths", 3);

        service.archiveOldMonths();

        Integer stillLive = jdbc.queryForObject(
            "SELECT count(*) FROM cabin_event WHERE event_type = 'TELEMETRY'", Integer.class);
        assertEquals(1, stillLive, "the current month must stay in the hot window");
    }

    private List<String> readGzippedLines(Path file) throws Exception {
        try (var in = Files.newInputStream(file); var gzip = new GZIPInputStream(in)) {
            return new String(gzip.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8).lines().toList();
        }
    }

    // ── D19 Option A: exportIncremental() ──────────────────────────────

    @Test
    void exportIncrementalWritesNewTelemetryRowsWithoutDeletingThem(@TempDir Path tempDir) throws Exception {
        JdbcTemplate jdbc = jdbc();
        insertEvent(jdbc, "e1", "2026-09-14T08:00:00Z", "z2m-leak_mech_room", "TELEMETRY", "{\"water_leak\": false}");
        insertEvent(jdbc, "e2", "2026-09-14T08:05:00Z", "front_door", "DETECTION_NEW", "{\"label\": \"person\"}");
        TelemetryArchivalService service = new TelemetryArchivalService(jdbc);
        ReflectionTestUtils.setField(service, "archiveDir", tempDir.toString());
        ReflectionTestUtils.setField(service, "enabled", true);

        service.exportIncremental();

        Path dir = tempDir.resolve("incremental");
        Path expectedFile = dir.resolve("incremental-" + java.time.LocalDate.now(java.time.ZoneOffset.UTC) + ".jsonl");
        assertTrue(Files.exists(expectedFile), "expected an incremental JSONL file to be written");
        List<String> lines = Files.readAllLines(expectedFile);
        assertEquals(1, lines.size(), "only the TELEMETRY row, not the DETECTION_NEW row");
        assertTrue(lines.get(0).contains("z2m-leak_mech_room"));

        Integer stillLive = jdbc.queryForObject(
            "SELECT count(*) FROM cabin_event WHERE event_type = 'TELEMETRY'", Integer.class);
        assertEquals(1, stillLive, "incremental export is additive-only -- it must never delete from the live table");
        assertTrue(Files.exists(dir.resolve(".watermark")), "expected a watermark file to be written");
    }

    @Test
    void exportIncrementalOnlyExportsRowsAfterThePreviousWatermarkOnASecondRun(@TempDir Path tempDir) throws Exception {
        JdbcTemplate jdbc = jdbc();
        insertEvent(jdbc, "e1", "2026-09-14T08:00:00Z", "z2m-temp_kitchen", "TELEMETRY", "{\"temperature\": 68}");
        TelemetryArchivalService service = new TelemetryArchivalService(jdbc);
        ReflectionTestUtils.setField(service, "archiveDir", tempDir.toString());
        ReflectionTestUtils.setField(service, "enabled", true);
        service.exportIncremental();

        insertEvent(jdbc, "e2", "2026-09-14T08:10:00Z", "z2m-temp_kitchen", "TELEMETRY", "{\"temperature\": 69}");
        service.exportIncremental();

        Path expectedFile = tempDir.resolve("incremental")
            .resolve("incremental-" + java.time.LocalDate.now(java.time.ZoneOffset.UTC) + ".jsonl");
        List<String> lines = Files.readAllLines(expectedFile);
        assertEquals(2, lines.size(), "e1 from the first run plus e2 from the second, e1 must not repeat");
        assertEquals(1, lines.stream().filter(l -> l.contains("\"eventId\":\"e1\"")).count());
        assertEquals(1, lines.stream().filter(l -> l.contains("\"eventId\":\"e2\"")).count());
    }

    // D19: inspect the hourly copy directly. The merged download can hide both missing and duplicate rows.
    private List<String> incrementalIds(Path dir) throws Exception {
        List<String> ids = new ArrayList<>();
        try (var files = Files.newDirectoryStream(dir.resolve("incremental"), "incremental-*.jsonl")) {
            for (Path file : files) {
                for (String line : Files.readAllLines(file)) ids.add(JSON.readTree(line).required("eventId").asText());
            }
        }
        return ids.stream().sorted().toList(); // keep multiplicity, independent of file and equal-time row order
    }

    private TelemetryArchivalService hourly(JdbcTemplate jdbc, Path dir) {
        TelemetryArchivalService service = new TelemetryArchivalService(jdbc);
        ReflectionTestUtils.setField(service, "archiveDir", dir.toString());
        ReflectionTestUtils.setField(service, "enabled", true);
        return service;
    }

    @ParameterizedTest
    @CsvSource({
        "a, 2026-05-10T08:00:00Z",
        "z, 2026-05-10T08:00:00Z",
        "b, 2026-05-10T07:59:59Z"
    })
    void hourlyCopyIncludesTelemetryCommittedAfterItsEventTimeWasPassed(
            String lateId, String lateTime, @TempDir Path dir) throws Exception {
        JdbcTemplate jdbc = jdbc();
        TelemetryArchivalService service = hourly(jdbc, dir);
        String firstTime = "2026-05-10T08:00:00Z";
        insertEvent(jdbc, "m", firstTime, "sensor", "TELEMETRY", "{}");
        service.exportIncremental();
        assertEquals(List.of("m"), incrementalIds(dir));
        assertEquals(firstTime, Files.readString(dir.resolve("incremental/.watermark")).strip());

        // Auto-commit after the first completed export. Equal-time IDs sort on either side of m.
        insertEvent(jdbc, lateId, lateTime, "sensor", "TELEMETRY", "{}");
        insertEvent(jdbc, "n", "2026-05-10T09:00:00Z", "sensor", "TELEMETRY", "{}");
        List<String> expected = List.of("m", lateId, "n").stream().sorted().toList();
        assertEquals(expected, jdbc.queryForList(
            "SELECT event_id FROM cabin_event WHERE event_type = 'TELEMETRY'", String.class).stream().sorted().toList());
        service.exportIncremental();
        assertEquals(expected, incrementalIds(dir), "hourly file after late commit " + lateId + " at " + lateTime);
        service.exportIncremental();
        assertEquals(expected, incrementalIds(dir));
    }

    @Test
    void hourlyCopyCatchesUpAcrossMissedRuns(@TempDir Path dir) throws Exception {
        JdbcTemplate jdbc = jdbc();
        insertEvent(jdbc, "first", "2026-05-10T08:00:00Z", "sensor", "TELEMETRY", "{}");
        hourly(jdbc, dir).exportIncremental();
        assertEquals(List.of("first"), incrementalIds(dir));

        // No scheduled calls for the intervening event hours. Resume with only the persisted cursor.
        insertEvent(jdbc, "early", "2026-05-10T09:00:00Z", "sensor", "TELEMETRY", "{}");
        insertEvent(jdbc, "last", "2026-05-12T11:00:00Z", "sensor", "TELEMETRY", "{}");
        hourly(jdbc, dir).exportIncremental();
        assertEquals(List.of("early", "first", "last"), incrementalIds(dir));
        System.out.println("D19 control PASS: missed schedule, all three events copied once");
    }

    @Test
    void retryAfterSuccessDoesNotDuplicateSameTimeRowsAlreadyVisibleTogether(@TempDir Path dir) throws Exception {
        JdbcTemplate jdbc = jdbc();
        for (String id : List.of("a", "b")) {
            insertEvent(jdbc, id, "2026-05-10T08:00:00Z", "sensor", "TELEMETRY", "{}");
        }
        hourly(jdbc, dir).exportIncremental();
        assertEquals(List.of("a", "b"), incrementalIds(dir));
        hourly(jdbc, dir).exportIncremental();
        assertEquals(List.of("a", "b"), incrementalIds(dir));
        System.out.println("D19 control PASS: equal-time rows visible together, no duplicates on retry");
    }

    @Test
    void exportIncrementalSkipsWhenDisabled(@TempDir Path tempDir) {
        JdbcTemplate jdbc = jdbc();
        insertEvent(jdbc, "e1", "2026-09-14T08:00:00Z", "z2m-temp_kitchen", "TELEMETRY", "{\"temperature\": 68}");
        TelemetryArchivalService service = new TelemetryArchivalService(jdbc);
        ReflectionTestUtils.setField(service, "archiveDir", tempDir.toString());
        ReflectionTestUtils.setField(service, "enabled", false);

        service.exportIncremental();

        assertFalse(Files.exists(tempDir.resolve("incremental")), "disabled means no export directory is even created");
    }

    @Test
    void exportIncrementalWithNoNewRowsWritesNoFileAndDoesNotThrow(@TempDir Path tempDir) {
        JdbcTemplate jdbc = jdbc();
        TelemetryArchivalService service = new TelemetryArchivalService(jdbc);
        ReflectionTestUtils.setField(service, "archiveDir", tempDir.toString());
        ReflectionTestUtils.setField(service, "enabled", true);

        assertDoesNotThrow(service::exportIncremental);
        Path expectedFile = tempDir.resolve("incremental")
            .resolve("incremental-" + java.time.LocalDate.now(java.time.ZoneOffset.UTC) + ".jsonl");
        assertFalse(Files.exists(expectedFile), "no new rows means nothing to write");
    }

    // ── W-231: provenance survives into both exports ───────────────────

    private static final Map<String, String> PROVENANCE = Map.of(
        "measured-zero", "{\"version\":1,\"receivedKeys\":[\"power\"],\"retained\":false}",
        "cached", "{\"version\":1,\"receivedKeys\":[\"linkquality\"],\"retained\":false}",
        "replayed", "{\"version\":1,\"receivedKeys\":[\"power\"],\"retained\":true}",
        "newer-version", "{\"version\":7,\"receivedKeys\":\"power\",\"extra\":{\"a\":[null,1.0]}}");

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void bothExportsKeepTheStoredProvenanceAndAddNoneToOldRows(boolean incremental, @TempDir Path tempDir) throws Exception {
        JdbcTemplate jdbc = jdbc();
        for (var entry : PROVENANCE.entrySet()) {
            insertEvent(jdbc, entry.getKey(), "2026-05-10T08:00:00Z", "z2m-heater", "TELEMETRY", "{\"power\":0}");
            jdbc.update("UPDATE cabin_event SET provenance = ?::jsonb WHERE event_id = ?", entry.getValue(), entry.getKey());
        }
        insertEvent(jdbc, "legacy", "2026-05-10T09:00:00Z", "z2m-heater", "TELEMETRY", "{\"power\":0}");

        Map<String, JsonNode> exported = new HashMap<>();
        for (String line : export(jdbc, tempDir, incremental)) {
            JsonNode node = JSON.readTree(line);
            exported.put(node.get("eventId").asText(), node);
        }

        assertEquals(PROVENANCE.size() + 1, exported.size());
        for (var entry : PROVENANCE.entrySet()) {
            assertEquals(JSON.readTree(entry.getValue()), exported.get(entry.getKey()).get("provenance"), entry.getKey());
            assertEquals(0, exported.get(entry.getKey()).get("payload").get("power").asInt(-1), entry.getKey());
        }
        assertFalse(exported.get("legacy").has("provenance"), "a row without provenance must not gain one");
    }

    // A stored number too long for the JSON reader stands in for any row this service cannot serialize.
    @ParameterizedTest
    @CsvSource({"false,payload", "true,payload", "false,provenance", "true,provenance"})
    void anUnreadableRowFailsTheExportAndKeepsEveryLiveRow(boolean incremental, String column, @TempDir Path tempDir)
            throws Exception {
        JdbcTemplate jdbc = jdbc();
        insertEvent(jdbc, "good", "2026-05-10T08:00:00Z", "z2m-heater", "TELEMETRY", "{\"power\":0}");
        insertEvent(jdbc, "bad", "2026-05-10T09:00:00Z", "z2m-heater", "TELEMETRY", "{\"power\":1}");
        jdbc.update("UPDATE cabin_event SET " + column + " = ?::jsonb WHERE event_id = 'bad'",
            "{\"power\":" + "9".repeat(1100) + "}");

        List<String> lines = export(jdbc, tempDir, incremental);

        assertEquals(List.of(), lines);
        assertEquals(2, jdbc.queryForObject("SELECT count(*) FROM cabin_event", Integer.class));
        assertFalse(Files.exists(tempDir.resolve("incremental").resolve(".watermark")));
    }

    // Compared as jsonb text by PostgreSQL, not by the JSON library under test: jsonb keeps every digit and the
    // difference between 1 and 1.0, while jsonb equality and a double parser would not.
    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void bothExportsKeepEveryDigitAndTheKindOfEveryNumber(boolean incremental, @TempDir Path tempDir) throws Exception {
        JdbcTemplate jdbc = jdbc();
        List<String> values = List.of(
            "{\"version\":7,\"ratio\":0.1234567890123456789}",
            "{\"version\":1.0,\"receivedKeys\":[\"power\"],\"retained\":false}",
            "{\"version\":1,\"big\":12345678901234567890123,\"trailing\":2.500}");
        for (int i = 0; i < values.size(); i++) {
            insertEvent(jdbc, "e" + i, "2026-05-10T08:0" + i + ":00Z", "z2m-heater", "TELEMETRY", values.get(i));
            jdbc.update("UPDATE cabin_event SET provenance = ?::jsonb WHERE event_id = ?", values.get(i), "e" + i);
        }
        List<Map<String, Object>> stored = jdbc.queryForList(
            "SELECT payload::text AS payload, provenance::text AS provenance FROM cabin_event ORDER BY time");

        List<String> lines = export(jdbc, tempDir, incremental);

        assertEquals(stored.size(), lines.size());
        for (int i = 0; i < lines.size(); i++) {
            for (String column : List.of("payload", "provenance")) {
                assertEquals(stored.get(i).get(column),
                    jdbc.queryForObject("SELECT (?::jsonb -> ?)::text", String.class, lines.get(i), column), column);
            }
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void aFailedExportKeepsEarlierOutputAndLeavesNoStagingFile(boolean incremental, @TempDir Path tempDir)
            throws Exception {
        JdbcTemplate jdbc = jdbc();
        insertEvent(jdbc, "earlier", "2026-04-10T08:00:00Z", "z2m-heater", "TELEMETRY", "{\"power\":0}");
        if (incremental) export(jdbc, tempDir, true);
        List<String> before = incremental ? export(jdbc, tempDir, true) : List.of();
        insertEvent(jdbc, "good", "2026-05-10T08:00:00Z", "z2m-heater", "TELEMETRY", "{\"power\":0}");
        insertEvent(jdbc, "bad", "2026-05-10T09:00:00Z", "z2m-heater", "TELEMETRY",
            "{\"power\":" + "9".repeat(1100) + "}");

        assertEquals(before, export(jdbc, tempDir, incremental));

        try (var files = Files.walk(tempDir)) {
            assertEquals(List.of(), files.map(f -> f.getFileName().toString()).filter(n -> n.endsWith(".tmp")).toList());
        }
    }

    @Test
    void theExportReadsAnArchiveThatCarriesProvenance(@TempDir Path tempDir) throws Exception {
        JdbcTemplate jdbc = jdbc();
        insertEvent(jdbc, "e1", "2026-05-10T08:00:00Z", "z2m-heater", "TELEMETRY", "{\"power\":0}");
        jdbc.update("UPDATE cabin_event SET provenance = ?::jsonb", PROVENANCE.get("measured-zero"));
        export(jdbc, tempDir, false);
        TelemetryExportService reader = new TelemetryExportService(jdbc);
        ReflectionTestUtils.setField(reader, "archiveDir", tempDir.toString());
        var out = new java.io.ByteArrayOutputStream();

        TelemetryExportService.Result result = reader.export(new TelemetryExportService.Query(
            java.time.Instant.parse("2026-05-01T00:00:00Z"), java.time.Instant.parse("2026-06-01T00:00:00Z"),
            java.util.Set.of(), java.util.Set.of(), TelemetryExportService.Format.JSONL), out);

        assertEquals(1, result.rows());
        assertEquals(0, result.malformedSkipped());
    }

    private List<String> export(JdbcTemplate jdbc, Path dir, boolean incremental) throws Exception {
        TelemetryArchivalService service = new TelemetryArchivalService(jdbc);
        ReflectionTestUtils.setField(service, "archiveDir", dir.toString());
        ReflectionTestUtils.setField(service, "enabled", true);
        if (incremental) {
            service.exportIncremental();
            Path file = dir.resolve("incremental")
                .resolve("incremental-" + java.time.LocalDate.now(java.time.ZoneOffset.UTC) + ".jsonl");
            return Files.exists(file) ? Files.readAllLines(file) : List.of();
        }
        service.archiveMonth(YearMonth.of(2026, 5));
        Path file = dir.resolve("2026-05.jsonl.gz");
        return Files.exists(file) ? readGzippedLines(file) : List.of();
    }
}
