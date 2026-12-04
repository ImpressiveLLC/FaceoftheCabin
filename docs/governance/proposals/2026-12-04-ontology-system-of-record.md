# Ontology system of record: ownership, reconciliation, compatibility, permissions, rollback

Cowork, Fri 4 Dec 2026. Status: **proposal, docs only, for challenge**. Extends W-160 to W-168 (and touches W-169, W-170); it adds no code, schema, ontology edit, migration, runtime read, host query or deploy, and allocates no new W id (section 8 says why).

**Authority and roles (Nate, chat 2026-12-04 13:46):** Cowork drafts; Codex reviews the architecture independently (not a co-author); Cowork owns roadmap alignment and WSJF; Code validates implementation feasibility. Nate will challenge source ownership, reconciliation, compatibility, permissions and rollback before any implementation. Those five are the sections below.

**Evidence basis.** Files read on `main` at `a2763059` (2026-12-04): `docs/ontology.yaml`, `docs/ontology/{catalog-seed.yaml, device-catalog.json, attention-profiles.yaml, schema/}`, `DeviceCatalogService.java`, `infra/init-db/001_schema.sql`, `DeviceController.java`, D29, the S2 and S8 notes, the B2 ratification record and the W-160 to W-170 backlog rows. **Not run against the live hub.** Anything marked *unverified* was not read.

## 1. Problem

W-160 to W-168 produced several stores that each hold part of "what a device or reading is": the ontology, a hand-edited seed, a generated catalog, an enum in Java, threshold profiles, a Postgres device row, and what Home Assistant and Zigbee2MQTT report. Each slice states its own rules, but no page says, for each fact, which one store owns it, which copies are derived, who may change it and how a bad change is undone. The risk is the one D29 N1 names: two places that both seem to own a fact drift apart and nobody can say which is right.

## 2. Source ownership (one owner per fact)

Rule: **one owner per fact; every other copy is derived, read-only and regenerated, never edited.** "Verified" means read in a file on `main` at the hash above.

| Fact | Owner of record | Where | Derived copies (read-only) | Changed by | Status |
|---|---|---|---|---|---|
| Meaning of a measurement, concept, normal range | Ontology | `docs/ontology.yaml` (git) | catalog stamp inputs; `ontology_range` references in profiles | PR, Cowork ratifies | verified |
| Device type id, category, reported fields | `DeviceType.java` today (catalog `field_sources` says so) | backend enum | catalog entry | PR with the parity test | verified; see decision D1 |
| Match rules, check-in minutes, protocols | Seed (scaffolding that shrinks as the ontology gains fields) | `docs/ontology/catalog-seed.yaml`, each field labeled `inferType` or `DeviceHealthMonitor` | catalog entry | PR | verified (S2 design) |
| Catalog of device types | Generator output, never hand-edited | `docs/ontology/device-catalog.json` (28 entries, per-entry stamp) | image copy; `DeviceCatalogService` loads docs mount first, then classpath copy, read only | regenerate in a PR; CI rejects a hand edit | verified |
| Threshold and band profiles | Profile records (B2 ratified 2026-11-27) | `docs/ontology/attention-profiles.yaml` | `ui/src/attentionProfiles.json` by `generate_attention_profiles.py` | PR; a changed band needs a new profile version | verified |
| A device instance: identity, assigned type, lifecycle state | Runtime registry | Postgres `device` row, `config.lifecycleState` | assistant inventory projection (W-67), UI | signed-in lifecycle action only | verified (schema, controller wiring) |
| Valid lifecycle states and actions | Code-seeded vocabulary | `JdbcDeviceLifecycleVocabularyStore`, reseeded on boot | `GET /api/devices/meta/lifecycle` | PR | verified by the controller comment; store contents *unverified* |
| What a device offers | **Not an owner.** Evidence only | Zigbee2MQTT `exposes`, Home Assistant entities, datasheets | `device_discovery_result` rows are proposals, "never authoritative until a person applies" | a person applies selected fields | verified |
| BI telemetry | Runtime | Postgres `telemetry` | charts, exports | nothing in this chain may delete it (storage rules) | verified |
| Monitoring inclusion and tile order | W-167 server store | location *unverified* | UI | signed-in toggle per Nate's rulings | unverified here |

