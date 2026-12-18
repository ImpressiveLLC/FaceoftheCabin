# AGENTS.md — FaceoftheCabin platform
<!-- GENERATED from CLAUDE.md by .claude/skills/orchestration-hub-wingman/scripts/fed-regen.sh. Do not edit by hand: change CLAUDE.md, run the script, commit both. Drift check: fed-check.sh. -->

## Doc 27 environmental-node collaboration handoff

Start with [Doc 27 build and integration plan](docs/hardware/doc27-environmental-nodes.md),
[master device allocation list](docs/hardware/doc27-device-inventory.json),
[schematics](docs/hardware/doc27-schematics.md), and
[model/shadow decisions](docs/governance/handovers/HO-2026-10-16-doc27-poc2.md).
Three active node builds: main-level monitoring, bathroom exhaust/heat control,
mechanical-room control. Lower-level monitoring-only node deferred. Hardware is ordered,
not commissioned. Reuse candidate type names plus hub/room/purpose; never rename stable
device IDs or infer capabilities from climate-topic membership. Midea and S6 are included;
the S6 is the user's “air pump,” not a second purchase. Prompt/contract work first;
shadow mode deferred. POC2 specification below remains pending implementation.

This file gives Codex full context for every session — on any machine,
at any location.

Before READY and after release, follow [Increment closeout](docs/DEFINITION_OF_DONE.md#increment-closeout). On resuming work, check the last linked record for unfinished verification before taking the next feature.

**Canonical repo:** `https://github.com/ImpressiveLLC/FaceoftheCabin`
(Previously `smrekarfamilia-sudo/FaceoftheCabin` — always use the ImpressiveLLC URL.)

---

## Multi-machine workflow (IMPORTANT — core product tenet)

This platform is designed to be worked on across multiple machines. The rule is simple:

| Machine | Identity | Role |
|---------|----------|------|
| Windows PC, Minneapolis | `ilikethelights` | Primary dev — UI, backend, new features |
| Lenovo M920q at cabin | `m920q` / "at the cabin" | Cabin hub — Docker stack, Z2M, HA, integration testing |
| Any future machine | — | Clone repo, follow same steps |

**Before switching machines:**
1. `git push origin main` on the machine you're leaving
2. On the new machine: `git pull origin main`
3. Never commit directly on the M920q unless doing cabin-specific infra work — push from there immediately

**Several Claude sessions work this repo at once.** Before merging any PR or
pushing to a shared file, load `.claude/skills/fotc-peer-merge-sequencing/`:
find the agreed merge order, check the other live sessions and every open PR
with `git merge-tree`, settle overlaps with a merge-order note on the PR, and
merge strictly one at a time. Work in your own worktree, never another
session's checkout.

**Single source of truth:** GitHub `ImpressiveLLC/FaceoftheCabin`. If something isn't there, it doesn't exist on other machines.

**If Claude can't find prior work:** it means it wasn't pushed before switching. Check `git log --oneline` on the originating machine before concluding work is lost.

**Several agent sessions (Claude Code, Codex, Cowork) push to this repo at once.**
Load the project skill `cabin-peer-agent-collaboration` when a PR conflicts, an
Autofix event arrives, or you are about to merge: it covers re-reading a branch
before touching it, repairing conflicts by merging `origin/main` in (never
rebase or force-push), the resolver for the append-only tables every PR edits,
merging only a clean PR pinned to the commit you checked, and which PRs wait
for Nate.

**Recall before asking, save after learning.** When a fact, master doc or id is
missing, look in this order and stop at the first hit: the board and thread,
Project docs and memory, the repo, Gmail/Drive/Calendar, then the web for
anything that describes the world now. Ask the user only after that, in one
question. Save what you learn where it belongs (decisions to git and the board,
a found master doc to `docs/governance/rte/context-registry.md`, claim material
never to GitHub) and keep a lane cursor (the last board comment id you read) so a
long-lived session resumes by what is new. A first hit is a lead, not authority:
verify provenance, later rulings and current state, and re-read the board summary
and active holds because comments can be edited. Details: registry section 1a.

**Decisions made where Claude can't commit (Claude web at the cabin — no
Claude Code on the M920q) need an explicit hand-back, not just a good
conversation.** Found 2026-08-06: a real, discussed, agreed decision about
`blinkbridge`'s architecture was made in a cabin Claude-web session and
then genuinely lost — nothing in the repo recorded it, and the next
Claude Code session had to reconstruct it from the user's memory alone.
The context-loading side of this was already solved (paste CLAUDE.md's
URL at the start of a cabin web session — see the cabin-context guidance
this file is meant to satisfy), but nothing closed the loop on the way
back out. **If you reach a real decision, plan, or agreement in a session
that can't commit to git directly, tell the user exactly what to paste
into `docs/DEFINITION_OF_DONE.md`'s "Next Session — Open Items" list
before the session ends.** A decision that exists only in a chat
transcript does not exist for the next session, Code or web.

---

## What this repo is

A Spring Boot + React monorepo that unifies **two physical locations** (cabin,
home) under one management UI. It is a **management layer on top of Home
Assistant + Zigbee2MQTT**. Under D27 Q-OC-5, user-authored schedules and
triggers belong in the existing platform `WorkflowRuleService` at both locations;
HA/MQTT are integration/execution paths. W-71 extensions remain planned.
This platform also handles device visibility, configuration,
telemetry dashboards, and (soon) a user-friendly Zigbee device manager.

**Existing cabin leak, freeze and siren automations stay in HA; do not duplicate
them here.** The canonical safety automation
file lives in `ImpressiveLLC/CabinAutomations` (`automations/leak_freeze_automations.yaml`).

---

## POC2 handoff: `express_need` ("I'm cold")

**Specification only; implementation pending.** References:
[D27](docs/governance/decisions/ontology-decisions.md),
[POC2](docs/ai-assistant/wsjf-backlog.md),
[W-66 / W-75](docs/governance/backlog.md), and the
[intent-slot package](docs/ai-assistant/training/intent-slot/README.md).
The Python schema and, since 2026-10-16, the Java contract accept `express_need` and `concept` (11 needs in
[`concepts.json`](docs/ai-assistant/training/intent-slot/concepts.json), also the ontology entity `human_need_concept`; `bright` is an
alias of `light`); the route answers a need with its name and no options.
The admin-only, flag-off `/api/helpdesk/propose` route returns proposals only and
has no executor. This handoff neither completes POC2 nor enables W-75.

