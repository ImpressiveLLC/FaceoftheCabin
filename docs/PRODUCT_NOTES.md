# FaceoftheCabin — Product Notes

> Standing record of product decisions, design rationale, and user research.
> Not a README. Not a spec. The "why" behind what gets built.
> Append-only — decisions are dated and attributed, never overwritten.

---

## 2026-07-26 — Foundational Session

### North Star Principal: See → Think → Act

Every feature decision is evaluated against a single interaction model:

- **See** — the right information is visible at the right level of detail without requiring navigation
- **Think** — context is sufficient to understand what the information means and whether action is needed
- **Act** — the correct action is reachable in one or two taps from the point of understanding

This is not a UI pattern. It is a product contract. A feature that enables seeing but not acting is incomplete. A feature that enables acting without seeing is dangerous.

---

### Audience Personas (from user test group session)

**Mom** — casual user, one or two properties, wants things to work, does not want to learn the platform. Success means she never sees a technical term, never sees a snake_case identifier, and always knows what to do next. Her primary interaction is a notification → one action.

**Tech Analyst** — manages two properties including aging family members' homes. Watches both locations on the same platform. Needs operational metrics (battery %, last_seen age, signal quality) visible without drilling down. Needs action receipts for accountability with caregivers and service providers. Lives the See→Think→Act model in reverse (acts on notification, then needs context to validate the action was right).

**Insurance Adjuster** — evaluates risk and liability. Requires: alert delivery receipts, sensor confidence indicators, consequence-language on destructive actions, and an immutable audit log. Promoted audit log from Phase 2 to core requirement. Silence/bypass actions must include disclosure copy — not optional.

**Technician** (platform owner/developer) — needs full technical view including raw identifiers, IEEE addresses, Z2M friendly names, firmware versions. The only audience that should ever see snake_case names or protocol-layer identifiers.

---

### Ontology Decision

All named things in the platform — hardware identifiers, MQTT topics, API fields, UI labels, infrastructure hostnames, code constructs — are data elements with definitions, layer assignments, primitive/derived flags, and audience-specific rendering contracts.

The ontology lives in `docs/ontology.yaml`. It is:
- Layer-agnostic (describes hardware through UI through infra)
- Git-tracked (changes are versioned and reviewable)
- Machine-parseable (will power the data dictionary UI and formatAttribute utility)
- The authoritative source for the data dictionary help UI

It is NOT a database schema, a frontend data model, or a backend API contract. Those are derived from it.

**Key principle from session**: `z2m_friendly_name` (e.g. `door_second_contact`) is a primitive element constrained to snake_case by MQTT protocol. It is invisible to all non-technical audiences. `display_name` is derived from it and is what every other audience sees. The snake_case constraint is a protocol fact, not a product decision.

---

### Name Management Decision

**Z2M owns hardware identity.** Friendly names in Z2M are protocol primitives — snake_case, immovable at the MQTT layer.

**FaceoftheCabin owns display identity.** A device metadata layer in Postgres holds: `displayName`, `room`, `photoUrl`, `installNotes`, `expectedBehavior`. This is set once at install time and editable anytime.

**At first device discovery**, the platform prompts: "Give this device a name and take a photo of where you installed it." The prompt defaults to a cleaned version of the friendly_name (underscores → spaces, title case). The user can accept or change it. This is the only moment snake_case appears in a non-technical user flow, and only as a pre-filled hint.

**Photo fallback hierarchy**: user install photo → spec sheet image from Z2M device database (keyed by model+vendor) → generic device type icon.

**Semantic layer toggle**: all data elements render per audience context (semantic / systems / technical / compliance). Persistent in localStorage. Default is semantic for new users. This is a progressive disclosure mechanism, not a filter — technical view adds information, never removes it.

---

### Action Model Decision

All device commands route through **Home Assistant**, not direct Z2M MQTT. Rationale: HA is the system of record for device state, automations are aware of manual commands, and the action is logged in HA's own history in addition to the FaceoftheCabin audit log.

The single new backend surface: `POST /api/devices/{deviceId}/command` with body `{"command": "domain.service", "payload": {...}}`.

**Destructive/safety actions require consequence-language confirmation dialogs.** Examples:
- Silence alarm: *"Silencing this alarm means water damage may go undetected. The sensor will not alert again until re-armed."*
- Unlock door: *"This will unlock the front door remotely. Confirm you intend to grant access."*
- Bypass sensor: *"This sensor will stop alerting until you re-arm it. Monitor the situation manually."*

This requirement is non-negotiable. Source: adjuster persona, user test group session 2026-07-26.

**Audit log is a core requirement**, not Phase 2. Every command, state change, alert, and notification delivery is appended with timestamp, actor, target device, action, payload, and outcome. Immutable — append only. Required before the command endpoint ships.

---

### Detail Sheet Interaction Model

Tile tap → sheet slides up over dashboard (preserves context). Three zones:

1. **Header** — display name, room, device type, current state badge, install photo thumbnail
2. **Live metrics** — primary reading large (temperature, contact state, motion), secondary row (battery, signal, voltage, last_seen with staleness color)
3. **Actions** — device-type-aware action buttons, each with appropriate confirmation copy. Escape hatches at bottom: "Open in Z2M ↗" and "View in HA ↗"

Last_seen staleness coloring on the tile itself (not only in sheet): green < 1hr, yellow 1–6hr, red > 6hr. Battery badge on tile at < 20%.

Sheet loads with cached data instantly, refreshes from API in background. No per-device WebSocket in Phase 1 — 5-second poll on open sheet.

---

### Build Order (current)

1. Z2M availability topic handling → device online state (DONE 2026-07-26)
2. Temperature/humidity KPI tiles (DONE 2026-07-26)
3. Device metadata table (Postgres migration) + displayName/room/photoUrl fields
4. First-discovery enrichment prompt in UI
5. formatAttribute(key, value, roleContext) utility — semantic rendering layer
6. DeviceDetailSheet component — three-zone layout, renders through semantic layer
7. POST /api/devices/{deviceId}/command endpoint + HA adapter routing
8. Audit log table + append on every command
9. Action buttons per device type with confirmation copy
10. Tile metadata layer — battery badge, last_seen staleness indicator, location badge
11. Semantic layer toggle (localStorage, settings panel)
12. Data dictionary UI (/settings/dictionary, sourced from ontology.yaml)
13. Alert delivery receipts (HA notification + email/SMS fallback)
14. QA orchestration — Node-RED schedule, POST /api/qa/results, QA status tile

---

### On Naming READMEs

- `cabin-orchestration-platform/README.md` — technical onboarding for developers. Stack, ports, how to run, architecture diagram. Already written.
- `docs/PRODUCT_NOTES.md` — this file. Product decisions and rationale. Audience: product lead, stakeholders, future contributors who need to understand why, not just what.
- `docs/ontology.yaml` — semantic contract. Audience: anyone building on or extending the platform.
- `CLAUDE.md` — AI assistant context. Machine and human workflow instructions. Not a product document.
- A future `docs/DEPLOY.md` already exists covering operational deployment.

Each document has one job and one audience. They do not duplicate each other.

---

## 2026-07-27 — Four-Role Architecture Review

_Multi-role review of the platform architecture brief completed before Claude Code handoff. Full brief in [`ROADMAP.md`](../ROADMAP.md)._

### CIO — Strategic & Operational Review ✓

The platform architecture is appropriately scoped for a family-scale self-hosted deployment. The M920q as a single-node host is a deliberate and reasonable trade-off — operational simplicity over HA. The Cloudflare Tunnel + Tailscale dual-layer network model is sound: public access for family surfaces, private mesh for admin.

