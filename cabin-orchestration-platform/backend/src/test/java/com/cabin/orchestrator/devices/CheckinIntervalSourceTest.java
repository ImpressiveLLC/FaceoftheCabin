package com.cabin.orchestrator.devices;

import com.cabin.orchestrator.devices.model.DeviceCapability;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceType;
import com.cabin.orchestrator.ontology.DeviceCatalogService;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

/** W-181: where a check-in interval comes from. Lateness windows are golden: no source or declaration changes them. */
class CheckinIntervalSourceTest {

    private static final Set<DeviceType> FIFTEEN = EnumSet.of(DeviceType.THERMOSTAT, DeviceType.LOCK,
        DeviceType.SMOKE_ALARM, DeviceType.CO_ALARM, DeviceType.DISHWASHER, DeviceType.WASHING_MACHINE,
        DeviceType.DRYER, DeviceType.POWER_METER);

    static final class Memory implements CheckinDeclarations {
        final Map<String, Declaration> rows = new HashMap<>();
        boolean broken;
        @Override public Map<String, Declaration> all() {
            if (broken) throw new IllegalStateException("down");
            return rows;
        }
        @Override public void put(Declaration d) { rows.put(d.deviceId(), d); }
        @Override public void remove(String id) { rows.remove(id); }
    }

    private static final DeviceCatalogService CATALOG = new DeviceCatalogService("");
    private final DeviceRegistry registry = new DeviceRegistry(List.of());
    private final Memory declarations = new Memory();
    private final DeviceHealthMonitor monitor =
        new DeviceHealthMonitor(registry, null, (id, prefix, since) -> false, declarations, CATALOG);

    private void register(String id, DeviceType type, Map<String, Object> attributes) {
        registry.registerCandidate(new DeviceDescriptor(id, id, type, Set.of(DeviceCapability.TELEMETRY),
            id.startsWith("z2m-") ? "mqtt" : "ha_rest", id, true, "cabin"), attributes);
    }

    private Map<String, Object> detail(String id) {
        return monitor.getCheckinDetails().get(id);
    }

    private void declare(String id, int minutes) {
        declarations.put(new CheckinDeclarations.Declaration(id, minutes, "someone@example.test", Instant.now()));
    }

    @Test
    void everyDeviceTypeKeepsTodaysWindowAndNeverClaimsFreshnessFromADefault() {
        for (DeviceType type : DeviceType.values()) {
            String id = "ha-cabin-" + type.name().toLowerCase();
            register(id, type, Map.of());
            long expected = type == DeviceType.CAMERA ? 5 : FIFTEEN.contains(type) ? 15 : 30;
            Map<String, Object> d = detail(id);
            assertEquals(expected, d.get("expectedMinutes"), type.name());
            assertEquals(expected * 3, d.get("missedAfterMinutes"), type.name());
            assertEquals("catalog_default", d.get("source"), type.name());
            assertFalse(d.containsKey("freshnessMinutes"), type.name());
        }
    }

    @Test
    void zigbeeRulesAreDefaultsAndTheAdapterAttributeIsAStatedInterval() {
        register("z2m-mains", DeviceType.TEMPERATURE_SENSOR, Map.of("powerSource", "mains"));
        register("z2m-battery", DeviceType.TEMPERATURE_SENSOR, Map.of("powerSource", "battery"));
        register("z2m-reported", DeviceType.TEMPERATURE_SENSOR,
            Map.of("powerSource", "battery", "expectedCheckinMinutes", 1560));

        assertEquals(10L, detail("z2m-mains").get("expectedMinutes"));
        assertEquals("catalog_default", detail("z2m-mains").get("source"));
        assertEquals(1560L, detail("z2m-battery").get("expectedMinutes"));
        assertEquals("catalog_default", detail("z2m-battery").get("source"));
        assertFalse(detail("z2m-battery").containsKey("freshnessMinutes"));
        assertEquals("adapter", detail("z2m-reported").get("source"));
        assertEquals(1560L, detail("z2m-reported").get("freshnessMinutes"));
    }

    @Test
    void aDeclarationChangesFreshnessOnlyAndClearingItReturnsToTheNextSource() {
        register("z2m-reported", DeviceType.TEMPERATURE_SENSOR, Map.of("expectedCheckinMinutes", 1560));
        declare("z2m-reported", 5000);

        Map<String, Object> d = detail("z2m-reported");
        assertEquals("declared", d.get("source"));
        assertEquals(5000L, d.get("freshnessMinutes"));
        assertEquals(1560L, d.get("expectedMinutes"));
        assertEquals(1560L * 3, d.get("missedAfterMinutes"));

        declarations.remove("z2m-reported");
        assertEquals("adapter", detail("z2m-reported").get("source"));
        assertEquals(1560L, detail("z2m-reported").get("freshnessMinutes"));
    }

    @Test
    void noSafetyDeviceCountsAStoredDeclarationLongerThanItsWindow() {
        Map<DeviceType, Long> windows = Map.of(DeviceType.WATER_LEAK_SENSOR, 30L, DeviceType.WATER_VALVE, 30L,
            DeviceType.LOCK, 15L, DeviceType.CO_ALARM, 15L, DeviceType.CO_SENSOR, 30L, DeviceType.SMOKE_ALARM, 15L);
        windows.forEach((type, window) -> {
            String id = "ha-cabin-safety-" + type.name().toLowerCase();
            register(id, type, Map.of());
            declare(id, 10080);
            assertEquals(window, detail(id).get("freshnessMinutes"), type.name());
            assertEquals(window, detail(id).get("expectedMinutes"), type.name());
            declare(id, 5);
            assertEquals(5L, detail(id).get("freshnessMinutes"), type.name());
        });
    }

    @Test
    void whoDeclaredItIsNeverInTheOpenRead() {
        register("ha-cabin-plug", DeviceType.POWER_METER, Map.of());
        declare("ha-cabin-plug", 20);
        String open = monitor.getCheckinDetails().toString() + registry.visible();
        assertFalse(open.contains("someone@example.test"));
        assertFalse(open.toLowerCase().contains("setby"));
    }

    @Test
    void anUnreadableTableWithholdsFreshnessAndDetailsStillAnswer() {
        register("z2m-reported", DeviceType.TEMPERATURE_SENSOR, Map.of("expectedCheckinMinutes", 1560));
        declare("z2m-reported", 30);
        assertEquals(30L, detail("z2m-reported").get("freshnessMinutes"));
        declarations.broken = true;

        Map<String, Object> d = detail("z2m-reported");
        assertEquals("unknown", d.get("source"));
        assertFalse(d.containsKey("freshnessMinutes"));
        assertEquals(1560L, d.get("expectedMinutes"));
        assertEquals(1560L * 3, d.get("missedAfterMinutes"));
        assertFalse(monitor.intervalSource(registry.visible().get(0)).containsKey("freshnessMinutes"));
    }
}
