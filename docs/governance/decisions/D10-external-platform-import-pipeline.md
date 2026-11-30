# D10 — External Platform Import Pipeline

> Part of [ontology-decisions.md](ontology-decisions.md). See that file's header for edit rules, axioms and WSJF formula.


done

**Resolution:** Import from external platforms preserves user language as permanent metadata. AI translation proposes ontology vocabulary. User confirms before any `entity_id` persists.

### Platform Priority (WSJF)

| \#  | Platform                       | Rationale                                                           |
|-----|--------------------------------|---------------------------------------------------------------------|
| 1   | **Matter / Thread**            | Open standard, hardware-level, no vendor auth required              |
| 2   | **Google Nest SDM**            | Largest installed base for security + climate; SDM API stable       |
| 3   | **SmartThings**                | High DIY overlap; device graph structured; API integration-friendly |
| 4   | **Ring**                       | Dominant residential security; rich motion/camera event model       |
| 5   | **Philips Hue**                | Largest Zigbee-adjacent installed base; local API (no cloud)        |
| 6–n | Apple HomeKit, Lutron, Ecobee… | Backlog — re-WSJF when adoption data warrants                       |

### Import Flow

    External platform → PlatformImportProvider → raw import record
      → AI translation layer → proposed ontology mapping
      → user confirmation screen → entity persisted with provenance

Raw import record preserves verbatim: `original_name`, `original_location`, `original_platform`, `original_id` — permanent on the entity, never overwritten. Provenance tag: `imported:platform_name` (fifth evidence-architecture tag).

### Constraints

- Never automatic; never overwrite confirmed entity_ids on re-import
- Enrichment may propose, never activate safety-sensitive behavior
- `original_name` and `original_location` are local-only — never sent externally
- Matter adapter has no vendor-cloud OAuth dependency (uses commissioning credentials and fabric certificates natively); cloud OAuth adapters require Vaultwarden (Sprint 3+)
- **Paywall re-score (2026-09-01):** Nest SDM (+3 complexity, Google Cloud OAuth + Works-with-Google fee) and HomeKit (+3 complexity, Apple Developer Program \$99/yr — redundant once Matter is live) are deferred. Sprint 3 = SmartThings + Ring (no hard paywall). Sprint 4 = Matter + Nest SDM if still wanted; HomeKit deferred indefinitely.

------------------------------------------------------------------------

