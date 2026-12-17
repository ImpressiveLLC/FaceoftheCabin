package com.cabin.orchestrator.events;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.io.IOException;
import java.nio.file.AccessDeniedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.FileTime;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;

import static com.cabin.orchestrator.events.HourlyExportEvidence.Outcome;
import static com.cabin.orchestrator.events.HourlyExportProbe.State;
import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

class HourlyExportProbeTest {
    private static final String CRON = "0 0 * * * *";
    private static final Duration GRACE = Duration.ofMinutes(15);
    private static final Duration LIMIT = Duration.ofMinutes(15);
    private static final Instant DUE = Instant.parse("2026-12-17T00:00:00Z");
    @TempDir Path root;

    private Path marker() { return root.resolve(".incremental-status.json"); }
    private Clock at(long seconds) { return Clock.fixed(DUE.plusSeconds(seconds), ZoneOffset.UTC); }
    private HourlyExportProbe probe(long seconds) { return new HourlyExportProbe(at(seconds), GRACE, LIMIT); }
    private HourlyExportProbe.Observation observe(long seconds) {
        return probe(seconds).observe(root, true, CRON);
    }

    private void publish(long seconds, Outcome outcome) {
        var attempt = HourlyExportEvidence.begin(root.toString(), at(seconds));
        assertNotNull(attempt);
        if (outcome != Outcome.RUNNING) attempt.finish(outcome);
    }

    private void unknown(HourlyExportProbe.Observation observation) {
        assertEquals(State.UNKNOWN, observation.state());
        assertNull(observation.evidence());
    }

    @Test void nanosecondBeforeDeadlinesIsStillWithinTheWindow() {
        Clock before = Clock.fixed(DUE.plusSeconds(900).minusNanos(1), ZoneOffset.ofHoursMinutes(5, 30));
        var sampler = new HourlyExportProbe(before, GRACE, LIMIT);
        publish(-3600, Outcome.QUIET);
        assertEquals(State.AWAITING, sampler.observe(root, true, CRON).state());
        publish(0, Outcome.RUNNING);
        assertEquals(State.RUNNING, sampler.observe(root, true, CRON).state());
    }

    @Test void disabledOrUnsupportedNeverConsultsTheReader() {
        HourlyExportProbe.Reader forbidden = (path, now) -> { throw new AssertionError("unexpected I/O"); };
        assertEquals(State.DISABLED, probe(0).observe(root, false, CRON, forbidden).state());
        assertEquals(State.DISABLED, probe(0).observe(root, true, "-", forbidden).state());
        unknown(probe(0).observe(root, true, "unknown", forbidden));
        unknown(probe(0).observe(root, null, CRON, forbidden));
    }

    @Test void inPlaceContentChangeWithRestoredMtimeIsUnknown() throws Exception {
        publish(0, Outcome.WRITTEN);
        FileTime original = Files.getLastModifiedTime(marker());
        String changed = Files.readString(marker()).replace(Long.toString(DUE.getEpochSecond()),
            Long.toString(DUE.plusSeconds(1).getEpochSecond()));
        unknown(probe(2).observe(root, true, CRON, (path, now) -> {
            var status = HourlyExportEvidence.read(path, now);
            Files.writeString(path, changed);
            Files.setLastModifiedTime(path, original);
            return status;
        }));
        assertEquals(State.WRITTEN, observe(2).state());
    }

    @Test void metadataChangeDuringReadIsUnknownEvenWithIdenticalBytes() {
        publish(0, Outcome.QUIET);
        unknown(probe(2).observe(root, true, CRON, (path, now) -> {
            var status = HourlyExportEvidence.read(path, now);
            Files.setLastModifiedTime(path, FileTime.from(Instant.EPOCH));
            return status;
        }));
        assertEquals(State.QUIET, observe(2).state());
    }

    @Test void invalidTimeLimitsAreRejectedAtConstruction() {
        assertThrows(IllegalArgumentException.class, () -> new HourlyExportProbe(at(0), Duration.ofHours(1), LIMIT));
        assertThrows(IllegalArgumentException.class, () -> new HourlyExportProbe(at(0), GRACE, Duration.ZERO));
    }

