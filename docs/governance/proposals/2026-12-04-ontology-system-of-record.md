# Ontology system of record: ownership, target design, reconciliation, compatibility, permissions, rollback

Cowork, Fri 4 Dec 2026, revision 2 (answers Codex review return 1, HOLD on 458cf531). Status: **proposal, docs only, for challenge**. Extends W-160 to W-168 (touches W-169, W-170); it adds no code, schema, ontology edit, migration, runtime read, host query or deploy, and allocates no new W id (section 9 says why).

**Authority and roles (Nate, chat 2026-12-04 13:46):** Cowork drafts; Codex reviews the architecture independently (not a co-author); Cowork owns roadmap alignment and WSJF; Code validates implementation feasibility. Nate will challenge source ownership, reconciliation, compatibility, permissions and rollback before any implementation.

**Evidence basis.** Files read on `main` at `a2763059` (2026-12-04): `docs/ontology.yaml`, `docs/ontology/{catalog-seed.yaml, device-catalog.json, attention-profiles.yaml, schema/}`, `DeviceCatalogService.java`, `infra/init-db/001_schema.sql`, `DeviceController.java`, `STORAGE_ARCHITECTURE.md`, D29, the S2 and S8 notes, the B2 record and the W-160 to W-170 rows. **Not run against the live hub.** Labels: *current* = read in code or docs on `main`; *proposed* = this record; *unverified* = not read. **Code's feasibility notes (comment 7422707806, read on `a2763059`, text search not call-graph proof, Java parity tests not run locally) are folded in below and labeled *Code-reported*; none is independently verified by Cowork or Codex.**

**Gap in my inputs.** The "refactor brief" (platform manifest, public-safe static inventory versus private runtime instances, split ontology domains, relationship cardinality) was not found on board #656 or in repo docs by this author; section 3 is built from Codex's description of it. Nate or Codex should confirm section 3 matches the brief, or point to its text.

## 1. Problem

W-160 to W-168 produced several stores that each hold part of "what a device or reading is": the ontology, a hand-edited seed, a generated catalog, an enum in Java, threshold profiles, a Postgres device row, and what Home Assistant and Zigbee2MQTT report. No page says, per fact, which store is authoritative today, which copies are checked or derived, who may change it, how a bad change is undone, and what a coherent release unit is. D29 N1 names the risk: two stores that both seem to own a fact drift apart.

## 2. Source ownership

Rule (proposed): **every fact has one current authoritative owner. Any other declaration of it is either a derived copy (generated, never edited) or a checked representation (hand-edited, but a test fails on disagreement and the owner wins).** Parity detects disagreement; the owner column decides which side is right.

