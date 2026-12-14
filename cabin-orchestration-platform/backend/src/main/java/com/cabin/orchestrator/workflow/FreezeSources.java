package com.cabin.orchestrator.workflow;

import java.time.Instant;
import java.util.List;
import java.util.function.Supplier;

/**
 * W-84: which temperature sources are cold, kept durably so that a freeze run under a rule with no device filter
 * clears only when none of them is.
 */
public interface FreezeSources {

    /** Runs the work in one transaction, one caller at a time. Every writer of a freeze run goes through it. */
    <T> T locked(Supplier<T> work);

    /**
     * Records a reading; {@code cold} is null for one inside the band between the two thresholds. False, and nothing
     * changes, when the reading is older than the stored one, is the same event again, or is a warm reading at the
     * same time as a cold one.
     */
    boolean apply(String sourceDeviceId, Boolean cold, Instant observedAt, String eventId);

    boolean isCold(String sourceDeviceId);

    boolean anyCold();

    List<String> coldSources();

    void forget(String sourceDeviceId);
}
