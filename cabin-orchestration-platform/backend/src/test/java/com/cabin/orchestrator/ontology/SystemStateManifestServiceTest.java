package com.cabin.orchestrator.ontology;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.model.DeviceStatus;
import com.cabin.orchestrator.devices.model.DeviceType;
import org.junit.jupiter.api.Test;
import javax.sql.DataSource;
import java.sql.*;
import java.time.Instant;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

class SystemStateManifestServiceTest {
    private final DataSource dataSource = mock(DataSource.class);
    private final DeviceRegistry registry = mock(DeviceRegistry.class);
    private final DeviceCatalogService catalog = new DeviceCatalogService("/nonexistent/catalog.json");
    private final SystemStateManifestService service = new SystemStateManifestService(dataSource, registry, catalog);

    private Connection database() throws Exception {
        Connection connection = mock(Connection.class);
        when(dataSource.getConnection()).thenReturn(connection);
        when(connection.setSavepoint()).thenAnswer(call -> mock(Savepoint.class));
        when(connection.createStatement()).thenAnswer(call -> {
            Statement statement = mock(Statement.class);
            when(statement.executeQuery(anyString())).thenAnswer(query -> {
                ResultSet rows = mock(ResultSet.class);
                when(rows.next()).thenReturn(false);
                return rows;
            });
            return statement;
        });
        when(registry.all()).thenReturn(List.of());
        return connection;
    }
    private DeviceStatus candidate(Instant time) {
        return new DeviceStatus("candidate-a", DeviceType.values()[0], "SECRET NAME", "ONLINE", time,
            Map.of("deviceLifecycle", "CANDIDATE", "enabled", false, "token", "SECRET TOKEN"), "cabin");
    }
    private SystemStateManifestService.Component overlay(SystemStateManifestService.Manifest manifest) {
        return manifest.components().stream().filter(c -> c.name().equals("candidateOverlay")).findFirst().orElseThrow();
    }

    @Test void volatileTimeDoesNotChangeSemanticHashAndSecretsNeverEscape() throws Exception {
        Connection connection = database();
        when(registry.all()).thenReturn(List.of(candidate(Instant.EPOCH)));
        var first = service.capture();
        when(registry.all()).thenReturn(List.of(candidate(Instant.EPOCH.plusSeconds(10))));
        var second = service.capture();
        assertEquals(overlay(first).semanticHash(), overlay(second).semanticHash());
        assertNotEquals(overlay(first).capturedProvenanceHash(), overlay(second).capturedProvenanceHash());
        assertEquals(1, first.candidates().volatileOnly());
        String json = new com.fasterxml.jackson.databind.ObjectMapper().findAndRegisterModules().writeValueAsString(first);
        assertFalse(json.contains("SECRET"));
        assertFalse(json.contains("candidate-a"));
        assertFalse(json.contains("attributes" + "\":"));
        verify(connection, times(2)).setReadOnly(true);
        verify(connection, times(2)).setTransactionIsolation(Connection.TRANSACTION_REPEATABLE_READ);
        verify(connection, times(2)).rollback();
        verify(connection, never()).commit();
    }

    @Test void failedQueryRollsBackToSavepointAndDoesNotPretendEmpty() throws Exception {
        Connection connection = database();
        Statement broken = mock(Statement.class);
        when(broken.executeQuery(anyString())).thenThrow(new SQLException("SECRET database address"));
        Statement healthy = mock(Statement.class);
        when(healthy.executeQuery(anyString())).thenAnswer(call -> mock(ResultSet.class));
        when(connection.createStatement()).thenReturn(broken, healthy);
        var result = service.capture();
        assertEquals("partial", result.capture().completeness());
        assertEquals(List.of("acceptedDevices"), result.capture().failedComponents());
        assertNull(result.components().getFirst().semanticHash());
        assertNull(result.components().getFirst().rowCount());
        assertEquals("available", result.components().get(1).status());
        verify(connection).rollback(any(Savepoint.class));
    }

    @Test void unavailableDatabaseDoesNotCallCandidatesVolatileOnly() throws Exception {
        when(dataSource.getConnection()).thenThrow(new SQLException("offline"));
        when(registry.all()).thenReturn(List.of(candidate(Instant.EPOCH)));
        var result = service.capture();
        assertEquals("unavailable", result.candidates().status());
        assertNull(result.candidates().volatileOnly());
        assertEquals("available", overlay(result).status());
        assertTrue(result.capture().failedComponents().contains("persistedCandidates"));
    }

