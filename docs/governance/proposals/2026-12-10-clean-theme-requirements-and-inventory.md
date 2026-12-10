# Clean theme for Cabin UI and Family Hub: requirements, token and surface inventory, WSJF inputs

Status: **proposed intake, not implemented.** Author: Cowork. Authority: Nate's direct requirement as relayed by Codex PMO on #656 (comment 7581209145, 2026-12-10 03:19 CST), read here; queue ruling 7581249631. Codex owns prioritization, exact-head review and release; Code owns implementation and sizing. This file allocates UC-30, W-236 and W-237 under the registry rule (highest on main d132e87e and in open PRs 712, 753, 754 is W-235 and UC-29) and scores nothing.

## 1. What was asked (Nate, via Codex)

Add a selectable theme named **Clean** to the existing theme mechanism of both apps on unicornpingpong.com (Cabin UI and Family Hub), matching the light marketing aesthetic in the supplied screenshot, which is the visual authority.

Hard requirements from the source comment, numbered here for traceability:

| ID | Requirement |
|---|---|
| R-CL-1 | White and subtly off-white backgrounds, light card surfaces, strong dark text. |
| R-CL-2 | Keep existing fonts and basic brand colors; fine pin-stripe card borders; restrained trim highlights. |
| R-CL-3 | Do not import the marketing hero layout or the decorative diagram into operational screens. |
| R-CL-4 | Add Clean to the existing theme mechanism, reusing shared semantic tokens where possible. |
| R-CL-5 | Preserve every existing theme and every saved selection. Do not make Clean the default. |
| R-CL-6 | Coherent on all Cabin and Family Hub routes, dialogs, navigation, charts, controls and kiosk states. |
| R-CL-7 | Preserve status and alert severity meaning, ontology-driven meaning, icons and shapes, freshness labels and behavior. Re-map colors for readable contrast, never the meaning. |
| R-CL-8 | Charts, focus rings, and disabled, error and selected states stay distinguishable on white. |
| R-CL-9 | Acceptance evidence: both apps at desktop, mobile and kiosk; theme persistence and navigation coverage; no hardcoded dark surface leaking into Clean; keyboard focus and text/control contrast checks; chart legibility; no spacing or overflow regression; manual and real-device checks listed as not run. |
| R-CL-10 | Existing dark themes keep their behavior. |
| R-CL-11 | Show Nate a paired Cabin/Hub preview before release. |

## 2. What the reference shows (observed by Cowork, file read 2026-12-10)

File `docs/brand-review-inputs-20261210/clean-theme-reference.png` (1510x772, sha256 `1a551d86504e69b65ceca3eab2ae3334976e3bf3017049110f258eda6062b287`). It is a screenshot of the Impressive marketing hero in its light theme; per Nate it is the authority whatever site it resembles. Sampled values (pixel samples, not a design token file):

- Ground `#f5f4ef` (most common pixel by far); ink `#11110f` (primary button fill); hairline and grid rules `#d8d6cd` and `#dacec5`; dotted ring `#d1cfcd`.
- Headline and body are dark on the ground; secondary copy is a mid grey; labels are small tracked capitals.
- Primary button is solid ink with light text, secondary is a 1px ink outline on the ground. Cards are the ground color with a 1px hairline, no heavy shadow.
- Accent hues appear only as thin 1px rings and soft radial tints (red, blue, yellow, violet), not as large fills.

The reference file is not committed anywhere yet; it sits in Nate's connected local folder, so the sha256 above is the identity to check a later copy against.

I did not measure the typefaces; R-CL-2 says keep the app's own fonts, so none are imported.

## 3. Token inventory (read from main d132e87e)

The two apps do not share a vocabulary, which is the main sizing fact.

