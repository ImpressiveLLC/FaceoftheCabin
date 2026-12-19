package com.cabin.orchestrator.devices;

import com.cabin.orchestrator.devices.model.ConfirmationSource;
import com.cabin.orchestrator.devices.model.DeviceReportingRelationship;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Instant;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

@Testcontainers
class JdbcDeviceReportingRelationshipRepositoryIntegrationTest {

    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    private JdbcDeviceReportingRelationshipRepository newRepository() {
        JdbcTemplate jdbc = new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        return new JdbcDeviceReportingRelationshipRepository(jdbc);
    }

    @Test
    void equalOrOlderEmpiricalEvidenceCannotReplaceANewerObservation() {
        var repository = newRepository();
        String id = "room-late";
        Instant time = Instant.parse("2026-01-02T03:04:05Z");
        var empirical = ConfirmationSource.EMPIRICAL_OBSERVATION;
        repository.upsert(new DeviceReportingRelationship(id, "temperature", "temperature", empirical, time));
        repository.setDisplayLabel(id, "temperature", "Room");
        for (Instant stale : List.of(time, time.minusSeconds(1))) {
            repository.upsert(new DeviceReportingRelationship(id, "temperature", "other", empirical, stale));
            var row = repository.findByDevice(id).get(0);
            assertEquals(time, row.confirmedAt());
            assertEquals("temperature", row.measurementType());
            assertEquals("Room", row.displayLabel());
        }
        repository.upsert(new DeviceReportingRelationship(
            id, "temperature", "temperature", ConfirmationSource.VENDOR_SPEC, time.minusSeconds(2)));
        assertEquals(ConfirmationSource.VENDOR_SPEC, repository.findByDevice(id).get(0).confirmationSource());
    }

    @Test
    void vendorBatchIsAtomicAndKeepsManualPriorityAndLabels() {
        var repository = newRepository();
        String id = "z2m-batch";
        Instant now = Instant.now();
        var temperature = new DeviceReportingRelationship(
            id, "temperature", "temperature", ConfirmationSource.VENDOR_SPEC, now);
        var invalid = new DeviceReportingRelationship(id, "humidity", null, ConfirmationSource.VENDOR_SPEC, now);
        assertThrows(org.springframework.dao.DataIntegrityViolationException.class,
            () -> repository.upsertAll(List.of(temperature, invalid)));
        assertTrue(repository.findByDevice(id).isEmpty());

        repository.upsert(new DeviceReportingRelationship(
            id, "humidity", "humidity", ConfirmationSource.MANUAL_OVERRIDE, now));
        repository.setDisplayLabel(id, "humidity", "Room humidity");
        repository.upsertAll(List.of(temperature, new DeviceReportingRelationship(
            id, "humidity", "humidity", ConfirmationSource.VENDOR_SPEC, now)));
        var rows = repository.findByDevice(id);
        assertEquals(2, rows.size());
        assertEquals("humidity", rows.get(0).semanticField());
        assertEquals("Room humidity", rows.get(0).displayLabel());
        assertEquals(ConfirmationSource.MANUAL_OVERRIDE, rows.get(0).confirmationSource());
        assertEquals(ConfirmationSource.VENDOR_SPEC, rows.get(1).confirmationSource());
    }

    @Test
    void upsertPersistsAcrossInstances() {
        JdbcDeviceReportingRelationshipRepository first = newRepository();
        first.upsert(new DeviceReportingRelationship(
            "z2m-temp_kitchen_a", "temperature", "temperature", ConfirmationSource.EMPIRICAL_OBSERVATION, Instant.now()));

        JdbcDeviceReportingRelationshipRepository restarted = newRepository();
        List<DeviceReportingRelationship> found = restarted.findByDevice("z2m-temp_kitchen_a");

        assertEquals(1, found.size());
        assertEquals("temperature", found.get(0).semanticField());
        assertEquals(ConfirmationSource.EMPIRICAL_OBSERVATION, found.get(0).confirmationSource());
    }

    @Test
    void vendorSpecIsNeverDowngradedByALaterEmpiricalObservation() {
        JdbcDeviceReportingRelationshipRepository repository = newRepository();
        repository.upsert(new DeviceReportingRelationship(
            "z2m-temp_kitchen_b", "humidity", "humidity", ConfirmationSource.VENDOR_SPEC, Instant.now()));

        repository.upsert(new DeviceReportingRelationship(
            "z2m-temp_kitchen_b", "humidity", "humidity", ConfirmationSource.EMPIRICAL_OBSERVATION, Instant.now()));

        DeviceReportingRelationship found = repository.findByDevice("z2m-temp_kitchen_b").get(0);
        assertEquals(ConfirmationSource.VENDOR_SPEC, found.confirmationSource(),
            "a stronger claim already on record must survive a weaker later confirmation");
    }

