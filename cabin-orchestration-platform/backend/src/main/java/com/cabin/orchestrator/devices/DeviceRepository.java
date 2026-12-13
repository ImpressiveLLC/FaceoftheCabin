package com.cabin.orchestrator.devices;

import com.cabin.orchestrator.devices.model.DeviceMetadata;

import java.util.Map;
import java.util.Optional;

/**
 * Persists the D1/D6/D7 real-column device facts (issue #30) and the D4
 * generic provenance mixin (issue #33) -- separate from DeviceLifecycleStore,
 * which owns human-editable config (location, enabled, room) and creates the
 * `device` row in the first place. upsert() only updates an existing row's
 * metadata columns; it is a no-op for a device_id with no row yet (an
 * undecided candidate -- see the known candidate-persistence gap this
 * doesn't attempt to close).
 */
public interface DeviceRepository {
    void upsert(String deviceId, DeviceMetadata metadata);
    /**
     * upsert() for a discovery pass, which repeats: when it would change no value, the row, its last modifier and its
     * version stay as they are.
     */
    default void upsertDiscovered(String deviceId, DeviceMetadata metadata) { upsert(deviceId, metadata); }
    /**
     * Writes the manufacturer only where the stored one is absent or blank, in one step, so that a weaker source cannot
     * replace a value already there. Stores that keep no metadata have nothing to fill.
     */
    default void fillManufacturer(String deviceId, String manufacturer) {}
    Optional<DeviceMetadata> find(String deviceId);
    Map<String, DeviceMetadata> loadAll();
}
