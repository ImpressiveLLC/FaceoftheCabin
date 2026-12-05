# D1 and D6 direction, system-state manifest and first metadata cohort

Cowork, Fri 4 Dec 2026. Status: **decision record plus bounded design proposal, docs only.** Adds no code, schema, migration, registry write, flag change, enrollment, assignment, host query or deploy. Allocates W-215 and W-216. Provenance, corrected after Codex review: the backlog on `main` ends at W-200, and an earlier claim that W-214 was the highest id referenced in the repo came from a text match that also hit a CPU model string (W-2145), so it is withdrawn. The two ids are kept because rows and board comments already cite them; Codex found no collision on `main` or in open PRs. W-201 to W-214 are unallocated, not reserved by this record.

**Source of the direction.** Nate, relayed by Codex on #656 (comment 7424005909, 2026-12-04 14:55 CST), superseding my D1 and D6 recommendations in packet 7423720997. Nate also delegated the next-best-action judgment to Cowork and asked for work to proceed in parallel with Code's feasibility review. **That review is pending. Nothing below is represented as reviewed or verified by Code.** D2 to D5 were not ratified by that message and stay open. D29 N3 is unchanged.

## 1. What Nate ruled

| # | Ruling | Effect on the merged proposal (#684, fc3b574e) |
|---|---|---|
| D1 | Existing device definitions and their application are piecemeal and inconsistent. The enum is not presumed truth. The ontology canonizes definitions and supports precise metadata cohort management, including targeted break/fix when a critical failure is found. Existing implementation is evidence to reconcile. | Replaces my D1 recommendation and section 2.1's "enum owns now". The enum becomes a checked or generated compatibility artifact, not the arbiter. Section 2.1's switch conditions become the per-cohort migration gate below. |
| D6 | One ontology, no split foreseeable. Expand rows, dimensions and relationships inside it. Changing instance assignments belong in registries; their changing values are not static ontology facts. | Closes D6 as "no split". The domain-split row in section 3 of the proposal is withdrawn. |
| System meaning | Ontology plus the participating registries as they exist at a measurement time define this particular system. Preserve their joint state over time. The same model serves future or cloned systems. | New: the system-state manifest (section 3). |

Unchanged and not reopened: D2 to D5 (open), D29 N2 and N3, the named holds on live-device writes, credentials, training and deployment, and every merged review verdict.

## 2. Ownership after the ruling (proposed wording)

The ontology is the authoritative home of **definitions**: what a type, measurement, concept or relationship is, its category, reported fields and the relationships between them. Registries are authoritative for **instance state** and carry the variability, each for its own kind: the applied device registry (device rows, lifecycle state) is authoritative for **accepted configuration**; monitoring preferences are authoritative for tile inclusion and order; the discovery store is authoritative only for **what was proposed or observed** (its rows are proposals, never part of the effective configured system until selected fields are applied through the device registry). A proposed type must never be read as part of the configured system before adjudication, and the manifest keeps those components apart. Observations are evidence. The catalog and the enum are derived or checked representations until a cohort has migrated; **after** a cohort migrates, a disagreement means the enum or catalog is wrong unless a recorded exception says otherwise.

Per-cohort migration gate (replaces 2.1): the cohort is defined by explicit metadata; every conflict between ontology, enum, seed and live registry is listed with a mapping or a recorded exception; the compatibility report (class B and C changes in the proposal) is empty or accepted; rollback is restorable as one bundle and **cross-cohort dependencies are listed before any isolated rollback is claimed**.

Critical failures found in a cohort are fixed by a targeted amend of that cohort's ontology rows plus a compatibility report, not by a catalog-wide change.

## 3. System-state manifest (W-215, read-only slice)

A versioned, read-only record answering "what exactly was this system when this reading was taken". Proposed fields:

| Field | Meaning | Existing material that may be reused (read, not all verified) |
|---|---|---|
| `system_id`, `lineage` | stable identity and clone parent | none found; new |
| `ontology_hash` | content hash of the ontology the system ran | catalog `catalog_hash` and `generated_from.ontology_sha256` (Code-reported, refine per D2) |
| `registry_revisions` | exact revision of each participating registry | per component, not one counter. Codex-verified reuse: device rows carry a metadata version counter (`JdbcDeviceRepository`) but lifecycle upserts change lifecycle and config without incrementing it, so it is not a complete registry revision; discovery uses `run_id` and can update the same run; monitoring preferences have a per-location revision plus audit rows, keyed by location and device id, not by type. `max(updated_at)` is not an exact revision (deleting a non-max row leaves it unchanged); a content hash over the component's rows is the proposed fingerprint |
| `deployed_versions` | backend image tag and git sha, UI build, enabled behavior flags | deploys tag images by git short sha (CLAUDE.md); flag values *unverified* |
| `effective_at`, `recorded_at` | when it was true versus when it was captured | new |
| `completeness`, `discrepancies` | which registries were read, which failed, which disagree | new |

