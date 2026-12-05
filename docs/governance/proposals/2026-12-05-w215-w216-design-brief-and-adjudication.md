# W-215 / W-216 design brief, cohort conflict list and adjudication record

Status: proposed, docs only. Author: Cowork. Date: 2026-12-05. Independent review: Codex, exact head.
Follows the [direction record](2026-12-04-d1-d6-direction-and-system-state-manifest.md). Authorizes no code, no host change, no assignment or enrollment, no catalog edit.

## 1. Adjudication record (board #656, comment 7434970206)

Cowork adjudicated the independently submitted Code (C) and Codex (X) positions with equal weight, under Nate's tie-break authority. These are submissions plus Cowork's decision, not votes: no explicit Code receipt accepting Codex's revised proposals exists, and alignment below is inferred from the sources, not a tally. Sources: Code 7434816398, 7434824667, 7434857863; Codex 7434956322. The board tally in 7434970206 ("3-0") overstated this and is corrected on #656.

| Point | Result |
|---|---|
| Fingerprint meaning | Cowork adopts X's. Two named representations: a semantic/configuration fingerprint that omits the volatile confirmation time, and a full captured-provenance record that retains it. A projection hash is never called a full registry-state fingerprint. |
| Candidate telemetry publication | Observed fact (history rows exist for disabled candidate records) and source mechanism (the discovery publish path has no lifecycle check) are recorded separately. Neither is a confirmed D29 N2 violation until downstream consumer gates are traced. Added to W-162 acceptance as a read-only finding to trace. |
| Sparse NOx rows | Consistent with write-on-change; not proven; no sensor outage inferred; source age stays UNKNOWN. |
| W-161 | Stays open until a signed-in catalog-shadow read exists. The signed-out counts are a subset attributed to Code. The 13 assigned-type differences and 28 not-evaluated records are listed for W-162 and are not auto-corrected. The rule set is not called verified. |
| W-215 smallest slice | Computed, not stored; read-only; access-controlled; candidate coverage stated as in-memory; cross-registry consistency labeled unproven. |

## 2. W-216 cohort conflict list

Cohort: `AIR_QUALITY_SENSOR`, `CO2_SENSOR`, `PM2_5_SENSOR`, `VOC_INDEX_SENSOR`, `NOX_INDEX_SENSOR`. CO sensor, CO alarm and every safety type are excluded.

| # | Conflict (source: Code 7434857863 B1/B2, with background in the air-quality report 7434816398) | Disposition for the cohort brief |
|---|---|---|
| 1 | `AIR_QUALITY_SENSOR` carries two quantities in one `airQualityIndex` field | Per-source mapping, or a recorded exception, decided in the brief |
| 2 | `VOC_INDEX_SENSOR` and `NOX_INDEX_SENSOR` have no catalog match rule; bound by exact location plus entity id in `HomeAssistantDiscoveryService.INDEX_CHANNELS` | Recorded exception: exact-binding only; no new generic rule without a fixture |
| 3 | Measurement elements missing for VOC index, NOx index and air quality | Written as ontology rows in the cohort slice |
| 4 | Five cohort types stamp the empty ontology hash `4f53cda18c2b` | Unchanged by this docs PR. The empty hash means no ontology elements contribute today, so it is not a stale stamp that re-adjudication alone repairs. The cohort rows and mappings must be written so they contribute to the generated content hash; acceptance verifies that an affected-row edit changes the relevant stamp, followed by any required re-adjudication (S8 6.3; no bypass). A permanently empty stamp is not an accepted cohort disposition |
| 5 | Rule order: `ha-14-unit-ppm` can push a record into `CO_SENSOR` | Any cohort rule change needs a CO fallback fixture first |
| 6 | PM1, PM4, PM10 and similar siblings are outside the cohort | Listed, not added |

Not in scope: assigning the eight candidate SEN66 records (D29 N3 stands; W-165 is the add path or Nate reverses N3).

## 3. W-215 slice 1 design brief (read-only)

1. Response is computed on request and not stored. No new table, no back-fill.
2. Contents: ontology provenance hash (full); the D2 decision-field projection hash and deployed versions are planned fields and report `unavailable` until implemented and verified, never filled with another hash; semantic/configuration fingerprint and captured-provenance record per section 1; per-component revision or content fingerprint; loaded-catalog hash and a source-kind label (`mount` or `classpath`, no filesystem path); capture start and end; completeness flag. Inputs are labeled volatile (process memory) or persisted (database). The captured-provenance record is an allowlist of non-secret provenance fields (ids, hashes, revisions, timestamps, counts); the allowlist and redaction rules are defined before implementation. It never contains registry configuration bodies, credential fields, connection strings or raw discovery payloads.
3. Candidate coverage: discovered candidates are held in memory, and restored or persistent candidates may also exist (`registerPersistentCandidate`), so provenance differs by candidate. The response labels each candidate source as volatile or persisted and never implies history it does not hold.
4. Postgres reads in one repeatable-read transaction; the in-memory parts are read separately and labeled as such.
5. Access: administrator only, demo DENY. Existing mutation guards do not prove read authorization, so acceptance adds explicit tests: unauthenticated request rejected; ordinary signed-in non-admin rejected; demo rejected; administrator succeeds and the body contains only allowlisted non-secret provenance fields.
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
