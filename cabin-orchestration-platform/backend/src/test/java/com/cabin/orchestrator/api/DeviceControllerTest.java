package com.cabin.orchestrator.api;

import com.cabin.orchestrator.devices.DeviceHealthMonitor;
import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.JdbcDeviceLifecycleVocabularyStore;
import com.cabin.orchestrator.devices.display.DeviceDisplayConfigService;
import com.cabin.orchestrator.devices.model.DeviceCapability;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceLifecycleAction;
import com.cabin.orchestrator.devices.model.DeviceType;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Focused on removeDevice() only -- confirmed 2026-09-02 this endpoint had
 * been doing a real DELETE FROM device against the user's actual original
 * intent (mute + retain, not destroy). No broader DeviceController test
 * file exists yet; scoped narrowly here rather than attempting full
 * coverage of every endpoint as part of this specific fix.
 */
@Testcontainers
class DeviceControllerTest {

    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    private DeviceController newController(DeviceRegistry registry) {
        JdbcTemplate jdbc = new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        // z2mAdapter is only dereferenced from checkHealth()'s tryActiveRecovery(),
        // never triggered by refreshAfterConfigurationChange() (the only
        // DeviceHealthMonitor method removeDevice() calls) -- null is safe.
        DeviceHealthMonitor healthMonitor = new DeviceHealthMonitor(registry, null);
        return new DeviceController(registry, null, null, healthMonitor,
            new DeviceDisplayConfigService(null), new JdbcDeviceLifecycleVocabularyStore(jdbc),
            new com.cabin.orchestrator.devices.JdbcDeviceReportingRelationshipRepository(jdbc),
            new com.cabin.orchestrator.devices.JdbcDeviceRepository(jdbc));
    }

    private DeviceRegistry registryWithAssignedDevice(String deviceId) {
        DeviceRegistry registry = new DeviceRegistry(List.of());
        registry.registerCandidate(new DeviceDescriptor(
            deviceId, "Test Device", DeviceType.MOTION_SENSOR, Set.of(DeviceCapability.TELEMETRY),
            "mqtt", "zigbee2mqtt/" + deviceId, true, "cabin"), Map.of());
        registry.applyLifecycleAction(deviceId, DeviceLifecycleAction.ACCEPT);
        registry.saveConfiguration(deviceId, "Test Device", true);
        return registry;
    }

    @Test
    void acceptOnAnAssignedDeviceAnswersUnchangedWithItsRealState() {
        DeviceRegistry registry = registryWithAssignedDevice("z2m-in-use");

        Map<String, Object> result = newController(registry)
            .updateLifecycle("z2m-in-use", Map.of("action", "ACCEPT"));

        assertEquals(false, result.get("changed"));
        assertEquals(com.cabin.orchestrator.devices.model.DeviceLifecycleState.ASSIGNED, result.get("deviceLifecycle"));
        assertTrue(registry.descriptor("z2m-in-use").orElseThrow().enabled());
    }

    @Test
    void removeDeviceIgnoresRatherThanDeletes() {
        DeviceRegistry registry = registryWithAssignedDevice("z2m-old-sensor");
        DeviceController controller = newController(registry);

        Map<String, Object> result = controller.removeDevice("z2m-old-sensor");

        assertEquals("z2m-old-sensor", result.get("deviceId"));
        assertEquals(com.cabin.orchestrator.devices.model.DeviceLifecycleState.IGNORED, result.get("deviceLifecycle"));
        assertTrue(registry.descriptor("z2m-old-sensor").isPresent(),
            "the device's data must still exist -- IGNORE retains, unlike the real delete this replaced");
    }

    @Test
    void aRemovedDeviceIsGoneFromTheVisibleListButStillInPreviouslyExposed() {
        DeviceRegistry registry = registryWithAssignedDevice("z2m-old-sensor");
        DeviceController controller = newController(registry);

        controller.removeDevice("z2m-old-sensor");

        assertTrue(registry.visible().stream().noneMatch(d -> d.deviceId().equals("z2m-old-sensor")));
        assertTrue(registry.previouslyExposed().stream().anyMatch(d -> d.deviceId().equals("z2m-old-sensor")),
            "a removed device must be reversible via the previously-exposed review screen, not just gone");
    }

