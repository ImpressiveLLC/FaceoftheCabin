# W-236 and W-237: scope, gates and provisional estimates

Status: **proposed, docs only, nothing implemented.** Author: Cowork. Date: 2026-12-14 (read at main `a788a887`). Authority: Nate's direct requests in chat on 2026-12-14 (light as a standard public branding choice, relayed on [#656 7716910894](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7716910894)) and Codex's rulings on [#656 7717772462](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7717772462). Codex owns prioritization, review and release; Code owns implementation and sizing. Requirements stay as written in the [Clean intake](2026-12-10-clean-theme-requirements-and-inventory.md) (R-CL-1 to R-CL-11); this file adds scope, gates and estimates and changes none of them.

## 1. Ordering

The four items W-236 waited on are merged: the valve repair (PR 753), the combined kiosk and branding release (PR 754, Acme 6, Impressive 8). W-236 is unblocked on ordering. Still open: Code's size estimate and token reuse plan, asked for by 18:15 CST ([#656 7717772462](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7717772462)); no implementation is assigned until then.

## 2. Scope as ruled

- Clean stays a **selectable** theme in both apps, existing saved selections and kiosk defaults preserved (R-CL-5, R-CL-10). No silent switch for existing users.
- Separate **public entry policy**, undecided: if a distinct public demo can be identified without guesswork, it may use saved choice, then the system setting, then light, and only there. Open decision below.
- Staging proposed by Cowork and accepted provisionally by Codex: stage 1 tokens, theme registration, Cabin UI and a leakage guard; stage 2 the Family Hub literal-color remap behind that guard. Code may replace this.
- Out of scope here: the two marketing sites (already shipped), any change to attention or severity meaning (R-CL-7), the marketing hero layout (R-CL-3).

## 3. Gates

| Gate | Evidence | Status |
|---|---|---|
| Size and token reuse plan | Code ACK with size, plan, timer | NOT_RUN |
| Both theme registries agree, attention tokens exist for Clean | the existing drift and attention-token tests | NOT_RUN |
| Leakage guard | no hardcoded dark surface reaches Clean | NOT_RUN |
| Contrast and focus | axe plus pixel-sampled checks, MANUAL rows never reported as PASS | NOT_RUN |
| Matrix | surfaces x 390/768/1280/kiosk x focus, disabled, error, selected (W-237) | NOT_RUN |
| Persistence and URL handoff | `?theme=clean` between the two apps | NOT_RUN |
| Paired preview for Nate before release (R-CL-11) | screenshot pair | NOT_RUN |
| Real device, screen reader, Safari, zoom, forced colors | listed in W-237 | NOT_RUN |

## 4. Provisional estimates (Cowork, proposed; Codex ratifies; Code supplies Size)

CoD per the backlog formula S x 2 + U + E + T: Safety 1 (guard prevents a remap hiding Watch or Alert, no safety gain), Family usability 6, Platform extensibility 5 (only if built on semantic tokens plus a leakage guard), Time 4. **CoD 17**, accepted provisionally by Codex.

| Slice | Size (Cowork reading of intake counts only) | WSJF |
|---|---|---|
| Stage 1: tokens, registry, Cabin UI, guard | 3 | 5.7 |
| Stage 2: Family Hub remap | 8 | 2.1 |
| Whole | 13 | 1.3 |
| W-237 verification | about 3, scored after build | not scored |

Basis: Cabin `styles.css` has 20 literal-color declarations outside token definitions (10 dark-leaning); `family-hub.html` has 237 (163 dark-leaning) plus JS-side colors. These are grep counts from the intake, not a defect list. Code's estimate replaces these.

## 5. Open decisions

1. Public entry policy: which surface counts as the public demo, and does it follow saved choice, then system, then light? Owner: Codex or Nate.
2. Whether stage 1 may ship alone if the public surface is the Family Hub.

## 6. Sources

[Clean intake](2026-12-10-clean-theme-requirements-and-inventory.md); [#656 7716910894](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7716910894); [#656 7717753148](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7717753148); [#656 7717772462](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7717772462).
