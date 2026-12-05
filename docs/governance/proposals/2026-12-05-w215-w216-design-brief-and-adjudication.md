# W-215 / W-216 design brief, cohort conflict list and adjudication record

Status: proposed, docs only. Author: Cowork. Date: 2026-12-05. Independent review: Codex, exact head.
Follows the [direction record](2026-12-04-d1-d6-direction-and-system-state-manifest.md). Authorizes no code, no host change, no assignment or enrollment, no catalog edit.

## 1. Adjudication record (board #656, comment 7434970206)

Three parties voted: Code (C), Codex (X), Cowork (W). Sources: Code 7434816398, 7434824667, 7434857863; Codex 7434956322.

| Point | Result |
|---|---|
| Fingerprint meaning | Adopted X. Two named representations: a semantic/configuration fingerprint that omits the volatile confirmation time, and a full captured-provenance record that retains it. A projection hash is never called a full registry-state fingerprint. |
| Candidate telemetry publication | Observed fact (history rows exist for disabled candidate records) and source mechanism (the discovery publish path has no lifecycle check) are recorded separately. Neither is a confirmed D29 N2 violation until downstream consumer gates are traced. Added to W-162 acceptance as a read-only finding to trace. |
| Sparse NOx rows | Consistent with write-on-change; not proven; no sensor outage inferred; source age stays UNKNOWN. |
| W-161 | Stays open until a signed-in catalog-shadow read exists. The signed-out counts are a subset attributed to Code. The 13 assigned-type differences and 28 not-evaluated records are listed for W-162 and are not auto-corrected. The rule set is not called verified. |
| W-215 smallest slice | Computed, not stored; read-only; access-controlled; candidate coverage stated as in-memory; cross-registry consistency labeled unproven. |

## 2. W-216 cohort conflict list

Cohort: `AIR_QUALITY_SENSOR`, `CO2_SENSOR`, `PM2_5_SENSOR`, `VOC_INDEX_SENSOR`, `NOX_INDEX_SENSOR`. CO sensor, CO alarm and every safety type are excluded.

| # | Conflict (source: Code 7434816398 unless noted) | Disposition for the cohort brief |
|---|---|---|
| 1 | `AIR_QUALITY_SENSOR` carries two quantities in one `airQualityIndex` field | Per-source mapping, or a recorded exception, decided in the brief |
| 2 | `VOC_INDEX_SENSOR` and `NOX_INDEX_SENSOR` have no catalog match rule; bound by exact location plus entity id in `HomeAssistantDiscoveryService.INDEX_CHANNELS` | Recorded exception: exact-binding only; no new generic rule without a fixture |
| 3 | Measurement elements missing for VOC index, NOx index and air quality | Written as ontology rows in the cohort slice |
| 4 | Five cohort types stamp the empty ontology hash `4f53cda18c2b` | Stamp stays as is; re-adjudication is the remedy (S8 6.3); no bypass |
| 5 | Rule order: `ha-14-unit-ppm` can push a record into `CO_SENSOR` | Any cohort rule change needs a CO fallback fixture first |
| 6 | PM1, PM4, PM10 and similar siblings are outside the cohort | Listed, not added |

Not in scope: assigning the eight candidate SEN66 records (D29 N3 stands; W-165 is the add path or Nate reverses N3).

## 3. W-215 slice 1 design brief (read-only)

1. Response is computed on request and not stored. No new table, no back-fill.
2. Contents: ontology provenance hash (full) and the D2 decision-field projection hash, named separately; semantic/configuration fingerprint and full captured-provenance record per section 1; per-component revision or content fingerprint; loaded-catalog hash and path (host mount or classpath); deployed versions; capture start and end; completeness flag.
3. Candidate coverage: discovered candidates are held in memory today, so the response states "candidate coverage: in-memory, since process start" and never implies history.
4. Postgres reads in one repeatable-read transaction; the in-memory parts are read separately and labeled as such.
5. Access: administrator only, demo DENY, covered by the existing write-gate and demo-policy guard tests.
6. Labels: "completeness is not consistency"; cross-registry consistency unproven; historical reconstruction unavailable until retention exists.
7. Out of scope: discovery proposals folded into applied configuration, any write, any live-device or credential path.

## 4. Acceptance for the next bounded ontology design brief (Nate, relayed 7434813180)

The canonical ontology artifact must be human-readable and searchable. Acceptance demo:

1. Find a concept in plain text by Ctrl+F on its stable id, label or a relationship term.
2. Inspect its flattened attributes and relationship rows in a flat/tabular view.
3. Expand the same ids and edges into a relationship diagram showing relationship types and cardinalities.
4. Flat view and diagram are generated from the same source; no hand-maintained copy.
5. An edit made through any tool validates through the same publish and review path as a direct edit.
6. One ontology; registries stay separate; the manifest does not replace this deliverable.

Format (database, spreadsheet, Collibra or OWL-oriented) stays open: no vendor mandate and no requirement to maintain every format.

## 5. W-162 acceptance addition

Trace, read-only, whether any downstream consumer applies a lifecycle or enabled check to telemetry published for candidate records. Report as finding; no fix without a separate ruling.

## 6. Not authorized

Code changes, host reads or writes, catalog regeneration, backend redeploy, assignment or enrollment of any device, any safety type, training, credential or live-device action.