    @Test void responseRecordsContainOnlyExplicitFieldsAndNoFreeFormTypes() throws Exception {
        database();
        var mapper = new com.fasterxml.jackson.databind.ObjectMapper().findAndRegisterModules();
        var json = mapper.valueToTree(service.capture());
        Set<String> allowed = Set.of("capture", "ontology", "components", "monitoringRevisions", "candidates", "limits",
            "startedAt", "endedAt", "completeness", "failedComponents", "fullProvenanceHash", "d2ProjectionHash",
            "loadedCatalogHash", "sourceKind", "name", "status", "rowCount", "projectionVersion", "semanticHash",
            "capturedProvenanceHash", "location", "revision", "persistedAndPresent", "volatileOnly", "persistedOnly", "unknown",
            "consistency", "historicalReconstruction", "deployedUiBuild", "effectiveFlags", "cloneLineage", "excluded",
            "maxRowsPerComponent", "queryTimeoutSeconds", "maxProjectionCharsPerComponent", "unavailableFields");
        assertFields(json, allowed);
        for (var type : SystemStateManifestService.class.getDeclaredClasses()) {
            if (!java.lang.reflect.Modifier.isPublic(type.getModifiers()) || !type.isRecord()) continue;
            for (var field : type.getRecordComponents()) {
                assertFalse(Map.class.isAssignableFrom(field.getType()));
                assertFalse(com.fasterxml.jackson.databind.JsonNode.class.isAssignableFrom(field.getType()));
                assertNotEquals(Object.class, field.getType());
            }
        }
    }
    private void assertFields(com.fasterxml.jackson.databind.JsonNode node, Set<String> allowed) {
        if (node.isObject()) node.fields().forEachRemaining(field -> {
            assertTrue(allowed.contains(field.getKey()), field.getKey());
            assertFields(field.getValue(), allowed);
        });
        else if (node.isArray()) node.forEach(child -> assertFields(child, allowed));
    }

    @Test void excessiveMemoryCaptureIsUnavailableRatherThanTruncated() throws Exception {
        database();
        when(registry.all()).thenReturn(Collections.nCopies(SystemStateManifestService.MAX_ROWS + 1, candidate(Instant.EPOCH)));
        var result = service.capture();
        assertEquals(List.of("candidateOverlay"), result.capture().failedComponents());
        assertNull(overlay(result).semanticHash());
        assertEquals("unavailable", result.candidates().status());
    }

    @Test void missingCatalogReportsBothFailedProvenanceComponents() throws Exception {
        database();
        var unavailable = new DeviceCatalogService("/nonexistent/catalog.json", new ClassLoader(null) {});
        var result = new SystemStateManifestService(dataSource, registry, unavailable).capture();
        assertEquals("partial", result.capture().completeness());
        assertEquals(List.of("loadedCatalog", "ontologyProvenance"), result.capture().failedComponents());
        assertEquals("unavailable", result.ontology().sourceKind());
        assertNull(result.ontology().loadedCatalogHash());
        assertNull(result.ontology().fullProvenanceHash());
    }

    @Test void completeCaptureStillExplicitlyListsUnimplementedFields() throws Exception {
        database();
        var result = service.capture();
        assertEquals("complete", result.capture().completeness());
        assertEquals("unavailable", result.ontology().d2ProjectionHash());
        assertTrue(result.limits().unavailableFields().contains("ontology.d2ProjectionHash"));
        assertTrue(result.limits().unavailableFields().contains("limits.deployedUiBuild"));
    }

    @Test void failedCaptureLogsSafeDiagnosticsButNotDriverMessages() throws Exception {
        var logger = (ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(SystemStateManifestService.class);
        var appender = new ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent>();
        appender.start();
        logger.addAppender(appender);
        try {
            when(dataSource.getConnection()).thenThrow(new SQLException("SECRET connection password", "08001"));
            when(registry.all()).thenReturn(List.of());
            var result = service.capture();
            assertEquals("partial", result.capture().completeness());
            assertTrue(appender.list.stream().anyMatch(event -> event.getFormattedMessage().contains("exception=SQLException")
                && event.getFormattedMessage().contains("sqlState=08001") && event.getFormattedMessage().contains("databaseSnapshot")));
            assertTrue(appender.list.stream().noneMatch(event -> event.getFormattedMessage().contains("SECRET") || event.getThrowableProxy() != null));
            String json = new com.fasterxml.jackson.databind.ObjectMapper().findAndRegisterModules().writeValueAsString(result);
            assertFalse(json.contains("08001"));
            assertFalse(json.contains("SECRET"));
        } finally {
            logger.detachAppender(appender);
            appender.stop();
        }
    }
}