**Highest-priority remediation:** `smrekar-platform` is not yet in version control. Push to GitHub from `ilikethelights` before any Claude Code work on that codebase begins.

Actions:
- Push `smrekar-platform` to GitHub immediately
- Register `unicornpingpong.com` at Porkbun
- Document M920q `docker-compose.yml` in CabinAutomations repo (currently local-only)
- Risk noted: Single point of failure on M920q — acceptable for now, revisit for redundancy

### Product Lead — User Experience & Feature Review ✓

The see/think/act model is the right product framing for the ontology. The Admin tab is a strong product decision — configuration without code is essential for long-term family adoption. The Kidde use case is the canonical demo scenario for the platform's discovery capability.

Key decisions:
- The `check_for_new` schedule must be user-configurable per entity from Admin UI — not YAML-only
- Phone PWA for Family Hub should be scoped early — kids checking chores on phone is a key engagement driver
- Ontology UI must use see/think/act vocabulary consistently — never expose `check_for_new` to family users; translate to "Discovery: Checking monthly"
- RulesEnginePanel reductive UI (Active→Reset, Recent→Undo, filterable by time) is the right pattern for non-technical users

### Data Architect — Schema, Lineage & FAIR Review ✓

The canonical entity schema is well-formed and extensible. Three required additions before implementation:

1. `ontology_version: "1.0"` at the ontology root level — migration tooling needs a version anchor
2. `reuse_count` must be a **computed** field, not manually maintained — derived from querying the automation graph at read time
3. `derived_from` must be a **DAG reference structure** — `{ entity_id, relationship_type, transformation }` — not a flat list. This enables horizontal trace across services.
4. Add `data_class` field per entity: `raw | derived | conceptual | composite`
5. Populate `search_aliases` generously including common misspellings — essential for LLM retrieval
6. Every automation producing a state change must write a lineage record: `{ from_event, via_automation, to_state, timestamp }`

### Ontology Lead — Knowledge Graph & Discovery Review ⭐

**What is right:**
- `check_for_new` as a first-class boolean on every entity is the right primitive — opt-in with clear default
- The Tech ID Service as a named platform service (not a cron job) elevates discovery to product-level concern
- Events as first-class ontology entities (not just schemas) means event schemas are versioned, discoverable, and traceable
- The Kidde use case perfectly illustrates the ontology's job: bridge "I'm interested in this" to "here is what you can actually do with your specific ecosystem"

**What needs strengthening:**
- The ontology needs a **relationship vocabulary**: `replaces`, `extends`, `complements`, `monitors`, `controls`, `notifies`, `derives_from`, `triggers`, `depends_on` — these enable horizontal trace
- Add **candidate entity type**: a device/service identified but not yet integrated. Prevents discovery findings from being lost
- Entities must version themselves — each entity needs `version + changelog` so the audit trail can answer "when did `camera.driveway` gain `new_api_available: true` and why?"
- **AI/RAG retrieval strategy decision pending:** start with YAML + embedding; migrate to graph DB when horizontal trace queries become complex

**Discovery check schedule by entity type:**
- Active devices → monthly
- Candidate entities → weekly (actively being evaluated)
- Services → quarterly
- Deprecated entities → never

**Ontology growth model:**
- Grows three ways: (1) manual addition by admin, (2) automated discovery by Tech ID Service, (3) implicit inference by AI layer from usage patterns
- Every growth event is itself an ontology event: `ontology.entity.created`, `ontology.entity.updated`, `ontology.entity.deprecated`
- **Append-only for history** — deprecated entities flagged, never deleted

**The ultimate vision (Ontology Lead final note):** The platform's long-term value is not its automations or its cameras or its family calendar. It is the accumulated knowledge graph of how this specific family's physical and digital environment works, what they've tried, what connects to what, and what they don't know yet. That knowledge graph — versioned, FAIR, AI-queryable, and actively maintained by the Tech ID Service — is what makes this platform irreplaceable. No commercial product can replicate it because it is built from their specific ecosystem, their specific devices, their specific history. That is the Northstar.

---

## 2026-07-30 — Family Hub: Family Notepad Overlay

### Spec

A scrolling family notepad overlay on the right edge of `family-hub.html`, docked next to the existing right-side interaction elements (`#chores-card`, `#dashboard-fab`, `#settings-btn`).

**Default state:** slid-in (collapsed). Shows a "last note received" indicator only — sender avatar/name, message snippet, relative timestamp.

**New note arrival:** default action is to slide out (expand) automatically, showing the last 12 message lines. This persists until either a user selects the slide-in control, or 24 hours have elapsed since the note arrived — whichever comes first. The 24-hour rule is a hard override: even if no user interacts with the control, the panel is forced back to slid-in once a note has been visible for 24 hours.

**Manual control:** any authorized (signed-in) user can slide in/out freely at any time, independent of the auto-expand/auto-collapse rules above.

**Sizing rule:** slid-out width = the width of the *largest* interaction-element box on the right side of the UI; slid-in width = the width of the *smallest* interaction-element box on the right side of the UI. Measured at runtime via `getBoundingClientRect()` against `#chores-card` / `#dashboard-fab` / `#settings-btn` (see `computeNotepadWidths()`), not hardcoded — so it stays correct as those elements' CSS changes per breakpoint.

**History:** slid-out view shows the last 12 messages. A "View old notes ▸" link opens a full scrollable history of the last 50 messages. Anything beyond 50 is dropped (oldest first). An inconspicuous caption near the history link confirms "The last 50 notes are saved."

### Implementation notes

Shipped as a self-contained addition to `family-hub/family-hub.html` (CSS + markup + vanilla JS), consistent with the file's existing single-file, no-build-step pattern. Storage is `localStorage` (`smrekar_family_notes` for messages, `smrekar_notepad_state` for open/collapsed + 24h-timer state), matching how chores, profiles, and settings already persist in this file.

**Built 2026-08-01 — no longer a limitation, see below for what's still open.** Confirmed 2026-07-30 (user question: "cross-device notes should be architected as a real backend, host-agnostic, not client-only"), then actually built the next day: `GET`/`POST /api/notes` on `cabin-backend` (Postgres-backed, Google-token gated), poll-based delivery via the same `setInterval` pattern already used elsewhere in this file (20s), matching the design direction below. `localStorage` (`smrekar_family_notes`) is now an **offline mirror** of server state when signed in and `CABIN_API_URL` is configured, not the source of truth — it only reverts to being the source of truth when signed out or the backend is unreachable. The panel's open/collapsed UI state (`smrekar_notepad_state`) is intentionally still localStorage-only and per-device — that was never meant to sync.