    @Test
    void removingAnAlreadyRemovedDeviceIsANoOp() {
        DeviceRegistry registry = registryWithAssignedDevice("z2m-old-sensor");
        DeviceController controller = newController(registry);
        controller.removeDevice("z2m-old-sensor");

        Map<String, Object> result = controller.removeDevice("z2m-old-sensor");

        assertEquals(false, result.get("changed"));
        assertEquals(com.cabin.orchestrator.devices.model.DeviceLifecycleState.IGNORED, result.get("deviceLifecycle"));
    }

    // D13 (Service-Level Data Lineage), WSJF bug #4 ────────────────────────

    private com.cabin.orchestrator.devices.JdbcDeviceReportingRelationshipRepository reportingRepositoryFor(
            DeviceController controller) {
        // Both newController() and these tests need the SAME underlying
        // JdbcTemplate/table -- rebuilding a repository against the same
        // Testcontainers instance reaches the identical rows the controller
        // itself reads/writes through, matching KnowledgeNodeControllerTest's
        // own "share the container, not the object" pattern.
        JdbcTemplate jdbc = new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        return new com.cabin.orchestrator.devices.JdbcDeviceReportingRelationshipRepository(jdbc);
    }

    @Test
    void reportingRelationshipsEndpointReturnsWhatTheRepositoryHoldsIncludingDisplayLabel() {
        DeviceController controller = newController(new DeviceRegistry(List.of()));
        var repository = reportingRepositoryFor(controller);
        repository.upsert(new com.cabin.orchestrator.devices.model.DeviceReportingRelationship(
            "z2m-endpoint-test", "humidity", "humidity",
            com.cabin.orchestrator.devices.model.ConfirmationSource.VENDOR_SPEC, java.time.Instant.now()));
        repository.setDisplayLabel("z2m-endpoint-test", "humidity", "Kitchen Humidity");

        var result = controller.reportingRelationships().get("z2m-endpoint-test");

        assertEquals(1, result.size());
        assertEquals("Kitchen Humidity", result.get(0).relationship().displayLabel());
    }

    @Test
    void setDisplayLabelEndpointUpdatesAnExistingConfirmedField() {
        DeviceController controller = newController(new DeviceRegistry(List.of()));
        reportingRepositoryFor(controller).upsert(new com.cabin.orchestrator.devices.model.DeviceReportingRelationship(
            "z2m-endpoint-test-2", "temperature", "temperature",
            com.cabin.orchestrator.devices.model.ConfirmationSource.VENDOR_SPEC, java.time.Instant.now()));

        var result = controller.setDisplayLabel("z2m-endpoint-test-2", "temperature", Map.of("displayLabel", "Kitchen Temperature"));

        assertEquals(org.springframework.http.HttpStatus.OK, result.getStatusCode());
        assertEquals(1, controller.reportingRelationships().get("z2m-endpoint-test-2").size());
        assertEquals("Kitchen Temperature",
            controller.reportingRelationships().get("z2m-endpoint-test-2").get(0).relationship().displayLabel());
    }

    // D16 (Reporting Topics IA), Cowork ratification 2026-09-05: reportsTo
    // needs the reporting device's real DeviceType from the registry, not
    // just the measurement_type -- this is the actual regression the fix
    // closes (a door contact sensor's own battery voltage was wrongly
    // tagged "energy" before this). Registered here as a real POWER_METER,
    // matching the two real Third Reality smart plugs.
    @Test
    void reportsToResolvesEnergyForARealPowerMeterDevice() {
        DeviceRegistry registry = new DeviceRegistry(List.of());
        registry.registerCandidate(new DeviceDescriptor(
            "z2m-heater_mech_room", "heater_mech_room", DeviceType.POWER_METER,
            Set.of(DeviceCapability.TELEMETRY), "mqtt", "zigbee2mqtt/heater_mech_room", true, "cabin"), Map.of());
        DeviceController controller = newController(registry);
        reportingRepositoryFor(controller).upsert(new com.cabin.orchestrator.devices.model.DeviceReportingRelationship(
            "z2m-heater_mech_room", "voltage", "voltage",
            com.cabin.orchestrator.devices.model.ConfirmationSource.VENDOR_SPEC, java.time.Instant.now()));

        var result = controller.reportingRelationships().get("z2m-heater_mech_room").get(0);

        assertEquals("energy", result.reportsTo());
    }

