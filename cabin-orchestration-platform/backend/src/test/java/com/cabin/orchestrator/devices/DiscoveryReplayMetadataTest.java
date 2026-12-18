package com.cabin.orchestrator.devices;

import com.cabin.orchestrator.devices.model.DeviceCapability;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceLifecycleState;
import com.cabin.orchestrator.devices.model.DeviceLifecycleAction;
import com.cabin.orchestrator.devices.model.DeviceMetadata;
import com.cabin.orchestrator.devices.model.DeviceType;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Discovery runs again and again. A pass that brings nothing new must leave the row, and whoever changed it last,
 * alone. This covers the registerCandidate metadata write only; other writes to the device row are not claimed here.
 */
@Testcontainers
class DiscoveryReplayMetadataTest {

    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    private static final String ID = "ha-meter";
    private JdbcTemplate jdbc;
    private JdbcDeviceRepository repository;
    private DeviceRegistry registry;

    @BeforeEach
    void setUp() {
        jdbc = new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        jdbc.execute("DROP TABLE IF EXISTS device CASCADE");
        var store = new JdbcDeviceLifecycleStore(jdbc, new ObjectMapper().findAndRegisterModules());
        store.save(new DeviceLifecycleRecord(descriptor(), DeviceLifecycleState.ASSIGNED, true));
        repository = new JdbcDeviceRepository(jdbc);
        registry = new DeviceRegistry(List.of(), store, repository);
    }

    @Test
    void firstAcceptanceWritesReportedIdentityBeforeAnyRepublish() {
        String id = "fixture-first-acceptance";
        var device = new DeviceDescriptor(id, "Fixture", DeviceType.MOTION_SENSOR,
            Set.of(DeviceCapability.PRESENCE), "mqtt", "fixture/first", false, "home");
        registry.registerCandidate(device, Map.of("vendor", "Fixture Maker", "model", "M17"));
        assertTrue(repository.find(id).isEmpty());
        registry.applyLifecycleAction(id, DeviceLifecycleAction.ACCEPT);
        var stored = new JdbcDeviceRepository(jdbc).find(id).orElseThrow();
        assertEquals("Fixture Maker", stored.manufacturer());
        assertEquals("M17", stored.model());
        assertNotNull(stored.pairedAt());
    }

    @Test
    void anIdenticalPassAfterAnAdminAreaChangeWritesNothing() {
        discover(Map.of("vendor", "Acme", "model", "M1"));
        setArea("Pantry");
        String before = row();

        discover(Map.of("vendor", "Acme", "model", "M1"));

        assertEquals(before, row());
        assertEquals("admin", find().modifiedBy());
    }

    @Test
    void aPassWithNoValuesForAKnownFieldWritesNothing() {
        discover(Map.of("vendor", "Acme", "model", "M1"));
        setArea("Pantry");
        String before = row();

        discover(Map.of("model", "M1"));
        discover(Map.of("vendor", "", "model", "  "));
        discover(Map.of("manufacturer", "Other", "model", "M1")); // the stored maker is not empty

        assertEquals(before, row());
    }

    @Test
    void aChangedModelIsRecordedAsSystemAndKeepsAreaAndFirstPairing() {
        discover(Map.of("vendor", "Acme", "model", "M1"));
        Instant paired = find().pairedAt();
        setArea("Pantry");
        int version = find().version();

        discover(Map.of("vendor", "Acme", "model", "M2"));

        DeviceMetadata after = find();
        assertEquals("M2", after.model());
        assertEquals("system", after.modifiedBy());
        assertEquals(version + 1, after.version());
        assertEquals("Pantry", after.area());
        assertEquals(paired, after.pairedAt());
    }

    @Test
    void theFirstPassPairsAndAHomeAssistantMakerFillsOnce() {
        discover(Map.of("manufacturer", "Acme", "model", "M1"));
        DeviceMetadata first = find();
        assertNotNull(first.pairedAt());
        assertEquals("Acme", first.manufacturer());
        assertEquals("system", first.modifiedBy());
        String before = row();

        discover(Map.of("manufacturer", "Acme", "model", "M1"));

        assertEquals(before, row());
    }

    @Test
    void anAdminWriteIsStillRecordedEvenWhenTheValueIsTheSame() {
        setArea("Pantry");
        int version = find().version();

        setArea("Pantry");

        assertEquals(version + 1, find().version());
        assertEquals("admin", find().modifiedBy());
    }

    private void discover(Map<String, Object> attributes) {
        registry.registerCandidate(descriptor(), attributes);
    }

    // What DeviceController.setArea writes.
    private void setArea(String area) {
        repository.upsert(ID, new DeviceMetadata(null, null, area, null, null, null, "admin", null, 0));
    }

    private DeviceMetadata find() {
        return repository.find(ID).orElseThrow();
    }

    // As text: the array column comes back as an object that only equals itself.
    private String row() {
        return jdbc.queryForObject("SELECT to_jsonb(d)::text FROM device d WHERE device_id = ?", String.class, ID);
    }

    private static DeviceDescriptor descriptor() {
        return new DeviceDescriptor(ID, "Meter", DeviceType.HOME_ASSISTANT_ENTITY,
            Set.of(DeviceCapability.TELEMETRY), "ha_rest", "sensor.meter", true, "cabin");
    }
}
