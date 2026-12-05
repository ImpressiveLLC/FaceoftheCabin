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
    static final String VERSION = "w215-v1";
    static final ObjectMapper JSON = new ObjectMapper()
        .enable(com.fasterxml.jackson.databind.DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS);

    private ManifestFingerprint() {}

    static String hash(String component, List<JsonNode> rows) {
        try {
            List<String> sorted = rows.stream().map(ManifestFingerprint::canonical).sorted().toList();
            String input = JSON.writeValueAsString(List.of(VERSION, component, sorted));
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(input.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) { throw new IllegalStateException("Cannot fingerprint projection", e); }
    }

    private static String canonical(JsonNode value) { return normalize(value).toString(); }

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
        if (value.isFloatingPointNumber()) return JSON.getNodeFactory().numberNode(value.decimalValue().stripTrailingZeros());
        return value;
    }
}
