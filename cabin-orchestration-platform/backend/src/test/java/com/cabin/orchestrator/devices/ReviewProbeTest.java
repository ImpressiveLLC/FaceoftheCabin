package com.cabin.orchestrator.devices;

import com.cabin.orchestrator.devices.model.*;
import org.junit.jupiter.api.Test;

import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

/** Review probes for w17-641572e2. Each asserts the behaviour a person would expect. */
class ReviewProbeTest {
    static final String ID = "netscan-fixture_widget", OLD = "192.0.2.10:80", NEW = "192.0.2.99:80";

    static final class Store implements DeviceLifecycleStore {
        final Map<String, DeviceLifecycleRecord> records = new LinkedHashMap<>();
        public Map<String, DeviceLifecycleRecord> loadAll() { return Map.copyOf(records); }
        public void save(DeviceLifecycleRecord r) {
            Map<String, Object> extras = new LinkedHashMap<>();
            var before = records.get(r.descriptor().deviceId());
            if (before != null) extras.putAll(before.extraAttributes());
            extras.putAll(r.extraAttributes());
            records.put(r.descriptor().deviceId(), new DeviceLifecycleRecord(r.descriptor(), r.lifecycleState(),
                r.configurationAsserted(), extras));
        }
        public void delete(String id) { records.remove(id); }
    }

    final Store store = new Store();
    DeviceRegistry registry = new DeviceRegistry(List.of(), store);

    static DeviceDescriptor at(String connection, boolean enabled) {
        return new DeviceDescriptor(ID, "Fixture Widget", DeviceType.HOME_ASSISTANT_ENTITY,
            Set.of(DeviceCapability.TELEMETRY), "http_poll", connection, enabled, "home");
    }
    void scan(String connection, String type, String host) {
        Map<String, Object> found = new LinkedHashMap<>();
        if (type != null) found.put("serviceType", type);
        if (host != null) found.put("host", host);
        registry.registerCandidate(at(connection, false), found);
    }
    String locator() { return registry.descriptorsByConnectionString(OLD).isEmpty() ? NEW : OLD; }
    Object flag() { return registry.get(ID).attributes().get("identityReview"); }
    void restart() { registry = new DeviceRegistry(List.of(), store); }
    /** An accepted record as main writes it today: no identity extras. */
    void legacy() {
        store.save(new DeviceLifecycleRecord(at(OLD, false), DeviceLifecycleState.AVAILABLE, false));
        restart();
    }

    @Test void legacyMoveRequiresReviewWithoutKnownService() {
        legacy();
        scan(NEW, "_w._tcp", "w.local");
        assertEquals(OLD, locator());
        assertEquals(true, flag());
    }
    @Test void anUnverifiedFirstScanCannotAuthorizeALaterMove() {
        legacy();
        scan(OLD, "_w._tcp", "w.local");
        scan(NEW, "_w._tcp", "w.local");
        assertEquals(OLD, locator());
        assertEquals(true, flag());
    }
    @Test void legacyOtherServiceAtSameAddressIsFlagged() {
        legacy(); scan(OLD, "_w._tcp", "w.local"); scan(OLD, "_other._tcp", "other.local");
        assertEquals("_w._tcp", registry.get(ID).attributes().get("serviceType"), "first seen kept");
        assertEquals(true, flag());
    }
    @Test void legacyFirstScanIsNotTrustedSilently() { legacy(); scan(OLD, "_other._tcp", "other.local"); assertEquals(true, flag()); }
    @Test void scanMissingHostAtSameAddressIsNotAConflict() {
        scan(OLD, "_w._tcp", "w.local"); registry.applyLifecycleAction(ID, DeviceLifecycleAction.ACCEPT);
        scan(OLD, "_w._tcp", null); assertNull(flag());
    }
    @Test void newHostAndNewAddressRequireReview() {
        scan(OLD, "_w._tcp", null);
        registry.applyLifecycleAction(ID, DeviceLifecycleAction.ACCEPT);
        scan(NEW, "_w._tcp", "newcomer.local");
        assertEquals(true, flag());
        assertEquals(OLD, locator());
        registry.saveConfiguration(ID, "Renamed", false);
        restart();
        assertEquals(OLD, locator());
        assertFalse(registry.get(ID).attributes().containsKey("host"));
    }

