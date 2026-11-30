# D8 — Zigbee Runtime & Catalog Strategy

> Part of [ontology-decisions.md](ontology-decisions.md). See that file's header for edit rules, axioms and WSJF formula.


done

### Decisions

- **Catalog blind spots only** — not operational fallback. Z2M is healthy; problem is description richness.
- **No second coordinator now** — WSJF backlog. Trigger: actual Z2M pairing failure. ZHA quirk signatures used as reference data only.
- **Priority failure mode:** wrong identity / missing capability. Next anticipated: Tuya variant ambiguity.

### Enrichment Policy

| Question           | Decision                                                                                                                                                       |
|--------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Cost tolerance     | Zero recurring for cabin. Small capped budget for home-location clone. Config-driven, disabled by default. Explicit approval per lookup.                       |
| Enrichment trigger | On-demand only. Never automatic on pairing.                                                                                                                    |
| Privacy            | Send only sanitized hardware fingerprints externally: manufacturer, model, endpoints, clusters. Never cabin names, IPs, friendly names, or behavioral history. |
| Activation         | Enrichment may propose a definition or capability. Must never automatically activate automations or safety-sensitive commands.                                 |

### Evidence Ledger Architecture ledger model — 2026-09-01

All four evidence layers are preserved as separate assertions. A resolved operational view is computed on top — no layer overwrites another. Disagreements between layers are retained and visible.

1.  **Live runtime evidence** — Z2M bridge/devices, observed attributes. Highest operational authority.
2.  **Independent community candidates** — ZHA quirks, deCONZ DDFs, Blakadder. Reference data only; stored but never auto-applied.
3.  **Local reviewed overrides** — human-approved external converters with source + checksum. Overrides the resolved view when present; does not delete other assertions.
4.  **Vendor documentation** — reference only. Never sufficient alone for safety-sensitive behavior. Does not outrank empirical observation in the resolved view.

**Resolved view:** computed from the ledger at query time. Runtime evidence wins for operational answers; vendor docs inform description fields only. Conflicting assertions surface as explicit flags, not silent overrides.

**Hard gates:** Zero fabricated sources. Zero automatic safety-action changes.

------------------------------------------------------------------------

