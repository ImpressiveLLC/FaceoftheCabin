# D16 — Reporting Topics IA

> Part of [ontology-decisions.md](ontology-decisions.md). See that file's header for edit rules, axioms and WSJF formula.


Sprint 4 — complete

The existing reporting UI risks becoming a sprawling dropdown of 15+ measurement types as the platform grows. The design principle here: organize reporting around **user questions**, not device types or measurement_type lists.

**Resolution:** Pivot the entire reporting IA around five user-question-driven Topics. Each Topic maps to a `reports_to[]` controlled vocabulary value. No UI dropdown of raw measurement_types — the Topic picker is the only navigation layer.

**Fully implemented and live-verified 2026-09-05 (Code), ratified 2026-09-05 (Cowork):** [add8a75](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/add8a75) → [2f38b23](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/2f38b23) → [3a9f9e1](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/3a9f9e1). All three assignable topics are wired: `comfort_air` (temperature/humidity/co/co2/air_quality_index), `energy` (power/energy/current/voltage, gated to real `POWER_METER` devices only), and `security_presence` (motion/contact/leak, gated to the matching DeviceType). `reportsTo` is computed at read time in `DeviceController.ReportingRelationshipView` (not a stored column, not on the raw `DeviceReportingRelationship` record — it needs device-type context that record doesn't carry). `alert_history`/`occupancy` deliberately have no per-service wiring — see the Discrepancy Log below for why. Live-verified: `z2m-motion_entry`'s occupancy, both door contacts' `contact`, and `z2m-leak_mech_room`'s `water_leak` all resolve `security_presence`; the two door sensors' incidental battery `voltage` now correctly resolves no topic (previously mislabeled `energy`); `z2m-heater_mech_room`'s real `power` still resolves `energy`. 374 backend tests green.

**Topic-picker UI shipped and live-verified 2026-09-05 (Code):** [380d227](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/380d227), deployed live at `cabin.unicornpingpong.com`. `SensorHistoryPanel`'s field/measurement `<select>` is now scoped under a 5-tab horizontal strip (Comfort & Air / Security & Presence / Energy / Alert History / Occupancy), 1:1 with the Topic table above — no more raw dropdown of every measurement_type. Unconditional fields (everything except voltage/current) resolve from a static frontend mirror of `ReportingTopics.UNAMBIGUOUS_BY_MEASUREMENT_TYPE`; voltage/current ask the real `reportsTo` the backend already computes via `/api/devices/reporting-relationships`, so a battery sensor's own voltage reading can never surface under the Energy tab (browser-verified live against the two real Third Reality plugs vs. the door contacts' battery voltage). Security & Presence and Occupancy have zero chartable numeric fields today (binary state changes; Sprint 5 design work respectively) and say so honestly rather than rendering an empty picker — Occupancy's tab is additionally disabled/grayed "Soon", unclickable. Alert History surfaces the existing `GET /api/alerts/active` snapshot inline (current active alerts, explicitly labeled as not a full historical log — no dedicated alert-history endpoint exists yet). 5 new frontend tests (284 total green); live-verified against real production data on all four reachable tabs, including a real active WARN alert.

**Ratified (Cowork, 2026-09-05):** Topic-picker tab-strip is the agreed-on design — 5 horizontal tabs (Comfort & Air / Security & Presence / Energy / Alert History / Occupancy), 1:1 with the D16 Topic table, replacing the raw field \<select\> entirely. Static frontend mirror of `UNAMBIGUOUS_BY_MEASUREMENT_TYPE` for unconditional fields; `/api/devices/reporting-relationships` for voltage/current context — implementation shape confirmed correct. D16 is fully complete end-to-end.

**Cowork decisions ratified 2026-09-05 (resolves all 4 Discrepancy Log items — all confirmed and complete):**

1.  **reports_to\[\] shape — computed-singular ratified and built.** No measurement_type under the current 5-topic scheme needs dual Topic assignment. The spec's array notation was defensive overdesign. Computed, singular, resolved with device-type context at read time, is the ratified implementation. If a future type genuinely needs two Topics, revisit then.
2.  **alert_history and occupancy — pure computed views, not per-service assignments.** These two Topics do not belong in `reports_to[]` at the per-service level at all. `alert_history` is a view over the alert event log (all types); `occupancy` is an aggregate inference over motion + contact patterns (Sprint 5 scope). Neither is a property any single ServiceEntity has.
3.  **Binary-device capture extension — in D16 scope, built.** `Zigbee2MqttAdapter` now captures binary (motion/contact/leak) exposes into `device_reporting_relationship`, DeviceType-keyed (MOTION_SENSOR / CONTACT_SENSOR / WATER_LEAK_SENSOR) exactly as decided, live-verified. See Discrepancy Log.
4.  **voltage/current topic assignment — fixed at capture-time resolution.** `energy` topic is conditioned on `DeviceType.POWER_METER` only, live-verified. See Discrepancy Log.

### Five Reporting Topics

| Topic                   | User question                | Primary measurement_types              | reports_to\[\] value |
|-------------------------|------------------------------|----------------------------------------|----------------------|
| **Comfort & Air**       | What are conditions like?    | temperature, humidity, co, air_quality | `comfort_air`        |
| **Security & Presence** | Who's there / what happened? | motion, contact, leak + alert log      | `security_presence`  |
| **Energy**              | What's being used?           | power, energy, current, voltage        | `energy`             |
| **Alert History**       | What went wrong / when?      | all types → alert event log            | `alert_history`      |
| **Occupancy**           | How busy is it?              | aggregate motion + contact patterns    | `occupancy`          |

### Sprint 4 implementation scope

- Seed the five `reports_to[]` taxonomy values as controlled vocab constants in the codebase
- Wire existing humidity/temp/CO `ServiceEntity.reports_to[]` entries to `comfort_air`
- Wire motion/contact/leak entries to `security_presence`
- Wire D15 energy measurement_type entries to `energy`

### Presence/Occupancy logging (Sprint 5 design — not yet implemented)

Each motion trigger and contact state change is already an observation in the observations table. Occupancy inference: aggregate motion + contact → `{state: occupied|unoccupied|unknown, confidence: low|medium|high, observed_at, expires_at}`.

- No named individuals, no precise location (per D11 boundary contract)
- Do not implement automatic physical actions from presence inference without adult confirmation
- Log to a separate `presence_states` table or add `inferred_presence` as a derived observation type
- Expires quickly — configurable TTL, default 30 min with no new motion

**What NOT to build:** A UI dropdown listing all 15+ measurement_types. The Topic picker is the only navigation. Adding a raw measurement_type selector would revert to the pattern this decision exists to prevent.

------------------------------------------------------------------------