Two things this table makes visible:

1. **The seed is the only hand-edited input to the catalog.** S2 accepted that on purpose and made it shrinking; a test fails if seed and ontology define one field differently.
2. **Type facts have two owners in practice** (ontology blocks and the Java enum). That is decision D1.

## 3. Reconciliation

Where two sides can disagree, the rule is the same everywhere: **detect, record the disagreement, propose, and let a person apply. Nothing reconciles itself into a runtime row.**

| Boundary | Direction | Mechanism | State |
|---|---|---|---|
| Ontology and seed to catalog | one way | generator, in-memory regeneration in CI, two-way parity test (7 checks), safety guard | built (W-160); check 7 NOT_RUN (W-170) |
| Catalog to runtime types | compare only | shadow read: `ontologyTypeId`, `matchedBy`, counted disagreements with `inferType` | built (W-161); live report still required before W-162 |
| Runtime to upstream | compare only | discovery proposals; capability coverage report | discovery built; coverage report proposed (W-169) |
| Profile to UI | one way | generator validates against the ontology and writes the JSON | built (W-177 pilot) |
| Catalog to metadata store | none yet | D29 proposed (c): the catalog is the Phase 1 seed for W-68, so there is one source | proposed, not ruled |

A reconciliation record, when one disagreement needs a decision, carries: subject id, the two sides and their hashes, disagreement class (missing, differs, stale, ambiguous), proposed action, decision, decider, time. It is a PR or board record, not a new table, until Nate rules otherwise. Ambiguous matches fail closed: unmatched stays a flagged candidate (D29 N2).

## 4. Compatibility

Stable device ids are never renamed. Within one catalog `schema_version`, changes are additive. Anything else needs the evidence in the table.

| Change | Allowed how | Evidence before merge | Never |
|---|---|---|---|
| Add a type, field or profile version | PR | parity test, schema, CI regeneration | edit an old profile version in place |
| Add an alias | PR plus runtime alias record | old id still resolves; history kept | change a stable id |
| Rename or move a type | reviewed crosswalk and migration | golden table (W-170) shows no live device changes type | rename in the catalog alone |
| Split or merge | as rename, plus per-device decision | per-device disposition list | automatic reassignment |
| Retire | status change, not deletion | no assigned device uses it | delete the entry |

Fixed by existing rulings: CO concentration and CO alarm state stay distinct (B2); a missing age or skew policy yields "unavailable", never a nearest-source guess (B2); the ontology `version` string is a label and the content hash is the check (S8 Q4). Open: whether the refusal check hashes the catalog-relevant projection only, so a prose edit does not refuse all enrollment (D29 proposed (b), decision D2).

## 5. Permissions

