package com.cabin.orchestrator.devices;

import com.cabin.orchestrator.devices.model.DeviceCapability;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceStatus;
import com.cabin.orchestrator.devices.model.DeviceType;
import com.cabin.orchestrator.ontology.DeviceCatalogService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.io.IOException;
import java.time.Duration;
import java.time.Instant;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** W-163/W-235 S1. Check the shipped catalog and the public monitor independently against today's windows. */
class CheckinWindowGoldenTest {
    // No default: adding a type requires an explicit decision even if it uses the fallback.
    private static int nonZigbee(DeviceType type) {
        return switch (type) {
            case CAMERA -> 5;
            case THERMOSTAT, LOCK, SMOKE_ALARM, CO_ALARM, DISHWASHER, WASHING_MACHINE, DRYER, POWER_METER -> 15;
            case WATER_LEAK_SENSOR, WATER_VALVE, MOTION_SENSOR, CONTACT_SENSOR, TEMPERATURE_SENSOR,
                 HUMIDITY_SENSOR, CO2_SENSOR, AIR_QUALITY_SENSOR, CO_SENSOR, PM2_5_SENSOR, PM1_SENSOR,
                 PM4_SENSOR, PM10_SENSOR, VOC_INDEX_SENSOR, NOX_INDEX_SENSOR, WATER_PRESSURE_SENSOR,
                 ROUTER, UPS, GOOGLE_HOME_DEVICE, HOME_ASSISTANT_ENTITY, DASHBOARD -> 30;
        };
    }

    private static final int MAINS = 10;
    private static final int BATTERY = 1560;
    private static final Set<DeviceType> CAPPED = Set.of(DeviceType.WATER_LEAK_SENSOR, DeviceType.WATER_VALVE,
        DeviceType.LOCK, DeviceType.CO_ALARM, DeviceType.CO_SENSOR, DeviceType.SMOKE_ALARM);

    @Test
    void everyShippedWindowMatchesTheGoldenTable() throws IOException {
        ObjectMapper json = new ObjectMapper();
        Set<String> seen = new HashSet<>();
        try (var stream = getClass().getResourceAsStream("/ontology/device-catalog.json")) {
            assertNotNull(stream);
            for (JsonNode entry : json.readTree(stream).required("entries")) {
                String id = entry.required("id").asText();
                assertTrue(seen.add(id), "duplicate catalog entry " + id);
                JsonNode windows = entry.required("checkin_minutes");
                if ("RF_TRIPWIRE".equals(id)) {
                    assertTrue(windows.isNull(), id);
                    continue;
                }
                DeviceType type = DeviceType.valueOf(id);
                assertEquals(json.createObjectNode().put("non_zigbee", nonZigbee(type))
                    .put("zigbee_mains", MAINS).put("zigbee_battery", BATTERY), windows, id);
            }
        }
        assertTrue(seen.contains("RF_TRIPWIRE"));
        for (DeviceType type : DeviceType.values()) assertTrue(seen.contains(type.name()), type.name());
    }

    private static final DeviceCatalogService CATALOG = new DeviceCatalogService("");
    private final DeviceRegistry registry = new DeviceRegistry(List.of());
    private final CheckinIntervalSourceTest.Memory declarations = new CheckinIntervalSourceTest.Memory();
    private final DeviceHealthMonitor monitor =
        new DeviceHealthMonitor(registry, null, (id, prefix, since) -> false, declarations, CATALOG);

    private void register(DeviceType type, String id, String protocol, String connection, Map<String, Object> attrs) {
        registry.registerDescriptor(new DeviceDescriptor(id, id, type, Set.of(DeviceCapability.TELEMETRY),
            protocol, connection, true, "cabin"));
        registry.update(new DeviceStatus(id, type, id, "ONLINE", Instant.now(), attrs, "cabin"));
    }

