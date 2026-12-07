# Ontology-driven measurement meaning: discovery to Monitoring

Status: proposed requirements and WSJF intake, not implementation or threshold approval.
Owner: Codex PMO. Source: Nate's December 7, 2026 chat requests and Box 3 screenshot.
Trace: UC-21, UC-22; W-177 (including P4), W-222; D7 reporting relationships.
Source baseline: main 8d1abf8756286d433dd86007b9ed8250a96b22f5.

## Outcome and scope

A household viewer understands a reading inside the application without a separate web search. Device addition, manual research and periodic evidence review reuse the existing lookup service. Definitions originate in the ontology; the device registry binds those definitions to a device and its context. Cards, detail and history consume the same interpretation. These are subcases of UC-21/UC-22, not a competing ontology or a separate threshold registry.

Ontology profiles must remain readable/searchable as text and usable as structured rows and relationships. Preserve source/profile versions and registry binding revisions so a measurement can be explained against the definitions and context effective at that observation time. Do not invent a registry revision until the implementation provides one.

## Existing foundation and gaps

- `discovery-service/app/main.py` tries vendor reporting evidence before web research. It has no registry/database access; the backend owns persistence.
- `discovery-service/app/models.py` already carries confidence, citations, fetched time and suggested reported fields. It has no structured interpretation-profile, averaging-window or threshold proposal contract.
- `DeviceDiscoveryController` exposes requested lookup and person-selected apply. It does not by itself establish automatic onboarding or periodic enrichment. Preserve its separation between proposal and registry mutation.
- W-177/W-222 already own profiles, cues and bindings. Reuse generated attention profiles, the shared evaluator and registry relationships. PM2.5/VOC/NOx remain P4 pending evidence/approval; this intake does not release them.

## Use cases and proof slices

### A. Understand a reading without leaving Monitoring

Actor: household viewer. Trigger: opens a card or history for a registered measurement.

One compact meaning line is derived from the applicable approved profile, registry context and current measurement evidence. Detail explains units, relative versus absolute meaning, averaging period, coverage, observation age, source and profile version. Unknown freshness must never imply current Normal/Good. Online transport alone is insufficient evidence. Existing no-known-limit behavior is preserved; detailed absence diagnostics belong in detail, not a new placeholder on every tile.

POC: fixture-driven Box 3 VOC 67, PM2.5 0.2 micrograms/m3 and CO2 414 ppm, plus the existing humidity pilot. These values are examples, not threshold ratification. Provisional semantic goals: VOC compares with its learned baseline, PM reports measured particle level, CO2 reports concentration. Do not infer air purifier operation, absence of allergens, overall air safety or adequate ventilation from these values alone. Final adjectives and bands require source review. A daily exposure category requires its actual averaging and coverage conditions; an instantaneous number cannot substitute.

Acceptance: shared card/history results agree for all fixtures; stale, unknown, offline, unbound and insufficient-coverage fixtures never produce reassuring current-state claims; metric names and units match the source sensor. Relative indexes never become ppm or AQI implicitly.

### B. Preconfigure meaning when adding a device

Actor: installer/administrator. Trigger: first registration, or an explicit identity/context change.

Resolve stable device identity, manufacturer/model, reported fields, units, placement and intended purpose against approved ontology relationships. Bind an unambiguous approved profile without making the installer repeat research. Missing or conflicting evidence creates a reviewable proposal, not a guessed binding. Lookup supplements missing evidence; it does not overwrite a deliberate override. Proposed new automation of binding must be assessed against existing apply authorization before implementation.

POC: one known-model environmental node added twice; reuse cached approved definitions and preserve the same identity/binding. Negative fixtures: ambiguous model, indoor/outdoor mismatch, unknown room purpose, unsupported field and conflicting units.

Acceptance: repeat addition creates no duplicate lookup/binding; all valid declared fixture matches resolve deterministically; all ambiguous fixtures remain unresolved; source and binding provenance are retained. Existing devices require an explicit migration/backfill plan, not silent broad activation.

### C. Research or refresh from inside the application

Actor: authorized operator. Trigger: manual lookup in Devices or measurement detail.

Extend the existing discovery proposal with typed claims referencing ontology concepts: sensor measurement range/accuracy, environmental interpretation guidance, manufacturer electrical rating and operational alert configuration are distinct categories. Include source authority, URL, publication/retrieval dates, units, context, averaging period, caveats and proposed profile version. Show old/new differences and affected devices before applying approved changes. Sensor limits cannot automatically become comfort or safety limits.

POC: cached manufacturer evidence and guidance evidence produce a structured proposal; malformed, uncited, mismatched and conflicting claims are rejected or marked unresolved. Use fixtures first; no paid lookup is needed to prove the contract.

Acceptance: every accepted claim has provenance and applicability; unauthorized apply is denied; replay does not duplicate changes; failed research preserves the last approved definition. No new secret or site-specific private identifier is sent to search unnecessarily.

### D. Recommend evidence updates periodically

Actor: administrator. Trigger: configurable source expiry/change or explicit optimization review.

