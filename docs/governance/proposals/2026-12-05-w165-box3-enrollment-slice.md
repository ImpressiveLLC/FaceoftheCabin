# W-165 first slice: Box 3 mass-concentration vocabulary and channel mapping (prerequisite, not enrollment)

Status: implemented, in review. Code, 5 Dec 2026, per Cowork's ACTION CODE on #656 (7450615276, deadlines tightened in 7450649691). Ruling basis: D29 N2 (an unmatched or candidate device publishes no telemetry or workflows) and N3 as amended in #700 for the 12 box-3 none-cohort sources.

## What this slice is, and is not

It is the vocabulary and mapping prerequisite of the W-84 gate for three of the seven Box 3 air-quality sources. It is **not** completed catalog-native enrollment (S7): no source is assigned, no D28 name is applied, and the seven sources still need Nate's assignment in Device Manager after this lands (Codex 7450902042, Cowork 7450787923).

## Interim release impact until #697 lands (read this before merging)

Discovery today publishes telemetry for any changed candidate; #697 (held) is the change that stops it. So until #697 merges, deploying this slice **does** store `pm1`, `pm4` and `pm10` readings from these three candidates into telemetry and into workflow inputs, which today they do not. Nothing is assigned or enabled by it, and no rule reads these fields. D29 N3 as amended in #700 allows recording to continue for the twelve sources; this slice adds three stored fields to that recording. After #697 merges, a source publishes only once Nate assigns it.

## What this slice does

| Source (Box 3, cabin) | Before | After |
|---|---|---|
| SEN66 PM1.0 | generic entity, no stored field | `PM1_SENSOR`, field `pm1` |
| SEN66 PM4.0 | generic entity, no stored field | `PM4_SENSOR`, field `pm4` |
| SEN66 PM10 | generic entity, no stored field | `PM10_SENSOR`, field `pm10` |

- Vocabulary: `pm1`, `pm4`, `pm10` join the D7 measurement types, the reporting-relationship schema enum and the reporting topics (comfort and air). The three ontology rows `pm1`, `pm4` and `pm10_mass_concentration` link to their device types and gain device type rows. Ontology `version` is 0.8.0 and the catalog is regenerated (31 entries, hash `09abc7765f67`).
- Mapping: explicit, by exact location and entity id (`HomeAssistantDiscoveryService.PM_CHANNELS`), the same recorded exception as the VOC and NOx indexes. PM1 and PM10 publish a device class and PM4 publishes none, so the class alone cannot classify all three. A bound channel stays a generic entity unless the unit is micrograms per cubic metre and the class is the one expected for that channel (none for PM4). A name is never used. Another site or a lookalike id is not bound.
- Readings: a reading is stored only when it is a finite number of zero or more; an unreadable state drops the last value.

## What this slice does not do

- No assignment, no enabled flag, no workflow or Ask change. The new types are candidate types: the W-162 publication gate (#697) is what will decide what publishes, and #697 stays held until Nate's merge-time deploy go. See the interim release impact above.
- No UI change (SEN66 slice C3). Labels, units and tiles for the new fields are a separate PR.
- No derived channel (dew point, absolute humidity) and no diagnostic (uptime, Wi-Fi, heap). Dew point still needs schema and Java parity, the regression proving it never becomes ambient temperature, and the two-input freshness proof. The existing dew point entity is already assigned as a temperature sensor; that finding is with Cowork (7450639961).
- No CO2, PM2.5, VOC or NOx change: they already map (class or explicit binding).
- No safety type, no other Box.

## W-84 gate, for the sources this slice touches

| Gate item | Status after this slice |
|---|---|
| Schema and Java parity for new types | met for PM1, PM4, PM10 (D7, schema enum, `DeviceType`, catalog and ontology parity tests) |
| Explicit source and channel mapping in discovery | met for PM1, PM4, PM10, VOC, NOx; PM2.5 and CO2 map by class and unit |
| Unit and source checks | met: unit and class checked per channel, other site refused |
| Dew point regression, two-input freshness | not in this slice |
| Enrollment (assignment) | not in this slice; Nate's Device Manager action after the deploy go |

## Tests

- `HomeAssistantDiscoveryServiceTest`: bound channels become their types with their own field and `reportsFields`; another unit, class, empty attributes or the home site stay generic; unreadable states drop the value.
- `D7MeasurementTypesTest`, `DeviceTypeOntologyParityTest`, `DeviceCatalogParityTest`: pass with the widened vocabulary.
- `scripts/ontology` tests: 71 pass (the type count is now 30 and the three new types report one field each).
- Whole backend suite: CI backend job with PostgreSQL; this PC has no Docker, so the container test classes cannot run locally.

## Live evidence used (read-only, counts and attribute names only)

All three channels report fresh telemetry on the host; PM1 and PM10 carry classes `pm1` and `pm10`, PM4 carries none, all in micrograms per cubic metre.
