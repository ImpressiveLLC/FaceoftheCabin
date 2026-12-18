package com.cabin.orchestrator.devices;

import com.cabin.orchestrator.devices.model.DeviceCapability;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceLifecycleAction;
import com.cabin.orchestrator.devices.model.DeviceType;
import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

/**
 * W-17 reproduction: one mDNS id, a changed endpoint, an unrelated room save, then a cold load. Fictitious fixtures.
 * The store models JdbcDeviceLifecycleStore's `config || EXCLUDED.config` (extras are added or overwritten, never
 * removed); it is not a database.
 */
class DeviceEndpointChangeReproTest {

    private static final String ID = "netscan-fixture_widget";
    private static final String OLD = "192.0.2.10:80";
    private static final String NEW = "192.0.2.99:80";

    private static final class MergingStore implements DeviceLifecycleStore {
        final Map<String, DeviceLifecycleRecord> records = new LinkedHashMap<>();

        @Override public Map<String, DeviceLifecycleRecord> loadAll() { return Map.copyOf(records); }
        @Override public void save(DeviceLifecycleRecord record) {
            Map<String, Object> extras = new LinkedHashMap<>();
            DeviceLifecycleRecord before = records.get(record.descriptor().deviceId());
            if (before != null) extras.putAll(before.extraAttributes());
            extras.putAll(record.extraAttributes());
            records.put(record.descriptor().deviceId(), new DeviceLifecycleRecord(record.descriptor(),
                record.lifecycleState(), record.configurationAsserted(), extras));
        }
        @Override public void delete(String deviceId) { records.remove(deviceId); }
    }

    private final MergingStore store = new MergingStore();
    private final DeviceRegistry registry = new DeviceRegistry(List.of(), store);

    /** The descriptor and attributes MqttBridgeService builds from a scan result. */
    private void scan(DeviceRegistry target, String connection, String serviceType, String host) {
        target.registerCandidate(new DeviceDescriptor(ID, "Fixture Widget", DeviceType.HOME_ASSISTANT_ENTITY,
                Set.of(DeviceCapability.TELEMETRY), "http_poll", connection, false, "home"),
            Map.of("serviceType", serviceType, "host", host, "description", "Fixture Widget (" + serviceType + ")"));
    }

    private Map<String, Object> roomSaveThenColdLoad() {
        registry.saveConfiguration(ID, null, false, Map.of("room", "shed"));
        DeviceRegistry restarted = new DeviceRegistry(List.of(), store);
        DeviceLifecycleRecord saved = store.records.get(ID);
        Map<String, Object> result = new LinkedHashMap<>(saved.extraAttributes());
        result.put("persistedLocator", saved.descriptor().connectionString());
        result.put("loadedDescriptorAtThatLocator",
            !restarted.descriptorsByConnectionString(saved.descriptor().connectionString()).isEmpty());
        assertEquals(true, result.get("loadedDescriptorAtThatLocator"));
        return result;
    }

    @Test
    void aChangedServiceTypeDoesNotReplaceTheApprovedLocatorThroughARoomSave() {
        scan(registry, OLD, "_widget._tcp", "widget.local");
        registry.applyLifecycleAction(ID, DeviceLifecycleAction.ACCEPT);
        scan(registry, NEW, "_printer._tcp", "other.local");

        var attrs = registry.get(ID).attributes();
        assertEquals(true, attrs.get("identityReview"));
        assertEquals("widget.local", attrs.get("host"));
        assertEquals("_widget._tcp", attrs.get("serviceType"));
        assertEquals(OLD, roomSaveThenColdLoad().get("persistedLocator"));
    }

    /** Seeded: identity extras already persisted, as platform import does today and W-17 would. */
    @Test
    void persistedIdentityNeverSitsBesideAnotherServicesLocator() {
        scan(registry, OLD, "_widget._tcp", "widget.local");
        registry.applyLifecycleAction(ID, DeviceLifecycleAction.ACCEPT);
        DeviceLifecycleRecord accepted = store.records.get(ID);
        store.save(new DeviceLifecycleRecord(accepted.descriptor(), accepted.lifecycleState(), true,
            Map.of("serviceType", "_widget._tcp", "host", "widget.local")));
        scan(registry, NEW, "_printer._tcp", "other.local");
        Map<String, Object> after = roomSaveThenColdLoad();

        assertEquals("_widget._tcp", after.get("serviceType"));
        assertEquals(OLD, after.get("persistedLocator"), "old identity kept beside the new service's address");
    }

    /** Control: same service and host, new DHCP address. Expected here: the new address is kept. */
    @Test
    void controlAMatchingServiceAtANewAddressKeepsTheNewAddress() {
        scan(registry, OLD, "_widget._tcp", "widget.local");
        registry.applyLifecycleAction(ID, DeviceLifecycleAction.ACCEPT);
        scan(registry, NEW, "_widget._tcp", "widget.local");

        assertEquals(NEW, roomSaveThenColdLoad().get("persistedLocator"));
    }
}