    @Test void priorHourAwaitsUntilExactGraceRegardlessOfMtime() throws Exception {
        publish(-3600, Outcome.QUIET);
        Files.setLastModifiedTime(marker(), FileTime.from(DUE.plusSeconds(9999)));
        assertEquals(State.QUIET, observe(-1).state());
        assertEquals(State.AWAITING, observe(0).state());
        assertEquals(State.AWAITING, observe(899).state());
        assertEquals(State.OVERDUE, observe(900).state());
        assertEquals(State.OVERDUE, observe(3599).state());
        assertEquals(State.OVERDUE, observe(3600).state(), "a further hour must not reset an unresolved miss");
    }

    @Test void completionAfterTheBoundaryCannotStandInForAnAttempt() throws Exception {
        publish(-1, Outcome.QUIET);
        String value = Files.readString(marker()).replace("\"completedAt\":" + DUE.minusSeconds(1).getEpochSecond(),
            "\"completedAt\":" + DUE.plusSeconds(5).getEpochSecond())
            .replace("\"lastSuccessAt\":" + DUE.minusSeconds(1).getEpochSecond(),
                "\"lastSuccessAt\":" + DUE.plusSeconds(5).getEpochSecond());
        Files.writeString(marker(), value);
        assertEquals(State.OVERDUE, observe(900).state());
    }

    @Test void lateAttemptClearsOverdueAndOldMtimeDoesNotMatter() throws Exception {
        publish(901, Outcome.WRITTEN);
        Files.setLastModifiedTime(marker(), FileTime.from(Instant.EPOCH));
        assertEquals(State.WRITTEN, observe(902).state());
        assertEquals(State.AWAITING, observe(3600).state());
        assertEquals(State.OVERDUE, observe(4500).state());
    }

    @Test void failedRetainsItsOwnOutcomeAndEarlierSuccessAcrossMissedHours() {
        publish(-3600, Outcome.WRITTEN);
        publish(0, Outcome.FAILED);
        assertEquals(State.FAILED, observe(0).state());
        assertEquals(State.FAILED, observe(901).state());
        var overdue = observe(4500);
        assertEquals(State.OVERDUE, overdue.state());
        assertEquals(Outcome.FAILED, overdue.evidence().outcome());
        assertEquals(DUE.minusSeconds(3600).getEpochSecond(), overdue.evidence().lastSuccessAt());
    }

    @Test void firstFailureIsKnownEvenWithoutSuccess() {
        publish(0, Outcome.FAILED);
        assertEquals(State.FAILED, observe(1).state());
        assertNull(observe(1).evidence().lastSuccessAt());
    }

    @Test void runningAgeStartsAtAttemptAndStallsExactlyAtLimit() {
        publish(120, Outcome.RUNNING);
        assertEquals(State.RUNNING, observe(120).state());
        assertEquals(State.RUNNING, observe(1019).state());
        assertEquals(State.STALLED, observe(1020).state());
        assertEquals(State.STALLED, observe(4500).state());
    }

    @Test void lateRunningAttemptAcrossHourIsStillTimedFromItsStart() {
        publish(-1, Outcome.RUNNING);
        assertEquals(State.RUNNING, observe(898).state());
        assertEquals(State.STALLED, observe(899).state());
    }

    @Test void injectedDurationsAreIndependent() {
        var custom = new HourlyExportProbe(at(100), Duration.ofSeconds(100), Duration.ofSeconds(101));
        publish(-1, Outcome.QUIET);
        assertEquals(State.OVERDUE, custom.observe(root, true, CRON).state());
        publish(0, Outcome.RUNNING);
        assertEquals(State.RUNNING, custom.observe(root, true, CRON).state());
    }

    @Test void onlyExplicitDisablementAndNoCreationOnMissingEvidence() throws Exception {
        Path absent = root.resolve("absent");
        assertEquals(State.DISABLED, probe(0).observe(absent, false, null).state());
        assertEquals(State.DISABLED, probe(0).observe(absent, true, "-").state());
        unknown(probe(0).observe(absent, true, CRON));
        assertFalse(Files.exists(absent));
        unknown(observe(3600));
        try (var files = Files.list(root)) { assertEquals(0, files.count()); }
        publish(0, Outcome.QUIET);
        unknown(probe(0).observe(root, null, CRON));
        assertEquals(State.DISABLED, probe(0).observe(root, false, CRON).state());
    }