    // The exact live regression this fix closes: z2m-door_front_contact's
    // own battery voltage reading, confirmed live 2026-09-05 to have been
    // mislabeled reportsTo: "energy" before device-type gating existed.
    @Test
    void reportsToIsAbsentForVoltageFromANonPowerMeterDevice() {
        DeviceRegistry registry = new DeviceRegistry(List.of());
        registry.registerCandidate(new DeviceDescriptor(
            "z2m-door_front_contact", "door_front_contact", DeviceType.CONTACT_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "mqtt", "zigbee2mqtt/door_front_contact", true, "cabin"), Map.of());
        DeviceController controller = newController(registry);
        reportingRepositoryFor(controller).upsert(new com.cabin.orchestrator.devices.model.DeviceReportingRelationship(
            "z2m-door_front_contact", "voltage", "voltage",
            com.cabin.orchestrator.devices.model.ConfirmationSource.VENDOR_SPEC, java.time.Instant.now()));

        var result = controller.reportingRelationships().get("z2m-door_front_contact").get(0);

        assertNull(result.reportsTo());
    }

    @Test
    void setDisplayLabelEndpoint404sForAFieldThisDeviceHasNeverConfirmedReporting() {
        DeviceController controller = newController(new DeviceRegistry(List.of()));

        var result = controller.setDisplayLabel("never-confirmed-device", "temperature", Map.of("displayLabel", "Should Not Exist"));

        assertEquals(org.springframework.http.HttpStatus.NOT_FOUND, result.getStatusCode());
    }

    // D15/Sprint 5 Area pipe (ratified 2026-09-05) ──────────────────────────
    //
    // JdbcDeviceRepository.upsert() is an UPDATE against an existing `device`
    // row -- but registryWithAssignedDevice()'s DeviceRegistry(List.of())
    // convenience constructor uses an in-memory, non-persisting
    // DeviceLifecycleStore (its own save()/delete() are no-ops), so it never
    // actually writes that row to Postgres. These tests need a registry
    // backed by the REAL JdbcDeviceLifecycleStore (same Testcontainers
    // instance the controller's own JdbcDeviceRepository reads/writes)
    // instead, or setArea's UPDATE would silently match zero rows.

    private JdbcTemplate sharedJdbc() {
        return new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
    }

    private DeviceRegistry registryWithRealPersistedDevice(String deviceId) {
        JdbcTemplate jdbc = sharedJdbc();
        var lifecycleStore = new com.cabin.orchestrator.devices.JdbcDeviceLifecycleStore(jdbc, new com.fasterxml.jackson.databind.ObjectMapper());
        DeviceRegistry registry = new DeviceRegistry(List.of(), lifecycleStore, new com.cabin.orchestrator.devices.JdbcDeviceRepository(jdbc));
        registry.registerCandidate(new DeviceDescriptor(
            deviceId, "Test Device", DeviceType.MOTION_SENSOR, Set.of(DeviceCapability.TELEMETRY),
            "mqtt", "zigbee2mqtt/" + deviceId, true, "cabin"), Map.of());
        registry.applyLifecycleAction(deviceId, DeviceLifecycleAction.ACCEPT);
        registry.saveConfiguration(deviceId, "Test Device", true);
        return registry;
    }

