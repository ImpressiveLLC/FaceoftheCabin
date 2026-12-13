package com.cabin.orchestrator.events;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** The Kafka message across versions. The mapper is configured as EventPublisher and EventConsumer configure theirs. */
class CabinEventProvenanceJsonTest {

    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final Instant at = Instant.parse("2026-12-01T12:00:00Z");

    @Test
    void anEventWithoutProvenanceKeepsThePreviousShape() throws Exception {
        String json = mapper.writeValueAsString(new CabinEvent("id", "sensor", "TELEMETRY", "INFO", at, Map.of()));
        assertThat(mapper.readTree(json).has("provenance")).isFalse();
    }

    @Test
    void anOlderMessageReadsAsUnknownProvenance() throws Exception {
        CabinEvent event = mapper.readValue("""
            {"eventId":"id","sourceDeviceId":"sensor","eventType":"TELEMETRY","severity":"INFO",
             "timestamp":"2026-12-01T12:00:00Z","payload":{"humidity":45}}""", CabinEvent.class);
        assertThat(event.provenance()).isNull();
        assertThat(event.payload()).containsEntry("humidity", 45);
    }

    @Test
    void provenanceSurvivesTheTrip() throws Exception {
        var provenance = new CabinEvent.Provenance(1, List.of("humidity"), false);
        CabinEvent sent = new CabinEvent("id", "sensor", "TELEMETRY", "INFO", at, Map.of("humidity", 45), provenance);
        assertThat(mapper.readValue(mapper.writeValueAsString(sent), CabinEvent.class)).isEqualTo(sent);
    }

    @Test
    void aMessageFromANewerWriterIsStillRead() throws Exception {
        CabinEvent event = mapper.readValue("""
            {"eventId":"id","sourceDeviceId":"sensor","eventType":"TELEMETRY","severity":"INFO",
             "timestamp":"2026-12-01T12:00:00Z","payload":{},"later":1,
             "provenance":{"version":2,"receivedKeys":["humidity"],"retained":false,"later":2}}""", CabinEvent.class);
        assertThat(event.provenance().version()).isEqualTo(2);
    }
}