Check unique shared sources/profiles, not every physical device separately. Cache, deduplicate, rate-limit and bound cost; retries must not create storms. Produce one recommendation showing changed evidence, affected cohorts, expected benefit, uncertainty and rollback. No change means no repeated recommendation. Schedule/cost limits require sizing before activation; a proposed 30/90-day interval is not adopted by this document.

POC: simulated source unchanged, changed, withdrawn, unreachable and contradictory. No live scheduler or paid calls required.

Acceptance: zero silent operational threshold changes; unchanged sources yield zero duplicate recommendations; failed refresh retains approved meaning while exposing evidence age; dismissals and manual overrides survive subsequent checks.

### E. Publish, explain and roll back one definition version

Actor: authorized ontology maintainer. Trigger: reviewed proposal accepted for publication.

Use the existing ontology validation/generation/publish path. Profile relationships validate measurement type, units, context and applicable time window. Runtime reports the loaded bundle version/hash; bindings identify the profile version they use. Preserve the observed value separately from derived interpretation. Rollback restores a previous approved bundle and reconciles affected bindings; historical explanations identify the definition effective then rather than silently rewriting the past.

POC: two fixture bundle versions, a changed cohort binding and rollback, with a reproducible explanation for the same recorded observation. Missing historical registry evidence is explicitly unavailable, not reconstructed as fact.

Acceptance: invalid relationships/units fail validation; identical inputs and versions yield identical interpretation; rollback and historical reconstruction fixtures pass. Existing alert, HA safety automation and device-command policies are unchanged.

### F. Read the ontology meaning on mobile

Actor: phone viewer. Dependency of A, not a parallel source of semantic definitions.

Keep Config, Devices, Monitoring, Camera and Ask accessible compactly; preserve authorization, alerts, deep links and access to other destinations. Give charts available width and fit compact tile columns by content, not by forcing five unreadable cards. Meaning is still the same generated profile, not mobile-only thresholds. Scale extrema remain observed chart bounds, not environmental reference limits; no humidity cap at 80 and no substitution of mode for a maximum.

POC: actual nested Monitoring at 375/390/430px, desktop comparison, readable labels and meaning, no overflow, keyboard/safe-area checks. PR #736 is the existing bounded label repair; do not duplicate it. Code proposed M1 navigation 90 minutes and M2 tile/chart layout 45 minutes; these are estimates, not active-effort measurements or accepted build assignments.

## Proposed WSJF and dependency order

Use the local formula: (SafetyValue x 2 + FamilyUsability + PlatformExtensibility + TimeSensitivity) / Size. Scores are Codex proposals; sizes are relative points, NOT hours. Code must estimate bounded implementation and Cowork review scoring before scheduling. Do not sum this table with parent W-177/W-222 scores or count shared work twice.

| Slice | Safety | Usability | Platform | Time | CoD | Size | WSJF | Next proof / gate |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| A: shared interpretation | 5 | 9 | 8 | 5 | 32 | 3 | 10.67 | Evidence-backed fixture meanings; P4 criteria remain open |
| B: onboarding binding | 4 | 8 | 9 | 4 | 29 | 5 | 5.80 | Approved profile/context contract; ambiguity proof |
| C: manual enrichment | 4 | 8 | 8 | 4 | 28 | 5 | 5.60 | Typed proposal schema and apply boundary |
| D: periodic recommendations | 3 | 6 | 8 | 2 | 22 | 5 | 4.40 | C/E, cache/cost policy and recommendation lifecycle |
| E: versioned publication | 5 | 5 | 10 | 5 | 30 | 5 | 6.00 | Reuse audit of existing bundle path; binding/history gap |
| F: mobile readability | 2 | 9 | 4 | 5 | 22 | 3 | 7.33 | #736 first; separate layout scope and review |

Dependency order overrides score: first source/evaluator gap audit and offline A/E proof using the existing approved humidity profile; then B/C using cached evidence; then D. Air-quality examples may be fixture proposals before P4 approval but cannot be presented as ratified/live. F can proceed independently after the current frozen label repair, without overlapping edits.

## MVP and measurement

MVP is one approved environmental cohort that can be added, correctly bound, explained on card/detail/history, manually refreshed, and rolled back through the same ontology-to-registry path. A periodic-review simulation proves the recommendation contract; production scheduling is a later gated increment. Do not maximize POC count by splitting one demonstration into artificial successes.

For each proof record baseline, exact source/commit, fixture count, passed/rejected cases, remaining gap, active effort when measured, elapsed delivery, and owner. Required semantic targets: 100% provenance coverage for accepted claims; 100% parity between card/history for identical inputs; zero reassuring stale/unknown outputs; zero unintended binding overwrites or silent threshold changes. User comprehension and reduced external searches require a small observed user exercise, not a claim based on unit tests. All runtime/comprehension KPIs currently NOT_MEASURED.

## Ownership and remaining decisions

Codex owns this intake, dependency ordering and independent review of Code's implementation. Cowork reviews requirements, traceability and proposed scoring; Code estimates the smallest reuse-first proofs after its current delivery. An independent peer must review this Codex-authored document. No code, profile approval, schedule activation, host change or deployment is authorized by merging this document. Specific unresolved items: source authority and P4 bands, Box 3 placement/context, contextual override precedence, production refresh budget/cadence, and historical binding storage. Progress offline on schema and negative fixtures while these remain open.
