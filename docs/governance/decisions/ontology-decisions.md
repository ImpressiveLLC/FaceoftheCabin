# Ontology and Architecture Decisions — canonical record

| Field | Value |
|---|---|
| Status | **Canonical.** This file is the ratified record of D-decisions for the platform track. |
| Canonical since | 2026-09-23 (Nate decision; see [SO-2026-09-23-r1](../signoffs/SO-2026-09-23-r1.md) §0) |
| Imported from | Living Ontology artifact `a9c467c8-9958-4b17-95e5-f28b7af6e68f`, live version `1789408428-ca43` (content through 2026-09-14) |
| Import method | Mechanical HTML → GitHub Markdown conversion (pandoc). No wording changed. Styling, navigation and status chips dropped; section codes folded into headings. |
| Edit rule | Change by PR only. Ratification lines are Cowork's; implementation-status lines are the implementer's. Neither overwrites the other's lines. |
| Split | One file per decision — DOC-2 complete (2026-11-30). This file is now an index; individual decisions are in `D*.md` files in this directory. |

The artifact becomes a read-only rendered view of this folder (backlog item DOC-3). Nobody edits the artifact directly from 2026-09-23.

---

Started 2026-08-26 Last updated 2026-09-12 17 decisions ratified · Sprint 5 ratified · Sprint 5 complete · D20 merged + deployed 2026-09-14, awaiting Cowork ratification · D19 A+B merged + deployed 2026-09-14 · D21 merged + deployed 2026-09-14 (2 follow-up fixes same evening) · D18 proposed

## AX — Axioms

These are not re-litigated. Every decision below must be consistent with them.

▸Device is the atomic unit; `entity_id` is the canonical identity

▸Location (cabin/home) and Area are first-class dimensions

▸Time is primary on every fact

▸FAIR applies at home scale

▸`snake_case` entity_ids are inviolable for automation stability

▸A documented schema fact and an implemented one are not the same claim until **ratified** — every schema gap carries an explicit status (`flagged` → `proposed` → `implemented — awaiting ratification` → `ratified`), tracked in Open Pins' Discrepancy Log, not silently assumed or guessed past. Added 2026-09-05 after a ratified-sounding claim (D13's `reporting_mode`) turned out unbuilt, and a Cowork assertion (motion/contact/leak service rows) turned out live-false — confirmed emphatically core to this doc's own referential value, not a one-off fix.

------------------------------------------------------------------------

## RC — Repository & Naming Canon

Resolved 2026-08-31. Use these names exactly — the old names are retired.

| Name                             | What it is                                                                                                                           |
|----------------------------------|--------------------------------------------------------------------------------------------------------------------------------------|
| `ImpressiveLLC/FaceoftheCabin`   | The GitHub repo — umbrella for the whole platform                                                                                    |
| `cabin-orchestration-platform/`  | Top-level directory inside FaceoftheCabin: Spring Boot backend + React frontend. Former informal name: `smrekar-platform` (retired). |
| `family-hub/`                    | Top-level directory inside FaceoftheCabin: vanilla HTML/CSS/JS ambient family dashboard.                                             |
| `ImpressiveLLC/CabinAutomations` | Separate repo: Home Assistant automations YAML only.                                                                                 |

Both app directories share git history and the M920q host. Each has its own Dockerfile and GitHub Actions deploy workflow. "Face of the Cabin" as a project name covers the full platform.

------------------------------------------------------------------------

## WS — WSJF Formula

    CoD = (Safety Value × 2) + Family Usability + Platform Extensibility + Time Sensitivity
    WSJF = CoD / Complexity
    Scale: 1–10 per component · Complexity: Fibonacci
    Secondary gate: each decision advances ≥2 FAIR properties

------------------------------------------------------------------------

## Decision Index

| ID | Title |
|---|---|
| [D1](D01-identity.md) | Identity |
| [D2](D02-observation-model.md) | Observation Model |
| [D3](D03-formalism.md) | Formalism |
| [D4](D04-governance.md) | Governance |
| [D5](D05-kb-freshness.md) | KB Freshness |
| [D6](D06-multi-location.md) | Multi-location |
| [D7](D07-sensor-naming-reporting-context.md) | Sensor Naming & Reporting Context |
| [D8](D08-zigbee-runtime-catalog-strategy.md) | Zigbee Runtime & Catalog Strategy |
| [D9](D09-tiny-helpdesk-kb-policy.md) | Tiny Helpdesk KB Policy |
| [D10](D10-external-platform-import-pipeline.md) | External Platform Import Pipeline |
| [D11](D11-family-hub-cabin-orchestration-boundary.md) | Family Hub / Cabin Orchestration Boundary |
| [D12](D12-guest-access-non-google-auth.md) | Guest Access & Non-Google Auth |
| [D13](D13-service-level-data-lineage.md) | Service-Level Data Lineage |
| [D14](D14-kiosk-auth-model-public-read-tier-cabins.md) | Kiosk Auth Model — Public Read Tier + CabinSession |
| [D15](D15-energy-device-ontology.md) | Energy Device Ontology |
| [D16](D16-reporting-topics-ia.md) | Reporting Topics IA |
| [D17](D17-place-room-graph-edge-and-product-lineage-tier.md) | Place/room graph edge; `data_class: product` lineage tier |
| [D18](D18-camera-derived-media-entity-naming.md) | Camera-derived media entity naming and download/access-log provenance |
| [D19](D19-local-telemetry-backup-log-shipping.md) | Local telemetry backup / log-shipping for the `cabin_event` hot tier |
| [D20](D20-live-mqtt-tile-read-only-sse-relay.md) | Live MQTT tile: read-only SSE relay |
| [D21](D21-device-self-discovery-keyless-web-search.md) | Device self-discovery lookup: keyless web search |
| [D22](D22-demo-access-full-app-read-only-preview.md) | Demo Access — full-app read-only preview |
| [D23](D23-the-m920q-is-the-head-for-both-locations.md) | The M920q is the head for both locations; there is no Home Assistant at Home |
| [D24](D24-location-roles-primary-and-maintenance.md) | Location roles: primary and maintenance |
| [D25](D25-vault-commits-to-main-a-narrow-exemption.md) | Vault commits to `main`: a narrow exemption for rotate-secrets |
| [D27](D27-ontology-driven-context-metadata-human-c.md) | Ontology-driven context: metadata, human concepts and assignable actions |
| [D28](D28-physical-unit-type-naming-convention-mid.md) | Physical unit type-naming convention; Midea Cube and Cloudline S6 HVAC integration |
| [D29](D29-ontology-drives-device-adds-and-check-in.md) | Ontology drives device adds and check-ins: staged catalog, unknown devices held, version-checked adjudication |


---

*Full decision content is in the individual files linked above. The axioms (AX), naming canon (RC), and WSJF formula (WS) remain in this file above.*