    @Test
    void onlyCoSensorAndSmokeAlarmHaveDeclarationCapsOutsideCatalogProtection() throws IOException {
        Set<DeviceType> capped = new HashSet<>();
        for (DeviceType type : DeviceType.values()) {
            String id = "ha-cap-" + type.name();
            register(type, id, "ha_rest", "synthetic", Map.of());
            if (monitor.declarationCapMinutes(registry.get(id)).isPresent()) capped.add(type);
        }

        Set<DeviceType> guarded = new HashSet<>();
        try (var stream = getClass().getResourceAsStream("/ontology/device-catalog.json")) {
            assertNotNull(stream);
            JsonNode safetyTypes = new ObjectMapper().readTree(stream).required("safety_types");
            assertTrue(safetyTypes.isArray());
            for (JsonNode id : safetyTypes) guarded.add(DeviceType.valueOf(id.asText()));
        }

        Set<DeviceType> capOnly = new HashSet<>(capped);
        capOnly.removeAll(guarded);
        Set<DeviceType> guardOnly = new HashSet<>(guarded);
        guardOnly.removeAll(capped);
        assertEquals(Set.of(DeviceType.CO_SENSOR, DeviceType.SMOKE_ALARM), capOnly,
            "Declaration caps outside catalog protection");
        assertEquals(Set.of(), guardOnly, "Catalog protection without a declaration cap");
    }

    private void assertWindow(String id, long minutes, String source, Long freshness) {
        var detail = monitor.getCheckinDetails().get(id);
        assertNotNull(detail, id);
        assertEquals(minutes, detail.get("expectedMinutes"), id);
        assertEquals(3 * minutes, detail.get("missedAfterMinutes"), id);
        assertEquals(source, detail.get("source"), id);
        if (freshness == null) assertFalse(detail.containsKey("freshnessMinutes"), id);
        else assertEquals(freshness, detail.get("freshnessMinutes"), id);
    }

    private void zigbee(DeviceType type, String suffix, Map<String, Object> attrs, int minutes) {
        String id = "z2m-synthetic-" + suffix;
        register(type, id, "mqtt", "synthetic", attrs);
        assertWindow(id, minutes, "catalog_default", null);
    }

    @ParameterizedTest
    @EnumSource(DeviceType.class)
    void publicWindowsAndCatalogSources(DeviceType type) {
        int minutes = nonZigbee(type);
        register(type, "ha-synthetic", "ha_rest", "synthetic", Map.of());
        assertWindow("ha-synthetic", minutes, "catalog_default", null);
        zigbee(type, "mains", Map.of("powerSource", "mains"), MAINS);
        zigbee(type, "case", Map.of("powerSource", "BaTtErY"), BATTERY);
        zigbee(type, "level", Map.of("battery", 0), BATTERY);
        zigbee(type, "low", Map.of("battery_low", false), BATTERY);
        zigbee(type, "both", Map.of("powerSource", "mains", "battery_low", false), BATTERY);
        register(type, "z2m-synthetic-hint", "mqtt", "synthetic",
            Map.of("battery", 0, "expectedCheckinMinutes", 30));
        assertWindow("z2m-synthetic-hint", 30, "adapter", 30L);
    }

    @Test
    void onlyTheCaseSensitiveIdPrefixSelectsZigbeeWindowsRegardlessOfProbeConnectionOrProtocol() {
        for (String protocol : List.of("ha_rest", "mqtt")) {
            for (String connection : List.of("synthetic", "zigbee2mqtt/synthetic", "home_z2m/synthetic")) {
                for (String prefix : List.of("ha-", "Z2M-", "other-z2m-", "z2m-")) {
                    String id = prefix + "synthetic-" + protocol + "-" + connection.replace('/', '-');
                    register(DeviceType.CAMERA, id, protocol, connection, Map.of("powerSource", "battery"));
                    assertWindow(id, prefix.equals("z2m-") ? BATTERY : 5, "catalog_default", null);
                }
            }
        }
    }