Two real caveats, both currently open (see `docs/DEFINITION_OF_DONE.md`'s HANDOFF section for detail): note **attribution** required an explicitly-selected "Who am I?" actor as of a 2026-08-02 fix (previously silently defaulted to the first profile — a real bug, not intentional); and the public `hub.unicornpingpong.com` deployment has intermittently served a stale Cloudflare-cached `host-config.js` missing `cabinApiUrl`, which silently degrades real visitors to the offline-only fallback without any visible error — check that specifically before assuming sync "just works" on the public URL.

Original design direction (still accurate, now built as described): `/api/notes` on the existing `cabin-backend` (already running, already the designated `api.unicornpingpong.com` shared-services host per ROADMAP §3.3 — no new backend needed), Postgres-backed, poll-based delivery to match this file's existing `setInterval` patterns rather than introducing WebSocket/SSE for v1.

---

## 2026-08-03 — Opportunity Map: UX & Architecture Review

_Requested directly by the user: "let's let the UX lead and application
architect personas weigh in" on how the Tech ID Service's findings
should surface to a real person, after the backend ingestion API
(`TechIdFinding`, `POST`/`GET`/`PATCH /api/tech-id/findings`) shipped
earlier the same day. Two-role review, same format as the 2026-07-27
Four-Role Architecture Review above._

### UX Lead — Interaction & Naming Review ✓

**Product-facing name is "Opportunity," not "Tech ID Finding."**
`tech_id_finding` stays the code/table/API name (no second rename in
one day) but every user-facing surface says "Opportunity" — consistent
with the Name Management Decision (2026-07-26): the technical identifier
and the display identity are different layers on purpose, and only the
Technician audience should ever see `tech_id_finding` at all.

**Reuse the existing Detail Sheet three-zone shape** (2026-07-26) rather
than invent a new interaction pattern — an Opportunity card is a
variant of the same tile→sheet model already specified for devices:

1. **Header** — opportunity-type badge (New API / Deprecation / Better
   Integration / Competitive Product / Complementary Device), one-line
   summary, confidence badge, and **lineage chips**: one per related
   ontology entity, resolved to that entity's `ui_display_name` (never
   the raw id — see the Application Architect section below for how),
   each chip reading "because you have: {device}." This is the concrete
   answer to the user's requirement that recommendations "reference the
   device or analogous device substitute that is directly part of the
   user's current platform" — if a finding can't point at a real,
   resolvable entity already in `docs/ontology.yaml`, the UX Lead's
   position is it shouldn't render as a first-class Opportunity at all.
2. **See more (expand)** — full research summary, every source link,
   `checked_at`. This is **See**: the right detail at the right depth,
   only on demand, not dumped into the card by default.
3. **Act row** — up to three buttons, shown conditionally, mapped
   1:1 to the user's own three named paths:
   - **"Buy it elsewhere ↗"** — opens the first `source` link (or
     `actionable.url` if the finding is purchase-specific) in a new tab.
     Lighter-touch than the destructive-action consequence dialogs from
     the Action Model Decision (this isn't destructive), but still a
     one-line "leaving unicornpingpong.com" notice before the tab opens
     — an outbound link is still an intentional act, and the resulting
     action gets logged either way (see Architect section).
   - **"Request this for the platform"** — always available; submits a
     capability request. Does not silently vanish into a queue: the
     confirmation copy says plainly "this becomes a candidate entity
     the platform operator can review," matching the Ontology Lead's
     2026-07-27 candidate-entity recommendation, not a black box.
   - **"Do it now"** — **only rendered when `actionable.mode ==
     "self_serve"`** on the finding. Shows `actionable.detail` inline
     (a short how-to, using capabilities the platform or an owned
     device already has) with `actionable.url` as an optional deep
     link. This is deliberately the *rare* button — most findings won't
     have it, and that's fine; showing it only when genuinely true is
     what makes it trustworthy when it does appear.

**Think must not be a silent swipe.** Dismissing an Opportunity requires
a one-tap reason (not interested / already have it / not applicable) —
same principle as the Insurance Adjuster's disclosure-copy requirement
from 2026-07-26: an audit trail that only records "gone" isn't an audit
trail. "Think: include" doesn't need a reason (positive signal is
self-explanatory) but still logs.

**Every tap is loggable, and the user should feel that, not just have
it be true in the database.** A small "logged" micro-confirmation
(non-blocking, auto-dismissing) after any Act button — this is the
UX Lead's answer to making the audit-log requirement legible to the
person doing the tapping, not just useful to whoever runs the later
analysis.

### Application Architect — Data, Lineage & Logging Review ✓

**Lineage is a first-class field, not implied by the primary
`entityId`.** `TechIdFinding` gained `relatedEntityIds: string[]`
alongside the existing `entityId` — a finding about one device that's
only interesting *because* of a second, already-owned device (the
canonical Kidde CO Alarm example: the alarm entity plus the Frigate
camera entity that provides an OCR fallback) needs to reference both.
Both fields are lineage claims, and the constraint is explicit in the
record's own javadoc: every id **must** correspond to a real entity in
`docs/ontology.yaml`.

**Honest gap, not a silent one: this constraint is not server-validated
today.** Enforcing it would mean `cabin-backend` holding a live,
queryable index of `docs/ontology.yaml` at submission time — which
becomes possible only once the ontology file is actually reachable at
runtime (see the mount decision below), and even then, validating a
third-party provider's claim (paid tier, bring-your-own-AI) versus just
the reference routine's is a real, not-yet-designed access-control
question. Documented here rather than pretending the constraint is
enforced.

**New capability that makes the "never show a raw id" UX requirement
achievable: `OntologyLookupService` + `GET /api/ontology/entities`.**
`docs/ontology.yaml` was never reachable from the running
`cabin-backend` container before today — the Docker build context is
`../backend` only. Rather than bake the whole file into the image (a
rebuild every doc edit) or duplicate entity display names into
Postgres (a second source of truth to drift), it's bind-mounted
read-only (`docker-compose.m920q.yml`: `../../docs:/app/docs:ro`) and
parsed fresh per request with SnakeYAML — already on the classpath
transitively via Spring Boot's own `application.yml` support, so no new
dependency. This is infrastructure the still-unbuilt data-dictionary UI
(2026-07-26 build order, item 12) will also need — built once, for both.
Degrades gracefully (`found: false`, best-effort humanized label) if
the mount is ever missing, rather than 500ing the whole panel.

**The action log is the same audit-log pattern already required for
device commands, applied to the opportunity surface — not a new
pattern invented for this feature.** New table `tech_id_finding_action`
(`id, findingId, actionType, actorEmail, detail, createdAt`), append-
only, one row per See/Think/Act interaction. `actorEmail` is resolved
from the already-validated Google token
(`GoogleAuthInterceptor` now stashes it on the request after checking
the token, avoiding a second network round-trip) rather than trusted
from the client. This is literally what the user asked for in their own
words: "any new inputs on actions taken from that opportunity map
should be logged as ontology attribute field entries in the db for
opportunity analysis" — `tech_id_finding_action` rows, joined against
`tech_id_finding.entity_id`/`related_entity_ids`, are exactly that
analysis surface once enough volume exists to query.

**Auth tiering got one more distinction.** The submission endpoint's
shared-secret bypass in `GoogleAuthInterceptor` was a path *prefix*
match (`/api/tech-id/findings*`), which would have also waved through
the new `POST /{id}/actions` — a human action-logging endpoint that
must be attributed to a real signed-in person. Tightened to an *exact*
path match on the collection endpoint only; every sub-path (`PATCH
/{id}`, `POST /{id}/actions`, `GET /{id}/actions`) now correctly
requires a human token. Caught by re-reading the interceptor's own
bypass condition while wiring the new endpoint in, not by a report —
worth a second pass any time a new sub-path gets added under an
existing bypassed prefix.

---

## 2026-08-06 — Severity Tiering MVP + First CI/CD: Technical Architect/
Ontology Lead & VP of Technical Enablement Review

_Started from a real, felt problem: motion, front-door, and Blink camera
activity at the cabin weren't registering anywhere in the platform, even
though physical events were confirmed happening. Requested directly by the
user in architect/ontology-lead-plus-enablement-VP framing, mirroring the
2026-07-27 Four-Role format — two roles this time, not four, matched to
what the problem actually needed._

### Technical Architect / Ontology Lead ✓

