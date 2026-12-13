package com.cabin.orchestrator.events;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** The Kafka message across versions. The mapper is configured as EventPublisher and EventConsumer configure theirs. */
class CabinEventWireCompatibilityTest {

    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();

    private static final String LEGACY = """
        {"eventId":"id","sourceDeviceId":"sensor","eventType":"TELEMETRY","severity":"INFO",
         "timestamp":"2026-12-01T12:00:00Z","payload":{"humidity":45}}""";

    @Test
    void aLegacyMessageIsReadAndWrittenWithTheSameFields() throws Exception {
        CabinEvent event = mapper.readValue(LEGACY, CabinEvent.class);

        assertThat(event).isEqualTo(new CabinEvent("id", "sensor", "TELEMETRY", "INFO",
            Instant.parse("2026-12-01T12:00:00Z"), Map.of("humidity", 45)));
        assertThat(mapper.readTree(mapper.writeValueAsString(event)).fieldNames()).toIterable()
            .containsExactlyInAnyOrder("eventId", "sourceDeviceId", "eventType", "severity", "timestamp", "payload");
    }

    @Test
    void aMessageWithFieldsFromANewerWriterKeepsEverythingThisReaderKnows() throws Exception {
        String newer = LEGACY.substring(0, LEGACY.lastIndexOf('}'))
            + ",\"provenance\":{\"version\":1,\"receivedKeys\":[\"humidity\"],\"retained\":false},\"later\":[1]}";

        CabinEvent event = mapper.readValue(newer, CabinEvent.class);

        assertThat(event).usingRecursiveComparison().ignoringFields("provenance")
            .isEqualTo(mapper.readValue(LEGACY, CabinEvent.class));
        assertThat(event.provenance())
            .isEqualTo(new CabinEvent.Provenance(1, java.util.List.of("humidity"), false));
    }
}
