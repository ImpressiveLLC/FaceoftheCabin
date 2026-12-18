package com.cabin.orchestrator.devices;

import com.cabin.orchestrator.devices.model.*;
import org.junit.jupiter.api.Test;

import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

/**
 * W-17 reproduction: vendor and model seen while a device is a candidate, when its row does not exist yet.
 * Fictitious fixtures. The fake models JdbcDeviceRepository: update only, a missing row writes nothing, a null
 * never replaces a stored value. It is not a database.
 */
class DeviceFirstAcceptanceMetadataReproTest {

    private static final String ID = "z2m-fixture";
    private final Map<String, DeviceMetadata> rows = new LinkedHashMap<>();

    private final DeviceLifecycleStore store = new DeviceLifecycleStore() {
        final Map<String, DeviceLifecycleRecord> records = new LinkedHashMap<>();
        @Override public Map<String, DeviceLifecycleRecord> loadAll() { return Map.copyOf(records); }
        @Override public void save(DeviceLifecycleRecord record) {
            records.put(record.descriptor().deviceId(), record);
            rows.putIfAbsent(record.descriptor().deviceId(), row(null, null, null, "system"));
        }
        @Override public void delete(String deviceId) { records.remove(deviceId); rows.remove(deviceId); }
    };

    private final DeviceRepository repository = new DeviceRepository() {
        @Override public void upsert(String id, DeviceMetadata next) {
            rows.computeIfPresent(id, (key, old) -> row(
                next.manufacturer() == null ? old.manufacturer() : next.manufacturer(),
                next.model() == null ? old.model() : next.model(),
                next.area() == null ? old.area() : next.area(), next.modifiedBy()));
        }
        @Override public Optional<DeviceMetadata> find(String id) { return Optional.ofNullable(rows.get(id)); }
        @Override public Map<String, DeviceMetadata> loadAll() { return Map.copyOf(rows); }
    };

    private static DeviceMetadata row(String manufacturer, String model, String area, String by) {
        return new DeviceMetadata(manufacturer, model, area, null, null, null, by, null, 0);
    }

    private final DeviceRegistry registry = new DeviceRegistry(List.of(), store, repository);
    private final DeviceDescriptor device = new DeviceDescriptor(ID, "Fixture sensor", DeviceType.MOTION_SENSOR,
        Set.of(DeviceCapability.PRESENCE), "mqtt", "zigbee2mqtt/fixture", false, "cabin");

    private void seen(Map<String, Object> attributes) { registry.registerCandidate(device, attributes); }
    private static final Map<String, Object> MAKER = Map.of("vendor", "Fixture Works", "model", "FX-1");

    private void assertMaker() {
        assertEquals("Fixture Works", rows.get(ID).manufacturer());
        assertEquals("FX-1", rows.get(ID).model());
    }

    @Test void acceptKeepsWhatTheCandidateReported() {
        seen(MAKER);
        registry.applyLifecycleAction(ID, DeviceLifecycleAction.ACCEPT);
        assertMaker();
    }
    @Test void enablingSaveKeepsWhatTheCandidateReported() {
        seen(MAKER);
        registry.saveConfiguration(ID, "Hall sensor", true);
        assertMaker();
    }
    @Test void controlARepublishAfterAcceptFillsIt() {
        seen(MAKER);
        registry.applyLifecycleAction(ID, DeviceLifecycleAction.ACCEPT);
        seen(MAKER);
        assertMaker();
    }
    @Test void controlAdministratorAreaAndStoredMakerSurvive() {
        seen(Map.of());
        registry.applyLifecycleAction(ID, DeviceLifecycleAction.ACCEPT);
        rows.put(ID, row("Stored Maker", "S-9", "Upstairs", "admin"));
        seen(Map.of("vendor", "", "model", ""));
        registry.saveConfiguration(ID, "Hall sensor", true);
        assertEquals("Stored Maker", rows.get(ID).manufacturer());
        assertEquals("S-9", rows.get(ID).model());
        assertEquals("Upstairs", rows.get(ID).area());
    }
}