| | Cabin UI | Family Hub |
|---|---|---|
| Theme source | `ui/src/ThemeProvider.jsx`, `THEMES` object, ids: modern, signal, impressive, lcars, monolith, bluefin, madscience, deepspace, neon80s, pacman, asteroidcity | `family-hub/family-hub.html`, `THEMES` at line 6279, applied by `applyTheme()` |
| Core tokens | `--bg --bg-secondary --bg-tertiary --surface --border --border-focus --text --text-muted --text-dim --accent --accent-hover --success --warning --danger --radius --radius-sm --font-*` | `--night --glass --glass-light --glass-border --shadow --gold --gold-glow --gold-faint --teal --rose --cream --cream-dim --cream-ghost --radius --font-*` |
| Attention layer (W-110) | `--attn-normal/-watch/-alert` plus `-ink`, `--attn-cue-scale`; values must match Family Hub (`attentionTokens.js`) | same names, same values |
| Persistence | localStorage key `cabin-theme`; `?theme=<id>` handoff read on load (`resolveInitialThemeId`) | same key `cabin-theme` (line 6135) |
| Theme-scoped CSS | `[data-theme=...]` blocks in `styles.css`: signal 163, asteroidcity 10, deepspace 7, madscience 5, pacman 1 | `[data-theme=...]` in the inline CSS: signal 54, asteroidcity 34, pacman 6, neon80s 2 |
| Light precedent | asteroidcity (pale cards, light backdrop) | asteroidcity (pale card, crest swap in `applyTheme()`) |