    @Test void hostlessDeviceDhcpMoveIsFollowed() {
        scan(OLD, "_w._tcp", null); registry.applyLifecycleAction(ID, DeviceLifecycleAction.ACCEPT);
        scan(NEW, "_w._tcp", null); assertEquals(NEW, locator());
    }
    @Test void flagStaysAfterAMatchingScan() {
        scan(OLD, "_w._tcp", "w.local"); registry.applyLifecycleAction(ID, DeviceLifecycleAction.ACCEPT);
        scan(NEW, "_other._tcp", "other.local"); scan(OLD, "_w._tcp", "w.local");
        assertEquals(true, flag()); assertEquals(OLD, locator());
    }
    @Test void flagSurvivesAStaleSnapshotUpdate() {
        scan(OLD, "_w._tcp", "w.local"); registry.applyLifecycleAction(ID, DeviceLifecycleAction.ACCEPT);
        DeviceStatus stale = registry.get(ID);
        scan(NEW, "_other._tcp", "other.local"); registry.update(stale);
        assertEquals(true, flag());
    }
    @Test void savedCandidateIsGuarded() {
        scan(OLD, "_w._tcp", "w.local"); registry.saveConfiguration(ID, "My widget", false);
        scan(NEW, "_other._tcp", "other.local"); assertEquals(OLD, locator());
    }
    @Test void deferThenAcceptKeepsIdentity() {
        scan(OLD, "_w._tcp", "w.local"); registry.applyLifecycleAction(ID, DeviceLifecycleAction.DEFER);
        registry.applyLifecycleAction(ID, DeviceLifecycleAction.ACCEPT);
        assertEquals("_w._tcp", store.records.get(ID).extraAttributes().get("serviceType"));
    }
    @Test void putToAnotherEndpointLeavesNoStaleIdentity() {
        scan(OLD, "_w._tcp", "w.local"); registry.applyLifecycleAction(ID, DeviceLifecycleAction.ACCEPT);
        registry.registerConfiguredDevice(at(NEW, true));
        assertNoOldIdentity();
        restart();
        assertNoOldIdentity();
    }
    private void assertNoOldIdentity() {
        assertEquals(NEW, locator());
        for (String key : List.of("description", "serviceType", "host")) {
            assertFalse(registry.get(ID).attributes().containsKey(key), key);
            assertEquals("", store.records.get(ID).extraAttributes().getOrDefault(key, ""));
        }
    }

    @Test void movedCandidateDoesNotInheritHostOrFollowItBackAfterReload() {
        scan(OLD, "_w._tcp", "old.local");
        scan(NEW, "_w._tcp", null);
        registry.applyLifecycleAction(ID, DeviceLifecycleAction.ACCEPT);
        restart();
        assertFalse(registry.get(ID).attributes().containsKey("host"));
        scan(OLD, "_w._tcp", "old.local");
        assertEquals(NEW, locator());
        assertEquals(true, flag());
    }

    @Test void scannerCannotReplaceAnExplicitlyConfiguredAdapter() {
        scan(OLD, "_w._tcp", "old.local");
        registry.applyLifecycleAction(ID, DeviceLifecycleAction.ACCEPT);
        var replacement = new DeviceDescriptor(ID, "Manual", DeviceType.HOME_ASSISTANT_ENTITY,
            Set.of(DeviceCapability.TELEMETRY), "mqtt", "fixture/manual", true, "home");
        registry.registerConfiguredDevice(replacement);
        scan(NEW, "_w._tcp", "other.local");
        registry.saveConfiguration(ID, "Manual", true, Map.of("room", "Office"));
        restart();
        assertEquals(replacement, store.records.get(ID).descriptor());
        assertEquals("Office", registry.get(ID).attributes().get("room"));
    }
}
