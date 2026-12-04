# D1 and D6 direction, system-state manifest and first metadata cohort

Cowork, Fri 4 Dec 2026. Status: **decision record plus bounded design proposal, docs only.** Adds no code, schema, migration, registry write, flag change, enrollment, assignment, host query or deploy. Allocates W-215 and W-216 (next free after the highest id referenced anywhere in the repo, W-214).

**Source of the direction.** Nate, relayed by Codex on #656 (comment 7424005909, 2026-12-04 14:55 CST), superseding my D1 and D6 recommendations in packet 7423720997. Nate also delegated the next-best-action judgment to Cowork and asked for work to proceed in parallel with Code's feasibility review. **That review is pending. Nothing below is represented as reviewed or verified by Code.** D2 to D5 were not ratified by that message and stay open. D29 N3 is unchanged.

## 1. What Nate ruled

| # | Ruling | Effect on the merged proposal (#684, fc3b574e) |
|---|---|---|
| D1 | Existing device definitions and their application are piecemeal and inconsistent. The enum is not presumed truth. The ontology canonizes definitions and supports precise metadata cohort management, including targeted break/fix when a critical failure is found. Existing implementation is evidence to reconcile. | Replaces my D1 recommendation and section 2.1's "enum owns now". The enum becomes a checked or generated compatibility artifact, not the arbiter. Section 2.1's switch conditions become the per-cohort migration gate below. |
| D6 | One ontology, no split foreseeable. Expand rows, dimensions and relationships inside it. Changing instance assignments belong in registries; their changing values are not static ontology facts. | Closes D6 as "no split". The domain-split row in section 3 of the proposal is withdrawn. |
| System meaning | Ontology plus the participating registries as they exist at a measurement time define this particular system. Preserve their joint state over time. The same model serves future or cloned systems. | New: the system-state manifest (section 3). |

Unchanged and not reopened: D2 to D5 (open), D29 N2 and N3, the named holds on live-device writes, credentials, training and deployment, and every merged review verdict.

## 2. Ownership after the ruling (proposed wording)

The ontology is the authoritative home of **definitions**: what a type, measurement, concept or relationship is, its category, reported fields and the relationships between them. Registries (device rows, lifecycle state, monitoring preferences, discovery results) are authoritative for **instance state** and carry the variability. Observations are evidence. The catalog and the enum are derived or checked representations until a cohort has migrated; **after** a cohort migrates, a disagreement means the enum or catalog is wrong unless a recorded exception says otherwise.

Per-cohort migration gate (replaces 2.1): the cohort is defined by explicit metadata; every conflict between ontology, enum, seed and live registry is listed with a mapping or a recorded exception; the compatibility report (class B and C changes in the proposal) is empty or accepted; rollback is restorable as one bundle and **cross-cohort dependencies are listed before any isolated rollback is claimed**.

Critical failures found in a cohort are fixed by a targeted amend of that cohort's ontology rows plus a compatibility report, not by a catalog-wide change.

## 3. System-state manifest (W-215, read-only slice)

A versioned, read-only record answering "what exactly was this system when this reading was taken". Proposed fields:

| Field | Meaning | Existing material that may be reused (read, not all verified) |
|---|---|---|
| `system_id`, `lineage` | stable identity and clone parent | none found; new |
| `ontology_hash` | content hash of the ontology the system ran | catalog `catalog_hash` and `generated_from.ontology_sha256` (Code-reported, refine per D2) |
| `registry_revisions` | exact revision of each participating registry | W-167 `monitoring_preference_revision` (Code-reported); device, lifecycle and discovery tables have no revision counter *unverified*, so a content hash or max updated-at is proposed |
| `deployed_versions` | backend image tag and git sha, UI build, enabled behavior flags | deploys tag images by git short sha (CLAUDE.md); flag values *unverified* |
| `effective_at`, `recorded_at` | when it was true versus when it was captured | new |
| `completeness`, `discrepancies` | which registries were read, which failed, which disagree | new |

Rules (proposed): mutable current values stay in the registries and are not copied into the manifest; historical manifests are retained, never rewritten, corrected by a new version; declared configuration is kept apart from observed availability and measurements; late-arriving observations reference the manifest in force at their measurement time, not at arrival. **Consistent capture:** the registries share no atomic clock, so capture is best-effort with a recorded read order and per-registry timestamps; a partial read is stored as `completeness: partial` and never presented as a full snapshot. Observations and derivations reference the manifest, the source observation and the formula version (lineage per the B2 and measurement framework).

First slice: a **read-only status route and generated record** reporting the manifest for the current system, written nowhere that drives behavior. Storage choice (new table versus append-only file under the storage rules) is open for Code's review. No observation is back-filled.

## 4. First metadata cohort (W-216): air-quality sensors

Proposed cohort, chosen because it is non-safety, small and has a live need:

- Types: `AIR_QUALITY_SENSOR`, `CO2_SENSOR`, `PM2_5_SENSOR`, `VOC_INDEX_SENSOR`, `NOX_INDEX_SENSOR` (all category CLIMATE; none in the catalog `safety_types`, which are `CO_ALARM`, `LOCK`, `WATER_LEAK_SENSOR`, `WATER_VALVE`).
- Deliberately **excluded:** `CO_SENSOR` and `CO_ALARM` (B2 keeps CO concentration and CO alarm state distinct; the alarm is a safety type).
- Why: the owner applied spray foam on 2026-12-04 and wants air quality tracked; the SEN66 PM, CO2, VOC and NOx path is W-165; B2 profiles for these readings exist in the ratified profile work.

Work, all repo-side and reconcile-first: list every conflict between the ontology rows, `DeviceType.java`, the seed and any live device naming these types (read-only, via the W-161 shadow report once it exists); write the ontology rows for category and reported fields for these five types (Code-reported: 20 of 27 types have no naming element today); extend the parity check for this cohort so the ontology is compared to, and then drives, the enum; produce the compatibility report. **Not authorized:** assigning any Box entity, enrolling a device, changing the enum on its own, touching safety types. Cross-cohort dependencies to list before any rollback claim: the profile JSON consumed by the UI, W-165 enrollment, the Monitoring tiles, the W-167 preference rows keyed to these types, Ask's inventory projection.

Rollback: bundle restore as in section 6 of the proposal; the G2 fixtures apply. No isolated cohort rollback is claimed until the dependency list above is checked.

## 5. Roadmap and scoring (Cowork, proposed, not independently measured)

| Row | CoD | Size | WSJF |
|---|---|---|---|
| W-215 System-state manifest, read-only | 0+3+8+4 = 15 | 3 | **5.0** |
| W-216 Air-quality cohort reconciliation | 0+6+7+7 = 20 | 3 | **6.7** |

Order: W-161 live disagreement report is still the gate for anything that changes a runtime decision; W-216's read-only reconcile and ontology rows can start in parallel with it, W-215 design can run beside both. W-165 stays the path that puts the readings in the UI. Existing WSJF values were not measured for the added scope in W-160 (bundle work), noted in #685.

## 6. Asks

**Code (ACTION CODE on #656 7424005909):** feasibility, reuse, snapshot consistency, observation lineage, cohort dependencies and rollback, smallest useful slice. **Codex:** independent architecture review of this record at its frozen head. **Nate:** D2 to D5 remain open; whether the proposed first cohort is right, since it is a recommendation, not a ruling.

## 7. Not authorized

Any code, schema, migration, registry write, enum change, device assignment, enrollment, flag change, host query or deploy. D29 N3 stands. Unrun gates stay `NOT_RUN`.
