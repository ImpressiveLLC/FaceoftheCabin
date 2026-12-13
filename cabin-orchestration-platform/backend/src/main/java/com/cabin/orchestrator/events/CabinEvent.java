package com.cabin.orchestrator.events;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * Unknown properties are ignored so that a backend from this release on can still read events written by a newer one:
 * EventConsumer drops what it cannot deserialize. {@code provenance} is left out of the JSON when null, so events from
 * producers that do not set it keep their previous shape.
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record CabinEvent(
    String eventId,
    String sourceDeviceId,
    String eventType,
    String severity,
    Instant timestamp,
    Map<String, Object> payload,
    @JsonInclude(JsonInclude.Include.NON_NULL) Provenance provenance
) {
    /**
     * What the adapter itself saw arrive, kept apart from the device's own fields: the payload holds cached values,
     * {@code receivedKeys} holds the non-null keys of the message that produced this event. It says when a key was
     * reported, never when a sensor sampled it. Null means unknown, which includes every event stored before it.
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Provenance(int version, List<String> receivedKeys, boolean retained) {}

    public CabinEvent(String eventId, String sourceDeviceId, String eventType, String severity,
                      Instant timestamp, Map<String, Object> payload) {
        this(eventId, sourceDeviceId, eventType, severity, timestamp, payload, null);
    }
}
