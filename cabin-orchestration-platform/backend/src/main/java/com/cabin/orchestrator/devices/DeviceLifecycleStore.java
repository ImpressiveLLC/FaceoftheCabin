package com.cabin.orchestrator.devices;

import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import java.util.Map;

/** Persistence boundary used before applying human-authored lifecycle changes in memory. */
public interface DeviceLifecycleStore {
    Map<String, DeviceLifecycleRecord> loadAll();
    void save(DeviceLifecycleRecord record);
    // Private to discovery. Stores without evidence of a single observation fail closed.
    default void rememberLookupPair(DeviceDescriptor device, String vendor, String model) {}
    default void forgetLookupPair(String deviceId) {}
    default Map<String, Object> lookupPair(DeviceDescriptor device) { return Map.of(); }

    void delete(String deviceId);
}
