package com.cabin.orchestrator.footage;

import java.time.Instant;
import java.util.Objects;

/**
 * What is to be kept. A detection event (kept by retaining the event) and a stretch of continuous recording (kept by
 * exporting it) stay separate kinds: they have not been shown to keep the same footage.
 */
public record PinTarget(Kind kind, String camera, Instant start, Instant end, String eventId) {

    public enum Kind { EVENT, RANGE }

    public PinTarget {
        Objects.requireNonNull(kind, "kind");
        Objects.requireNonNull(start, "start");
        Objects.requireNonNull(end, "end");
        if (camera == null || camera.isBlank()) throw new IllegalArgumentException("camera is required");
        if (!start.isBefore(end)) throw new IllegalArgumentException("start must be before end");
        boolean hasEvent = eventId != null && !eventId.isBlank();
        if (kind == Kind.EVENT && !hasEvent) throw new IllegalArgumentException("an event pin needs its event id");
        if (kind == Kind.RANGE && eventId != null) throw new IllegalArgumentException("a range pin has no event id");
    }

    public static PinTarget event(String camera, String eventId, Instant start, Instant end) {
        return new PinTarget(Kind.EVENT, camera, start, end, eventId);
    }

    public static PinTarget range(String camera, Instant start, Instant end) {
        return new PinTarget(Kind.RANGE, camera, start, end, null);
    }

    /** True when {@code kept} is the same kind, camera and event and leaves out none of the requested interval. */
    boolean isCoveredBy(PinTarget kept) {
        return kept != null && kind == kept.kind && camera.equals(kept.camera)
            && Objects.equals(eventId, kept.eventId) && !kept.start.isAfter(start) && !kept.end.isBefore(end);
    }
}