    @Test
    void manualOverrideAlwaysWinsEvenOverVendorSpec() {
        JdbcDeviceReportingRelationshipRepository repository = newRepository();
        repository.upsert(new DeviceReportingRelationship(
            "z2m-temp_kitchen_c", "co2", "co2", ConfirmationSource.VENDOR_SPEC, Instant.now()));

        repository.upsert(new DeviceReportingRelationship(
            "z2m-temp_kitchen_c", "co2", "co2", ConfirmationSource.MANUAL_OVERRIDE, Instant.now()));

        DeviceReportingRelationship found = repository.findByDevice("z2m-temp_kitchen_c").get(0);
        assertEquals(ConfirmationSource.MANUAL_OVERRIDE, found.confirmationSource());
    }

    @Test
    void reconfirmingTheSameSourceRefreshesConfirmedAt() {
        JdbcDeviceReportingRelationshipRepository repository = newRepository();
        Instant firstConfirmed = Instant.now().minusSeconds(600);
        repository.upsert(new DeviceReportingRelationship(
            "z2m-temp_kitchen_d", "temperature", "temperature", ConfirmationSource.EMPIRICAL_OBSERVATION, firstConfirmed));

        Instant secondConfirmed = Instant.now();
        repository.upsert(new DeviceReportingRelationship(
            "z2m-temp_kitchen_d", "temperature", "temperature", ConfirmationSource.EMPIRICAL_OBSERVATION, secondConfirmed));

        DeviceReportingRelationship found = repository.findByDevice("z2m-temp_kitchen_d").get(0);
        assertEquals(secondConfirmed.getEpochSecond(), found.confirmedAt().getEpochSecond(),
            "same-priority reconfirmation must still refresh confirmed_at, not be treated as a downgrade");
    }

    @Test
    void loadAllGroupsByDeviceId() {
        JdbcDeviceReportingRelationshipRepository repository = newRepository();
        repository.upsert(new DeviceReportingRelationship(
            "z2m-multi", "temperature", "temperature", ConfirmationSource.VENDOR_SPEC, Instant.now()));
        repository.upsert(new DeviceReportingRelationship(
            "z2m-multi", "humidity", "humidity", ConfirmationSource.VENDOR_SPEC, Instant.now()));

        var all = repository.loadAll();

        assertEquals(2, all.get("z2m-multi").size());
    }

    // D13 (Service-Level Data Lineage), WSJF bug #4 ────────────────────────

    @Test
    void setDisplayLabelAttachesToAnExistingRowWithoutTouchingOtherColumns() {
        JdbcDeviceReportingRelationshipRepository repository = newRepository();
        Instant confirmedAt = Instant.now();
        repository.upsert(new DeviceReportingRelationship(
            "z2m-temp_kitchen_e", "humidity", "humidity", ConfirmationSource.VENDOR_SPEC, confirmedAt));

        repository.setDisplayLabel("z2m-temp_kitchen_e", "humidity", "Kitchen Humidity");

        DeviceReportingRelationship found = repository.findByDevice("z2m-temp_kitchen_e").get(0);
        assertEquals("Kitchen Humidity", found.displayLabel());
        assertEquals(ConfirmationSource.VENDOR_SPEC, found.confirmationSource());
        assertEquals(confirmedAt.getEpochSecond(), found.confirmedAt().getEpochSecond());
    }

    @Test
    void aBlankDisplayLabelClearsItBackToNull() {
        JdbcDeviceReportingRelationshipRepository repository = newRepository();
        repository.upsert(new DeviceReportingRelationship(
            "z2m-temp_kitchen_f", "temperature", "temperature", ConfirmationSource.VENDOR_SPEC, Instant.now()));
        repository.setDisplayLabel("z2m-temp_kitchen_f", "temperature", "Kitchen Temp");

        repository.setDisplayLabel("z2m-temp_kitchen_f", "temperature", "  ");

        assertNull(repository.findByDevice("z2m-temp_kitchen_f").get(0).displayLabel());
    }

    @Test
    void aRoutineUpsertNeverOverwritesAnAlreadyCuratedDisplayLabel() {
        JdbcDeviceReportingRelationshipRepository repository = newRepository();
        repository.upsert(new DeviceReportingRelationship(
            "z2m-temp_kitchen_g", "humidity", "humidity", ConfirmationSource.VENDOR_SPEC, Instant.now()));
        repository.setDisplayLabel("z2m-temp_kitchen_g", "humidity", "Kitchen Humidity");

        // The routine auto-observation path re-confirming the same field --
        // must never silently clobber the curated label (D13: "set at
        // curation time, never auto-derived").
        repository.upsert(new DeviceReportingRelationship(
            "z2m-temp_kitchen_g", "humidity", "humidity", ConfirmationSource.EMPIRICAL_OBSERVATION, Instant.now()));

        assertEquals("Kitchen Humidity", repository.findByDevice("z2m-temp_kitchen_g").get(0).displayLabel());
    }

    @Test
    void setDisplayLabelOnANonExistentRowIsANoOpNotAFabricatedRow() {
        JdbcDeviceReportingRelationshipRepository repository = newRepository();

        repository.setDisplayLabel("never-confirmed-device", "temperature", "Should Not Exist");

        assertTrue(repository.findByDevice("never-confirmed-device").isEmpty(),
            "a display_label must never create a Service Entity for a measurement that was never actually confirmed reported");
    }
}
