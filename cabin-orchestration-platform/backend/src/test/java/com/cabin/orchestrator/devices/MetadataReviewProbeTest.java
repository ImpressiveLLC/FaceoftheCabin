package com.cabin.orchestrator.devices;

import com.cabin.orchestrator.devices.model.*;
import org.junit.jupiter.api.Test;

import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

/** Review probes for 1c393f5a. Fake stores only; each asserts what a person would expect. */
class MetadataReviewProbeTest {

    private final Map<String, DeviceMetadata> rows = new LinkedHashMap<>();
    private int writes;
    private boolean failOnce;

    private final DeviceLifecycleStore store = new DeviceLifecycleStore() {
        final Map<String, DeviceLifecycleRecord> records = new LinkedHashMap<>();
        @Override public Map<String, DeviceLifecycleRecord> loadAll() { return Map.copyOf(records); }
        @Override public void save(DeviceLifecycleRecord record) {
            records.put(record.descriptor().deviceId(), record);
            rows.putIfAbsent(record.descriptor().deviceId(), row(null, null));
        }
        @Override public void delete(String deviceId) { records.remove(deviceId); rows.remove(deviceId); }
    };

    private final DeviceRepository repository = new DeviceRepository() {
        @Override public void upsert(String id, DeviceMetadata next) {
            if (!rows.containsKey(id)) return;
            if (failOnce) { failOnce = false; throw new IllegalStateException("metadata write failed"); }
            writes++;
            DeviceMetadata old = rows.get(id);
            rows.put(id, row(next.manufacturer() == null ? old.manufacturer() : next.manufacturer(),
                next.model() == null ? old.model() : next.model()));
        }
        @Override public void fillManufacturer(String id, String maker) {
            DeviceMetadata old = rows.get(id);
            if (old != null && (old.manufacturer() == null || old.manufacturer().isBlank())) {
                writes++;
                rows.put(id, row(maker, old.model()));
            }
        }
        @Override public Optional<DeviceMetadata> find(String id) { return Optional.ofNullable(rows.get(id)); }
        @Override public Map<String, DeviceMetadata> loadAll() { return Map.copyOf(rows); }
    };

    private static DeviceMetadata row(String manufacturer, String model) {
        return new DeviceMetadata(manufacturer, model, null, null, null, null, "system", null, 0);
    }

    private final DeviceRegistry registry = new DeviceRegistry(List.of(), store, repository);
    private static final Map<String, Object> MAKER = Map.of("vendor", "Fixture Works", "model", "FX-1");

    private static DeviceDescriptor device(String adapter) {
        return new DeviceDescriptor("fixture", "Fixture", DeviceType.MOTION_SENSOR,
            Set.of(DeviceCapability.PRESENCE), adapter, "fixture/topic", false, "cabin");
    }
    private void seen(String adapter, Map<String, Object> attributes) {
        registry.registerCandidate(device(adapter), attributes);
    }
    private void act(DeviceLifecycleAction action) { registry.applyLifecycleAction("fixture", action); }
    private String maker() { return rows.get("fixture").manufacturer(); }

