package com.cabin.orchestrator.events;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.JsonDeserializer;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;

import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Unknown properties are ignored so that this backend can still read events written by a newer one: EventConsumer drops
 * what it cannot deserialize, so the reader has to be released before any writer of a new field. {@code provenance} is
 * left out of the JSON when null, so events from producers that do not set it keep their previous shape.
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
    @JsonDeserialize(using = ProvenanceReader.class)
    public record Provenance(int version, List<String> receivedKeys, boolean retained) {}

    /**
     * Reads provenance only when every field has its exact JSON type. Jackson would otherwise turn an absent, null or
     * textual {@code retained} into {@code false}, promoting unknown metadata to evidence of a live report. Anything
     * else is unknown provenance, never a reason to lose the event. Unknown extra fields are ignored.
     */
    static final class ProvenanceReader extends JsonDeserializer<Provenance> {
        @Override
        public Provenance deserialize(JsonParser parser, DeserializationContext context) throws IOException {
            JsonNode node = parser.readValueAsTree();
            JsonNode version = node.path("version");
            JsonNode keys = node.path("receivedKeys");
            JsonNode retained = node.path("retained");
            if (!version.isIntegralNumber() || !version.canConvertToInt() || !keys.isArray() || !retained.isBoolean()) {
                return null;
            }
            List<String> received = new ArrayList<>();
            for (JsonNode key : keys) {
                if (!key.isTextual()) return null;
                received.add(key.textValue());
            }
            return new Provenance(version.intValue(), List.copyOf(received), retained.booleanValue());
        }
    }

    public CabinEvent(String eventId, String sourceDeviceId, String eventType, String severity,
                      Instant timestamp, Map<String, Object> payload) {
        this(eventId, sourceDeviceId, eventType, severity, timestamp, payload, null);
    }
}