**Severity is a per-event computed field, not a device state.** The
temptation with an alert-tiering feature is to bolt a fifth value onto
`device_state`'s existing `ONLINE/OFFLINE/UNKNOWN/ALARM` enum. Rejected —
those are different axes. A device can be `ONLINE` while its most recent
*event* was `CRITICAL` (an active leak doesn't take the sensor offline).
`event_severity` is a new, separate ontology entity
(`INFO`/`WARN`/`CRITICAL`), computed by `AlertSeverityClassifier` from
each event's own payload at publish time, not a mutation of the existing
device-health contract.

**A real bug surfaced underneath the feature, not caused by it:**
`Zigbee2MqttAdapter.handleDeviceState()` was updating `DeviceRegistry`'s
live state on every Zigbee2MQTT message but never calling
`EventPublisher.publish()` — compare to `MqttBridgeService`'s equivalent
method, which does. Motion, contact, all 13 paired Zigbee entities were
updating the live dashboard correctly while silently never reaching
`cabin_event`. This fully explains the "no recognition event in the logs"
half of the original complaint and would still be true today if the
severity-tiering work hadn't gone looking at this exact code path.

**Reuse over new infrastructure, but only after checking, not assuming.**
The user asked directly whether Home Assistant should be the notification
router instead of a new backend→ntfy path. Checked rather than guessed:
HA has zero notify capability configured right now — no `notify:` block
in `configuration.yaml`, no paired `mobile_app` device (0 entries in the
device registry), and `cabin-backend`'s own `HA_TOKEN` in the live `.env`
is empty (a separate, unrelated finding). Direct backend→ntfy stays the
pragmatic call, reusing the exact ntfy topic `cabin_camera_overnight_alert`
already established — not because HA-as-router is a bad idea long-term,
but because routing through infrastructure that doesn't exist yet isn't a
fix, it's a second thing to build first. HA email/SMTP notify is a real,
worthwhile, explicitly separate fast-follow for alert-channel redundancy —
logged as an open item, not silently dropped.

**Deliberate scope cuts get written down where they'll be found, not just
remembered.** `event_severity`'s classifier doesn't yet consider
armed/presence state (a `WARN`-tier door-open event scores the same
whether the cabin is occupied or armed-away) — that's in the entity's own
`notes` field in `docs/ontology.yaml` *and* `DEFINITION_OF_DONE.md`'s
punch list, not just this note. Per DoD item 9 ("no silent scope
narrowing"), a cut that only lives in a chat transcript isn't really
documented.

**A repeat incident got promoted, not just re-fixed.** While verifying
the event pipeline end-to-end, found `driveway` (Blink) camera_fps at
`0.0` — `blinkbridge` had silently "given up" after a transient Blink API
failure, the identical undocumented-recovery failure mode already found
and fixed once on 2026-08-03. Fixed again (`docker restart blinkbridge`,
confirmed recovery), but the more important move was moving the missing
Uptime Kuma monitor for this from a suggestion buried in `MAINTENANCE.md`
to an actual `DEFINITION_OF_DONE.md` punch-list item — a fix that keeps
recurring stops being a maintenance footnote and becomes a real backlog
item once it's happened twice.

### VP of Technical Enablement ✓

**Ship the smallest real slice, verify it live, then decide whether to
keep going — don't pre-commit to the whole roadmap up front.** The
severity-tiering feature was explicitly scoped down from the original
4-layer review (severity classes, remove localStorage opt-in, dedicated
`/api/alerts/active` endpoint, armed/presence rules) to just the
classifier and the ntfy push for this session, with the dashboard-facing
`/api/alerts/active` work left open rather than half-built. Each piece
that did ship was built, compiled, deployed to the M920q, and verified
against real behavior (a synthetic `cabin/event/critical` MQTT publish
confirmed `severity: "CRITICAL"` landed correctly and triggered a real
phone push) before moving to the next piece — not batched up and shipped
untested at the end.

**This project had zero automated tests before tonight — the CI/CD ask
made that impossible to defer any further.** The user's own framing was
right: a test-and-revert deploy gate built on top of a test suite that
doesn't exist would never actually trigger, because nothing would be
checked. Writing the first three tests (`AlertSeverityClassifierTest`,
`NtfyAlertPublisherTest`, a Testcontainers-based
`EventPipelineIntegrationTest`) and simply getting `mvn test` to run for
real on the M920q surfaced two pre-existing, undetected build gaps that
had nothing to do with these specific tests:

1. No `maven-surefire-plugin` version was pinned, so Maven silently used
   a 2014-era default that predates JUnit 5 and reports `BUILD SUCCESS`
   after running zero tests.
2. `spring-boot-dependencies`, imported first in `dependencyManagement`,
   silently won BOM precedence over an explicit `testcontainers-bom`
   import listed after it, pinning a stale Testcontainers version no
   matter what the version property said.

Neither gap was visible until something actually needed to run — a
concrete argument for why "we'll add tests eventually" quietly compounds:
the compounding isn't just missing coverage, it's unverified tooling
sitting untested underneath whatever coverage eventually gets added.

**The CI/CD pipeline design paid for itself during its own construction.**
The first draft of the auto-rollback path reconstructed a `docker run`
command by hand from image metadata — caught in review, before it ever
ran for real, that this would have silently dropped every runtime
environment variable (database URL, MQTT broker, ntfy topic), since those
live in the compose files, not the image. Redesigned to roll back through
`docker compose` with a different `IMAGE_TAG`, reusing the exact same
config path as the forward deploy. Worth naming plainly: a deploy pipeline
that had shipped with the original design would have "succeeded" at
rolling back to a backend that couldn't reach its own database — the kind
of failure that only shows up during the next real incident, which is the
worst possible time to discover it.

**Infrastructure debt doesn't stay contained to the thing you're building.**
Getting `mvn test` running directly on the M920q (required for the CI
gate — Docker builds alone don't exercise this) surfaced that the host's
system Java is JRE-only (`openjdk-25-jre-headless`, no compiler at all),
a pre-existing gap invisible until now because every prior deploy went
through Docker's own pinned-JDK build stage. A portable, user-space
Temurin 21 install (no sudo available or needed) unblocks this without
touching the system Java anything else on the host depends on — the kind
of fix that's cheap now and would have been a hard blocker the first time
anyone tried to run this project's tests in CI without noticing why.

## 2026-08-08 — Presence Toggle: A Manual Value Masquerading as a Live One

_Started from a sharp user question, not a bug report: the toolbar's
presence pin has a map-pin icon and reads like a detected location — what
does it actually do if a user manually picks it, and possibly picks it
wrong?_

**The question exposed a real, unflagged design gap, not just a UX
nitpick.** `PresenceProfile` was set exclusively by a manual `PUT
/api/presence` from that dropdown. Nothing derived it from anything real.
That would be a cosmetic gap on its own, except `AutomationRuleService`
already used the value to scale real security-event severity —
`AT_CABIN`/`AWAY` change how seriously a motion or lock event is treated.
A stale or simply-wrong manual toggle was therefore a real safety
consequence sitting behind a control that looked like live telemetry.

**A real signal already existed; nothing consumed it.** `cabin/presence/
nate` — an HA automation doing a WiFi ARP check for a phone on the cabin
LAN, with a deliberately asymmetric debounce (instant "home", 3-minute-
debounced "away", because a false-away-while-actually-home is the
dangerous failure mode for an armed system) — had been live since
2026-08-06 per its own ontology entry. `MqttBridgeService` subscribed to
`cabin/device/#`, `cabin/camera/#`, `cabin/event/#`, `cabin/system/#` —
never `cabin/presence/#`. The signal was doing real work inside Home
Assistant and being silently discarded at the platform boundary.

**Explicitly scoped as N-people x M-locations from the start, not
retrofitted later.** The user's own framing was direct: "this is not a
cabin-only situation" — home will eventually have its own devices,
cameras, and phones, and users won't reliably be in exactly one place.
`PresenceSignalRegistry` is keyed by `(location, personId)` with no
schema assumption of "one person" or "one site"; `MqttBridgeService`
subscribes to `+/presence/#` (wildcarded on location) instead of
`cabin/presence/#`; the derivation (`BOTH_OCCUPIED` = any person present
at cabin AND any person, possibly a different one, present at home;
`AWAY` = no one present anywhere) reads correctly today with a single
real signal and requires zero backend changes the day a second
person's phone, or home's own presence automation, starts publishing.

**Auto-derivation always wins over a manual override once real data
exists — but the manual path isn't removed.** The alternative (delete
the dropdown entirely) would break every instance/location that hasn't
set up a presence automation yet, which is every home-hub location today
and any fresh template clone on day one. Instead: `PresenceService.
recomputeFromSignals()` is a no-op until at least one real signal has
ever arrived for this instance, and becomes authoritative — overwriting
any manual value — from that point forward. The toolbar pin now shows a
small live-dot and a tooltip naming who's actually detected where
(`formatPresenceSignals()`) when auto-derived, versus reading plainly as
manual when it isn't.

**Ontology, replication, and roadmap docs updated in the same pass, not
deferred.** `docs/ontology.yaml` gained `active_presence_profile` (the
new derived entity) and a cross-reference from the existing phone-
presence automation entity noting it's now actually consumed.
`docs/REPLICATION.md` documents the `{location}/presence/{personId}`
topic contract as a plug-in point for a new instance's own presence
detection, independent of whether that instance runs the same HA/ARP-
check approach this one does. `ROADMAP.md` records what's built and what
still isn't (a home-side presence automation, and a formal
tracked-person registry linking `personId` to `family_profile` for a
friendlier label than a raw id).

## 2026-08-14 — Current Alerts Must Be Current, In-Scope, and Server-Owned

_Prompted by the live product showing warning state that did not align with
the device lifecycle ontology, plus a Rules & Alerts sidebar that still made
configuration and delivery claims the app could not prove._

**Event history is not active state.** A recent CRITICAL `CabinEvent` remains
valuable evidence after a leak clears, but it must not keep a current-alert
badge lit. `GET /api/alerts/active` therefore projects only present runtime
evidence. It does not read the latest event and guess that the condition is
still true.

**Visibility does not grant monitoring authority.** Candidates stay visible
for review and `AVAILABLE` devices are in scope but unassigned. Neither state
can produce an active alert. A device participates only when its descriptor is
enabled and its person-controlled lifecycle is `ASSIGNED`. `DEFERRED`,
`IGNORED`, disabled, candidate, and available-but-unassigned devices are
excluded even if an old runtime state still says `OFFLINE`.

**The two current conditions have deliberately narrow semantics.** A current
`DeviceStatus.state == ALARM` is `CRITICAL`. An authoritative
`CheckinStatus == MISSED` is `WARN`. Merely `LATE` is not an alert, raw
`OFFLINE` is not independently promoted, and the browser no longer converts a
warning to critical after 20 minutes. If a device is both alarming and missed,
the alarm wins so a single device is not double-counted.

**The browser is a projection, not a second alert engine.** The old
localStorage opt-in, Reset Alerts control, client timer, and aggregate
`/api/system/health` inference were removed. Navigation badges, the panel
status bar, and the new current-conditions list all consume the same active
alert response. An unreachable endpoint displays “status unavailable” and
does not fabricate an all-clear or a warning.

**Rule visibility now names ownership and configuration truthfully.**
`GET /api/alerts/rules` is generated by `AutomationRuleService` from its real
thresholds and executable rule branches. The UI labels those entries as
`CABIN_BACKEND`, read-only, and either deploy-time or code configured. It does
not imply that a Node-RED or Home Assistant flow exists, and it says CRITICAL
notification delivery runs only when a channel is configured. Editing safety
rules is intentionally still out of scope: adding a UI toggle without a
durable, audited write model would recreate the same false-configurability
problem this change removes.

---

## 2026-09-10 — Home Collector Hardware/Software Path Validated: Multi-Persona Review

_A bench proof-of-concept (SMLIGHT SLZB-MR5U Zigbee coordinator, bridged
through Termux on a stock, non-rooted Android phone) resolved the one real
open hardware/OS question behind `ROADMAP.md`'s Phase 8 — Accessible
Hardware Program: can a spare Android device actually serve as Home's
Zigbee collector, or does Home need its own M920q-class machine or a
Raspberry Pi 4 fallback. Full replayable command log in
[`docs/RUNLOG_2026-09-10_home-collector-mr5u-termux.md`](RUNLOG_2026-09-10_home-collector-mr5u-termux.md).
Reviewed here across seven perspectives so the result — and what it does
and doesn't unblock — isn't left sitting in a run log nobody outside
tonight's session would think to open._

### Product Manager

**The Pi 4 fallback is retired; the remaining constraint moved from
hardware to a routing decision.** Before tonight, "will Termux even work"
was a real go/no-go risk gating whether Home needed a dedicated purchase.
It's answered: Zigbee2MQTT under Termux formed a real Zigbee network
against the MR5U (coordinator firmware confirmed, PAN ID 23611, a
coordinator backup written to disk) — not a partial result, a clean pass.
The next blocking decision is no longer "what hardware do we buy" but
"how does this phone's MQTT traffic actually reach the M920q" (Tailscale,
per the documented plan, vs. some other reachable path) — a decision,
not an unknown, and one only Nate can execute (it needs his own Tailscale
login on the device). Logged as an open item in `DEFINITION_OF_DONE.md`
rather than left implicit in the run log alone.

**Update, same session, 2026-09-11: resolved end-to-end, removed from the
open-items list.** Nate signed into Tailscale on the phone directly. MQTT
traffic from the phone's Zigbee2MQTT now reaches the M920q's real broker
— confirmed independently on both ends, not just the client log. The
only wrinkle: the documented `cabin-hub` MagicDNS hostname doesn't
resolve from Termux's own shell even while Tailscale is actively
connected and routing — the fix is the M920q's numeric Tailscale IP
instead. Full detail in `docs/RUNLOG_2026-09-10_home-collector-mr5u-termux.md`'s
Step 5. This means the Home collector path (coordinator → real Zigbee
network → MQTT → M920q) is now proven end-to-end, not partially — the
scope note above (13 seeded placeholder devices, zero real inventory
yet) still stands unchanged.

**Home's device inventory is still 100% aspirational, and that shouldn't
get conflated with tonight's result.** `DeviceRegistry` already carries
13 seeded Home devices (cameras, locks, an HVAC unit, appliances) — all
`enabled: false`, all placeholders for hardware that hasn't been bought
yet. Tonight validated the *collection mechanism* for one category
(Zigbee), not any of those 13 devices themselves. Scoping the rest of
Home's real device inventory is deliberately a separate, follow-on
effort (see Phase 2 of the in-progress ontology/Home-audit work), not
something this entry should imply is now also done.

### Dev Lead

**Three reusable operational gotchas, none of them specific to this
phone model — worth carrying into `docs/MAINTENANCE.md` so the next
person (or the next device) doesn't rediscover them from scratch:**

1. Termux's auto-selected apt mirror (`linux.domainesia.com` this run)
   silently served corrupted large packages (`Ign:` hash-sum failures on
   `libicu`/`nodejs`, no loud error) — looked exactly like a slow
   download, wasn't. Pin `https://packages.termux.dev/apt/termux-main`
   explicitly, first, on any fresh Termux install, before the first
   `pkg install`.
2. TypeScript 7's native compiler ships zero `android` platform targets
   in its own `optionalDependencies` — confirmed directly, not inferred
   (`npm view @typescript/typescript-android-arm64` returns nothing).
   Never clone-and-build Zigbee2MQTT from source on Termux; `npm install
   zigbee2mqtt` pulls the already-published, pre-built JS and sidesteps
   the whole gap.
3. Zigbee2MQTT's own `cli.js` silently redirects all config to
   `~/.z2m/`, not the package's bundled `data/` folder — every edit to
   the "obvious" location was correctly written and never once read.
   This was the actual root cause behind an hour of debugging a
   USB-auto-discovery fallback that looked like a config or schema bug
   and wasn't either.

**`cabin-orchestration-platform/locations/home/` exists in this repo
right now and has never been mentioned in `MAINTENANCE.md`** — worth
fixing independent of tonight's specific findings, since an operator
reading that file today would have no idea a second-location deploy
template exists at all.

### AI/LLM Prompt Writer

**Tonight's findings currently have zero path into anything Tiny
Helpdesk can answer from.** Confirmed by direct investigation of the
actual runtime call chain (`TinyHelpdeskService.ask()`): the static
`docs/ai-assistant/` corpus is a PR-reviewed tracking/eval system, not
wired to live Ask at all; the live `knowledge_node` Postgres table is
what Ask actually reads, written only by `KbGeneratorService` (auto,
device-derived only) or `POST /api/kb/curate` (manual). Tonight's PASS
result and its three dev gotchas exist in neither — a real, immediate
gap, not a hypothetical one, given a household member could plausibly
ask the helpdesk "can I use an old phone for the Home Zigbee setup"
literally tomorrow and get the generic "I don't have any information
about that yet" fallback.

**Closing it surfaces one small, honest design tension worth naming
rather than quietly working around:** every `KnowledgeNode` curated so
far has been backed by a real `DeviceDescriptor` in the registry — the
class's own code comment assumes `entityRef` is always a device id
"until a second kind of node actually gets built." A Zigbee-coordinator
POC is infrastructure, not a household device, and curating a node for
it (`home-zigbee-coordinator-mr5u`) is exactly that second kind of node,
arriving sooner than that comment expected. Doing it anyway, flagged
explicitly rather than silently, is the right call — the alternative is
forcing a POC into a fake device row just to satisfy a naming
assumption that was never meant to be load-bearing.

### UX Lead

**Nothing user-facing shipped tonight, and nothing should be implied
to have.** The one forward-looking product promise worth flagging now,
before it's built rather than after: the run log's own "next steps"
section describes an eventual "plug an SD card into a fresh phone/tablet
and it just launches" experience. That is a Mom-persona-level unboxing
flow (per the 2026-07-26 Audience Personas) — it cannot ship as a raw
Termux command sequence the way tonight's bring-up necessarily was. Not
scoping that UI now; flagging it so it isn't accidentally treated as
"basically done" once the underlying script exists.

### QA Test Lead

**A real bench test happened tonight with a genuine, checkable pass
signal — and zero automated coverage.** The concrete evidence (a
`Coordinator firmware version:` line, a formed network with a real PAN
ID, a coordinator backup file written to disk) is exactly the kind of
manual-checklist item `docs/QA.md`'s existing structure already expects
for infrastructure that can't yet be exercised by CI. Logging it there,
with the honest known-gap that no automated smoke test exists yet
(tracked against the run log's own "collapse into one script" next
step), keeps this from being verified once and then forgotten the next
time Termux, Zigbee2MQTT, or the MR5U's firmware changes.

### Delivery Manager

**Uncommitted work sat across three real files plus one unrelated one at
session start** — a different session's own `App.jsx` React-key fix had
landed in the same working tree as tonight's documentation. Committed
separately, first, specifically so it doesn't get misattributed to
tonight's narrative in `git log` or in this entry. Tonight's actual
RUNLOG/ROADMAP/HANDOFF trio followed as its own commit, distinct from
the broader documentation-formalization pass this entry is itself part
of — each concern its own commit, matching this repo's own established
git-hygiene discipline.

**`docs/DEFINITION_OF_DONE.md`'s "Last full session close-out" footer
has been stale since 2026-08-14** even though later-dated items were
already being appended to its open-items list underneath it — this is
now the second time that drift has been independently noticed. Fixing
it is the last step of this documentation pass, not a separate
follow-up, specifically so it describes the pass that just happened
rather than becoming stale a second time immediately after being
touched.

### Marketing

**A real, honest, low-key proof point — not a claim to lead with.**
"A spare Android phone, not a new hardware purchase, can run a second
property's Zigbee collector" is a genuine cost/complexity story
consistent with this platform's stated northstar of device flexibility
with no hard vendor/protocol assumption. It is *not* a claim that Home
now works — zero real devices are deployed there, and the MQTT routing
question above is still open. Any external-facing mention of this
should read as "de-risked," never "Home is live."

---

## 2026-09-16 — Alert & Device-List Density: Collapsible Sections With a Safety Floor

_Prompted by a live UI report: the Rules & Alerts "Current conditions" card
was already consuming roughly a third of the viewport with six alerts and had
no ceiling, and Device Manager's Group dropdown could section 100+ devices
into many fully-expanded blocks with no way to collapse any of them._

**A collapsed section is a user preference, not a safety statement.** Every
disclosure caret added this session — Device Manager's group headers, both
Rules & Alerts alert cards, the Monitoring live event log, and the Workflow/
Recent-firings sidebar lists — persists to localStorage per section
(`useCollapsedSections`), but a Device Manager group containing a device in
`ALARM`/`CRITICAL` state, or an alert card holding a `critical`-severity
item, force-expands regardless of that stored preference. The caret itself
disables with a tooltip explaining why, rather than silently doing nothing on
click. This mirrors the existing auto-pin-alarm-devices behavior in Device
Manager's reorder mode — alarm state already overrides display convenience
elsewhere in this codebase, and a dashboard whose entire purpose is
surfacing exactly these conditions cannot let a density feature hide one.

**Device Manager's toolbar had three controls with equal visual weight doing
three different jobs.** Group (sectioning), Filter (row-level visibility
within a section — previously labeled "Show," easy to misread as a second
grouping control), and the horizontal/vertical layout toggle (previously bare
"Groups ↔ / Groups ↕" arrow glyphs) sat in one undifferentiated row. Renamed
Show → Filter with a hairline divider separating it from Group, and replaced
the arrow toggle with explicit "Layout: Side-by-side" / "Layout: Stacked"
text. The seven Group-by dimensions themselves were not reduced — Type/Room/
Workflow/etc. are genuinely different mental models a user would want, not
redundant options papering over one concept.

**No new `docs/ontology.yaml` entity.** Collapse state is UI display
convenience (same category as scroll position or panel width), not a domain
concept with a value a user configures with intent the way `devices.groupBy`
is — so it's documented here and in `CLAUDE.md`, not given its own ontology
entry. Named explicitly rather than silently skipped, per this file's own
"no silent scope narrowing" practice.

**Verified against a mock 42-device backend, not just the existing suite.**
Vitest's jsdom environment exercises the collapse/expand toggles and label
text, but "does an ALARM-state device actually force its group open" needed
a live render with real severity data to trust — confirmed live before this
was called done, alongside the new Vitest coverage added in the same commit.

**Same-day follow-up: Filter became two composable facets, and current
conditions stopped claiming the full page width.** Live user feedback on
the above named two more real gaps.

*"Parent devices only" and "Candidates" were never actually the same kind
of thing.* The single `deviceFilter` enum (`in_scope`/`parents_only`/
`candidates`/`previous`) conflated a structural question (is this a
top-level device or one of its services?) with a lifecycle/setup question
(what state is it in?) as four mutually-exclusive presets — so "parent
devices only, but not Candidate or Assigned" simply couldn't be expressed,
a real, reasonable thing to want. Both facts were already plain per-device
data (`attributes.parentDeviceId`, `deviceLifecycleState()`), so the fix
needed no backend or ontology change — a first pitch of that scope (a
first-class Devices/Services toggle, State pulled out of Group-by
entirely) was explicitly rejected in favor of the smaller, MVP-correct
version: **Parent devices only** stayed a simple toggle, and **State**
became a real multi-select (Candidates/Available/Assigned/Saved for
later/Ignored, any combination) behind one toolbar button rather than a
native `<select multiple>` (needs a modifier key to multi-pick, no live
count) or a row of always-visible chips (costs toolbar width whether or
not each value is relevant right now). "Review previously exposed" stayed
its own separate toggle rather than folding into State, since it triggers
an actual data fetch (previously-exposed devices aren't part of the normal
device/candidate fetches) rather than just filtering what's already
loaded — matching its old exclusive-preset behavior, it still overrides
Parent-only/State while checked. One latent inconsistency, fixed as a
natural side effect rather than left alone: Lifecycle grouping's old
force-override claimed to "always show both setup states" but actually
still excluded Deferred/Ignored (an unreachable "all" string that matched
no real branch) — it now genuinely shows all five states, so grouping by
Lifecycle can no longer produce a "Saved for later"/"Ignored" section that
silently never has anything in it.

*The "Current conditions" card was using far more width than its content
needed.* Direct visual feedback (an annotated screenshot) on the density
pass above: the card already scrolls internally now, but it was still
stretching to the full page width while its actual content — an icon,
a truncated title, a short description — used a fraction of that space.
Capped at `max-width: 520px`.

**Same-day correction: the width cap broke the thing it was supposed to
protect.** Capping the card's width with single-line ellipsis truncation
made real content unreadable, with no way to reach it — a `title`
attribute is a hover-only affordance, not keyboard- or touch-reachable,
so it never actually satisfied "I can read the full alert." Directly
named against this platform's own See → Think → Act northstar (2026-07-26
Foundational Session): a person could **See** a truncated warning icon
but not **Think** through it (no way to read the rest) or **Act** on it
(no path to the device that needed attention). Fixed with two per-row
affordances instead of a tooltip: a real, focusable **"See more"**
toggle (removes a 2-line clamp instead of truncating to one), and an
**"Open device"** action using `ActiveAlert.sourceDeviceId` (a real field
on the backend record, `ActiveAlert.java`) that jumps straight to that
device in Device Manager via a new `pendingDeviceFocus` context slot —
new plumbing, since nothing let one panel hand a target device to
another before this. `AutomationAlertCard` didn't get the same width cap
in the first place, so it didn't need this fix.

