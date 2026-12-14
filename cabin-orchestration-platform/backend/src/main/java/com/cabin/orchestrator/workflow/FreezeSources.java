package com.cabin.orchestrator.workflow;

import java.time.Instant;
import java.util.List;
import java.util.function.Supplier;

/**
 * W-243: which temperature sources are cold, kept durably so that a freeze run under a rule with no device filter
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

    /**
     * Notes a cold reading before it is processed, outside {@link #locked}, so that a failure to record it survives a
     * restart. An event already recorded, or older than the stored one, is not noted.
     */
    void pend(String sourceDeviceId, Instant observedAt, String eventId);

    /**
     * Drops the note once an accepted reading has answered it: a cold one at least as new, or a strictly newer warm
     * one. A warm reading at the same time as the noted cold one does not.
     */
    void resolve(String sourceDeviceId, boolean cold);

    /** True when some source is cold, or has a cold reading that was never recorded. */
    boolean held();

    /** Sources that are cold or have an unrecorded cold reading. */
    List<String> heldSources();

    /** Stops the source holding anything, keeping its last time so that its earlier readings stay rejected. */
    void retire(String sourceDeviceId);
}
