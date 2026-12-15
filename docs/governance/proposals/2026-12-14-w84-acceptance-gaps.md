# W-84 re-scoped to acceptance gaps

Status: proposed, docs only. Cowork, 2026-12-14, per Codex's ruling on #656 (7691193189, 7691848369). Read at main `87d3f7f7`. Static read, nothing run, no live check. It authorizes no firmware flash, registry write or deploy.

## Why re-scope

The W-84 row (written 2026-10-19) asked for a design note, then firmware. Since then main holds the firmware and the first enrollment slices, so a new design note would repeat them. What the row's own acceptance still needs is a map from each clause to evidence.

## Gap list

Owners and gates below are proposed; Codex ratifies. "Code" means a Code session; "Nate" means a step only he opens.

| W-84 clause | Evidence on main | State | Owner | Gate |
|---|---|---|---|---|
| ESPHome-native discovery as ordinary `HOME_ASSISTANT_ENTITY`s via `ha_rest` (D8) | `docs/hardware/esphome/box2.yaml`, `box2-bench.yaml`, `box3.yaml`; master page `docs/hardware/esphome/README.md` | firmware present; live adoption for Boxes 2 and 3 reported by Code, not re-checked here | Code (read-only registry check) | none for the check; any registry write is gated by D29 N3 |
| Pin and compile a compatible ESPHome release | `min_version: 2026.10.2` in all three firmware files | a minimum, not an exact pin; no compile run is recorded here: open | Code | a compile needs the ESPHome toolchain on a Code host, not a deploy |
| SEN66 and SHT45 temperature and RH kept distinct | [W-165 slice](2026-12-05-w165-box3-enrollment-slice.md) maps by exact location and entity id | merged (W-165); live state last reported 2026-12-06, not re-checked | Code (read-only check) | none |
| CO2 informational per D28, enrollment a separate gated step | W-165 row (seven Box 3 channels reported ASSIGNED on 2026-12-06) | enrollment happened after Nate's plan; informational-only treatment not re-verified: open | Codex (ruling), Code (check) | Nate's plan; D28 |
| Dew point never becomes ambient temperature | Tests `HomeAssistantDiscoveryServiceTest.theDerivedDewPointNeverCarriesAnAmbientTemperatureReadingEvenWhenOneWasStored` and `anAmbientTemperatureEntityAndTheSameIdAtAnotherSiteKeepTheirTemperatureReading`; [W-165b](2026-12-05-w165b-dew-point-not-ambient.md) | proves an exact Box 3 location and entity exclusion only, not a general rule for every derived channel | Code | any wider rule needs its own test first |
| Schema and Java parity for dew point and absolute humidity types | not found in this read | open | Code | needs a ruling that the types are wanted; schema and Java move together |
| Freshness proof from both input observation times | not found in this read | open | Code | test first; no live write |
| NTP on the boxes | W-158 row: flashed to Boxes 2 and 3 and verified 2026-11-13 | done for Boxes 2 and 3 | none | none |
| Pressure (DPS310) | `packages/pressure_dps310.yaml` | drafted, not flashed, no sensor fitted | Nate (purchase and flash) | W-158; DPS310 purchase |
| Box 4 | no firmware file | not started | Code, after a Nate go | W-84 ratification; D28 naming; W-80 install allocation |

## Dependencies and gates

