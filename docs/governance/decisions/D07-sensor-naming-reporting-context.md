# D7 — Sensor Naming & Reporting Context

> Part of [ontology-decisions.md](ontology-decisions.md). See that file's header for edit rules, axioms and WSJF formula.


done

**Resolution: Option B** — keep primitive device name, derive semantic data elements per measurement type. Renaming breaks entity_ids, violating D1.

### New Ontology Properties (L2/L3)

| Property                  | Layer          | Description                                                                       |
|---------------------------|----------------|-----------------------------------------------------------------------------------|
| `Device.capabilities[]`   | L2 Semantic    | All measurement types this physical device produces                               |
| `Entity.measurement_type` | L3 Observation | Controlled vocab (14 types in `D7MeasurementTypes`): temperature, humidity, co2, air_quality_index, co, pressure, power, battery, energy, current, voltage, occupancy, contact, water_leak. `rssi` is a diagnostic field, not a measurement type (DL-2026-11-09-01) |
| `Entity.derived_from`     | L3 Observation | Parent device entity_id stem                                                      |
| `Entity.reports_to[]`     | L3→L4          | Named reporting log/chart categories this entity feeds                            |

**Reporting context rule:** Select by `measurement_type`, not device name pattern-matching.

✓ Sprint 1 (2026-08-30): D7 entity schema properties and device repo class wired to Postgres — shipped and verified live on M920q.

------------------------------------------------------------------------

