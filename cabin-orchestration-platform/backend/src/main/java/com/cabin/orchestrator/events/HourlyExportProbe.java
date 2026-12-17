package com.cabin.orchestrator.events;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Objects;

/**
 * Passive, single-sample observation of the UTC on-the-hour incremental job.
 * Assumes a stable, trusted archive mount. No registration, writes, polling or alerting.
 * A job outcome says nothing about the completeness of the exported rows.
 */
final class HourlyExportProbe {
    enum State { UNKNOWN, DISABLED, AWAITING, OVERDUE, RUNNING, STALLED, QUIET, WRITTEN, FAILED }

    // Keep the actual last outcome, including FAILED, even when a later attempt is overdue.
    record Observation(State state, HourlyExportEvidence.Status evidence) {}

    private static final Observation UNKNOWN = new Observation(State.UNKNOWN, null);
    private final Clock clock;
    private final Duration grace;
    private final Duration runtimeLimit;

    HourlyExportProbe(Clock clock, Duration grace, Duration runtimeLimit) {
        this.clock = Objects.requireNonNull(clock);
        if (grace.isNegative() || grace.compareTo(Duration.ofHours(1)) >= 0
                || runtimeLimit.isNegative() || runtimeLimit.isZero()) {
            throw new IllegalArgumentException("Require grace in [0, 1h) and a positive runtime limit");
        }
        this.grace = grace;
        this.runtimeLimit = runtimeLimit;
    }

    Observation observe(Path root, Boolean enabled, String schedule) {
        return observe(root, enabled, schedule, HourlyExportEvidence::read);
    }

    @FunctionalInterface
    interface Reader {
        HourlyExportEvidence.Status read(Path marker, long now) throws IOException;
    }

    Observation observe(Path root, Boolean enabled, String schedule, Reader reader) {
        // '-' is Spring's explicit disabled cron sentinel. Never infer disablement from absence.
        if (Boolean.FALSE.equals(enabled) || "-".equals(schedule)) return new Observation(State.DISABLED, null);
        if (enabled == null || !"0 0 * * * *".equals(schedule) || root == null) return UNKNOWN;
        try {
            if (!root.isAbsolute() || !root.equals(root.normalize())) return UNKNOWN;
            Instant now = clock.instant();
            Path marker = root.resolve(HourlyExportEvidence.NAME);
            BasicFileAttributes before = inspect(marker);
            var evidence = reader.read(marker, now.getEpochSecond());
            if (evidence == null || !sameFile(before, inspect(marker))) return UNKNOWN;
            // File keys can be absent and timestamps coarse. Read the bounded canonical record
            // again to catch same-length changes even when metadata alone looks identical.
            if (!evidence.equals(reader.read(marker, now.getEpochSecond()))
                    || !sameFile(before, inspect(marker))) return UNKNOWN;
            return new Observation(classify(evidence, now), evidence);
        } catch (IOException | RuntimeException unavailable) {
            return UNKNOWN;
        }
    }

    private State classify(HourlyExportEvidence.Status evidence, Instant now) {
        Instant attempt = Instant.ofEpochSecond(evidence.attemptAt());
        if (evidence.outcome() == HourlyExportEvidence.Outcome.RUNNING) {
            return Duration.between(attempt, now).compareTo(runtimeLimit) >= 0 ? State.STALLED : State.RUNNING;
        }
        Instant due = now.truncatedTo(ChronoUnit.HOURS);
        if (attempt.isBefore(due)) {
            // Grace applies to the latest slot only. Do not clear an older miss at the hour boundary.
            boolean previousSlot = !attempt.isBefore(due.minus(1, ChronoUnit.HOURS));
            return previousSlot && Duration.between(due, now).compareTo(grace) < 0
                ? State.AWAITING : State.OVERDUE;
        }
        return State.valueOf(evidence.outcome().name());
    }

    private static BasicFileAttributes inspect(Path marker) throws IOException {
        Path dir = marker.getRoot();
        for (Path part : marker.getParent()) {
            dir = dir.resolve(part);
            if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) throw new IOException();
        }
        var attrs = Files.readAttributes(marker, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
        if (!attrs.isRegularFile()) throw new IOException();
        return attrs;
    }

    private static boolean sameFile(BasicFileAttributes before, BasicFileAttributes after) {
        return Objects.equals(before.fileKey(), after.fileKey())
            && before.creationTime().equals(after.creationTime())
            && before.size() == after.size()
            && before.lastModifiedTime().equals(after.lastModifiedTime());
    }
}
