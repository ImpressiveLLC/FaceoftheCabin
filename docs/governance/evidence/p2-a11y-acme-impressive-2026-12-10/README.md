# P2 accessibility evidence: AcmeOptix and Impressive public sites, 2026-12-10

Status: evidence record, **not a conformance claim**. Produced by Cowork, read-only, no repo write to either site, no login, no form submit. Reviewer: Codex. Hub thread: FaceoftheCabin#656. Delivery records: AcmeOptix#4, impressive-llc-site#3.

This repairs the reproducibility gap Codex named on #656 (7576317846): the first A6 and A8 receipts (7575822840, 7576197426) held their raw data only in a sandbox and keyed rows by repeated selectors. Those first-pass files are kept under `superseded-first-pass/` for traceability only and are not an acceptance baseline.

## Source and environment

- Captured: 2026-12-10T05:58:11.227188+00:00 (UTC). Pages: https://acmeoptix.com/ and https://www.impressive.llc/ as served; Acme is the site after PR5 merge 51eb7421 / Worker 2dfb0c0b as Codex recorded; Impressive is the public URL, not a named Sites version.
- Chromium 158.0.8127.36, Playwright 1.63.0, Python 3.13.18, axe-core 4.10.2 (file sha256 b511cd9dec01c76f4b2ad1723b66b6db37d4c2eb4ed199076e1829d9ee7b75e3).
- Script `a11y_evidence.py` sha256 5d74545e75045e107bb9bff660acde02623a44dd1bbb475df4852ca2c6b8c97e.
- Provenance limit: these five SHA-256 values (the script and the four canonical JSON files) match their committed files. They do not cover every file in the folder: the `superseded-first-pass/` and `verification-acme-pr5/` supplements are pinned by Git only. The page HTML hashes below cover the A6 visits only; the A8 separate page loads and the Impressive light-theme capture are not hashed. No CI ran on this PR, so there is no CI pass.
- Run: `AXE_PATH=<axe.min.js> python3 a11y_evidence.py <out_dir>` (needs playwright, chromium, numpy, pillow). Output is the four JSON files below. A rerun will differ if the sites changed; compare `meta.json` page hashes first.

## Files and full SHA-256

| File | Rows | sha256 |
|---|---|---|
| meta.json | - | 625ea4ccbc00047200d9f2bf8588f45e6ff834c1760cffd1cfcd2f42b824c2cb |
| a6_targets.json | 1266 | 72abe8f88d352e2824c51117b2043532f63bc24895b6deaf19675e8fabe3d3a3 |
| tiny_text.json | 932 | bcd653b0c705faf3265f1918e11e632f310a2b050e1cbc001649bebfc49055fd |
| a8_contrast.json | 1212 | 568c6a88258b25121476957822f51f7436490c3c6328357cc15cb61333b3de04 |

Per page and state sha256 of the rendered HTML (as serialized by the browser, not the network bytes) are in `meta.json` under `page_html_sha256`, for the A6 visits only.

## Row identity and state

- A6 identity: `site | vp | state | id` where `id` is the full structural path from `html` with `:nth-of-type` indexes (unique within a page; verified, 0 duplicates). Text, aria-label, aria-labelledby and href are recorded as context only.
- A8 identity: `site | state | vp | axe | id | axe_target` (0 duplicates).
- Viewports: 1280, 390, 320 for A6 and tiny text; 1280 and 390 for A8. Impressive light theme (theme button clicked) is a separate A8 state at 1280. Acme has no theme toggle. Focus and hover states are NOT recorded.
- A6 states: `default` (as loaded) and `details-open` (every `<details>` set open by script). **Caveat found in the data:** some rows are still inside a closed details after the attempt (cause not determined; an accordion handler is one possibility I did not test), so `details-open` is not fully open. Use the per-row fields `rendered` and `inClosedDetails`, not the state label, to know whether a row was visible. Rows with `rendered:false` (for example `hidden` device-detail table rows) are not tested and are NOT passes.

## A6 target geometry: counts by state (rendered rows only)

