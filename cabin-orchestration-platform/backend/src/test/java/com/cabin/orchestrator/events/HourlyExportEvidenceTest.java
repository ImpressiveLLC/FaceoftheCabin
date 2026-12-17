package com.cabin.orchestrator.events;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

class HourlyExportEvidenceTest {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final long START = 1_800_000_000L;
    private static final Instant EVENT = Instant.parse("2026-01-01T01:02:03Z");
    @TempDir Path root;
    private long now = START;
    private int queries;
    private Supplier<List<Map<String, Object>>> rows = List::of;
    private final Clock clock = new Clock() {
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { throw new UnsupportedOperationException(); }
        @Override public Instant instant() { return Instant.ofEpochSecond(now); }
    };

    private TelemetryArchivalService service() {
        JdbcTemplate db = new JdbcTemplate() {
            @Override public List<Map<String, Object>> queryForList(String sql, Object... args) {
                queries++;
                assertTrue(sql.contains("time > ? ORDER BY time"));
                assertEquals("TELEMETRY", args[0]);
                return rows.get();
            }
        };
        var service = new TelemetryArchivalService(db);
        ReflectionTestUtils.setField(service, "enabled", true);
        ReflectionTestUtils.setField(service, "archiveDir", root.toString());
        ReflectionTestUtils.setField(service, "evidenceClock", clock);
        return service;
    }

    private Path marker() { return root.resolve(".incremental-status.json"); }
    private Path watermark() { return root.resolve("incremental/.watermark"); }
    private Map<String, Object> row(String payload) {
        return Map.of("time", Timestamp.from(EVENT), "event_id", "synthetic-marker-check",
            "device_id", "synthetic-device", "event_type", "TELEMETRY", "payload", payload);
    }

    private void expect(String outcome, long attempt, Long completed, Long success) {
        String expected = """
            {"version":1,"outcome":"%s","attemptAt":%d,"completedAt":%s,"lastSuccessAt":%s}
            """.formatted(outcome, attempt, completed, success);
        try {
            JsonNode actual = JSON.readTree(Files.readAllBytes(marker()));
            assertEquals(JSON.readTree(expected), actual);
            assertTrue(Files.size(marker()) <= 512);
        } catch (IOException e) {
            fail(e);
        }
    }

    @Test void firstRunCanCreateTheNormalArchiveRoot() {
        root = root.resolve("new").resolve("archive");
        service().exportIncremental();
        expect("QUIET", START, START, START);
    }

    @Test void staleRunningAttemptIsNeverPromotedOnRestart() throws Exception {
        service().exportIncremental();
        now += 3600;
        // Simulate process loss after publishing the next start but before any completion.
        assertNotNull(HourlyExportEvidence.begin(root.toString(), clock));
        expect("RUNNING", now, null, START);
        now += 7200;
        rows = () -> {
            expect("RUNNING", now, null, START);
            throw new IllegalStateException();
        };
        assertThrows(IllegalStateException.class, service()::exportIncremental);
        expect("FAILED", now, now, START);
        now += 3600;
        rows = List::of;
        service().exportIncremental();
        expect("QUIET", now, now, now);
        try (var files = Files.list(root)) {
            assertFalse(files.anyMatch(p -> p.toString().endsWith(".tmp")));
        }
    }

    @Test void backwardsCompletionClockCannotPublishFreshSuccess() throws Exception {
        service().exportIncremental();
        now += 3600;
        rows = () -> {
            now -= 60;
            return List.of(row("{}"));
        };
        service().exportIncremental();
        assertEquals(EVENT.toString(), Files.readString(watermark()));
        expect("RUNNING", START + 3600, null, START);
    }

    @Test void failedCompletionCannotMaskDatabaseFailure() {
        var failure = new DataAccessResourceFailureException("synthetic failure");
        rows = () -> {
            try {
                Files.delete(marker());
                Files.createDirectory(marker());
            } catch (IOException e) {
                throw new AssertionError(e);
            }
            throw failure;
        };
        assertSame(failure, assertThrows(DataAccessResourceFailureException.class, service()::exportIncremental));
        assertTrue(Files.isDirectory(marker()));
    }

    @Test void archiveDirectoryFailureIsAnAttemptEvenBeforeQuery() throws Exception {
        Files.createFile(root.resolve("incremental"));
        assertDoesNotThrow(service()::exportIncremental);
        assertEquals(0, queries);
        expect("FAILED", START, START, null);
    }

    @Test void disabledDoesNotTouchDiskOrDatabase() throws Exception {
        var job = service();
        ReflectionTestUtils.setField(job, "enabled", false);
        job.exportIncremental();
        assertEquals(0, queries);
        try (var files = Files.list(root)) { assertEquals(0, files.count()); }
    }