    @ParameterizedTest @NullSource
    @ValueSource(strings = {"", "hourly", "0 30 * * * *", "0 0 */2 * * *", "0 0 * * *"})
    void unsupportedCadenceNeverInferredFromFreshEvidence(String cron) {
        publish(0, Outcome.QUIET);
        unknown(probe(0).observe(root, true, cron));
    }

    @ParameterizedTest
    @ValueSource(strings = {"empty", "extra", "future", "invalid", "duplicate", "huge", "version", "badTime"})
    void rejectsInvalidEvidenceWithoutRepair(String fault) throws Exception {
        publish(0, Outcome.WRITTEN);
        String valid = Files.readString(marker());
        String input = switch (fault) {
            case "empty" -> "";
            case "extra" -> valid + "{}";
            case "future" -> valid.replace(Long.toString(DUE.getEpochSecond()), Long.toString(DUE.plusSeconds(1).getEpochSecond()));
            case "invalid" -> valid.replace("WRITTEN", "RUNNING");
            case "duplicate" -> valid.replace("{", "{\"version\":1,");
            case "huge" -> valid + " ".repeat(1000);
            case "version" -> valid.replace("\"version\":1", "\"version\":2");
            default -> valid.replace("\"completedAt\":" + DUE.getEpochSecond(), "\"completedAt\":0");
        };
        Files.writeString(marker(), input);
        unknown(observe(0));
        assertEquals(input, Files.readString(marker()));
    }

    @Test void refusesDirectoryMarkerAndUnsafePaths() throws Exception {
        Files.createDirectory(marker());
        unknown(observe(0));
        Files.delete(marker());
        publish(0, Outcome.QUIET);
        unknown(probe(0).observe(root.resolve("..").resolve(root.getFileName()), true, CRON));
        unknown(probe(0).observe(Path.of("relative"), true, CRON));
        unknown(probe(0).observe(null, true, CRON));
    }

    @Test void readPermissionFailureReturnsNoEvidence() {
        publish(0, Outcome.QUIET);
        unknown(probe(1).observe(root, true, CRON, (path, now) -> {
            throw new AccessDeniedException(path.toString());
        }));
    }

    @Test void replacingWithSameSizeAndMtimeDuringReadInvalidatesSample() throws Exception {
        publish(0, Outcome.QUIET);
        String first = Files.readString(marker());
        FileTime time = Files.getLastModifiedTime(marker());
        Path replacement = root.resolve("replacement");
        Files.writeString(replacement, first.replace(Long.toString(DUE.getEpochSecond()),
            Long.toString(DUE.plusSeconds(1).getEpochSecond())));
        Files.setLastModifiedTime(replacement, time);
        assertEquals(Files.size(marker()), Files.size(replacement));
        unknown(probe(2).observe(root, true, CRON, (path, now) -> {
            var snapshot = HourlyExportEvidence.read(path, now);
            if (Files.exists(replacement)) Files.move(replacement, path, StandardCopyOption.REPLACE_EXISTING);
            return snapshot;
        }));
        assertEquals(State.QUIET, observe(2).state());
    }

    @Test void disappearingDuringReadIsUnknown() {
        publish(0, Outcome.QUIET);
        unknown(probe(0).observe(root, true, CRON, (path, now) -> {
            var snapshot = HourlyExportEvidence.read(path, now);
            Files.delete(path);
            return snapshot;
        }));
    }

    @Test void refusesMarkerDirectoryAndAncestorSymlinks() throws Exception {
        publish(0, Outcome.QUIET);
        Path target = Files.move(marker(), root.resolve("target"));
        try { Files.createSymbolicLink(marker(), target); }
        catch (IOException | UnsupportedOperationException e) {
            assumeTrue(!System.getProperty("os.name").startsWith("Windows"), "Windows symlinks unavailable");
            throw e;
        }
        unknown(observe(0));
        Files.delete(marker());
        Files.move(target, marker());
        Path link = Files.createSymbolicLink(root.resolve("alias"), root);
        unknown(probe(0).observe(link, true, CRON));
        root = Files.createDirectory(root.resolve("child"));
        publish(0, Outcome.QUIET);
        unknown(probe(0).observe(link.resolve("child"), true, CRON));
    }
}
