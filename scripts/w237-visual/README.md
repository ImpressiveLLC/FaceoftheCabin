# W-237 visual verification harness (skeleton)

Offline Playwright harness for the independent visual check of a light theme (W-236 stage B). It runs against a checkout you name, so it is not tied to any one head. It needs no network and no live data: every non-local request is aborted and `/api/` answers `[]` unless `--api-fixtures` maps a URL fragment to a JSON body.

```
NODE_PATH=<dir with playwright, axe-core, pngjs> \
node scripts/w237-visual/run.mjs --hub <family-hub dir> --ui <built ui dist dir> --out <dir> [--themes modern,clean] [--api-fixtures f.json]
```

Matrix: Family Hub and Cabin UI, each theme, viewports 390, 768, 1280 and 1920 (kiosk size). Per cell: theme attribute applied, axe (color-contrast, label, button-name, link-name, image-alt), pixel-sampled text contrast at 4.5:1, page errors, a 12-stop Tab walk that checks a computed outline or shadow exists. Family Hub also switches theme live in both directions through `applyTheme`.

Status words: `PASS`, `FAIL`, `MANUAL`, `NOT_RUN`. `MANUAL` and `NOT_RUN` are never reported as PASS.

Known limits, so a result is not read as more than it is:
- The pixel sample reads the background around the text box, not under it. It is noisy on pills, badges and emoji; axe results are the stronger signal, and every FAIL needs a person to look at the screenshot before it counts as a defect.
- Text over photos and images is not covered.
- Cabin UI live switching, hover walk, populated charts, camera and alert rows, real displays and devices, screen readers, Safari, 200 percent zoom and forced colours are `MANUAL` or `NOT_RUN`. Populated charts need fixtures that nobody has supplied.
- The Tab walk proves an indicator exists, not that it is visible against the ground.
- A run is evidence for the head it was run on and nothing else.
