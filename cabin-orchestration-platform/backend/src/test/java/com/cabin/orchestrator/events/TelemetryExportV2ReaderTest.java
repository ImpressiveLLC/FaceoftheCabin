package com.cabin.orchestrator.events;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentMatchers;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.PreparedStatementCreator;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.test.util.ReflectionTestUtils;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.zip.GZIPOutputStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * D19 reader-first prototype: the export reads immutable UTC event-day segments at
 * {@code incremental/v2/YYYY-MM-DD/<batch-id>.jsonl} next to the legacy {@code incremental-YYYY-MM-DD.jsonl} files.
 * No writer produces these yet; the tests lay the files down by hand. Data is synthetic ("seg-1"). The database is a
 * Mockito JdbcTemplate (the live-table page is stubbed), so this class runs without Docker; the Postgres-backed
 * TelemetryExportServiceTest still covers the unchanged hot-table paging.
 */
class TelemetryExportV2ReaderTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private JdbcTemplate jdbc;
    private Timestamp liveMin;
    private List<Object[]> liveRows;

    @BeforeEach
    void setUp() {
        jdbc = mock(JdbcTemplate.class);
        liveMin = null;
        liveRows = new ArrayList<>();
        when(jdbc.queryForObject(anyString(), eq(Timestamp.class))).thenAnswer(inv -> liveMin);
        when(jdbc.query(any(PreparedStatementCreator.class), ArgumentMatchers.<RowMapper<Object[]>>any()))
            .thenAnswer(inv -> List.copyOf(liveRows));
    }

    private TelemetryExportService service(Path dir) {
        TelemetryExportService service = new TelemetryExportService(jdbc);
        ReflectionTestUtils.setField(service, "archiveDir", dir.toString());
        return service;
    }

    private static String line(String id, String time, String deviceId, String payload) {
        return "{\"eventId\":\"" + id + "\",\"time\":\"" + time + "\",\"deviceId\":\"" + deviceId
            + "\",\"eventType\":\"TELEMETRY\",\"severity\":\"INFO\",\"payload\":" + payload + "}";
    }

    private static Path segment(Path dir, String day, String name, String... lines) throws IOException {
        Path d = dir.resolve("incremental").resolve("v2").resolve(day);
        Files.createDirectories(d);
        return Files.write(d.resolve(name), String.join("\n", lines).concat("\n").getBytes(StandardCharsets.UTF_8));
    }

    private static void legacy(Path dir, String day, String... lines) throws IOException {
        Path d = dir.resolve("incremental");
        Files.createDirectories(d);
        Files.write(d.resolve("incremental-" + day + ".jsonl"), String.join("\n", lines).concat("\n").getBytes(StandardCharsets.UTF_8));
    }

    private static void monthArchive(Path dir, String month, String... lines) throws IOException {
        Files.createDirectories(dir);
        try (var gz = new GZIPOutputStream(Files.newOutputStream(dir.resolve(month + ".jsonl.gz")))) {
            gz.write(String.join("\n", lines).concat("\n").getBytes(StandardCharsets.UTF_8));
        }
    }

    private void live(String id, String time, String device) {
        liveRows.add(new Object[] { id, Timestamp.from(Instant.parse(time)), device, "TELEMETRY", "INFO", "{\"t\":1}" });
        if (liveMin == null) liveMin = Timestamp.from(Instant.parse(time));
    }

    private List<String> ids(TelemetryExportService service, TelemetryExportService.Query query) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        service.export(query, out);
        List<String> ids = new ArrayList<>();
        for (String l : out.toString(StandardCharsets.UTF_8).split("\n")) {
            if (!l.isBlank()) ids.add(MAPPER.readTree(l).get("eventId").asText());
        }
        return ids;
    }

    private static TelemetryExportService.Query range(String from, String to) {
        return new TelemetryExportService.Query(from == null ? null : Instant.parse(from), to == null ? null : Instant.parse(to),
            Set.of(), Set.of(), TelemetryExportService.Format.JSONL);
    }

    @Test
    void aFinalizedSegmentAloneIsDiscoveredByAnOpenEndedExport(@TempDir Path dir) throws Exception {
        segment(dir, "2026-10-03", "batch-a.jsonl", line("seg-1", "2026-10-03T08:00:00Z", "temp.a", "{\"t\":60}"));

        assertEquals(List.of("seg-1"), ids(service(dir), range(null, "2026-12-01T00:00:00Z")));
    }

    @Test
    void anEventMoreThanSevenDaysBeforeItsLegacyFileWasWrittenIsOnlyFoundThroughTheSegment(@TempDir Path dir) throws Exception {
        // After a long gap the legacy exporter writes the late rows into the file named for the day it RAN. Past the
        // seven-day lookahead that file is never opened for the month the row belongs to.
        legacy(dir, "2026-11-20", line("late-1", "2026-10-03T08:00:00Z", "temp.a", "{\"t\":60}"));
        assertEquals(List.of(), ids(service(dir), range("2026-10-01T00:00:00Z", "2026-11-01T00:00:00Z")),
            "characterization of the legacy limit, not a claim it is acceptable");

        segment(dir, "2026-10-03", "batch-a.jsonl", line("late-1", "2026-10-03T08:00:00Z", "temp.a", "{\"t\":60}"));
        assertEquals(List.of("late-1"), ids(service(dir), range("2026-10-01T00:00:00Z", "2026-11-01T00:00:00Z")));
    }

    @Test
    void earliestDiscoveryUsesTheSegmentDayAndOnlyForAFinalizedSegment(@TempDir Path dir) throws Exception {
        Path staging = dir.resolve("incremental/v2/2026-08-01");
        Files.createDirectories(staging);
        Files.writeString(staging.resolve(".batch-x.jsonl.staging"), line("stage-1", "2026-08-01T01:00:00Z", "d", "{}") + "\n");
        segment(dir, "2026-10-03", "batch-a.jsonl", line("seg-1", "2026-10-03T08:00:00Z", "d", "{}"));

        // from = null starts at the earliest source: 2026-10-03, not the staging-only 2026-08-01 day
        assertEquals(List.of("seg-1"), ids(service(dir), range(null, "2026-12-01T00:00:00Z")));
    }

    @Test
    void oneEventInEverySourceIsWrittenOnceInTheDocumentedOrderAndCountedAsDuplicates(@TempDir Path dir) throws Exception {
        String t = "2026-10-05T10:00:00Z";
        monthArchive(dir, "2026-10", line("dup", t, "d", "{\"t\":1}"), line("arch-only", "2026-10-02T00:00:00Z", "d", "{\"t\":1}"));
        live("dup", t, "d");
        live("hot-only", "2026-10-06T00:00:00Z", "d");
        legacy(dir, "2026-10-07", line("dup", t, "d", "{\"t\":1}"), line("legacy-only", "2026-10-07T00:00:00Z", "d", "{\"t\":1}"));
        segment(dir, "2026-10-05", "batch-a.jsonl", line("dup", t, "d", "{\"t\":1}"), line("seg-only", "2026-10-05T11:00:00Z", "d", "{\"t\":1}"));

        ByteArrayOutputStream out = new ByteArrayOutputStream();
        TelemetryExportService.Result result = service(dir).export(range("2026-10-01T00:00:00Z", "2026-11-01T00:00:00Z"), out);

        List<String> ids = new ArrayList<>();
        for (String l : out.toString(StandardCharsets.UTF_8).split("\n")) ids.add(MAPPER.readTree(l).get("eventId").asText());
        // archive rows, then live rows, then legacy-incremental-only rows, then segment-only rows; each id once
        assertEquals(List.of("dup", "arch-only", "hot-only", "legacy-only", "seg-only"), ids);
        assertEquals(5, result.rows());
        assertEquals(3, result.duplicatesSkipped());   // one id in four sources: the first is written, three skipped
    }

    @Test
    void legacyFilesStillWorkWhenNoSegmentDirectoryExists(@TempDir Path dir) throws Exception {
        legacy(dir, "2026-10-04", line("old-1", "2026-10-04T00:00:00Z", "d", "{\"t\":1}"));
        assertEquals(List.of("old-1"), ids(service(dir), range("2026-10-01T00:00:00Z", "2026-11-01T00:00:00Z")));
    }

    @Test
    void onlyStrictlyNamedRegularFilesInAValidDayDirectoryAreRead(@TempDir Path dir) throws Exception {
        String ok = line("ok-1", "2026-10-03T08:00:00Z", "d", "{\"t\":1}");
        String bad = line("bad-1", "2026-10-03T09:00:00Z", "d", "{\"t\":1}");
        segment(dir, "2026-10-03", "batch-a.jsonl", ok);
        for (String name : List.of(".batch-b.jsonl", "batch-b.jsonl.tmp", "batch-b.jsonl.staging", "batch b.jsonl", "-lead.jsonl",
                "batch-b.JSONL", "batch-b.jsonl.gz", "x".repeat(65) + ".jsonl", "..jsonl")) {
            segment(dir, "2026-10-03", name, bad);
        }
        Files.createDirectories(dir.resolve("incremental/v2/2026-10-03/sub.jsonl"));   // a directory named like a segment
        for (String day : List.of("2026-13-45", "2026-10-3", "x", "2026-10-03-extra")) {
            segment(dir, day, "batch-a.jsonl", bad);
        }
        segment(dir, "2026-10-03", "UPPER_case-9.jsonl", line("ok-2", "2026-10-03T10:00:00Z", "d", "{\"t\":1}"));

        // name order is plain string order on every platform: "UPPER_case-9" sorts before "batch-a"
        assertEquals(List.of("ok-2", "ok-1"), ids(service(dir), range("2026-10-01T00:00:00Z", "2026-11-01T00:00:00Z")));
    }

    @Test
    void segmentsAreReadInNameOrderWhateverTheCreationOrderAndAnEventOutsideItsDirectoryDayStillCountsForItsOwnMonth(@TempDir Path dir) throws Exception {
        segment(dir, "2026-10-03", "b-second.jsonl", line("s-2", "2026-10-03T09:00:00Z", "d", "{\"t\":1}"));
        segment(dir, "2026-10-03", "a-first.jsonl", line("s-1", "2026-10-03T08:00:00Z", "d", "{\"t\":1}"));
        segment(dir, "2026-10-04", "a.jsonl", line("s-3", "2026-10-04T00:00:00Z", "d", "{\"t\":1}"));
        assertEquals(List.of("s-1", "s-2", "s-3"), ids(service(dir), range("2026-10-01T00:00:00Z", "2026-11-01T00:00:00Z")));
    }

    @Test
    void openEndedDiscoveryStartsAtTheEarliestDirectoryDayAndSoSkipsARowDatedBeforeItLimitationCharacterized(@TempDir Path dir) throws Exception {
        segment(dir, "2026-10-03", "batch-a.jsonl",
            line("on-day", "2026-10-03T08:00:00Z", "d", "{\"t\":1}"),
            line("misfiled-early", "2026-10-01T08:00:00Z", "d", "{\"t\":1}"));
        // from = null begins at 2026-10-03 (the only directory day), so the 10-01 row is outside the window
        assertEquals(List.of("on-day"), ids(service(dir), range(null, "2026-11-01T00:00:00Z")));
        // an explicit range over the month finds it: the segment directory's month is still read
        assertEquals(List.of("on-day", "misfiled-early"), ids(service(dir), range("2026-10-01T00:00:00Z", "2026-11-01T00:00:00Z")));
    }

    @Test
    void aDayDirectoryOverTheSegmentCapFailsTheExportInsteadOfDroppingRows(@TempDir Path dir) throws Exception {
        Path d = dir.resolve("incremental/v2/2026-10-03");
        Files.createDirectories(d);
        for (int i = 0; i <= TelemetryExportService.MAX_SEGMENTS_PER_DAY; i++) Files.createFile(d.resolve("b" + i + ".jsonl"));
        org.junit.jupiter.api.Assertions.assertThrows(IOException.class,
            () -> ids(service(dir), range("2026-10-01T00:00:00Z", "2026-11-01T00:00:00Z")));
    }

    @Test
    void symbolicLinksAreNeverFollowedForAFileADayDirectoryOrTheV2Root(@TempDir Path dir, @TempDir Path outside) throws Exception {
        Path secret = Files.writeString(outside.resolve("secret.jsonl"), line("leak-1", "2026-10-03T08:00:00Z", "d", "{\"t\":1}") + "\n");
        Path outsideDay = outside.resolve("day");
        Files.createDirectories(outsideDay);
        Files.writeString(outsideDay.resolve("batch-a.jsonl"), line("leak-2", "2026-10-04T08:00:00Z", "d", "{\"t\":1}") + "\n");
        Path v2 = dir.resolve("incremental/v2");
        Files.createDirectories(v2.resolve("2026-10-03"));
        try {
            Files.createSymbolicLink(v2.resolve("2026-10-03/batch-a.jsonl"), secret);
            Files.createSymbolicLink(v2.resolve("2026-10-04"), outsideDay);
        } catch (IOException | UnsupportedOperationException e) {
            assumeTrue(false, "symbolic links cannot be created here: " + e);
        }
        segment(dir, "2026-10-05", "batch-a.jsonl", line("real-1", "2026-10-05T08:00:00Z", "d", "{\"t\":1}"));

        assertEquals(List.of("real-1"), ids(service(dir), range("2026-10-01T00:00:00Z", "2026-11-01T00:00:00Z")));

        // an ancestor link: incremental itself points outside
        Path linkedRoot = Files.createTempDirectory(outside, "ancestor");
        Files.createDirectories(outside.resolve("elsewhere/v2/2026-10-07"));
        Files.writeString(outside.resolve("elsewhere/v2/2026-10-07/batch-a.jsonl"), line("leak-4", "2026-10-07T08:00:00Z", "d", "{\"t\":1}") + "\n");
        try {
            Files.createSymbolicLink(linkedRoot.resolve("incremental"), outside.resolve("elsewhere"));
        } catch (IOException | UnsupportedOperationException e) {
            assumeTrue(false, "symbolic links cannot be created here: " + e);
        }
        assertEquals(List.of(), ids(service(linkedRoot), range("2026-10-01T00:00:00Z", "2026-11-01T00:00:00Z")));
        assertEquals(List.of(), ids(service(linkedRoot), range(null, "2026-11-01T00:00:00Z")));

        Path otherDir = Files.createTempDirectory(outside, "root");
        Files.createDirectories(otherDir.resolve("incremental"));
        try {
            Files.createSymbolicLink(otherDir.resolve("incremental/v2"), outside);
        } catch (IOException | UnsupportedOperationException e) {
            assumeTrue(false, "symbolic links cannot be created here: " + e);
        }
        Files.createDirectories(outside.resolve("2026-10-06"));
        Files.writeString(outside.resolve("2026-10-06/batch-a.jsonl"), line("leak-3", "2026-10-06T08:00:00Z", "d", "{\"t\":1}") + "\n");
        assertEquals(List.of(), ids(service(otherDir), range("2026-10-01T00:00:00Z", "2026-11-01T00:00:00Z")));
    }

    @Test
    void filtersFormatsAndTimeBoundsApplyToSegmentRowsAndAMisfiledRowIsNotInventedIntoAnotherMonth(@TempDir Path dir) throws Exception {
        segment(dir, "2026-10-31", "batch-a.jsonl",
            line("a-1", "2026-10-31T23:59:59Z", "temp.a", "{\"t\":1,\"h\":2}"),
            line("b-1", "2026-10-31T12:00:00Z", "temp.b", "{\"t\":1}"),
            line("misfiled", "2026-11-02T00:00:00Z", "temp.a", "{\"t\":1}"));

        var onlyA = new TelemetryExportService.Query(Instant.parse("2026-10-01T00:00:00Z"), Instant.parse("2026-11-01T00:00:00Z"),
            Set.of("temp.a"), Set.of("h"), TelemetryExportService.Format.JSONL);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        service(dir).export(onlyA, out);
        JsonNode row = MAPPER.readTree(out.toString(StandardCharsets.UTF_8).trim());
        assertEquals("a-1", row.get("eventId").asText());
        assertEquals("{\"h\":2}", row.get("payload").toString());

        // the row filed under the 10-31 directory but dated 11-02 is outside October and is not searched for in November
        assertEquals(List.of(), ids(service(dir), range("2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z")));

        ByteArrayOutputStream csv = new ByteArrayOutputStream();
        service(dir).export(new TelemetryExportService.Query(Instant.parse("2026-10-01T00:00:00Z"),
            Instant.parse("2026-11-01T00:00:00Z"), Set.of("temp.b"), Set.of(), TelemetryExportService.Format.CSV), csv);
        assertTrue(csv.toString(StandardCharsets.UTF_8).contains("b-1"));
    }
}
