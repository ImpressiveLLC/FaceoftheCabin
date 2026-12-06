# W-177 P3b: which Monitoring tiles get a meaning band, and how it reads

Status: proposed, for Nate's review. Docs only. Nothing here is built.
Raised by Nate, 2026-12-06, from the Cabin Monitoring screen on desktop: the Box 3 cards are up, but the "good, watch or notify" band shows on one tile only.

## 1. What is live today

- P3 (the first tile slice of [W-177](../backlog.md)) shipped one band line, on one tile: humidity on the kitchen sensor. `ui/src/bandCues.js` is fixed to the `indoor-rh` profile and the `humidity` field, and a tile gets a cue only when the profile lists its device id. The profile lists one id, `z2m-temp_kitchen`.
- The profiles for ambient temperature, freeze precaution, CO2 and battery are already in `ui/src/attentionProfiles.json` (generated from `docs/ontology/attention-profiles.yaml`, chosen by the 2026-11-30 pilot panel). Each lists no bound device, and the cue code cannot read any field except humidity.
- No profile exists for PM2.5, VOC index or NOx. That is slice P4 in the [slice plan](2026-11-29-reading-precision-and-meaning-bands.md).
- The cue is a boxed footnote under the reading: the label, the preferred range when outside it, "freshness unknown" when unproven, and the report age. Nate finds it large and awkward, and accepts it only if it is applied consistently and made more concise.
- Mobile is untested by Code. The only style rule behind the cue is the generic `.kpi-footnote`.

## 2. Scope rule (Nate, 2026-12-06; corrected the same day)

A tile gets a band when its measurement has an upper limit, a lower limit, or both. One-sided limits count, and they can matter most: a smart switch's power may sit below a level the household configures without concern but must never go over its maximum. The limit may come from a ratified profile (humidity, temperature, CO2, battery, freeze) or, where the framework says no universal range exists (`power-unresolved`, `current-unresolved`: "limits require actual nameplate/circuit/mode/commissioned baseline"), from a value a person sets per device. A tile with no limit of either kind is left alone. Leak, motion, door, outdoor and aurora tiles stay out; an on/off state has no band.

An earlier draft of this note said "upper and lower". That wrongly excluded one-sided cases and is replaced by this rule.

## 3. Proposed bindings (each row needs a yes or no from Nate)

Device ids are the ones the live API returns for the Box 3, Kidde and Zigbee tiles on the Cabin screen. Temperature profiles are in Celsius, which is the platform unit.

| Tile (device id suffix) | Field | Proposed profile | Why or why not | Decision |
|---|---|---|---|---|
| Kitchen temp and humidity (`z2m-temp_kitchen`) | humidity | `indoor-rh` | already bound | keep |
| Kitchen temp and humidity | temperature | `ambient-local` | occupied room | Q1 |
| Kidde upstairs indoor temperature (`ha-...-kidde-co-...-indoor-temperature`) | temperature | `ambient-local` | occupied room | Q1 |
| Kidde upstairs humidity (`...-cabin-upstairs-humidity`) | humidity | `indoor-rh` | occupied room | propose yes |
| Box 3 SEN66 temperature (`ha-...-box-3-sen66-temperature`) | temperature | `ambient-local` | depends on where Box 3 sits | Q1 |
| Box 3 SEN66 humidity (`...-box-3-sen66-humidity`) | humidity | `indoor-rh` | same | Q1 |
| Kidde upstairs CO2 and Box 3 CO2 | co2 | `co2-ventilation` | held: framework B8 holds persistent classification until duration, occupancy and coverage rules exist, and the Kidde CO2 field is not proven directly measured (line 409) | not bound; needs a ruling and measured-CO2 evidence |
| Attic Zigbee sensor (`z2m-0xb0e8e8fffef4e8ae`) | temperature | `freeze-precaution` only | the `ambient-local` profile says occupied indoor air, so a "Cool" label on an attic would mislead; the `indoor-rh` note excludes attic humidity | Q2 |
| Mechanical room sensor (`z2m-temp_mech_room`) | temperature | `freeze-precaution` only | ambient air near plumbing, not a living space; humidity excluded for the same reason as the attic unless Nate says it is a room | Q2 |
| Battery on every Zigbee tile | battery | `battery-local` | show the band only when Watch or Alert, never "Battery 100% Normal" on every card | Q3 |
| Smart plugs and switches with power or current (mechanical room heater `ha-...-heater-mech-room-current`, Starlink power, the dehumidifier and fan switches) | power, current | per-device configured upper limit; no profile yet | one-sided: fine below the configured level, never over the maximum. The framework has no universal range, so the household sets the maximum per device from the nameplate or circuit | Q5 (answered) |
| Box 3 PM2.5, VOC index, NOx | pm2_5, voc_index, nox_index | none yet | slice P4: needs a profile and a vote; PM2.5 stays Unclassified until a valid 24 h aggregate exists, VOC and NOx use the Sensirion relative index, never ppm or AQI | later |
| Kidde VOC (ppb) and the Kidde indoor air quality score | tvoc, aqi | none | no ratified profile; not proposed | out of scope |
| Outdoor temperature, fridge and freezer zones, leak, motion, door, aurora | | none | no recommended range for the context | out of scope |
| Laundry sensor (Home location) | | not on the Cabin screen | decide when the Home screen is in scope | later |

## 4. How it should read (one format on every banded tile)