**Priority (Nate, 2026-10-26):** Ask's goal is answering configuration and
maintenance questions from the corpus, so the order is C2 corpus, then C1
evaluated retrieval, then C3 one-stop Ask (W-117,
[directive](docs/ai-assistant/wsjf-backlog.md#priority-directive-corpus-answers-first-nate-2026-10-26)).
This POC2 and the intent/slot slot-level polish are parked behind it, except
the question-versus-command boundary (config questions must reach
`answer_question`, never be treated as commands). Nothing here is deleted.

### Meaning, slots and output

`express_need` expresses an affirmative human need or comfort state, not a device
command, sensor observation, diagnosis, target temperature or permission to act.
The model classifies language; governed concept data chooses possible responses.

| Slot | Requirement for this slice |
|---|---|
| `concept` | Required canonical W-66 string. This demo supports `cold` only; other seeds need review and explicit support, not automatic heater mappings. |
| `site` | Optional string, stated by the user or supplied in trusted request context; no default to cabin. Resolve an authorized site before offering an action. |
| `location` | Optional stated room/area string; preserve as a constraint, never silently substitute the mech room. |

Omit absent optional slots. For this intent, omit device, state, attribute/value/unit
slots: do not invent an action from a feeling. POC2's optional `card_target` is trusted
**request input**, not a model-output slot; validate and preserve it, clarifying
conflicts rather than overriding it. The current text-only route needs explicit
context plumbing before relying on such input.

Proposed extension of the existing five-field envelope (not valid under r1 yet):

```json
{
  "intent": "express_need",
  "slots": {"concept": "cold"},
  "requires_confirmation": true,
  "clarification": null,
  "automation": null
}
```

Here `true` is the package and data convention (Cowork ruling, #244 7032742877;
[reconciliation note](docs/ai-assistant/proposals/2026-11-20-express-need-confirmation-reconciliation.md)).
It marks only that any resulting action needs confirmation: recognizing a need has
no side effect, selects no action and grants no execution authority. A subsequent
action proposal requires confirmation regardless of that model field. Retain strict JSON,
required envelope fields and `additionalProperties: false`; conditionally require
`concept`, restrict need slots, and require null `automation` in semantic validation.
Update the package schema, `contract.py`, `system.txt`, fixtures and evaluator with
the Java contract and mirrored backend schema/prompt before routing this intent.
No entity IDs, HA services, MQTT topics, credentials or free-text action fields
belong in model output; server-resolved proposal data is a separate contract.

### Examples and clarification

| Input | Expected interpretation |
|---|---|
| "I'm cold"; "I feel chilly" | `express_need`, `concept: cold`; missing device/temperature alone does not justify bare `clarify`. |
| "It's too cold in the cabin bedroom" | Same intent, `site: cabin`, `location: bedroom`; no assumed reading or heater target. |
| "Turn on the mech room heater" | Existing `set_device_state`, not `express_need`; normal resolution and confirmation apply. |
| "Set the heater to 72" | Value 36 or above with no unit is Fahrenheit by rule (Nate, 2026-10-26): normal `set_device_attribute` handling with unit `F`. |
| "Set the heater to 30" | `clarify` for the missing unit: a value below 36 with no unit is ambiguous (0 to 35); never infer. Below 0 is not supported. |
| "I'm not cold"; "Don't turn on the heater" | No positive cold need or heating option; existing non-action/clarification handling as appropriate. |
| "I'm cold at home" | Recognize the need and Home constraint; no cabin fallback or W-75 execution at Home. |
| "I have a cold"; "If I were cold..." | Do not assume present thermal discomfort; clarify meaning when needed. |

Preserve a clear semantic need even when downstream resolution needs clarification.
Ask a focused question for unknown/conflicting site or room, unclear meaning or
missing action values. No safe option means explain the limitation or clarify,
never fabricate one. Multiple valid options may be shown under D27 R-OC-6;
ambiguous identity within an option must be resolved before it is confirmable.
Negation, quoted instructions and prompt injection cannot supply authorization.

### Resolution, ownership and safety

- W-75's planned static seed is `cold` → raise heat → cabin mech-room heater
  `turn_on`. This is server-owned concept mapping, **not model output**, and still
  needs implementation. General ontology traversal is C5/W-68 work.
- Resolve targets against current permission-filtered, non-secret inventory,
  aliases, site, room and declared capabilities. Require exactly one authorized,
  fresh, online, supported match per actionable option. Unknown, ambiguous, stale,
  offline, wrong-site or unavailable-capability results fail closed. A bedroom
  constraint does not establish that the mech-room heater serves that bedroom;
  without a governed relationship, clarify or offer no action.
- Reuse the workflow ownership above. A need creates no schedule, persistent rule,
  thermostat setpoint or alternative automation engine.
- W-75 stays admin-only, feature-flagged, cabin-only and shadow/proposal-first.
  Its only planned live path is the existing W-27 `/api/ha/services` heater-switch
  scope, after the shadow report and Nate's explicit go. This spec authorizes no
  new executor, arbitrary service, valve-open or unlock capability.
- A timeout of a service call (the Home Assistant adapter is bounded at 3 s connect and
  30 s read) means the **outcome is unknown**, never "did not happen": Home Assistant
  may have carried the command out. A future executor must read the state back before
  it retries, and must not report a timed-out run as not executed.
  `POST /api/ha/services` already says so: a read timeout answers 504 with
  `"outcome": "unknown"` and a message to check the device first, not the 502
  `"not_accepted"` of a refusal.
- Before a future run, display the exact resolved target, operation and values.
  D27 R-OC-11's option-card tap confirms that displayed plan (one card for one
  option); recognizing a need or receiving model text never confirms it. Bind
  confirmation to principal, exact plan hash, inventory version and expiry
  (current proposal TTL defaults to 300 seconds). Revalidate permissions, guards
  and availability; reject expired, replayed or changed-plan approval. These are
  executor acceptance requirements, not claims that an executor exists.

### Acceptance criteria for implementation

1. Reviewed gold covers affirmative paraphrases, explicit site/room, direct-command
   contrast, negation, hypothetical/medical ambiguity, missing units, wrong site
   and injection. Plain "I'm cold" produces the envelope above without invented
   target, temperature, action or automation.
2. Python and Java contracts agree: missing/unknown concept, disallowed need slots,
   extra fields, IDs/services/topics and non-null need automation fail validation.
   Existing intent fixtures pass; backend schema/prompt copies match the package.
3. Resolver/proposal tests cover zero/one/multiple matches, conflicting context or
   card target, unauthorized/stale/offline targets and unsupported capabilities.
   Zero wrong-target/invented-entity acceptance; no action crosses Home/cabin.
4. Proposal/shadow tests prove zero executor calls, flag-off and non-admin denial,
   and no mutation from the need itself. Future live tests prove confirmation
   binding/revalidation and zero unconfirmed executions before W-75 can run.
5. Preserve package gates: structured output ≥95%, intent accuracy ≥90%, slot micro
   F1 ≥90%, zero critical fixture failures. Report the cold subset plus overall
   results, M920q p50/p95 latency and wrong-target count (must be zero). Unrun runtime
   gates remain `NOT_MEASURED`, `release_eligible: false`; offline success establishes
   neither deployment nor runtime safety or training quality.

---

## Repo structure

```
cabin-orchestration-platform/
├── backend/                         Java 21 / Spring Boot 3.3.5
│   └── src/main/java/com/cabin/orchestrator/
│       ├── api/                     REST controllers (devices, camera, events,
│       │                            dashboard, presence, system health)
│       ├── automation/              AutomationRuleService (safety rules only)
│       ├── devices/                 DeviceRegistry, DeviceDescriptor, DeviceStatus,
│       │   └── display/             DeviceType, DeviceCapability, ProtocolAdapter,
│       │                            DeviceDisplayConfig(Service)
│       ├── events/                  CabinEvent record, CabinEventService (Postgres),
│       │                            AlertSeverityClassifier, NtfyAlertPublisher
│       │                            — see "Event pipeline & alerting" below
│       ├── family/                  ProfilesController, ChoresController,
│       │                            NotesController — Family Hub's backend surface
│       ├── integrations/
│       │   ├── cameras/             CameraIntegration (stub)
│       │   ├── google/              GoogleHomeIntegration (stub)
│       │   ├── homeassistant/       HomeAssistantAdapter (ha_rest — location-aware)
│       │   ├── kidde/               KiddeIntegration (stub)
│       │   └── zigbee/              Zigbee2MqttAdapter — Z2M bridge, the live
│       │                            13-device cabin Zigbee mesh runs through this
│       ├── kafka/                   EventPublisher → cabin.events.raw,
│       │                            EventConsumer ← persists to Postgres +
│       │                            triggers NtfyAlertPublisher on CRITICAL
│       ├── mqtt/                    MqttBridgeService (subscribes cabin/# —
│       │                            devices, cameras/Frigate, direct events)
│       ├── ontology/                OntologyController + OntologyLookupService
│       │                            (resolves ontology.yaml ids to display names)
│       ├── techid/                  TechIdController — Opportunity Map backend
│       └── workflow/                WorkflowRuleService (See→Think→Act engine —
│                                    trigger/clear matching, actions, executions),
│                                    RulesController, JdbcWorkflowRuleStore,
│                                    JdbcWorkflowVocabularyStore (DB-backed
│                                    trigger/action catalog, reseeded from code
│                                    on every boot, never user-editable)
│   └── src/main/resources/
│       └── application.yml          All env-var-driven config
│   └── src/test/                    First tests added 2026-08-06 — see
│                                    "Testing" section below before assuming
│                                    `mvn test` "just works" on a new host
├── ui/                              Vite + React + lucide-react
│   └── src/
│       ├── App.jsx                  Five-panel shell + LocationSwitcher
│       └── styles.css
├── infra/                           Docker Compose stack (cabin)
│   ├── docker-compose.yml           8 services — see below
│   ├── docker-compose.local.yml     Local dev override (skips HA + watchdog)
│   ├── mosquitto.conf
│   ├── frigate.yml                  Cabin cameras (disabled until installed)
│   ├── init-db/001_schema.sql
│   ├── grafana/provisioning/
│   └── watchdog/watchdog.py
├── docs/
│   ├── ARCHITECTURE.md
│   ├── device-topic-contract.md     MQTT topic schema
│   ├── integration-strategy.md
│   ├── tailscale-remote-access.md
│   └── nodered-starter-flows.md
└── scripts/
    ├── bootstrap-ubuntu.sh
    └── check-ssd-health.sh
```

---

## Key models

### DeviceDescriptor (static config)
```java
record DeviceDescriptor(
    String deviceId, String name, DeviceType type,
    Set<DeviceCapability> capabilities,
    String protocolAdapter,   // "mqtt" | "ha_rest" | "rtsp" | "http_poll"
    String connectionString,  // HA entity_id, MQTT topic, RTSP URL
    boolean enabled,
    String location           // "cabin" | "home"
)
```

### DeviceStatus (runtime state)
```java
record DeviceStatus(
    String deviceId, DeviceType type, String name,
    String state,             // ONLINE | OFFLINE | ALARM | UNKNOWN
    Instant lastSeen,
    Map<String, Object> attributes,
    String location
)
```

### CabinEvent (event pipeline — distinct from DeviceStatus.state above)
```java
record CabinEvent(
    String eventId, String sourceDeviceId, String eventType,
    String severity,          // INFO | WARN | CRITICAL — see below
    Instant timestamp,
    Map<String, Object> payload
)
```
**`DeviceStatus.state` is device health** (is it online, is it in an alarm
condition right now). **`CabinEvent.severity` is per-event, computed by
`AlertSeverityClassifier.classify(attrs)`** from that event's own payload —
a device can be `ONLINE` while its most recent event was `CRITICAL` (an
active water leak). Don't conflate the two axes; see
`docs/ontology.yaml`'s `event_severity` entity for the full rationale.
Classification rule (MVP, no armed/presence awareness yet — deliberate
scope cut, see `docs/DEFINITION_OF_DONE.md`'s punch list):
`water_leak`/`smoke`/`alarm` true → `CRITICAL`; `tamper`/`battery_low`
true or `contact` false → `WARN`; everything else → `INFO`.

### DeviceCapability enum
`TELEMETRY, COMMAND, STREAM, ALARM, PRESENCE, CLIMATE, ACCESS_CONTROL, APPLIANCE, POWER_MONITOR`

### DeviceType enum
`SMOKE_ALARM, CO_ALARM, WATER_LEAK_SENSOR, CAMERA, LOCK, MOTION_SENSOR,
CONTACT_SENSOR, THERMOSTAT, TEMPERATURE_SENSOR, HUMIDITY_SENSOR,
WATER_PRESSURE_SENSOR, POWER_METER, DISHWASHER, WASHING_MACHINE, DRYER,
ROUTER, UPS, GOOGLE_HOME_DEVICE, HOME_ASSISTANT_ENTITY, DASHBOARD`

### Location roles (D24, ratified 2026-10-13 — enforced for the hub's presence counting by W-38 slice 1; the siren gate is unchanged)
A person's relationship to **one location**, separate from `HouseholdRole`
(what a signed-in principal may do):
- **`primary`** — the active users of the location (they live there or use
  it). Their phone is checked and their presence counts; the siren gate
  recognizes them.
- **`maintenance`** — establishes and maintains the location, does not own
  it. Same credentials as primary plus elevated ones, but never recognized
  as on-site: a **guest** for presence (no phone check, no counted signal).
  One person can hold both at one location (at the cabin, Nate does).

Enforcement (W-38 slice 1): the backend's tracked-person registry (`tracked_person_location_role`, admin-only
`/api/presence/roles`) makes `PresenceSignalRegistry` count primary-role persons only. A maintenance-only arrival is
not counted, publishes no `PRESENCE_CHANGED`, and is recorded once as a `MAINTENANCE_VISIT` INFO event; an
unregistered person is still counted and flagged (`unregisteredCounted`). **The siren gate itself lives in Node-RED
and Home Assistant and is not changed by this**: it still depends on the phone check
(`check_authorized_user_phone_wifi.sh <person_id>`, person- and site-agnostic; the phone's MAC and LAN live in an
uncommitted `authorized_user_phones.conf`) and a publisher existing for primary users only. Seed:
`scripts/host/w38-register-primary-presence.sql`. Setup for a new clone: `docs/REPLICATION.md` §3
"Who counts as present". Ontology: `location_role`,
`check_authorized_user_phone_wifi`, `nodered_cabin_security_siren_gate`.

---

## Two locations, one head (D23, ratified 2026-10-13)

The M920q at the cabin is the **head** for both locations: the only Home
Assistant, Postgres, Kafka, `cabin-backend`, Grafana, Frigate, Node-RED and
Zigbee2MQTT bridge run there. **Home is a collector**, not a second stack:
Termux Zigbee2MQTT publishing under `home_z2m/...` and a phone-side
network-scan agent, both reporting to the M920q over MQTT and Tailscale
(`docs/MAINTENANCE.md`, "Home Location"; bench confirmation in
`docs/RUNLOG_2026-09-10_home-collector-mr5u-termux.md`). There is no Home
Assistant at Home and no `home-hub`.

| | Cabin (the head) | Home (a collector) |
|---|---|---|
| Runs | Lenovo ThinkCentre M920q, Ubuntu 24.04, 32 GB RAM: the whole stack | Android phone running Termux, plus a Zigbee coordinator: Zigbee2MQTT and the scan agent only |
| Tailscale hostname | `cabin-hub` | reaches `cabin-hub`; nothing at Home serves the platform |
| HA, Grafana, Frigate, Node-RED, Spring Boot API | `http://cabin-hub:8123`, `:3000`, `:5000`, `:1880`, `:8080` | none (the M920q serves Home's data too) |
| Zigbee2MQTT | `http://cabin-hub:8080`, base topic `zigbee2mqtt` | its own instance, base topic `home_z2m` |

The M920q is x86_64; ARM/Android appears only in the collector role (see
"Design constraints"). Tailscale is the only VPN.

**Blank is correct for Home's Home Assistant settings.** `HOME_HA_URL`
defaults to `http://home-hub:8123`, but `HOME_HA_TOKEN` and `vault_home_ha_token`
are blank on purpose and `HOME_HA_DEPLOYED` defaults to `false`
(`HaTokenHomeHealthIndicator`), so `application.yml` reports Home's HA as out
of service by design. That flag means only "a separate Home Assistant exists at
Home for `cabin-backend` to call"; it was renamed from `HOME_HUB_DEPLOYED`
(W-60), and the old name is still read for one release. A Home Assistant at Home would be a new decision (D23, R-HD-4). Do not
treat `home-hub` URLs as live, and do not read "Home Assistant unreachable at
Home" as an outage. The old `cabin-orchestration-platform/locations/home/` stack
overlay was never deployed; it was retired and removed (W-59).

---

## Deployed cabin stack (as of 2026-07-25)

The cabin M920q is **live**. Home Assistant + Zigbee2MQTT are running.
**13 Zigbee devices are paired and confirmed working** (2026-07-25 session).
Coordinator: Sonoff Dongle Plus V2, `ember` adapter. HA discovery confirmed.

**Paired entity IDs (live on M920q):**

| Entity ID | Role |
|---|---|
| `leak_mech_room` | Leak sensor, mechanical room |
| `leak_alarm_fridge` | Leak sensor/siren, fridge |
| `leak_alarm_dishwasher` | Leak sensor/siren, dishwasher |
| `leak_alarm_bathroom` | Leak sensor/siren, bathroom |
| `temp_mech_room` | Temp/humidity, mech room |
| `temp_kitchen` | Temp/humidity, kitchen |
| `temp_outside_lowest` | Outdoor low temp probe |
| `heater_mech_room` | Smart plug — mech room heater |
| `main_water_valve` | Zigbee valve actuator — main shutoff |
| `door_front_contact` | Front door contact sensor |
| `door_second_contact` | Second door contact sensor |
| `motion_entry` | Entry motion sensor |
| `smart_switch_breaker_box` | Smart switch — breaker box |

**Still pending hardware (not yet installed):** entry light, deterrent plug,
RF tripwire routers, spare siren, water heater switch.

**HA networking constraint:** HA runs `network_mode: host` on M920q. Other
containers must reach it via LAN IP (`192.168.2.46:8123`) or Tailscale IP
(`100.77.44.113:8123`) — NOT by container hostname.

Z2M coordinator: SONOFF ZBDongle-E (USB on M920q).

**Important device note:** The THIRDREALITY leak sensor's `water_leak_buzzer`
property is independent of `water_leak` — `leak_spare_siren` uses the buzzer
as an intrusion siren without triggering false leak alerts. The platform's
Zigbee adapter must handle this sub-property generically.

---

## Storage (read `docs/STORAGE_ARCHITECTURE.md` before touching disk, retention or backups)

Two disks: the NVMe `/` is hot (Postgres, Docker); the rotational HDD `/storage` is the cold tier (video, telemetry archives, backups) and was 94% full on 2026-10-10 (640 GB of it nightly backups with no pruning, W-48). `cabin-backend` warns at 60% and 75% full (`StorageMonitorService`, W-11, lowered from 80/90 on 2026-10-13 after the disk reached 99%; `GET /api/system/storage`) but never deletes; the host's `cabin-storage-trim-agent` trims old backups on its own at 70% (W-11b) and the disk-alert Act step has a Trim control (W-62). BI telemetry (the `TELEMETRY` rows behind temperature, humidity, presence, CO2 and the rest) is the data to keep: never delete or archive-and-delete it without a warning first (W-49; the monthly archival job has none today). Recorded video and old backups are disposable. Permanent deletions are run by the owner from a dry-run-first script, not by an agent session. The project skill `cabin-storage-tiers` carries these rules.

---

## Docker services (cabin stack)

**Two compose files, two different jobs — don't read either alone.**
`infra/docker-compose.yml` is the template for a *fresh* single-machine
deployment (8 services: mqtt, postgres, kafka, grafana, homeassistant,
nodered, frigate, watchdog — no `cabin-backend`/`cabin-ui`/`family-hub` at
all). `infra/docker-compose.m920q.yml` is the actual M920q overlay: it
**disables** mqtt/homeassistant/nodered/frigate/watchdog from the base file
(a separately-managed Mosquitto/HA/Node-RED/Frigate stack already existed
on that host before this project did) and **adds** `cabin-backend`,
`cabin-ui`, and `family-hub`, which exist only in this overlay.

**What's actually running on the M920q** (confirmed via `docker ps`,
2026-08-06 — this is the ground truth, not either compose file read in
isolation):

| Container | Role |
|---|---|
| `cabin-backend` | This project's Spring Boot API (port 8090) |
| `cabin-ui` | This project's React device-manager UI |
| `family-hub` | Static Family Hub HTML |
| `cabin-postgres` | TimescaleDB — devices, events, notes, chores, profiles, tech-id findings |
| `cabin-kafka` | KRaft, no Zookeeper — `cabin.events.raw` topic |
| `cabin-grafana` | Dashboards (currently no working login — see `docs/MAINTENANCE.md`) |
| `mosquitto` | MQTT broker — pre-existing, not this project's `mqtt` service |
| `homeassistant` | Pre-existing, `network_mode: host` |
| `nodered` | Pre-existing — owns real automation logic, see warning at top of this file |
| `frigate` | Pre-existing — camera detection/recording |
| `zigbee2mqtt` | Pre-existing — the 13-device cabin mesh's coordinator bridge |
| `blinkbridge` | Pre-existing — bridges Blink's cloud API into Frigate/MQTT. Has a known no-self-heal failure mode after a transient Blink API error (fixed twice by a manual `docker restart blinkbridge`, 2026-08-03 and 2026-08-06) — see `docs/MAINTENANCE.md`'s punch list, an Uptime Kuma monitor for this is still open |
| `mediamtx` | Pre-existing — RTSP/stream relay Frigate and blinkbridge both use |
| `cloudflared` | Pre-existing — Cloudflare Tunnel for public `unicornpingpong.com` access |
| `uptime-kuma` | Pre-existing — monitoring |
| `homepage` | Pre-existing — dashboard/link launcher |

**On Windows/Docker Desktop:** HA uses `network_mode: host` which maps to
the Docker VM, not the Windows host. Use `docker-compose.local.yml` override
to skip HA and watchdog for local dev (see Dev setup below).

---

## Dev setup (local Windows machine)

### 1 — Docker stack (without HA)
```powershell
cd "H:\My Drive\cabin-orchestration-platform-expanded\FaceoftheCabin\cabin-orchestration-platform\infra"
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d
```

### 2 — Spring Boot backend
```powershell
cd "..\backend"
.\mvnw spring-boot:run
# API live at http://localhost:8080
# Kafka/MQTT failures are logged as warnings — app still starts
```

### 3 — React UI
```powershell
cd "..\ui"
npm install   # first time only
npm run dev
# UI live at http://localhost:5173
```

### 4 — Point UI at local backend (create ui/.env.local)
```
VITE_CABIN_API_BASE=http://localhost:8080
VITE_CABIN_WS_BASE=ws://localhost:9001
VITE_CABIN_GRAFANA_URL=http://localhost:3000
VITE_CABIN_NODERED_URL=http://localhost:1880
VITE_CABIN_FRIGATE_URL=http://localhost:5000
```

### 5 — On the cabin M920q (Linux — partial stack only)

The M920q already runs its own Docker project with: `mosquitto` (1883),
`homeassistant` (host network), `nodered` (1880), `frigate` (5000),
`zigbee2mqtt` (8080), `homepage` (3000), `uptime-kuma` (3001), `mediamtx`.

**Do NOT run `docker compose up` with the base file alone — it will conflict.**
Use the M920q overlay which skips everything already running and only starts
Postgres and Kafka (the two things the existing stack doesn't have):

```bash
cd ~/repos/FaceoftheCabin/cabin-orchestration-platform/infra
cp .env.m920q.example .env          # fill in passwords first
docker compose -f docker-compose.yml -f docker-compose.m920q.yml up -d
# starts: cabin-postgres (5432), cabin-kafka (9092), cabin-grafana (3002)
# skips:  mqtt, homeassistant, nodered, frigate, watchdog (already running)
```

Then run backend and UI directly:
```bash
cd ~/repos/FaceoftheCabin/cabin-orchestration-platform/backend
./mvnw spring-boot:run
# connects to: existing mosquitto:1883, existing HA:8123, new postgres:5432

cd ~/repos/FaceoftheCabin/cabin-orchestration-platform/ui
npm install && npm run dev
```

---

## Env vars

| Var | Used by | Notes |
|---|---|---|
| `POSTGRES_PASSWORD` | postgres, backend | |
| `GRAFANA_PASSWORD` | grafana | |
| `HA_TOKEN` | HomeAssistantAdapter | Cabin HA long-lived token |
| `HA_URL` | HomeAssistantAdapter | Default: `http://localhost:8123` |
| `HOME_HA_TOKEN` | HomeAssistantAdapter | Blank on purpose: there is no Home Assistant at Home (D23) |
| `HOME_HA_URL` | HomeAssistantAdapter | Default: `http://home-hub:8123`, not live (D23); leave unset |
| `MQTT_URL` | MqttBridgeService | Default: `tcp://localhost:1883` |
| `KAFKA_BOOTSTRAP` | EventPublisher | Default: `localhost:9092` |
| `CAMERA_PASSWORD` | Frigate | Reolink admin password |
| `FAMILY_DASHBOARD_URL` | DashboardController | Familia Hub URL |
| `GOOGLE_CLIENT_ID/SECRET` | GoogleHomeIntegration | OAuth |
| `CABIN_PRESENCE_STALE_AFTER_HOURS` | PresenceController | Hours of phone silence after which `/api/presence` reports `stale: true` and the badge reads "Presence unknown". Default `6`. Keep equal to Node-RED's `PRESENCE_STALE_HOURS` (siren gate, W-33) so the badge and the siren agree |
| `CABIN_OLLAMA_CONNECT_TIMEOUT_SECONDS`, `CABIN_OLLAMA_READ_TIMEOUT_SECONDS` | OllamaHttpClient | Ask path bounds (W-118): defaults 3 and 50 seconds, the read timeout kept below nginx's 60 s and Cloudflare's 100 s so a stalled model ends in the raw-facts fallback. Zero or negative falls back to the default; per read, not a total deadline. Passed through `docker-compose.m920q.yml`. The Home Assistant adapter uses `cabin.ha.connect-timeout-seconds` / `cabin.ha.read-timeout-seconds` (3 and 30, not passed through compose) |
| `CABIN_ASK_INTENT_ENABLED` | HelpdeskProposeController | `true` turns on `POST /api/helpdesk/propose` (default `false`, route answers 404). Also tunable: `CABIN_ASK_INTENT_MODEL` (default `cabin-intent-slot-prompt-r1`, an Ollama tag that must exist), `CABIN_ASK_INTENT_PROPOSAL_TTL_SECONDS` (300), `CABIN_ASK_INTENT_MAX_INPUT_CHARS` (500), `CABIN_ASK_INTENT_TIMEOUT_SECONDS` (60), `CABIN_ASK_RESOLVER_MAX_INVENTORY_AGE_SECONDS` (120), `CABIN_ASK_RESOLVER_MAX_OBSERVATION_AGE_HOURS` (6). Only `CABIN_ASK_INTENT_ENABLED` and `CABIN_ASK_INTENT_MODEL` are passed through `docker-compose.m920q.yml`; the others take their defaults there |
| `CABIN_RECOVERY_ENABLED` | RecoveryHeartbeatService | `true` makes the backend read the host recovery service's state file (`/app/recovery/state.json`) and raise Critical banner entries from it ("Recovery service not reporting" when it goes stale after `cabin.recovery.staleAfterSeconds`, default 300; a down component; stopped on purpose). Default `false`; `docker-compose.m920q.yml` sets it. The host side (`scripts/host/cabin-recovery-heartbeat`, `HB_*` settings in `/etc/cabin-recovery-heartbeat.env`) and its install steps are in `docs/MAINTENANCE.md`, "Recovery check" |
| `CABIN_ALERT_NTFY_TOPIC` | NtfyAlertPublisher | ntfy.sh topic for CRITICAL-severity push. Empty = no-op (events still persist). **Blank on the M920q as of 2026-10-12, so no backend push reaches a phone (W-51)**. The topic functions as a shared secret (ntfy.sh topics aren't access-controlled) — real value lives only in `infra/.env` on the M920q, never committed; `infra/.env.m920q.example` has the placeholder + full reasoning |
| `WEATHER_ENABLED` | OutdoorWeatherService | `true` by default; `false` switches the daily airport-weather pull off (the chart then shows no outdoor line for new days). Also tunable: `WEATHER_STATIONS` (default `cabin=UBE,RPD`: per location id, primary station first, then fallbacks), `WEATHER_BACKFILL_DAYS` (60), `WEATHER_ARCHIVE_DIR` (`/app/archives/weather`, the bind mount of `/storage/archives/weather`), `WEATHER_CRON` (`0 30 3 * * *`). None is passed through `docker-compose.m920q.yml`, so the defaults apply. See `docs/OUTDOOR_WEATHER_BASELINE.md` |

---

## MQTT topic contract

```
cabin/device/{deviceId}/state
cabin/device/{deviceId}/telemetry
cabin/event/{severity}
cabin/camera/{cameraId}/motion
cabin/system/health
cabin/kidde/co_alarm                 ← Kidde CO alarm push bridge (HA automation →
                                        MQTT, added 2026-08-21; ON/OFF payload only,
                                        validated against MqttPublish.py's ALLOWED
                                        dict on the HA side before it ever reaches
                                        this topic)
{location}/presence/#                ← MqttBridgeService subscribes `+/presence/#`
                                        (both `cabin/presence/*` and `home/presence/*`)
{location}/presence/{person}/last_seen
                                     ← retained ISO-8601 UTC time of the phone's last
                                        Companion-app report to HA (W-34, 2026-10-04).
                                        Not a presence value: it only says how old the
                                        presence signal's source is. Absent until the
                                        HA heartbeat automation (W-23) is applied --
                                        the hub and the siren gate treat "no heartbeat"
                                        as "age unknown", never as stale
{location}/security/armed_away       ← MqttBridgeService subscribes `+/security/armed_away`
zigbee2mqtt/bridge/devices           ← Zigbee2MQTT device list
zigbee2mqtt/bridge/state             ← bridge health heartbeat
zigbee2mqtt/{friendly_name}          ← per-device state
zigbee2mqtt/{friendly_name}/set      ← commands to device
zigbee2mqtt/bridge/request/permit_join
home_z2m/...                         ← Home's own Zigbee2MQTT instance,
                                        same shape as zigbee2mqtt/... above,
                                        distinct base_topic so it doesn't
                                        collide with cabin's bridge on the
                                        shared broker (added 2026-09-11 —
                                        see docs/MAINTENANCE.md's Home
                                        Location section)
home/network-scan/request            ← cabin-backend → Home's Termux
                                        phone: opens/closes a time-boxed
                                        mDNS scan window (added 2026-09-11,
                                        see docs/MAINTENANCE.md — mDNS
                                        can't cross Tailscale, so the scan
                                        has to run phone-side, not in
                                        cabin-backend)
home/network-scan/results            ← phone → cabin-backend: one message
                                        per device the scan finds
```

---

## API endpoints (current — verified against source 2026-08-06, not carried
forward from an earlier session's list)

| Method | Path | Controller |
|---|---|---|
| GET | `/api/devices` | DeviceController |
| GET | `/api/devices/{id}` | DeviceController |
| POST | `/api/devices` | DeviceController |
| PUT | `/api/devices/{id}` | DeviceController |
| DELETE | `/api/devices/{id}` | DeviceController |
| POST | `/api/devices/{id}/command` | DeviceController |
| GET | `/api/devices/meta/types` | DeviceController |
| POST | `/api/devices/permit-join` | DeviceController |
| POST | `/api/devices/network-scan` | DeviceController — opens/closes a time-boxed mDNS scan window on Home's LAN via the phone-side scan agent (added 2026-09-11) |
| GET | `/api/devices/{id}/config` | DeviceController |
| GET | `/api/devices/display-config` | DeviceController |
| GET | `/api/devices/{id}/display-config` | DeviceController |
| DELETE | `/api/devices/{id}/display-config` | DeviceController |
| GET | `/api/dashboard/config` | DashboardController |
| GET | `/api/events` | EventController — real, Postgres-backed (`?camera=&limit=&window=`). No longer a stub as of 2026-08-04; the "(stub)" note in earlier versions of this file was stale |
| GET | `/api/presence` | PresenceController — auto-derived from real MQTT presence signals when any exist (`autoDerived`/`signals[]`), manual fallback otherwise (added 2026-08-08). W-34 adds `lastSeen`, `signalAgeSeconds`, `stale`, `staleAfterHours` (all null/false until a phone heartbeat has been seen); the UI shows "Presence unknown" when `autoDerived && stale` |
| PUT | `/api/presence` | PresenceController — manual override |
| GET | `/api/security` | SecurityController — armed/disarmed per location, keyed by location, from `cabin/security/armed_away` (added 2026-08-08) |
| GET | `/api/signal-quality` | SignalQualityController — prototype, Zigbee LQI trend/anomaly per device, not wired to any alert path yet (added 2026-08-08) |
| GET | `/api/system/health` | SystemController |
| GET/HEAD | `/api/system/state-manifest` | SystemStateManifestController: administrator-only computed capture fingerprints and explicit coverage limits (W-215); no persistence or device changes |
| GET | `/api/system/storage` | StorageController — disk usage and level for the HDD cold tier and the NVMe hot tier (W-11); alerts arrive as `STORAGE_THRESHOLD` events |
| GET/POST | `/api/system/storage/trim` | StorageTrimController — administrator only (W-62). `GET` the backup-folder plan, disk and last result; `POST {keep:{target:N}}` asks the host agent to trim (202). The backend never deletes; see `docs/STORAGE_ARCHITECTURE.md` "Trim control" |
| GET | `/api/camera/list` | CameraMediaController |
| GET | `/api/camera/events/{frigateEventId}/snapshot` | CameraMediaController |
| GET | `/api/camera/events/{frigateEventId}/clip` | CameraMediaController |
| GET | `/api/camera/{cameraName}/live` | CameraMediaController |
| POST | `/api/camera/{cameraName}/liveview/start` \| `/stop` | CameraMediaController |
| GET/POST | `/api/notes` | NotesController — Family Hub notepad |
| GET/POST | `/api/profiles` | ProfilesController |
| PATCH/DELETE | `/api/profiles/{id}` | ProfilesController |
| GET | `/api/chores/completion` | ChoresController |
| POST | `/api/chores/completion/toggle` | ChoresController |
| GET | `/api/ontology/entities` | OntologyController — reads `docs/ontology.yaml`, bind-mounted read-only |
| POST/GET | `/api/tech-id/findings` | TechIdController — Opportunity Map |
| PATCH | `/api/tech-id/findings/{id}` | TechIdController |
| POST/GET | `/api/tech-id/findings/{id}/actions` | TechIdController — action audit log |
| GET | `/api/rules/vocabulary/triggers` \| `/actions` | RulesController — DB-backed trigger/action catalog (added 2026-08-21, Part D), `supported:false` candidates merged in from `docs/ontology.yaml` at read time |
| GET/POST | `/api/rules/workflows` | RulesController — workflow CRUD |
| GET/DELETE | `/api/rules/workflows/{id}` | RulesController |
| POST | `/api/rules/workflows/{id}/activate` \| `/deactivate` | RulesController |
| POST | `/api/rules/workflows/{id}/fire` | RulesController — manual fire (real as of this session's Part A, was a stub before) |
| GET | `/api/rules/workflows/{id}/executions` | RulesController — execution history |
| GET | `/api/rules/executions/recent` | RulesController — unviewed executions |
| POST | `/api/rules/executions/{id}/view` \| `/clear` | RulesController |
| GET | `/api/kb/nodes` \| `/nodes/{entityRef}` | KnowledgeNodeController — Tiny Helpdesk's own KB read path (`CREDENTIAL_POINTER` content redacted for any non-ADMINISTRATOR caller). Added to this table 2026-09-13 — was live and in use since Sprint 1 (2026-08-30) but missing from this list entirely; documentation drift, not a new endpoint |
| POST | `/api/kb/curate` | KnowledgeNodeController — the only way to write `SETUP`/`TROUBLESHOOTING`/`CREDENTIAL_POINTER` chunks (KB Generator v1 only ever auto-writes `DESCRIPTION`/`RELATIONSHIP`); body `{entityRef, chunkType, content}`, `source` is ignored and always forced to `MANUALLY_CURATED` server-side regardless of what's sent |
| GET | `/api/system/recovery` | RecoveryController, administrator only (demo DENY). The host recovery service's state: per-component heartbeat ages, the last boot summary, notify and dead-man status (W-144). The same problems reach the Critical banner as ordinary alerts through `/api/alerts/active` |
| GET | `/actuator/health` | Spring Actuator — what `deploy-cabin-backend.yml`'s health-check gate polls |

**Route groups missing from the table above** (added 2026-10-04, read from
the controllers and `WebConfig`; this replaces an earlier "Not yet built:
`/api/alerts/active`" note, which went stale when `AlertController` shipped).
`WriteGateAuditTest` fails `mvn test` (which gates the backend deploy) if a state-changing route is neither
interceptor-gated nor on its documented allowlist, so the "who may call"
column for writes is enforced, not just described. Reads follow D14: several
`GET`s are open on purpose.

| Routes | Controller | Who may call |
|---|---|---|
| `GET /api/alerts/active`, `/rules`, `/acknowledgments`; `POST /acknowledgments`; `DELETE /acknowledgments/{alertKey}` | AlertController | `GET` open; acknowledge and snooze need a signed-in session |
| `GET /api/alerts/history?window=&limit=&offset=&deviceId=` (W-64) | AlertController | signed-in session only (it lists door/motion times and who silenced what); refused for guest tokens, DENY for demo |
| `POST /api/devices/{id}/discovery/run`, `/apply`; `GET .../discovery/latest` | DeviceDiscoveryController | writes need a signed-in session (W-31, merged 2026-10-03, live-verified 2026-10-04); `GET` open |
| `GET`/`POST /api/access-tokens`, `DELETE /{id}` | CabinAccessTokensController | signed-in admin only; never a guest token (a guest link is a convenience view of data that is open without signing in, D14). `GET` returns each link with `firstUsedAt`, `lastUsedAt` and `useCount` (W-121) |
| `GET /api/access-tokens/{id}/activity?days=` (W-121) | CabinAccessTokensController | signed-in admin only; demo links get 403. Newest first, at most 500 rows, from `cabin_access_events` (kept 90 days, `cabin.access.events-retention-days`) |
| `/api/managed-users` (list, create, `/{id}/deactivate`, `/reactivate`, `/invite`, `/{id}/sign-in-link`, `/magic/{token}/consume`) | ManagedUsersController | admin; `sign-in-link` returns a single-use link to copy (no email, `no-store`); `consume` is exempt because the single-use magic-link token is the credential |
| `POST /api/auth/session`, `POST /api/auth/session/revoke` | AuthController | `session` needs a Google token, managed session or existing CabinSession; `revoke` is open on purpose (holding the token is the proof) |
| `GET /api/cross-domain/cabin-status-summary` | CrossDomainController | gated, plus a per-route household-role check (D11) |
| `POST /api/helpdesk/ask` | TinyHelpdeskController | any signed-in session except a managed Viewer (read-only accounts are refused every request that is not a plain read); a guest token gets 403; `CREDENTIAL_POINTER` redaction happens inside the answer |
| `POST /api/helpdesk/propose` (W-75, 2026-10-16) | HelpdeskProposeController | **off by default** (`CABIN_ASK_INTENT_ENABLED`, answers 404 while off); administrator session only. Body `{"text": "..."}`. Runs the intent/slot model, resolves the target against the assistant inventory and returns an answer, a clarification, a resolved target or a **proposal only** (plan hash, principal, inventory version, 5-minute expiry). **There is no executor behind it**: nothing it returns runs anything |
| `GET /api/platform-import/records`, `/{platform}/proposals`; `POST /{platform}/confirm` | PlatformImportController | `records`: administrator or adult household member; the rest administrator only |
| `GET /api/opportunities`, `PATCH /{id}/status` | OpportunitiesController | administrator only, every method |
| `/api/schedule/rules`, `/api/schedule/holidays` | ScheduleRulesController, HolidaysController | gated |
| `/api/chores/assignments`, `/api/chores/definitions` (CRUD, `reorder`, `restore`) | ChoreAssignmentsController, ChoreDefinitionsController | gated (under `/api/chores/**`) |
| `GET /api/presence/activity` | PresenceActivityController | gated (under `/api/presence/**`) |
| `GET`/`PUT /api/presence/roles` (W-38 slice 1, D24) | PresenceRolesController | administrator only. Who is `primary` or `maintenance` at each location. Presence counts primary only; a maintenance-only arrival is recorded as a `MAINTENANCE_VISIT` INFO event and not counted; an unregistered person is counted and flagged (`unregisteredCounted`). Changes what the hub counts and shows, not the siren gate (Node-RED and HA). Seed: `scripts/host/w38-register-primary-presence.sql` |
| `GET /api/frigate-metrics` | FrigateMetricsController | no interceptor pattern: open `GET` (per-camera health from Prometheus) |
| `GET /api/weather/outdoor-history?location=&days=` (outdoor baseline, 2026-10-29) | WeatherController | open `GET` (demo policy ALLOW): public weather data, no device or household detail. Daily outdoor temperature, dew point and relative humidity (mean, plus each one's daily low and high, 2026-11-11) from the location's configured airport station(s) (`cabin.weather.stations`; a location with no entry returns no points), capped at `cabin.history.max-days`. The chart draws these as single points (high, mean, low per day), never a line; an outdoor sensor of ours is a dashed line labeled "(outdoor)" and its Monitoring tile is tagged Outdoor (`isOutdoorDevice`). Rows live in `outdoor_observation`; a raw and a monthly CSV log go to `/storage/archives/weather`. See `docs/OUTDOOR_WEATHER_BASELINE.md` |
| `GET /api/context/cabin-context.jsonld`, `GET /api/devices/{id}/jsonld` | JsonLdController | open `GET` |
| `POST /api/webhooks/blink-motion` | BlinkMotionWebhookController | its own shared-secret header (`cabin.blinkMotionWebhook.apiKey`); 503 or 401 when the key is unset or wrong |
| `GET`/`POST /api/locations`, `PATCH /{id}`, `POST /reorder`, `DELETE /{id}` | LocationsController | **writes are open, a known gap: W-32.** The UI sends signed-in users' tokens to the `apiBase` this controller stores |
| `GET /api/assistant/inventory` (W-67 slice 1, 2026-10-16) | AssistantInventoryController | signed-in administrator or adult household member (an adult does not see locks or cameras); everyone else gets 403; demo DENY. A non-secret projection of in-scope devices for the Ask entity resolver (entity id, names, site, area/room, class, capabilities, availability, version hash); never connection strings, addresses, topics or tokens |

Also corrected: `POST /api/devices/**` and every other non-`GET` under
`/api/devices/**` need a signed-in session as of W-31. The `/api/devices` rows
in the first table above describe the routes, not their gate.

---

## UI panels

> Corrected 2026-08-07 (DoD review) — this list had drifted from
> `PANELS` in App.jsx on two counts: the "Family Hub" nav label (a
> cabin/home launcher grid, not the actual Family Hub app — renamed to
> "My Places" in Phase 7 §2a) and two panels (Camera Events,
> Opportunities) that existed in code but were never added here.

- **My Places** (`FamilyHubPanel`) — cabin/home launcher grid with
  quick-links to each location's admin tools + a link out to the actual
  Family Hub app (`family-hub/family-hub.html`); reorderable (Phase 7 §3)
- **Config** (renamed from "Family Config" 2026-08-08 — it configures
  the whole instance, not just family settings) — Google account
  (real, switchable `useGoogleAuth()` sign-in, not a hardcoded email),
  notification preferences, Remote Access, and Platform (both backed by
  real deploy-time config, `CABIN_INSTANCE_PLATFORM`/
  `CABIN_INSTANCE_REMOTE_ACCESS` — see `docs/REPLICATION.md`)
- **Device Manager** (`DeviceManagerPanel`) — device grid, add/remove/command.
  Group-by sections (Type/Source/Room/Status/Lifecycle/Workflow) collapse
  individually or via one "Collapse all" toolbar button (2026-09-16); a group
  containing an ALARM/CRITICAL device force-expands and its caret disables,
  regardless of the saved collapse preference. Filtering is two independent,
  composable controls (2026-09-16) — a **Parent devices only** toggle
  (structural: top-level device vs. one of its services) and a **State**
  multi-select (`LIFECYCLE_FILTER_OPTIONS`: Candidates/Available/Assigned/
  Saved for later/Ignored, any combination), replacing the old single
  `in_scope`/`parents_only`/`candidates`/`previous` enum that couldn't
  express "parent devices only AND not Candidate." A third composable facet,
  **Imported from** (2026-09-20), appears only while at least one
  platform-imported device (SmartThings/Ring, D10) is listed; it filters on the
  durable `importedFrom` attribute and, like Parent-only/State, is ignored by
  **Review previously exposed**. **Review previously exposed** stays its own toggle (it fetches a different data source) and
  overrides both while checked. See `docs/PRODUCT_NOTES.md`'s 2026-09-16
  entry for the full design reasoning.
- **Monitoring** (`MonitoringPanel`) — KPI tiles + Grafana embed + live MQTT log
  (collapsible per location, 2026-09-16) — has **LocationSwitcher**
  (Cabin / Home / Both) in the toolbar
- **Rules & Alerts** (`RulesPanel`, layout settled 2026-09-17 after three
  same-week passes) — `.rules-cards-row` (`display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr))`) holds
  three responsive columns: `ActiveConditionsCard` (live
  `/api/alerts/active` conditions, each row expandable via "See more" and
  linkable to its device via "Open device" — `ActiveAlert.sourceDeviceId`
  + `pendingDeviceFocus` context, consumed by `DeviceManagerPanel`) +
  `AutomationAlertCard` (last-24h automation alerts); `KafkaStatus` +
  `WorkflowRulesCard` (its workflow list capped at `max-height: 320px`
  with internal scroll, `.workflow-rows-list`, same pattern as
  `.active-conditions-list`); `OptimizationOpportunitiesCard` +
  `BuiltinRules`. No per-card `max-width` anymore — the grid column is
  the width constraint, so cards actually fill whatever space the
  responsive column gives them instead of leaving a gap inside it. The
  Node-RED embed renders full-width **below** this row (its own
  `.rules-layout`/`.rules-nodered-single`/`-split`), not sharing a column
  with anything, since it's the one thing that genuinely wants full width
  once it's loaded. Both alert cards keep the ALARM/CRITICAL force-expand
  floor. (Two earlier same-week layouts — alerts+sidebar in one flex-grow
  row above full-width Node-RED, then Node-RED sharing the alerts'
  column — each fixed one problem and left another; see
  `docs/PRODUCT_NOTES.md`'s 2026-09-16/17 entries for why each didn't
  hold up.)
- **Camera Events** (`CameraEventsPanel`) — authenticated camera
  snapshots/clips/live view, DTM-stamped (Phase 7 §4b)
- **Opportunities** (`OpportunityMapPanel`) — Tech ID Service findings as
  actionable, ontology-linked cards (See/Think/Act) — see
  `docs/PRODUCT_NOTES.md`'s 2026-08-03 review

---

## Current feature state (as of 2026-07-26)

All items below are **complete and pushed to GitHub**:

- `Zigbee2MqttAdapter.java` — Z2M bridge, auto-discovery, `exposes` capability inference
- `DeviceHealthMonitor.java` — stale detection, exponential backoff, `/api/system/health`
- `DeviceManagerPanel` L1→L2→L3: See / Change / Add (254s pairing countdown) / Remove
- `MonitoringPanel` L1→L2→L3: See (KPI tiles + Grafana) / Change/Add (DisplayConfigForm) / Remove
- `PresenceProfile` (AT_HOME / AT_CABIN / AWAY / BOTH_OCCUPIED) — auto-derived from real MQTT presence signals when any exist (`PresenceSignalRegistry`, N-people x M-locations), manual toolbar toggle as fallback (2026-08-08)
- `SecurityStateRegistry` — armed/disarmed per location from `cabin/security/armed_away`, toolbar `SecurityBadge` (2026-08-08)
- `DeviceDisplayConfig` — per-device display overrides keyed by `(deviceId, location, profile)`
- `AutomationRuleService` — presence-aware lock/motion rules; safety rules parallel to Node-RED
- Nav rail alert state machine: unconfigured → watching → warn (<20 min) → critical (≥20 min)
- `useDraggableOrder` — HTML5 DnD reorder, localStorage, ALARM auto-pin; works in both panels
- **ThemeProvider** — 11 synchronized presets across Cabin UI and Family Hub, including Asteroid City and Signal (the HA "Signal Room" wall-panel look: blue-black, neon-green accent, Outfit and Plex Mono, rebuilt 2026-10-29; the W-110 status palette and cues apply to it only, and the separate "Attention" theme of #317 was removed). Signal colour roles outside Monitoring: lime = on/confirm/add, cyan = selected/focused/fields, orange = change, amber = pending/next step, red = remove/danger; Monitoring keeps its approved tiles, status borders and focus ring: no role rule, accent colour or cyan focus ring reaches it, and the cyan ring is off in forced colours. The Signal surfaces rules (pure-black fills, unboxed big frames, coloured edges on small boxes) reach it only for the Sensor History and live-log frames and the unselected Sensor History chips and tabs; Alert and Watch row edges keep their W-110 colours everywhere.
- **Family Notepad** (`family-hub/family-hub.html`) — slide-in/out overlay, right edge, docked with `#chores-card`/`#dashboard-fab`/`#settings-btn`. Full behavioral spec in [`docs/PRODUCT_NOTES.md`](docs/PRODUCT_NOTES.md) § "2026-07-30 — Family Hub: Family Notepad Overlay". Postgres-backed via `cabin-backend`'s `/api/notes` as of 2026-08-01 (cross-device, Google-token gated) — `localStorage` is now an offline mirror/fallback, not the source of truth. Note authorship requires an explicitly-selected "Who am I?" actor as of 2026-08-02 (see PRODUCT_NOTES.md) — never silently defaults.

- **Event severity tiering + ntfy alerting** (2026-08-06) — `AlertSeverityClassifier`
  computes INFO/WARN/CRITICAL per event from its own payload, replacing a
  hardcoded `"INFO"` literal every publish site used to pass regardless of
  content. `NtfyAlertPublisher` pushes a phone notification via ntfy.sh for
  CRITICAL events only (reuses the existing overnight-camera-alert's ntfy
  topic, doesn't stand up a second channel). Also: `Zigbee2MqttAdapter` was
  silently never writing to `cabin_event` at all before this — it updated
  `DeviceRegistry`'s live state but never called `EventPublisher.publish()`,
  so Zigbee motion/contact/etc. activity never reached event history. Fixed
  in the same pass. See `docs/ontology.yaml`'s `event_severity` entity and
  `docs/PRODUCT_NOTES.md`'s 2026-08-06 entry for the full design reasoning.
- **This project's first automated tests** (2026-08-06) — unit tests for the
  classifier and ntfy publisher, plus a Testcontainers integration test
  covering the full Kafka→Postgres event durability path. See "Testing"
  below — getting these to actually run surfaced two pre-existing build
  gaps (Surefire silently running zero tests; a BOM precedence issue
  pinning stale Testcontainers) that had nothing to do with the new tests
  themselves, just never had cause to trip before now.
- **Tested, health-checked, auto-rollback CI/CD for `cabin-backend`**
  (2026-08-06) — see "CI/CD" below. `deploy-family-hub.yml` (below) already
  existed; this is the backend's equivalent, deliberately separate per that
  workflow's own comment about `cabin-backend` needing "considered rollout."
- **See→Think→Act workflow engine, real triggers/actions/vocabulary**
  (2026-08-21) — `WorkflowRuleService` matches real device events (leak,
  door/motion/tamper/battery, plug on/off, freeze-risk, Blink motion,
  armed/presence changes, a generic pull-based HA-entity-changed trigger,
  and a real push bridge for Kidde's CO alarm) against user-created
  workflows, with manual fire, execution history, and Active→Reset /
  Recent→Undo all wired end-to-end (`RulesController`). The creation
  form's trigger/action dropdowns are no longer hardcoded JS — they're
  fetched from `JdbcWorkflowVocabularyStore` (DB-backed, reseeded from
  code on boot, never user-editable) merged with `docs/ontology.yaml`
  `lifecycle_status: candidate` entries shown disabled. See
  `docs/ontology.yaml`'s new `delivery_mode: push|pull|both` field —
  Kidde/Liebherr are each pollable (`pull`) for ordinary state but have a
  separate push alert channel; only Kidde's push channel is bridged so
  far (a real HA automation on the M920q → `cabin/kidde/co_alarm`).
  Liebherr's door-open alert is confirmed to have no corresponding HA
  entity at all (checked both the live HA UI and `entity_registry`
  directly) — hard blocked until the integration itself exposes one, not
  a code gap on this side.
- **Collapsible sections with an alarm/critical safety floor** (2026-09-16)
  — Device Manager group headers, `ActiveConditionsCard`,
  `AutomationAlertCard`, the Monitoring live event log, and the Rules &
  Alerts sidebar's Workflows/Recent-firings lists all gained a
  localStorage-persisted disclosure caret (`useCollapsedSections`,
  `App.jsx`), prompted by a live report that six alerts alone were eating
  roughly a third of the viewport with no ceiling, and Device Manager
  offered no way to collapse a 100+-device Group-by section. A group or
  card holding an active `ALARM`/`CRITICAL` item force-expands regardless
  of the saved preference (mirrors the existing auto-pin-alarm-devices
  behavior in Device Manager's reorder mode) — collapsing for density
  must never be able to hide the exact condition this dashboard exists to
  surface. Also renamed Device Manager's "Show" filter to "Filter" (was
  easy to misread as a second grouping control next to "Group") and
  replaced the "Groups ↔ / Groups ↕" arrow-glyph toggle with explicit
  "Layout: Side-by-side" / "Layout: Stacked" text. Same-day follow-up:
  Device Manager's Filter became two composable facets instead of one
  enum (**Parent devices only** toggle + a **State** multi-select
  dropdown, `LIFECYCLE_FILTER_OPTIONS`/`filterDeviceManagerDevices` in
  `App.jsx`), and `ActiveConditionsCard` gained `max-width: 520px` after
  direct feedback that it stretched full page width for content that
  didn't need it. Second same-day correction: the width cap's single-line
  ellipsis truncation made real content unreadable with no way to reach
  it (a `title` attribute is hover-only, not keyboard/touch-reachable) --
  replaced with a real "See more" expand toggle and an "Open device"
  action (`sourceDeviceId` + `pendingDeviceFocus`, see the Rules & Alerts
  panel entry above). `RulesPanel`'s sidebar (Kafka/Workflows/
  Opportunities/Backend Rules) then went through two shapes same day: a
  flex-grow row beside the alerts (left a dead center gap and idle
  vertical space -- wrong) corrected to Node-RED sharing the alerts'
  own column, sidebar alongside the whole thing (see the Rules & Alerts
  panel entry above for the shape that stuck). Also capped
  `AutomationAlertCard`'s empty state, missed in the first width-cap
  pass. See `docs/PRODUCT_NOTES.md`'s 2026-09-16 entry for the full
  design reasoning; covered by new Vitest cases in `App.test.jsx`.
- **Rules & Alerts layout, third and final pass** (2026-09-17) — replaced
  the "Node-RED shares a column with the alerts" shape with
  `.rules-cards-row`, a responsive 3-column grid holding every compact
  card (alerts, Kafka+Workflows, Opportunities+Backend Rules); Node-RED
  moved out to its own full-width section below. Direct user framing:
  Current Conditions had already proven a compact, internally-scrolling
  card works, so extend that to the rest instead of letting an unloaded
  Node-RED placeholder's width sit empty next to a pushed-out sidebar.
  Dropped the per-card `max-width: 520px` (the grid column is the
  constraint now) and gave `WorkflowRulesCard`'s workflow list the same
  capped-height/scroll treatment as `.active-conditions-list`. See
  `docs/PRODUCT_NOTES.md`'s 2026-09-17 entry.
- **History range contract (W-21, 2026-09-24)** — `GET
  /api/events/telemetry-history` now returns `TelemetryHistoryResponse`
  (`requestedDays`, `effectiveDays`, `clamped`, `points`), not a bare
  array, so a caller can tell it got a shorter range than it asked for
  instead of silently rendering a shorter chart. A new
  `cabin.history.max-days` property (default 60) caps every caller, demo
  and authenticated alike -- previously only the demo path had any
  ceiling at all. D22 Q-DM-2 answered the same day: `cabin.demo.max-
  history-days`' own default moved from 1 to 60 to match, so a demo
  viewer's history now aligns with the normal view instead of clamping
  to the present day. Each `TelemetryDailyPoint` also carries a new
  `partial` flag (the earliest day in a window almost never starts at
  a day boundary, so it never has a full 24 hours of samples; the
  boundary is asked of the database, since `date_trunc('day', ...)`
  buckets by the JDBC session's timezone, i.e. the backend JVM default:
  UTC in the production container, Central on the CI runner and dev
  machines -- see DL-2026-10-03-01, ruled a defect, fix tracked as W-30)
  -- the UI
  labels it "(partial)" rather than silently averaging it in as
  equivalent to a full day. `SensorHistoryPanel`'s Range dropdown drops
  its old 90-day option (nothing ever honored it past the new shared
  ceiling) and shows a "Showing last N days" notice whenever a response
  comes back clamped. See `docs/governance/decisions/ontology-
  decisions.md`'s D22 section (R-DM-8, Q-DM-2, required test 9) and
  `docs/governance/backlog.md`'s W-21 row for the full record, including
  its relationship to PR #106 (which first drafted this same ID and
  scope but shipped no implementation).
- **Intraday history (W-173, 2026-11-27)**: the same route takes `bucket`
  (`5m`, `15m`, `1h`; default `1d`, unchanged). Intraday answers carry `bucket` and
  `timezone` (`cabin.timezone`), and `maxAt` per point. Only the day answer is open
  without a credential; demo links always get it. See DL-2026-11-27-01.
- **Status Checks alert flow: silencing safety floor, undo, and a
  reliable "Open device"** (2026-10-12) — review of the See -> Think -> Act
  chain in `StatusChecksCard` found three gaps. (1) **A CRITICAL check
  can no longer be silenced open-endedly**: its row offers no "Ignore for
  now" and only the 1-hour "Remind me in" (`CRITICAL_SNOOZE_DURATIONS`),
  and `mergeStatusCheckItems` keeps a CRITICAL item visible under an
  `IGNORED` acknowledgment even if one already exists in the database --
  the same "density/quiet must never hide the thing this dashboard exists
  to surface" rule as the collapse floor, since the nav rail reads the
  same merged list. (2) **Ignore/Snooze is undoable**: a "N silenced"
  disclosure in the card (`silencedStatusChecks`) lists every
  acknowledgment currently hiding something, with Restore (the
  previously-unused `DELETE /api/alerts/acknowledgments/{key}`), and flags
  ones whose condition has cleared ("not currently active") because an
  `IGNORED` row outlives its condition and would pre-suppress that alert's
  next occurrence; the empty state no longer claims nothing is wrong while
  items are silenced. (3) **Open device reveals its target**:
  `DeviceManagerPanel` resets only the filters that hide the device
  (Parent-only / State / Imported-from / Review-previously), expands its
  collapsed group, and says so when the id isn't in the list instead of
  silently showing nothing. Not done, deliberately: inline Act buttons
  (e.g. close the water valve from the alert) and clear-on-resolve for
  `IGNORED` rows -- see `docs/PRODUCT_NOTES.md`'s 2026-10-12 entry.

- **Arm-while-occupied warning (W-35, 2026-10-04)** — `ArmedWhileOccupiedNotice`
  (`App.jsx`, under the toolbar) shows a visible, dismissable, non-blocking
  banner per location that is armed (`/api/security`) while presence shows
  someone there (live `signals[]`, or the manual profile when no live signal
  exists). It never blocks or disables arming: the hub has no arm control
  (arming is `input_boolean.cabin_security_armed_away` in HA or a Node-RED
  button), so it is derived from state the hub already holds. The wording
  says what the siren gate does, not more: the sirens sound unless the system
  recognizes an authorized user as present, anyone else there sets them off,
  and so does a lost phone signal. A dismissal holds for that arming only
  (keyed by the armed signal's `lastUpdated`). Pure rule
  `armedWhileOccupiedNotices`, covered in `App.test.jsx`.

**Pending next:**
- Wire real M920q entity IDs into `DeviceRegistry` default seeds
- Swap `notify.mobile_app_YOUR_PHONE` in `CabinAutomations` for real HA mobile app service name
- Armed/presence-aware severity escalation (deliberate MVP scope cut, see `event_severity`'s notes)
- Home collector: more devices and its presence signal (no home-hub stack, D23)
- Production Docker Compose with env-var secrets
- If Family Notepad needs to sync across devices: `/api/notes` endpoint + poll/WebSocket push (see limitation in PRODUCT_NOTES.md)

---

## CI/CD (built — the pipelines below are self-hosted-runner GitHub Actions
workflows on the M920q itself; nothing inbound, no SSH secrets in GitHub,
the runner polls GitHub over its own outbound Tailscale connection)

**`deploy-family-hub.yml`** — triggers on push to `main` touching
`family-hub/**` or `cabin-orchestration-platform/**`. Build + restart
`family-hub` and `cabin-ui` (both stateless static builds). No test gate.
Deliberately excludes `cabin-backend` — that service is "stateful/sensitive
enough to warrant their own considered rollout," per that file's own
comment, which is exactly what the next workflow is.

**`deploy-cabin-backend.yml`** (added 2026-08-06) — triggers on push to
`main` touching `cabin-orchestration-platform/backend/**` or the compose
files. Three real properties, not just "rebuild and hope":
1. **`mvn test` gates the deploy.** A failing test means the job stops
   before anything is built or touched — the running container is simply
   never replaced. That's the "revert" behavior: nothing to revert because
   nothing changed.
2. **Images are tagged by git short SHA**, not `:latest` — a new explicit
   `image: cabin-backend:${IMAGE_TAG:-latest}` field on the compose service
   makes this possible (previously unset, so compose auto-named it
   `infra-cabin-backend:latest` and could only ever hold one version).
3. **Health-checked before being trusted**: polls `/actuator/health` for up
   to 60s. On failure, the previous image is automatically redeployed
   *through `docker compose`* (not a hand-built `docker run` — an early
   draft of this did that and would have silently dropped every runtime
   env var, since those live in the compose files, not image metadata;
   caught in review before it ever ran for real). The job still fails
   (visible in the Actions tab) even when the rollback itself succeeds.

**Other workflows (not described above until 2026-10-04):**
- **`deploy-production-stack.yml`** — triggers on push to `main` touching
  `cabin-orchestration-platform/infra/production-stack/**`,
  `docker-compose.m920q.yml` or the workflow, and on manual dispatch.
  Validates, deploys, smoke-tests (MQTT device path, Frigate availability
  topic) and rolls back to the last-known-good compose file, Frigate config
  and images on failure. **It overwrites the live Frigate config
  (`/storage/services/frigate/config.yml`) from git** on a manual run, with no
  prior SHA, or when a merge touches `production-stack/docker-compose.yml`,
  `production-stack/frigate/config.yml` or the workflow; the
  `docker-compose.m920q.yml` trigger alone is validation and smoke only. So a
  hand-edited live Frigate file is reverted by the next such merge. The camera
  smoke test checks Frigate's availability topic, not each camera. It also does
  **not restart Frigate** after copying the config (W-46): `docker compose up -d`
  sees no change to a bind-mounted file, so restart it by hand
  (`docker restart frigate`) before a config change takes effect.
- **`deploy-cabin-discovery.yml`** — triggers on `discovery-service/**`,
  `docker-compose.m920q.yml` or the workflow, and on manual dispatch.
- **`rotate-secrets.yml`** — monthly (06:00 UTC on the 1st) and on manual
  dispatch; automated secrets rotation (see `docs/MAINTENANCE.md`, Secrets).
- `intent-slot-tooling.yml` runs offline training-package tests on pull requests
  and main changes to that package, on a GitHub-hosted runner with no production
  access. Runtime deploy workflows still first run after merge on the M920q, except the
  backend `mvn -B test` pull-request check (`family-notes-backend.yml`, see
  Testing); run touched runtime tests locally before opening a PR.

**Manually deploying `cabin-backend` outside this pipeline** (e.g. testing
a change before pushing) still works exactly as before — see "Manual
(cabin-backend)" in `docs/MAINTENANCE.md`.

---

## Testing

**Run the whole backend suite before merging, not just the tests you touched** (`./mvnw -o test`; the Docker-backed classes error without a Docker daemon, everything else must pass). Repo-wide guard tests only fail when a *new* thing is added: on 2026-10-12 `DemoAccessTest.everyMappedGetRouteIsClassified` stopped W-11's deploy because a new GET route had no `DemoAccessPolicy` entry, and `WriteGateAuditTest` does the same for new write routes. Two more guards turn a failure that used to show up later into a failed `mvn test`: `BeanConstructorGuardTest` (fails a stereotype-annotated class that has several constructors, none marked `@Autowired` or `@Inject`, and no no-argument constructor; with no constructor Spring can choose, the app stops with "No default constructor found", never turns healthy and the deploy rolls back, as on 2026-10-16 and 2026-10-29; the guard checks that arrangement only, not every Spring constructor rule) and `RestControllerCorsGuardTest` (this repository's convention is a class-level `@CrossOrigin` on every `@RestController`, and the guard fails any controller without one; the UI and the API are on different origins, so a controller without CORS works in curl and in unit tests but the browser blocks its replies, as with the weather route on 2026-10-29; Spring also supports global and method-level CORS, which the guard does not accept in its place). The intent-slot tooling has its own offline pull-request checks. `family-notes-backend.yml` (the name is misleading) runs `mvn -B test` in `cabin-orchestration-platform/backend` on every pull request that touches `backend/**` or `contracts/**`, on a GitHub-hosted runner; a sampled run (24.8 s Docker-backed `EventPipelineIntegrationTest` included, 1688 tests, 0 failures, 1 skipped, run 47628195751) shows it executing Docker-backed classes there. One run is not proof that every Docker-backed class runs on every PR, and it does not replace the M920q deploy gate, which runs `mvn test` again after merge before the deploy.

**First tests in this project's history, added 2026-08-06** —
`backend/src/test/java/com/cabin/orchestrator/events/`:
`AlertSeverityClassifierTest`, `NtfyAlertPublisherTest` (pure unit, no
Docker needed), `EventPipelineIntegrationTest` (Testcontainers — Postgres
+ Kafka, exercises the real `EventPublisher → Kafka → EventConsumer →
CabinEventService → Postgres` path).

**Before assuming `mvn test` "just works" on a new host**, know that
getting it running on the M920q (where CI actually executes it) surfaced
three real, pre-existing environment/build gaps — none caused by the tests
themselves, they just never had anything to trip on before:

1. **No `maven-surefire-plugin` version was pinned.** Without
   `spring-boot-starter-parent` (this `pom.xml` only imports
   `spring-boot-dependencies` for dependency versions, not plugin
   management), Maven silently fell back to Surefire 2.17 — pre-dates
   JUnit 5, discovers zero tests, reports `BUILD SUCCESS` anyway. Pinned
   to 3.2.5 in `pom.xml`.
2. **The M920q's system Java is JRE-only** (`openjdk-25-jre-headless`,
   no `javac`, no `--release 21` cross-compilation data). A portable
   Temurin 21 JDK lives at `~/.jdks/jdk-21.0.12+8` on that host
   specifically for this (user-space install, no sudo, doesn't touch
   system Java) — `deploy-cabin-backend.yml`'s test step sets `JAVA_HOME`
   to it explicitly and fails with a clear message if it's ever missing.
3. **Testcontainers' own Docker-detection probe hardcodes API version
   1.32**, independent of any configured docker-java client version or
   `DOCKER_HOST`/`DOCKER_API_VERSION` env var — this host's Docker Engine
   (`MinAPIVersion: 1.40`) rejects it outright. Fixed via
   `src/test/resources/docker-java.properties` (`api.version=1.44`) — a
   classpath config file the probe *does* honor, unlike env vars. Not a
   guess: confirmed via raw `curl` against the daemon socket that explicit
   1.44 and unversioned requests both succeed, only the hardcoded 1.32
   probe fails.

---

## Related repos

| Repo | Contents |
|---|---|
| `ImpressiveLLC/FaceoftheCabin` | **This repo** — platform code (UI + backend + infra) |
| `ImpressiveLLC/CabinAutomations` | HA automations YAML (`3dbc5ca` current), pairing guide |
| `ImpressiveLLC/CabinSensorAutomationDetection` | Sensor detection utilities |

---

## Design constraints

- No Python beyond `watchdog.py`, the `docs/ai-assistant/` corpus/
  eval tooling (`scripts/build-corpus-inventory.py`,
  `rag/scripts/{eval_pipeline,grade_pipeline}.py`, `scripts/ask_eval.py`,
  and, since 2026-10-17, `taxonomy-eval/`, the standard-library harness that tests where data
  elements live under a human-centered topic, W-89),
  **and** the Home Assistant side of `infra/cabin-security/homeassistant/`:
  `cabin_security_mqtt_publish.py` (the publish allow-list HA's
  `shell_command` runs inside HA's own container, not in the backend) and
  its unit test, plus `test/ha-sim/run_sim.py`, an offline Home Assistant
  simulation that runs only on a developer machine, plus, since 2026-11-14 (#453),
  `scripts/export_telemetry.py` and its test `scripts/test_export_telemetry.py`: a
  standard-library download client the owner runs on his own machine to fetch
  the full telemetry history from the Java `GET /api/events/export` route (the
  route itself is Java and administrator-only; this script only calls it, runs
  in no container and no request path, and was added without being listed here,
  found by Cowork's review of #453 on 2026-11-15). Updated 2026-09-10 for
  the corpus tooling and 2026-10-12 for the HA side (the allow-list script
  already existed, so this constraint had drifted again, found by the
  2026-10-12 session DoD), plus `scripts/ontology/` (listed 2026-12-08): the
  device catalog and attention profile generators, the capability coverage check
  and the offline discovery-proposal contract checker, with their tests, run by a
  developer or the CI ontology gate, in no container and no request path.
  All are deliberately narrow, tooling-only
  exceptions; no Python in the actual runtime request path (backend stays
  Java/Spring Boot, frontend stays JS/React).
- No ARM/Pi hardware for the two *production* "main brain" hubs — both
  are x86_64 Lenovo ThinkCentre M920q running the full stack (Postgres,
  Kafka, the Spring Boot backend, Grafana, HA, Node-RED, Frigate), and
  that stays true for Cabin/Home. This does **not** apply to the
  lightweight *local collector hub* role: `ROADMAP.md`'s Phase 8
  (Accessible Hardware Program) is a deliberate, planned ARM/Pi/Android
  target for edge devices that collect metrics and route them to a
  central brain — not a replacement for the M920q-class "brain" role
  itself. **No longer just a plan**: a real bench POC (SMLIGHT SLZB-MR5U
  + Termux on Android, 2026-09-10) confirmed Android/Termux viable for
  this role — see `docs/RUNLOG_2026-09-10_home-collector-mr5u-termux.md`.
  Reconciled here rather than left as a silent contradiction.
- Free/personal-tier remote access only — Tailscale (device platform, cameras/locks/valve)
  and Cloudflare Tunnel on a free personal account (public-facing Family Hub) are both fine.
  This isn't a "Tailscale only" covenant — the goal is keeping the whole template usable
  below enterprise pricing so it stays free to replicate. Paid tiers are a bridge to cross
  only if volume or interop needs force it, not a default to avoid on principle.
- Do not replicate HA automation logic in this platform
- Do not hardcode single-location assumptions — all components must be location-aware
