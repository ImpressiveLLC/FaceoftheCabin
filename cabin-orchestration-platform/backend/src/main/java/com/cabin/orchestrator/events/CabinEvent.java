package com.cabin.orchestrator.events;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.time.Instant;
import java.util.Map;

/**
 * Unknown properties are ignored so that this backend can still read events written by a newer one: EventConsumer drops
 * what it cannot deserialize, so the reader has to be released before any writer of a new field.
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record CabinEvent(
    String eventId,
    String sourceDeviceId,
    String eventType,
    String severity,
    Instant timestamp,
    Map<String, Object> payload
) {}
