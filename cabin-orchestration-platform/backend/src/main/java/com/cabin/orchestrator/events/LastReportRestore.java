package com.cabin.orchestrator.events;

import com.cabin.orchestrator.devices.DeviceRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;

/**
 * The device registry holds live state in memory, so a restart leaves every device UNKNOWN until it next
 * reports, which for a battery sensor can be a day. This reads each one's last logged report back.
 */
@Component
public class LastReportRestore {

    /** Past the longest check-in window times its missed multiple (26 h x 3), so a late device reads as late. */
    static final Duration LOOKBACK = Duration.ofDays(7);

    private static final Logger log = LoggerFactory.getLogger(LastReportRestore.class);

    private final DeviceRegistry registry;
    private final CabinEventService events;

    public LastReportRestore(DeviceRegistry registry, CabinEventService events) {
        this.registry = registry;
        this.events = events;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void restore() {
        try {
            long restored = events.latestTelemetryByDevice(Instant.now().minus(LOOKBACK)).stream()
                .filter(e -> registry.restoreLastReport(e.sourceDeviceId(), e.timestamp(), e.payload()))
                .count();
            log.info("Restored the last report for {} device(s)", restored);
        } catch (RuntimeException e) {
            log.warn("Could not restore last reports; devices show unknown until they report: {}", e.getMessage());
        }
    }
}