    @Test
    void replacingNetworkEndpointClearsDiscoveryDetailsButPreservesUserConfiguration() {
        String id = "netscan-jdbc-fixture";
        var jdbc = sharedJdbc();
        var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
        var store = new com.cabin.orchestrator.devices.JdbcDeviceLifecycleStore(jdbc, mapper);
        var metadata = new com.cabin.orchestrator.devices.JdbcDeviceRepository(jdbc);
        var registry = new DeviceRegistry(List.of(), store, metadata);
        var device = new DeviceDescriptor(id, "Printer", DeviceType.HOME_ASSISTANT_ENTITY,
            Set.of(DeviceCapability.TELEMETRY), "http_poll", "192.0.2.1:631", false, "home");
        registry.registerCandidate(device, Map.of("description", "Printer", "serviceType", "_ipp._tcp",
            "host", "printer.invalid", "txt", "transient"));
        registry.applyLifecycleAction(id, DeviceLifecycleAction.ACCEPT);
        registry.saveConfiguration(id, null, false, Map.of("room", "Office", "customSetting", true));
        var controller = newController(registry);
        controller.setArea(id, Map.of("area", "Upstairs"));
        var saved = store.loadAll().get(id).extraAttributes();
        assertEquals("printer.invalid", saved.get("host"));
        assertEquals("_ipp._tcp", saved.get("serviceType"));
        assertEquals("Printer", saved.get("description"));
        assertFalse(saved.containsKey("txt"));

        controller.updateDevice(id, new DeviceDescriptor(id, device.name(), device.type(), device.capabilities(),
            device.protocolAdapter(), "192.0.2.2:631", false, "home"));
        var fresh = new com.cabin.orchestrator.devices.JdbcDeviceLifecycleStore(jdbc, mapper);
        var reloaded = new DeviceRegistry(List.of(), fresh, metadata);
        assertEquals("192.0.2.2:631", fresh.loadAll().get(id).descriptor().connectionString());
        for (var instance : List.of(registry, reloaded)) {
            var attrs = instance.get(id).attributes();
            assertEquals("Office", attrs.get("room"));
            assertEquals(true, attrs.get("customSetting"));
            for (String key : List.of("host", "description", "serviceType", "txt")) {
                assertFalse(attrs.containsKey(key), key);
            }
        }
        assertEquals("Upstairs", metadata.find(id).orElseThrow().area());
    }

    @Test
    void setAreaPersistsAndReturnsTheNewValue() {
        DeviceRegistry registry = registryWithRealPersistedDevice("z2m-area-test");
        DeviceController controller = newController(registry);

        var result = controller.setArea("z2m-area-test", Map.of("area", "Entryway"));

        assertEquals(org.springframework.http.HttpStatus.OK, result.getStatusCode());
        assertEquals(Map.of("deviceId", "z2m-area-test", "area", "Entryway"), result.getBody());
        assertEquals("Entryway", new com.cabin.orchestrator.devices.JdbcDeviceRepository(sharedJdbc())
                .find("z2m-area-test").orElseThrow().area(),
            "must persist to the real device table, not just echo the request back");
    }

    @Test
    void setArea404sForAnUnknownDevice() {
        DeviceController controller = newController(new DeviceRegistry(List.of()));

        var result = controller.setArea("never-registered-device", Map.of("area", "Entryway"));

        assertEquals(org.springframework.http.HttpStatus.NOT_FOUND, result.getStatusCode());
    }

    @Test
    void setAreaRejectsABlankValueInsteadOfSilentlyNoOpingOrClobbering() {
        DeviceRegistry registry = registryWithRealPersistedDevice("z2m-area-blank-test");
        DeviceController controller = newController(registry);

        var result = controller.setArea("z2m-area-blank-test", Map.of("area", "   "));

        assertEquals(org.springframework.http.HttpStatus.BAD_REQUEST, result.getStatusCode());
    }

    @Test
    void listDevicesIncludesAreaOnceSet() {
        DeviceRegistry registry = registryWithRealPersistedDevice("z2m-area-listed");
        DeviceController controller = newController(registry);

        controller.setArea("z2m-area-listed", Map.of("area", "Driveway"));
        var listed = controller.listDevices().stream()
            .filter(d -> d.deviceId().equals("z2m-area-listed")).findFirst().orElseThrow();

        assertEquals("Driveway", listed.attributes().get("area"));
    }

    @Test
    void listDevicesOmitsAreaKeyEntirelyRatherThanNull() {
        DeviceRegistry registry = registryWithRealPersistedDevice("z2m-area-never-set");
        DeviceController controller = newController(registry);

        var listed = controller.listDevices().stream()
            .filter(d -> d.deviceId().equals("z2m-area-never-set")).findFirst().orElseThrow();

        assertFalse(listed.attributes().containsKey("area"),
            "D15's own 'omit gracefully when null' rule -- no bare 'area': null key when nothing has been set");
    }
}
