package com.cabin.orchestrator.ontology;

import com.cabin.orchestrator.devices.*;
import com.cabin.orchestrator.devices.model.*;
import com.cabin.orchestrator.devices.monitoring.MonitoringPreferenceService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.*;
import java.time.Instant;
import java.sql.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** Real PostgreSQL projections over the production stores' schemas, synthetic records only. */
@Testcontainers
class SystemStateManifestDatabaseTest {
    @Container static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");
    private JdbcTemplate jdbc;
    private SimpleDriverDataSource dataSource;
    private DeviceRegistry registry;
    private SystemStateManifestService service;

    @BeforeEach void setUp() {
        dataSource = new SimpleDriverDataSource(new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        jdbc = new JdbcTemplate(dataSource);
        var mapper = new ObjectMapper();
        registry = mock(DeviceRegistry.class);
        when(registry.all()).thenReturn(List.of());
        new JdbcDeviceLifecycleStore(jdbc, mapper);
        new JdbcDeviceDiscoveryStore(jdbc, mapper);
        new JdbcDeviceReportingRelationshipRepository(jdbc);
        new JdbcCheckinDeclarationStore(jdbc);
        new MonitoringPreferenceService(jdbc, new DataSourceTransactionManager(dataSource), registry, mapper).init();
        jdbc.execute("TRUNCATE device, device_discovery_result, device_reporting_relationship, device_checkin_declaration, monitoring_card_preference, monitoring_preference_revision");
        service = new SystemStateManifestService(dataSource, registry, new DeviceCatalogService("/nonexistent/catalog.json"));
    }
    private void device(String id, String lifecycle) {
        jdbc.update("INSERT INTO device(device_id,name,type,capabilities,protocol,config) VALUES (?, 'secret name', 'TEMPERATURE_SENSOR', ARRAY['B','A'], 'test', jsonb_build_object('lifecycleState',?::text,'enabled',false,'connectionString','secret connection'))", id, lifecycle);
    }
    private SystemStateManifestService.Component component(SystemStateManifestService.Manifest capture, String name) {
        return capture.components().stream().filter(c -> c.name().equals(name)).findFirst().orElseThrow();
    }
    @Test void realSchemaReadsAreCompleteAndCandidateMembershipIsNotPersistence() {
        device("accepted", "ASSIGNED");
        device("both", "CANDIDATE");
        device("persisted-only", "CANDIDATE");
        device("mismatch", "ASSIGNED");
        when(registry.all()).thenReturn(List.of(candidate("both"), candidate("volatile"), candidate("mismatch")));
        jdbc.update("INSERT INTO monitoring_preference_revision VALUES ('cabin', 7)");
        jdbc.update("INSERT INTO monitoring_card_preference VALUES ('cabin','accepted',true,0,true)");
        jdbc.update("INSERT INTO device_reporting_relationship VALUES ('accepted','temperature','temperature','MANUAL_OVERRIDE',now(),'secret label')");
        jdbc.update("INSERT INTO device_checkin_declaration VALUES ('accepted',10,'secret actor',now())");
        jdbc.update("INSERT INTO device_discovery_result VALUES ('run','accepted',now(),null,'{\"secret\":\"not projected\"}')");
        var capture = service.capture();
        assertEquals("complete", capture.capture().completeness(), capture.capture().failedComponents().toString());
        assertEquals(1, capture.candidates().persistedAndPresent());
        assertEquals(1, capture.candidates().persistedOnly());
        assertEquals(1, capture.candidates().volatileOnly());
        assertEquals(1, capture.candidates().unknown());
        assertEquals(List.of(new SystemStateManifestService.Revision("cabin",7)), capture.monitoringRevisions());
        assertEquals(1, component(capture,"discoveryProposals").rowCount());
        assertEquals(2, component(capture,"acceptedDevices").rowCount());
    }
    private DeviceStatus candidate(String id) {
        return new DeviceStatus(id, DeviceType.values()[0], "secret", "ONLINE", Instant.EPOCH,
            Map.of("deviceLifecycle","CANDIDATE","enabled",false), "cabin");
    }
    @Test void deviceInsertEditDeleteAndSetOrderingAreFingerprintSensitive() {
        var empty = component(service.capture(),"acceptedDevices");
        device("a", "ASSIGNED");
        var first = component(service.capture(),"acceptedDevices");
        assertNotEquals(empty.semanticHash(), first.semanticHash());
        jdbc.update("UPDATE device SET capabilities=ARRAY['A','B']");
        assertEquals(first.semanticHash(), component(service.capture(),"acceptedDevices").semanticHash());
        jdbc.update("UPDATE device SET config=config || '{\"enabled\":true}'::jsonb");
        assertNotEquals(first.semanticHash(), component(service.capture(),"acceptedDevices").semanticHash());
        jdbc.update("DELETE FROM device");
        assertEquals(empty.semanticHash(), component(service.capture(),"acceptedDevices").semanticHash());
    }
    @Test void timestampsDoNotChangeSemanticHashesButValuesDo() {
        jdbc.update("INSERT INTO device_reporting_relationship VALUES ('a','co2','co2','MANUAL_OVERRIDE','2026-01-01T00:00:00Z',null)");
        var first = component(service.capture(),"reportingRelationships");
        jdbc.update("UPDATE device_reporting_relationship SET confirmed_at='2026-01-02T00:00:00Z'");
        var later = component(service.capture(),"reportingRelationships");
        assertEquals(first.semanticHash(), later.semanticHash());
        assertNotEquals(first.capturedProvenanceHash(), later.capturedProvenanceHash());
        jdbc.update("UPDATE device_reporting_relationship SET measurement_type='temperature'");
        assertNotEquals(first.semanticHash(), component(service.capture(),"reportingRelationships").semanticHash());
    }
    @Test void failedComponentDoesNotPoisonRemainingSnapshot() {
        jdbc.execute("DROP TABLE device_reporting_relationship");
        var capture = service.capture();
        assertEquals(List.of("reportingRelationships"), capture.capture().failedComponents());
        assertNull(component(capture,"reportingRelationships").semanticHash());
        assertEquals("available", component(capture,"checkinDeclarations").status());
    }
    @Test void oversizedProjectionIsUnavailableRatherThanTruncated() {
        device("a", "ASSIGNED");
        jdbc.update("UPDATE device SET protocol=repeat('x',?)", SystemStateManifestService.MAX_ROW_CHARS + 1);
        var capture = service.capture();
        assertEquals(List.of("acceptedDevices"), capture.capture().failedComponents());
        assertNull(component(capture,"acceptedDevices").rowCount());
    }

    @Test void discoveryValuesAndAppliedStatusMatterButSetOrderDoesNot() {
        jdbc.update("INSERT INTO device_discovery_result VALUES ('run','a',now(),null,?::jsonb)",
            "{\"matches\":[{\"suggestedType\":\"TEMPERATURE_SENSOR\",\"suggestedCapabilities\":[\"B\",\"A\"],\"suggestedReportedFields\":[\"humidity\",\"temperature\"]}]}");
        var first = component(service.capture(),"discoveryProposals");
        assertEquals("available", first.status());
        jdbc.update("UPDATE device_discovery_result SET result=jsonb_set(result,'{matches,0,suggestedCapabilities}','[\"A\",\"B\"]')");
        assertEquals(first.semanticHash(), component(service.capture(),"discoveryProposals").semanticHash());
        jdbc.update("UPDATE device_discovery_result SET result=jsonb_set(result,'{matches,0,suggestedType}','\"HUMIDITY_SENSOR\"')");
        var edited = component(service.capture(),"discoveryProposals");
        assertNotEquals(first.semanticHash(), edited.semanticHash());
        jdbc.update("UPDATE device_discovery_result SET applied_at=now()");
        assertNotEquals(edited.semanticHash(), component(service.capture(),"discoveryProposals").semanticHash());
    }

    @Test void databaseEnforcesReadOnlyRepeatableSnapshotAcrossComponents() throws Exception {
        device("before", "ASSIGNED");
        AtomicBoolean inspected = new AtomicBoolean();
        try (Connection connection = dataSource.getConnection()) {
            // Delegate to the real PostgreSQL connection, probing it at the first capture SELECT.
            Connection observed = mock(Connection.class, org.mockito.AdditionalAnswers.delegatesTo(connection));
            doAnswer(call -> {
                if (inspected.compareAndSet(false, true)) {
                    try (Statement probe = connection.createStatement()) {
                        try (ResultSet rows = probe.executeQuery("SHOW transaction_isolation")) {
                            assertTrue(rows.next());
                            assertEquals("repeatable read", rows.getString(1));
                        }
                        try (ResultSet rows = probe.executeQuery("SHOW transaction_read_only")) {
                            assertTrue(rows.next());
                            assertEquals("on", rows.getString(1));
                        }
                        try (ResultSet rows = probe.executeQuery("SELECT count(*) FROM device")) {
                            assertTrue(rows.next());
                            assertEquals(1, rows.getInt(1)); // Establish the actual snapshot.
                        }
                    }
                    device("after", "CANDIDATE"); // Separate autocommit connection, after snapshot establishment.
                }
                return connection.createStatement();
            }).when(observed).createStatement();
            var source = mock(javax.sql.DataSource.class);
            when(source.getConnection()).thenReturn(observed);
            var captured = new SystemStateManifestService(source, registry, new DeviceCatalogService("/nonexistent/catalog.json")).capture();
            assertTrue(inspected.get());
            assertEquals("complete", captured.capture().completeness(), captured.capture().failedComponents().toString());
            assertEquals(1, component(captured,"acceptedDevices").rowCount());
            assertEquals(0, component(captured,"persistedCandidates").rowCount(), "later component must share the earlier snapshot");
            assertEquals(2, jdbc.queryForObject("SELECT count(*) FROM device", Integer.class));
            verify(observed, never()).commit();
        }
    }
}
