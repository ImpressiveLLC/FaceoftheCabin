package com.cabin.orchestrator.alerts;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

/**
 * W-64a: how old the oldest removable alert-history row is, for /api/system/health. Alert history is kept 365 days
 * (Nate, 2026-11-30) and this warns from 300. It only reads. Nothing here or anywhere else in the backend deletes a
 * row; the owner runs scripts/host/cabin-alert-history-prune.
 */
@Service
public class AlertHistoryRetentionService {

    public static final int RETENTION_DAYS = 365;
    public static final int WARN_AFTER_DAYS = 300;
    private static final Duration CACHE_FOR = Duration.ofHours(1);
    private static final Logger log = LoggerFactory.getLogger(AlertHistoryRetentionService.class);

    private final JdbcAlertHistoryStore store;
    private final Clock clock;
    private Instant readAt;
    private Optional<Instant> oldest = Optional.empty();

    @Autowired
    public AlertHistoryRetentionService(JdbcAlertHistoryStore store) {
        this(store, Clock.systemUTC());
    }

    AlertHistoryRetentionService(JdbcAlertHistoryStore store, Clock clock) {
        this.store = store;
        this.clock = clock;
    }

    /**
     * status is "ok", "warn" (the oldest removable row is 300 days old or more) or "unavailable" (the table could not
     * be read). A successful read is cached for an hour; a failed one is not. Never throws: health must still answer.
     */
    public synchronized Map<String, Object> summary() {
        Instant now = clock.instant();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("retentionDays", RETENTION_DAYS);
        out.put("warnAfterDays", WARN_AFTER_DAYS);
        if (readAt == null || Duration.between(readAt, now).compareTo(CACHE_FOR) >= 0) {
            try {
                oldest = store.oldestRemovable();
                readAt = now;
                oldest.map(at -> ageDays(at, now)).filter(age -> age >= WARN_AFTER_DAYS).ifPresent(age -> log.warn(
                    "Alert history: the oldest removable row is {} days old (kept {} days). The owner runs "
                        + "scripts/host/cabin-alert-history-prune; nothing is deleted automatically.",
                    age, RETENTION_DAYS));
            } catch (RuntimeException e) {
                log.warn("Alert history age could not be read: {}", e.getMessage());
                out.put("status", "unavailable");
                return out;
            }
        }
        Long age = oldest.map(at -> ageDays(at, now)).orElse(null);
        out.put("status", age != null && age >= WARN_AFTER_DAYS ? "warn" : "ok");
        // An empty table is a normal answer, so the age is simply absent then.
        if (age != null) out.put("oldestRemovableRowAgeDays", age);
        return out;
    }

    private static long ageDays(Instant at, Instant now) {
        return Math.max(0, Duration.between(at, now).toDays());
    }
}
