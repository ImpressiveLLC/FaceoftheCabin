package com.cabin.orchestrator.events;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Clock;
import java.util.Arrays;

/**
 * Best-effort evidence of a single scheduled writer, independent of archive contents.
 * UTC epoch seconds. A RUNNING record survives a crash or a failed completion write.
 * Consumers must age the attempt itself, never the file mtime or a previous success.
 */
final class HourlyExportEvidence {
    private static final Logger log = LoggerFactory.getLogger(HourlyExportEvidence.class);
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final int MAX_BYTES = 512;
    private static final String NAME = ".incremental-status.json";

    enum Outcome { RUNNING, QUIET, WRITTEN, FAILED }

    private record Status(int version, Outcome outcome, long attemptAt, Long completedAt, Long lastSuccessAt) {
        boolean validAt(long now) {
            if (version != 1 || outcome == null || attemptAt <= 0 || attemptAt > now) return false;
            if (lastSuccessAt != null && (lastSuccessAt <= 0 || lastSuccessAt > now)) return false;
            if (outcome == Outcome.RUNNING || outcome == Outcome.FAILED) {
                if (lastSuccessAt != null && lastSuccessAt > attemptAt) return false;
            } else if (lastSuccessAt == null || !lastSuccessAt.equals(completedAt)) {
                return false;
            }
            return outcome == Outcome.RUNNING ? completedAt == null
                : completedAt != null && completedAt >= attemptAt && completedAt <= now;
        }
    }

    private final Path marker;
    private final Clock clock;
    private final Status running;

    private HourlyExportEvidence(Path marker, Clock clock, Status running) {
        this.marker = marker;
        this.clock = clock;
        this.running = running;
    }

    static HourlyExportEvidence begin(String archiveDir, Clock clock) {
        try {
            long now = clock.instant().getEpochSecond();
            Path dir = Path.of(archiveDir).toAbsolutePath();
            if (!dir.normalize().equals(dir)) throw new IOException();
            checkDirectory(dir, true);
            Path marker = dir.resolve(NAME);
            Status previous = read(marker, now);
            Status running = new Status(1, Outcome.RUNNING, now, null,
                previous == null ? null : previous.lastSuccessAt());
            if (!running.validAt(now)) throw new IOException();
            publish(marker, running);
            return new HourlyExportEvidence(marker, clock, running);
        } catch (IOException | RuntimeException e) {
            log.warn("Hourly export attempt evidence unavailable");
            return null; // Do not claim a completion for an unpublished start.
        }
    }

    void finish(Outcome outcome) {
        try {
            long now = clock.instant().getEpochSecond();
            Status result = new Status(1, outcome, running.attemptAt(), now,
                outcome == Outcome.FAILED ? running.lastSuccessAt() : Long.valueOf(now));
            checkDirectory(marker.getParent(), false);
            if (!result.validAt(now) || !running.equals(read(marker, now))) throw new IOException();
            publish(marker, result);
        } catch (IOException | RuntimeException e) {
            log.warn("Hourly export completion evidence unavailable");
        }
    }

    private static void checkDirectory(Path dir, boolean create) throws IOException {
        Path p = dir.getRoot();
        for (Path component : dir) {
            p = p.resolve(component);
            if (Files.isDirectory(p, LinkOption.NOFOLLOW_LINKS)) continue;
            if (!create || !Files.notExists(p, LinkOption.NOFOLLOW_LINKS)) throw new IOException();
            Files.createDirectory(p);
        }
    }

    private static Status read(Path marker, long now) throws IOException {
        BasicFileAttributes attrs;
        try {
            attrs = Files.readAttributes(marker, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
        } catch (NoSuchFileException absent) {
            return null;
        }
        if (!attrs.isRegularFile()) throw new IOException();
        if (attrs.size() > MAX_BYTES) return null;
        byte[] bytes;
        try (var in = Files.newInputStream(marker, LinkOption.NOFOLLOW_LINKS)) {
            bytes = in.readNBytes(MAX_BYTES + 1);
        }
        if (bytes.length > MAX_BYTES) return null;
        try {
            Status previous = JSON.readValue(bytes, Status.class);
            // Only accept this writer's exact encoding. Reject duplicate, extra, coerced and trailing values.
            if (previous != null && previous.validAt(now)
                    && Arrays.equals(bytes, JSON.writeValueAsBytes(previous))) return previous;
        } catch (JsonProcessingException ignored) {
            // Invalid history must not seed lastSuccessAt or leak raw parser input.
        }
        return null;
    }

    private static void publish(Path marker, Status status) throws IOException {
        Path tmp = Files.createTempFile(marker.getParent(), ".incremental-status-", ".tmp");
        try {
            Files.write(tmp, JSON.writeValueAsBytes(status), StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS);
            Files.move(tmp, marker, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(tmp);
        }
    }
}
