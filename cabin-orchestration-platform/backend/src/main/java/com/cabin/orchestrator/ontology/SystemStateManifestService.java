package com.cabin.orchestrator.ontology;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.stereotype.Service;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import javax.sql.DataSource;
import java.sql.*;
import java.io.Reader;
import java.time.Instant;
import java.util.*;

/** Bounded capture of explicitly selected facts, not a backup or a reconstruction of the whole system. */
@Service
public class SystemStateManifestService {
    private static final Logger log = LoggerFactory.getLogger(SystemStateManifestService.class);
    static final int MAX_ROWS = 10_000;
    static final int QUERY_SECONDS = 5;
    static final int MAX_ROW_CHARS = 16_384;
    static final int MAX_COMPONENT_CHARS = 2_097_152;
    private final DataSource dataSource;
    private final DeviceRegistry registry;
    private final DeviceCatalogService catalog;

    public SystemStateManifestService(DataSource dataSource, DeviceRegistry registry, DeviceCatalogService catalog) {
        this.dataSource = dataSource;
        this.registry = registry;
        this.catalog = catalog;
    }

    public record Capture(Instant startedAt, Instant endedAt, String completeness, List<String> failedComponents) {}
    public record Ontology(String fullProvenanceHash, String d2ProjectionHash, String loadedCatalogHash, String sourceKind) {}
    public record Component(String name, String sourceKind, String status, Integer rowCount, String projectionVersion,
                            String semanticHash, String capturedProvenanceHash) {}
    public record Revision(String location, long revision) {}
    public record Candidates(String status, Integer persistedAndPresent, Integer volatileOnly, Integer persistedOnly,
                             Integer unknown, String consistency) {}
    public record Limits(String consistency, String historicalReconstruction, String deployedUiBuild,
                         String effectiveFlags, String cloneLineage, List<String> excluded, List<String> unavailableFields, int maxRowsPerComponent,
                         int queryTimeoutSeconds, int maxProjectionCharsPerComponent) {}
    public record Manifest(Capture capture, Ontology ontology, List<Component> components,
                           List<Revision> monitoringRevisions, Candidates candidates, Limits limits) {}
    private record Projection(List<JsonNode> semantic, List<JsonNode> provenance) {}
    private record Query(String name, String sql) {}

