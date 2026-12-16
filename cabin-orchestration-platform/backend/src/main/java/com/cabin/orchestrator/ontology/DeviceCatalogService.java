package com.cabin.orchestrator.ontology;

import com.cabin.orchestrator.devices.model.DeviceType;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.util.Collections;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Shared catalog for assignment shadow reads (W-161) and check-in defaults (W-163).
 *
 * <p>Loads docs/ontology/device-catalog.json once at startup: the docs mount first ({@code cabin.catalog.path}), then
 * the byte-identical copy the generator writes onto the classpath (the image copy), so a host without the mount still
 * has a catalog. If neither is readable the source is {@code unavailable} and every device read says so; the health
 * monitor retains its built-in windows.
 *
 * <p>{@link #shadow(DeviceType)} answers which catalog entry a device's assigned type corresponds to. The match is by
 * the type the existing {@code inferType} sites already assigned ({@code matchedBy = "assigned_type"}): the catalog's
 * match rules are reviewed fixtures that the parity test runs against the real methods, not executable predicates, so
 * this slice cannot classify a device independently of {@code inferType}. It records the disagreements it can see
 * honestly (no catalog entry for the type, an ontology-only entry, no catalog loaded). Independent rule evaluation is a
 * separate, named follow-up, not claimed here.
 */
@Service
public class DeviceCatalogService {

    private static final Logger log = LoggerFactory.getLogger(DeviceCatalogService.class);
    static final String CLASSPATH_COPY = "ontology/device-catalog.json";
    public static final String MATCHED_BY_ASSIGNED_TYPE = "assigned_type";

    public enum Disagreement { CATALOG_UNAVAILABLE, NO_CATALOG_ENTRY, ONTOLOGY_ONLY_ENTRY }

    /** What one device read carries. {@code ontologyTypeId} is null whenever {@code disagreement} is set. */
    public record ShadowMatch(String ontologyTypeId, String matchedBy, String ontologyContentHash,
                              Disagreement disagreement) {}

    private final String source;
    private final String catalogHash;
    private final String loadedBytesSha256;
    private final String ontologyProvenanceHash;
    private final Map<String, JsonNode> entries;
    private final Set<String> logged = ConcurrentHashMap.newKeySet();
    // S3b: the catalog's own match rules, evaluated independently of inferType (null when the rule set is unusable).
    private final CatalogRuleEvaluator evaluator;
    private final String evaluatorProblem;
    private final Map<String, RuleObservation> observations = new ConcurrentHashMap<>();
    private static final ObjectMapper CANONICAL = new ObjectMapper()
        .configure(com.fasterxml.jackson.databind.SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS, true);

    /** S3b: what the catalog's rules said about one device's classifier input, beside what inferType said about the
     *  SAME input. Only a hash of the input is kept; no raw names or values. */
    public record RuleObservation(String status, String ruleId, DeviceType ruleType, DeviceType inferredType,
                                  boolean independent, boolean workaround, String inputSha256, Instant capturedAt,
                                  String catalogHash) {
        public static final String EVALUATED = "EVALUATED";
        public static final String UNAVAILABLE = "RULE_EVALUATION_UNAVAILABLE";
    }

    @Autowired
    public DeviceCatalogService(@Value("${cabin.catalog.path:/app/docs/ontology/device-catalog.json}") String mountPath) {
        this(mountPath, DeviceCatalogService.class.getClassLoader());
    }

    DeviceCatalogService(String mountPath, ClassLoader classLoader) {
        ObjectMapper mapper = new ObjectMapper();
        JsonNode catalog = null;
        String from = "unavailable";
        byte[] read = null;
        byte[] loadedBytes = null;
        Path mount = mountPath == null || mountPath.isBlank() ? null : Path.of(mountPath);
        if (mount != null && Files.isReadable(mount)) {
            try {
                read = Files.readAllBytes(mount);
                catalog = usable(mapper.readTree(read), "mount " + mount);
            } catch (IOException | RuntimeException e) {
                log.warn("Device catalog at {} is unreadable ({}); trying the image copy", mount, e.toString());
            }
            if (catalog != null) {
                from = "mount";
                loadedBytes = read;
            }
        }
        if (catalog == null) {
            try (InputStream in = classLoader.getResourceAsStream(CLASSPATH_COPY)) {
                if (in != null) {
                    read = in.readAllBytes();
                    catalog = usable(mapper.readTree(read), "image copy " + CLASSPATH_COPY);
                }
            } catch (IOException | RuntimeException e) {
                log.warn("Device catalog image copy is unreadable ({})", e.toString());
            }
            if (catalog != null) {
                from = "image";
                loadedBytes = read;
            }
        }
        Map<String, JsonNode> byId = new LinkedHashMap<>();
        String hash = null;
        if (catalog != null) {
            catalog.path("entries").forEach(entry -> byId.put(entry.path("id").asText(), entry));
            hash = catalog.path("catalog_hash").asText();
        }
        this.source = from;
        this.loadedBytesSha256 = loadedBytes == null ? null : sha256(loadedBytes);
        this.catalogHash = hash;
        String provenance = catalog == null ? "" : catalog.path("generated_from").path("ontology_sha256").asText("");
        this.ontologyProvenanceHash = provenance.matches("[0-9a-f]{64}") ? provenance : null;
        this.entries = Collections.unmodifiableMap(byId);
        CatalogRuleEvaluator loaded = null;
        String problem = catalog == null ? "no catalog loaded" : null;
        if (catalog != null) {
            try {
                loaded = CatalogRuleEvaluator.load(catalog.get("match_rules"));
            } catch (CatalogRuleEvaluator.InvalidRules e) {
                problem = e.getMessage();
                log.warn("Device catalog match rules are unusable ({}); rule shadow reports RULE_EVALUATION_UNAVAILABLE", problem);
            }
        }
        this.evaluator = loaded;
        this.evaluatorProblem = problem;
        log.info("Device catalog shadow read: source={}, entries={}, hash={}", source, entries.size(),
            hash == null ? "none" : hash.substring(0, Math.min(12, hash.length())));
        // Release identity (R1b): the hash of the bytes this process parsed, not a field read from them. One line per
        // start; scripts/ontology/verify_release.py reads it, so change both together.
        log.info("Catalog loaded identity: source={} bytes_sha256={}", source,
            loadedBytesSha256 == null ? "none" : loadedBytesSha256);
    }

    private static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * A candidate is usable only with a non-empty catalog_hash and an entries array; anything else (an empty object, a
     * JSON null, a wrong shape) is rejected with a log line naming it, so the next candidate is tried.
     */
    private static JsonNode usable(JsonNode candidate, String label) {
        if (candidate != null && candidate.path("entries").isArray() && candidate.path("catalog_hash").isTextual()
                && !candidate.path("catalog_hash").asText().isBlank()) {
            return candidate;
        }
        log.warn("Device catalog {} has the wrong shape (needs catalog_hash and entries); rejected", label);
        return null;
    }

    public enum CheckinCase {
        NON_ZIGBEE("non_zigbee"), ZIGBEE_MAINS("zigbee_mains"), ZIGBEE_BATTERY("zigbee_battery");

        private final String key;
        CheckinCase(String key) { this.key = key; }
    }

    /** Read only the assigned type and selected case. Never coerce strings, fractions or oversized integers. */
    public Optional<Duration> checkinWindow(DeviceType type, CheckinCase selected) {
        if (type == null || selected == null) return Optional.empty();
        JsonNode entry = entries.get(type.name());
        if (entry == null || !"enum".equals(entry.path("status").asText())) return Optional.empty();
        JsonNode value = entry.path("checkin_minutes").path(selected.key);
        if (!value.isIntegralNumber() || !value.canConvertToLong()) return Optional.empty();
        long minutes = value.longValue();
        if (minutes <= 0 || minutes > Long.MAX_VALUE / 60) return Optional.empty();
        return Optional.of(Duration.ofMinutes(minutes));
    }

    /** {@code mount}, {@code image} or {@code unavailable}. */
    public String source() { return source; }
    public Optional<String> loadedBytesSha256() { return Optional.ofNullable(loadedBytesSha256); }

    public Optional<String> catalogHash() { return Optional.ofNullable(catalogHash); }
    public Optional<String> ontologyProvenanceHash() { return Optional.ofNullable(ontologyProvenanceHash); }

    public int entryCount() { return entries.size(); }

    public ShadowMatch shadow(DeviceType type) {
        if (catalogHash == null) return new ShadowMatch(null, null, null, Disagreement.CATALOG_UNAVAILABLE);
        JsonNode entry = type == null ? null : entries.get(type.name());
        if (entry == null) return new ShadowMatch(null, MATCHED_BY_ASSIGNED_TYPE, null, Disagreement.NO_CATALOG_ENTRY);
        if (!"enum".equals(entry.path("status").asText())) {
            return new ShadowMatch(null, MATCHED_BY_ASSIGNED_TYPE, null, Disagreement.ONTOLOGY_ONLY_ENTRY);
        }
        String ontologyHash = entry.path("stamp").path("ontology_content_hash").asText(null);
        return new ShadowMatch(entry.path("id").asText(), MATCHED_BY_ASSIGNED_TYPE, ontologyHash, null);
    }

    /** Null when the rule set is usable, otherwise why not. */
    public String evaluatorProblem() { return evaluatorProblem; }

    /**
     * S3b: evaluates the catalog's rules on the same classifier input inferType just saw and records the result for
     * DEVICE_ID. Observation only: it changes no type, registration or telemetry, and it never throws; a failure is
     * recorded as RULE_EVALUATION_UNAVAILABLE. HASH_INPUT is what the classifier read (hashed, never stored).
     */
    public void observe(String deviceId, CatalogRuleEvaluator.SiteInput input, DeviceType inferred, Object hashInput) {
        try {
            if (deviceId == null) return;
            String inputHash = sha256(CANONICAL.writeValueAsString(Map.of("site", input.site(), "input", hashInput)));
            if (evaluator == null) {
                observations.put(deviceId, new RuleObservation(RuleObservation.UNAVAILABLE, null, null, inferred,
                    false, false, inputHash, Instant.now(), catalogHash));
                return;
            }
            CatalogRuleEvaluator.Match match = evaluator.evaluate(input);
            observations.put(deviceId, new RuleObservation(RuleObservation.EVALUATED, match.ruleId(), match.type(),
                inferred, true, match.workaround(), inputHash, Instant.now(), catalogHash));
        } catch (RuntimeException | com.fasterxml.jackson.core.JsonProcessingException e) {
            observations.put(deviceId, new RuleObservation(RuleObservation.UNAVAILABLE, null, null, inferred, false,
                false, null, Instant.now(), catalogHash));
            if (logged.add(deviceId + "|rule-eval")) {
                log.warn("Device catalog rule shadow could not evaluate device={} ({})", deviceId, e.toString());
            }
        }
    }

    public Optional<RuleObservation> observation(String deviceId) {
        return Optional.ofNullable(observations.get(deviceId));
    }

    private static String sha256(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Logs a disagreement once per device and reason, so a read-heavy page cannot flood the log. */
    public void logDisagreement(String deviceId, DeviceType type, Disagreement disagreement) {
        if (disagreement == null || !logged.add(deviceId + "|" + disagreement)) return;
        log.warn("Device catalog shadow disagreement: device={} assignedType={} reason={}", deviceId, type, disagreement);
    }
}