| Actor | May | May not |
|---|---|---|
| Nate | decide, go, host and credential steps | n/a |
| Administrator session | restore a known-good snapshot (S8 Q2); apply discovery fields; lifecycle actions | restore leak, valve, lock or CO types automatically (S8 Q5) |
| Signed-in user | inclusion toggle (Nate's ruling) | change ontology, catalog, profiles or device type |
| Agents (Cowork, Code, Codex) | propose and edit through PRs; read-only checks | write a runtime row, run a live repair, run a host query without Nate's go |
| CI | fail a PR; regenerate in memory | write to `main` |
| Unmatched device | be listed | emit telemetry into workflows, appear in Ask inventory, take commands (D29 N2); existing assigned devices grandfathered |

If a runtime ontology editor is ever built, it must call the same validation as CI (S2 section 3). None was found on `main`; *whole-backend search not done*.

## 6. Rollback

| Layer | Trigger | Action | Evidence it works |
|---|---|---|---|
| Ontology, seed, catalog, profiles | bad merge | `git revert` the PR; regenerate; the image copy follows the next deploy | CI regeneration check; **revert drill NOT_RUN** |
| Backend deploy | health check fails | existing auto-rollback to the previous image | built (`deploy-cabin-backend.yml`, health-checked rollback per CLAUDE.md); a live rollback was not observed by this author |
| Shadow read (W-161) | wrong or noisy | ignore it: no behavior depends on it | by design |
| Read-through flags (W-167) | wrong tiles | flag off (default-off at deploy) | built; live rollout NOT_RUN |
| Device row change | wrong type or state | restore last known good (S8) | **proposed, not built (W-166)** |
| Enrollment refusal | hash mismatch locks adds | needs a documented administrator override that never covers safety types | **not designed; gap G1** |
| Telemetry | any delete | none; deletion is out of scope for this chain | storage rules |

Gaps: **G1** a break-glass for a refused enrollment, **G2** a rehearsed revert of a generated artifact, **G3** the last-known-good snapshot does not exist yet, so a bad runtime apply today is undone only by hand.

## 7. Decisions for Nate (each with my recommendation)

| # | Question | Answers | Recommendation |
|---|---|---|---|
| D1 | Who owns type id, category and reported fields: the Java enum or the ontology? | a) enum stays owner, catalog derives; b) ontology owns, enum is generated or parity-tested; c) leave both, keep the parity test | **(c) now, (b) as the stated direction.** It matches D29 N1 without widening W-160, and Code's feasibility note decides whether generating the enum is worth the cost |
| D2 | Hash the catalog-relevant projection only for the refusal check? | yes; no (whole-file hash) | **Yes**, with the whole-file hash informational, so prose edits cannot lock enrollment |
| D3 | Is the catalog the Phase 1 seed of the W-68 metadata store (one source)? | yes; no, separate | **Yes**, written into D27 when W-68 starts, not before |
| D4 | Add a break-glass (G1) to W-162 acceptance? | yes; no | **Yes**; administrator only, never for leak, valve, lock or CO |
| D5 | Where does a reconciliation record live? | PR or board comment; a table later | **PR or board comment** until the volume justifies a table |

## 8. Roadmap and WSJF alignment (Cowork)

No new W row. Each gap lands in a row that already exists, so nothing is scored twice: G1 and D4 become acceptance text on **W-162**, G3 stays **W-166**, G2 becomes an acceptance line on **W-160**, the ownership table is the as-built record under **W-168**, and the shadow and capture work stays **W-161** and **W-170**. Backlog edits follow the merge of #683 (it also edits the W-168 row) and are not in this PR.

Critical path, by dependency and existing WSJF (proposed scores, not changed here): live W-161 disagreement report (gate) then W-162 (4.6), W-163 (6.5), W-164 (4.0), W-165 (9.7), W-166 (3.6). **W-165 carries the air-quality need** (the SEN66 PM, CO2, VOC and NOx readings reach the UI only by Box enrollment behind the W-84 gate and D29 N3). The interim alternative, assigning Box entities in Device Manager now, reverses D29 N3 and stays Nate's call. This proposal changes none of that.

## 9. What review is asked to challenge

**Codex (independent architecture review):** is each fact's owner unique and correct; any derived copy that can be edited; any reconciliation that can write a runtime row; compatibility classes complete; permission gaps; rollback gaps beyond G1 to G3.
**Code (feasibility, read-only):** can the enum be generated or parity-tested cheaply (D1); does the refusal check exist on `main` and what does it hash; where W-167 keeps its server store and its rollback; any ontology write route in the backend.
**Nate:** D1 to D5.

## 10. Not authorized by this record

Any code, schema, migration, ontology or catalog edit, device assignment, restore, enrollment, host query, flag change or deploy. Omission is not permission. Unrun gates stay `NOT_RUN`.