    // Only these JSON fields are selected. In particular config/result/attributes are never fetched wholesale.
    private static final String DEVICE = """
        SELECT jsonb_build_object('id', device_id, 'type', type, 'protocol', protocol,
          'capabilities', (SELECT coalesce(jsonb_agg(c ORDER BY c COLLATE "C"), '[]'::jsonb)
                           FROM (SELECT DISTINCT unnest(capabilities) c) caps),
          'lifecycleState', config->'lifecycleState', 'enabled', config->'enabled',
          'location', config->'location', 'configurationAsserted', config->'configurationAsserted',
          'presentKeys', (SELECT coalesce(jsonb_agg(k ORDER BY k COLLATE "C"), '[]'::jsonb)
                          FROM unnest(ARRAY['lifecycleState','enabled','location','configurationAsserted']) k
                          WHERE config ? k)) AS semantic,
          jsonb_build_object('updatedAtEpochSeconds', extract(epoch FROM updated_at)) AS provenance
        FROM device
        """;
    private static final List<Query> QUERIES = List.of(
        new Query("acceptedDevices", DEVICE + " WHERE config->>'lifecycleState' IS DISTINCT FROM 'CANDIDATE'"),
        new Query("persistedCandidates", DEVICE + " WHERE config->>'lifecycleState' = 'CANDIDATE'"),
        new Query("monitoringPreferences", """
            SELECT jsonb_build_object('location', location, 'id', device_id, 'included', included,
              'position', position, 'explicitChoice', explicit_choice) AS semantic, '{}'::jsonb AS provenance
            FROM monitoring_card_preference
            """),
        new Query("monitoringRevisions", """
            SELECT jsonb_build_object('location', location) AS semantic,
              jsonb_build_object('revision', revision) AS provenance FROM monitoring_preference_revision
            """),
        new Query("reportingRelationships", """
            SELECT jsonb_build_object('id', device_id, 'field', semantic_field, 'measurementType', measurement_type,
              'confirmationSource', confirmation_source, 'displayLabel', display_label) AS semantic,
              jsonb_build_object('confirmedAtEpochSeconds', extract(epoch FROM confirmed_at)) AS provenance
            FROM device_reporting_relationship
            """),
        new Query("checkinDeclarations", """
            SELECT jsonb_build_object('id', device_id, 'minutes', minutes) AS semantic,
              jsonb_build_object('setAtEpochSeconds', extract(epoch FROM set_at)) AS provenance
            FROM device_checkin_declaration
            """),
        new Query("discoveryProposals", """
            SELECT jsonb_build_object('runId', run_id, 'id', device_id, 'applied', applied_at IS NOT NULL,
              'matchesPresent', result ? 'matches',
              'matches', (SELECT coalesce(jsonb_agg(projection ORDER BY projection::text COLLATE "C"), '[]'::jsonb)
                FROM (SELECT jsonb_build_object('type', m->'suggestedType', 'confidence', m->'confidence',
                  'capabilities', CASE WHEN jsonb_typeof(m->'suggestedCapabilities') = 'array' THEN
                    (SELECT coalesce(jsonb_agg(v ORDER BY v::text COLLATE "C"), '[]'::jsonb)
                     FROM (SELECT DISTINCT v FROM jsonb_array_elements(m->'suggestedCapabilities') v) valueset)
                    ELSE m->'suggestedCapabilities' END,
                  'reportedFields', CASE WHEN jsonb_typeof(m->'suggestedReportedFields') = 'array' THEN
                    (SELECT coalesce(jsonb_agg(v ORDER BY v::text COLLATE "C"), '[]'::jsonb)
                     FROM (SELECT DISTINCT v FROM jsonb_array_elements(m->'suggestedReportedFields') v) valueset)
                    ELSE m->'suggestedReportedFields' END,
                  'reportedFieldsSource', m->'suggestedReportedFieldsSource',
                  'presentKeys', (SELECT coalesce(jsonb_agg(k ORDER BY k COLLATE "C"), '[]'::jsonb)
                    FROM unnest(ARRAY['suggestedType','confidence','suggestedCapabilities','suggestedReportedFields','suggestedReportedFieldsSource']) k
                    WHERE m ? k)) AS projection
                FROM jsonb_array_elements(coalesce(result->'matches', '[]'::jsonb)) m) projected)) AS semantic,
              jsonb_build_object('requestedAtEpochSeconds', extract(epoch FROM requested_at),
                'appliedAtEpochSeconds', extract(epoch FROM applied_at)) AS provenance FROM device_discovery_result
            """));

