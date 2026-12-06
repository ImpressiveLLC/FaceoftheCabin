package com.cabin.orchestrator.ontology;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;

/** Internal projection hashing only. Input rows never leave the service. Arrays must be explicitly ordered by callers. */
final class ManifestFingerprint {
    static final String VERSION = "w215-v2";
    static final ObjectMapper JSON = new ObjectMapper()
        .enable(com.fasterxml.jackson.databind.DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
        .enable(com.fasterxml.jackson.core.JsonGenerator.Feature.WRITE_BIGDECIMAL_AS_PLAIN);

    private ManifestFingerprint() {}

    static String hash(String component, List<JsonNode> rows) {
        try {
            List<String> sorted = new ArrayList<>();
            for (JsonNode row : rows) sorted.add(JSON.writeValueAsString(normalize(row)));
            Collections.sort(sorted);
            String input = JSON.writeValueAsString(List.of(VERSION, component, sorted));
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(input.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) { throw new IllegalStateException("Cannot fingerprint projection", e); }
    }

    private static JsonNode normalize(JsonNode value) {
        if (value.isObject()) {
            ObjectNode out = JSON.createObjectNode();
            TreeSet<String> keys = new TreeSet<>();
            value.fieldNames().forEachRemaining(keys::add);
            keys.forEach(key -> out.set(key, normalize(value.get(key))));
            return out;
        }
        if (value.isArray()) {
            ArrayNode out = JSON.createArrayNode();
            value.forEach(item -> out.add(normalize(item)));
            return out;
        }
        // Current numeric inputs come from PostgreSQL projections; the memory overlay has no numbers.
        // A future non-jsonb source must bound precision and scale before plain serialization: a short exponent
        // can expand substantially, so an input-character limit alone is not a canonical-output size bound.
        if (value.isNumber()) return JSON.getNodeFactory().numberNode(value.decimalValue().stripTrailingZeros());
        return value;
    }
}
