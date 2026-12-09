# Mobile workspace acceptance and executable evidence

Date: 2026-12-08 CST. W-234; UC-21, UC-22. Source baseline main9461ddd0. Implements the previously unassigned M1/M2 scope from [ontology enrichment F](2026-12-07-ontology-measurement-enrichment.md#f-read-the-ontology-meaning-on-mobile). Nate authorized confident proxy delivery until a human-testing boundary, then explicitly prioritized testing design and implementation. R9 training/evaluation is not authorized by this work.

## Acceptance trace

| Requirement | Owning input | Automated evidence | Remaining boundary |
|---|---|---|---|
| M1: five named destinations visible without sacrificing phone content width; all others reachable | Nate: Config, Devices, Monitoring, Camera, Ask; existing PANELS and alert levels | `e2e/mobile-layout.spec.js` checks full-width bottom navigation and 44px targets at 375/390/430, both Modern and Signal; `MobileNavigation.test.jsx` checks critical secondary alert indication and selection | Physical-phone reach/comfort and user preference |
| M1: preserve desktop navigation, resizing, keyboard Escape and kiosk exit | Existing destination IDs, KioskControls, viewport transitions | Browser responsive-disclosure/kiosk test; unit Escape/focus test | Touch keyboard and real safe-area behavior |
| M2: reclaim chart width and maintain labels | Existing Sensor History series/units/observed extrema | Real nested Monitoring chart width at least viewport minus60px and height at least65px on those phones; axis labels12px; desktop baseline; body/card overflow assertions | Long-duration visual interpretation on a physical phone |
| M2: remove forced two-column phone layout without requiring unreadable five-column phones | Existing KPI renderer and registry records | At least3 columns at375/390/430; long-name fixture; add/amend/remove registry-shaped devices without changing expected global inventory count | Narrower screens may fit fewer; actual reading density judged by Nate |
| Semantics stay ontology-owned | Compiled `attentionProfiles.json` measurement index, shared KPI/history consumers, registry-shaped attributes | Browser fixture uses generated humidity semantic field; existing ontology parity and measurement mapping tests remain the semantic checks | No new profile, threshold, safety classification or runtime ontology activation |
| CI preserves evidence | Existing Cabin UI PR checks | Locked Playwright dev dependency, Chromium rendered checks after production build, retained failure trace/screenshots; trigger includes UI, ontology, generators and this contract | Hosted exact-head result and production verification reported separately |

The browser fixtures are synthetic and cannot establish live freshness or classification. Test expectations for dimensions and visibility are independently specified here, not generated from the CSS under test. Registry mutations exercise interface structure; they do not substitute for backend binding/version tests or every future sensor type. Existing checks must still pass when definitions change. No private inventory or external service is used by browser fixtures.

## Repair and regression proof

The old mobile style forced two columns; the side rail and nested padding consumed plot width. A separate touch stylesheet also set rail width and overflow. The repair changes the container layout, scopes desktop touch styles, retains native disclosure semantics and uses existing card/history rendering. The chart's467px cap is removed; SVG aspect ratio and all numeric calculations remain unchanged. Three columns fit the tested phone widths; larger and smaller widths adapt by content minimum.

The new browser guard was run against original main App/styles/touch styles and failed at390px: expected full-width390 navigation, observed80. This is regression red/green evidence, not a claim that the first patch was test-first. Early patch checks also found hidden desktop destinations and screenshot inspection found the touch-style override; both received regression assertions before READY.

Run `npm ci`, `npm run build`, `npm test`, then `npm run test:layout` from the UI directory (install Chromium with `npx playwright install chromium` locally; CI installs OS dependencies too). The layout command rebuilds first and refuses an occupied test port, so it cannot silently reuse an old server. Browser tests serve the production build, intercept fixture API responses and block nonlocal services. Tests measure the actual rendered Monitoring view. No production write or login is performed.

## W-235: follow-up testing design sprint, proposed

Goal: make existing requirements recoverable as executable evidence before broader feature expansion. First audit bounded ontology-to-registry-to-Monitoring behavior and report the requirement/source/test/CI/deploy map. Reuse W-105 independent acceptance, W-111 visual checks, W-160 parity and W-228 identity contracts; do not create a duplicate test framework or claim those items complete.

Acceptance: inventory explicit invariants and missing checks; classify gaps by consequence and observed escaped failures; assign each gap an owner, relevant layer and sized repair; independently expected boundary examples must survive generated-fixture changes; demonstrate at least one relevant failing regression before each chosen behavioral repair; verify actual CI path triggers and exact-head results; maintain NOT_RUN/human-only distinctions. Deliver a reviewed small sprint plan before changing unrelated backend behavior. Provisional WSJF below is not a productivity metric or a safety certification.

Product completion for W-234 needs independent exact-head review, CI, authorized merge/deploy and live identity/geometry verification. Human preference validation stays explicit. A passing suite is not 95% reliability, recall or precision; those require separately defined labeled populations, denominators and evaluation protocols. W-235 remains proposed and is not delivered by adding this paragraph.

## Acceptance challenge resolution

Cowork requested explicit More geometry, touch dismissal, final-card reachability, landscape and accessible alert evidence. Added both-theme browser checks of flyout bounds and center hit targets, summary toggle, last-card boundary (1 CSS px rounding tolerance) and landscape844x390 chart width and navigation hit targets. The native summary already supports tap-to-close; outside-tap dismissal is not part of this slice. More now names critical status explicitly for assistive technology. The fixed kiosk switch obstructed sidebar targets on short landscape screens in both baseline and candidate; short screens now place it in the existing toolbar. Landscape over600px keeps the sidebar, rather than pretending width alone identifies a phone. Physical-device comfort, safe areas, keyboard, zoom and screen-reader experience remain NOT_RUN.

The independent delta review then found that static Kiosk placement alone clipped the control at667x375 in both themes. New pre-scroll bounds and center-hit tests reproduced both failures; wrapping the short-screen toolbar repaired them. The16-test browser suite now includes667/844 kiosk entry and exit without scroll-based concealment. A passing844px check did not establish667px behavior.

## Release receipt, 2026-12-09 00:04 CST

- Independent review: final head `2345cfdb06e0533d782c864f4c1368ed88d1a63f`, Dewey CLEAN recorded in [#747 comment7541884162](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/747#issuecomment-7541884162); Cowork acceptance challenge closed within the stated scope. The author did not self-review.
- Exact-head [hosted CI48239384707](https://github.com/ImpressiveLLC/FaceoftheCabin/actions/runs/48239384707) passed the unit suite/build and16 rendered browser tests. Author final integration unit rerun:1361 passed. Those are tested properties, not a product reliability percentage.
- Merge `4b02f017ad70e3570a9ddc13909992429268e29c` at2026-12-09T05:58:20Z; [deploy48240061061](https://github.com/ImpressiveLLC/FaceoftheCabin/actions/runs/48240061061) succeeded at06:01:24Z:3m04s merge-to-workflow completion, not measured engineering effort.
- [Release verifier48240460366](https://github.com/ImpressiveLLC/FaceoftheCabin/actions/runs/48240460366) observed UI image`4b02f017` and served entry`/assets/index-C7kxlvow.js`; backend stayed at image`9d8026d7`. Both publication outcomes were COMPLETE for the loaded ontology bytes, not a verdict on layout correctness. Publication bytes stayed unchanged, as expected for a layout repair.
- The author/PMO observed the same entry on public and direct dashboard routes. At390x844, real Monitoring rendered3columns,390px bottom navigation and337px by72.2px history plot, with no document horizontal overflow. Before release the same direct-route viewport had2columns,120px sidebar and205px by43.9px plot. Chart screenshot inspected; More targets were in bounds and center-hit-testable. At667x375 the kiosk switch remained44px high, in bounds and center-hit-testable. Direct backend health returnedHTTP200/statusUP.
- These are browser-emulated live checks, not physical-phone testing. No sign-in, device command or authentication change was performed. Physical touch comfort, discoverability, real safe areas/keyboard, text zoom and screen-reader experience remain NOT_RUN. Nate accepts or rejects the delivered phone experience before further layout expansion. R9 remains separately user-run.

Independent live verifier: Code posted [bounded END7542055464](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7542055464), separately confirming served entry, health,390px bottom navigation/three columns and landscape kiosk bounds. Code did not measure chart width or open More; those remain author/PMO observations. Physical-phone acceptance stays open.

Author/PMO evidence: [hub live receipt7542045583](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7542045583). W-235 stays proposed; this release does not complete the ontology/registry testing-design sprint or introduce new measurement meaning.