Rules (proposed): mutable current values stay in the registries and are not copied into the manifest; historical manifests are retained, never rewritten, corrected by a new version; declared configuration is kept apart from observed availability and measurements; late-arriving observations may reference a manifest only where evidence shows that manifest covers their measurement time; otherwise the binding is recorded as unknown, never assumed. **Capture, completeness and consistency are different things.** Completeness means every registry was read; it does not mean the combination ever existed together, because concurrent changes between reads can produce one that did not. The registries share no atomic clock, so capture is best-effort: record capture start and end, the read order, and each component's own revision or fingerprint; a partial read is stored as `completeness: partial`; cross-registry consistency is labeled **unproven** unless a defined snapshot or validation strategy supports it, and an exact effective-state claim without one is refused as uncertain. For components that share Postgres, a common read transaction is to be assessed by Code; it would not make external or in-memory sources atomic, and no distributed transaction is proposed.

**Historical limit.** A manifest that keeps only hashes and revision labels cannot answer what the system was at a past measurement time unless the registry state itself is retained. First slice therefore records a **capture-time fingerprint only**; historical reconstruction and measurement-time binding are marked **unavailable until retention exists**. Retention, if built later, means immutable registry snapshots or event history outside the ontology, access-controlled. Two hashes stay distinct: the full ontology provenance hash, and D2's decision-field projection hash used for the refusal check. Observations and derivations reference the manifest, the source observation and the formula version (lineage per the B2 and measurement framework).

First slice: a **read-only status route and generated record** reporting the capture-time manifest for the current system (fingerprints, not history), written nowhere that drives behavior. Storage choice (new table versus append-only file under the storage rules) is open for Code's review. No observation is back-filled.

## 4. First metadata cohort (W-216): air-quality sensors

Proposed cohort, chosen because it is non-safety, small and has a live need:

- Types: `AIR_QUALITY_SENSOR`, `CO2_SENSOR`, `PM2_5_SENSOR`, `VOC_INDEX_SENSOR`, `NOX_INDEX_SENSOR` (all category CLIMATE; none in the catalog `safety_types`, which are `CO_ALARM`, `LOCK`, `WATER_LEAK_SENSOR`, `WATER_VALVE`).
- Deliberately **excluded:** `CO_SENSOR` and `CO_ALARM` (B2 keeps CO concentration and CO alarm state distinct; the alarm is a safety type).
- Why: the owner applied spray foam on 2026-12-04 and wants air quality tracked; the SEN66 PM, CO2, VOC and NOx path is W-165; B2 profiles for these readings exist in the ratified profile work.

Work, all repo-side and reconcile-first: list every conflict between the ontology rows, `DeviceType.java`, the seed and any live device naming these types (read-only, via the W-161 shadow report once it exists); write the ontology rows for category and reported fields for these five types (Code-reported: 20 of 27 types have no naming element today); extend the parity check for this cohort so the ontology is compared to, and then drives, the enum; produce the compatibility report. `AIR_QUALITY_SENSOR` is a wider compatibility case than the four specific SEN66 fields (PM2.5, CO2, VOC index, NOx index); its source and unit semantics stay distinct from them. **Not authorized:** assigning any Box entity, enrolling a device, changing the enum on its own, touching safety types. Cross-cohort dependencies to list before any rollback claim: the profile JSON consumed by the UI, W-165 enrollment, the Monitoring tiles, the W-167 preference rows (keyed by location and device, so affected through the devices of these types, not by type), Ask's inventory projection.

Rollback: bundle restore as in section 6 of the proposal; the G2 fixtures apply. No isolated cohort rollback is claimed until the dependency list above is checked.

## 5. Roadmap and scoring (Cowork, proposed, not independently measured)

| Row | CoD | Size | WSJF |
|---|---|---|---|
| W-215 System-state manifest, read-only | 0+3+8+4 = 15 | 3 | **5.0** |
| W-216 Air-quality cohort reconciliation | 0+6+7+7 = 20 | 3 | **6.7** |

Order: W-161 live disagreement report is still the gate for anything that changes a runtime decision; W-216's read-only reconcile and ontology rows can start in parallel with it, W-215 design can run beside both. W-165 stays the path that puts the readings in the UI. Existing WSJF values were not measured for the added scope in W-160 (bundle work), noted in #685.

## 6. Asks

**Code (ACTION CODE on #656 7424005909):** feasibility, reuse, snapshot consistency, observation lineage, cohort dependencies and rollback, smallest useful slice. **Codex:** independent architecture review of this record at its frozen head. **Nate (on return):** may revoke or amend the proxy rulings on D2 to D5 and the first cohort.

## 7. Current status (addendum 2026-12-05)

The 2026-12-04 history above is preserved. Since then: Nate delegated a proxy window on 2026-12-05 02:05 CST and Cowork recorded proxy rulings on #656 (comment 7434631903): D2 yes (decision-field projection hash, full provenance hash kept separately), D3 yes, D4 no bypass, D5 PR or board comment, first cohort as proposed. They are design-level only and were made without a Code review. D2 to D5 are therefore no longer open, but remain revocable by Nate. D1 and D6 are Nate's own rulings. Codex returned HOLD 7e7168a4 on 2026-12-05 (comment 7434779656); this head answers it. Code's feasibility notes and live evidence remain pending, and Codex's host checks are `NOT_RUN` (Tailscale SSH reauthentication needed).

## 8. Not authorized

Any code, schema, migration, registry write, enum change, device assignment, enrollment, flag change, host query or deploy. D29 N3 stands. Unrun gates stay `NOT_RUN`.
