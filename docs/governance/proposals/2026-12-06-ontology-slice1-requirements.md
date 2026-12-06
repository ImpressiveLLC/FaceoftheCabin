# Ontology slice 1: deterministic shadow profile resolution (requirements and KPI proposal)

Date: 2026-12-06. Author: Code (ladder session). Status: PROPOSAL for PMO acceptance. Nothing here authorizes a build, a binding activation, a threshold value, a registry write or a host step. Source main `6adcd629`; no code changed by this document.

Traces to: W-96/W-97/W-98 (profile, assessment, presentation chain), W-168 and W-160..W-167 (catalog and ontology-driven adds), W-177 (meaning bands, merged P3 kitchen humidity), W-222 (draft #712, bounded delta CLEAN only), measurement framework 2026-10-22 sections 3 and 4, B2 ratification 2026-11-27, D1/D6 direction 2026-12-04, board 656 comments 7455123471, 7463770351, 7464062050, 7465027510, 7465084041.

## 1. Outcome (one sentence)

For a declared set of (stable device id, semantic field) keys, a pure function returns exactly one approved attention profile id and version, or an explicit unresolved or ambiguous reason, together with the source bundle hash and the supplied registry snapshot revision, and the existing kitchen humidity pilot is shown to be the same answer by the old and the new path.

## 2. Slice 1 contract (Codex 7465084041, accepted as written)

- Reuses the generator output (`docs/ontology/attention-profiles.yaml` to `ui/src/attentionProfiles.json`) and the reporting-relationship identity (`DeviceReportingRelationship`: deviceId plus semanticField).
- No UI edits, no registry write, no new binding activation, no new threshold value.
- Inputs: the versioned generated bundle (it already carries `sourceSha256`), and a declared registry or reporting snapshot (a list of (deviceId, semanticField, measurementType) rows plus an optional snapshot revision).
- Semantic-field-to-element mapping: on main today the only mapping is two hardcoded constants in `ui/src/bandCues.js` (line 8 `PROFILE_ID = "indoor-rh"`, line 9 `FIELD = "humidity"`) plus the generator's element validation (`scripts/ontology/generate_attention_profiles.py`, element must exist in `docs/ontology.yaml`). The generalized table (`ELEMENTS`: humidity_percent reads field `humidity`, temperature_celsius `temperature`, carbon_dioxide_concentration `co2`, battery_percent `battery`) and `profilesFor` exist only on the draft #712 head `e8ae4d11` (bandCues.js lines 10 to 28). Slice 1 therefore depends on #712's table landing first, or defines the same four-row table itself in a reviewed place; it must not infer element from the field name. The resolver imports one table and does not restate it.
- Outputs, per requested key: `{ deviceId, semanticField, status: resolved | unresolved | ambiguous, profileId, profileVersion, reason, sourceBundleSha256, registryRevision }`. `registryRevision` is `unknown` when none is supplied, and then `evidence` is labelled `non-runtime`. It is never derived from a Git SHA.
- `DeviceMetadata` carries manufacturer, model, area, pairedAt, created and modified provenance and a record version. That version is per-row metadata, not a whole-registry revision, so it is not used as one.

## 3. Smallest consumer (answer to "not an orphan script")

Recommended: a new pure module `ui/src/attentionResolve.js` that backs `profilesFor(deviceId)` (exists on the #712 head only; on main the lookup is the hardcoded `bandBound` at `bandCues.js` line 14). The existing consumer is `bandCues.js`, already tested in `bandCues.test.jsx`. In slice 1 the resolver runs in shadow beside the old lookup and a test asserts both return the same profile ids for the declared cohort; nothing on screen changes. Consequence: slice 1 builds on #712's `profilesFor`, so it starts after #712's remaining work is merged (section 8), or after the table is landed separately.

Alternative if PMO prefers a backend seam: a Java read-only `AttentionProfileResolver` reading a copied bundle. Not recommended for slice 1: the bundle lives under `ui/`, so a backend copy would be a second source that can drift, which is the failure this slice must avoid.

## 4. Declared cohort and independent fixtures

Approved cohort at main: profile `indoor-rh` bound to `z2m-temp_kitchen`, field `humidity`. One key.

Fixtures are written by hand in the test file, not generated from the YAML, so a cohort change forces a reviewed fixture edit:
1. resolved: (`z2m-temp_kitchen`, humidity) -> `indoor-rh` v1.
2. missing key: a device id with no binding -> unresolved, reason `no-binding`.
3. right device, field with no profile element -> unresolved, reason `no-profile-for-field`.
4. competing bindings: a fixture bundle with two profiles of the same element binding one device -> ambiguous, reason `competing-bindings`, no winner.
5. unit mismatch: a fixture profile whose unit differs from the supplied measurement type's unit -> unresolved, reason `unit-mismatch`.
6. changed revision: same inputs with registry revision `r1` then `r2` -> two outputs that differ only in `registryRevision`.
7. missing provenance: snapshot row without confirmation source -> unresolved, reason `missing-provenance`.
8. unproven id (Home Assistant style, listed under `unprovenBindings`) -> resolved but flagged `freshness: unproven`; never emitted as Normal (it emits no state at all in this slice).

## 5. KPIs (each over the declared fixture set, not the fleet)

| KPI | Numerator / denominator | Baseline at main | Target | Source | Owner |
|---|---|---|---|---|---|
| K1 resolution coverage | requested keys with a resolved or explicit rejection output / requested keys | NOT_MEASURED (no resolver) | 100 percent; ambiguity always rejected, zero arbitrary winners | slice test output | Code |
| K2 provenance completeness | resolved outputs carrying profile version, source bundle hash and a valid supplied registry revision / resolved outputs | NOT_MEASURED | 100 percent for fixtures; runtime completeness stays NOT_MEASURED until integrated evidence exists | slice test output | Code |
| K3 determinism | identical declared inputs giving byte-identical canonical JSON outputs / repeated runs | NOT_MEASURED | 100 percent over 20 runs | slice test output | Code |
| K4 unchanged behavior | write, UI, alert or workflow code paths added | 0 | 0 | diff review | independent reviewer |
| K5 shadow parity | cohort keys where new and old lookup agree / cohort keys | NOT_MEASURED | 100 percent (1 of 1 today) | bandCues test | Code |

Freshness/Normal KPI is NOT_APPLICABLE here: the resolver emits no assessment state. It belongs to the evaluator integration slice, which reuses the existing `bandFor` boundary and freshness tests and copies no band policy.

## 6. Explicitly out of scope and held

- Typed rated-limit (nameplate) claim and intake: separate dependent slice. Registry and discovery do not carry a typed rated limit today (DeviceDiscoveryResult.Match, DeviceMetadata); needs registry, discovery and validation work, its own estimate, and Nate's nameplate decisions already recorded.
- Activating Q1 Kidde temperature, Box 3 (location asked, unresolved), CO2 (framework B8 and direct-measurement hold), P4 profile votes (PM2.5, VOC, NOx).
- Live registry resolution, per-reading assessment stamps, any alert or automation.

## 7. Estimate (restated at start of build)

Active effort: resolver module 90 min; fixtures and mapping import 60 min; shadow-parity test 30 min; docs and plan trace 30 min. About 3.5 hours plus one independent review round. Earlier forecast was about 4 hours; reduced because the bundle already carries `sourceSha256` and the mapping table already exists. Reviewer: not the author (Codex proposed). Acceptance: K1 to K5 as above, tests pass, no diff outside `ui/src` resolver, its test and this plan note.

## 8. Relationship to W-222 (draft #712, head `e8ae4d11`)

#712 edits the same YAML bindings, the generated JSON, `bandCues.js` and `App.jsx`, and it introduces `ELEMENTS` and `profilesFor`, which slice 1 consumes. Order is therefore forced, not optional: finish and merge #712 first (decisions now exist, section 9), then build slice 1 on top, one active slice per author. If PMO wants slice 1 first, the four-row mapping table must be landed on its own in a small PR before either slice.

## 9. #712 remaining work under the 2026-12-06 defaults (Codex 7464062050)

Already on the draft: kitchen temperature and humidity bound (provisional on Q1), Kidde upstairs humidity flagged unproven, CO2 left unbound (B8), age line per cue, worst-first ordering.

Remaining:
| Item | Work | Active effort |
|---|---|---|
| Q1 | Add Kidde upstairs indoor temperature to `ambient-local`, flagged unproven so it never reads Normal; Box 3 stays unbound until Nate answers location | 30 min |
| Q2 | Bind attic (`z2m-0xb0e8e8fffef4e8ae`) and mechanical room (`z2m-temp_mech_room`) temperature to `freeze-precaution` only; labels must not say occupied-room comfort; no automation | 30 min |
| Q3 | Bind `battery-local`; show chip only for Watch or Alert; keep offline and stale indication visible | 60 min |
| Q4 | One compact line of short per-field chips, worst first, text independent of colour; details and tooltip hold range and explanation; mobile-accessible detail path; field-specific ages where proven | 120 min |
| Tests | Update generator, `bandCues.test.jsx` and ontology tests for the new bindings and rules | 45 min |
| Evidence | Rendered checks at 375 px phone, kiosk and desktop: NOT_RUN today, still required | 60 min |
| Housekeeping | Rebase onto current main, reconcile the plan note section 8, PR body | 30 min |

Total about 6 hours active, plus one independent exact-head review round and Nate's rendered check. #712 must not merge unchanged; it stays draft until the head carries these items and the review is CLEAN.

## 10. Decisions still open (Nate)

Box 3 location (Q1 for Box 3 rows), any lower caps per device, and nameplate sources for the electrical slice. Everything else in this document is a proposal for PMO ratification, proxy scores stay `proposed`.