    public Manifest capture() {
        Instant start = Instant.now();
        Map<String, Projection> projections = new LinkedHashMap<>();
        List<String> failed = new ArrayList<>();
        // One database snapshot. Savepoints let an unavailable table fail without poisoning other reads.
        try (Connection connection = dataSource.getConnection()) {
            connection.setReadOnly(true);
            connection.setTransactionIsolation(Connection.TRANSACTION_REPEATABLE_READ);
            connection.setAutoCommit(false);
            try {
                for (Query query : QUERIES) {
                    Savepoint savepoint = connection.setSavepoint();
                    try {
                        projections.put(query.name(), read(connection, query.sql()));
                        connection.releaseSavepoint(savepoint);
                    } catch (Exception e) {
                        logFailure(query.name(), e);
                        projections.remove(query.name());
                        failed.add(query.name());
                        connection.rollback(savepoint);
                    }
                }
            } finally { connection.rollback(); }
        } catch (Exception e) {
            logFailure("databaseSnapshot", e);
            // Transaction/setup/connection failure means its snapshot cannot be attested.
            projections.clear();
            failed.clear();
            QUERIES.forEach(query -> failed.add(query.name()));
        }

        Set<String> present = new HashSet<>();
        Set<String> memoryCandidates = new HashSet<>();
        Set<String> unknown = new HashSet<>();
        try {
            var statuses = registry.all();
            if (statuses.size() > MAX_ROWS) throw new IllegalStateException("Capture limit");
            List<JsonNode> semantic = new ArrayList<>(), provenance = new ArrayList<>();
            int chars = 0;
            for (var status : statuses) {
                present.add(status.deviceId());
                Object state = status.attributes().get("deviceLifecycle");
                if (!(state instanceof String value) || Arrays.stream(com.cabin.orchestrator.devices.model.DeviceLifecycleState.values())
                        .noneMatch(lifecycle -> lifecycle.name().equals(value))) { unknown.add(status.deviceId()); continue; }
                if (!"CANDIDATE".equals(state)) continue;
                memoryCandidates.add(status.deviceId());
                ObjectNode row = ManifestFingerprint.JSON.createObjectNode();
                row.put("id", status.deviceId());
                row.put("type", status.type() == null ? null : status.type().name());
                row.put("location", status.location());
                Object enabled = status.attributes().get("enabled");
                if (enabled instanceof Boolean enabledValue) row.put("enabled", enabledValue);
                semantic.add(row);
                ObjectNode captured = row.deepCopy();
                captured.put("lastSeen", status.lastSeen() == null ? null : status.lastSeen().toString());
                int rowChars = captured.toString().length();
                chars += rowChars + row.toString().length();
                if (rowChars > MAX_ROW_CHARS || chars > MAX_COMPONENT_CHARS) throw new IllegalStateException("Capture limit");
                provenance.add(captured);
            }
            projections.put("candidateOverlay", new Projection(semantic, provenance));
        } catch (RuntimeException e) {
            logFailure("candidateOverlay", e);
            failed.add("candidateOverlay");
        }

        List<Component> components = new ArrayList<>();
        for (Query query : QUERIES) components.add(component(query.name(), "postgres", projections.get(query.name())));
        components.add(component("candidateOverlay", "volatile", projections.get("candidateOverlay")));
        List<Revision> revisions = new ArrayList<>();
        Projection revisionRows = projections.get("monitoringRevisions");
        if (revisionRows != null) {
            revisionRows.provenance().forEach(row -> revisions.add(new Revision(row.path("location").asText(), row.path("revision").asLong())));
            revisions.sort(Comparator.comparing(Revision::location));
        }
        Candidates candidates;
        Projection persisted = projections.get("persistedCandidates");
        if (persisted == null || !projections.containsKey("acceptedDevices") || !projections.containsKey("candidateOverlay")) {
            candidates = new Candidates("unavailable", null, null, null, null, "unproven");
        } else {
            Set<String> persistedIds = new HashSet<>();
            persisted.semantic().forEach(row -> persistedIds.add(row.path("id").asText()));
            Set<String> acceptedIds = new HashSet<>();
            projections.get("acceptedDevices").semantic().forEach(row -> acceptedIds.add(row.path("id").asText()));
            persistedIds.stream().filter(present::contains).filter(id -> !memoryCandidates.contains(id)).forEach(unknown::add);
            memoryCandidates.stream().filter(acceptedIds::contains).forEach(unknown::add);
            int both = (int) persistedIds.stream().filter(memoryCandidates::contains).count();
            int persistedOnly = (int) persistedIds.stream().filter(id -> !present.contains(id)).count();
            int volatileOnly = (int) memoryCandidates.stream().filter(id -> !persistedIds.contains(id) && !acceptedIds.contains(id)).count();
            candidates = new Candidates("available", both, volatileOnly, persistedOnly, unknown.size(), "unproven");
        }
        if (catalog.catalogHash().isEmpty()) failed.add("loadedCatalog");
        if (catalog.ontologyProvenanceHash().isEmpty()) failed.add("ontologyProvenance");
        return new Manifest(new Capture(start, Instant.now(), failed.isEmpty() ? "complete" : "partial", List.copyOf(failed)),
            new Ontology(catalog.ontologyProvenanceHash().orElse(null), "unavailable", catalog.catalogHash().orElse(null),
                "image".equals(catalog.source()) ? "classpath" : catalog.source()), List.copyOf(components), List.copyOf(revisions), candidates,
            new Limits("unproven: database snapshot and memory capture are separate", "unavailable", "unknown", "unknown", "unknown",
                List.of("workflows", "discovery names, summaries, guides and sources", "connection strings", "raw config and attributes", "telemetry",
                    "device names and actor identities", "D2 projection"),
                List.of("ontology.d2ProjectionHash", "limits.historicalReconstruction", "limits.deployedUiBuild",
                    "limits.effectiveFlags", "limits.cloneLineage"), MAX_ROWS, QUERY_SECONDS, MAX_COMPONENT_CHARS));
    }

