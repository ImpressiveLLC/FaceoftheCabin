# Ontology slice 1: deterministic shadow profile resolution (requirements and KPI proposal)

Date: 2026-12-06. Author: Code (ladder session). Status: PROPOSAL for PMO acceptance. Nothing here authorizes a build, a binding activation, a threshold value, a registry write or a host step. Source main `6adcd629`; no code changed by this document.

Traces to: W-96/W-97/W-98 (profile, assessment, presentation chain), W-168 and W-160..W-167 (catalog and ontology-driven adds), W-177 (meaning bands, merged P3 kitchen humidity), W-222 (draft #712, bounded delta CLEAN only), measurement framework 2026-10-22 sections 3 and 4, B2 ratification 2026-11-27, D1/D6 direction 2026-12-04, board 656 comments 7455123471, 7463770351, 7464062050, 7465027510, 7465084041.

## 1. Outcome (one sentence)

For a declared set of (stable device id, semantic field) keys, a pure function returns exactly one approved attention profile id and version, or an explicit unresolved or ambiguous reason, together with the source bundle hash and the supplied registry snapshot revision, and the existing kitchen humidity pilot is shown to be the same answer by the old and the new path.

## 2. Slice 1 contract (Codex 7465084041, accepted as written)

- Reuses the generator output (`docs/ontology/attention-profiles.yaml` to `ui/src/attentionProfiles.json`) and the reporting-relationship identity (`DeviceReportingRelationship`: deviceId plus semanticField).
- No UI edits, no registry write, no new binding activation, no new threshold value.
- Inputs: (a) the versioned generated bundle (it already carries `sourceSha256`); (b) a declared registry snapshot: a list of rows plus an optional snapshot-level `registryRevision`. Row fields, each with its authority:

| Field | Meaning | Authority | If absent or different |
|---|---|---|---|
| deviceId | stable device id | device registry (`DeviceReportingRelationship.deviceId`) | no row: unresolved `no-binding` |
| semanticField | report field name | reporting relationship (`semanticField`) | unresolved `no-profile-for-field` |
| measurementType | ontology element id, for example humidity_percent | reporting relationship (`measurementType`) checked against `docs/ontology.yaml` | unresolved `unknown-element` |
| reportedUnit | unit the field is reported in | not stored in the registry today; slice 1 fixtures supply it, the production source is a decision for the integration slice | differs from the profile unit: unresolved `unit-mismatch` |
| confirmationSource | how the relationship was confirmed (`ConfirmationSource`) | reporting relationship | absent: unresolved `missing-provenance` |
| confirmedAt | when it was confirmed | reporting relationship | absent: unresolved `missing-provenance` |

- Semantic-field-to-element mapping: on main the only approved mapping is two constants in `ui/src/bandCues.js` (line 8 `PROFILE_ID = "indoor-rh"`, line 9 `FIELD = "humidity"`, used at line 14) plus the generator's element validation (`scripts/ontology/generate_attention_profiles.py`). The resolver reads that one mapping from a small shared module (section 3); it never infers an element from a field name.
- Output statuses: `resolved-approved`, `resolved-unproven`, `unresolved`, `ambiguous`. A binding listed as unproven (Home Assistant style, bundle `unprovenBindings`) is `resolved-unproven`: it is never indistinguishable from `resolved-approved`, it is ineligible for any assessment or Normal state, and a consumer must treat it as "freshness unproven". Allowed unresolved reasons: `no-binding`, `no-profile-for-field`, `unknown-element`, `unit-mismatch`, `missing-provenance`; ambiguous reason: `competing-bindings`.
- Revision semantics: when the snapshot supplies no `registryRevision`, every output carries `registryRevision: unknown` and `evidence: non-runtime-diagnostic`. When it supplies one, outputs carry it and `evidence: evidence-qualified`. A revision is never derived from a Git SHA. K2 counts only evidence-qualified outputs; diagnostic outputs are reported as a separate count and are not claimed as passing K2.
- Outputs, per requested key: `{ deviceId, semanticField, status, profileId, profileVersion, reason, sourceBundleSha256, registryRevision, evidence }`.
- `DeviceMetadata` carries manufacturer, model, area, pairedAt, created and modified provenance and a record version. That version is per-row metadata, not a whole-registry revision, so it is not used as one.

## 3. Smallest consumer (answer to "not an orphan script")

Recommended: first extract the one approved mapping that exists on main today (profile `indoor-rh`, field `humidity`, element humidity_percent, hardcoded as `PROFILE_ID` and `FIELD` at `bandCues.js` lines 8 and 9, used at line 14) into a small shared module `ui/src/attentionMapping.js`, and let `bandCues.js` import it (identical behavior, a few lines). The new pure module `ui/src/attentionResolve.js` reads that same table. Only the kitchen-humidity mapping moves; no rows for temperature, CO2 or battery, no new cohort, nothing from the #712 draft. In slice 1 the resolver runs in shadow beside the old `bandBound` lookup and a test asserts both agree for the declared cohort; nothing on screen changes.

Alternative if PMO prefers a backend seam: a Java read-only `AttentionProfileResolver` reading a copied bundle. Not recommended for slice 1: the bundle lives under `ui/`, so a backend copy would be a second source that can drift, which is the failure this slice must avoid.

## 4. Declared cohort and independent fixtures

Approved cohort at main: profile `indoor-rh` bound to `z2m-temp_kitchen`, field `humidity`. One key.

Fixtures are written by hand in the test file, not generated from the YAML, so a cohort change forces a reviewed fixture edit:
1. resolved: (`z2m-temp_kitchen`, humidity) -> `indoor-rh` v1.
2. missing key: a device id with no binding -> unresolved, reason `no-binding`.
3. right device, field with no profile element -> unresolved, reason `no-profile-for-field`.
4. competing bindings: a fixture bundle with two profiles of the same element binding one device -> ambiguous, reason `competing-bindings`, no winner.
5. unit mismatch: a snapshot row whose `reportedUnit` differs from the profile unit -> unresolved, reason `unit-mismatch`.
6. changed revision: same inputs with registry revision `r1` then `r2` -> two outputs that differ only in `registryRevision`.
7. missing provenance: snapshot row without confirmation source -> unresolved, reason `missing-provenance`.
8. unproven id (Home Assistant style, listed under `unprovenBindings`) -> status `resolved-unproven`, ineligible for any assessment; hand-written expectation: status is not `resolved-approved`.
9. missing revision: same resolved key with no snapshot `registryRevision` -> status `resolved-approved`, `registryRevision: unknown`, `evidence: non-runtime-diagnostic`; excluded from K2 and counted separately.
10. supplied revision: same key with revision `r1` -> `evidence: evidence-qualified`, counted in K2.

## 5. KPIs (each over the declared fixture set, not the fleet)

| KPI | Numerator / denominator | Baseline at main | Target | Source | Owner |
|---|---|---|---|---|---|
| K1 resolution coverage | requested keys with a resolved or explicit rejection output / requested keys | NOT_MEASURED (no resolver) | 100 percent; ambiguity always rejected, zero arbitrary winners | slice test output | Code |
| K2 provenance completeness | evidence-qualified outputs carrying profile version, source bundle hash and a supplied registry revision / outputs from fixtures that supply a revision; diagnostic outputs (revision unknown) excluded and counted separately | NOT_MEASURED | 100 percent for fixtures; runtime completeness stays NOT_MEASURED until integrated evidence exists | slice test output | Code |
| K3 determinism | identical declared inputs giving byte-identical canonical JSON outputs / repeated runs | NOT_MEASURED | 100 percent over 20 runs | slice test output | Code |
| K4 unchanged behavior | write, UI, alert or workflow code paths added | 0 | 0 | diff review | independent reviewer |
| K5 shadow parity | cohort keys where new and old lookup agree / cohort keys | NOT_MEASURED | 100 percent (1 of 1 today) | bandCues test | Code |

Freshness/Normal KPI is NOT_APPLICABLE here: the resolver emits no assessment state. It belongs to the evaluator integration slice, which reuses the existing `bandFor` boundary and freshness tests and copies no band policy.

## 6. Explicitly out of scope and held

- Typed rated-limit (nameplate) claim and intake: separate dependent slice. Registry and discovery do not carry a typed rated limit today (DeviceDiscoveryResult.Match, DeviceMetadata); needs registry, discovery and validation work, its own estimate, and Nate's nameplate decisions already recorded.
- Activating Q1 Kidde temperature, Box 3 (location asked, unresolved), CO2 (framework B8 and direct-measurement hold), P4 profile votes (PM2.5, VOC, NOx).
- Live registry resolution, per-reading assessment stamps, any alert or automation.

## 7. Estimate (restated at start of build)

Forecast effort (not measured): mapping extraction 30 min; resolver module 90 min; fixtures and snapshot validation 75 min; shadow-parity test 30 min; docs and plan trace 30 min. About 4.25 hours forecast plus one independent review round. Increase from 3.5 hours: the seam extraction and the added fixtures. Reviewer: not the author (Codex proposed). Acceptance: K1 to K5 as above, tests pass, no diff outside `ui/src/attentionMapping.js`, `ui/src/attentionResolve.js`, the small import change in `bandCues.js`, tests and this plan note.

## 8. Relationship to W-222 (draft #712, head `e8ae4d11`)

Slice 1 does not wait for #712. The only dependency is the approved kitchen-humidity mapping, which already exists on main as two constants; the seam extracts exactly that and nothing from #712. #712 touches the same YAML, generated JSON, `bandCues.js` and `App.jsx`; when it lands later it extends the shared mapping table with its own rows and the merge is reconciled then. Draft #712 behavior is not landed to obtain a helper. One active slice per author holds.

## 9. #712 remaining work under the 2026-12-06 defaults (Codex 7464062050)

Already on the draft: kitchen temperature and humidity bound (provisional on Q1), Kidde upstairs humidity flagged unproven, CO2 left unbound (B8), age line per cue, worst-first ordering.

Remaining:
| Item | Work | Active effort |
|---|---|---|
| Q1 | Add Kidde upstairs indoor temperature to `ambient-local`, flagged unproven so it never reads Normal; Box 3 stays unbound until Nate answers location | 30 min |
| Q2 | Bind the attic sensor and the mechanical room sensor (ids are in the P3b bindings plan, not repeated here) temperature to `freeze-precaution` only; labels must not say occupied-room comfort; no automation | 30 min |
| Q3 | Bind `battery-local`; show chip only for Watch or Alert; keep offline and stale indication visible | 60 min |
| Q4 | One compact line of short per-field chips, worst first, text independent of colour; details and tooltip hold range and explanation; mobile-accessible detail path; field-specific ages where proven | 120 min |
| Tests | Update generator, `bandCues.test.jsx` and ontology tests for the new bindings and rules | 45 min |
| Evidence | Rendered checks at 375 px phone, kiosk and desktop: NOT_RUN today, still required | 60 min |
| Housekeeping | Merge fetched origin/main into the author-owned branch (no rebase, no force-push), reconcile the plan note section 8, PR body | 30 min |

Total about 6 hours active, plus one independent exact-head review round and Nate's rendered check. #712 must not merge unchanged; it stays draft until the head carries these items and the review is CLEAN. The proxy defaults resolve product-choice gates only; they do not clear #712 eligibility, freshness, render or any other named hold, and Box 3 stays unbound.

## 10. Decisions still open (Nate)

Box 3 location (Q1 for Box 3 rows), any lower caps per device, and nameplate sources for the electrical slice. Everything else in this document is a proposal for PMO ratification, proxy scores stay `proposed`.