**The table below is the raw script classification, not a count of actionable failures.** The FAIL column includes rows whose recorded blocker was itself inside a closed details (see the UNCONFIRMED rows below) and rows seen only in the partly-open `details-open` state. Raw observations are preserved unchanged in `a6_targets.json`.

Rule applied: 24 CSS px both dimensions passes; below that, inline-in-text links are an MANUAL exception, and the rest get a scripted 2.5.8 circle test. Screening result, not a determination.

| Site | Viewport | State | pass-size | pass-spacing | inline MANUAL | FAIL | not rendered |
|---|---|---|---|---|---|---|---|
| acme | 1280 | default | 102 | 10 | 5 | 16 | 40 |
| acme | 1280 | details-open | 102 | 11 | 5 | 15 | 40 |
| acme | 390 | default | 110 | 10 | 5 | 8 | 40 |
| acme | 390 | details-open | 110 | 11 | 5 | 7 | 40 |
| acme | 320 | default | 115 | 10 | 4 | 4 | 40 |
| acme | 320 | details-open | 115 | 11 | 4 | 3 | 40 |
| imp | 1280 | default | 26 | 10 | 0 | 0 | 2 |
| imp | 1280 | details-open | 26 | 10 | 0 | 0 | 2 |
| imp | 390 | default | 26 | 6 | 0 | 0 | 6 |
| imp | 390 | details-open | 26 | 6 | 0 | 0 | 6 |
| imp | 320 | default | 26 | 6 | 0 | 0 | 6 |
| imp | 320 | details-open | 26 | 6 | 0 | 0 | 6 |

### Acme FAILs that are rendered and not inside a closed details (screening candidates, not confirmed failures)

| Viewport | Identity (tail) | Text | Size |
|---|---|---|---|
| 1280 | `tion#board:nth-of-type(3)>div:nth-of-type(2)>div#scen-view:nth-of-type(2)>a:nth-of-type(1)` | Try the leak walkthrough | 173.69x20 |
| 1280 | `-of-type(1)>tbody:nth-of-type(1)>tr:nth-of-type(3)>th:nth-of-type(1)>button:nth-of-type(1)` | CLOUDLINE S6 inline fan | 183.39x23.7 |
| 1280 | `-of-type(1)>tbody:nth-of-type(1)>tr:nth-of-type(5)>th:nth-of-type(1)>button:nth-of-type(1)` | Air King E130S exhaust fan | 195.64x23.7 |
| 1280 | `-of-type(1)>tbody:nth-of-type(1)>tr:nth-of-type(7)>th:nth-of-type(1)>button:nth-of-type(1)` | AcmeOptix relay control box | 206.41x23.7 |
| 1280 | `nth-of-type(5)>details:nth-of-type(4)>ul:nth-of-type(1)>li:nth-of-type(1)>a:nth-of-type(1)` | Trane Tracer SC+ | 116.66x19 |
| 1280 | `nth-of-type(5)>details:nth-of-type(4)>ul:nth-of-type(1)>li:nth-of-type(2)>a:nth-of-type(1)` | Trane controls overview | 159.91x19 |
| 1280 | `nth-of-type(5)>details:nth-of-type(4)>ul:nth-of-type(1)>li:nth-of-type(3)>a:nth-of-type(1)` | Honeywell building management | 219.11x19 |
| 1280 | `nth-of-type(5)>details:nth-of-type(4)>ul:nth-of-type(1)>li:nth-of-type(4)>a:nth-of-type(1)` | Honeywell open BMS standards | 210.78x19 |
| 320 | `tion#board:nth-of-type(3)>div:nth-of-type(2)>div#scen-view:nth-of-type(2)>a:nth-of-type(1)` | Try the leak walkthrough | 173.69x20 |
| 320 | `nth-of-type(5)>details:nth-of-type(4)>ul:nth-of-type(1)>li:nth-of-type(1)>a:nth-of-type(1)` | Trane Tracer SC+ | 116.66x19 |
| 320 | `nth-of-type(5)>details:nth-of-type(4)>ul:nth-of-type(1)>li:nth-of-type(2)>a:nth-of-type(1)` | Trane controls overview | 159.91x19 |
| 390 | `tion#board:nth-of-type(3)>div:nth-of-type(2)>div#scen-view:nth-of-type(2)>a:nth-of-type(1)` | Try the leak walkthrough | 173.69x20 |
| 390 | `nth-of-type(5)>details:nth-of-type(4)>ul:nth-of-type(1)>li:nth-of-type(1)>a:nth-of-type(1)` | Trane Tracer SC+ | 116.66x19 |
| 390 | `nth-of-type(5)>details:nth-of-type(4)>ul:nth-of-type(1)>li:nth-of-type(2)>a:nth-of-type(1)` | Trane controls overview | 159.91x19 |
| 390 | `nth-of-type(5)>details:nth-of-type(4)>ul:nth-of-type(1)>li:nth-of-type(3)>a:nth-of-type(1)` | Honeywell building management | 219.11x19 |
| 390 | `nth-of-type(5)>details:nth-of-type(4)>ul:nth-of-type(1)>li:nth-of-type(4)>a:nth-of-type(1)` | Honeywell open BMS standards | 210.78x19 |