    // Driver/parser messages and stack traces can contain connection details or projected values.
    // Keep useful server-side classification without copying those messages into logs or responses.
    private static void logFailure(String component, Exception failure) {
        String sqlState = failure instanceof SQLException sql && sql.getSQLState() != null
            && sql.getSQLState().matches("[0-9A-Z]{5}") ? sql.getSQLState() : "unavailable";
        String reason = failure instanceof SQLException ? "database read failed"
            : failure instanceof IllegalStateException && "Capture limit".equals(failure.getMessage()) ? "capture limit exceeded"
            : failure instanceof com.fasterxml.jackson.core.JsonProcessingException ? "invalid projected JSON" : "capture failed";
        log.warn("State manifest component unavailable: component={}, exception={}, sqlState={}, reason={}",
            component, failure.getClass().getSimpleName(), sqlState, reason);
    }

    private static Projection read(Connection connection, String sql) throws Exception {
        List<JsonNode> semantic = new ArrayList<>(), provenance = new ArrayList<>();
        try (Statement statement = connection.createStatement()) {
            statement.setQueryTimeout(QUERY_SECONDS);
            statement.setMaxRows(MAX_ROWS + 1);
            try (ResultSet rows = statement.executeQuery(sql)) {
                int chars = 0;
                while (rows.next()) {
                    if (semantic.size() == MAX_ROWS) throw new IllegalStateException("Capture limit");
                    String semanticJson = boundedJson(rows, "semantic");
                    String provenanceJson = boundedJson(rows, "provenance");
                    chars += semanticJson.length() + provenanceJson.length();
                    if (chars > MAX_COMPONENT_CHARS) throw new IllegalStateException("Capture limit");
                    ObjectNode row = (ObjectNode) ManifestFingerprint.JSON.readTree(semanticJson);
                    ObjectNode captured = row.deepCopy();
                    captured.setAll((ObjectNode) ManifestFingerprint.JSON.readTree(provenanceJson));
                    semantic.add(row);
                    provenance.add(captured);
                }
            }
        }
        return new Projection(semantic, provenance);
    }

    private static String boundedJson(ResultSet rows, String column) throws Exception {
        try (Reader reader = rows.getCharacterStream(column)) {
            char[] buffer = new char[MAX_ROW_CHARS + 1];
            int count = 0, read;
            while (count < buffer.length && (read = reader.read(buffer, count, buffer.length - count)) != -1) count += read;
            if (count > MAX_ROW_CHARS) throw new IllegalStateException("Capture limit");
            return new String(buffer, 0, count);
        }
    }

    private static Component component(String name, String source, Projection rows) {
        return rows == null ? new Component(name, source, "unavailable", null, ManifestFingerprint.VERSION, null, null)
            : new Component(name, source, "available", rows.semantic().size(), ManifestFingerprint.VERSION,
                ManifestFingerprint.hash(name, rows.semantic()), ManifestFingerprint.hash(name, rows.provenance()));
    }
}
