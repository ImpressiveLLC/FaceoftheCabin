# W-84 re-scoped to acceptance gaps

Status: proposed, docs only. Cowork, 2026-12-14, per Codex's ruling on #656 (7691193189, 7691848369). Read at main `87d3f7f7`. Static read, nothing run, no live check. It authorizes no firmware flash, registry write or deploy.

## Why re-scope

The W-84 row (written 2026-10-19) asked for a design note, then firmware. Since then main holds the firmware and the first enrollment slices, so a new design note would repeat them. What the row's own acceptance still needs is a map from each clause to evidence.

## Gap list

| W-84 clause | Evidence on main | State |
|---|---|---|
| ESPHome-native discovery as ordinary `HOME_ASSISTANT_ENTITY`s via `ha_rest` (D8) | `docs/hardware/esphome/box2.yaml`, `box2-bench.yaml`, `box3.yaml`; master page `docs/hardware/esphome/README.md` | firmware present; live adoption for Boxes 2 and 3 reported by Code, not re-checked here |
| Pin and compile a compatible ESPHome release | `min_version: 2026.10.2` in all three firmware files | a minimum, not an exact pin; whether a compile was run is not recorded here: open |
| SEN66 and SHT45 temperature and RH kept distinct | [W-165 slice](2026-12-05-w165-box3-enrollment-slice.md) maps by exact location and entity id | merged (W-165); live state last reported 2026-12-06, not re-checked |
| CO2 informational per D28, enrollment a separate gated step | W-165 row (seven Box 3 channels reported ASSIGNED on 2026-12-06) | enrollment happened after Nate's plan; informational-only treatment not re-verified: open |
| Dew point never becomes ambient temperature | [W-165b](2026-12-05-w165b-dew-point-not-ambient.md); `HomeAssistantDiscoveryService.NOT_AMBIENT_TEMPERATURE` | implemented per its own doc; the W-165b row state and its regression test were not re-read here: open |
| Schema and Java parity for dew point and absolute humidity types | not found in this read | open |
| Freshness proof from both input observation times | not found in this read | open |
| NTP on the boxes | W-158 row: flashed to Boxes 2 and 3 and verified 2026-11-13 | done for Boxes 2 and 3 |
| Pressure (DPS310) | `packages/pressure_dps310.yaml` | drafted, not flashed, no sensor fitted |
| Box 4 | no firmware file | not started, gated |

## Dependencies and gates

- W-165 (merged; a registry write beyond it is gated by D29 N3).
- W-162 / #697 publication gate: PR #697 is closed and merged; the W-162 row still says "in review ... not deployed" for its slice. Reconcile that row before relying on it.
- W-220 (native API key lifecycle, ratified) governs any new key.
- W-158 for the pressure and gas slots.
- D28 naming and the W-80 install allocation for any new device.

## Proposed next steps, each testable

1. One person marks each "open" cell above done or still open by citing a merged file or test; no clause counts as done from a proposal alone.
2. For the two "not found" rows, search for them first; if absent, size them as the first build slices, test first.
3. The 14.0 score is not reused: recompute from the remaining slices once they are sized.

## Sources

Backlog rows W-84, W-158, W-162, W-165, W-220; `docs/hardware/esphome/`; the two W-165 proposals above; #656 comments 7690996267, 7691193189, 7691848369.