    @Test void quietHasAttemptBeforeQueryAndSuccessWithoutWatermark() throws Exception {
        rows = () -> {
            expect("RUNNING", START, null, null);
            now += 7;
            return List.of();
        };
        service().exportIncremental();
        expect("QUIET", START, START + 7, START + 7);
        assertFalse(Files.exists(watermark()));
        try (var files = Files.list(root.resolve("incremental"))) { assertEquals(0, files.count()); }
    }

    @Test void successFollowsOutputAndWatermarkWithoutCopyingRowDetails() throws Exception {
        rows = () -> List.of(row("{\"synthetic\":5}"));
        service().exportIncremental();
        expect("WRITTEN", START, START, START);
        assertEquals(EVENT.toString(), Files.readString(watermark()));
        try (var files = Files.list(root.resolve("incremental"))) {
            Path file = files.filter(p -> p.toString().endsWith(".jsonl")).findFirst().orElseThrow();
            assertEquals("synthetic-marker-check", JSON.readTree(Files.readString(file)).get("eventId").asText());
        }
    }

    @Test void databaseFailurePropagatesAndPreservesPriorSuccessAcrossRestarts() {
        service().exportIncremental();
        var failure = new DataAccessResourceFailureException("synthetic failure");
        for (int i = 1; i <= 2; i++) {
            long at = START + 3600L * i;
            now = at;
            rows = () -> {
                expect("RUNNING", at, null, START);
                now++;
                throw failure;
            };
            assertSame(failure, assertThrows(DataAccessResourceFailureException.class, service()::exportIncremental));
            expect("FAILED", at, at + 1, START);
        }
    }

    @Test void invalidRowDoesNotAdvanceLastSuccessOrWatermark() {
        service().exportIncremental();
        now += 3600;
        rows = () -> List.of(row("{"));
        assertDoesNotThrow(service()::exportIncremental);
        expect("FAILED", now, now, START);
        assertFalse(Files.exists(watermark()));
    }

    @Test void watermarkFailureAfterAppendIsStillFailed() throws Exception {
        Files.createDirectories(root.resolve("incremental/.watermark.tmp"));
        rows = () -> List.of(row("{}"));
        assertDoesNotThrow(service()::exportIncremental);
        expect("FAILED", START, START, null);
        assertFalse(Files.exists(watermark()));
    }

    @ParameterizedTest
    @ValueSource(strings = {"bad", "large", "future", "inconsistent", "extra", "trailing", "duplicate"})
    void untrustedPreviousMarkerCannotSupplyLastSuccess(String kind) throws Exception {
        service().exportIncremental();
        String good = Files.readString(marker()).strip();
        String bad = switch (kind) {
            case "large" -> good + " ".repeat(2048);
            case "future" -> good.replace("1800000000", "1900000000");
            case "inconsistent" -> good.replace("QUIET", "RUNNING");
            case "extra" -> good.replace("{", "{\"unexpected\":1,");
            case "trailing" -> good + good;
            case "duplicate" -> good.replace("{", "{\"version\":1,");
            default -> "{";
        };
        Files.writeString(marker(), bad);
        now += 3600;
        rows = () -> { throw new IllegalStateException(); };
        assertThrows(IllegalStateException.class, service()::exportIncremental);
        expect("FAILED", now, now, null);
    }

    @Test void unavailableMarkerDoesNotBlockDataOrPublishAnUnpairedSuccess() throws Exception {
        Files.createDirectory(marker());
        rows = () -> {
            try { Files.delete(marker()); } catch (IOException e) { throw new AssertionError(e); }
            return List.of(row("{}"));
        };
        service().exportIncremental();
        assertEquals(EVENT.toString(), Files.readString(watermark()));
        assertFalse(Files.exists(marker()));
    }

    @Test void markerLinkIsNeverFollowed() throws Exception {
        Path victim = Files.writeString(root.resolve("victim"), "untouched");
        try { Files.createSymbolicLink(marker(), victim); }
        catch (IOException | UnsupportedOperationException e) { assumeTrue(false, "symlinks unavailable"); }
        rows = () -> List.of(row("{}"));
        service().exportIncremental();
        assertEquals("untouched", Files.readString(victim));
        assertTrue(Files.isSymbolicLink(marker()));
        assertEquals(EVENT.toString(), Files.readString(watermark()));
    }

    @Test void lostAttemptEvidenceCannotBecomeSuccess() throws Exception {
        rows = () -> {
            try { Files.delete(marker()); } catch (IOException e) { throw new AssertionError(e); }
            return List.of(row("{}"));
        };
        service().exportIncremental();
        assertEquals(EVENT.toString(), Files.readString(watermark()));
        assertFalse(Files.exists(marker()));
    }
}
