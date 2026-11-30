package com.cabin.orchestrator.devices;

import java.time.Instant;
import java.util.Map;

/**
 * W-181: report intervals a signed-in person declared for a device. A declaration says how long a reading may still be
 * called current; it never changes when the device is called late or missed. {@code setBy} is an account address and
 * must never be returned by an open route.
 */
public interface CheckinDeclarations {

    record Declaration(String deviceId, int minutes, String setBy, Instant setAt) {}

    Map<String, Declaration> all();

    void put(Declaration declaration);

    void remove(String deviceId);

    /** No declarations; writes are refused. For tests and callers that do not store any. */
    CheckinDeclarations NONE = new CheckinDeclarations() {
        @Override public Map<String, Declaration> all() { return Map.of(); }
        @Override public void put(Declaration declaration) { throw new UnsupportedOperationException("no store"); }
        @Override public void remove(String deviceId) { throw new UnsupportedOperationException("no store"); }
    };
}