**Then: the freed horizontal space needed something to do with itself.**
An annotated screenshot showed Kafka Topics/Workflows/Cabin Backend Rules
sitting empty to the right of the now-narrower alert cards, while those
same cards were pushed all the way below the Node-RED embed — the width
fix solved the density problem but created a *placement* one. Restructured
`RulesPanel` into a top grid (alert cards left, the whole sidebar pulled
up to sit beside them) with Node-RED alone, full-width, below — instead
of the old arrangement (alert cards full-width on top, Node-RED+sidebar
side by side underneath). Explicitly scoped to desktop/kiosk widths per
direct instruction: the narrow-card mobile experience (scrollable,
readable) was already working and didn't need touching, so the new grid
stacks back to a single column under 900px, matching how the cards
already behaved there.

**Same-day correction, again: the top-grid attempt traded one bad gap
for another.** A follow-up annotated screenshot caught two real bugs in
that restructure. First, `AutomationAlertCard`'s empty state was never
actually capped — only `ActiveConditionsCard` got `max-width: 520px` in
the first pass, so "No automation alerts..." kept stretching full page
width regardless. Second, and more consequential: the alerts column was
set to `flex: 1 1 320px` (grow to fill the row) while the cards inside
it stayed capped at 520px — so the *column* stretched to consume all the
space between the narrow cards and the fixed-width sidebar, which then
landed at the far right edge of a very wide row instead of sitting
next to the alerts. A dead gap in the exact center of the page, plus the
sidebar's much taller content (Workflows especially) leaving the shorter
alerts column's remaining height empty below it, since nothing else was
in that column to use it.