Existing drift and token guards that Clean must satisfy or that will fail until it is added: `ThemeCatalogDrift.test.jsx` (the two apps' theme id sets must match), `AttentionTokens.test.jsx` (the theme list is written out on purpose, so a new theme fails until it has attention tokens), `AttentionCuesDrift`, `ThemePalettes`, `ThemeLayers`, `ThemeTypography`, `ThemeControlStyles`, `SurfaceLayers` and `SurfaceLayersDrift`, `ThemeProvider.test.jsx`.

### Hardcoded-color exposure (rough grep, a sizing signal not a defect list)

- Cabin `styles.css` (3331 lines): 1154 `var(--` uses and 132 `color-mix`; 20 declarations with a literal color outside a token definition, 10 of them literal dark values or black/white alphas. Low exposure.
- Family Hub `family-hub.html` (6894 lines, CSS and JS inline): 237 declaration lines with a literal color outside a token definition, 163 of them dark-leaning literals or black/white alphas. **High exposure**, and the file also has JS-side colors (charts, crest swap). This is where "no dark surface leaking into Clean" will be won or lost.

## 4. Provisional Clean token candidates (to be validated, not final)

Contrast figures are computed (WCAG formula) against ground `#f5f4ef`; they are candidates, not accepted values. Final values must pass the W-111 style guard over every surface the token touches.

| Role | Candidate | on ground | Note |
|---|---|---|---|
| ground / `--bg`, `--night` | `#f5f4ef` | | from reference |
| card / `--surface`, `--glass` | `#ffffff` or `#faf9f5` | | subtly lighter than ground; hairline carries the edge |
| hairline / `--border`, `--glass-border` | `#d8d6cd` | | from reference |
| text / `--text`, `--cream` | `#11110f` | 17+ | from reference ink |
| muted / `--text-muted` | `#5b5d58` | 6.0 | |
| dim / `--text-dim` | needs a darker value than `#7a7c77` | 3.8 (fails 4.5) | do not use for body text |
| accent / `--accent`, `--gold` | `#0568ce` | 4.88 | existing Acme blue; `#1f6feb` is 4.17, below 4.5 for text |
| success / `--success`, `--teal` | `#1a7f37` | 4.57 | |
| danger / `--danger`, `--rose` | `#c41e1e` | 5.33 | `#da2d31` is 4.30 |
| Attention Watch | the W-110 yellow `#fbe729` is **1.14:1** on ground | | as a fill or border it vanishes; Watch needs a dark-ink border or a darker amber, with the existing shape cue kept |
| Attention Normal `#2093e8` and Alert `#f75c3e` | 2.96 and 2.89 | | below 3:1 for non-text; need darker hues or ink outlines on Clean |

Meaning, shapes, icons and freshness labels do not change (R-CL-7); only the hue and ink pairing do, and every change is checked by an attention guard that today lists themes explicitly.

## 5. Surface inventory and cross-app visual matrix

Rows are surfaces to verify independently by Cowork after build; columns are the states in R-CL-9.

| Surface | Cabin UI | Family Hub |
|---|---|---|
| Shell, navigation, mobile bottom nav | Five-panel shell, nav rail with alert state machine | top bar, dock, FABs, settings drawer |
| Theme switcher itself and persistence | `ThemeSwitcher`, `cabin-theme` | settings theme picker, `cabin-theme` |
| Cards and tiles | Device Manager grid, Monitoring KPI tiles, Rules and Alerts cards | calendar, chores, photo, notepad, activity cards |
| Attention and alert rows | Active Conditions, Status Checks, alert history, banner | event pips, chore checkboxes, banners |
| Charts and history | Sensor History, Grafana embed frame, telemetry plots | any chart or counter drawn in JS |
| Dialogs and overlays | Screen Saver dialog, camera clip dialog, guest and demo views | settings, notepad overlay, Screen Saver dialog |
| Forms and controls | config forms, editors, toggles | settings fields, controls |
| Kiosk mode | `.kiosk-mode`, fixed Kiosk switch, launcher | `#kiosk-controls`, kiosk.css |
| Focus, disabled, error, selected states | all | all |
| Images and marks | window mark on a light ground, Hodgson crest | crest swap in `applyTheme()` |

Viewports for the matrix: 390, 768, 1280, and the kiosk monitor sizes already used by PR 754 (1366x768, 1440x900, 1920x1080). Both apps get the same URL-handoff check (`?theme=clean` from one app to the other).

## 6. Acceptance method and honest limits

Per surface and state: a screenshot pair (Clean and the previous theme), keyboard focus walk, axe color-contrast, and pixel-sampled contrast for text and controls with the same PASS / FAIL / MANUAL rule used in the PR 752 evidence (a MANUAL row is never reported as PASS). Not covered by this plan and to be listed NOT_RUN in the verification record: real devices, screen readers, Safari, true 400 percent zoom, forced-colors on a real OS, print.

## 7. Dependencies and ordering

- Codex queue decision: build after the valve repair (PR 753) and the combined kiosk and branding release (PRs 754, Acme 6, Impressive 8). Do not enlarge those PRs.
- Needs Code's bounded implementation estimate and token reuse proposal (pending); this file does not size the build.
- The Family Hub inline-CSS exposure (section 3) suggests a staged build: tokens and theme registration first, then Family Hub literal-color remap behind a leakage guard. That is a proposal for Code to accept or replace.

## 8. WSJF inputs (proposed, not a score)

Per backlog formula CoD = S x 2 + U + E + T, size in Fibonacci. Cowork proposes component reasoning only; Codex ratifies; Code supplies Size. No total or WSJF is stated here.

- **Safety Value:** low but not zero. Clean adds no safety function, yet a bad remap can hide Watch or Alert on white (section 4), so the guard work is risk containment, not a safety gain.
- **Family Usability:** explicit Nate requirement; useful in daylight and on kiosk glass.
- **Platform Extensibility:** moderate, if Clean is built by reusing semantic tokens and adds a leakage guard; low if done as a one-off recolor of Family Hub literals.
- **Time Sensitivity:** Nate asked for it now or later; Codex queued it after the in-flight releases, so no hard date.
- **Size:** unknown until Code's sizing. Cabin looks small, Family Hub looks large (section 3).

## 9. Open questions (none block intake)

1. Is the Clean ground `#f5f4ef` or pure white? The reference is the warm off-white; R-CL-1 allows either. Proposal: off-white ground, white cards.
2. Should Clean be offered in kiosk mode by URL (`?theme=clean&kiosk=1`) from day one? Proposal: yes, it is the same mechanism.
3. Impressive marketing site: no change; Clean is a name in the two apps only.
