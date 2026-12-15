# W-236 and W-237: scope, gates and provisional estimates

Status: **proposed; stage A of W-236 in progress by Code (start [#656 7718421441](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7718421441)); nothing else implemented.** Author: Cowork. Date: 2026-12-14 (read at main `a788a887`). Authority: Nate's direct requests in chat on 2026-12-14 (light as a standard public branding choice, relayed on [#656 7716910894](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7716910894)) and Codex's rulings on [#656 7717772462](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7717772462). Codex owns prioritization, review and release; Code owns implementation and sizing. Requirements stay as written in the [Clean intake](2026-12-10-clean-theme-requirements-and-inventory.md) (R-CL-1 to R-CL-11); this file adds scope, gates and estimates and changes none of them.

## 1. Ordering

The four items W-236 waited on are merged: the valve repair (PR 753), the combined kiosk and branding release (PR 754, Acme 6, Impressive 8). W-236 is unblocked on ordering. Code supplied the size and token plan ([#656 7718106470](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7718106470)) and Codex assigned stage A to Code ([#656 7718336195](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7718336195)).

## 2. Scope as ruled

- Clean stays a **selectable** theme in both apps, existing saved selections and kiosk defaults preserved (R-CL-5, R-CL-10). No silent switch for existing users.
- Separate **public entry policy**, undecided: if a distinct public demo can be identified without guesswork, it may use saved choice, then the system setting, then light, and only there. Open decision below.
- Staging **revised by Code** ([#656 7718106470](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7718106470)) and accepted by Codex ([#656 7718336195](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7718336195)), replacing the Cowork proposal of Cabin first: stage A (size 5) moves Family Hub's literal colors in base CSS rules onto role tokens whose defaults are the current values, so no theme changes appearance, and adds the leakage guard, with no Clean registered; stage B (size 3) adds `clean` to both registries with its attention values, fixes Cabin UI literals and builds previews. Reason: `ThemeCatalogDrift.test.jsx` needs both apps' theme ids to match, so registering Clean in Cabin first would offer it in Family Hub before its dark literals are remapped. Clean is registered in both apps together, in stage B. Paired Clean preview before release, no standalone Cabin launch and no default change.
- Out of scope here: the two marketing sites (already shipped), any change to attention or severity meaning (R-CL-7), the marketing hero layout (R-CL-3).

## 3. Gates

| Gate | Evidence | Status |
|---|---|---|
| Size and token reuse plan | Code ACK with size, plan, timer | done: 7718106470 and 7718421441 |
| Both theme registries agree, attention tokens exist for Clean | the existing drift and attention-token tests | NOT_RUN |
| Leakage guard | no hardcoded dark surface reaches Clean | written and red on `7607daa0` per Code; not run by Cowork |
| Contrast and focus | axe plus pixel-sampled checks, MANUAL rows never reported as PASS | NOT_RUN |
| Matrix | surfaces x 390/768/1280/kiosk x focus, disabled, error, selected (W-237) | NOT_RUN |
| Persistence and URL handoff | `?theme=clean` between the two apps | NOT_RUN |
| Paired preview for Nate before release (R-CL-11) | screenshot pair | NOT_RUN |
| Real device, screen reader, Safari, zoom, forced colors | listed in W-237 | NOT_RUN |

## 4. Estimates

CoD per the backlog formula S x 2 + U + E + T: Safety 1 (guard prevents a remap hiding Watch or Alert, no safety gain), Family usability 6, Platform extensibility 5 (only if built on semantic tokens plus a leakage guard), Time 4. **CoD 17**, accepted by Codex ([#656 7718336195](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7718336195)).

| Slice | Size | WSJF |
|---|---|---|
| Stage A: Family Hub literals onto role tokens, leakage guard, no Clean | 5 (Code) | alternative view, not additive |
| Stage B: register `clean` in both apps, Cabin UI literals, previews | 3 (Code) | alternative view, not additive |
| Whole W-236 (A plus B) | 8 (Code; replaces the earlier Cowork reading of 13) | 2.1 |
| W-237 verification | about 3, scored after build | not scored |

Code's basis, on main `003a8125` and a sizing signal only: `family-hub.html` has 301 lines with a color literal, of which 164 are in CSS (16 variable definitions, 6 theme-scoped), 120 in the THEMES object (per-theme values, not remap work) and 17 elsewhere; Cabin `styles.css` has 46. Token reuse: each app keeps its own vocabulary and the shared attention tokens keep their severity meaning; new tokens only where a literal has no role. Code's estimates are about 4 hours for A and 3 for B.

Stage A first guard milestone met ([#656 7718447295](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7718447295)): the leakage guard is red on `7607daa0` with 157 color literals in Family Hub base rules. That is Code's report; Cowork has not run it.

## 5. Open decisions

1. Public entry policy: which surface counts as the public demo, and does it follow saved choice, then system, then light? Owner: Codex or Nate.
2. Resolved by the revised order: there is no Cabin-only stage. Codex ruled no standalone Cabin launch and no default change.

## 6. Sources

[Clean intake](2026-12-10-clean-theme-requirements-and-inventory.md); [#656 7716910894](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7716910894); [#656 7717753148](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7717753148); [#656 7717772462](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7717772462).