The actual fix: cap `.automation-alert-card` itself (covers both the
empty state and every real entry, one rule instead of two). More
importantly, stop treating "alerts beside sidebar" and "Node-RED beside
sidebar" as two separate rows — put Node-RED **in the same column as the
alerts**, stacked below them, so Node-RED's own `flex: 1` naturally fills
whatever height the (now compact) alert cards don't use. The sidebar runs
alongside that whole column, same shape as the pre-2026-09-16 original
layout, just with alerts folded into the main column instead of spanning
full-width above the entire row. This is the version that actually holds
up: no dead gap (the column is sized to its content, not force-grown),
and no idle vertical space (Node-RED occupies it directly).

**Next day: the third correction, and the one that actually stuck.** An
annotated screenshot of the live site named the real remaining problem
directly: Node-RED sharing a column with the alerts fixed the gap, but
an *unloaded* Node-RED embed is just a small centered placeholder message
— most of that column's width sat empty regardless, and the old sidebar
was still pushed out past it. The user's own framing was the right one:
Current Conditions had already proven a compact, internally-scrolling
card works well, so extend that same pattern to everything that used to
live in the sidebar, and let all of it — alerts and sidebar alike — share
the freed horizontal space as a responsive row of columns, with Node-RED
(the one thing that genuinely wants full width, once it's actually
loaded) dropped below as its own section instead of sandwiched between.

