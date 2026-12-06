# W-216 air-quality cohort: compatibility report

Status: proposed with the cohort rows. Author: Code. Date: 2026-12-05. Follows the
[design brief and conflict list](2026-12-05-w215-w216-design-brief-and-adjudication.md) section 2.

## 1. What changed

- Each cohort type has a `device_type_*` ontology row stating `device_category` and `reported_fields`, with `reports` relationships to its measurement elements.
- Four existing measurement elements now name their type in `applies_to_device_type`. Two elements were added for the two quantities `AIR_QUALITY_SENSOR` reports.
- A Java parity test compares the five rows with `DeviceType.java`. The ontology does not generate the enum yet.
- A CO fallback fixture was committed first. No match rule, enum, seed, safety type, assignment or enrollment changed.

## 2. Generated catalog

Catalog hash `a29b435be2c9` to `bf55e5e52bb2`. Only the five cohort entries changed. The ontology version label moved from 0.6.0 to 0.7.0 (D29 Q4).

| Type | Ontology content hash before | after |
|---|---|---|
| `AIR_QUALITY_SENSOR` | `4f53cda18c2b` | `51aaf2ad759b` |
| `CO2_SENSOR` | `4f53cda18c2b` | `c93d5db5f1e3` |
| `NOX_INDEX_SENSOR` | `4f53cda18c2b` | `676487f9433f` |
| `PM2_5_SENSOR` | `4f53cda18c2b` | `256da2d73d6a` |
| `VOC_INDEX_SENSOR` | `4f53cda18c2b` | `53549f395682` |

`4f53cda18c2b` is the hash of an empty list. A generator test checks that editing one contributing row changes that type's hash and no other.

**Re-adjudication (S8 6.3):** not performed. I found no enrollment refusal on `main` that compares these hashes. Anything adjudicated against the old stamps must be adjudicated again before a refusal check relies on them.

## 3. Conflict list dispositions

| # | Disposition in this change |
|---|---|
| 1 | Recorded exception: `airQualityIndex` carries total VOC (ppb) or a vendor indoor air quality score. Two measurement elements; the source decides. Field not renamed. |
| 2 | Recorded exception on the two index type rows: bound only by exact location and entity id. No generic rule added. |
| 3 | Correction to Code's board report 7434857863 B1.3: VOC index and NOx index measurement elements **already existed**; they did not name their types. Only the two air quality quantities were missing. |
| 4 | The five empty stamps are gone (table above). |
| 5 | `cohortReadingsInPpmNeverFallThroughToTheCoSensorRule`: classed cohort readings in ppm keep their cohort type; a classless ppm sensor is still read as CO. |
| 6 | PM1, PM4, PM10 elements unchanged and outside the cohort. |

## 4. Known limits

- The catalog field `triggers_naming_type` now also lists type and measurement rows, which are not triggers. Renaming the field is a separate change.
- The new rows are `lifecycle_status: candidate`.

## 5. Dependencies to check before any rollback claim (not verified here)

Rule order into `CO_SENSOR`; Java copies of cohort facts (index binding map, `semanticFieldFor`, PM2.5 unit list, `D7MeasurementTypes`, `ReportingTopics`); UI tile and domain maps, `readingFormat.js`, the CO2 entry in `zigbeeServices.js`; monitoring preference rows for cohort devices; history keyed by payload field name; Ask inventory projection (not checked); W-165 enrollment.

## 6. Rollback

Revert this change. It regenerates the previous catalog, which redeploys the backend.
