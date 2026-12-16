package com.cabin.orchestrator.ontology;

import com.cabin.orchestrator.devices.CheckinDeclarations;
import com.cabin.orchestrator.devices.DeviceHealthMonitor;
import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.model.DeviceCapability;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceStatus;
import com.cabin.orchestrator.devices.model.DeviceType;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.io.IOException;
import java.math.BigInteger;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

class CheckinCatalogTest {
    @TempDir Path dir;
    private final DeviceRegistry registry = new DeviceRegistry(List.of());

    private DeviceHealthMonitor monitor(DeviceCatalogService catalog) {
        return new DeviceHealthMonitor(registry, null, (id, prefix, since) -> false, CheckinDeclarations.NONE, catalog);
    }

    private DeviceHealthMonitor camera(String windows) throws IOException {
        Path path = Files.writeString(dir.resolve("catalog.json"), """
            {"catalog_hash":"synthetic","entries":[{"id":"CAMERA","status":"enum","checkin_minutes":%s}]}
            """.formatted(windows));
        var catalog = new DeviceCatalogService(path.toString());
        assertEquals("mount", catalog.source());
        return monitor(catalog);
    }

    private void check(DeviceHealthMonitor monitor, DeviceType type, String id, Map<String, Object> attrs,
                       long minutes, String source) {
        registry.registerDescriptor(new DeviceDescriptor(id, id, type, Set.of(DeviceCapability.TELEMETRY),
            "mqtt", "synthetic", true, "cabin"));
        registry.update(new DeviceStatus(id, type, id, "ONLINE", Instant.now(), attrs, "cabin"));
        var detail = monitor.getCheckinDetails().get(id);
        assertEquals(minutes, detail.get("expectedMinutes"), id);
        assertEquals(3 * minutes, detail.get("missedAfterMinutes"), id);
        assertEquals(source, detail.get("source"), id);
        if (source.equals("adapter")) assertEquals(minutes, detail.get("freshnessMinutes"));
        else assertFalse(detail.containsKey("freshnessMinutes"));
        var interval = monitor.intervalSource(registry.get(id));
        assertEquals(minutes, interval.get("expectedMinutes"));
        assertEquals(source, interval.get("source"));
    }

    @Test
    void mutatedWindowsReachPublicDetailsUnlessAnAdapterSpeaks() throws IOException {
        var monitor = camera("""
            {"non_zigbee":7,"zigbee_mains":12,"zigbee_battery":99}
            """);
        check(monitor, DeviceType.CAMERA, "ha-camera", Map.of(), 7, "catalog_default");
        check(monitor, DeviceType.CAMERA, "z2m-mains", Map.of(), 12, "catalog_default");
        check(monitor, DeviceType.CAMERA, "z2m-cell", Map.of("battery", 0), 99, "catalog_default");
        check(monitor, DeviceType.CAMERA, "z2m-hint", Map.of("battery", 0, "expectedCheckinMinutes", 30), 30, "adapter");
        check(monitor, DeviceType.LOCK, "ha-lock", Map.of(), 15, "unknown");
    }

    @Test
    void sleepingReasonFollowsBatteryEvidenceEvenWithAnAdapterOverride() throws IOException {
        var monitor = camera("""
            {"non_zigbee":7,"zigbee_mains":12,"zigbee_battery":99}
            """);
        check(monitor, DeviceType.CAMERA, "z2m-level", Map.of("battery", 0), 99, "catalog_default");
        check(monitor, DeviceType.CAMERA, "z2m-low", Map.of("battery_low", false), 99, "catalog_default");
        check(monitor, DeviceType.CAMERA, "z2m-power", Map.of("powerSource", "BaTtErY"), 99, "catalog_default");
        check(monitor, DeviceType.CAMERA, "ha-power", Map.of("powerSource", "Battery"), 7, "catalog_default");
        check(monitor, DeviceType.CAMERA, "z2m-hint", Map.of("battery", 0, "expectedCheckinMinutes", 1560),
            1560, "adapter");
        check(monitor, DeviceType.CAMERA, "z2m-short", Map.of("battery_low", false, "expectedCheckinMinutes", 30),
            30, "adapter");
        var details = monitor.getCheckinDetails();
        for (String id : List.of("z2m-level", "z2m-low", "z2m-power", "ha-power", "z2m-hint", "z2m-short")) {
            assertEquals("Battery device is within its expected reporting window; it may sleep between reports.",
                details.get(id).get("reason"), id);
        }
    }