Landed as `.rules-cards-row` (`display: grid; grid-template-columns:
repeat(auto-fit, minmax(280px, 1fr))`) holding three columns — alerts;
Kafka + Workflows; Optimization Opportunities + Backend Rules — with
Node-RED full-width below all of them. The per-card `max-width: 520px`
from the earlier pass came out entirely: the grid column is now the
width constraint, and keeping an independent cap on top of it would have
reintroduced exactly the same "content narrower than its container"
waste the whole exercise was trying to remove. `WorkflowRulesCard`'s
workflow list also picked up the same `max-height` + internal-scroll
treatment as `.active-conditions-list` (`.workflow-rows-list`,
capped at 320px) — a handful of workflows is the one list in that column
set with realistic room to grow past a screenful, and it's the one the
screenshot actually showed doing so.

---

## 2026-10-12 — Status Checks: Silencing Needs a Floor and an Undo

A review of the alert flow end to end (Nate asked whether it needed
additional actions) found that the density work of 2026-09-16/17 had been
careful about *collapsing* but the later Ignore/Remind-me actions (2026-09-18)
had not applied the same care to *silencing*, and that "Open device" could
still dead-end. Three gaps, fixed together because they are one chain.

**1. Silencing is not a safe way to get quiet for a CRITICAL check.**
`IGNORED` has no expiry, and the filter that applies it is plain key
membership, so one click on "Ignore for now" could remove an active leak
alarm from the card *and* the nav rail (both read `mergeStatusCheckItems`)
until someone found a way to clear it -- and there was no way. The
2026-09-16 rule was that collapsing for density must never hide an
ALARM/CRITICAL item; silencing is the same hazard by another route. So a
CRITICAL row now offers only a 1-hour "Remind me in", no Ignore, and the
merge itself refuses to honor an `IGNORED` row for a CRITICAL item (so rows
already in the database stop hiding them too, without a migration). This
only governs what this UI shows: the ntfy push for CRITICAL events is a
separate path and was never affected by acknowledgments.

