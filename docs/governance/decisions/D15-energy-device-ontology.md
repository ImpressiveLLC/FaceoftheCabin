# D15 — Energy Device Ontology

> Part of [ontology-decisions.md](ontology-decisions.md). See that file's header for edit rules, axioms and WSJF formula.


shipped 2026-09-05

Nate sees devices labeled "Energy" in the UI with no indication of what they are, where they are, or what they're called. These are Zigbee smart outlets/plugs reporting power consumption — the ontology has no vocabulary for them, so they appear nameless and locationless in every view.

**Resolution:** Add energy measurement types to the controlled vocabulary, introduce an outlet/smart_plug device class, add user-facing name properties to Device, and define non-negotiable UI display rules for energy service entities.

**Shipped and live-verified (Code, 2026-09-05):** [de4084a](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/de4084a). Root cause was purely display-layer, confirmed live: `kpiTileFor`'s `POWER_METER` case hardcoded `label: "Energy"` (never `device.name` or a curated label, unlike every sibling tile type) and read `device.attributes.state_w` — a field that doesn't exist on either real Third Reality smart plug. Live data confirmed the real keys are `power`/`energy`/`current`/`voltage`, already flowing correctly the whole time. Also fixed real drift found while extending the vocabulary: `Zigbee2MqttAdapter` had its own independent, un-synced duplicate of the measurement_type vocabulary despite `D7MeasurementTypes`' own doc comment already claiming it was shared — it now calls that class directly.  
  
**Delivered:** `power`/`energy`/`current`/`voltage` added to the controlled vocabulary (D7MeasurementTypes) and `DeviceType.telemetryFields()`; tile label now `curatedLabel("power") || device.name`, matching every other measurement-type tile; tile value combines power (primary) + energy (secondary) into one line, matching the existing temperature+humidity combo pattern; voltage/current kept off the compact tile per the "tertiary/collapsed" rule but made chartable via new Sensor History field options; curated labels seeded for the two real plugs ("Mech Room Heater Power", "Breaker Box Switch Power").  
  
**Deliberately not built this pass — flagged, not silently skipped:** a separate `Device.device_class`/`user_provided_name`/`device_name_from_system` schema. `DeviceType` already serves the categorization role `device_class` would add, and Z2M's `friendly_name` (already `device.name`) already is the user-editable identity for both real devices — confirmed live there's no concrete case today where the split would change behavior. The "{Area} Outlet — {measurement}" display_label template is illustrative, not literal: there's no populated Area field for either device yet (a real column, but nothing writes it for Zigbee devices), and per the same curation discipline already used for D13's seeds ("Kitchen Humidity", not "Kitchen Sensor — Humidity"), a specific name beats a fabricated one. 279 frontend + 368 backend tests green.

### measurement_type controlled vocabulary additions (extends D7/D13)

| Value     | Meaning                                 | Unit        |
|-----------|-----------------------------------------|-------------|
| `power`   | Real-time power draw                    | W (watts)   |
| `energy`  | Cumulative consumption since last reset | kWh         |
| `current` | Electrical current                      | A (amperes) |
| `voltage` | Line voltage                            | V (volts)   |

### New entity taxonomy (L2 Semantic layer extension)

| Property                         | Layer       | Description                                                                                                                                                 |
|----------------------------------|-------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `Device.device_class`            | L2 Semantic | Device type from controlled vocabulary. New values: `outlet`, `smart_plug`. Z2M adapter recognizes outlet/plug device types and tags them at pairing time.  |
| `Device.user_provided_name`      | L2 Semantic | The human label the admin assigned in Z2M or HA (if set). Persisted verbatim. This is the user's own name for the device — never overwritten by the system. |
| `Device.device_name_from_system` | L2 Semantic | The Z2M/HA assigned name. Fallback when `user_provided_name` is absent.                                                                                     |

### UI display rules (non-negotiable)

**Device name:** Show `user_provided_name` if set; fall back to `device_name_from_system`. Never show the raw entity_id as the primary label.

**Area — show when known, omit gracefully when null:** Show `Area` (location) alongside the device name on any sensor card or list entry when it is populated. Omit gracefully when null — do not show "null" or an empty label. *Shipped and live-verified 2026-09-05 (Code, [e53e481](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/e53e481)), WSJF \#1 from Cowork's Sprint 5 handover: `DeviceRegistry.withOntologyMetadata()` now surfaces `DeviceMetadata.area` into `/api/devices`'s `attributes.area` (omitted entirely when unset, per this rule's own "omit gracefully" text — no bare `"area": null`). New `PATCH /api/devices/{id}/area`; `DmDeviceRow`/`DmDeviceDetail`/SensorHistoryPanel's Topic-tab chips all show it; a new `DmAreaEditor` in `DmEditForm` writes it. **Deviation flagged, not silently resolved:** no adapter write path was built — Z2M's real `bridge/devices` payload carries no area/location field, and `friendly_name` is the same string that already becomes a device's `entity_id`, so deriving area from it would be the exact "fabricate area from entity_id" anti-pattern this same rule's hard-rule sibling forbids. Admin PATCH is the only write path for now — open question for Cowork/product on whether that's permanent or a real upstream location signal is still wanted. Also: `upsert()`'s COALESCE-based write can't clear an existing area (shared constraint with manufacturer/model), so the endpoint 400s on blank rather than pretending to clear. 9 new backend + 6 new frontend tests, live-verified end-to-end against `z2m-motion_entry` in production.*

**ServiceEntity.display_label format for energy:** `"{Area} Outlet — {measurement}"`. Example: "Living Room Outlet — Power", not "energy_monitor_1_power". Same non-negotiable display_label rule as D13.

**Sensor card layout for outlets:** Device type ("Smart Outlet") + Area + user name as card header. Current power draw (watts) as the primary metric. Energy (kWh) is secondary. Voltage and current are tertiary/collapsed by default.

**⚠ voltage/current topic assignment requires device context:** `voltage` and `current` are dual-use measurement_types — they appear on smart outlets (power monitoring) *and* on battery-powered sensors (battery health diagnostics). The `energy` topic assignment for these two types must be conditioned on `DeviceType.POWER_METER` only. Battery voltage/current from any other device type must resolve to `reports_to: []` (no topic assignment). Fix location: capture layer in `Zigbee2MqttAdapter` or, equivalently, the `topicFor()` mapping must accept device context as a second parameter for these two types. Ratified 2026-09-05.

------------------------------------------------------------------------