    @Test
    void aTwentySixHourWindowAloneDoesNotImplyBatteryPower() throws IOException {
        var monitor = camera("""
            {"non_zigbee":1560,"zigbee_mains":1560,"zigbee_battery":99}
            """);
        check(monitor, DeviceType.CAMERA, "ha-camera", Map.of(), 1560, "catalog_default");
        check(monitor, DeviceType.CAMERA, "z2m-mains", Map.of("powerSource", "mains"), 1560, "catalog_default");
        check(monitor, DeviceType.CAMERA, "z2m-hint", Map.of("expectedCheckinMinutes", 1560), 1560, "adapter");
        var details = monitor.getCheckinDetails();
        for (String id : List.of("ha-camera", "z2m-mains", "z2m-hint")) {
            assertEquals("Device checked in within its expected reporting window.",
                details.get(id).get("reason"), id);
        }
    }

    @Test
    void aSixMinuteSilenceIsStillOnScheduleWithTheSevenMinuteCameraWindow() throws IOException {
        var monitor = camera("""
            {"non_zigbee":7,"zigbee_mains":10,"zigbee_battery":1560}
            """);
        check(monitor, DeviceType.CAMERA, "ha-camera", Map.of(), 7, "catalog_default");
        registry.update(new DeviceStatus("ha-camera", DeviceType.CAMERA, "camera", "ONLINE",
            Instant.now().minus(Duration.ofMinutes(6)), Map.of(), "cabin"));
        monitor.checkHealth();
        assertEquals("ON_SCHEDULE", monitor.getCheckinDetails().get("ha-camera").get("status"));
    }

    @Test
    void oversizedHintsCannotWrapToAnApparentlyFreshAdapterInterval() throws IOException {
        var monitor = camera("{}");
        for (Number hint : List.of(Long.MAX_VALUE, BigInteger.ONE.shiftLeft(64).add(BigInteger.ONE))) {
            check(monitor, DeviceType.CAMERA, "ha-camera", Map.of("expectedCheckinMinutes", hint), 5, "unknown");
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"null", "{}", "[]", "false", "0", "-1", "7.5", "\"7\"",
        "9223372036854775808", "9223372036854775809", "9223372036854775807", "51240955760304311"})
    void invalidSelectedValueCannotBorrowAnotherCase(String invalid) throws IOException {
        var monitor = camera("""
            {"non_zigbee":%s,"zigbee_mains":12,"zigbee_battery":%s}
            """.formatted(invalid, invalid));
        check(monitor, DeviceType.CAMERA, "ha-camera", Map.of(), 5, "unknown");
        check(monitor, DeviceType.CAMERA, "z2m-cell", Map.of("battery_low", false), 1560, "unknown");
        check(monitor, DeviceType.CAMERA, "z2m-mains", Map.of(), 12, "catalog_default");
    }

    @ParameterizedTest
    @ValueSource(strings = {"null", "{}", "[]", "false"})
    void absentOrMalformedWindowsKeepBuiltIns(String windows) throws IOException {
        var monitor = camera(windows);
        check(monitor, DeviceType.CAMERA, "ha-camera", Map.of(), 5, "unknown");
        check(monitor, DeviceType.CAMERA, "z2m-mains", Map.of(), 10, "unknown");
    }

    @Test
    void unavailableCatalogKeepsEachFallbackWithoutClaimingACatalogHit() {
        var catalog = new DeviceCatalogService("", new ClassLoader(null) {});
        assertEquals("unavailable", catalog.source());
        var monitor = monitor(catalog);
        check(monitor, DeviceType.CAMERA, "ha-camera", Map.of(), 5, "unknown");
        check(monitor, DeviceType.LOCK, "ha-lock", Map.of(), 15, "unknown");
        check(monitor, DeviceType.CO_SENSOR, "ha-co", Map.of(), 30, "unknown");
        check(monitor, DeviceType.LOCK, "z2m-mains", Map.of(), 10, "unknown");
        check(monitor, DeviceType.LOCK, "z2m-cell", Map.of("battery", 0), 1560, "unknown");
        check(monitor, DeviceType.LOCK, "z2m-hint", Map.of("expectedCheckinMinutes", 30), 30, "adapter");
    }
}