    @Test void deferThenAcceptKeepsMaker() {
        seen("mqtt", MAKER); act(DeviceLifecycleAction.DEFER); act(DeviceLifecycleAction.ACCEPT);
        assertEquals("Fixture Works", maker());
    }
    @Test void aFailedMetadataWriteCanBeRetried() {
        seen("mqtt", MAKER); failOnce = true;
        try { act(DeviceLifecycleAction.ACCEPT); } catch (IllegalStateException expected) { }
        act(DeviceLifecycleAction.ACCEPT);
        assertEquals("Fixture Works", maker());
    }
    @Test void aFailedMetadataWriteDoesNotFailAnAcceptanceThatWasSaved() {
        seen("mqtt", MAKER); failOnce = true;
        assertDoesNotThrow(() -> act(DeviceLifecycleAction.ACCEPT));
    }
    @Test void weakerMakerFillsOnlyAnEmptyColumn() {
        seen("ha_rest", Map.of("manufacturer", "Weak Maker")); act(DeviceLifecycleAction.ACCEPT);
        assertEquals("Weak Maker", maker());
    }
    @Test void weakerMakerNeverReplacesAStoredOne() {
        seen("ha_rest", Map.of("manufacturer", "Weak Maker"));
        registry.saveConfiguration("fixture", "Renamed", false);
        rows.put("fixture", row("Stored", null));
        act(DeviceLifecycleAction.ACCEPT);
        assertEquals("Stored", maker());
    }
    @Test void noReportedIdentityMeansNoWrite() {
        seen("mqtt", Map.of()); act(DeviceLifecycleAction.ACCEPT);
        registry.saveConfiguration("fixture", "Renamed", true);
        assertEquals(0, writes);
    }
    @Test void laterSavesDoNotReplayCandidateValues() {
        seen("mqtt", MAKER); act(DeviceLifecycleAction.ACCEPT);
        rows.put("fixture", row("Newer", "N-2"));
        registry.saveConfiguration("fixture", "Renamed", true);
        assertEquals("Newer", maker());
    }
    @Test void anEnablingSaveThatFailedToEnrichCanBeRetriedByAccept() {
        seen("mqtt", MAKER); failOnce = true;
        registry.saveConfiguration("fixture", "Hall", true);
        act(DeviceLifecycleAction.ACCEPT);
        assertEquals("Fixture Works", maker());
    }
    @Test void aLaterRepublishFillsAfterAFailure() {
        seen("mqtt", MAKER); failOnce = true;
        registry.saveConfiguration("fixture", "Hall", true);
        seen("mqtt", MAKER);
        assertEquals("Fixture Works", maker());
    }
    @Test void aStoredMakerIsNotPairedWithAnotherMakersModel() {
        seen("mqtt", Map.of()); registry.saveConfiguration("fixture", "Renamed", false);
        rows.put("fixture", row("Stored", null));
        seen("mqtt", Map.of());
        rows.put("fixture", row("Stored", null));
        registry.update(new DeviceStatus("fixture", DeviceType.MOTION_SENSOR, "Renamed", "ONLINE",
            java.time.Instant.now(), new LinkedHashMap<>(Map.of("vendor", "Other", "model", "X-9")), "cabin"));
        act(DeviceLifecycleAction.ACCEPT);
        assertNull(rows.get("fixture").model());
    }

    @Test void replacementCannotRetryTheOldEndpointsIdentity() {
        seen("mqtt", MAKER);
        DeviceStatus old = registry.get("fixture");
        registry.registerConfiguredDevice(new DeviceDescriptor("fixture", "New", DeviceType.MOTION_SENSOR,
            Set.of(DeviceCapability.PRESENCE), "mqtt", "other/topic", true, "cabin"));
        registry.update(old);
        act(DeviceLifecycleAction.ACCEPT);
        assertNull(maker());
        assertNull(rows.get("fixture").model());
    }

    @Test void runtimeValuesCannotCreateDiscoveryMetadata() {
        seen("mqtt", Map.of());
        registry.update(new DeviceStatus("fixture", DeviceType.MOTION_SENSOR, "Fixture", "ONLINE",
            java.time.Instant.now(), MAKER, "cabin"));
        act(DeviceLifecycleAction.ACCEPT);
        assertNull(maker());
    }

    @Test void sameTopicWithDifferentIeeeDiscardsPendingProduct() {
        seen("mqtt", Map.of("vendor", "Old", "model", "Old-1", "ieeeAddress", "0x01"));
        seen("mqtt", Map.of("ieeeAddress", "0x02"));
        act(DeviceLifecycleAction.ACCEPT);
        assertNull(maker());
        assertNull(rows.get("fixture").model());
    }

    @Test void blankRediscoveryAfterDeferPreservesProduct() {
        seen("mqtt", MAKER);
        act(DeviceLifecycleAction.DEFER);
        seen("mqtt", Map.of("vendor", " "));
        act(DeviceLifecycleAction.ACCEPT);
        assertEquals("Fixture Works", maker());
    }

    @Test void blankRediscoveryAfterFailurePreservesRetry() {
        seen("mqtt", MAKER);
        failOnce = true;
        act(DeviceLifecycleAction.ACCEPT);
        seen("mqtt", Map.of());
        act(DeviceLifecycleAction.ACCEPT);
        assertEquals("Fixture Works", maker());
    }

    @Test void failedRepublishPreservesRetry() {
        seen("mqtt", MAKER);
        failOnce = true;
        act(DeviceLifecycleAction.ACCEPT);
        failOnce = true;
        assertThrows(IllegalStateException.class, () -> seen("mqtt", MAKER));
        act(DeviceLifecycleAction.ACCEPT);
        assertEquals("Fixture Works", maker());
    }
}