**UNCONFIRMED (4 rows).** Four of the rows above cite a blocker that the saved data records as inside a closed details, so the script's spacing verdict rests on a neighbour that was not rendered for a person: 1280 `details-open` CLOUDLINE S6 inline fan, Air King E130S exhaust fan, AcmeOptix relay control box; and 320 `default` "Try the leak walkthrough". Their raw `FAIL` is kept in the JSON; their verdict here is UNCONFIRMED. They are not promoted to PASS: the saved rows omit x/y coordinates, so a corrected offline spacing test is not possible.

At 1280 and 390 `default`, "Try the leak walkthrough" (173.69x20) is the only rendered Acme candidate, and its recorded blocker ("How it works") was rendered. The 19px source links and 23.7px device-table buttons appear as candidates only in the `details-open` state, which was not fully open (see above). The first pass's higher counts included hidden and closed-details rows. Impressive: no FAIL in any state. None of this is a conformance finding.

## A8 contrast dispositions

Method: element text made transparent, the element's box screenshotted, text colour (with opacity) composited over every sampled pixel; PASS needs the worst pixel to meet 4.5:1 (3:1 large text); FAIL only if the best pixel is below; otherwise MANUAL. The box is larger than the glyphs, so PASS is conservative. Nodes include axe violations, incomplete and passes, so every PASS has an identity row.

| Site | State | Viewport | PASS | FAIL | MANUAL | axe passes nodes |
|---|---|---|---|---|---|---|
| acme | default | 1280 | 318 | 0 | 23 | 295 |
| acme | default | 390 | 312 | 0 | 29 | 333 |
| imp | default | 1280 | 147 | 6 | 27 | 135 |
| imp | default | 390 | 133 | 6 | 31 | 126 |
| imp | light | 1280 | 147 | 13 | 20 | 129 |

Arrow and symbol glyphs are classified in the file with `ariaHidden`, `insideInteractive` and `ownText` per row, so a decorative glyph (aria-hidden, inside a labelled control) can be separated from a meaningful one before any non-text criterion is applied; this file does not make that decision.

## Not run

Focus and hover states, 1.4.11 graphic and border contrast, glyph-mask sampling, screen readers, Safari, real devices, true 400 percent zoom, forced-colors on a real OS. Tiny text (`tiny_text.json`, font-size under 12px) is an inventory of legibility candidates, not failures.

## Independent verification of Acme PR5 (verification-acme-pr5/)

Scripts `v2.py` (live-vs-merged identity, keyboard walk), `v3.py` and `v4.py` (first attempts, kept; they looked at the hidden camera dialog and a role-name Close lookup and reported a false Screen Saver failure), `v5.py` (the corrected Screen Saver open/close/Escape/Pause run). Outputs `v2.json`, `v4.json`, `v5.json`. The finding on #656 comment 7576701532 (live HTML equals merged dist except CRLF and Cloudflare's injected Web Analytics beacon) is a reviewer observation: the comparison itself is not included in this folder, and `v2.json` records unequal raw hashes before normalization. Read it as a screening observation, not a reproducible artifact.

Acceptance sought: screening evidence with the provenance limits above, not historical exact replay and not conformance.