- W-165 (merged; a registry write beyond it is gated by D29 N3).
- W-162: the Home Assistant telemetry publication slice is merged (#697 `1896e5c5`, deploys succeeded 2026-12-06 per Codex 7692253031). Its broader gate stays proposed. No claim about current host state.
- W-220 (native API key lifecycle, ratified) governs any new key.
- W-158 for the pressure and gas slots.
- D28 naming and the W-80 install allocation for any new device.

## Source-time case matrix (derived dew point and absolute humidity)

Status: proposed, docs only. Read at main `4d42580b`, static, nothing run. Rulings from Codex on #656 (7694032289, 7692743611): poll time cannot prove observation, and a report timestamp alone cannot prove the sources of a derived sample; keep the result unknown when the source pair, units or timing are unproven; no new skew tolerance; neither quantity enters the D7 vocabulary before onboarding. Analysis: Cowork, #656 7694014431.

### Requirement: source provenance

A derived reading is usable only when all of these are proven for that sample, and is otherwise "unknown", never a guess and never a last-known value:

1. Source pair: both inputs come from the same sensor hub (for Box 2 and Box 3, `sht45_hub`), identified by exact entity id and site, not by name matching.
2. Units: the input units are known and match what the formula needs (the firmware formulas use degrees Celsius; Home Assistant can convert to Fahrenheit, as `HomeAssistantDiscoveryServiceTest` already feeds a Fahrenheit dew point).
3. Timing: an observation time exists for each input, is not in the future, and is not older than the policy the owner has ratified. This note adds no number.

What does not count as an observation: the backend's poll time (discovery stamps `Instant.now()`, `HomeAssistantDiscoveryService` lines 315 and 534, so a repeated cached value looks new; the same defect is pinned for Zigbee humidity in `Zigbee2MqttHumidityProvenanceTest` and `contracts/w235-humidity-provenance.json`); and, as far as known, Home Assistant `last_updated` or `last_changed`, which stay put while a healthy sensor repeats a steady value. A report-time field (`last_reported`, if the live Home Assistant version has it) or a firmware-published input age would be evidence; neither is read today (`HomeAssistantAdapter` builds `DiscoveredEntity(entityId, state, attributes)` and drops the time fields). Not verified: the live Home Assistant version, and how the SHT45 driver behaves on a failed read.

### Cases

| Case | Current evidence | Proposed outcome | Status |
|---|---|---|---|
| Missing time on either input | none read by discovery or the adapter | unknown | unsupported today |
| Temperature stale, humidity fresh | none | unknown | unsupported today |
| Humidity stale, temperature fresh (reverse order) | none | unknown | unsupported today |
| Future time on an input | `EntityResolver` computes a negative age that passes `age > max`; `PresenceContractV1` `isBefore(now - window)` is false for a future time | unknown, never fresh | existing gap in other code; none for derived channels |
| Out-of-order (derived time older than the newest input) | none | unknown while the sources are unproven; no tolerance added | ruling: no new skew tolerance |
| Repeated identical value, report time advances | `Zigbee2MqttHumidityProvenanceTest` (Zigbee only) | usable only if a report time proves the input is still reporting | unsupported until a time field is carried |
| Unit mismatch (Fahrenheit input against a Celsius formula) | Fahrenheit dew point fixture exists in `HomeAssistantDiscoveryServiceTest` | unknown | no unit check on derived inputs |
| Source pair mismatch (inputs from different hubs or sites) | none enforced | unknown | unsupported today |
| Derived value NaN or unavailable | firmware returns NAN when an input is NaN (and, for dew point, when rh <= 0) | unknown | firmware behavior, read only |
| Dew point as ambient temperature | exact-id exclusion and tests (`theDerivedDewPointNeverCarriesAnAmbientTemperatureReadingEvenWhenOneWasStored`, `controlTheExcludedDewPointCarriesNoTemperatureAndFiresNothing`) | stays excluded | covered for one Box 3 entity |
| Ontology edges and reporting exclusion | #828 `scripts/ontology/test_w84_derived_quantities.py` | both derive from temperature and humidity; neither in active reporting | covered, ontology and catalog only |

Missing-time convention in the repo is mixed: `EntityResolver` and `PresenceContractV1` fail closed; `PresenceFreshness` and `BlinkRelayPulse` do not. This note proposes the fail-closed reading for derived channels; the owner decides.

### Offline fixtures (proposal, none built here)

A pure function can test the timing, unit and source-pair rows only if the sample carries its own evidence. It takes:

`(tempObservedAt, rhObservedAt, derivedObservedAt, units, sourcePair, sourceProof, derivedValue, now, freshnessWindow)`

- `derivedObservedAt` is the observation time of the derived sample itself. Without it the out-of-order row cannot be tested.
- `freshnessWindow` is supplied by each fixture. This note chooses no value and adds no timing tolerance.
- `sourceProof` ties the two actual source observations to this derived sample (for example, the identifiers or times of the inputs the sample was computed from). A later report of the same value alone is not proof; without proof the result is unknown.
- Missing proof of any kind returns unknown, never a guess or a last-known value.

Rows this function can exercise: missing time, either order of stale, future time, out-of-order (derived older than an input, or a derived sample with no proof it used the newest inputs), repeated value with and without a source proof, unit mismatch, source pair mismatch, NaN or unavailable derived value, and the fresh-and-proven control. Fixtures follow the W-235 contract shape (`today`, `desired`, `knownDefect`).

Rows this function cannot exercise, which stay with existing tests: dew point as ambient temperature (the exact-id exclusion tests in `HomeAssistantDiscoveryServiceTest` and `HomeAssistantMeasurementMeaningTest`), and ontology edges and reporting exclusion (#828 `test_w84_derived_quantities.py`). Those are catalog and ambient-mapping checks, not timestamp checks, and a timestamp fixture does not stand in for them.

## Identity evidence and poll outcome (snapshot 2026-12-14 19:15 CST, read at main `a441ae26`)

Status: proposed, docs only. Static, nothing run here. This replaces the earlier statement in the backlog row that the poll outcome is missing: for the states poll and the template lookups it is on main, and nothing reads it. Evidence is cited by comment; merged and deployed are kept distinct.

| Evidence | What is on main or in a draft | State | Next |
|---|---|---|---|
| Outcome of the states poll | [#838](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/838) `b9a7f17e`: `read(site)` returns NOT_CONFIGURED, FAILED, PARSED or PARTIAL; `discover` returns the same list from the same single request | merged; deploy verified read-only by Code ([#656 7710603147](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7710603147)); PARSED is not proof of a complete inventory | none |
| Outcome of the device-id and Zigbee template lookups | [#839](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/839) `25673d18`: `readDeviceIds`, `readZigbeeAddresses`, same outcomes; maps and request counts unchanged | merged; deploy jobs green per [#656 7711737857](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7711737857); live host verification complete per Code ([#656 7716587985](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7716587985)): revision `25673d18` healthy, restarts 0, no rollback, no template warnings, filtered freeze run unchanged | none |
| A consumer of the three outcomes | [#840](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/840), test sources only, merged `084720a8`; reviewed head was `06eb9dc3367071a67fbc903a8cdce1ed2636cabc` (Codex CLEAN [#656 7716280465](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7716280465)) | merged and deployed; deploy verified by Code ([#656 7718745630](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7718745630)): revision `084720a8` healthy, restarts 0. It is an offline identity report in test sources: nothing in main code reads an outcome, and no live mapping, link or removal follows from it | none |
| Overlap of #836 and #840 | #840 carried the #836 files unchanged | [#836](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/836) closed as superseded by #840; branch kept | none |
| Outcome of the on-demand vendor and model read | [#841](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/841), merged `003a8125` | merged and live-verified by Code ([#656 7718089624](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7718089624)); narrowing evidence only, cannot tell a replacement from a sibling of the same model | none |
| Readiness, run sequence and time per site | main supplies no readiness signal, run number or clock. The #840 report requires the caller to supply readiness and only READY qualifies for absence. `discover()` runs on a configurable fixed delay that defaults to 60 s and reads both sites sequentially (Code trace [#656 7715288356](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7715288356)) | no supplier exists | a ruling on who supplies them (still open after #840 merged) |
| Partial device-id collapse that can hide a rename | identified in Cowork's review ([#656 7714494549](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7714494549)), traced by Code ([#656 7715288356](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7715288356)), repair assigned by Codex ([#656 7715601903](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7715601903)); addressed in #840 (reviewed head `06eb9dc3`, now merged) by blocking absence on a lost device id or a new entity without one ([#656 7715970940](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7715970940)) | offline test contract only, no new ids; a new entity that never gets a device id blocks absence until the missing record returns or the baseline drops | none until a consumer exists |
| Entity-registry id and `unique_id` | not captured | open | later decision |
| Persisted HA device id, class and unit | in memory and event payloads only | open | later decision |
| Quantity evidence from real reads | none | open | later decision |

Ranking of the two drafts, proposed: [#656 7712108508](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7712108508); Codex accepted the ranking ([#656 7712189297](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7712189297)). No live mapping, linking, registry write or removal is claimed or approved; an ABSENT report would never be authority to remove or relink.

## Proposed next steps, each testable

1. One person marks each "open" cell above done or still open by citing a merged file or test; no clause counts as done from a proposal alone.
2. For the two "not found" rows, search for them first; if absent, size them as the first build slices, test first.
3. The 14.0 score is not reused: recompute from the remaining slices once they are sized.

## Sources

Backlog rows W-84, W-158, W-162, W-165, W-220; #828 `scripts/ontology/test_w84_derived_quantities.py`; #656 comments 7693319330, 7694014431, 7694032289; `docs/hardware/esphome/`; the two W-165 proposals above; #656 comments 7690996267, 7691193189, 7691848369.