    @Test
    void missingNullAndUnknownPowerAreMainsWithoutBatteryKeys() {
        zigbee(DeviceType.LOCK, "absent", Map.of(), MAINS);
        zigbee(DeviceType.LOCK, "unknown", Map.of("powerSource", "unknown"), MAINS);
        zigbee(DeviceType.LOCK, "null", Collections.singletonMap("powerSource", null), MAINS);
    }

    @Test
    void onlyPositiveLongValuesOverrideBothPrefixAndType() {
        zigbee(DeviceType.CAMERA, "cleared", Collections.singletonMap("expectedCheckinMinutes", null), MAINS);
        for (Object invalid : List.of(0, -1L, "30", true, 0.9)) {
            var attrs = Map.<String, Object>of("expectedCheckinMinutes", invalid);
            zigbee(DeviceType.CAMERA, "invalid-" + invalid, attrs, MAINS);
            register(DeviceType.CAMERA, "ha-synthetic", "ha_rest", "synthetic", attrs);
            assertWindow("ha-synthetic", 5, "catalog_default", null);
        }
        register(DeviceType.CAMERA, "ha-synthetic", "ha_rest", "synthetic", Map.of("expectedCheckinMinutes", 2_147_483_648L));
        assertWindow("ha-synthetic", 2_147_483_648L, "adapter", 2_147_483_648L);
        register(DeviceType.LOCK, "z2m-synthetic", "mqtt", "synthetic", Map.of("expectedCheckinMinutes", 1560.5));
        assertWindow("z2m-synthetic", 1560, "adapter", 1560L);
    }

    @ParameterizedTest
    @EnumSource(DeviceType.class)
    void onlyTheSixCappedTypesClampDeclarationsToTheSelectedWindow(DeviceType type) {
        assertCap(type, "ha-synthetic", Map.of(), nonZigbee(type));
        assertCap(type, "z2m-synthetic-mains", Map.of(), MAINS);
        assertCap(type, "z2m-synthetic-battery", Map.of("battery", 0), BATTERY);
        assertCap(type, "z2m-synthetic-hint", Map.of("expectedCheckinMinutes", 17), 17);
    }

    private void assertCap(DeviceType type, String id, Map<String, Object> attrs, int minutes) {
        register(type, id, "mqtt", "synthetic", attrs);
        Optional<Long> cap = CAPPED.contains(type) ? Optional.of((long) minutes) : Optional.empty();
        assertEquals(cap, monitor.declarationCapMinutes(registry.get(id)), id);
        for (int declared : List.of(minutes - 1, minutes, minutes + 1)) {
            declarations.put(new CheckinDeclarations.Declaration(id, declared, "synthetic@example.test", Instant.EPOCH));
            long freshness = CAPPED.contains(type) ? Math.min(declared, minutes) : declared;
            assertWindow(id, minutes, "declared", freshness);
        }
    }

    @Test
    void eventDrivenCoKeepsItsWindowButIsExemptFromLateness() {
        Instant quiet = Instant.now().minus(Duration.ofDays(2));
        for (DeviceType type : List.of(DeviceType.CO_SENSOR, DeviceType.CO2_SENSOR, DeviceType.CO_ALARM)) {
            String id = "ha-synthetic-" + type;
            register(type, id, "ha_rest", "synthetic", Map.of());
            registry.update(new DeviceStatus(id, type, id, "ONLINE", quiet, Map.of(), "cabin"));
        }
        monitor.checkHealth();
        var details = monitor.getCheckinDetails();
        assertWindow("ha-synthetic-CO_SENSOR", 30, "catalog_default", null);
        assertEquals("ON_SCHEDULE", details.get("ha-synthetic-CO_SENSOR").get("status"));
        assertEquals("MISSED", details.get("ha-synthetic-CO2_SENSOR").get("status"));
        assertEquals("MISSED", details.get("ha-synthetic-CO_ALARM").get("status"));
    }
}
