# Optional Unicorn Pong entry

Local preview integration for Cabin UI and Family Hub. No idle activation,
backend calls, device commands, or saved screensaver preference. Existing
logos, crests, favicons and tree assets remain unchanged.

- Cabin: a small entry at the bottom of the scrolling panel content, excluded
  from demo-token views to preserve their existing no-image camera placeholder.
- Family Hub: a small marked entry in Settings > Display.
- Family Hub's lower photo-navigation banner no longer carries a mark
  (removed 2026-12-10 with the unicorn branding; the earlier 24px decorative
  image shared the photo counter's space). It adds no second screensaver
  launch control; photo navigation remains unchanged.
- Both buttons are labelled **Unicorn Pong screensaver**, announce a dialog,
  and use the window mark `brand/window-mark.svg` (red, blue and amber overlapping browser windows) as a decorative 32px mark. The earlier unicorn-head mark (2026-12-09) is retained at `docs/brand-archive/unicorn-head-2026-12-09.svg`, not served.
- The shared classic script delegates `[data-unicorn-pong]` clicks, so it
  supports React mounting or remounting after the script loads. Do not load
  another copy in a React effect. Opening is exclusively user initiated.
- Escape closes Pong and returns focus without changing kiosk mode or
  closing the originating Family Hub settings. Existing Escape behavior
  outside a handled dialog is preserved.

## Sky phases

The shared module uses the viewing device's local clock (`Date.getHours()`):
dawn 05:00–08:00, day 08:00–17:00, sunset 17:00–20:00, and night 20:00–05:00.
Each boundary starts the next phase. These are fixed-hour visual palettes,
not planetary or astronomical sunrise/sunset calculations. There is no
geolocation request, property-location lookup, or latitude/longitude input.

## Asset ownership and locations

Canonical shared module and brand asset are supplied by the parent lane in
the sibling `AcmeOptix/dist/` checkout. Copy the JS/CSS without modification;
request shared behavior changes from that owner.

| Asset | Cabin static directory | Family Hub static directory |
| --- | --- | --- |
| `unicorn-pong.js`, `unicorn-pong.css` | `cabin-orchestration-platform/ui/public/` | `family-hub/` |
| `brand/window-mark.svg` | `cabin-orchestration-platform/ui/public/brand/` | `family-hub/brand/` |

The SVG is drawn from the supplied AcmeOptix reference sheet (geometry and colours), 2026-12-10.
Cabin's Vite build copies public assets; Family Hub's Dockerfile explicitly
includes these files. Family Hub's immutable asset cache requires updating
the HTML version query when replacing JS/CSS. Entry styling is local to each
app, separate from the shared module.

## Local checks

- Cabin: `npm test -- src/UnicornPongEntry.test.jsx src/KioskControls.test.jsx`
  checks delayed React mounting, ten minutes without activation, click
  delegation, focus return, kiosk preservation and remounting.
- Cabin: `npm run build` checks production bundling and static asset output.
- Family Hub: `npm run test:unicorn-pong` exercises the actual HTML and script
  in Chromium at 390px and 1280px, with remote requests blocked. Checks optional entry,
  lower-banner SVG visibility and no overflow at 390px, keyboard activation, reduced motion, Escape, focus return,
  preservation of kiosk/settings, and reopening without a duplicate dialog.
  The normal `npm test` also includes this check.
- Outside Pong, Escape retains the original behavior: Cabin exits kiosk;
  Family Hub desktop closes the focused activity first, then exits kiosk on
  the next Escape. Mobile closes settings and exits kiosk on the same Escape.
- The Cabin suite asserts byte equality of the JS, CSS and SVG copies against
  Family Hub using Node's built-in filesystem API; no dependency is added.

## CI inclusion

`kiosk-family-hub.yml` builds and runs `family-hub/test/Dockerfile`, whose
command is `npm test`. `deploy-family-hub.yml` uses that same image before
deployment. Both therefore include `test/unicorn-pong.js` through package.json.
Cabin PR checks (`kiosk-cabin-ui.yml`) run `npm test`, including the entry and
mirror tests. This is verified workflow wiring, not a claim of a remote CI run.

The Cabin test image copies the mirrored JS/CSS into `/family-hub/` and the
SVG into `/family-hub/brand/`, matching the equality test's paths from `/app`.
The Family Hub test image copies its entire build context, including these
assets and the new test, and invokes `npm test`.

The parent owns final visual verification. No push, merge or deployment is
part of this local integration assignment.
