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
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Characterization of what the telemetry export does today across its file tiers, from the D19 restore-proof matrix
 * (rows a, d, e, g, i). It pins ACTUAL behavior, including behavior that is a gap; a test name that says "limitation"
 * records a gap, not an endorsement. Synthetic ids only. The live table is a Mockito JdbcTemplate whose page the test
 * sets (no Docker needed); real-Postgres paging stays in TelemetryExportServiceTest. Reused rather than repeated:
 * malformed-line skipping (TelemetryExportServiceTest), v2 link and name rules (TelemetryExportV2ReaderTest).
 */
class TelemetryExportFidelityTest {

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
        TelemetryExportService s = new TelemetryExportService(jdbc);
        ReflectionTestUtils.setField(s, "archiveDir", dir.toString());
        return s;
    }

    private void live(String id, String time, String payload) {
        liveRows.add(new Object[] { id, Timestamp.from(Instant.parse(time)), "d", "TELEMETRY", "INFO", payload });
        if (liveMin == null) liveMin = Timestamp.from(Instant.parse(time));
    }

    private static String line(String id, String time, String payload) {
        return "{\"eventId\":\"" + id + "\",\"time\":\"" + time + "\",\"deviceId\":\"d\",\"eventType\":\"TELEMETRY\","
            + "\"severity\":\"INFO\",\"payload\":" + payload + "}";
    }

    private static byte[] gzip(String... lines) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        try (GZIPOutputStream gz = new GZIPOutputStream(bos)) {
            gz.write(String.join("\n", lines).concat("\n").getBytes(StandardCharsets.UTF_8));
        }
        return bos.toByteArray();
    }

    private static void archive(Path dir, String month, byte[] bytes) throws IOException {
        Files.createDirectories(dir);
        Files.write(dir.resolve(month + ".jsonl.gz"), bytes);
    }

    private static void legacy(Path dir, String day, String... lines) throws IOException {
        Path d = dir.resolve("incremental");
        Files.createDirectories(d);
        Files.writeString(d.resolve("incremental-" + day + ".jsonl"), String.join("\n", lines) + "\n", StandardCharsets.UTF_8);
    }

    private static TelemetryExportService.Query range(String from, String to) {
        return new TelemetryExportService.Query(from == null ? null : Instant.parse(from), to == null ? null : Instant.parse(to),
            Set.of(), Set.of(), TelemetryExportService.Format.JSONL);
    }

    private record Out(List<JsonNode> rows, TelemetryExportService.Result result) {
        List<String> ids() { return rows.stream().map(r -> r.get("eventId").asText()).toList(); }
    }

    private Out run(TelemetryExportService s, TelemetryExportService.Query q) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        TelemetryExportService.Result result = s.export(q, out);
        List<JsonNode> rows = new ArrayList<>();
        for (String l : out.toString(StandardCharsets.UTF_8).split("\n")) if (!l.isBlank()) rows.add(MAPPER.readTree(l));
        return new Out(rows, result);
    }

    private static final TelemetryExportService.Query SEPT = range("2026-09-01T00:00:00Z", "2026-10-01T00:00:00Z");
    private static final TelemetryExportService.Query OCT = range("2026-10-01T00:00:00Z", "2026-11-01T00:00:00Z");

    // ---- row a: a closed month archived, then a late row and a same-ID replacement arrive in the live table ----

    @Test
    void rowA_aFileOnlyViewOfAClosedMonthIsShortAndTheExportAddsALateLiveRow(@TempDir Path dir) throws Exception {
        archive(dir, "2026-09", gzip(line("x", "2026-09-10T00:00:00Z", "{\"t\":1}")));

        Out fileOnly = run(service(dir), SEPT);   // no live rows yet: the file tier alone
        assertEquals(List.of("x"), fileOnly.ids(), "limitation: an archived month never learns of a row that arrived after archiving");

        live("late", "2026-09-11T00:00:00Z", "{\"t\":9}");
        Out withLive = run(service(dir), SEPT);
        assertEquals(List.of("x", "late"), withLive.ids());
    }

    @Test
    void rowA_aLiveReplacementOfAnArchivedEventIdIsMaskedByTheArchiveCopy(@TempDir Path dir) throws Exception {
        archive(dir, "2026-09", gzip(line("x", "2026-09-10T00:00:00Z", "{\"t\":1}")));
        live("x", "2026-09-10T00:00:00Z", "{\"t\":2}");   // same id, newer content in the live table

        Out out = run(service(dir), SEPT);

        assertEquals(List.of("x"), out.ids());
        assertEquals(1, out.rows().get(0).get("payload").get("t").asInt(), "limitation: archive-first dedupe keeps the OLD payload");
        assertEquals(1, out.result().duplicatesSkipped(), "the skipped live version is counted, with no sign it differed");
    }

    // ---- row d: the same event id in two file tiers with different content ----

    @Test
    void rowD_archiveBeatsLegacyForTheSameIdAndTheDifferenceIsNotReported(@TempDir Path dir) throws Exception {
        archive(dir, "2026-10", gzip(line("x", "2026-10-05T00:00:00Z", "{\"t\":1}")));
        legacy(dir, "2026-10-06", line("x", "2026-10-05T00:00:00Z", "{\"t\":2}"));

        Out out = run(service(dir), OCT);

        assertEquals(List.of("x"), out.ids());
        assertEquals(1, out.rows().get(0).get("payload").get("t").asInt());
        assertEquals(1, out.result().duplicatesSkipped());
        assertEquals(0, out.result().malformedSkipped());
    }

    @Test
    void rowD_legacyBeatsALaterTierToo_firstSeenWinsInTheDocumentedOrder(@TempDir Path dir) throws Exception {
        legacy(dir, "2026-10-06", line("x", "2026-10-05T00:00:00Z", "{\"t\":2}"));
        Path seg = dir.resolve("incremental/v2/2026-10-05");
        Files.createDirectories(seg);
        Files.writeString(seg.resolve("batch-a.jsonl"), line("x", "2026-10-05T00:00:00Z", "{\"t\":3}") + "\n");

        Out out = run(service(dir), OCT);

        assertEquals(2, out.rows().get(0).get("payload").get("t").asInt());
        assertEquals(1, out.result().duplicatesSkipped());
    }

    // ---- row e: damaged archive files ----

    @Test
    void rowE_aZeroByteArchiveFailsTheExportLoudly(@TempDir Path dir) throws Exception {
        archive(dir, "2026-10", new byte[0]);
        assertThrows(IOException.class, () -> run(service(dir), OCT));
    }

    @Test
    void rowE_aTruncatedGzipFailsTheExportLoudly(@TempDir Path dir) throws Exception {
        byte[] whole = gzip(line("x", "2026-10-05T00:00:00Z", "{\"t\":1}"), line("y", "2026-10-06T00:00:00Z", "{\"t\":2}"));
        archive(dir, "2026-10", java.util.Arrays.copyOf(whole, whole.length - 12));
        assertThrows(IOException.class, () -> run(service(dir), OCT));
    }

    @Test
    void rowE_aBitFlippedGzipFailsTheExportLoudlyEvenWhenTheHeaderIsIntact(@TempDir Path dir) throws Exception {
        byte[] bytes = gzip(line("x", "2026-10-05T00:00:00Z", "{\"t\":1}"), line("y", "2026-10-06T00:00:00Z", "{\"t\":2}"));
        bytes[bytes.length / 2] ^= 0x55;
        archive(dir, "2026-10", bytes);
        assertThrows(IOException.class, () -> run(service(dir), OCT));
    }

    @Test
    void rowE_aMissingArchiveIsSilentButACorruptOneIsNot_soMissingCannotBeToldFromNothingToArchive(@TempDir Path dir) throws Exception {
        legacy(dir, "2026-10-06", line("only-legacy", "2026-10-05T00:00:00Z", "{\"t\":1}"));
        Out missing = run(service(dir), OCT);
        assertEquals(List.of("only-legacy"), missing.ids(), "limitation: no archive file for a closed month is not an error or a count");
        assertEquals(0, missing.result().malformedSkipped());
    }

    @Test
    void rowE_aPartialLastLineAndANonJsonLineAreSkippedAndCountedButOnlyInTheReturnedResult(@TempDir Path dir) throws Exception {
        archive(dir, "2026-10", gzip(line("x", "2026-10-05T00:00:00Z", "{\"t\":1}"),
            "this is not json",
            "{\"eventId\":\"cut\",\"time\":\"2026-10-06T00:00:00Z\",\"payload\":{\"t\":"));
        Out out = run(service(dir), OCT);

        assertEquals(List.of("x"), out.ids());
        assertEquals(2, out.result().malformedSkipped(),
            "the count exists on Result and in the log line; TelemetryExportController discards Result, so the download itself carries no sign");
    }

    @Test
    void rowE_aLineMissingItsPayloadIsExportedWithAnEmptyObjectInsteadOfFailing(@TempDir Path dir) throws Exception {
        legacy(dir, "2026-10-06", "{\"eventId\":\"np\",\"time\":\"2026-10-05T00:00:00Z\",\"deviceId\":\"d\",\"eventType\":\"TELEMETRY\",\"severity\":\"INFO\"}");
        Out out = run(service(dir), OCT);

        assertEquals(List.of("np"), out.ids());
        assertTrue(out.rows().get(0).get("payload").isObject() && out.rows().get(0).get("payload").isEmpty(),
            "limitation: a file row with a missing payload becomes {}. The archive writer (storedJson) also writes {} for a null or blank payload, and fails only on malformed non-blank JSON");
    }

    // ---- row g: month edges ----

    @Test
    void rowG_theStartInstantIsInclusiveAndTheEndInstantExclusiveInEveryFileTier(@TempDir Path dir) throws Exception {
        archive(dir, "2026-10", gzip(
            line("a-start", "2026-10-01T00:00:00Z", "{\"t\":1}"),
            line("a-last", "2026-10-31T23:59:59.999Z", "{\"t\":1}"),
            line("a-end", "2026-11-01T00:00:00Z", "{\"t\":1}")));
        legacy(dir, "2026-11-02",
            line("l-start", "2026-10-01T00:00:00Z", "{\"t\":1}"),
            line("l-end", "2026-11-01T00:00:00Z", "{\"t\":1}"));
        Path segStart = dir.resolve("incremental/v2/2026-10-01");
        Files.createDirectories(segStart);
        Files.writeString(segStart.resolve("batch-a.jsonl"), line("s-start", "2026-10-01T00:00:00Z", "{\"t\":1}") + "\n");
        Path segLast = dir.resolve("incremental/v2/2026-10-31");
        Files.createDirectories(segLast);
        Files.writeString(segLast.resolve("batch-a.jsonl"), String.join("\n",
            line("s-last", "2026-10-31T23:59:59.999Z", "{\"t\":1}"),
            line("s-end-misfiled", "2026-11-01T00:00:00Z", "{\"t\":1}")) + "\n");

        Out oct = run(service(dir), OCT);
        assertEquals(List.of("a-last", "a-start", "l-start", "s-last", "s-start"), oct.ids().stream().sorted().toList());

        // November finds l-end through its normal scan of the 2026-11-02 legacy file (October reached l-start through the
        // seven-day lookahead). The rows dated 2026-11-01 inside the October archive file and the 2026-10-31 segment are
        // found by no month request: November never opens either.
        Out nov = run(service(dir), range("2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z"));
        assertEquals(List.of("l-end"), nov.ids(),
            "limitation: a row misfiled in the previous month's archive file or v2 day directory is found by no month request");
        assertTrue(!nov.ids().contains("a-end") && !nov.ids().contains("s-end-misfiled"));
    }

    // ---- row i: links and non-regular files in the LEGACY tier ----

    @Test
    void rowI_aDirectoryNamedLikeALegacyFileIsSkippedWithoutAnError(@TempDir Path dir) throws Exception {
        Files.createDirectories(dir.resolve("incremental/incremental-2026-10-04.jsonl"));
        legacy(dir, "2026-10-05", line("ok", "2026-10-05T00:00:00Z", "{\"t\":1}"));
        assertEquals(List.of("ok"), run(service(dir), OCT).ids());
    }

    @Test
    void rowI_aSymbolicLinkedLegacyFileIsFollowedUnlikeV2(@TempDir Path dir, @TempDir Path outside) throws Exception {
        Path target = Files.writeString(outside.resolve("elsewhere.jsonl"), line("linked", "2026-10-04T00:00:00Z", "{\"t\":1}") + "\n");
        Files.createDirectories(dir.resolve("incremental"));
        try {
            Files.createSymbolicLink(dir.resolve("incremental/incremental-2026-10-04.jsonl"), target);
        } catch (IOException | UnsupportedOperationException e) {
            assumeTrue(false, "symbolic links cannot be created here: " + e);
        }
        assertEquals(List.of("linked"), run(service(dir), OCT).ids(),
            "limitation: the legacy reader follows links; only the v2 reader refuses them");
    }
}
