package com.cabin.orchestrator.integrations.homeassistant.identity;

import java.util.List;

/**
 * W-84: the inputs an offline identity report would need. A contract for synthetic fixtures, not a description of what
 * the platform stores. Each field says where it could come from on main today. A null field is missing evidence.
 */
final class IdentityFixture {

    private IdentityFixture() {}

    /**
     * What a channel measures, as established apart from its class, unit and name. NOTHING CAPTURED TODAY SUPPLIES
     * THIS: an ambient temperature and a dew point can carry the same class, unit and Home Assistant device.
     */
    enum Quantity { AMBIENT_TEMPERATURE, DEW_POINT }

    /**
     * How a poll ended. NOT RECORDED TODAY: a failed or tokenless state read returns the same empty list as a site
     * with no entities, and a failed template returns an empty map.
     */
    enum Outcome { COMPLETE, PARTIAL, FAILED }

    /**
     * An existing record. {@code entityId} and {@code site} are in the durable record. {@code haDeviceId},
     * {@code deviceClass} and {@code unit} are only in memory and in published event payloads.
     */
    record Remembered(String entityId, String site, String haDeviceId, String deviceClass, String unit,
                      Quantity quantity) {}

    /** One entity in a poll. {@code state} is the raw Home Assistant state string. */
    record Seen(String entityId, String state, String haDeviceId, String deviceClass, String unit, Quantity quantity) {}

    /** One site's poll. */
    record Poll(String site, Outcome outcome, List<Seen> entities) {}
}
