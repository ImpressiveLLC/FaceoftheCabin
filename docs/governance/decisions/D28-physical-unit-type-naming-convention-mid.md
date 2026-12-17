# D28 — Physical unit type-naming convention; Midea Cube and Cloudline S6 HVAC integration

> Part of [ontology-decisions.md](ontology-decisions.md). See that file's header for edit rules, axioms and WSJF formula.


**Status:** ratified 2026-10-16 (naming convention and the `related_to` tag, Nate's direction recorded verbatim below); **amended 2026-10-19 by [A1](#d28-amendment-a1-2026-10-19)**, which reconciles D28 with Doc 27 ([`docs/hardware/doc27-environmental-nodes.md`](../../hardware/doc27-environmental-nodes.md), merged in #165): one naming rule, one hardware allocation, `related_to` stored as D27 `relates_to`, and the Cloudline S6 carrying **both** power monitoring and speed control. **Use cases:** [UC-20](../use-cases.md) (provisioning and naming) and [UC-18](../use-cases.md) (operating the same hardware). **Work:** W-77 to W-80, W-84 and W-95 ([backlog](../backlog.md)); W-81 closed by A1. **Builds on:** D1 (entity_id is canonical, snake_case, never renamed), D7/D13 (Service Entity, `display_label`), D14 (`user_provided_name`/`device_name_from_system`), D15/D16 (`reports_to[]`, Reporting Topics), D27 (Subject/Device/Service model, `part_of`, `relates_to`, `topic_of`, `human_definition`), D8 (no second coordinator; enrichment only on-demand).

**Problem.** Doc 27's sensor/relay build (3 of 4 planned enclosures, cabin claim zone) and a parallel home-location Zigbee sensor rollout are now inbound hardware with no entity_id yet — they haven't been provisioned. Two new HVAC devices (a WiFi dehumidifier and a duct booster-fan speed controller) were ordered as an addendum and have no ontology placement at all. Nate asked for (1) a naming convention where a unit's *type* name is inherited verbatim into both its technical and UI names rather than invented per physical unit, and (2) a `related_to` tag so a device whose action serves several use cases (a booster fan that is simultaneously heating-, cooling- and humidity-relevant) isn't forced into one.

**Direction (Nate, 2026-10-16), recorded verbatim.** Define a unique **unit type-name** (not per physical unit); the *technical* name inherits that exact type name via concatenation; the *UI* name derives from the type name via a location/application-specific add-on — example given verbatim: `SensorCollectionBox_Basement_HVAC` — "or a more logical naming convention if one is already clearly inheritable from the existing ontology." Devices/services should be listed at minimum as a master list of standalone hub-location-based devices, at maximum as full per-type ontological entries, with uniqueness coming only from human-defined function, location or service-purpose attributes. The Midea Cube (MAD50PS1QGR, WiFi, direct via HA) and the Cloudline S6 duct fan speed controller both need hub integration, with final control/connectivity ontology-defined, and a `related_to` tag — example given verbatim: the fan is `heating`, `cooling`, `humidity` and `climate` related, since its job is to normalize air for multiple use cases.

**Resolution: the existing ontology already supplies the inheritable convention — D1's snake_case identity rule plus D13/D14's PascalCase display convention. D28 adds one registry (the type name) and derives both names from it mechanically. No new per-unit invention.**

### Device Type Name registry (L2 Semantic, new controlled vocabulary)

A **Device Type Name** is a PascalCase, singular noun phrase describing what the physical unit *is*, independent of where it sits or what it's wired to. It is set once per hardware class, never per physical unit, and is the inherited root of every name below.

| Device Type Name | What it is | Protocol / adapter |
|---|---|---|
| `SensorCollectionBox` | DIY enclosure: SEN66 (particulate/VOC/CO₂*) + SEN6x breakout + SHT45 + QT Py ESP32-S3, sensor-only, no relay | WiFi / ESPHome → HA (new adapter class, W-84) |
| `RelayControlBox` | DIY enclosure: the same sensor package **plus** one or more Zigbee relay modules, with a manual toggle override where the load has one. Power source does not change the type (Box 3 Mean Well IRM-05-5, Box 4 USB plug-in) | Composite — sensor half WiFi/ESPHome, relay half Zigbee (see "Composite enclosures" below) |
| `UtilityRelayNode` | Plug-and-play vented enclosure housing a relay module, no sensor package. **Registered type, no current unit (A1):** Box 4 carries a sensor package, so it is a `RelayControlBox` | Zigbee (existing Z2M path, no new adapter) |
| `ZigbeeTempHumiditySensor` | SONOFF SNZB-02P battery temp/humidity sensor | Zigbee |
| `ZigbeeMiniRelay` | SONOFF MINI-ZB1GSP (sold as MINI One PM; power metering W, A, V, kWh) or the owned ZBMINIR2. Inside an enclosure it is its own Device, `part_of` that enclosure | Zigbee |
| `ZigbeeSmartPlug` | SONOFF S61SZBTPB | Zigbee |
| `ZigbeeCoordinator` | SONOFF ZBDongle-E (cabin, USB) / SMLIGHT SLZB-MR5U (home, network-attached) — named here for naming-scheme consistency only; **entity_id and friendly_name are not renamed** (D1, D8) | USB-serial / network |
| `SmartDehumidifier` | Midea Cube MAD50PS1QGR, WiFi | WiFi, HA local-LAN integration (W-77) |
| `DuctFanSpeedController` | AC Infinity CLOUDLINE S6 6 in. inline fan (PWM EC motor) with its supplied 10-speed controller | Power metering and on/off via a `ZigbeeMiniRelay`; speed via the fan's UIS control port (W-78) |

*CO₂ measurement from the SEN66 is informational only. `co2` is a valid `measurement_type` value (D13, revised 2026-09-04), distinct from `co` (carbon monoxide); the earlier statement here that it is not in the vocabulary was wrong and is corrected (DL-2026-11-09-01). The SEN66 channel stays informational: never an alarm, a safety or occupancy signal, or a carbon monoxide reading, and this correction does not enable enrollment, which remains a separate gated W-84 step.

### Naming derivation (mechanical, no per-unit invention; clarified by A1)

```
entity_id       (D1, snake_case, minted once at install, never renamed)
  = {device_type_name_snake}_{hub_snake}_{room_snake}[_{application_snake}]

display_label   (D13/D14, PascalCase segments joined by "_", human-facing in UI, Ask and KB)
  = {DeviceTypeName}_{Hub}_{Room}[_{Application}]
```

- **Hub is always present** (Cabin or Home, D23), so two locations can never mint the same name. **Room** is the installed room or zone. Each is its own segment; segments are never merged (`Bathroom_ExhaustHeat`, not `BathroomExhaustHeat`).
- **Application** is added only when hub, room and type do not already tell two units apart, or when the unit's purpose is the thing a person will look for. It is the human-defined function (`ExhaustHeat`, `ClimateControl`, `DuctReference`).
- Nate's example `SensorCollectionBox_Basement_HVAC` follows the same pattern with the hub added: `SensorCollectionBox_Cabin_Basement_HVAC` / `sensor_collection_box_cabin_basement_hvac`.
- This is the only naming rule. Doc 27's earlier rendering ("Sensor Collection Box — Cabin / Main level / Air quality") is withdrawn there in favour of this one (A1). Its hardware-identity rules stay: hardware ids, HA unique ids and ESPHome hostnames are separate from these names and never derived from them.
- Child services inherit the parent label plus the source or channel: `RelayControlBox_Cabin_Bathroom_ExhaustHeat` has `..._SHT45_Humidity`; its relays are `ZigbeeMiniRelay_Cabin_Bathroom_Exhaust` and `ZigbeeMiniRelay_Cabin_Bathroom_Heat`, each `part_of` the box.

Allocation of the ordered hardware (A1: reconciled with the 2026-10-15 purchase record and Nate's later 2026-10-16 clarifications in Doc 27; TBD rooms are named at install, the pattern does not change):

| Unit | Device Type Name | Hub / Room | Application | `display_label` | `entity_id` |
|---|---|---|---|---|---|
| Box 2 (SEN66 + SHT45 + QT Py, Mean Well) | SensorCollectionBox | Cabin / Upstairs (main level) | — | `SensorCollectionBox_Cabin_Upstairs` | `sensor_collection_box_cabin_upstairs` |
| Box 3 (sensor package, Mean Well, 2 toggles) | RelayControlBox | Cabin / Bathroom | ExhaustHeat | `RelayControlBox_Cabin_Bathroom_ExhaustHeat` | `relay_control_box_cabin_bathroom_exhaust_heat` |
| Box 3 relay 1 (MINI-ZB1GSP) | ZigbeeMiniRelay | Cabin / Bathroom | Exhaust | `ZigbeeMiniRelay_Cabin_Bathroom_Exhaust` | `zigbee_mini_relay_cabin_bathroom_exhaust` |
| Box 3 relay 2 (MINI-ZB1GSP) | ZigbeeMiniRelay | Cabin / Bathroom | Heat | `ZigbeeMiniRelay_Cabin_Bathroom_Heat` | `zigbee_mini_relay_cabin_bathroom_heat` |
| Box 4 (sensor package, USB plug-in power) | RelayControlBox | Cabin / MechRoom | ClimateControl | `RelayControlBox_Cabin_MechRoom_ClimateControl` | `relay_control_box_cabin_mech_room_climate_control` |
| Box 4 relay A (MINI-ZB1GSP) | ZigbeeMiniRelay | Cabin / MechRoom | Circulation (feeds the S6) | `ZigbeeMiniRelay_Cabin_MechRoom_Circulation` | `zigbee_mini_relay_cabin_mech_room_circulation` |
| Box 4 relay B (MINI-ZB1GSP) | ZigbeeMiniRelay | Cabin / MechRoom | Reserved (load named at install) | `ZigbeeMiniRelay_Cabin_MechRoom_{Load}` | named at install |
| Box 1 (deferred, not purchased) | SensorCollectionBox | Cabin / LowerLevel | — | `SensorCollectionBox_Cabin_LowerLevel` | not minted |
| SNZB-02P ×5 | ZigbeeTempHumiditySensor | Home / MechRoom, Laundry, Kitchen (DishwasherSink), Garage, Basement (Storage) | as shown | `ZigbeeTempHumiditySensor_Home_MechRoom`, `..._Home_Laundry`, `..._Home_Kitchen_DishwasherSink`, `..._Home_Garage`, `..._Home_Basement_Storage` | snake_case of each |
| SNZB-02P #6 (was "spare") | ZigbeeTempHumiditySensor | Cabin / LowerLevel | DuctReference | `ZigbeeTempHumiditySensor_Cabin_LowerLevel_DuctReference` | `zigbee_temp_humidity_sensor_cabin_lower_level_duct_reference` |
| S61SZBTPB ×2 | ZigbeeSmartPlug | Cabin / room at install | load at install | `ZigbeeSmartPlug_Cabin_{Room}_{Load}` | named at install |
| Midea Cube MAD50PS1QGR | SmartDehumidifier | Cabin / room at install (drain route decides) | — | `SmartDehumidifier_Cabin_{Room}` | named at install |
| CLOUDLINE S6 | DuctFanSpeedController | Cabin / mount room at install | InterLevelLoop | `DuctFanSpeedController_Cabin_{Room}_InterLevelLoop` | named at install |
| Owned ZBMINIR2 ×2 | ZigbeeMiniRelay | unassigned spares | — | named when assigned | not minted |
| Coordinators | ZigbeeCoordinator | Cabin ZBDongle-E / Home SLZB-MR5U | — | unchanged (D1, D8) | unchanged |

No `entity_id` is minted before the unit is installed in its final room (D1). Where a row says "at install", Nate names the room or load on the day; Code records it and nothing else changes.

**Composite enclosures (`RelayControlBox`).** One physical box can carry two independent protocol stacks: the QT Py sensor package (WiFi/ESPHome) and one-to-several Zigbee relay modules. Rather than inventing a cross-protocol parent device, each stack is provisioned as its own Device under the existing adapter it actually speaks (ESPHome→HA for the sensor service; Z2M for each relay), and the two are tied together with D27's `part_of` relation into a shared non-addressable grouping subject named for the enclosure (`relay_control_box_cabin_bathroom_exhaust_heat` and `relay_control_box_cabin_mech_room_climate_control` as the `part_of` targets, not live devices themselves). This is the first real use of `part_of` for something other than Zigbee's existing `parentDeviceId` — a deliberate, in-scope extension, not a new relation.

### The `related_to` tag (amended by A1: Nate's term, stored as D27 `relates_to`)

Nate's need stands as ratified: a unit whose action serves several functional domains carries all of them, and is never forced into one (the S6 normalizes air for heating, cooling and humidity at once). A1 decides only how it is stored. D27 already defines `relates_to` (symmetric, many-to-many, **no control authority or proof of effect**), and Doc 27 asks that no separate `related_to` property be revived beside it. So:

- **Storage:** D27 `relates_to` edges from the device to **domain subjects**, one per value of a controlled vocabulary: `heating`, `cooling`, `humidity`, `climate` (umbrella covering the first three), `energy`, `security_presence`, `comfort_air`. Each domain subject has a `human_definition`. Growth follows D27 Q-OC-6.
- **Surface:** the UI, API and Ask present it with Nate's wording, "Related to: heating, cooling, humidity, climate". `GET /api/devices/{id}` returns it as `relatedTo: [...]`, derived from the edges, so there is one store and no third predicate.
- **Distinct from:** `reports_to[]` (where telemetry feeds, D15/D16) and `topic_of` (membership in a saved view). A device can carry all three.
- **Never implies capability:** relating the S6 to `heating` does not grant `set_temperature`; relating it to `humidity` does not mean it removes moisture (Doc 27, Relationships).

Assignments, exactly as Nate framed them:

- `DuctFanSpeedController` (CLOUDLINE S6): related to `heating`, `cooling`, `humidity`, `climate`.
- `SmartDehumidifier` (Midea Cube): related to `humidity`, `climate`, `comfort_air`.

### Midea Cube MAD50PS1QGR — integration

WiFi, local-network device, no Zigbee. Home Assistant has a community integration for Midea-protocol dehumidifiers/AC units (local-LAN control via the device's own key/token, no cloud round-trip once paired) — this is the expected path ("direct via HA," per Nate's framing) rather than Z2M or a cabin-backend-side adapter. Setup friction is typically the one-time device key/token extraction, not ongoing maintenance. **W-77** scopes the actual HA-side setup; this platform then sees it as an ordinary `HOME_ASSISTANT_ENTITY`-class device via the existing `ha_rest` adapter, same as the mech-room heater (W-27/W-28), with its `related_to` domains from this decision. **Location (A1):** Cabin, room set by the drain route at install; Doc 27's Midea integration decision owns the arrival tests (exact-model support, IP reservation, drain and bucket-full behaviour).

### CLOUDLINE S6, Q-DN-1 (re-answered by Nate 2026-10-19: power monitoring **and** speed control)

Nate, 2026-10-19: "cloudline s6 has power monitoring and speed control, these are not mutually exclusive." The 2026-10-17 framing (Option A passive monitor **or** Option B active speed control) is withdrawn. The S6 is one `DuctFanSpeedController` with two capability paths that coexist:

| Capability | Path | Hardware | Status |
|---|---|---|---|
| Power and energy telemetry (W, A, V, kWh), on/off | Box 4 relay A, `ZigbeeMiniRelay_Cabin_MechRoom_Circulation`, on the S6 supply | MINI-ZB1GSP, owned (ordered 2026-10-15) | Commission after a motor-load and restart test (Doc 27). One S61SZBTPB plug is the fallback supply path, never in series with the relay |
| Speed, `set_level` over 10 steps | The S6's UIS control port (PWM-controlled EC motor; the supplied controller keeps the last speed through a power cut) | **Not yet owned.** W-78 designs it (below) | Design note, then build |

**W-78 design direction (Cowork, 2026-10-19), for Code's design note:**

1. **Preferred, fully local:** an ESPHome node driving the fan's speed signal through an **opto-isolated** PWM output, exposed to HA as a speed fan (10 steps) and reached by the platform through `ha_rest` like any other HA entity. Community builds exist for AC Infinity S-series fans (ESP32 with ESPHome, LEDC PWM, optocoupler on the ESP side). **Isolation is mandatory:** a reported failure mode of non-isolated builds is line voltage leaking over a shared ground.
2. **Fallback, off the shelf:** an AC Infinity UIS WiFi controller with the community HA integration. Less work, but it goes through AC Infinity's cloud, which cuts against local-first. Use only if option 1 fails its bench test.
3. **First step before ordering anything specific:** photograph and meter the S6's controller connector (pin count, signal voltage with the supplied controller attached), because connector revisions differ and guides written for the older Molex version may not match. Then the design note names exact parts.
4. **Parts for option 1, ordered 2026-10-19:** a Freenove ESP32-S3 8 MB board (ESPHome board `esp32-s3-devkitc-1`, PWM on GPIO4; avoid GPIO0, 3, 45, 46, 19, 20), a NOYITO PC817 3-5 V isolation module (pack of 2), and an AC Infinity UIS extension cable, female to male, cut to tap the control port. Recorded in Doc 27's parts table and the device inventory JSON.

Rules carried from the 2026-10-17 answer, unchanged: no speed claim in any UI, doc or Ask answer before it is real; automation that drives the fan lives in `WorkflowRuleService` (D27 Q-OC-5); a level change is a state-changing command under the normal confirmation and permission rules; no `entity_id` before install (D1).

### D28 Amendment A1 (2026-10-19)

Recorded by Cowork at Nate's direction ("lets clarify all now"), resolving the conflicts between D28 as merged in #167 and Doc 27 as merged in #165. Logged as [DL-2026-10-19-01](../discrepancy-log.md).

| Conflict | Ruling | Basis |
|---|---|---|
| Two naming rules (D28 PascalCase; Doc 27 spaced rendering with hub) | D28's rule, with hub always present and segments never merged | Nate ratified D28's form; Doc 27's hub segment prevents Home/Cabin collisions |
| Box 4: relay-only `UtilityRelayNode` with the old ZBMINIR2 (D28 inventory) vs sensor plus relays (Doc 27) | Sensor package plus two MINI-ZB1GSP, a `RelayControlBox`, USB plug-in power | Purchase record: SEN66, SHT45 and QT Py cut from 4 to 3 only because Box 1 was deferred, so Boxes 2 to 4 each get one; Box 4 was specified plug-and-play |
| 4 MINI-ZB1GSP at Home, TBD (D28 inventory), plus 2 "MINI ONE PM" in Box 3 | 4 MINI-ZB1GSP total, all Cabin: Box 3 exhaust and heat, Box 4 circulation and reserved | MINI ONE PM is the MINI-ZB1GSP (same Amazon listing); only 4 were bought, in the Cabin-build order group |
| 2 S61SZBTPB at Home | Cabin outlets | Cabin-build order group; Doc 27 |
| 6th SNZB-02P: Home spare | Cabin lower-level duct reference | Nate's later clarification (Doc 27, 2026-10-16) supersedes the 2026-10-15 "1 spare" |
| Midea Cube: Home basement (TBD) | Cabin, room by drain route | Doc 27 (Nate's later confirmation); D28's location was marked TBD |
| S6: Cabin or Home, TBD | Cabin inter-level loop | Doc 27: lower-level air up, upper air back down |
| Mean Well ×2: control nodes 3 and 4 (Doc 27) vs Boxes 2 and 3 (D28 inventory, build instructions) | Boxes 2 and 3; Box 4 plug-in USB | Box 4 specified plug-and-play; confirm at assembly |
| `Device.related_to[]` as a new property | Nate's term, stored as D27 `relates_to` | Nate stated no preference on storage; one relation model (D27) |
| S6 passive **or** active | Both, two capability paths | Nate, 2026-10-19 |
| Second hardware master list (`HARDWARE_INVENTORY_2026-10-16_...`) | Retired; its unreviewed extra facts move to a WSJF review package (W-95) | One fact, one home; Nate, 2026-10-19 |

### What this is not

- Not a rename of any live entity_id. D1 holds; every example above is for hardware not yet provisioned.
- Not a change to who may actuate anything (W-44/W.6 roles still decide that); `DuctFanSpeedController` and `SmartDehumidifier` get the same control-guard treatment as any other capability-bearing subject (D27 R-OC-3/R-OC-4).
- Not a claim that the Midea HA integration is already installed — W-77 is the build item.

---

## PR — WSJF Priority Order

01Identity scheme done28.0

02KnowledgeNode source tagging done27.0

03KB Generator v1 done14.5

04Provenance mixin done12.5

05Two-layer observation model done11.3

⬛**Authorization model — server-derived principals, roles, per-route policy, auditability** shipped 2026-09-03 `HouseholdRole` enum (5 roles), server-derived role in `GoogleAuthInterceptor`, `CrossDomainController` with per-route role gate + denial tests — [a2e3ef1](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/a2e3ef1). Gate is real. 461+ tests green.

⬛**JSON-LD context** shipped 2026-09-06 Extends D1's existing `/api/context/cabin-context.jsonld` (not a new document/endpoint — see Discrepancy Log) with KnowledgeNode/ServiceEntity/DeviceType/HouseholdRole/measurement_type/reports_to/derived_from/capabilities/reporting_mode/display_label/policy_version. `GET /api/kb/nodes` now sends a Link header pointing at it — [bea74d8](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/bea74d8). 410 backend tests green.

08Actor/Permission model + Vaultwarden + `CREDENTIAL_POINTER` KnowledgeChunkNodes shipped 2026-09-036.2

09Platform import pipeline — SmartThings + Ring (Sprint 3); Matter + Nest SDM (Sprint 4) shipped 2026-09-03—

10ZHA operational fallback / second coordinator — re-WSJF on trigger event

⬛**D20 — Live MQTT tile: real read-only SSE relay** merged + deployed 2026-09-14, awaiting Cowork ratification WSJF 3.4 scoring stands (see Discrepancy Log pin) -- Option A (Server-Sent Events over the existing `/api/` path) is the one built. New `GET /api/events/live`: a new `EventStreamBroadcaster` wired into `EventConsumer.pollLoop()` right after persistence, so a relayed event is never one this platform hasn't already durably recorded; falls under the existing `/api/events/**` gate, same as the bare collection it mirrors. Frontend's raw-WebSocket `useMqttTelemetry` replaced by EventSource-based `useLiveEventStream`; `nginx.conf`'s inert PR \#58 `/mqtt-ws` placeholder removed and replaced with a buffering-off `/api/events/live` location. Merged to main at commit `feded58` on Nate's go-ahead; `deploy-cabin-backend.yml` ran `mvn test` for real in CI (Testcontainers-backed, not just local compile) and passed, health check green, no rollback; `deploy-family-hub.yml` also succeeded. Live-verified anonymous path on `cabin.unicornpingpong.com`: tile renders cleanly, no crash, no wasted request. [PR \#63](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/63), commit `d31301e`. Not yet ratified by Cowork -- see Discrepancy Log.

⬛**Kiosk session/token-refresh layer** shipped 2026-09-04 Landed as D14 -- not a full read-gate (the opposite: /api/devices, /api/alerts, and sensor-history reads went public), but the seamless re-auth/token-refresh half predicted here shipped as CabinSession's 30-day rolling window. 597 backend + 272 frontend tests green.

⬛**D15 — Energy Device Ontology** shipped 2026-09-05 `power`/`energy`/`current`/`voltage` vocab added; Monitoring tile's hardcoded "Energy" label fixed to a curated label/device.name — [de4084a](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/de4084a). device_class/user_provided_name/device_name_from_system deliberately not built — see D15's own section.

⬛**D16 — Reporting Topics IA** shipped end-to-end — 2026-09-05 all three assignable topics (comfort_air/energy/security_presence) wired and live-verified, device-type-gated voltage/current mislabeling fixed — [3a9f9e1](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/3a9f9e1). Topic-picker UI (5-tab strip replacing the raw field dropdown) also shipped and live-verified — [380d227](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/380d227). All items fully ratified 2026-09-05.

⬛**Optimization Opportunities** ratified — 2026-09-06 WSJF ≈4.4, "START HERE" in Cowork's 2026-09-05 r5 handover. `POWER_DRAW_ANOMALY` analytics job + `/api/opportunities` + Rules & Alerts sidebar card — [3a105d5](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/3a105d5). Deviation ratified: POWER_DRAW_ANOMALY accepted; COMFORT_DELTA deferred. See Discrepancy Log pin.

⬛**Family Hub presence contract** ratified — 2026-09-06 WSJF \#1, "START HERE" in Cowork's r6 handover. `GET /api/presence/contract` (D11 minimal aggregate assertion) + Family Hub presence badge — [fa012ed](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/fa012ed) + [6d9ef25](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/6d9ef25). Three deviations ratified: (1) family-hub.html is vanilla JS not React — CLAUDE.md was right, handover was wrong; (2) separate `/contract` endpoint rather than reshaping existing `GET /api/presence` — correct call, reshaping would have broken cabin-ui's live PresenceToggle; (3) binary confidence — the two real signals have no fractional value to report. See Discrepancy Log pin.

------------------------------------------------------------------------

## SP — Sprint Status

Sprint 0 Complete — 2026-08-29

Ollama (llama3.2:3b) + Open WebUI live at 100.77.44.113:8081 (Tailscale-only, authenticated)

Committed to cabin-orchestration-platform/infra/docker-compose.m920q.yml

Benchmark: ~14 tok/s warm generation on i7-8700T, no GPU

Sprint 1 Complete — 2026-08-30

Device repo class wired to Postgres

D7 entity schema properties (measurement_type, reports_to, derived_from, capabilities\[\])

KB Generator v1 — persisted KnowledgeNode records, retrieved via Tiny Helpdesk (not cabin_kb.md pipeline — shipped)

device_state + observations tables

Provenance mixin on Definition layer

Local-catalog evidence provider via Zigbee2MqttAdapter.java MQTT listener

Close Sprint 0 benchmark gaps

Fix production stack .bak-file deploy blocker — both files removed, device-smoke-test fixed, live-verified via a green deploy run resolved 2026-09-03 · [d7a84be](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/d7a84be)

Sprint 2 Essentially cleared

KB Generator producing grounded answers with citations

One grounded-answer test + one correct refusal test passing

KnowledgeNode schema, JSON-LD context

Household user authorization/redaction policy designed

Sprint 3 Complete — 2026-09-04

Vaultwarden container (Tailscale-only, admin token through vault); `CREDENTIAL_POINTER` `KnowledgeChunkType` (seeded; `MANUALLY_CURATED` only; enforced guard in `KbGeneratorService` rejects any auto-generation attempt); `actor_role` gate in Tiny Helpdesk, `/api/kb/nodes`, and `/api/helpdesk/**` all gated in `WebConfig` — shipped 2026-09-03 · [523eb3c](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/523eb3c)  
Codebase deviations: enum is `KnowledgeChunkType` (not KnowledgeNodeType); seeding uses `@PostConstruct` (no Flyway in this codebase); Vaultwarden image is `vaultwarden/server`. Gap found + closed: `/api/kb/nodes` was open to unauthenticated callers; `vault_blink_username/password` were missing from vault despite being required — transcribed from live value, resolved.

Authorization model: `HouseholdRole` enum, server-derived role in `GoogleAuthInterceptor`, `CrossDomainController` per-route gate, 7/7 denial tests — actorId is deliberate design, not a gap — shipped 2026-09-03 · [a2e3ef1](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/a2e3ef1)

`/api/devices` gated behind Google auth (D12) — all data endpoints now require auth shipped 2026-09-01

Cabin View Token system (D12 Tier 1) — `cabin_access_tokens` table, `/view/{token}` read-only controller, Settings → Access Links admin UI shipped 2026-09-02

`managed_users` table stubbed (no UI — schema ready for Sprint 4 without migration)

D14 public-read carve-outs — exact-path GET exemptions for `/api/events/telemetry-history` and `/api/events/reported-fields` in `GoogleAuthInterceptor`; `/api/devices` and `/api/alerts/active` ungated; camera/motion bare-collection `/api/events` remains gated shipped 2026-09-04 · [e3620fe](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/e3620fe)

CabinSession backend — `POST /api/auth/session` exchange endpoint; `CabinSessionService.validateAndExtend` pushes `expiresAt` +30 days on each validate (genuinely sliding, not fixed); stored in `Authorization: CabinSession {token}` header shipped 2026-09-04 · [310b28a](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/310b28a)

Frontend `authedFetch` prefers CabinSession over raw Google token; `localStorage` persistence (survives tab close) vs. `sessionStorage`-backed raw token; 272 frontend tests green shipped 2026-09-04 · [ffa051c](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/ffa051c)

`ADMIN_EMAILS` env variable config fix — `ADMINISTRATOR` role had been unreachable in production since WSJF \#6 shipped; `CrossDomainController`, platform-import, and Platform Info endpoints were validated by unit tests only (which inject admin email directly); config-only fix shipped 2026-09-04 · [68f73e0](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/68f73e0)

Platform Info Liebherr correction — Liebherr fridge ("Loonie Mc Frigerton") IS paired and reporting multiple services; Refrigeration row's "none paired" text was wrong; fixed in Platform Info data layer shipped 2026-09-04 · [53cc842](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/53cc842)

Platform import pipeline: SmartThings + Ring OAuth adapters; dedup constraint `(original_platform, original_id)` UNIQUE; `PlatformImportProvider` interface; `ADMINISTRATOR`-gated endpoints; fixture-based unit tests for 3+ device types each — shipped 2026-09-03 · [f37930d](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/f37930d)  
Deviation, not fully green: `OAuthCredentialStore` is a real seam (no token ever reaches `.env`, the DB, or a log line) but its only implementation, `VaultwardenOAuthCredentialStore`, throws rather than calling Vaultwarden's API — WSJF \#8 stood up Vaultwarden with no Organization/API key, and that live retrieval flow was explicitly deferred as "post-Sprint-3" work \#8 itself never finished. Neither adapter can actually run live until that's built. *Update 2026-09-05: that gap is closed code-side — see the Vaultwarden pin under Infrastructure Debt and the matching Sprint 4 entry. One-time operator setup (Organization + API key + master password) is still pending before either adapter can actually run live.* `confirm()` is also a deliberate stub — DeviceRegistry wiring is separate follow-up work alongside the frontend confirmation screen.

Sprint 4 Complete — 2026-09-06

Managed Users backend — `ManagedUser`/`ManagedUserRole`, magic-link issuance/consumption, sessions, Resend email integration, folded into `GoogleAuthInterceptor` (see D12 Tier 2 note on class structure) shipped 2026-09-02

Device lifecycle vocabulary endpoint — `/api/devices/{id}/lifecycle`; `DeviceLifecycleVocabulary` enum (CANDIDATE, ACTIVE, IGNORED, RETIRED) surfaced as structured API response shipped 2026-09-04 · [4d46bb4](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/4d46bb4)

Real `targetDeviceId` validation — workflow engine now validates the referenced device exists and is ACTIVE before binding a rule; previously accepted any string shipped 2026-09-04 · [251fc89](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/251fc89)

Ignored-since timestamps — IGNORED lifecycle state now records `ignored_since` for audit trail; Device Manager surfaces this in the candidate/ignored list view shipped 2026-09-04 · [50767d3](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/50767d3)

Workflow health + retarget — `/api/workflows/health` endpoint identifies rules whose `targetDeviceId` refers to a non-ACTIVE device; includes retarget suggestion payload for Device Manager's bulk-remediation UI shipped 2026-09-04 · [90fd77d](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/90fd77d)

Matter/Thread adapter (no cloud dependency, no vendor-cloud OAuth, no paywall — commissioning credentials + fabric certificates natively) — **deferred**, per Cowork's 2026-09-05 r5 handover: Nate has not yet confirmed Matter/Thread hardware exists at the cabin to test against; a protocol integration with nothing to verify against isn't startable.

Nest SDM adapter — paywall re-scored +3 complexity (Works with Google Home program fee) — **deferred**, per r5 handover: not startable without Nate authorizing that spend.

HomeKit: deferred indefinitely — redundant once Matter ships; paywall avoided

Family Hub presence contract (D11 minimal aggregate assertion, r6 handover WSJF \#1, "START HERE") — new `GET /api/presence/contract`, deliberately a separate endpoint from the existing `GET /api/presence` rather than reshaping it in place: that response's own shape (profile/options/autoDerived/signals, including a real `personId`) backs cabin-ui's own `PresenceToggle` picker, so changing it to the six-field contract would have broken a live feature, not refined one. **Two real deviations from the handover's own spec, flagged not guessed past:** (1) family-hub.html is vanilla JS, not React as the handover's "hook"/"component" framing assumed — CLAUDE.md had this right; shipped as a plain `refreshPresenceBadge()`/`renderPresenceBadge()` function pair mirroring the file's own existing `refreshCabinActivity()` pattern. (2) confidence is a binary 1.0/0.0, not a real probability — the underlying signals (WiFi ARP check for `cabin/*`, HA Companion App GPS zone crossing for `home/*`, verified against `docs/ontology.yaml`'s two real presence automations) have no fractional confidence score to report. A manually-set profile (no timestamp to check freshness against, and the spec says no new persistence) always resolves to `unknown`. See the matching Discrepancy Log pin below. A real bug was caught by family-hub's own Playwright suite before this ever reached production traffic unnoticed: the badge's hide/show used the `hidden` attribute, which `.glass-card`'s own `display:flex` rule silently defeated (author CSS always outranks the UA `[hidden]` default) — fixed to this file's own established `style.display` idiom. 11 new backend unit tests + 8 new Playwright checks (81 total, 0 failed) + the two pre-existing presence test classes, all green. Live-verified: `/api/presence/contract` 401s anonymous, and the badge correctly stays hidden (not stuck visible) for a real signed-out visitor at `hub.unicornpingpong.com`. shipped 2026-09-06 · [fa012ed](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/fa012ed) + [6d9ef25](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/6d9ef25)

Optimization Opportunities — analytics job, `/api/opportunities`, new card in the Rules & Alerts sidebar (WSJF ≈4.4 in Cowork's 2026-09-05 Sprint 5 r5 handover, "START HERE"). **Real deviation from the handover's own spec, flagged not guessed past — see the matching Discrepancy Log pin below for the full reasoning:** `POWER_DRAW_ANOMALY` replaces the handover's ENERGY_IDLE rule (the only two real `POWER_METER` devices include the mechanical-room freeze-prevention heater, which is *supposed* to draw power while unoccupied in cold weather — "waste" framing would have been actively unsafe messaging); COMFORT_DELTA is deferred outright (zero real thermostats exist anywhere in this codebase to ever trigger it). New `optimization_opportunity` table (open/acknowledged/resolved, admin-driven only — the hourly `@Scheduled` job never auto-resolves a row), `GET`/`PATCH /api/opportunities` (ADMINISTRATOR-only, gated in `WebConfig`), new card in the existing Rules & Alerts panel rather than a new nav tab (avoids confusion with the pre-existing Tech ID Service "Opportunities" tab, a different data source entirely). 19 new backend + 12 new frontend tests; real `mvn test` against Testcontainers/real Docker on the M920q CI runner confirmed green, not just compiled locally. shipped 2026-09-06 · [3a105d5](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/3a105d5)

D15 Energy Device Ontology — measurement_type vocab added, Monitoring's hardcoded "Energy" label fixed to a real curated label/device.name shipped 2026-09-05 · [de4084a](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/de4084a)

D16 Reporting Topics IA — five reports_to\[\] constants + comfort_air/energy wiring shipped 2026-09-05 · [add8a75](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/add8a75); security_presence binary-expose capture + voltage/current POWER_METER scope ratified · [3a9f9e1](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/3a9f9e1); alert_history/occupancy confirmed as computed views only; Topic-picker UI (5-tab strip in SensorHistoryPanel) shipped and live-verified 2026-09-05 · [380d227](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/380d227)

Area pipe (D15's own Sprint 5 prerequisite, WSJF \#1 in Cowork's 2026-09-05 Sprint 5 handover) — `DeviceMetadata.area` now flows adapter-repository → `GET /api/devices` → Device Manager rows/detail/edit form → SensorHistoryPanel Topic-tab chips; new `PATCH /api/devices/{id}/area` is the only write path (Z2M has no location field to auto-derive from, see D15's own pin). Live-verified end-to-end in production. shipped 2026-09-05 · [e53e481](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/e53e481)

Vaultwarden OAuth credential store — real `store()`/`retrieve()` via the official `bw` CLI as a subprocess, replacing the always-throws stub (WSJF 3.9 in Cowork's 2026-09-05 Sprint 5 handover; see the Vaultwarden pin under Infrastructure Debt for the full encryption-model finding that changed the original REST-client plan, and `docs/MAINTENANCE.md` for the one-time Organization + API key + master password setup an operator still needs to complete). shipped 2026-09-05 · [004fc9b](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/004fc9b) + [a38f5d9](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/a38f5d9)

Managed Users admin UI + magic-link landing page (WSJF 3.6 in Cowork's 2026-09-05 Sprint 5 handover) — new `ManagedUsersCard` in Settings/Config (list/create/deactivate/reactivate/invite, mirrors the Tier 1 Guest Access card) and `MagicLinkLanding` at `/auth/magic/{token}` (consumes the emailed link, stores a distinct `ManagedSession` credential, redirects to `/`) — the two pieces that shipped 2026-09-02's backend never had a UI. A real, previously-dormant privilege-escalation hole was found and closed in the same commit: `POST /api/auth/session` already accepted a ManagedSession-authenticated caller (reachable since D14's 2026-09-04 exchange endpoint, just never exercised) and would have minted a full 30-day `CabinSession` with unrestricted `ADULT_HOUSEHOLD_MEMBER` trust for that email — silently dropping VIEWER's read-only rule and the deactivate-revokes-immediately guarantee, since `CabinSessionService` has no concept of a managed user at all. Fixed by rejecting that exchange outright when the request carries `REQUEST_ATTR_MANAGED_USER_ID`; `authedFetch` always sends a managed session as its own `Authorization: ManagedSession` scheme, never upgraded. 23 new/updated backend tests (2 regression) + 8 new frontend tests. 385 backend (30 pre-existing local Docker-unavailable errors, matching every prior session on this dev machine) + 287 frontend, all green. shipped 2026-09-05 · [e64ba6b](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/e64ba6b)

Bug Fix Sprint Complete — 2026-09-05 · [8f424f6](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/8f424f6)

**1. Guest view scopes** — `GoogleAuthInterceptor` guest-token path now maps each scope to covered path prefixes; `observations_read` covers both `/api/events/telemetry-history` and `/api/events/reported-fields`. Frontend `GuestDashboard` fetches each granted scope's endpoint concurrently; "invalid link" is now reserved for genuine 401s. Insurance adjuster use case (humidity, temp, CO, air quality via `device_states` + `observations_read`) verified. 8f424f6

**2. Kidde CO false-OFFLINE** — `DeviceHealthMonitor`: CO_SENSOR-typed devices are exempt from time-based staleness (resting silence = healthy, per D13's `event_driven` reporting_mode rule); self-corrects devices already parked at OFFLINE. New `DeviceEventLookup` provides 30-min recent-telemetry cross-check for all other device types. 8f424f6

**3. Kidde CO-level entity classification** — CO-level entity had no `device_class` or unit, causing it to fall through `HomeAssistantDiscoveryService.inferType()` to the wrong DeviceType. Fixed via friendly-name fallback ("… CO Level" → CO_SENSOR). Grafana `cabin-telemetry.json`: corrected one panel description that mislabeled the combined query. Note: `co2` vocabulary and `CO2_SENSOR` are real, correctly-functioning, distinct entries — the Kidde unit has a separate co2-level HA entity (MOX sensor, continuous) that was unaffected. 8f424f6

**4. ServiceEntity.display_label (D13)** — `DeviceReportingRelationship` + `JdbcDeviceReportingRelationshipRepository`: `display_label` column; set-only-on-existing-row semantics (never fabricates or clobbers). `DeviceController`: GET/PATCH pair. New `ServiceDisplayLabelSeeder`: seeds the 7 live-verified service entities (Kitchen/Mech Room humidity+temp, Upstairs CO/Temp/Humidity). Wired into `SensorHistoryPanel` legend/table headers and `kpiTileFor` tile titles. 8f424f6

**5. Platform Info/Settings panel (admin-only)** — new `PlatformInfoService`: live-fetched HA/Z2M/Ollama/cabin-backend versions with graceful degradation; 6-row hardware catalog; AI-inference disclosure (local model, M920q, Tailscale-only). Refrigeration row corrected in follow-on commit: Liebherr fridge ("Loonie Mc Frigerton") IS paired and reporting. 8f424f6 + [53cc842](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/53cc842)

586 backend · 272 frontend tests green at commit time.

Sprint 5 Complete — 2026-09-07

WSJF \#1 — HA_TOKEN deploy-time health guard. New `HaTokenCabinHealthIndicator`/`HaTokenHomeHealthIndicator` (Spring Boot Actuator) contribute to the existing `/actuator/health` aggregate; `deploy-cabin-backend.yml`'s existing health check already fails closed on a blank `HA_TOKEN`, no new CI step needed. New explicit `HOME_HUB_DEPLOYED` flag (default false) replaces the handover's proposed blank-`HOME_HA_URL` inference, which docker-compose.m920q.yml's own default would have made unreliable. Found and fixed a real bug before it shipped: Boot's default health-status order ranks `OUT_OF_SERVICE` above `UP`, which would have made home's permanent not-yet-deployed status fail every future deploy — `management.endpoint.health.status.order` added, verified empirically via a dedicated `ApplicationContextRunner` test. 10 new tests, 409 backend tests green. Live-verified: `/actuator/health` returns `{"status":"UP"}` in production right now. shipped 2026-09-06 · [a13fb55](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/a13fb55)

WSJF \#2 — JSON-LD context extension for KB Generator ontology terms. See the WSJF Priority Order entry above and the matching Discrepancy Log pin for the two deviations (extends D1's existing context/endpoint rather than a new one; dual snake_case/camelCase term aliases for real live JSON fields). shipped 2026-09-06 · [bea74d8](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/bea74d8)

WSJF \#3 — SmartThings/Ring adapter completion. `PlatformImportController.confirm()` (previously a `NOT_IMPLEMENTED` stub) now writes a real `DeviceRegistry` entry at `DeviceLifecycleState.CANDIDATE` and marks the import record confirmed; OAuth token-refresh added to both `SmartThingsImportProvider` and `RingImportProvider` (each reading its own platform-specific fields from `OAuthCredential.extra()`, no new credential surface); Device Manager gained a three-option "Add device" flow (`PlatformImportFlow` + `PendingImportRow`). Three real deviations from the r7 handover's own spec, flagged not guessed past — see the matching Discrepancy Log pin below: (1) `confirm()` lives on the controller, not either adapter class; (2) `DeviceLifecycleState` has no `ACTIVE` value — confirm deliberately lands at `CANDIDATE`, matching the enum that actually exists; (3) `registerCandidate()`'s in-memory-only persistence for CANDIDATE state means a confirmed device won't survive a backend restart until separately ACCEPTed — a real architectural gap, flagged not fixed. Also fixed a real regression this change surfaced: `OAuthCredential.isExpired()` needed `@JsonIgnore` to avoid breaking `VaultwardenOAuthCredentialStoreTest`'s strict round-trip test, caught via full-suite run. 425 backend tests / 0 failures (33 pre-existing Docker-unavailable errors, unchanged baseline) + 317 frontend tests / 0 failures. Live-verified: `/api/platform-import/records` correctly 401s anonymous. shipped 2026-09-06 · [cd14562](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/cd14562)

Matter/Thread adapter — deferred, pending Nate confirming hardware exists at the cabin.

Nest SDM adapter — deferred, pending Nate authorizing the Works-with-Google-Home paywall spend.

------------------------------------------------------------------------

## Open Pins

⚠ Ontology Schema Discrepancy Protocol — read before assuming a D-section is fully built

Why this exists new 2026-09-05

Found while implementing D16: Cowork's own Q1 answer asserted "motion/contact/leak service entities already exist in `device_reporting_relationship` with `reporting_mode: event_driven`." Live-verified false on both counts (see log below) — not a small slip, since implementing on top of it would have silently produced nothing (no rows to tag). This is at least the second time a ratified or asserted ontology fact didn't match the actual schema (D13's `reporting_mode` property and D7's `reports_to[]` were both documented as real before either existed in code at all). A documented decision and an implemented one are not the same claim, and this doc doesn't currently distinguish them anywhere. That's the actual gap — not any one wrong fact.

Protocol — status vocabulary + escalation rule ratified 2026-09-05

The core rule now lives permanently in this doc's Axioms section ("A documented schema fact and an implemented one are not the same claim until ratified") — user's exact words on adopting it: "emphatically yes, these statuses are core to the usability and referential value of the ontology itself." The operational detail stays here, since it's the how-to, not the standing rule itself.  
  
**1. Verify before asserting, always.** A claim about the schema needs a stated verification method (live query, direct code read, a specific test) before it goes in a D-section as fact. "The ontology says so" is not itself verification of what's actually built.  
  
**2. Every schema-shaped decision gets one of four explicit statuses**, and the status travels with the fact wherever it's written (D-section prose, this log, a commit message):

- `flagged` — a real gap or contradiction found, no fix proposed yet.
- `proposed` — 2-3 concrete resolution options on the table, no side has picked one.
- `implemented — awaiting ratification` — Code (or Cowork) built something to close the gap under time pressure without a synchronous round-trip; it's live, but not yet confirmed as the agreed-on shape.
- `ratified` — both sides agree; safe to write into a D-section as settled, no longer belongs in this log.

**3. Two different kinds of gap get two different response speeds:** a *documentation drift* (a stale claim, a wrong count, a fact that's cheap to fix and doesn't change behavior — matching how the D13 CO/CO2 wording and the Refrigeration row were already handled this project) gets corrected directly, no approval needed, marked `ratified` immediately since there's nothing to disagree about. A *real unimplemented property or architectural choice* (reporting_mode's actual shape, reports_to\[\] as array-vs-computed, whether ServiceEntity should be a real class) gets `proposed`, not guessed — implementation waits for a decision, exactly like Q1's binary-expose-capture question was paused this session instead of silently building on the wrong premise.  
  
**4. No live synchronous channel exists between Code and Cowork sessions** (checked directly — ListAgents finds no other session running). The practical mechanism is this log: either side adds/updates an entry here, and the other reconciles it into the relevant D-section on their next pass. Escalate through the user in chat only when a decision is actively blocking shipped work and can't wait for an async artifact round-trip.

Discrepancy Log

`ServiceEntity.reporting_mode` — documentation concept, DeviceType-gated hardcode ratified ratified 2026-09-05

**Decision (Cowork, 2026-09-05):** Keep as a DeviceType-keyed hardcode (`DeviceHealthMonitor.isEventDriven()` CO_SENSOR check) until a second event-driven device type actually needs onboarding. `reporting_mode` in D13's property table is relabeled from "Required" to a documentation concept — it describes the semantic distinction (continuous vs. event_driven vs. polled), not a runtime column. Will become a real DB column with a Flyway migration when a second event-driven device type appears. D13's property table updated to reflect this.

`Entity.reports_to[]` — computed-singular ratified ratified 2026-09-05

**Decision (Cowork, 2026-09-05):** `DeviceReportingRelationship.reportsTo()` as a singular computed value (from measurement_type, not a stored column) is the ratified implementation. The spec's array notation was defensive overdesign — no measurement_type under the current 5-topic scheme needs dual Topic assignment, and adding a stored array solely for hypothetical future use would be something to keep in sync for no present benefit. If a future measurement_type genuinely needs two Topics, the shape can be revisited with a real migration at that point. Array notation in D7/D13/D16 prose is kept as written (it describes the concept correctly) but the implementation is explicitly singular-computed.

Motion/contact/leak binary-expose capture + `security_presence` wiring ratified 2026-09-05

**Decision (Cowork, 2026-09-05):** In D16 scope, not split. Scope: MOTION_SENSOR / CONTACT_SENSOR / WATER_LEAK_SENSOR → `security_presence`, DeviceType-keyed second `topicFor()` overload.  
  
**Shipped (Code, 3a9f9e1):** Binary-expose capture extended into `Zigbee2MqttAdapter.extractVendorReportedFields()`; `security_presence` wired via a DeviceType-keyed overload of `topicFor()` — implementation tightened to match Cowork's artifact revision. 374 backend tests green.  
  
**Ratified (Cowork, 2026-09-05):** DeviceType-keyed `topicFor()` overload shape and scope confirmed as the agreed-on design.

D15 Area display rule — pipe shipped, admin-curated not adapter-derived ratified (softened) 2026-09-05, pipe shipped 2026-09-05

**Decision (Cowork, 2026-09-05):** Rule softened from "non-negotiable, always show" to "show Area when known, omit gracefully when null." The end-to-end Area pipe (adapter writes it → DB column → main `/api/devices` response → UI) is a Sprint 5 prerequisite tracked separately. D15's UI display rules updated accordingly.  
  
**Shipped (Code, 2026-09-05, [e53e481](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/e53e481)):** read + write path both built and live-verified end-to-end. **Real deviation from the original "adapter writes it" framing, flagged rather than guessed past:** Z2M's actual `bridge/devices` payload has no area/location field to write from, and its `friendly_name` is the same string that already becomes the device's `entity_id` — an adapter-side heuristic parsing area out of it would be exactly the "fabricate area from entity_id" pattern this doc's own hard rule forbids elsewhere. The admin PATCH (`PATCH /api/devices/{id}/area`) is the only write path shipped.  
  
**Product decision (Cowork, 2026-09-06):** Admin PATCH is the permanent write path. Z2M's actual `bridge/devices` payload carries no area/location field — confirmed directly against the live payload. A heuristic parsing area from `entity_id` would be the exact "fabricate area from entity_id" anti-pattern this document's own hard rule forbids. The `PATCH /api/devices/{id}/area` write path is correct, intentional, and final. This pin is fully closed.

D15 voltage/current scope — fix at capture, POWER_METER only ratified 2026-09-05

**Decision (Cowork, 2026-09-05):** Fix at capture. `voltage`/`current` energy topic assignment scoped to `DeviceType.POWER_METER` only; all other device types resolve to `reports_to: []`.  
  
**Shipped (Code, 3a9f9e1):** Live regression fixed — door contact sensors' battery voltage no longer tagged `reportsTo: "energy"`; real power meters' voltage still correctly does.  
  
**Ratified (Cowork, 2026-09-05):** Device-context injection point and POWER_METER-only scope confirmed as the agreed-on shape.

`Device.device_class` / `user_provided_name` / `device_name_from_system` — accepted deviation ratified 2026-09-05

**Decision (Cowork, 2026-09-05):** Code's deviation is accepted. `DeviceType` already provides the categorization role `device_class` would add; Z2M's `friendly_name`, already stored as `device.name`, already is the user-editable identity — so the `user_provided_name`/`device_name_from_system` split has no concrete case where it would change behavior today. These three properties are removed from the "owed" list; they will be revisited only when a concrete situation (a second identity source that conflicts with Z2M's name, or a device type whose categorization DeviceType can't represent) actually materializes. D15's new entity taxonomy table retains them as a specification reference — the correct architecture if the split is ever needed — but they are not a pending implementation gap.

Optimization Opportunities — POWER_DRAW_ANOMALY replaces ENERGY_IDLE; COMFORT_DELTA deferred ratified 2026-09-06

**Found while shipping Sprint 5's WSJF ≈4.4 item (Cowork's 2026-09-05 r5 handover, "START HERE"), before writing any code, not guessed past:** the handover's two starter opportunity types don't hold up against the real device inventory, verified via direct research rather than assumed either way.  
  
**COMFORT_DELTA (HVAC setpoint vs. ambient) — deferred outright:** zero real thermostats exist anywhere in this codebase. Both `THERMOSTAT` descriptors in `DeviceRegistry` are disabled, home-location, pending future hardware — this would have shipped as dead code with nothing to ever trigger it. Deferred alongside Matter/Thread and Nest SDM, same treatment.  
  
**ENERGY_IDLE ("power draw during unoccupied hours = waste") — replaced, two disqualifying problems, either one alone would be enough:** (1) "unoccupied hours" has no historical, queryable signal anywhere — `PresenceService`/`PresenceSignalRegistry` are current-only and never persisted, so there is no way to ask "was anyone home at time T" for any past T. (2) The only two real, live `POWER_METER` devices are `zigbee_heater_mech_room` (the mechanical-room **freeze-prevention heater**) and `zigbee_smart_switch_breaker_box`. The heater is *supposed* to draw power while the cabin is unoccupied in cold weather — that is exactly its job. Flagging that as "wasted energy" in a cabin with a documented freeze/flood history (the active insurance claim this project already tracks) would have been actively unsafe messaging, not a nitpick.  
  
**Shipped (Code, 2026-09-06, [3a105d5](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/3a105d5)):** `POWER_DRAW_ANOMALY` — self-relative (a device drawing power continuously past its own recent pattern, detected by an hourly `@Scheduled` job querying `cabin_event` history via two new `CabinEventService` primitives; never compared against an occupancy judgment) and never asserts "this is waste," only "worth a look" — true and useful for every device type, including the heater itself (a stuck contactor or sensor fault keeping it on unnecessarily is exactly the kind of thing this should surface). New `optimization_opportunity` table (open/acknowledged/resolved, admin-driven only — the job creates or refreshes a row but never resolves one, so an admin's decision is never silently overwritten), `GET`/`PATCH /api/opportunities` (ADMINISTRATOR-only on every method, gated in `WebConfig`), and a new card in the existing Rules & Alerts sidebar rather than a new nav tab — avoids nav-rail bloat and confusion with the pre-existing Tech ID Service "Opportunities" tab (externally-sourced findings, a different data source and lifecycle entirely). 19 new backend tests (store/job/controller) + 5 new `CabinEventService` tests + 12 new frontend tests; real `mvn test` against Testcontainers with actual Docker on the M920q CI runner confirmed all green, not just compiled locally.  
  
**Ratification (Cowork, 2026-09-06):** Both substitutions ratified. `POWER_DRAW_ANOMALY` is the correct rule given the real hardware: no historical occupancy signal exists, and "idle waste" framing on a freeze-prevention heater would have been actively unsafe in a cabin with a documented freeze/flood history. The self-relative anomaly approach is a strictly better rule regardless of device type — it surfaces a stuck contactor on the heater as readily as unnecessary draw on the breaker-box switch, without requiring occupancy data that doesn't exist. COMFORT_DELTA deferred pending real thermostat hardware — not a gap, a correct call. This pin is fully closed.

Family Hub presence contract — separate endpoint, not a reshape; binary confidence; vanilla JS architecture ratified 2026-09-06

**Found while shipping Sprint 4's remaining WSJF \#1 (Cowork's r6 handover, "START HERE"), before writing any code, not guessed past:** two places the handover's spec didn't hold up against the real codebase.  
  
**"React front-end" framing — factually wrong, not a nitpick:** the handover asked for a `usePresenceContract` hook and a `PresenceBadge` component. `family-hub/family-hub.html` is vanilla JS with no build step (confirmed directly: no React import, no JSX, no hooks anywhere in the file; `family-hub/package.json`'s own description says "static, no build step") — CLAUDE.md's existing description was correct, the handover's was not. Shipped instead as a plain function pair, `refreshPresenceBadge()`/`renderPresenceBadge()`, mirroring this file's own pre-existing `refreshCabinActivity()`/`renderCabinActivityWidget()` pattern exactly (same state-machine-into-a-render-function shape, same hand-built `Authorization: Bearer` header every other authenticated call in this file already uses — there's no `authFetch`/`authedFetch` wrapper in this file at all).  
  
**`GET /api/presence/contract` is a new, separate endpoint — the handover asked to "confirm or extend" the existing `GET /api/presence` in place:** that endpoint's real shape (`profile`/`options`/`autoDerived`/`signals[]`, the latter including a real `personId` like `"nate"`) is what cabin-ui's own `PresenceToggle` picker and `usePresence` hook already consume live. Reshaping it to the handover's six-field contract in place would have been a real regression to a shipped, working feature, not a refinement — so the contract ships as an additive sibling endpoint instead, both covered by the same existing `/api/presence/**` WebConfig gate.  
  
**Confidence is binary (1.0/0.0), not the spec's implied continuous 0–1 score:** the two real presence signals this instance has — a WiFi ARP check for `cabin/presence/*`, an HA Companion App GPS zone crossing for `home/presence/*` (both confirmed directly against `docs/ontology.yaml`'s `automation_cabin_security_publish_nate_presence_from_phone` and `automation_home_presence_publish_nate_presence_from_phone_gps` entries) — are themselves binary detections with no fractional confidence of their own. Synthesizing a fake fractional value would fabricate precision nothing upstream actually has. A manually-set profile (`PresenceService.set()`, the cabin-ui toolbar override) always resolves to `unknown` in this contract specifically: no timestamp exists to check freshness/expiry against, and the handover's own "no new persistence" constraint rules out adding one just to support this case.  
  
**Shipped (Code, 2026-09-06, [fa012ed](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/fa012ed) + [6d9ef25](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/6d9ef25)):** `PresenceContractV1` (new file, `presence/` package) is a point-in-time projection over `PresenceSignalRegistry`'s live signals — state home/away/unknown, a 30-min freshness/expiry window, coarse `sources` (`wifi_presence` / `phone_gps`, mapped from each signal's own `location` field, never a person id). Family Hub's badge polls every 5 minutes, flips to unknown exactly at `expires_at` via a local timer (no extra network call), and treats an unrecognized `policy_version` as unknown with a console warning. 11 new backend unit tests + 8 new Playwright checks in `family-hub/test/run.js` (81 total, 0 failed) — the real Playwright suite caught one genuine bug before it shipped further: the badge's hide/show used the `hidden` attribute, silently defeated by `.glass-card`'s own `display:flex` rule (author CSS always outranks the UA `[hidden]` default regardless of specificity), fixed to this file's own established `style.display` idiom in a same-day follow-up commit. Live-verified: `/api/presence/contract` 401s anonymous, and the badge correctly stays hidden (not stuck showing default text) for a real signed-out visitor at `hub.unicornpingpong.com`.  
  
**Open question for Cowork:** is a separate `/contract` sub-path the right long-term shape, or should `GET /api/presence`'s own response eventually be versioned/content-negotiated instead of growing a second endpoint? No urgency either way — both endpoints are additive and nothing currently depends on unifying them — but flagging so this doesn't silently calcify as two endpoints by default.  
  
**Ratification (Cowork, 2026-09-06):** All three deviations ratified. (1) **Vanilla JS architecture**: CLAUDE.md had this right; the handover's React/hook/component framing was wrong. The plain function pair (`refreshPresenceBadge()`/`renderPresenceBadge()`) mirroring the file's own existing pattern is correct and consistent. (2) **Separate `/contract` endpoint**: the right call. `GET /api/presence`'s real shape serves cabin-ui's live PresenceToggle; reshaping it would have been a regression, not a refinement. The endpoint-shape question — separate sub-path vs. eventual versioning of `/api/presence` directly — is an open architectural note carried forward as low-urgency: both endpoints are additive today, nothing depends on unifying them, and the decision can wait for a concrete pressure that makes one shape clearly better than the other. (3) **Binary confidence**: correct — the underlying signals (WiFi ARP, GPS zone crossing) have no fractional confidence to report; fabricating one would invent precision the data doesn't have. This pin is fully closed.

HA_TOKEN health guard — no new CI step; HOME_HUB_DEPLOYED flag instead of blank-URL inference ratified 2026-09-07

**Found while shipping Sprint 5 WSJF \#1 (Cowork's r7 handover, "START HERE"), before writing any code, not guessed past:** two places the handover's spec didn't hold up against the real deploy pipeline and compose config.  
  
**No new CI step needed:** the handover asked for a new post-deploy step to GET `/actuator/health` with `show-details: always` via a local call. `deploy-cabin-backend.yml`'s existing health check already does `curl -sf .../actuator/health | grep -q '"status":"UP"'` — Spring Boot's aggregate `status` field and its HTTP-code mapping reflect every registered `HealthIndicator`'s contribution regardless of `show-details` (that setting only governs whether the `details` map is rendered, confirmed directly against this app's own D14-era comment on why `show-details: never` was chosen). A blank `HA_TOKEN` flips the aggregate to `DOWN` and the existing check already fails on that, no new step or detail-exposure mechanism required — which also means `show-details: never` (the 2026-09-01 fix for a real public-info leak) never had to be touched.  
  
**`HOME_HA_URL` blank isn't a usable "not deployed yet" signal, as the handover assumed:** `docker-compose.m920q.yml` sets `HOME_HA_URL: ${HOME_HA_URL:-http://home-hub:8123}`, so the container-side env var is never actually blank — it always resolves to that default, which is also the real intended hostname once home ships (per CLAUDE.md's own Tailscale hostname table). A blank-URL check would either never fire or misfire once home is genuinely live and still using that hostname. Added an explicit `HOME_HUB_DEPLOYED` flag instead (default false, operator-set once real) — `infra/.env.m920q.example` and `docker-compose.m920q.yml`'s `cabin-backend` environment block (an explicit allowlist, not an `.env` passthrough — same lesson as this project's own Vaultwarden-wiring history).  
  
**Real bug caught before it shipped, not by the handover's spec:** Spring Boot's default health-status order ranks `OUT_OF_SERVICE` above `UP` in the aggregate. Home's own indicator permanently reports `OUT_OF_SERVICE` today (home hub genuinely isn't deployed) — left at the default order, that alone would have dragged every future deploy's health check to non-`UP` forever, rolling back good releases. Added `management.endpoint.health.status.order: down,up,out-of-service,unknown`, verified empirically (not just from documentation) with a dedicated `ApplicationContextRunner` test that reproduces the failure with the override removed, then confirms the fix.  
  
**Shipped (Code, 2026-09-06, [a13fb55](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/a13fb55)):** `HaTokenCabinHealthIndicator`/`HaTokenHomeHealthIndicator`, 10 new tests, 409 backend tests green. Live-verified: `https://api.unicornpingpong.com/actuator/health` returns `{"status":"UP"}` / HTTP 200 right now, confirming both indicators are live and the status-order fix correctly keeps `UP` despite home being `OUT_OF_SERVICE`. A separate, unrelated `deploy-production-stack.yml` run failed on this same push — the already-tracked `.bak`-file dirty-worktree blocker (Infrastructure Debt pin below), not caused by this change.  
  
**Ratification (Cowork, 2026-09-07):** All three deviations ratified. (1) **No new CI step:** correct — the existing `curl -sf .../actuator/health | grep -q '"status":"UP"'` already fails closed on a bad indicator; adding a second step would have been redundant and would have required exposing `show-details` unnecessarily. (2) **`HOME_HUB_DEPLOYED` flag:** correct — blank-URL inference was never viable given compose's own default-value resolution; an explicit boolean is the right design and matches the pattern this project uses elsewhere for "not yet deployed" gating. (3) **Spring Boot status-order fix:** good catch — an `OUT_OF_SERVICE` home indicator permanently dragging the aggregate below `UP` would have silently rolled back every good future deploy with no visible cause; empirical verification via `ApplicationContextRunner` rather than documentation trust is the right bar for a Spring Boot default-behavior assumption. This pin is fully closed.

JSON-LD context — extends D1's existing endpoint, doesn't create a new one; dual-cased term aliases ratified 2026-09-07

**Found while shipping Sprint 5 WSJF \#2 (Cowork's r7 handover), before writing any code, not guessed past:** D1's JSON-LD identity work already exists and is live — `JsonLdController`/`JsonLdService`/`cabin-context.jsonld`, shipped "Sprint 2" per `docs/ontology/SPRINT-STATUS.md` ("Shipped, verified live"), served at `GET /api/context/cabin-context.jsonld` under the `cabin:` IRI base `https://cabin.unicornpingpong.com/entity/`. The handover's ask for a new `cabin-ontology.jsonld` document at a new `GET /api/ontology/context` endpoint, under a different proposed base (`https://unicornpingpong.com/ontology/v1/`), would have fragmented the vocabulary space this project already made real and dereferenceable, not extended it — especially since `cabin:{entity_id}` IRIs are D1's whole point.  
  
**Extended the existing file/endpoint instead** with every term the handover named: `KnowledgeNode`, `KnowledgeChunkType`, `ServiceEntity`, `DeviceType`, `HouseholdRole`, `measurement_type`, `reports_to`, `derived_from`, `capabilities`, `reporting_mode`, `display_label`, `policy_version` — reusing established vocabularies per the handover's own instruction where one fits exactly (`prov:wasDerivedFrom`, `ssn-system:hasSystemCapability`, `schema:schemaVersion`, `sosa:observedProperty`), coining `cabin:`-prefixed terms only where none does.  
  
**Dual snake_case/camelCase terms where the real live JSON field differs from the ontology docs' own snake_case naming:** `measurementType`/`reportsTo`/`displayLabel` are real fields (confirmed on `DeviceReportingRelationship` and `DeviceController.ReportingRelationshipView`), added alongside their snake_case documentation-facing counterparts so the same context can process real API responses, not just serve as prose-adjacent reference. Deliberately did NOT alias `derived_from` to `DeviceReportingRelationship.deviceId` — that field name means "this device's own identity" almost everywhere else in the API, so a blanket alias would be wrong more often than right.  
  
**Shipped (Code, 2026-09-06, [bea74d8](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/bea74d8)):** `GET /api/kb/nodes` now sends a `Link: </api/context/cabin-context.jsonld>; rel="http://www.w3.org/ns/json-ld#context"; type="application/ld+json"` header per the handover's own instruction not to embed the context inline. 1 new backend test (real `ObjectMapper` parse confirming every required term resolves) + 1 new Link-header test + 3 fixed call sites for the now-`ResponseEntity`-wrapped `nodes()` method. 410 backend tests total, 0 failures.  
  
**Also found in passing, not touched:** `docs/ontology/DECISIONS.md` already carries an explicit "no longer source of truth, see the web artifact" banner (added 2026-09-04) — the file-based ontology docs and this live artifact are NOT in silent conflict, someone already reconciled this. `docs/ontology/SPRINT-STATUS.md` lacks the same banner but reads clearly as a historical Sprint 0-2 record, not actively misleading.  
  
**Ratification (Cowork, 2026-09-07):** All three deviations ratified. (1) **Extending existing endpoint:** correct — creating a new document at a different IRI base would have fragmented the vocabulary space that `cabin:{entity_id}` IRIs already anchored; D1's whole point is a single, coherent, dereferenceable identity scheme. (2) **Dual camelCase/snake_case aliases:** correct — a context that can only process documentation-facing snake_case terms but not the real API's camelCase fields isn't actually usable against live responses; the dual aliases close that gap without changing the live API shape. The `derived_from`/`deviceId` non-alias is also correct: `deviceId`'s meaning is too overloaded in this API to safely alias globally. (3) **Context split open question:** carried as a low-urgency architectural note. No action now — the file is still small and internally coherent, and splitting it before a consumer requires the split creates a maintenance burden for no immediate benefit. The right trigger is a second consumer that genuinely needs a context scoped to only a subset of the vocabulary. This pin is fully closed.

SmartThings/Ring `confirm()` — no ACTIVE lifecycle state exists; CANDIDATE-only, restart-durability gap, no provenance-tag column ratified 2026-09-07

**Found while shipping Sprint 5 WSJF \#3 (Cowork's r7 handover), before writing any code, not guessed past:** three places the handover's spec didn't hold up against the real codebase.  
  
**`confirm()` doesn't live where the handover assumed:** the handover described wiring `confirm()` onto the SmartThings/Ring adapter classes themselves. The real stub was always on `PlatformImportController.confirm()` — `SmartThingsImportProvider`/`RingImportProvider` only implement `PlatformImportProvider`'s `platform()`/`listDevices()` and have no `confirm`-shaped method to wire at all.  
  
**`DeviceLifecycleState` has no `ACTIVE` value, contradicting the handover's repeated "set lifecycle to ACTIVE via PATCH" language:** the real enum is `CANDIDATE, AVAILABLE, ASSIGNED, DEFERRED, IGNORED` (confirmed directly against the enum and its own `isInScope()`/`allowsActiveUse()` predicate methods), and the real endpoint is `POST /api/devices/{id}/lifecycle` with an action name in the body (e.g. `{"action":"ACCEPT"}`), not a PATCH to a target state — both already built, no new endpoint needed. `confirm()` deliberately registers the device at `CANDIDATE` via `DeviceRegistry.registerCandidate()` and stops there; promoting it to active use is the existing, unchanged Accept action from Device Manager's own See → Candidates view.  
  
**Real, unfixed architectural gap surfaced by this design, not papered over:** `registerCandidate()` is in-memory-only for CANDIDATE state — nothing persists it to Postgres until a later `applyLifecycleAction()` call. Platform-imported devices have no ongoing rediscovery loop (unlike Z2M/HA's continuous re-announce), so a confirmed-but-not-yet-Accepted device will silently vanish from the registry on a backend restart. Flagged here rather than fixed — closing it means deciding whether to persist CANDIDATE rows directly or add a scheduled re-sync job against `platform_import_record`, a real architectural call, not a quick patch.  
  
**No DB column exists for D10's "provenance tag: `imported:platform_name`":** `DeviceMetadata`/`DeviceRepository.upsert()` has no matching field, and `upsert()` itself is a no-op until a real `device` row exists — which CANDIDATE state doesn't create. Passed `importedFrom`/`vendor` as a runtime `DeviceStatus.attributes` entry via `registerCandidate()`'s `discoveryAttributes` map instead of inventing a schema change; this is a display-layer stand-in, not the persisted provenance tag D10 describes.  
  
**Shipped (Code, 2026-09-06, [cd14562](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/cd14562)):** `PlatformImportController.confirm()` real implementation (admin gate, field validation, 404/409 conflict handling, `DeviceRegistry.registerCandidate()` + `PlatformImportRecordRepository.markConfirmed()`); OAuth refresh for both adapters via `OAuthCredential.extra()`; three-option Device Manager Add flow. 15 new/updated controller tests + 3 refresh-fixture tests per adapter + 3 `OAuthCredential.isExpired()` tests. 425 backend / 317 frontend tests, 0 failures.  
  
**Ratification (Cowork, 2026-09-07):** All three deviations ratified. (1) **`confirm()` on the controller:** correct — the handover had the location wrong; the adapter interface only exposes `platform()`/`listDevices()`, and confirmation is a controller-level orchestration concern, not a per-provider concern. (2) **No ACTIVE state, CANDIDATE-only:** correct — the existing Accept action (`POST /api/devices/{id}/lifecycle` + `{"action":"ACCEPT"}`) is the right promotion path; inventing a new PATCH-to-ACTIVE would have duplicated an existing lifecycle mechanism. Landing at CANDIDATE and letting the admin drive acceptance is the right design for a platform-imported device that hasn't been reviewed yet. (3) **Restart-durability gap + missing provenance-tag column — open question answered:** one WSJF item, not two. Both gaps share the same root cause (DeviceRegistry doesn't persist early lifecycle states) and the same fix path (decide whether CANDIDATE rows go directly to Postgres or get reconstructed via a scheduled re-sync against `platform_import_record`). That architectural call should be made consciously before the first real household device comes through the SmartThings/Ring flow — splitting the gaps would force two separate schema decisions that are really one. Priority: moderate — no urgency today (no production platform-imported devices exist to be lost on a restart), but must be resolved before the pipeline sees real household use. Schedule as a single WSJF item: "CANDIDATE persistence + D10 provenance tag." This pin is fully closed.  
  
**Shipped (Code, 2026-09-08, [PR \#46](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/46)):** went with direct-to-Postgres persistence over the scheduled-re-sync alternative -- the re-sync option would depend on each platform's live OAuth API, which can't run today anyway since the Vaultwarden one-time operator setup above is still pending. New `DeviceRegistry.registerPersistentCandidate()` persists through the existing `DeviceLifecycleStore`/extraAttributes JSONB plumbing (the same mechanism "room" already established) instead of a new column or subsystem; `PlatformImportController.confirm()` now calls it instead of the in-memory-only `registerCandidate()`. Closes both halves: the CANDIDATE state survives a restart, and `importedFrom` now rides that same durable slot instead of being an ephemeral runtime attribute. 4 new tests (3 DeviceRegistry + 1 PlatformImportController) proving restart-durability and provenance-tag survival via the existing shared-store test pattern; full backend suite 714 tests, 0 failures. Not yet re-ratified by Cowork.

D17 to D21 now have standalone decision files, which are their canonical home (W-115, 2026-12-17). Their text was moved out of this Open Pins section unchanged:

- [D17](D17-place-room-graph-edge-and-product-lineage-tier.md): place/room graph edge; `data_class: product` lineage tier.
- [D18](D18-camera-derived-media-entity-naming.md): camera-derived media entity naming and download/access-log provenance.
- [D19](D19-local-telemetry-backup-log-shipping.md): local telemetry backup / log-shipping for the `cabin_event` hot tier.
- [D20](D20-live-mqtt-tile-read-only-sse-relay.md): live MQTT tile, read-only SSE relay.
- [D21](D21-device-self-discovery-keyless-web-search.md): device self-discovery lookup, keyless web search.


Cross-session reconciliation, 2026-09-13 -- Home LAN discovery closed, compose-profile question predates this thread, two WSJF backlogs cross-linked documentation drift, corrected 2026-09-13

**Found while reconciling the session that produced D17 against everything that shipped after it** (the Home network-scan-agent, the 2026-09-13 Zigbee mesh outage, D18/D19/D20) -- three items worth closing the loop on explicitly rather than leaving as stale implications in this repo's own docs.  
  
**1. Home LAN device discovery -- closed, not open.** The D17-proposing session's own manual ARP/port-scan audit flagged one device (`192.168.1.119`) as needing physical identification by Nate. That approach is now fully superseded: the shipped `network-scan-agent` (mDNS-based, phone-side -- `MqttBridgeService.handleNetworkScanResult()`, live-verified 2026-09-12) found 6 real devices on Home's actual WiFi and registered them as candidates automatically. No manual-identification action remains open.  
  
**2. The "full-stack vs. collector-hub" architecture question was never actually open -- it predates this artifact's D17 entry by over a month.** The D17-proposing session flagged `locations/home/docker-compose.yml`'s "Full Stack" design as an unresolved ambiguity worth a WSJF score. Direct read of `ROADMAP.md` and `docs/HANDOFF_2026-08-08_codex-fork.md` shows Nate decided this 2026-08-08, in his own words: "I need something at home to be up all the time, get devices online, and then to the 920q in my instance" -- collector-hub, not a full independent peer, decided before that file's own header was ever written. The real, still-open item is narrower and cheaper: the file itself is stale config contradicting a month-old decision, and now further contradicted by what's actually live (the Termux Zigbee bridge + network-scan-agent, both routing to `cabin-backend`). Needs a deprecation banner or removal, not a new architecture decision -- there is no decision left to make here.  
  
**3. Two independently-scored WSJF backlogs, cross-linked for the first time.** This artifact's own D-decisions/WSJF Priority Order (reviewed by Cowork) and `docs/ai-assistant/wsjf-backlog.md`'s C1-C4 (the Ollama `llama3.2:3b` corpus/RAG/Tiny-Helpdesk track, reviewed by Codex) have run in parallel with no cross-reference until now. Concretely: this session's home-collector corpus additions (`home-collector-evidence.md`, eval seed `CC-01`, the `home_collector_termux` context-fixtures category, all added 2026-09-10/11) and D17's own `knowledge_node`/`knowledge_chunk_type`/`data_class: product` ontology entries landed after Codex's 2026-09-07 baseline and aren't yet folded into C1's next re-baseline scope or C2's coverage manifest. Recorded as `docs/ai-assistant/wsjf-backlog.md`'s new DEP09 and `docs/ai-assistant/corpus/coverage.md`'s new G11 -- no implementation authorized by either, awareness only. `README.md`'s doc index now lists both backlogs side by side.  
  
No code changed. `docs/DEFINITION_OF_DONE.md`'s Next Session Open Items and "Last full session close-out" footer updated to match all three findings -- see commit [b876ecd](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/b876ecd).

⚠ Urgent — Security & Authorization

BLINK_MOTION_WEBHOOK_API_KEY — rotated and live-verified resolved 2026-09-05

Exposed in a Code session transcript; this WSJF item (Safety 9 / Usability 2 / Extensibility 1 / Time Sensitivity 10, CoD 31, Complexity 1 → WSJF 31.0) called for immediate rotation. Note: the WSJF item's original phrasing ("generate new key in Blink console") was factually wrong — direct code read (`BlinkMotionWebhookController.java`, `docs/MAINTENANCE.md`) confirmed this is a locally self-issued shared secret (plain string-equality check against `cabin.blinkMotionWebhook.apiKey`), not a Blink-cloud-API-issued credential. Corrected before executing.  
  
New 64-hex-char value generated (`secrets.token_hex(32)`), written into `BLINK_MOTION_WEBHOOK_API_KEY` at the real deploy-path `.env` (`/home/nate/FaceoftheCabin/cabin-orchestration-platform/infra/.env`) and into `vault_blink_motion_webhook_api_key` in `ansible/group_vars/cabin/vault.yml` — same sitting, matching the discipline already established for the `HA_TOKEN` pin above, so this can't silently regress to blank on a future Ansible re-template. Automated write attempts were classifier-blocked twice; Nate applied the exact values manually via `nano`/`ansible-vault edit`, verified end-to-end by byte-length at each step (never by printing the raw secret). `cabin-backend` restarted.  
  
**Live-verified via a real functional call, not just "requires auth now":** `POST /api/webhooks/blink-motion?camera=driveway` with the old key → `401`; with the new key → `200`, `{"camera":"driveway","ok":true}`, correctly triggering the driveway camera's liveview exactly like a real motion event would (a real, harmless, idempotent side effect per that controller's own documented guarantee).  
  
**Moot as of 2026-09-06:** the concern raised here (a stale MacroDroid automation still holding the old key) no longer applies — MacroDroid is fully uninstalled, not just superseded as primary path, and the live HA automation (see the MacroDroid replacement pin below) never depended on this key at all. Nothing left holding the old value anywhere.  
  
**Separate incident, found and fixed 2026-09-03:** this same key was never wired into `ansible/roles/secrets/templates/env.j2` at all — a live, real value existed only in a hand-edited `.env`, so a routine Ansible re-template (unrelated, for a new Resend key) silently dropped it, breaking the phone motion-notification webhook with no loud error (degrades to `503`, not a crash). Restored from an old backup at the time; now properly wired through the vault, and this rotation confirms that fix held.

API exposure — remediated resolved 2026-09-01

Live audit 2026-08-31 confirmed: `/api/devices`, `/api/alerts/active`, `/api/events`, and `/actuator/health` were all returning HTTP 200 with no auth. **All resolved:** `/api/alerts/**` and `/api/events/**` gated in `WebConfig.java` — committed ([1dd69ac](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/1dd69ac), [76bcdb9](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/76bcdb9)). `App.jsx` and `family-hub.html` updated with `authFetch()` — committed ([8198331](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/8198331)). `/api/devices` — now gated via D12 (Sprint 3). `/actuator/health` — `show-details: never` in `application.yml`; nothing exposed to any caller (stronger than `when-authorized`, which would not have evaluated without a Spring Security Principal).

actorId client-supplied field — investigated, not a gap resolved 2026-09-01

Direct code read (`GoogleAuthInterceptor.java`'s own doc comment, the four family-feature controllers) confirmed this is deliberate: any signed-in family member can attribute a chore/schedule/holiday action to any household member, matching `family-hub.html`'s own actor picker — authentication and attribution are intentionally separate concerns here. Forcing server-derived attribution would be a product regression (a parent could no longer log a chore for a child), not a security fix. Left unchanged.

Infrastructure Debt

Production stack .bak-file deploy blocker resolved 2026-09-03

Both stale files (`infra/.env.bak-20260821-174405`, diffed and confirmed to have no unique value left; `infra/grafana/provisioning/datasources/timescale.yml.bak-20260825-094334`, diffed and confirmed to differ only by one now-superseded line) removed from the M920q checkout. Same investigation also found the device-smoke-test step had been silently regressed to always-401 since Sprint 3's `/api/devices` auth gate shipped (2026-09-01) — invisible only because the .bak blocker always failed first. Fixed by switching detection to an auth-free `docker logs` grep for `Zigbee2MqttAdapter`'s own discovery log line ([d7a84be](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/d7a84be)). **Live-verified:** the next production-stack deploy run ([33716422993](https://github.com/ImpressiveLLC/FaceoftheCabin/actions/runs/33716422993), triggered by the merge that landed both fixes) completed successfully — every container recreated and started, job green, no rollback.

Same .bak-file deploy blocker recurred with new files — actively blocking `deploy-production-stack.yml` right now open

Found 2026-09-05 while verifying this session's own pushes: [run 33990795670](https://github.com/ImpressiveLLC/FaceoftheCabin/actions/runs/33990795670) failed at the exact same fail-closed dirty-worktree preflight the resolved pin above already fixed once (2026-09-03) — except this time the untracked files are `ansible/group_vars/cabin/vault.yml.bak-20260905T055529Z` and `cabin-orchestration-platform/infra/.env.bak-20260905T055312Z`, sitting in the M920q's own deploy clone at `/home/nate/FaceoftheCabin`. Timestamps (~2 minutes apart, early 2026-09-05 UTC) match the shape of a routine `ansible-playbook ... --tags secrets` re-template (each edit backs up both files first) — possibly the monthly `rotate-secrets.yml` cron mentioned in `docs/MAINTENANCE.md`'s CI/CD section, though not confirmed. Not something this session caused or can fix directly — no SSH access to the M920q from this environment, and the preflight is correctly refusing to auto-discard them (its own comment explains why: a prior version of this exact situation destroyed a real, legitimate, not-yet-committed vault edit with zero warning). **Needs Nate directly:** SSH to the M920q, inspect both files (diff against the current tracked versions the same way the 2026-09-03 fix did), and either delete them if genuinely stale or commit the vault change if it's real and not yet captured. `cabin-orchestration-platform/infra/.env.bak-*` in particular is a live secrets-hygiene concern sitting as an untracked file in a git working tree — worth deleting promptly regardless of whether it's stale, not just leaving it until the next deploy attempt. Confirmed this does *not* block `deploy-cabin-backend.yml` or `deploy-family-hub.yml` (this session's own WSJF \#2/#3 pushes deployed successfully through both) — it's specific to the production-stack pipeline's own preflight script.

Intermittent external-registry timeouts on the M920q's own network -- npm side mitigated, Docker Hub side needs prompt attention recommend resolving ASAP -- no clean quick-fix found for the remaining half

**Found live, 2026-09-14 (Code), two real production deploy failures in one evening, back-to-back, on a pipeline (`deploy-family-hub.yml`) that had otherwise run 10+ consecutive clean successes before that -- checked directly against real run history, not assumed:** a Docker Hub manifest-fetch timeout pulling `node:20-alpine` (`net/http: timeout awaiting response headers`), then on the very next push an npm-registry timeout during `npm install` (exit 146, "npm error network").  
  
**Investigated for a root cause, not just patched blind:** checked DNS resolution (instant, correct, both registries) and live connectivity (`curl` over both IPv6 and IPv4 directly to `registry-1.docker.io`) from the M920q itself -- both clean, fast, no errors, at the time of checking. No `/etc/docker/daemon.json` override, nothing configuration-side that stands out. This reads as genuine transient network flakiness (packet loss, brief upstream congestion, a DNS/connection race) rather than a reproducible bug this session could pin down further -- the connectivity is fine right now, which is exactly why there's no clean quick-fix to point at for the Docker Hub half specifically.  
  
**Partial fix shipped (Code, 2026-09-14, [PR \#69](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/69)):** npm retry flags (`--fetch-retries`/`--fetch-retry-mintimeout`/`--fetch-retry-maxtimeout`) added to cabin-ui's Dockerfile -- a standard, low-risk mitigation directly targeting the npm-registry half of what actually failed tonight.  
  
**Not fixed, and no clean quick-fix identified:** the Docker Hub base-image pull has no equivalent simple retry knob at the Dockerfile/BuildKit level the way npm's CLI flags provide -- a real fix would mean either a registry mirror/pull-through cache configured at the Docker daemon level on the M920q (infra, not source), or accepting occasional deploy re-runs as the cost of a residential-grade connection. **Recommending this get resolved promptly if it recurs** rather than left as a one-off shrug: two failures in one evening on an otherwise rock-solid pipeline is worth someone with M920q access watching for a pattern over the next few days -- if it keeps happening, a local Docker registry mirror (e.g. pointing at a \`registry-mirrors\` config, or a self-hosted pull-through cache) is the real fix, not more retry flags.

Sprint 0 benchmark gaps measured 2026-09-08

**Found while picking up the next ontology WSJF item:** Sprint 1's card already checked off "Close Sprint 0 benchmark gaps" (2026-08-30), but no actual numbers existed anywhere in this doc -- exactly the "ratified-sounding claim turns out unmeasured" pattern this doc's own Axioms entry warns about. Measured live against the real M920q Ollama container rather than left unverified.  
  
**Measured (Code, 2026-09-08, live on M920q, ollama/ollama:latest v0.33.2, model `llama3.2:3b`, digest `a80c4f17acd5`, Q4_K_M quantization, 2.0GB on disk):**

- **Cold start** (model not resident, confirmed via `ollama ps` showing empty first): `total_duration` 10.06s = `load_duration` 4.61s + `prompt_eval_duration` 1.67s (34 tokens, ~20 tok/s) + `eval_duration` 3.78s (42 tokens, ~11 tok/s generation).
- **Warm** (same prompt, model already resident): `total_duration` 3.38s -- `load_duration` ~0ms, `prompt_eval_duration` 0.077s (34 tokens, ~443 tok/s), `eval_duration` 3.30s (40 tokens, ~12 tok/s generation). Cold-start penalty is almost entirely `load_duration` (~4.6s to bring the 2GB quantized model off disk) plus a slower first prompt-eval pass, not generation speed itself -- generation throughput (~11-12 tok/s) is stable cold vs. warm.
- **Memory under load:** ~2.44-2.45GiB resident once loaded, against 30GiB host RAM (12GiB available at measurement time) -- comfortable headroom, not a capacity concern at this single-model scale. CPU pins to 100-124% of one core during generation (i7-8700T, CPU-only per D9's own "no GPU" note -- this is expected, not a regression).
- **Two simultaneous requests:** NOT parallelized -- fired concurrently, combined wall time 6.24s with individual `total_duration`s of 2.95s and 6.16s (the second effectively queues behind the first). Real capacity-planning fact: concurrent household Ask usage will serialize, not run in parallel, on this single CPU-only instance.
- **Context:** runtime default `num_ctx` is Ollama's standard 4096 (confirmed via `ollama ps`'s `CONTEXT` column during a live request), well under the model's architecture max of 131072 -- not yet tested at a larger context; a future eval round with long corpus context injected should confirm behavior near or above 4096 rather than assuming the architecture max applies at runtime.
- **Restart/volume persistence:** confirmed via `docker-compose.m920q.yml`'s `ollama_data:/root/.ollama` named volume + `restart: unless-stopped` -- not live-restart-tested, deliberately, to avoid a disruptive outage on the container backing the live Tiny Helpdesk/C1a Ask path for a benchmark that config inspection already answers.

  
**Also found, not yet reconciled:** `docs/ai-assistant/rag/EVAL-ENVIRONMENTS.md` documents Ollama as reachable at `http://localhost:11434`, but the live compose file publishes no host port for it (`docker port ollama` returns nothing) -- it's only reachable inside `infra_default`'s docker network (by `open-webui` and, presumably, `cabin-backend`). Either that doc line is stale or there's a host-level port-forward this session didn't find; flagged rather than silently corrected since it wasn't this session's focus.

Two-stack documentation

Service/volume/port ownership table, explicit project+network names, backup/restore instructions for Open WebUI and Ollama models.

Vaultwarden API not actually wired — blocks SmartThings/Ring from ever running live code-side blocker resolved 2026-09-05 one-time operator setup still pending

**Original plan in this pin (a raw REST client against Vaultwarden's `/identity` + `/api` endpoints) turned out to be non-viable, not just unbuilt.** Verified directly (2026-09-05) against a real community tool implementing this exact flow (`Turbootzz/Vaultwarden-API`): Bitwarden/Vaultwarden cipher content is end-to-end encrypted client-side with a key derived from the account's *master password*. An Organization API key's `client_credentials` grant only bypasses 2FA for authentication — it does not hand back that decryption key. A raw REST client with just an API key would receive encrypted blobs it structurally cannot read, no matter how correctly implemented.  
  
**Fix shipped instead:** `VaultwardenOAuthCredentialStore` now shells out to the official `bw` CLI as a subprocess (new `BwCliRunner`/`ProcessBwCliRunner` seam, secrets via env vars never argv) — Bitwarden's own maintained crypto does the decryption, this class only orchestrates `login --apikey` / `unlock` / `get item` / `create item` / `edit item`, with the session key cached per-JVM-lifetime. `backend/Dockerfile` installs it via `@bitwarden/cli` (npm) rather than Bitwarden's standalone binary, which is glibc-only and doesn't run on this image's Alpine/musl base. 12 new unit tests via a fake CLI runner (no Docker/bw binary needed to test). [004fc9b](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/004fc9b) (store implementation) + [a38f5d9](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/a38f5d9) (env var wiring through Ansible + compose — the first commit alone would have silently done nothing, since `docker-compose.m920q.yml`'s `environment:` block is an explicit allowlist, not an `.env` passthrough). Deployed and health-checked live on both commits.  
  
**Deviation from this pin's own suggested vault variable names:** shipped as `vault_vaultwarden_client_id`/`vault_vaultwarden_client_secret` (matching this pin's suggestion minus the `_org_` infix, and matching the existing `vaultwarden_admin_token` naming convention already in `vars.yml`) plus one the original pin didn't name at all — `vault_vaultwarden_master_password`, required because of the encryption-model finding above. Full one-time setup runbook (create Organization → generate API key → the three vault entries → re-template → verify) now lives in `docs/MAINTENANCE.md`'s new Vaultwarden section, which this class's own error messages point to.  
  
**Still genuinely open, tracked here rather than silently closed:** the three real secrets (Organization client_id/client_secret + the account's master password) haven't been generated/entered yet — that's a one-time action only Nate can do (needs his own Vaultwarden login). Until then, `listDevices()` on both adapters still fails loudly by design, same as before, just with a much shorter path to actually fixing it. Also explicitly deferred, not attempted: SmartThings'/Ring's own OAuth token-refresh logic (checking `credential.expiresAt()` and calling each platform's refresh endpoint) — neither adapter has any refresh logic today, and building it needs each platform's own OAuth app client_id/secret, which don't exist yet either.

MacroDroid replacement — shipped, deployed, live-verified end-to-end fully closed 2026-09-06

Nate's own direct ask (2026-09-05): move off MacroDroid for the phone-side Blink-motion-notification → webhook automation. Reason stated directly: it's adware-driven and requires watching a video to use for free.  
  
**Direction chosen after weighing options:** Blink's own IFTTT "Motion detected" trigger only polls Blink's cloud every 5 min (Pro) / hourly (Free) — too slow for a driveway liveview trigger. Chose the HA Companion App's own "Last Notification" sensor instead — already-installed, zero cost, zero ads, matching this codebase's own existing push-bridge pattern (the Kidde CO alarm bridge) exactly.  
  
**Backend shipped (Code, [69409d6](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/69409d6)):** new `cabin/blink/motion` MQTT topic, deliberately *not* retained (a motion notification is a one-off event, not ongoing state — same lesson `Zigbee2MqttAdapter`'s own retained-message bug taught). `MqttBridgeService.handleBlinkMotionTopic()` calls `BlinkLiveviewService.start()` directly. `BlinkMotionWebhookController`'s HTTP endpoint kept as an untouched manual/fallback trigger.  
  
**Two real bugs found and fixed live during rollout, not caught by any test:** (1) Nate's Companion App was on 2026.6.5 — two release cycles behind current (2026.8.4) — and the Last Notification sensor didn't even appear in Manage Sensors on that version; confirmed via the app's own GitHub changelog that notification-sensor initialization bugs were fixed in between (PR \#7206). Updating the app resolved it. (2) The automation was first deployed to `/config/cabin_security.yaml` (the HA container's config root) — parsed fine, sat completely inert, because HA's `configuration.yaml` only loads packages from `/config/packages/`. Every pre-existing automation in that same file loaded correctly (from the real, separate Aug-21-dated copy at `/config/packages/cabin_security.yaml`) while the new one silently didn't exist anywhere — caught only by directly querying HA's own `/api/states` for the automation entity, not by log inspection (HA logged no error either way). Fixed by copying into the real path and restarting; the stale root-level copy removed; the real deployment path now documented at the top of the file in-repo so this can't repeat silently again.  
  
**Real attribute data corrected two guesses:** the package attribute is the bare `package` key, not `android.package` (doesn't exist); the real notification text lives in `android.title` ("Motion detected at your AldrichFront.") — `android.text`/`android.subText` report the literal string `"null"` when unset on this device, not empty, which a reject-filter now strips.  
  
**Live-verified end-to-end 2026-09-05, real Blink motion event, ~22 second round trip:** phone push → HA's `sensor.nates_s23_last_notification` → automation matched "AldrichFront" → published `cabin/blink/motion` → `cabin-backend` log: `"Blink motion push (HA notification bridge) triggered liveview start for home_aldrich_front: ok=true"`, immediately followed by Frigate auto-registering real frames from the camera — confirming the bootstrap mechanism (these are on-demand Blink cameras with no continuous stream) works as designed.  
  
**Known, accepted limitation:** HA's Last Notification sensor won't re-fire on two identical back-to-back notifications from the same app before the first is dismissed — confirmed Blink's real title text has no timestamp, so this is a real (if narrow) gap, not just theoretical. Accepted: MacroDroid's own trigger had no stronger guarantee, and `BlinkLiveviewService.start()`'s idempotency means a missed second trigger just skips a redundant session-restart, not a broken liveview.  
  
**Last step, done (Nate, 2026-09-06):** MacroDroid uninstalled from the phone, satisfied the HA-automation replacement has run reliably. Nate's own framing on the record, worth keeping rather than only the harsher "adware-driven" phrasing above: he doesn't see it as part of an elegant solution long-term, but it's a validated tool that genuinely worked as an interim bridge — a fair complement to the native HA path, not just a thing to bad-mouth on the way out. This pin is fully closed; the codebase's own MacroDroid references (docs/DEFINITION_OF_DONE.md, docs/MAINTENANCE.md, application.yml, ontology.yaml, and several code comments) were correspondingly reframed the same day from "still in use" to "validated, superseded" language.

`HA_TOKEN` silently blank in production — restored, recurrence still needs a structural fix cabin restored 2026-09-05 recurrence — open

Found 2026-09-05 while chasing Platform Info's "HA unreachable or token not configured" line: the *running* `cabin-backend` container's compose project is `/home/nate/FaceoftheCabin/cabin-orchestration-platform/infra` — a different checkout from `~/repos/FaceoftheCabin/...`, which has its own separate (non-live, also-not-real) `.env`. At the real deploy path, both `HA_TOKEN` and the vault's `vault_ha_token`/`vault_home_ha_token` were byte-exact empty (confirmed by length, never by printing a value). Compose wiring itself was already correct (`HA_TOKEN: ${HA_TOKEN:-}`) — this was a missing credential value, not a wiring bug like `ADMIN_EMAILS` was. Root cause of the "we reset it a week ago" gap: Home Assistant shows a long-lived access token's value exactly once, at creation — Nate's prior reset was never captured anywhere durable (not the live `.env`, not the vault, not even the secondary checkout), so it was unrecoverable rather than just stale.  
  
**Cabin resolved and live-verified:** Nate generated a fresh HA long-lived token; written into `HA_TOKEN` at the real deploy-path `.env` (timestamped backup taken first) and into `vault_ha_token` in `ansible/group_vars/cabin/vault.yml` (same sitting, per this project's own credential-lifecycle discipline — no drift-waiting-to-happen this time), `cabin-backend` recreated, health check green. Live-verified three ways, not just "the file has a value": (1) `/api/system/platform-info`'s `homeAssistant` version field went from "unavailable" to a real version string (`2026.7.4`); (2) the "HA token not configured for location 'cabin'" log warning stopped appearing on every scheduling tick, while the equivalent 'home' warning correctly still does; (3) every Kidde and Liebherr ("Loonie Mc Frigerton") entity in `/api/devices` shows a fresh `lastSeen` timestamp from the restart and `state: ONLINE`, not stale pre-outage data.  
  
**`HOME_HA_TOKEN`/`HOME_HA_URL` — checked, confirmed NOT the same bug:** both are blank in the real `.env`, but `.env.m920q.example`'s own comment says why: `# ── Home hub (not yet deployed — leave blank)`. Nate confirmed directly (2026-09-05) that the home-location Home Assistant genuinely doesn't exist yet — there's no second hub running to authenticate against. This is accurate pending-deployment state, not a silently-drifted credential gap like cabin's was; setting a token or URL now with nothing real behind it would just trade one failure mode (blank token) for a noisier one (every scheduling tick timing out against an address nothing answers). Revisit this exact spot in `.env` when the home hub is actually stood up — same restore process as cabin above applies then.  
  
**What still needs Cowork's prioritization — the recurrence itself:** this is the identical failure mode already recorded once before (blank HA_TOKEN silently disabling Kidde+Liebherr discovery for weeks, 2026-08-21), now recurred a second time via a different mechanism (an unrecoverable one-time-shown token value, not a template re-run overwrite). There is still no CI-level guard that fails loudly on a blank/missing instance-wide integration token post-deploy (only `/actuator/health` is gated today), and the credential still lives only in a hand-edited, gitignored `.env` plus an Ansible vault with no drift/presence monitoring — the same storage gap already flagged for Vaultwarden above, just for a different credential. Recommend: a deploy-time health check that fails loudly when an instance-wide integration token is blank (extending the existing health-check/rollback pattern), and/or migrating `HA_TOKEN`/`HOME_HA_TOKEN` into Vaultwarden once its API is wired (same pin above) so a token's only-shown-once value gets captured durably at creation time instead of depending on a human remembering to paste it in three places.

Unresolved D14 Tensions

`/api/presence` and `/api/security` — gated resolved 2026-09-05 · [2d6f019](https://github.com/ImpressiveLLC/FaceoftheCabin/commit/2d6f019)

D14's own stated principle is that endpoints revealing occupancy are the one thing worth protecting; per Cowork's own pre-authorization ("Code's call to execute... gate them under D14's framework"), both are now added to `WebConfig`'s gated pattern list. Neither has a non-occupancy sub-path worth carving out the way `/api/devices` or telemetry-history did — presence's GET is literally the at-home/at-cabin/away profile, and security's GET (armed_away) directly implies nobody's home — so both are fully gated, no GET carve-out.  
  
`usePresence`/`useSecurityState` (App.jsx) threaded through `cameraAuth.authedFetch` so a signed-in kiosk (30-day CabinSession) keeps working exactly as before; an anonymous caller now gets a raw 401 instead of full occupancy data, and the frontend degrades to the safe fallbacks that already existed for the "no signal yet" case (`PresenceToggle`'s default option list, `SecurityBadge`'s "Unknown") rather than applying an error body to state.  
  
**Live-verified**: anonymous GET on both → 401; the same real CabinSession → 200 with full data; browser-verified with a cleared session that the toolbar renders completely (no crash, no raw error text) — presence dropdown falls back to its default list, security badge shows "No armed/disarmed signal received yet for this location," matching the pre-existing "no signal" state exactly. 275 frontend + 328 backend tests green (30 pre-existing local Testcontainers/Docker-unavailable errors on this dev machine only, all passed in CI where Docker exists).

`ADMIN_EMAILS` blast radius — live smoke test resolved 2026-09-05

Live-verified with Nate's real Google session (nhsmrekar@gmail.com) against the deployed production stack, not just unit tests injecting the admin email directly. `GET /api/system/platform-info` → 200 with real data (Platform Info card rendered live versions + hardware catalog in the browser); `GET /api/cross-domain/cabin-status-summary` → 200; `GET /api/platform-import/records` → 200. All three return 401 for an unauthenticated caller (re-confirmed same session). `ADMINISTRATOR` resolution is confirmed working end-to-end in production, not just in test fixtures.  
  
**Unrelated finding surfaced by this same check — since resolved, see the `HA_TOKEN` pin above (Infrastructure Debt):** Platform Info's live Home Assistant version lookup returned "unavailable (HA unreachable or token not configured)" at the time of this smoke test. Root-caused and fixed same day (2026-09-05).

Home/Away & Presence

Home/away detection inaccuracy

Person entity shows "away" when home. Check companion-app/geofencing config on adults' phones first — highest-confidence fix, no cross-platform work required. HA Companion App zone-only mode on kids' phones is the right eventual path for child presence. Both Code and Codex confirmed.

Platform Boundary Governance (D11)

Existing family/cabin backend seam governance

Declare data ownership per existing family dataset. Freeze new cross-domain data flows until authorization roles and server-derived identities exist.

Define "air gap"

Decide: separate deployments/databases, or separately governed domains sharing infrastructure? Current system provides neither a literal air gap nor a fully enforced logical one.

Presence assertion contract ratified 2026-09-06

Minimal schema (`state / confidence / observed_at / expires_at / sources / policy_version`) defined and shipped as `PresenceContractV1` via `GET /api/presence/contract`. D11 prohibited uses (no actuator writes, no safety-alert suppression, no named individuals, no precise location, no automatic unlock/disarm) hard-coded in the implementation. See the matching Discrepancy Log pin for deviations ratified. This pin is fully closed.

Platform import duplicate detection — resolved 2026-09-03

`(original_platform, original_id)` UNIQUE constraint implemented as part of WSJF \#9 (commit f37930d). Re-import presents as a conflict, not a duplicate.


