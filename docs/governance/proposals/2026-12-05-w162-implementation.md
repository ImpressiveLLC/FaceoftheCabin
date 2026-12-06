# W-162: Home Assistant publication gate, implementation note

Implements the [publication boundary design](2026-12-05-w162-ha-publication-boundary.md) with Cowork's rulings on
[#656, 7449883876](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7449883876). Not deployed.

## Behaviour

- Home Assistant discovery publishes TELEMETRY only for a source whose registry record is explicitly ASSIGNED
  (`DeviceRegistry.telemetryAdmission`). CANDIDATE, AVAILABLE, DEFERRED, IGNORED and no record are refused.
  `enabled` is not read.
- The decision is made after the registry update and parent linking, before duplicate-native suppression.
- A refused source loses its diff baseline. After acceptance the first poll is a baseline and nothing is replayed.
  The registry counts each gain or loss of assignment, so a round trip between two polls also starts a fresh
  baseline. Writes that keep the assignment, including enabled and name changes, keep it.
- Each source's refusal reason is logged once per reason.
- Polling, registry observations, candidate visibility, parent linking and presence signals are unchanged.
  Other adapters are not gated.

## Limits

- An in-memory code seed counts as an assigned record, as `registerDescriptor` establishes it. If a seeded id had an
  unreadable persisted row, the seed's ASSIGNED would stand.
- Candidate-sourced events no longer reach persistence, the live stream, push notifications, automation rules or
  workflow rules.

## Before deploy

1. Explain the "none" cohort (no device row or no lifecycleState). Rollout is blocked until then.
2. Review what stops. A read of the open device list on 2026-12-05 showed 115 Home Assistant candidates: 97 generic
   entities, 9 power meters, 5 temperature sensors, and one each of CO2, PM2.5, VOC index and NOx index sensors.
   None had a smoke, CO, leak, lock, motion or contact type. Some generic ones are named after safety-relevant
   hardware (leak alarm switches, the main water valve switch, door contact battery and tamper entities); their
   history and events would stop unless they are assigned. The one listed workflow rule referenced no Home Assistant
   candidate id. Automation rules in code were not traced against candidate ids.
3. Nate's explicit go in chat at merge time.

## Tests

`HomeAssistantPublicationGateTest` covers the design's fixture table. `HomeAssistantDiscoveryServiceTest` keeps the
duplicate-suppression fixtures, now with assigned sources. The publisher is discovery's only path to persistence and
workflows, so the seam assertion is that nothing is published.
