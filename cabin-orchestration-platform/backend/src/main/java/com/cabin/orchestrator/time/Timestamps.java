package com.cabin.orchestrator.time;

import java.time.Instant;

public final class Timestamps {
    private Timestamps() {}

    /** Missing or unreadable timestamps are unknown. Callers decide what that means for their state. */
    public static Instant parseInstantOrNull(Object value) {
        try {
            return value == null ? null : Instant.parse(String.valueOf(value));
        } catch (Exception e) {
            return null;
        }
    }
}