**2. A silenced check has to stay findable.** The card now carries an
"N silenced" disclosure with Restore per entry, built on the
`DELETE /api/alerts/acknowledgments/{key}` endpoint that already existed
but nothing called. It also lists acknowledgments whose condition has
cleared, labelled "not currently active": an `IGNORED` row is keyed by
`device:{id}:{condition}`, so it quietly pre-suppresses that device's *next*
occurrence of the same problem, and without a list there was no way to even
see that. The empty state used to say "No status checks need attention --
built-in safety rules are watching" while checks were silenced; it now says
how many are.

**3. "Open device" now lands on the device.** It set the selection but left
the saved Parent-only / State / Imported-from filters and the group's
collapsed state alone, so a child service or a Saved-for-later device could
send the person to a panel that did not show it. Focus now resets only the
facets that actually hide the target (a focus on an already-visible device
leaves the person's filters untouched), expands its group, and shows a
dismissible notice if the id is not in the device list.

**Deliberately not done.** *Inline Act buttons* (close the water valve from
the alert row): the right shape needs a confirmation design and an
allowlist of safe commands, and the existing "Open device" hop already
reaches the device's own controls -- backlogged rather than rushed. *Clear
`IGNORED` on resolve* (backend): changes what "ignore" means to the person
who chose it, so it is a decision for Nate rather than a side effect of a
UI fix; the silenced list makes the current behavior visible meanwhile.
## 2026-10-12 — Alert History: a log you can review, and a way back from each alert

**The ask (Nate, 2026-09-15):** on Rules & Alerts, clear alerts; get from an
alert to the workflow or device behind it; and have what gets cleared
persisted somewhere reviewable, so an alert that fires all the time can be
recognized and its cause addressed rather than silenced forever.

**What was already true when this was picked up (verified against `main`,
not assumed):** ignore/snooze, "Open device", repeats grouped as history
and the Status Checks merge had all shipped in September (PRs #76–#81,
#89). The remainder was narrower than the ask sounded: no log (the
acknowledgment table is "what is suppressed now" and deletes expired
snoozes), no way back from an IGNORED alert in the UI, and no link from a
workflow-driven alert to its workflow.

**Why two homes instead of one table.** Automation alerts already sit in
`cabin_event`, and copying them would give two answers to "what fired".
Device conditions (`MISSED_CHECKIN`, `DEVICE_ALARM`) had no home at all —
`ActiveAlertService` is stateless on purpose, so an alert vanishes the
moment its evidence does, and no record said a sensor missed its check-in
nine times this week. The log therefore adds only `alert_history` (device
raised/resolved transitions + every acknowledgment action) and merges it
with `cabin_event` at read time. It is append-only.

**Why RESOLVED is slow.** A resolve needs two quiet cycles and is suppressed
for three minutes after boot. The alternative was a log that, after every
backend restart, recorded every open alert as resolved and re-raised — which
would have made the very thing this feeds (repeat counting, W-65) count
restarts as flapping.

**Why the history route is gated, unlike its siblings.** The other GETs
under `/api/alerts` stay open because they show current state. A history of
door and motion alerts plus who silenced what is an occupancy record — the
same data the `/api/events` gate exists for — so it needs a session, a guest
`alerts_read` link is refused, and demo tokens are denied.

**Known limits, stated rather than hidden:** device-condition history begins
at first deploy; the client's alert key for an unconfirmed-command alert
embeds the execution id, so ignoring one does not suppress the next
(DL-2026-10-12-03, open). W-65 (alert noise → Optimization Opportunities,
and the Tiny Helpdesk guidance as docs in git) builds on this log.

---

## 2026-10-12 — Noisy alerts: say what to look at, never "turn it down"

W-65 turns the W-64 log into a finding. When an alert is raised five times
or silenced three times for one device in a week, an Alert noise opportunity
appears with where to look. Two choices worth recording. **Silencing counts
as evidence:** a person who has snoozed the same alert three times has
already decided it is noise, which is a stronger signal than the raw count.
**Safety alerts are never told to tune down:** for a leak, smoke or CO
device, any device alarm and the freeze-risk and safety-alarm rules, the
advice is to find the cause, because a repeating safety alert is exactly the
case where silencing is the wrong response (the same stance that kept the
mechanical-room heater from being called "waste" in POWER_DRAW_ANOMALY).
Advice is a deterministic table, not a model call. Tiny Helpdesk gets the
same guidance as a section of the user guide in git, not a runtime KB write,
because KB content must repopulate from a fresh clone.

---

## 2026-11-11 — Outdoor readings: marked as outside, and service values are points, not lines

Nate's report: the outside probe (`temp_outside_lowest`) was charted and tiled exactly like
an indoor sensor, so a reading near the freeze warning outside made the building look near
freezing while the house was fine. The airport baseline (values pulled from a weather
service) was also drawn as a dashed line, which implies a continuous record nobody
measured.

Two rules came out of the discussion, and they are one idea: **how a mark is drawn says
where the number came from.**

- **A sensor of ours placed outside** is a **dashed line**, labeled "(outdoor)" in the legend,
  table and CSV, with a note under the chart saying it shows the outside air. Its Monitoring
  tile carries an "Outdoor" tag and its own icon. The tag is words and an icon, not a dashed
  border: the card-attention framework (section 15.3) reserves dashed borders for unclassified
  and last-known states, so using one here would have collided with it.
- **A value pulled from a weather service** is a **single point, never a line**: three gray
  points per day, the daily high (triangle up), mean (circle) and low (triangle down). The
  table cell reads `mean (low, high)`. The API (`OutdoorDailyPoint`) gained the low and high of
  each reading beside the mean; a day from an older backend still shows its mean.

How a device is known to be outside: `attributes.placement` is `outdoor` (or `indoor`, which
wins), otherwise the word outside, outdoor or exterior in its room, name or id. That wording
rule is knowingly interim: it fits `temp_outside_lowest` today, and a device whose name does
not say so needs `placement: "outdoor"`. A real placement field (ontology and Device Manager)
is the durable fix and is not built here.

Not changed: the freeze-risk alert logic itself (it lives in the HA automation, and an outside
probe near freezing is exactly the input it should see), the shared chart scale (comparing
inside against outside is the point of the chart), and the CSV export format (outdoor rows keep
the mean only; high and low are on screen).

---

## 2026-11-24 — Wide scrollbars are for kiosk mode only

Reported in Device Manager: reaching for a row's on/off toggle, the scrollbar grew and pushed the row left, then shrank
back before the click landed. Cause: `touch-scroll.js` widened every scrollbar from 16px to 32px for 3 seconds after any
click, key or scroll, in both Cabin UI and Family Hub. The script is removed.

Nate's rule: thick scrollbars only in kiosk mode, for a touch screen with no mouse. Every rule in `touch-display.css` that
restyles a scrollbar is now scoped to `.kiosk-mode` at a fixed 32px; outside kiosk the page keeps its own scrollbars,
including on touch devices. Only the kiosk switch changes the width.

## 2026-12-19 · W-64 · History without chart data (Codex)

Signed in at a location with devices, you can open **Monitoring → Sensor History → Alert History** or **Security & Presence** while charts load, even if the location has no chart readings. Each history still checks your access. If chart fields fail to load, refresh the page to retry.

The live check for #992 exposed a delay because the whole reporting panel waited for the chart field list. Only Comfort & Air and Energy need that list. Empty locations still hide the panel. This changes when tabs appear and leaves reporting definitions and permissions intact.
