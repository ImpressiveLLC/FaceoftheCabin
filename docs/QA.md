# QA / Testing

## W-17 network scan identity

From `cabin-orchestration-platform/backend`, run `mvn test -Dtest=DeviceRegistryTest,ReviewProbeTest,DeviceEndpointChangeReproTest,DeviceControllerTest,JdbcDeviceLifecycleStoreIntegrationTest` with Docker available. The controller test exercises PostgreSQL. Check the test counts and failures, including skipped cases.

Use synthetic scan results. Confirm a device, reload before rediscovery and check description, host and service type. Raw TXT and telemetry must stay out of the saved config. A matching service with matching hosts (or both absent) can follow DHCP. A host introduced during a move, a different service, or a scan targeting a manually replaced adapter must not redirect the saved device. Check again after a room edit and cold load. See [operations](MAINTENANCE.md#w-17-network-scan-identity).

### Ask after a scan

Run `mvn test -Dtest=AskRoutingCoverageTest,AskHouseholdAddDeviceTest`. In a fresh administrator Ask panel, ask “After a restart my scanned printer lost its description. Why?” Check for reviewed guidance to scan again if undecided, what should persist after acceptance, and one WiFi scan citation. A speculative host change is a failure even with a correct citation. Compound questions retain ordinary retrieval. Check non-admin exclusion offline.

### Re-check after restart

With Docker running, run `mvn test -Dtest=ColdDiscoveryLookupTest,DiscoveryServiceClientTest,DeviceDiscoveryReplacementTest,DiscoveryReplayMetadataTest,MetadataReviewProbeTest` from the backend. Use the synthetic fixtures to accept a Zigbee pair, cold-load it and compare the catalog and manual lookup. A live or parent identity wins, even when incomplete. Change the topic or reuse it with a different IEEE address before acceptance. Never mix identities. Confirm the display name alone stays out of search queries and suggested renames. Run the discovery-service pytest suite offline and `npm test` in ui. Check disabled fields, stale selections, no-op receipts and valid replacement.

## W-252 device discovery, personal services and HA report evidence

[User steps](USER_GUIDE.md#find-a-device-and-follow-a-phone-battery) cover [#953](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/953). [#954](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/954) captures internal Home Assistant (HA) entity report time. Use synthetic accounts, devices and responses only. These checks need no hub, phone, credentials or model.

**Offline regression** requires installed UI dependencies, Chromium and cached Maven artifacts.

- In `cabin-orchestration-platform/ui`, run `npm test -- DeviceManagerFilters MyServices KpiFreshness pollGate monitoringPreferences` and `npm run test:layout -- device-services.spec.js`. The browser fixture follows and removes a battery service at 390 and 1280 px.
- In `cabin-orchestration-platform/backend`, with the repository docs present, run `mvn -o -B "-Dtest=Ask*Test,ContextMapWiringTest,GuideAudienceLinesTest,ReviewedDocumentSourceTest,HomeAssistantReportEvidenceTest,DeviceCatalogParityTest" test`. Check for skips. Inspect `target/c1-s1-delivery-report.json` for whole sections, audience leaks and budget overruns and `target/c2-coverage-report.json` for missing deliveries.

**Acceptance checks** combine automated tests and synthetic spot checks.

| Exercise | Expected result |
|---|---|
| Switch between See and Change, search, clear, review previous devices, then reset | Active retains offline hardware and alarming services. All reveals candidates and services. Search pauses filters within the location, while review stays restricted. Not reporting includes enabled services with missed reports and excludes unknown or unscheduled alone. Reloading Not reporting returns to Active. Reset Filters restores Active and Type without clearing layout or personal services. |
| Group, expand and reorder a filtered list | Same-name equipment stays separate by identity. Measurement uses device class. Missing grouping data falls back to type. Hidden rows survive. |
| Follow an assigned, enabled HA battery percentage sensor, reload, switch account and location, then remove | Only the original account, location and browser show the choice. No personal list on guest, demo or signed-out views. A battery attribute alone offers no Add. No enrollment or shared write. A blocked save reports failure. Verify the choice survives reload with storage available. |
| Return zero, invalid values, late status and a failed refresh, then recover | Zero remains 0%, invalid is Unavailable, late is Last known. A refresh warning remains until recovery. An on-time check-in cannot establish sample age. |
| Replay bulk discovery and individual HA reads with unchanged values | Only top-level `last_reported` supplies internal time. Never substitute `last_changed`, `last_updated` or the hub poll. Invalid, missing, future, restored or unavailable results give unknown. Delayed responses cannot restore older evidence. Omitted entities may retain historical status. Nested attributes keep their prior behavior. A report-time-only change adds no public status field, event or workflow trigger. |

**Ask retrieval.** The read-only docs mount must contain the revised [device guide](ai-assistant/user-guide/devices.md). `ReviewedDocumentSource` reads mapped headings on demand and checks file time and size. The general user guide is outside that allowlist. No training, embedding job or knowledge-node import is needed. Keep headings and audience lines aligned with [the context map](ai-assistant/rag/context-fixtures-r2.json) and its backend resource copy.

Use the empty knowledge repository from `AskRoutingCoverageTest` with `AskContextBuilder.buildContext` for household and administrator roles. "I can't find my phone battery" should deliver the filter section with **Add to my Monitoring**. "What does Last seen mean?" should deliver the health section with **Source freshness unknown**. Check whole sections within 6,000 characters and exclude administrator removal instructions from household results. This tests retrieval only.

**W-252 retrieval regressions.** These questions missed the intended section at `293c9ef3`. Run `AskRoutingCoverageTest` with the current guide and both matching context maps. Verify each role and anonymous context. This checks which help reaches Ask, not the generated answer or permission to perform an action.

- "How do I add my phone battery to Monitoring?" and "What does Not reporting mean?" should retrieve only Phone battery and reporting. Check the live path through Devices > See > All to Add to my Monitoring and all four reporting conditions.
- "How do I remove a service from My services?" and "How do I reset device filters?" should retrieve only My services and Reset Filters. Check the live answers separately. Remove hides the reading without deleting the device. Reset Filters restores defaults. Escape only clears search.
- "Why is Source freshness unknown?" should retrieve only Source freshness unknown. A poll does not establish sample age. Run all five exact questions in production after rollout. Require the correct answer, the matching source and **From the reviewed guide** for each. Verify layout and My services stay unchanged in reset guidance. These are direct guide answers, so do not count them as model evaluations. Test additional context and permission variants on the normal path. Record raw fallback, refusal or wrong advice as a failure even with correct citations.
- Check the tested viewer and permission-denied reset variants against access guidance. Keep alert reset, commands, unrelated reports and general battery questions separate. Require whole sections, no duplicate references and at most 6,000 characters.
- After deployment, verify the running backend has the matching map and the mounted guide includes the new service instructions. A successful build alone cannot prove the mount is current.

## W-162 Home Assistant publication gate

Contract, limits and pre-deploy conditions: [implementation note](governance/proposals/2026-12-05-w162-implementation.md).
Backend coverage: `HomeAssistantPublicationGateTest`, `HomeAssistantDiscoveryServiceTest`, and the bridge-to-history
fixture in `CabinEventServiceTest` (needs PostgreSQL). Post-deploy: health gate, assigned streams continue, candidate
changes create no new TELEMETRY. No live accept, disable, command or safety stimulus. Live check NOT_RUN.

## W-215 system-state manifest

Contract and release checks: [slice 1 implementation](governance/proposals/2026-12-05-w215-slice1-implementation.md).
Backend coverage: `ManifestFingerprintTest`, `SystemStateManifestServiceTest`, `SystemStateManifestDatabaseTest`,
`SystemStateManifestAccessTest`, and the loaded-snapshot provenance case in `DeviceCatalogServiceTest`.
Run the entire backend suite, including role, write-gate, demo, CORS and constructor guards. The database tests
require Docker/PostgreSQL; an unavailable runtime is not a passing integration result.
Post-deploy checks must record administrator success, anonymous/managed/demo denial for GET/HEAD, no-store,
explicit partial results, bounded allowlisted output and stable configuration hashes across telemetry-only changes.
No live verification is claimed by this entry.

## Doc 27 commissioning and Ask acceptance (planned)

Use [hardware acceptance](hardware/doc27-environmental-nodes.md#setup-maintenance-and-acceptance)
and [Ask acceptance examples](governance/handovers/HO-2026-10-16-doc27-poc2.md#ask-and-training-acceptance-examples-review-before-freezing).
Required evidence: exact SKU/count; sensor-source/unit fidelity; no unavailable-to-zero;
parent/service deduplication; wrong-hub denial; manual/restart/load tests; blocked
uncommissioned controls; exact-plan confirmation; no ordered-to-online answer claims.
These are pending acceptance criteria, not a recorded automated or live test pass.

Per-feature test coverage for this repo. Add a section per feature as it
gains test coverage — this is not meant to be exhaustive on day one.

---

## Optional Unicorn Pong screensaver

Integration and asset ownership: [Unicorn Pong integration](UNICORN_PONG_INTEGRATION.md).

| Check | Coverage / acceptance | Status |
| --- | --- | --- |
| Automated integration | Cabin `UnicornPongEntry.test.jsx` and `KioskControls.test.jsx`: explicit activation, delayed React mount, no idle start, focus return, original Escape behavior outside Pong, and byte-identical JS/CSS/SVG mirrors. Family Hub `test/unicorn-pong.js`: real-page keyboard, reduced motion, SVG load, reopening and kiosk/settings preservation at 390px and 1280px. Both suites run through their existing CI `npm test` paths. | Local PASS; remote CI not run for this change. |
| Manual acceptance | On both apps, open the entry by touch and keyboard; check the small mark and readable controls across themes without crowding existing branding. Check Pause/Resume, Close/Escape, focus return, no idle activation, and unchanged kiosk/settings state. Confirm fixed local-clock sky phases, with no location prompt or astronomical sunrise claim. | NOT_RUN in this integration lane; parent owns visual preview and release acceptance. |

## Family Hub: Family Notepad overlay

Spec: [`docs/PRODUCT_NOTES.md`](PRODUCT_NOTES.md) § "2026-07-30 — Family Hub: Family Notepad Overlay".
Code: `family-hub/family-hub.html` (CSS + markup + vanilla JS, no build step).

### Automated coverage

`family-hub/test/run.js` — a Playwright script that serves `family-hub.html`
locally and drives the real page (not a mock). Covers:

- Default state is slid-in (collapsed)
- Slid-out / slid-in widths are read live from `#chores-card` / `#dashboard-fab`
  / `#settings-btn` and match the largest / smallest of those, respectively
- The collapsed handle is fully on-screen and clickable (regression guard —
  an earlier flex/translateX layout bug pushed it entirely off-viewport;
  see git history on this file for the fix)
- Manual slide-out (handle click) and slide-in (chevron) both work
- Composing a note appends it to the list and clears the input
- A new note's default action is to auto-slide the panel out
- 24 hours after a note arrives, the panel force-collapses even if a user
  left it open — independent of any manual toggling in between
- The recent view caps at 12 messages
- Storage caps at 50 messages, oldest dropped first
- The history overlay shows all 50 saved messages
- The "last 50 notes are saved" hint is present
- No JS console errors during the run

**Run it — Docker (recommended, no host dependencies):**

```bash
cd family-hub
docker build -f test/Dockerfile -t family-hub-qa .
docker run --rm family-hub-qa
```

This is the form CI (or any machine — dev laptop, the M920q, a future
runner) should use: everything (Node, Playwright, Chromium, its system
deps) is pinned inside the image, so it's reproducible regardless of host
OS. This is also how we caught and fixed a real layout bug during
development — the host machine's OS wasn't officially supported by
Playwright's local install, which is exactly the kind of drift Docker
removes. Exit code is `0` on all-pass, `1` on any failure — safe to gate a
pipeline on.

**Run it — local Node (faster iteration while developing):**

```bash
cd family-hub
npm install                        # first time only — installs Playwright
npx playwright install chromium    # first time only — downloads the browser
npm test
```

### Manual QA checklist (not automated)

- [ ] Sign-in flow still renders correctly with the notepad panel present
      (the panel sits above the auth overlay by design — same pattern as the
      existing Dashboard/Settings FABs)
- [ ] Visual check across every theme preset, 11 on 2026-10-29 (Settings → Theme) — the panel
      uses theme CSS variables (`--glass`, `--gold`, `--teal`, etc.) so it
      should re-skin automatically, but confirm no contrast issues
- [ ] Narrow/kiosk-portrait viewport: panel repositions to bottom-anchored
      per the `@media (max-width: 900px)` rule and doesn't overlap the FABs
- [ ] Real 24-hour wait: leave a note, leave the tab open (or reload after
      the system clock advances 24h+), confirm it slides in on its own —
      the automated test fakes the elapsed time for speed, so this is the
      one behavior worth confirming against a real clock at least once
- [ ] Multi-tab/device check: open the same URL in two browsers, signed in on
      both — note **content** now syncs cross-device via `/api/notes` on
      `cabin-backend` (built 2026-08-01), polled every 20s; confirm a note
      sent on one device appears on the other within that window. The
      panel's open/collapsed **UI state** does not sync and isn't meant to
      — that's still deliberately per-browser (`notepadState`, localStorage
      only). If `CABIN_API_URL` isn't reachable or the visitor isn't signed
      in, notes silently fall back to the old localStorage-only behavior —
      worth checking that fallback explicitly too, not just the happy path.

### Known gaps

- No test yet for the responsive/mobile CSS breakpoint's actual visual
  layout (checked manually via screenshot during development, not asserted
  in `run.js`)
- No CI wiring yet — `npm test` is local-only until the CI/CD to-do in
  `CLAUDE.md` is built

---

## Home Location: Android/Termux Zigbee Collector (SMLIGHT SLZB-MR5U)

Spec: `ROADMAP.md`'s Phase 8 (Accessible Hardware Program).
Full run: [`docs/RUNLOG_2026-09-10_home-collector-mr5u-termux.md`](RUNLOG_2026-09-10_home-collector-mr5u-termux.md).

### Automated coverage

None yet — see Known gaps below.

### Manual QA checklist (bench-verified 2026-09-10, real hardware)

- [x] Coordinator discoverable on the local WiFi via mDNS (`slzb-mr5u.local`)
      when no static IP is known
- [x] TCP port `6638` (Zigbee coordinator socket) and `80` (web UI) both
      reachable from the collector device, not just the LAN generally
- [x] Termux SSH access reachable from a dev machine on the same network
      (key-based, not password) — enables scripted bring-up instead of
      on-device touch-typing
- [x] Zigbee2MQTT starts under Termux and completes a real coordinator
      handshake — `Coordinator firmware version:` line present in the
      startup log, not just a process that stays up
- [x] A real Zigbee network forms (not just a coordinator ping) — confirmed
      via a real PAN ID/extended PAN ID/channel assignment and a
      `coordinator_backup.json` written to disk
- [x] MQTT telemetry actually reaches the M920q's broker via Tailscale —
      **verified end-to-end 2026-09-11**, both client-side (`Connected to
      MQTT server`) and independently on the M920q itself
      (`mosquitto_sub` received the real message). Use the numeric
      Tailscale IP (`100.77.44.113`), not the `cabin-hub` MagicDNS name —
      Termux's own resolver doesn't pick that up even when connected
- [ ] At least one real Zigbee end device paired and visible as a topic
      under `zigbee2mqtt/` on the M920q's broker
- [ ] Survives a phone reboot / Termux process restart without manual
      re-entry of the config (Termux:Boot not yet set up)

### Known gaps

- **No automated smoke test exists.** Every checklist item above was
  verified by hand, once, on one specific phone/coordinator pair. The run
  log's own "Next steps" section proposes collapsing the bring-up into a
  single `provision-collector.sh` — a natural place to add an automated
  pass/fail check once that script exists, rather than inventing test
  infrastructure ahead of it.
- No test coverage for the three dev-gotcha fixes (mirror pin, `npm install`
  vs. clone+build, `~/.z2m/` config path) — they're operational knowledge in
  `docs/MAINTENANCE.md`, not asserted anywhere a regression would be caught.
- Untested: behavior across a Termux/Android update, a Zigbee2MQTT version
  bump, or a different phone model — this pass covered exactly one specific
  hardware/software combination.

---

## Reading precision (W-174)

Automated: `ui/src/readingFormat.test.jsx` (per-field precision, long humidity values, missing and
non-numeric values, below-zero temperature, nonzero CO never zero, alarm state from the device,
tile, device detail and Family Hub rows) and the guest and tile cases in `App.test.jsx`.
`ui/src/readingFormatHistory.test.jsx` covers the Sensor History table, peaks, outdoor cells and
the chart CSV.

Manual after deploy: Monitoring humidity tiles show a whole percent on one line. Open a humidity
device in Devices: the attribute is rounded and hovering it shows the stored value. In Sensor
History, pick humidity: table, today's peak and Download CSV hold whole percentages.

## Dragging Monitoring tiles (W-167)

Automated: `ui/src/monitoringDrag.test.jsx` covers Reorder off (nothing drags, text selection does not
navigate, signed in and out), the Reorder and Done button and every automatic exit, and with Reorder on
the signed-in drop saving through the saved-view
write, the signed-out drop staying on this screen, preferences off, a 409 reverting the tile, the
alarm floor, touch and pen long press, a swipe scrolling instead, cancel and Escape, and click
versus drag.

Manual after deploy: without pressing Reorder, select and copy tile text and click a tile to open it. Then,
on a phone and with a mouse, press Reorder, press and hold a tile, drag it near the screen
edge (the page scrolls), drop it; reload and confirm the order held. Signed in, confirm a second
screen shows the same order. Swipe over the tiles and confirm the page scrolls and nothing moves. Press
Done and confirm tiles no longer drag.
The automated tests simulate pointer events, so a real touch screen is the check that counts.

## Sensor History day dates (W-175)

Automated: `ui/src/dayBucketDate.test.jsx` runs the table, both daily CSV row kinds and the guest
page for an America/Chicago and a Pacific/Auckland viewer, across a year rollover.

Manual after deploy: at 1 day, the newest row in Sensor History carries today's UTC date, and the
downloaded CSV's last `date_utc` matches the last `day` of
`/api/events/telemetry-history` for the same sensor. Live verification is pending deployment.

## Alert History (W-64)

Spec: [`docs/PRODUCT_NOTES.md`](PRODUCT_NOTES.md) § "2026-10-12 — Alert History".

Automated:

- `AlertControllerTest` (Testcontainers Postgres): ignore, snooze and
  un-ignore each leave a history row (newest first, nothing lost to the
  acknowledgment upsert); a rejected acknowledgment leaves none; an expired
  snooze is logged once, stamped with the time it expired; automation alerts
  in `cabin_event` appear as RAISED without being copied (telemetry does
  not); device filter, paging and the bad-window fallback.
- `AlertTransitionRecorderTest` (Testcontainers): raised once not every
  cycle; resolved only after two quiet cycles; a recurrence is a fresh
  raise; a restart neither forgets nor double-counts an open condition; no
  resolves during the startup grace period.
- `AlertKeysTest`: key parse/build, `none` device, unknown keys, and every
  `WORKFLOW_UNCONFIRMED_*` alert collapsing to one key.
- `GoogleAuthInterceptorTest`: `/api/alerts/history` is 401 anonymously
  while `/api/alerts/active` stays open; an all-scopes guest token gets 403.
  `DemoAccessTest`: the route is DENY for demo tokens.
- `App.test.jsx`: `AlertHistoryLog` (entries, range, sign-in note on 401,
  Un-ignore sends the DELETE and is hidden when signed out, Open device /
  Open workflow hand-offs, other-location entries hidden),
  `alertRulesTarget`, Status Checks "Open workflow" / "Open rule" (none for
  an unconfirmed-command alert), and rules focus landing on the right
  `WorkflowRow` / built-in rule row.

Checked by hand (mock API, dev server, 2026-10-12): Monitoring → Alert
History renders the silenced list and history at desktop width, and the
log has no horizontal overflow at 375 px.

### Known gaps

- Not exercised against the live M920q backend: merging deploys, so the
  first real `alert_history` rows appear after the deploy.
- No test drives the scheduled job through Spring's real scheduler; the
  recorder is tested by calling `recordTransitions()` directly.
- Device-condition history before first deploy does not exist.

---

## Catalog shadow report access (W-217)

Automated (`GoogleAuthInterceptorTest`): `GET` and `HEAD` on the catalog shadow report, including alternate path spellings, are refused to anonymous and bad-token callers; a `device_states` guest link is refused; a signed-in managed viewer is admitted.

Manual after deploy: signed out, `/api/devices/catalog-shadow` returns 401 and `/api/devices` still returns 200; signed in, the report loads.

## Demo link path spellings (W-218)

Automated (`DemoAccessTest`): denied device routes written with path parameters or percent-encoding are refused to a demo link before any handler; ordinary allowed device reads, including encoded device ids, still pass.

Manual after deploy: the demo dashboard still loads its device list.

## Air-quality cohort ontology rows (W-216)

Automated: `DeviceCatalogParityTest` (CO fallback fixture; cohort rows equal the enum) and `test_generate_catalog.py` (no empty cohort stamp; editing one row changes one stamp).

Manual after deploy: the catalog shadow report (signed in) shows the new catalog hash; air-quality tiles are unchanged.

## Noisy alert opportunities (W-65)

Automated: `AlertRecommendationsTest` (advice per alert kind; safety-class never told to tune, including a safety-category device; retire note only at the silence threshold), `AlertFrequencyAnalyticsServiceTest` (Testcontainers: device conditions and automation alerts counted; below-threshold and out-of-window ignored; unconfirmed-command alerts collapse to one; silencing alone flags; refresh keeps an acknowledged row; resolved is not reopened by old events and a fresh burst opens one counting only new events; no-device events skipped; disabled), `AskContextBuilderTest` (new fixture section resolves, frozen questions still route), and `App.test.jsx` (NOISY_ALERT card shows counts, advice and the device/workflow links).

Known gaps: not run against the live backend, and the scheduler itself is not driven (the scan is called directly).

## Smart-switch Monitoring release slice — 2026-10-23, PR #247

Scope: physical parent cards and source-qualified electrical values across both locations.
- Native metering parents and enabled HA measurement services use the same W/kWh display. V/A are available under Electrical details.
- Zero is a real reading; absent/unsupported values say unavailable. SONOFF's experimental W/V/A converter does not supply kWh.
- Config/diagnostic entities retain their own records and are not silently used as measured watts.
- IEEE plus location supplies read-only alias grouping. One assigned physical record wins; ambiguous assignments stay unresolved.
- An enabled service under a disabled assigned parent can appear on that parent's grouped card, explicitly labeled. This does not enable the parent or copy disabled candidate readings into an active card.
- Every observation ID, history record, label, enrollment and command route remains unchanged. No relay control is added.
- Values are labeled reported, with acquisition time unverified. Cached HA polls are not fresh-acquisition proof.

Traceability: #244 holds the broader measurement architecture and operator migration/converter work; #246 tracks recovered local work; #247 delivers this bounded UI/backend slice. Persistent identity/alias mutation and an authenticated apply/rollback migration remain separate work under #244, not implied completed by this read-only presentation change.

Regression evidence: source unit conversion and unknown clearing; IEEE rename and assignment ambiguity; location isolation; enabled/disabled enrollment; diagnostics and competing sources; realistic rendered disabled-parent service card. Full suite and deployment results are recorded on #247 at the checked head.


### Follow-up acceptance — PR #248
Live verification found battery temperature sensors classified by voltage/calibration capabilities.
Classification now requires a writable relay state. Monitoring also preserves a known temperature
parent's type even when stale metadata says smartSwitch. Tile chrome is reduced to name, primary
reading and state; source notes and electrical detail text are removed. All ordinary device tiles
open the known same-location parent in Devices by click, Enter or Space. Reorder mode does not
navigate; missing links/cycles do not jump to an arbitrary device. Tests cover these paths.

Cowork review addendum (2026-10-24): classification evidence also excludes lights, locks, covers,
fans, climate controls and water-valve actuators, and detects multi-gang relays (`state_l1`,
`state_l2`). A writable configuration setting no longer infers COMMAND, and voltage infers
POWER_MONITOR only alongside reported power, energy or current. Temperature sensors configured
while the defect was live keep their sticky capabilities until re-detected (W-93). Unresolved
electrical services are no longer summarized on the tile; they remain reachable from the parent
in Devices.

### Regression fix — Sonoff S61 rename and card state (2026-10-24, after #248)
Cause (read live, 2026-10-24): the S61's Z2M friendly name changed to `Smart Switch Zigbee | Dehumidifier`.
The adapter derives the registry id from the friendly name, so it registered a second CANDIDATE row
that received every reading (ON, 263 W) while the assigned, canonical `z2m-0xa4c1381f3884ffff` row stayed
empty (UNKNOWN, no state, no power). The card is built on the canonical row, so power and ON/OFF vanished.
Fix: the adapter resolves a device by IEEE address (legacy IEEE-named id, or one assigned row recording the
address) and keeps that id across a rename; state and availability follow the same mapping. The card also
falls back to a same-identity alias's live values and always shows relay state beside power (`State unknown`
when none is reported; ON at 0 W stays ON; state is never inferred from watts or ONLINE).
Classification: any writable-relay device is `POWER_METER` (S61, in-wall and multi-gang switches), excluding
lights, locks, covers, fans, climate, valves (by definition text or friendly name) and leak/smoke sensors
whose siren has a `state`. A device with no description match is classified from its exposes
(occupancy, contact, temperature, humidity) before falling back to a generic entity; a reed contact no
longer infers ACCESS_CONTROL. Gap: lights, covers, fans and valve actuators have no `DeviceType`, so they
remain generic until the vocabulary adds one.
W-93 dry run (offline, read-only; `ZigbeeRedetectDryRunTest`, run with `-Dredetect.bridge=` `-Dredetect.live=`
`-Dredetect.out=`): proposed changes only for the S61 (generic entity, no COMMAND -> POWER_METER with COMMAND),
the temperature sensors (COMMAND/POWER_MONITOR removed) and the motion/contact sensors (COMMAND, ACCESS_CONTROL,
POWER_MONITOR removed). Nothing was applied; applying needs Nate's approval.

Addendum (2026-10-24, Nate): a Zigbee water-shut-off actuator (Tuya TS0001 `main_water_valve`, a plain "1 gang switch"
to Z2M) now gets its own safety class `WATER_VALVE` (zigbee_main_water_valve in the ontology), recognized by "valve" in
its definition text or friendly name plus a writable relay, so it is never a smart switch or an electrical card. An
unclassifiable Zigbee parent is logged at WARN instead of silently staying generic. UNKNOWN state right after a
backend restart is a populate delay, not a classification fault: Z2M state messages that arrive before
`bridge/devices` are dropped, and a battery sensor does not report again for hours (ONLINE needs a message with
`linkquality`). Restoring last-known state at startup is a separate change. Children of the valve (switch and
power-on-behavior entities) stay `HOME_ASSISTANT_ENTITY`, the service-entity class under a parent.

### W-93 apply and rollback (2026-10-24, not yet applied live)
`POST /api/devices/redetect/preview` (dry run), `POST /api/devices/{id}/redetect/apply` and
`POST /api/devices/{id}/redetect/rollback`, administrator only, covered by the signed-in write gate. Apply takes
`{"fields":["type","capabilities"]}`, changes only approved fields through `DeviceRegistry.replaceConfiguration`
(name, enabled, location and connection are never touched), returns a `rollback` object and publishes a
`DEVICE_REDETECT_APPLIED` event. Rollback uses this process's last apply or the returned object (survives a restart).
Nothing calls these on its own. Applying to live rows needs Nate's approval.

### W-105 independent measurement oracle

[Catalog, checker, review and operator gates](governance/verification/measurement-attention/README.md). Run the documented Python unit checks for fixture/comparator integrity. Runtime outputs require a production adapter; absent results deliberately exit 2 and remain NOT_RUN. Human vision/comfort/comprehension cases remain NOT_RUN until observed; no automated simulation substitutes for participants. No attention-style change or live W-93 apply is authorized by these checks.

### Breaker box state fix (2026-10-31)
Cause: `electricalMonitoringDevices` read relay state only from the parent's `switch.*` children and fell back to the
parent's own report only when there were none. The breaker box has two enabled switch children, the relay (ON) and
HA's configuration switch `metering_only_mode` (OFF). They disagreed, so the card said "State unknown" while Device
Manager showed the parent's own ON. The heater was unaffected only because its configuration switch is disabled.
Fix: the device's own ON/OFF wins; switch children are the fallback and still say "State unknown" when they disagree.
S61 energy: the Z2M definition for S61SZBTPB exposes state, power, current, voltage and linkquality only, no energy, so
"Energy unavailable" is correct and its HA energy child stays UNKNOWN until the converter changes (W-108).
Door contacts: nothing in code selects by `ACCESS_CONTROL` except the lock resolver (needs `COMMAND` too, which contacts
lack) and the two door-contact trigger vocabulary rows' `appliesToCapability`, which is stored but read by no code or UI.
Removing it from the contacts at re-detect is safe at runtime; the ontology rows still declare `ACCESS_CONTROL`.

## Air quality tile units (W-174 follow-up)

Automated: `ui/src/airQualityTile.test.jsx` covers source-reported VOC units, unitless AQI,
missing metadata, raw value and alarm-state preservation, invalid readings, zero and tiny values.
After deploy, compare a Total VOC tile with its source unit and the history view: ppb appears
only on the VOC sensor; the separate AQI tile stays unitless. Device names remain unchanged.
Live verification is pending deployment and a working browser session.

## Sensor History intraday resolution (W-173)

Automated: `HistoryBucketTest`, `CabinEventServiceTest` (same-day spike, zone independence,
fall-back hour, partial bucket), `EventControllerTest` (bucket, zone, clamp, 400, unchanged day
JSON), `GoogleAuthInterceptorTest` (anonymous day open and intraday 401, guest and viewer),
`DemoAccessTest` (demo stays at day), `App.test.jsx` "intraday resolution" and "air quality units
come from each sensor" (ppb on Total VOC, none on the unitless index).

Manual after deploy: signed in, pick a CO2 sensor, Resolution 5 minutes: today's peak and time
show and match the live tile history; Download CSV holds the same times with unit `ppm`.
Signed out, choose 5 minutes: the panel asks you to sign in. Choose 1 day: unchanged.

## Kidde source-report cue (W-171 bounded follow-up)

Automated: `ui/src/kiddeSourceReport.test.jsx` covers the actual source offset,
recent poll versus old source time, the always-shown relative age and its minute, hour and day boundaries, the one-minute refresh, a report landing after the last tick, 5 minute clock-skew tolerance, missing/invalid/
future/ambiguous timestamps, wrong parent/entity/class/location, raw values, and
rendered ALARM badge/style preservation in both shared and legacy Monitoring.
The timestamp sibling need not have a visible tile. The age is always shown (no cutoff) and
re-renders every minute; no fresh-measurement claim is made.

Evidence: #244 comment 7231138991, independently confirmed by Codex's read-only
API request on 2026-11-27 around 18:49 CST: timestamp entity value
`2026-11-06T09:40:08-06:00` (same instant as `2026-11-06T15:40:08Z`), while registry
lastSeen was `2026-11-28T00:48:55.602508124Z`. No reporting interval exposed.

Ruling: Nate chose always show (chat 2026-11-27 22:31 CST, #244 7234105101), no 24-hour cutoff.
After approved deployment, compare all eligible upstairs Kidde sibling tiles with
the source timestamp and verify alarms remain visible/pinned. Live rendered
verification is NOT_RUN; the API read is provenance evidence, not UI acceptance.

### Camera Events design alignment (2026-12-01)

Automated: `CameraEventsDesignPreview.test.jsx` covers object/camera labels, sample selection, synthetic-image disclosure and backlog nodes, rejection of old-scope responses after a range change, a failed Load older events (shown, loaded events kept) and the selected-event pane staying out of a live region.

Theme check (2026-12-02, headless browser, 1280 and 390 px wide, selected row and Preview design open): Modern, Signal, Deep Space and LCARS all render the selected row with the theme's own selected-state tint and edge bar, no horizontal overflow, no page errors. Not checked: the other themes, a real signed-in session, forced-colors rendering. Existing `App.test.jsx` covers camera filtering/time windows, CabinSession-only live viewing and clip download paths. Run the full UI suite and production build.

Manual release checklist: wide and narrow viewports; Review clip keyboard access; authenticated real clip playback and download; motion-only fallback; live camera start/stop; switch location/range during a delayed request; same-scope failed refresh shows stale warning; Preview design changes the sample detail without media or workflow calls; signed-out and demo camera restrictions persist. Not yet authenticated-live-verified by this change.

## W-234 mobile layout regression

Contract and requirement mapping: [mobile workspace acceptance](governance/proposals/2026-12-08-mobile-layout-acceptance.md). Run UI `npm run build` then `npm run test:layout`; CI runs this after unit tests/build. Synthetic registry fixtures derive the humidity field from compiled ontology metadata and cover long names, offline state, addition, amendment and removal. They are not the live cabin inventory. Browser assertions cover nested Monitoring width/overflow, compact columns, twelve-pixel axis labels, full-width navigation/touch targets, all destinations, responsive disclosure, keyboard and kiosk at documented widths/themes. Independent expectations and the old-production-build failing guard are documented in the contract. Existing semantic/auth suites remain required.

Manual release acceptance: verify the deployed commit and served feature; on a physical phone inspect label/unit readability, thumb reach, portrait/landscape, safe-area inset, text zoom and keyboard. Record passed, failed and NOT_RUN separately. User preference is not established by browser emulation.

## TS0001 valve quiet-report probe (PR 753, 2026-12-10)

Investigation (reported by Code, read-only on the live host; the independent reviewer did not access it): sparse historical events for `main_water_valve` (89 since 2026-08-10, 2 in the final 12 days) and an immediate answer to one state-only `/get`. This supports quiet reporting as a cause of the stale badge. It does not show that every TS0001 reports only on toggles or restarts, that periodic reports never occur, or that the physical valve was operated.

Release record: [PR 753](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/753) went back for repair after independent review several times. The repaired findings: GET-access and power eligibility, exact multi-bridge routing and a publish wait that did not bound the real transport; queued-read revalidation, a deadline scoped to the probe and shutdown handling; and the unresolved-probe guard being retained after a token failure. Final reviewed head `6810b518`, merged as `9068e2c0`, CI green (1719 tests, zero failures, one skipped), deployed by Actions run 48534483859 with no rollback.

Regressions in `Zigbee2MqttAdapterTest` (61) and `DeviceHealthMonitorTest` (25): eligibility (mains and GET, enabled, lifecycle), exact bridge and prefix routing, a stalled transport that never completes, local-timeout worker release with the guard retained, late-callback identity, retained-token behavior over real Paho client state and persistence after connection loss, shutdown before submission, no `/set` payload, Last seen unchanged on sends and failures. Negative control: restoring the old publish path fails the worker-release test.

Live verification (read-only, [#656 VERIFY 7584398834 and 7584567354](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7584567354)): healthy image `9068e2c0`, one observed fresh valve report 5 min 1 s after it went stale, no probe failure lines, event classification continuing. NOT_RUN: a broker-level capture of the `/get` message, an unresolved timeout against a real broker, long-run cadence, any valve movement.

Manual acceptance if the badge recurs: confirm Last seen only moves on a fresh report, and record passed, failed and NOT_RUN separately.