| Fact | Current authoritative owner | Other declarations and their class | Changed by | Status |
|---|---|---|---|---|
| Meaning of a measurement or concept, normal range | `docs/ontology.yaml` | catalog stamp input; profile `ontology_range` references (checked) | PR, Cowork ratifies | current |
| Device type id, category, reported fields | **`DeviceType.java` (the enum)** until the migration switch in 2.1 | ontology type blocks: **checked representation** (parity test, 7 checks) | PR | current; decision D1 |
| Match rules, check-in minutes, protocols | `catalog-seed.yaml`, each field labeled `inferType` or `DeviceHealthMonitor` | none (scaffolding that shrinks as the ontology gains fields) | PR | current |
| Device-type catalog | generator output, never hand-edited | image copy and mounted copy: derived | regenerate in a PR; CI rejects a hand edit | current |
| Threshold and band profiles | `attention-profiles.yaml` (B2 ratified 2026-11-27) | `ui/src/attentionProfiles.json`: derived | PR; a changed band needs a new profile version | current |
| Device instance: identity, assigned type, lifecycle state | Postgres `device` row (`config.lifecycleState`) | assistant inventory projection, UI: derived | signed-in lifecycle action | current |
| Lifecycle states and actions | code-seeded `JdbcDeviceLifecycleVocabularyStore`, reseeded on boot | `GET /api/devices/meta/lifecycle`: derived | PR | controller wiring current; store contents *unverified* |
| What a device offers | **not an owner**: evidence (Zigbee2MQTT `exposes`, HA entities, datasheets) | `device_discovery_result` rows are proposals, "never authoritative until a person applies" | a person applies selected fields | current |
| BI telemetry | runtime `cabin_event` TELEMETRY rows | history and charts read them; no end-to-end export mapping verified here | nothing in this chain may delete it (storage rules) | current for the store (`STORAGE_ARCHITECTURE.md`; written by the health and event path); readers *unverified* |
| Monitoring inclusion and tile order | W-167 server store | UI | signed-in toggle (Nate's ruling) | location *unverified* |

**Hand-edited sources today are three, not one:** `DeviceType.java`, `docs/ontology.yaml` and `catalog-seed.yaml`. The catalog's own `field_sources` names the first two and the seed. The correction to my earlier draft: the seed is the only input that is *scaffolding*, not the only hand-edited input.

### 2.1 Migration switch to ontology ownership (proposed, gated)

Today the enum owns type facts and the ontology is checked against it. The switch to "ontology owns, enum is generated or checked against it" happens per field, never wholesale, and only when all of these hold: (1) the parity test has run clean on `main` for the field; (2) the W-161 live report shows zero unexplained disagreements; (3) the ontology carries the facts: *Code-reported*, it has no per-type category or reported-fields key and 20 of the 27 enum types have no element naming them, so authoring those facts for every type comes first, then extending parity to compare ontology with the enum (generating the enum is costlier: the category and `telemetryFields()` switch and its comments need a home). Feasibility supports (c) now; (4) Nate ratifies D1. Until then the owner column above stands, and an ontology edit that disagrees with the enum fails the parity test rather than silently winning.

## 3. Target design (bounded; no schema is written here)

Section 3 is the layout the proposal asks the existing work to converge on. Every element maps to existing work or to an explicit deferred decision.

| Element | Boundary and ownership | Maps to | Status |
|---|---|---|---|
| Platform manifest | One public-safe document naming the platform's ontology domains, catalog bundle version and compatible consumers. Owner: the bundle build (section 6). | bundle manifest, section 6 | proposed |
| Public-safe static inventory | What types and capabilities *exist* (catalog, profiles, concepts). No addresses, credentials, MACs, home layout. Lives in git; safe to mirror. | `device-catalog.json`, `attention-profiles.yaml`, ontology | current in part |
| Private runtime instances | Which devices *this site has*: ids, rooms, assignments, lifecycle. Lives only in Postgres at the head; never in git or the static inventory. | `device` table, W-165 enrollment | current |
| Split ontology domains | The single ~598 KB `docs/ontology.yaml` splits into domains with one owner each (device types, measurements and ranges, concepts, locations, workflow vocabulary), joined by stable ids. | not scheduled; **deferred decision D6** | proposed |
| Relationship checks | Generator validation over declared relationships: no dangling reference; cardinality honored (one device has many services, one service many observations, each observation one measurement definition; one profile version plus band ordinal unique); units come from the measurement definition, a mismatch fails. | extends the existing generator and the B2 cardinality rules | partly current (profiles), rest proposed |
| What cardinality drives | **Eligible fields and forms only** (which fields a device of a type may show, which add-device form is offered). It never grants execution authority; commands still need the resolver, permission and confirmation path. | W-165 forms, W-75 stays separate | proposed |

D6 (new decision for Nate): split the ontology file into domains now, later, or never. Recommendation: **later**, after W-161's report and W-162, because a split changes the stamp inputs and every consumer's hash.

## 4. Reconciliation

Rule: **governed configuration never reconciles itself into a runtime row.** Detect, record, propose; a person applies. This rule covers type assignment, lifecycle state, match rules, profile bindings and inclusion. It does **not** cover ordinary runtime state: telemetry, availability, last seen and health keep updating from devices at all times, whatever the catalog says.

| Boundary | Direction | Mechanism | State |
|---|---|---|---|
| Ontology and seed to catalog | one way | generator, in-memory CI regeneration, parity test (7 checks), safety guard | built (W-160); check 7 NOT_RUN (W-170) |
| Catalog to runtime types | compare only | shadow read: `ontologyTypeId`, `matchedBy`, counted disagreements with `inferType` | built (W-161); live report required before W-162 |
| Runtime to upstream | compare only | discovery proposals; capability coverage report | discovery built; coverage proposed (W-169) |
| Profile to UI | one way | generator validates against the ontology, writes the JSON | built (W-177 pilot) |
| Catalog to metadata store | none yet | D29 proposed (c) | proposed, not ruled |

A reconciliation record (when one disagreement needs a decision) carries: subject id, both sides and hashes, class (missing, differs, stale, ambiguous), proposed action, decision, decider, time. It is a PR or board record (D5). Ambiguous matches fail closed: unmatched stays a flagged candidate (D29 N2).

## 5. Compatibility

Stable device ids are never renamed. A change is classified by what it can do to existing assignments, not by whether it adds a line.

| Class | Examples | Rule |
|---|---|---|
| A. Inert | prose, labels, new type that matches nothing today | PR, parity test |
| B. Matching-affecting | new type or alias that could match existing devices, match precedence, check-in minutes | PR plus a **compatibility report**: run the new catalog against current assignments and list every device whose match or interval would change; an empty list is the pass condition |
| C. Meaning-affecting | unit, range, band, relationship constraint, profile reference | new profile or definition **version**; old version kept; a profile reference never repoints silently |
| D. Breaking | rename, split, merge, remove | reviewed crosswalk plus a per-device disposition list; never automatic reassignment |

Lifecycle verbs: **add** (class A or B), **amend** (new version, class C), **deprecate** (status flag, still resolves, warns), **retire** (status change after no assigned device uses it, never deletion). **A definition missing from a newer catalog never means deletion or disablement of a device or its history;** it yields a flagged candidate and a report line.

**Operator-conflict rule (proposed).** A runtime apply (a restore, a redetect, an enrollment) binds the reviewed row's identity and version (updated-at or content hash). If the row changed after review, the apply is rejected and re-proposed, never overwritten. Current state: the W-93 redetect rollback object exists (narrow, in memory, last apply); row-bound apply across the chain is proposed, owned by W-166.

Fixed by existing rulings: CO concentration and CO alarm state stay distinct (B2); a missing age or skew policy yields "unavailable" (B2); the ontology `version` string is a label and the content hash is the check (S8 Q4). Open: D2.

## 6. Publish, activation and rollback unit

**Current behavior (read in `DeviceCatalogService`).** The service loads once at startup, reading the host docs mount (`cabin.catalog.path`, default `/app/docs/ontology/device-catalog.json`) **first**, then the classpath copy in the image. **Main has no atomic live refresh.** Consequences: rolling back the image can leave a newer mounted catalog in force; `attentionProfiles.json` is generated and shipped separately with the UI and can sit at another revision. "git revert, then the image copy follows the next deploy" is therefore not a rollback.

**Proposed unit: an immutable bundle.** One manifest per publish, written by one build step, holding: ontology content hash, seed hash, `DeviceType.java` hash, catalog schema version, generator version, per-artifact hashes (catalog, profiles JSON), and the consumers it is compatible with (backend range, UI range). A bundle is the thing that is validated, activated and restored; its pieces are never changed independently.

- **Validation:** regenerate in CI and compare to the committed artifacts; parity test; relationship checks (section 3); compatibility report (section 5) attached to the PR.
- **Activation boundary:** a bundle becomes active only by backend start (or an explicit, administrator, audited reload if one is later built; none exists today). The service reports the **active bundle hash and source** (mount or image) on a read-only status route and in logs. A mount whose manifest does not match the image's compatible range is refused loudly, not preferred silently.
- **Deploy coupling (*Code-reported*):** the generator writes both `docs/ontology/device-catalog.json` and the backend resources copy, and `--check` requires both, so a catalog revert touches `backend/**` and triggers a backend deploy; that deploy moves the checkout and reloads. Because the catalog embeds the raw `ontology.yaml` hash, every ontology edit, prose included, regenerates the catalog and redeploys the backend. Dropping the raw file hash from the committed catalog would remove that; it is an input to D2.
- **Restore:** prior bundle artifacts are restored **together** (catalog and profiles) from git by tag, then the mount, image and UI follow in one deploy; the active-hash report is the acceptance check.
- **G2 fixtures (acceptance for W-160, none run):** (1) mount newer than image, image rolled back: refused or reported, never silent; (2) mount absent: image used, reported; (3) mixed versions (catalog at bundle N, profiles at N-1): activation refused; (4) failed activation (corrupt or schema-invalid file): previous bundle stays active, error reported, backend stays healthy; (5) revert drill: revert a bundle PR, regenerate, confirm active hash returns to the prior value.
- **First acceptance slice (proposed, no rollout authorized):** one **non-safety shadow consumer**, the existing W-161 read-only shadow (`DeviceCatalogShadowController`, no behavior depends on it), reporting the active bundle hash. Nothing that drives enrollment, workflows or commands is the first slice.

Rollback table:

| Layer | Trigger | Action | Evidence |
|---|---|---|---|
| Bundle (ontology, seed, catalog, profiles) | bad merge | restore prior bundle together per above | **G2 fixtures NOT_RUN**; no atomic refresh on main |
| Backend deploy | health check fails | existing auto-rollback to previous image | built per CLAUDE.md; a live rollback was not observed by this author |
| Shadow read (W-161) | wrong or noisy | ignore; no behavior depends on it | by design |
| Read-through flags (W-167) | wrong tiles | flag `false` plus a UI rebuild; data stays in place | *Code-reported*: `docker-compose.m920q.yml` builds the flag **on** by default (`MONITORING_PREFERENCES_ENABLED:-true`), host override not queried; shared revision 1 with 27 cards read on #656 30 Nov, so the W-167 row's "live rollout NOT_RUN" looks stale (row fix is a backlog edit, not here) |
| W-167 preference data | wrong saved cards | replay a prior revision's card list by signed-in `PATCH` (each audit row stores it) | *Code-reported*: no restore endpoint, not rehearsed |
| Device row, narrow | bad redetect apply | `POST /api/devices/{id}/redetect/rollback` restores the pre-apply object | built (W-93, S8 note); in memory, last apply only, not stamped |
| Device row, general | wrong type or state | last-known-good snapshots (S8: last 3, admin-only restore) | **proposed, not built (W-166)**; gap G3 is the missing durable, stamped snapshot, not "only by hand" |
| Enrollment refusal | hash mismatch refuses adds | **no bypass.** Validated bundle rollback or rebuild, then fresh adjudication (S8 6.3) | see 6.1 |
| Telemetry | any delete | none; deletion is out of scope | storage rules |

### 6.1 Refusal remedy (D4, revised)

S8 6.3 names re-adjudication as the remedy and D29 requires refusing mismatched enrollment. This proposal **does not require a bypass**. Recovery is: restore a validated bundle (or rebuild one), then adjudicate again. A refused add costs time, not safety.

If Nate still wants an override, it is a **change to the S8 6.3 / D29 ruling** and must be labeled so, with this minimum contract: it applies only to a **hash mismatch** on a bundle that otherwise validates, never to an unreadable, unknown or ambiguous definition (those stay refused); scope is one device add, not a class; it expires (proposed 1 hour); every use is audited (who, device, both hashes, reason); and invariants it cannot bypass are: leak, valve, lock and CO types, schema validation, safety guard, the device-add permission check, and the unmatched-stays-candidate rule. "Administrator, non-safety only" alone is not the contract.

## 7. Permissions (current enforcement and proposed policy kept apart)

| Actor | Current enforcement (read on `main`) | Proposed policy |
|---|---|---|
| Nate | decides; host and credential steps | unchanged |
| Administrator session | apply discovery fields and lifecycle actions through signed-in routes (W-31) | restore snapshots (S8 Q2) once W-166 exists; never auto-restore leak, valve, lock or CO (S8 Q5) |
| Signed-in user | device writes need a session; inclusion toggle per Nate's ruling (W-167 enforcement *unverified*) | cannot change ontology, catalog, profiles or device type |
| Agents | CI and review gates, no host access by default | propose and edit through PRs only; no runtime row write, live repair or host query without Nate's go |
| CI | fails a PR, regenerates in memory | cannot write `main` |
| Unmatched device | listed | no telemetry into workflows, not in Ask inventory, no commands (D29 N2); grandfather rule for assigned devices. Enforcement on `main` *unverified* |

A runtime ontology editor, if ever built, must call the same validation as CI (S2 section 3). *Code-reported*: none found in the Java backend (`/api/ontology` is one `GET`, no SQL or file write targets the ontology or catalog, `docs/` is mounted read-only; `/api/kb/*` writes knowledge-node rows only); a text search, not a call-graph proof.

## 8. Decisions for Nate (my recommendation each)

| # | Question | Recommendation |
|---|---|---|
| D1 | Type id, category and reported fields: who owns them? | **Enum owns now; ontology is a checked representation; move per field under 2.1.** Not "leave both" |
| D2 | Hash only the catalog-relevant projection for the refusal check? | **Yes**, whole-file hash informational, so a prose edit cannot refuse all enrollment. *Code-reported*: no refusal check exists on `main` today (the catalog hash is attached to device attributes and shown in the shadow report, nothing compares or refuses on it), and neither existing hash is that projection, so it needs a new definition, for example decision fields only: type id, status, category, reported fields, match rules, check-in minutes, safety types |
| D3 | Catalog is the Phase 1 seed of the W-68 metadata store? | **Yes**, written into D27 when W-68 starts |
| D4 | Add a refusal bypass? | **No** (6.1). Bundle rollback plus fresh adjudication. A bypass is a ruling change, with the 6.1 contract |
| D5 | Where does a reconciliation record live? | **PR or board comment** until volume justifies a table |
| D6 | Split the ontology file into domains? | **Later**, after the W-161 report and W-162 |

## 9. Roadmap and WSJF alignment (Cowork)

No new W row; each item lands in an existing row so nothing is scored twice. **W-160:** bundle manifest, active-hash report, G2 fixtures. **W-161:** the first acceptance slice (shadow consumer) and its live report. **W-162:** relationship checks and compatibility report as acceptance. **W-166:** row-bound apply, durable stamped snapshots (G3). **W-168:** this ownership and bundle record as the as-built record. D4 now needs no new work; D6 is deferred. Backlog edits follow the merge of #683 (it edits the W-168 row) and are not in this PR.

Critical path by dependency and existing WSJF (proposed scores, unchanged): live W-161 report (gate), then W-162 (4.6), W-163 (6.5), W-164 (4.0), W-165 (9.7), W-166 (3.6). **W-165 carries the air-quality need** (SEN66 PM, CO2, VOC, NOx reach the UI by Box enrollment behind the W-84 gate and D29 N3). Assigning Box entities now would reverse D29 N3 and stays Nate's call. This proposal changes none of it.

## 10. Review asks

**Codex (return 2, exact head):** does 2 and 2.1 give one owner per overlapping field; does 3 answer the refactor brief and is it bounded; does 6 define a coherent unit; are the 5 classes and the operator-conflict rule sufficient; is 6.1 acceptable.
**Code (feasibility, read-only; first notes received, see Code-reported labels; remaining asks are the live report and anything Codex's review raises):** cost of generating or checking the enum (D1, 2.1); whether any refusal check exists on `main` and what it hashes; W-167 store location and rollback; any ontology write route; whether the mount-before-image order and a manifest check are cheap to add.
**Nate:** D1 to D6, and whether section 3 matches the brief.

## 11. Not authorized by this record

Any code, schema, migration, ontology or catalog edit, device assignment, restore, enrollment, bypass, host query, flag change, rollout or deploy. Omission is not permission. Unrun gates stay `NOT_RUN`.
