package com.cabin.orchestrator.devices.model;

import com.fasterxml.jackson.annotation.JsonIgnore;

import java.time.Instant;
import java.util.Map;
import java.util.Objects;

/**
 * Runtime state of a registered device — updated on every telemetry/state message.
 */
public record DeviceStatus(
    String deviceId,
    DeviceType type,
    String name,
    String state,           // ONLINE, OFFLINE, ALARM, UNKNOWN
    Instant lastSeen,
    Map<String, Object> attributes,  // metric bag: psi, temp_f, locked, motion, etc.
    String location,       // "cabin" | "home" | null for auto-discovered
    // Internal HA entity report evidence only. Never a measurement timestamp or a check-in.
    @JsonIgnore HaEntityReport haEntityReport
) {
    // A null timestamp still carries the request order so a delayed response cannot fill the gap.
    public record HaEntityReport(String entityId, Instant reportedAt, long poll) {
        public HaEntityReport unknown() {
            return reportedAt == null ? this : new HaEntityReport(entityId, null, poll);
        }
    }

    // A status may have been assembled before a reconfiguration. A shared device ID alone
    // cannot establish that the report belongs to the current HA entity.
    public HaEntityReport reportFor(DeviceDescriptor descriptor) {
        return haEntityReport != null && descriptor != null && "ha_rest".equals(descriptor.protocolAdapter())
            && Objects.equals(location, descriptor.location())
            && haEntityReport.entityId().equals(descriptor.connectionString()) ? haEntityReport : null;
    }

    public Instant haLastReportedAt() {
        return haEntityReport == null ? null : haEntityReport.reportedAt();
    }

    public DeviceStatus(String deviceId, DeviceType type, String name, String state, Instant lastSeen,
                        Map<String, Object> attributes, String location) {
        this(deviceId, type, name, state, lastSeen, attributes, location, null);
    }
}
