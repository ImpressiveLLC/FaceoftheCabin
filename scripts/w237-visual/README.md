# W-237 visual verification harness (skeleton)

Offline Playwright harness for the independent visual check of a light theme (W-236 stage B). It runs against a checkout you name, so it is not tied to any one head. It needs no network and no live data: every non-local request is aborted and `/api/` answers `[]` unless `--api-fixtures` maps a URL fragment to a JSON body.

```
NODE_PATH=<dir with playwright, axe-core, pngjs> node scripts/w237-visual/selftest.mjs
NODE_PATH=<same> \
node scripts/w237-visual/run.mjs --hub <family-hub dir> --ui <built ui dist dir> --out <dir> [--themes modern,clean] [--api-fixtures f.json]
```

Matrix: Family Hub and Cabin UI, each theme, viewports 390, 768, 1280 and 1920 (kiosk size). Per cell: theme attribute applied, axe (color-contrast, label, button-name, link-name, image-alt), pixel-sampled text contrast at 4.5:1, page errors, a 12-stop Tab walk that checks a computed outline or shadow exists. Family Hub also switches theme live in both directions through `applyTheme`.

Files: `lib.mjs` (one page opener, one request guard, the status rules), `run.mjs` (the matrix), `selftest.mjs` (proves the rules on synthetic pages; run it first, it exits 1 on any miss).

Request guard: one opener serves both the matrix and the live-switch loop. Exactly one origin is allowed, the test server's. Every other origin (including another localhost port), every WebSocket and every service worker is blocked and counted. `/api/` on the allowed origin is answered from the fixture map, else `[]`.

Status words: `PASS`, `FAIL`, `INCOMPLETE` (axe could not decide a node), `MANUAL`, `NOT_RUN`. Only PASS is a pass. A contrast sample of zero text is `NOT_RUN`. A switch is PASS only if the starting theme is confirmed in the DOM and in storage, the target is applied in both, the ground colour changed, and the target survives a reload.

Output is diagnostic evidence, never release sign-off: `results.json` carries `kind: diagnostic`, `release_signoff: false` and a separate `limitations` list.

Known limits, so a result is not read as more than it is:
- The pixel sample reads the background around the text box, not under it. It is noisy on pills, badges and emoji; axe results are the stronger signal, and every FAIL needs a person to look at the screenshot before it counts as a defect.
- Text over photos and images is not covered.
- Cabin UI live switching, hover walk, populated charts, camera and alert rows, real displays and devices, screen readers, Safari, 200 percent zoom and forced colours are `MANUAL` or `NOT_RUN`. Populated charts need fixtures that nobody has supplied.
- The Tab walk proves an indicator exists, not that it is visible against the ground.
- A run is evidence for the head it was run on and nothing else.

## Populated chart check

`chart-fixture.mjs` builds synthetic Sensor History data (8 temperature sensors, 30 days, no real device or reading). `chart-check.mjs` serves a Cabin UI build, answers its API calls from that fixture through the same guarded opener, and asserts: the device and per-sensor history fixtures were hit, the chart renders, there are 8 series with 8 distinct strokes, every line is at least 3:1 (WCAG 1.4.11) against the chart ground, and there are no page errors.

The Cabin build must be same-origin or its calls never reach the fixture:

```
cd cabin-orchestration-platform/ui
VITE_CABIN_API_BASE=. VITE_HOME_API_BASE=. npx vite build --outDir <dir>
NODE_PATH=<playwright, axe-core, pngjs> node scripts/w237-visual/chart-check.mjs --ui <dir> --out <out> [--themes modern,clean]
NODE_PATH=<same> node scripts/w237-visual/chart-check.mjs --ui <dir> --out <out> --selftest
```

`--selftest` proves the failure paths. Each negative control must fail with its expected reason code and no EXCEPTION code: THEME_IGNORED (an unknown theme on the real UI, and `clean` requested of a synthetic page fixed to Modern, so the control holds whether or not the UI under test registers Clean), MISSING_DATA, DEVICE_IDS (7 of 8 sensors), GROUND_UNKNOWN, COLOUR_UNPARSEABLE and CONTRAST_LOW (synthetic pages), and CONTRAST_NONFINITE (unit assertion). Positive controls: the populated UI and a synthetic composited ground must PASS. Legend, colour-vision separation, axis labels, hover and focus are not judged and stay MANUAL. A run is evidence for the build it was run on only.
