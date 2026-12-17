# Decisions

The ratified D-decision record lives in [`ontology-decisions.md`](ontology-decisions.md), imported verbatim from the Living Ontology artifact on 2026-09-23.

## Status vocabulary

Each decision carries exactly one status. These are the only allowed values.

| Status | Meaning |
|---|---|
| `flagged` | A gap or question is recorded; no proposal yet |
| `proposed` | A resolution is written and awaiting review |
| `implemented — awaiting ratification` | Code shipped it; Cowork has not ruled |
| `ratified` | Cowork accepted it; Nate did not object |
| `superseded by Dn` | Replaced; the replacing decision is named |

## Index

| ID | Title | Status as of import | Section |
|---|---|---|---|
| D1 | Identity | ratified | [link](ontology-decisions.md#d1--identity) |
| D2 | Observation Model | ratified | [link](ontology-decisions.md#d2--observation-model) |
| D3 | Formalism | ratified | [link](ontology-decisions.md#d3--formalism) |
| D4 | Governance | ratified | [link](ontology-decisions.md#d4--governance) |
| D5 | KB Freshness | ratified | [link](ontology-decisions.md#d5--kb-freshness) |
| D6 | Multi-location | ratified | [link](ontology-decisions.md#d6--multi-location) |
| D7 | Sensor Naming & Reporting Context | ratified | [link](ontology-decisions.md#d7--sensor-naming--reporting-context) |
| D8 | Zigbee Runtime & Catalog Strategy | ratified | [link](ontology-decisions.md#d8--zigbee-runtime--catalog-strategy) |
| D9 | Tiny Helpdesk KB Policy | ratified | [link](ontology-decisions.md#d9--tiny-helpdesk-kb-policy) |
| D10 | External Platform Import Pipeline | ratified | [link](ontology-decisions.md#d10--external-platform-import-pipeline) |
| D11 | Family Hub / Cabin Orchestration Boundary | ratified | [link](ontology-decisions.md#d11--family-hub--cabin-orchestration-boundary) |
| D12 | Guest Access & Non-Google Auth | ratified; route-shape deviation under conditional ruling ([SO-2026-09-23-r1](../signoffs/SO-2026-09-23-r1.md) §3.1) | [link](ontology-decisions.md#d12--guest-access--non-google-auth) |
| D13 | Service-Level Data Lineage | ratified; Amendment A1 (Zigbee device is the parent of its HA entities) ratified 2026-10-21 | [link](ontology-decisions.md#d13--service-level-data-lineage) |
| D14 | Kiosk Auth Model — Public Read Tier + CabinSession | ratified | [link](ontology-decisions.md#d14--kiosk-auth-model--public-read-tier--cabinsession) |
| D15 | Energy Device Ontology | ratified | [link](ontology-decisions.md#d15--energy-device-ontology) |
| D16 | Reporting Topics IA | ratified | [link](ontology-decisions.md#d16--reporting-topics-ia) |
| D17 | Place/room graph edge; `data_class: product` lineage tier | ratified as vocabulary only, by Codex proxy ruling 2026-12-17 (#656 7805773768); D6 deferred; no runtime FK, migration or row enforcement claimed (shipped 2026-09-11, `c925a03`) | [link](D17-place-room-graph-edge-and-product-lineage-tier.md) |
| D18 | Camera-derived media entity naming + download/access-log provenance | proposed (Option A or B not chosen; not implemented; clip filenames currently follow C-BC-1; media choices deferred, 2026-12-17) | [link](D18-camera-derived-media-entity-naming.md) |
| D19 | Local telemetry backup / log-shipping for `cabin_event` hot tier | implemented — awaiting ratification (A+B deployed 2026-09-14); evidence addendum 2026-12-17: hourly late-row copy gap reproduced synthetically (#932 red, open), monthly cleanup guard merged (#934), restore not proven | [link](D19-local-telemetry-backup-log-shipping.md) |
| D20 | Live MQTT tile: read-only SSE relay | implemented — awaiting ratification (deployed 2026-09-14); evidence addendum 2026-12-17: access gate pinned by synthetic tests (#933), live authenticated check and payload policy open | [link](D20-live-mqtt-tile-read-only-sse-relay.md) |
| D21 | Device self-discovery lookup: keyless web search | ratified | [link](D21-device-self-discovery-keyless-web-search.md) |
| D22 | Demo Access: full-app read-only preview link with presence-class redaction | implemented — awaiting ratification (W-13 shipped 2026-09-23, PR #102) | [link](D22-demo-access-full-app-read-only-preview.md) |
| D23 | The M920q is the head for both locations; there is no Home Assistant at Home | ratified | [link](ontology-decisions.md#d23--the-m920q-is-the-head-for-both-locations-there-is-no-home-assistant-at-home) |
| D24 | Location roles: primary and maintenance (presence counts primary only) | ratified | [link](ontology-decisions.md#d24--location-roles-primary-and-maintenance) |
| D25 | Vault commits to `main`: a narrow exemption for rotate-secrets | ratified | [link](ontology-decisions.md#d25--vault-commits-to-main-a-narrow-exemption-for-rotate-secrets) |
| D26 | Not allocated (no D26 section exists in `ontology-decisions.md`; noted 2026-10-19) | — | — |
| D27 | Ontology-driven context: metadata, human concepts and assignable actions | ratified for the Phase 1 POC start (2026-10-14); Amendment A1 phase A ratified 2026-10-19 | [link](ontology-decisions.md#d27--ontology-driven-context-metadata-human-concepts-and-assignable-actions) |
| D28 | Physical unit type-naming convention; Midea Cube and Cloudline S6 HVAC integration | ratified 2026-10-16; amended by A1 2026-10-19 | [link](ontology-decisions.md#d28--physical-unit-type-naming-convention-midea-cube-and-cloudline-s6-hvac-integration) |
| D29 | Ontology drives device adds and check-ins: staged catalog, unknown devices held, version-checked adjudication | proposed (wording pending Nate's direct confirmation; the rulings recorded in the file are Nate's chat rulings of 2026-11-14 to 2026-11-15, relayed by Code, and are not changed here) | [link](D29-ontology-drives-device-adds-and-check-in.md) |

D-numbering note: the retired claude.ai project copy (`ontology/cabin-ontology-decisions.md`, 2026-09-05) numbers Energy as D14 and Reporting Topics as D15. This record is authoritative: D14 is Kiosk Auth, D15 Energy, D16 Reporting Topics. Logged as [DL-2026-09-23-03](../discrepancy-log.md).

## How a decision changes

1. Open a PR editing `ontology-decisions.md` (or the per-decision file after DOC-2). State the status transition in the PR title.
2. Include the governance record from [definition-of-done.md](../definition-of-done.md#governance-record-required-on-every-pr).
3. Cowork rules in a review comment and, when the ruling gates a release, in a sign-off.