- One line under the reading, one short chip per banded field, worst state first. Example for the kitchen: `Temp Cool (watch) · Humidity Normal`. The label comes from the profile, the state word is never colour alone (W-109 cue rules stay).
- The preferred range and the profile note move into the tooltip and the existing details view, not the tile body.
- "Freshness unknown" stays a short suffix and never reads Normal. A band is Normal only for a proven-fresh reading with a stated check-in interval (W-181: `declared` or `adapter` source). Most Home Assistant tiles may therefore read "unproven" until an interval is declared; that is a data gap, not a band bug, and is listed so it is not mistaken for one.
- The age line (`reported 7 min ago`) stays only where the report time is known.
- One component renders it for every banded tile, so two tiles cannot drift apart.

## 5. Build slices (each a separate small PR after Nate answers)

1. P3b-1: generalise the cue from one profile and one field to a list of (profile, field) pairs per device, with one-sided profiles and per-device configured limits as first-class cases, bound by a table in the generated profile data, with the compact one-line render and the tooltip. Tests: every binding row above, boundary values, stale, unclassified, signed-out, and a snapshot of the compact line.
2. P3b-2: bind the approved rows (humidity, temperature, CO2, freeze, battery-when-low).
3. P4: PM2.5, VOC and NOx profiles after the panel vote and the SEN66 slices (not before).
4. Check at phone width (375), kiosk and desktop; record what was and was not rendered.

## 6. Acceptance and what stays NOT_RUN

- Every banded tile shows the same compact line on desktop and phone width; a tile with no eligible field shows nothing.
- No band changes an alert, a rule or a workflow. A band is a reading of meaning, not a trigger.
- A tile with no known limit shows no band line and no placeholder text; this applies to every measurement, not only power and current (Nate, 2026-12-06).
- Not run until built: rendered check on a real phone, kiosk width, signed-in report-age line, declared-interval coverage per device, P4 profiles.

## 7. Questions for Nate

- Q1: which occupied rooms count for `ambient-local` (kitchen and Kidde upstairs are proposed yes)? Where does Box 3 sit?
- Q2: attic and mechanical room: freeze precaution only (recommended), or no band at all?
- Q3: battery band only when Watch or Alert (recommended), or always?
- Q4: the compact one-line format in section 4, or a different shape?
- Q5 (answered, Nate, chat 2026-12-06: "Use nameplate defaults", then refined): the "never over" maximum for a smart plug or switch defaults to the rated limit of the plug and its load. Where the value comes from, in order:
  1. Metadata derived from the device's initial registration and discovery, stored on its registry row.
  2. Later, the device lookup service (`cabin-discovery`, started by a person) when its result carries a rated value. Not yet verified: what its result carries for power or current is unchecked, and `docs/MAINTENANCE.md` records that it carries no check-in interval.
  3. If neither supplies a value: no band and no text of any kind. The tile shows nothing in its place: no "unclassified", no "no threshold identified", no placeholder. Nothing is guessed, and no number is typed into UI code.
  A person can still lower the limit per device later; raising it above the nameplate is not offered.

## 8. The chain, use case to deploy (status at 2026-12-06, Nate's request to pull it tight)

| Stage | What it is here | Status | Evidence | Gap or gate |
|---|---|---|---|---|
| 1. Use cases | UC-21 (distinguish Normal / Watch / Alert from missing, stale, offline) and UC-22 (accessible attention states) in `docs/governance/use-cases.md` | written | rows 27 and 28 | UC-21 speaks of ranges; add one sentence that a one-sided or household-set limit also counts. Cowork edit |
| 2. Decomposition | W-177 slices P2 to P6; W-222 (P3b-1 engine, P3b-2 bindings, P4 air quality) | P2 merged (#648), P3 merged (kitchen humidity), P3b planned (#710) | backlog W-177, W-222 | P3b-2 and P4 wait on Q1 to Q4 and the P4 panel vote |
| 3. UX design | W-109 attention matrix (#264); compact one-line tile format (Q4) | matrix merged; Nate's mockup review still open; compact line not drawn | W-109 row | draw the compact line once at phone, kiosk and desktop width and record Nate's call; until then the POC keeps the existing line shape |
| 4. Build | P3b-1: one cue per bound profile, one-sided limits, no text when nothing is bound | POC, draft PR, not merge-ready | UI tests 1292 pass, generator tests 14 pass | Q1 provisional (kitchen temperature bound); Q2 to Q4 open |
| 5. Ontology rework | profiles and bindings in `docs/ontology/attention-profiles.yaml`, generated JSON; per-device rated limit (nameplate) field; PM2.5, VOC, NOx profiles | not started beyond the kitchen binding | generator accepts a native Zigbee id, or a Home Assistant id only with `freshness: unproven` (never reads Normal; Cowork ruling 7455133697) | source-time path for Home Assistant ids; rated-limit field design; measured-CO2 evidence for Kidde; P4 vote |
| 6. Validate | unit tests, generator tests, CI on the exact head, Codex review, then a rendered check | partial | tests above | phone, kiosk and signed-in age line NOT_RUN; declared check-in intervals per device (W-181) decide how many tiles can read Normal |
| 7. Deploy | frontend build through the Deploy to host workflow after merge | not started | | Cowork merges on Codex CLEAN; health gate and auto-rollback; rendered check after deploy |

What still blocks the Box 3 and Kidde CO2 tiles from showing a band: the B8 hold on persistent classification, proof that the Kidde CO2 field is measured, per-device freshness limits, and Q1 to Q4. The POC binds only the Kidde humidity tile (unproven freshness) and the kitchen tile.
