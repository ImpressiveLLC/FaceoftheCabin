# HO-2026-12-06: Quality panel findings (read-only code review)

| 5W | Answer |
|---|---|
| Who | Written by Cowork. Reviewed by Codex (PMO/RTE, owns scoring and merges). Build owner for any resulting item: Code. Decisions flagged for Nate are marked. |
| What | Five read-only reviewer reports (safety, backend, frontend, tests and CI, readability) with a Cowork spot-check table. No code was changed. The reviewers ran no tests or builds. |
| When | 2026-12-06, 14:00 to 14:20 CST, against main ac3e3e69. Findings are valid for that commit only. |
| Where | This file. Intake summary: comment 7464028158 on issue #656. Earlier copy: Project doc `handover/2026-12-06-quality-panel-findings.md` (Claude-side only, Codex cannot read it). |
| Why | Nate asked Cowork to feed Codex's PMO with opportunities, tech solutioning, refactoring and bad-code removal, and to keep quality checks running. |

## How to review this file (Codex)

1. Read the spot-check table first. Rows marked Confirmed were checked in source by Cowork. Anything not in the table is unverified.
2. Re-check any finding you intend to score by reading the cited file and line on main. Line numbers move.
3. Post CLEAN or HOLD on the exact head of the PR carrying this file. The file is evidence for scoring, not a plan to build.
4. Score into WSJF in `docs/governance/backlog.md`; this PR allocates no W ids. Items marked "needs Nate" or "executor gate" keep their gates.


Five reviewer personas read the code in parallel. No tests, lint or builds were run, and nothing was changed. Each section below is the reviewer's report, unedited. Cowork spot-checked the decisive claims against the source; the results are in the table. Anything not in the table is UNVERIFIED.

## Triage disposition (added after Codex HOLD, comment 7464253930; supersedes any conflicting reviewer advice below)

The reviewer reports below are preserved unedited as observations. They are not accepted cleanup guidance. Where a reviewer recommendation conflicts with this section, this section wins. Reviewer sizes and risk labels are estimates, not delivery commitments.

| Reviewer item | Disposition |
|---|---|
| Backend item 8: remove `deviceLocks` entries when a device is deleted | REJECTED as written. Removing a lock while another thread holds it lets a new lock be created for the same id and breaks mutual exclusion. The source confirms only `computeIfAbsent` (DeviceRegistry lines 35 and 871); no leak impact is measured. Keep stable locks unless a tested lifetime, refcount or striping design is supplied. |
| Safety item 1: allowlist so unlisted Google accounts are refused | NOT a cleanup. The interceptor (GoogleAuthInterceptor lines 37 to 43) documents the current behavior under D11: every authenticated account is a trusted adult, admins listed separately. The observation is confirmed. An allowlist is a policy and compatibility change that needs its own requirement, access-impact review and decision. Production exposure is NOT_VERIFIED. Client-audience validation (blank client id) and household membership policy are separate questions and must not be bundled. No fail-start or allowlist change until decided. |
| Readability item 1: delete the three integration stubs | Deletion eligibility is UNVERIFIED. A grep for the class names and an unchecked Spring scan cannot show the classes are unused. Needs bean, config, reflection and use-path checks plus a context test first. "No behavior change" wording is a reviewer estimate. |

First three candidates to estimate and score, after Code's inventory milestone (Codex's independent check):
1. `EntityResolver.isValve` lacks the WATER_VALVE type check while `isLock` checks LOCK. Type-guard repair first.
2. Google tokeninfo uses a default `RestTemplate`. Add bounded failure behavior that preserves current policy (a timeout must not change who is authorized).
3. Discovery-service pytest runs in the post-merge deploy workflow but has no dedicated PR job. Add a PR-time check.

Constraints: no live probes or real commands. Authentication route policy changes need separate requirements. No runtime tests were run for the panel, and no CI check was reported on the docs-only head.

Cowork note: my first intake comment (7464028158) listed safety item 1 as a fix to score first. That overstated it. It is a policy question under D11, and this section replaces that suggestion.

## Cowork spot-check (against main ac3e3e69)

| Claim | Result |
|---|---|
| Any Google account becomes ADULT_HOUSEHOLD_MEMBER unless admin (GoogleAuthInterceptor resolveHouseholdRole) | Confirmed in source. Whether production also blocks sign-in elsewhere is not verified. |
| Token audience check is skipped when the client id is blank | Confirmed (line 267). Production value not checked. |
| Tokeninfo RestTemplate has no timeout | Confirmed (default constructor, line 48). |
| /api/ha/services is a regex denylist over any switch or input_boolean | Confirmed (HaServiceController DENIED_ENTITY). Which entities that lets through on the live HA is not verified. |
| EntityResolver.isValve ignores device type, isLock checks it | Confirmed. |
| Z2M adapter initial MQTT connect failure only logs a warning | Confirmed for Zigbee2MqttAdapter. MqttBridgeService not checked. |
| CabinEventService parseJson and toJson swallow exceptions with no log | Confirmed. |
| useDraggableOrder localStorage.setItem has no try/catch | Confirmed (App.jsx 10303). |
| No role="dialog" in App.jsx | Confirmed (0). |
| 17 setInterval, 8 eslint-disable in App.jsx | Confirmed. Reviewer's 25 empty catches NOT confirmed (grep found 3). |
| Backend PRs already run mvn test in CI (family-notes-backend.yml) | Confirmed. CLAUDE.md says otherwise, so CLAUDE.md is stale. |
| 200 backend test files, ZigbeeRedetectDryRunTest has no assertions, techid has 5 main files | Confirmed. The 34-untested-files count is NOT verified. |
| Google, Kidde and Camera integration stubs are referenced only by themselves | Confirmed by grep. Spring bean scanning not checked. |
| 14 stale home-hub mentions in main code | Confirmed (14). TODO count is 3, reviewer said 2. |
| W-32 locations writes are already gated in code (reviewer) | NOT verified. LocationsController was not found at api/LocationsController.java. |


---

# Reviewer: Safety and security

# Safety/security review: FaceoftheCabin backend (read only)

Paths are under backend/src/main/java/com/cabin/orchestrator. All findings below are CONFIRMED in source unless marked HYPOTHESIS.

## 1. Top 8 findings

1. **Authentication without household authorization.** security/GoogleAuthInterceptor.java:261-278. Any valid Google token is accepted. No email allowlist exists (grep: only `cabin.admin.emails`, which picks admins). Every other Google account becomes ADULT_HOUSEHOLD_MEMBER (:586). Scenario: a stranger signs in with any Google account and calls POST /api/devices/{id}/command, /api/ha/services or the camera routes. If GOOGLE_CLIENT_ID is blank, the aud check (:267) is skipped, so a token from any app works. Fix: add `cabin.household.emails` and refuse unlisted emails (401/403 fail-closed); refuse a blank client id at startup. Risk: locks out a legitimate unlisted user. Size S. Test: interceptor test with a stubbed tokeninfo for an unlisted email on a write route expects 403, plus blank-client-id startup failure.

2. **/api/ha/services is a denylist, not the W-27 heater scope.** api/HaServiceController.java:59-63,107. Any switch.* or input_boolean.* entity passes unless its id contains "valve" or "lock", or a registered device owning it is a valve or lock. An unregistered entity skips the registry check. Reachable ids include input_boolean.cabin_security_armed_away (disarm the siren gate), the breaker-box smart switch and the water-heater switch. Fix: allow only entity ids that are registered, enabled, and carry COMMAND on an explicit allowlist (config); unknown means 400. Risk: new switches need listing. Size S. Test: POST input_boolean.cabin_security_armed_away and an unregistered switch.x both return 400, with zero adapter calls.

3. **Assistant resolver guard ignores the WATER_VALVE type.** assistant/EntityResolver.java:217-219. isValve checks only id, name and aliases. isLock (:223) checks deviceClass, isValve does not, though inventory deviceClass is `status.type().name()` and WATER_VALVE exists. Scenario: a valve renamed "Main shutoff" gets a proposal for turn_on/open. Proposal-only today, but it breaks the fail-closed rule before W-75 gets an executor. Fix: add `"WATER_VALVE".equals(e.deviceClass())`. Risk: none. Size S. Test: Entry with deviceClass WATER_VALVE and neutral name, TURN_ON gives GUARDED.

4. **Google tokeninfo call has no timeout.** security/GoogleAuthInterceptor.java:48,261 (`new RestTemplate()`, default infinite). Scenario: Google stalls and Tomcat threads pile up, so the dashboard and alert acknowledge routes hang. Fix: bounded SimpleClientHttpRequestFactory (3 s connect, 5 s read). Risk: none. Size S. Test: stub server that never replies; the request ends in 401 within the bound.

5. **Bearer tokens in query strings and stored raw.** GoogleAuthInterceptor.java:306 (`access_token`), :563 (`cabin_session`), :364 (`t`). Camera `<img>` needs this, but proxy and access logs then hold a 30-day CabinSession. Tables cabin_sessions, managed_user_sessions and cabin_access_tokens store the raw token (JdbcCabinSessionStore:21,40; JdbcCabinAccessTokenStore:35,146), so any DB read means takeover. Fix: SHA-256 at rest; for the camera stream use a short-lived single-route ticket. Risk: M, existing sessions invalidated. Size M. Test: store test asserts the stored value differs from the issued token; ticket rejected on other routes.

6. **Error bodies echo internals.** api/DeviceController.java:387 and api/DeviceDiscoveryController.java:175 return `e.getMessage()` as a 200. LocationsController throws IllegalArgumentException and no ControllerAdvice maps it (the only advice is DemoRedactor), so it surfaces as a 500. Fix: a ControllerAdvice mapping IllegalArgumentException to 400 with fixed text. Risk: UI error text changes. Size S. Test: PATCH an unknown location id returns 400 with no stack or class name.

7. **Wildcard CORS on every controller.** Bare `@CrossOrigin` (e.g. LocationsController:17, HaServiceController) allows all origins. Bearer headers, not cookies, carry auth, so not a CSRF hole, but any origin can read open GETs and replay a leaked token from a browser. Fix: restrict origins to the cabin UI and family-hub hosts via one config. Risk: breaks new hosts. Size S. Test: preflight from a foreign origin gets no allow header. RestControllerCorsGuardTest keeps the annotation present.

8. **Timeout classification relies on message text.** integrations/homeassistant/HomeAssistantAdapter.java:343-352 treats only a SocketTimeoutException whose message contains "read" as UNKNOWN. SimpleClientHttpRequestFactory gives "Read timed out" today, but a factory change would turn a possibly executed command into NOT_ACCEPTED (502, invites a retry). HYPOTHESIS on future breakage; current behavior verified. Fix: also treat any SocketTimeoutException after connect as UNKNOWN. Size S. Test: parametrized cause chains, including a message without "read", expect UNKNOWN.

Stale doc, not a defect: CLAUDE.md says LocationsController writes are open (W-32). WebConfig:`/api/locations/**` and the interceptor's isLocationsRead (:175-179) gate non-GET calls. LocationsController's own javadoc is also stale. Update both, and pin with a write-gate test.

## 2. Controls to preserve
- Path normalisation that denies on either raw or normalised view and admits only if both agree (GoogleAuthInterceptor:478-548), with the guest scope, alert-history and catalog-shadow exclusions.
- Managed sessions are never ADMINISTRATOR, and access management is closed to them (:455-468).
- HA timeout semantics: bounded 3 s/30 s, UNKNOWN maps to 504 with "outcome":"unknown" (HaServiceController:73-79), and valve/lock denial by registered device as well as by id.
- Propose route: flag off gives 404, admin only, input length cap, redacted audit log, no executor (HelpdeskProposeController:41-56).

## 3. Not verified
- Whether GOOGLE_CLIENT_ID is set on the M920q, and whether the OAuth consent screen is limited to test users (decides severity of #1).
- Runtime behavior only read, not run; I ran no tests.
- Reverse-proxy and nginx logging of query-string tokens.
- DemoAccessFilter route classification and the rest of the security package (stores, Vaultwarden/bw CLI handling, magic-link email) beyond grep.
- The rest of EntityResolver value checks (:260-382) and QuestionShape.


---

# Reviewer: Backend

# Backend review (read only)

Paths relative to backend/src/main/java/com/cabin/orchestrator. Sizes: Zigbee2MqttAdapter 1069 lines, DeviceRegistry 1001, MqttBridgeService 768, WorkflowRuleService 731, HomeAssistantDiscoveryService 710, CabinEventService 501, DeviceHealthMonitor 474.

## 1. Top 8 findings

1. **MQTT connect is one-shot; broker down at boot means no ingestion until restart.** integrations/zigbee/Zigbee2MqttAdapter.java:317-336 and mqtt/MqttBridgeService.java:139-206. Both `@PostConstruct connect()` catch MqttException and only log. Paho `setAutomaticReconnect` only applies after a first successful connect. Fix: on failure, schedule a bounded retry (single-thread scheduler, exponential backoff, cap 60 s) calling the same connect body. Risk low-med, size S. Verify: new unit test with a client factory that throws twice then succeeds (extend MqttBridgeServiceTest / Zigbee2MqttAdapterTest).

2. **Event payload silently lost.** events/CabinEventService.java:493 and 499: `parseJson` returns `Map.of()` and `toJson` returns `"{}"` on any Exception, with no log. A serialization failure persists an event with an empty payload and nobody learns of it. Fix: log warn with eventId and exception class; keep the fallback. Risk low, size S. Verify: add case to CabinEventServiceTest with a non-serializable value, assert warn logged and row still written.

3. **Null error messages in workflow action results.** workflow/WorkflowRuleService.java:489-492 stores `e.getMessage()`, which is null for NPE and similar, and logs no stack trace. Fix: `String.valueOf(e)` or class name fallback, and pass `e` to `log.warn` so the trace exists. Risk low, size S. Verify: WorkflowRuleServiceTest, action that throws NPE, assert error field non-null.

4. **Duplicated, unchecked payload parsing in MqttBridgeService.** mqtt/MqttBridgeService.java:285, 642, 699 each do `mapper.readValue(payload, Map.class)` with `@SuppressWarnings("unchecked")`; each has its own catch-all that logs only `getMessage()` (293, 678, 728). Fix: one private `parseObject(topic, payload)` returning `Optional<Map<String,Object>>` using a `TypeReference`, logging topic and exception once. Risk low, size S. Verify: existing MqttBridgeServiceTest plus one malformed-JSON case per topic family.

5. **Default-charset byte conversion on outbound MQTT.** mqtt/MqttBridgeService.java:620, integrations/zigbee/Zigbee2MqttAdapter.java:982 and 1017 use `json.getBytes()`. JSON is UTF-8 by contract; platform charset differs on the Windows dev machine. Fix: `getBytes(StandardCharsets.UTF_8)`. Risk low, size S. Verify: Zigbee2MqttAdapterTest asserting payload bytes for a non-ASCII friendly name.

6. **Zigbee2MqttAdapter is a god class with a 110-line method.** `handleBridgeDeviceList` at 465-575 mixes JSON parsing, id resolution, inference, registry mutation and discovery map assembly; inference helpers (704-816, `processExpose` 73 lines) and publish/command code (973-1017) live in the same file. Fix: extract `ZigbeeExposeInference` (pure, static, JsonNode in, type and capabilities out) first; leave the handler untouched. Risk med, size M. Verify: Zigbee2MqttAdapterTest and ZigbeeRedetectDryRunTest unchanged and green, plus table test on the extracted class.

7. **Three parallel type and capability inferrers.** Zigbee2MqttAdapter.inferType/inferCapabilities (704, 483), MqttBridgeService.inferType (742) and inferCapabilities (330), HomeAssistantDiscoveryService.inferCapabilities (~700). The javadoc at MqttBridgeService.java:633 admits the shared "generic fallback" convention is duplicated by prose only. Fix: a shared `DeviceShapeDefaults` holding the fallback type and common capability rules; do not merge the protocol-specific rules. Risk med, size M. Verify: DeviceRegistryTest, MqttProtocolAdapterTest, HomeAssistantDiscoveryServiceTest.

8. **Health loop and registry small hazards.** devices/DeviceHealthMonitor.java:105 `@Scheduled(fixedDelay = 60_000)` is a magic number while peer thresholds are named constants (65-69); `checkHealth` is 81 lines (106-187). devices/DeviceRegistry.java:35 and 870: `deviceLocks` entries are never removed (verified: only `computeIfAbsent`), so ids that churn leak a lock object each; `seedDefaults` is 89 lines (91-180). Fix: property-driven interval (`${cabin.health.interval-ms:60000}`); split `checkHealth` per-device body into `checkDevice(status, now)`; remove the lock entry when a device is deleted. Risk low-med, size S-M. Verify: DeviceHealthMonitorTest, DeviceRegistryTest, add concurrent-update test around delete.

## 2. Done well, preserve

- DeviceRegistry per-device `synchronized (lockFor(id))` around read-modify-write, with an explicit comment that ConcurrentHashMap alone is not cross-map atomic (DeviceRegistry.java:34).
- Stale-data discipline: retained Z2M availability replay keeps the prior lastSeen (Zigbee2MqttAdapter.java:447-453); retained bridge/health is rejected as proof of liveness (handleBridgeHealth); stable MQTT client id with persistent session.
- Fail-closed degradation with named reasons: `declarationsOrNone` returns null and withholds freshness instead of guessing (DeviceHealthMonitor.java:372-381); WorkflowRuleService gates unfinished `notify_info` behind a flag and returns an explicit error; `@PreDestroy` shuts the confirmation scheduler (WorkflowRuleService.java:727).

## 3. Not verified

- I did not run `mvn test`, so no finding is confirmed by a failing test; severity is from reading only.
- I did not read the bodies of CabinEventService SQL, HomeAssistantDiscoveryService polling (118-300) or WorkflowRuleService trigger matching in full, so concurrency of `lastPolledAttrs`/`baselineGenerations` against the scheduled poll is unchecked.
- Whether Zigbee and MQTT clients use distinct client ids, and paho resubscribe behavior after automatic reconnect with cleanSession=false, not confirmed.


---

# Reviewer: Frontend

# App.jsx split review (read only)

Fact base: App.jsx is 11,434 lines. Tests import 30+ symbols from "./App.jsx" (App.test.jsx:6-11, AuthOrigins.test.jsx:7), so every step must keep a re-export from App.jsx until tests move. Module state is mutated: LOCATIONS (99, Object.assign at useHubLocations ~10380).

## 1. Extraction order (safest first)
Rule for all steps: move code verbatim, re-export from App.jsx, run `npx vitest run` (whole suite), then move the matching tests.
1. Pure device rules, S. 3726-3935 (WORKFLOW_BY_TYPE, deviceLifecycleState, groupDevices, filterDeviceManagerDevices, filterKeepingSelected, resolveDeviceManagerFilter) plus reorderIds/buildOrderedDeviceGroups/migrateLegacyDeviceOrder 3964-4014. Imported by DeviceManagerPanel, DmSeeView. Risk low (no React). Proof: App.test.jsx cases at ~2193 (filterDeviceManagerDevices) and the group-order tests.
2. Pure alert rules, S. 8283-8340, 8437-8690 (mergeStatusCheckItems, silencedStatusChecks, CRITICAL_SNOOZE_DURATIONS, automationAlertKey), 10211-10248 (alertLevelFor, deriveNavAlertLevels, navAlertLevelsFor). Imported by StatusChecksCard, useNavAlerts, NavRail. Risk low; depends on LOCATIONS (8437), so pass it in or import from step 5. Proof: mergeStatusCheckItems/silencedStatusChecks/navAlertLevelsFor tests in App.test.jsx.
3. Presence/security pure + badges, S/M. 10535-10763 (presenceBadgeModel, armedWhileOccupiedNotices, ArmedWhileOccupiedBanner, SecurityBadge). Imported by App shell only. Proof: armedWhileOccupiedNotices and Banner tests (App.test.jsx imports at line 8).
4. Storage hooks, S. readStoredJson 3936, useCollapsedSections 3949, useDraggableOrder 10294, useGroupedDraggableOrder 4015, useCenteredSelection 4094 into hooks/. Imported by DM, Monitoring, Rules panels. Risk low if the localStorage key strings are untouched. Proof: reorder tests (FamilyHubPanel reorder test) plus MonitoringStability.test.jsx.
5. Config/auth core, M. LOCATIONS/BUILD_API_BASES/trustedApiFetch 72-165, useGoogleAuth 239-453, demo auth 11108-11160, useHubLocations. Everything imports this, so do it after leaves exist; it is the dependency root (no cycles allowed). Proof: AuthOrigins.test.jsx, DemoAccess.test.jsx.
6. Polling hooks, M. useStatusCheckFeed 8371, useAutomationAlerts, useAlertAcknowledgments, useNavAlerts 10249, usePresence 10409, useSecurityState, useDisplayConfigs, useCheckinStatuses 1732. Proof: PollStability.test.jsx, awaitingReport.test.jsx.
7. Camera panel family, M. 453-1282 (CameraEventsPanel etc.). Self-contained, only needs auth. Proof: CameraEventsDesignPreview.test.jsx, App.test.jsx camera window tests.
8. Config cards, M. 2084-3270 (RemoteAccess, LocationRoles, GuestAccess, ManagedUsers, ConfigCard). Proof: LocationRolesCard.test.jsx, DemoAccess.test.jsx, ConfigCardCap.test.jsx.
9. SensorHistoryPanel plus outdoor/zoned helpers, L. 6160-7350 (about 1,200 lines, the biggest single unit). Proof: dayBucketDate.test.jsx, readingFormatHistory.test.jsx, outdoorBaseline cases.
10. Monitoring panel, L. 7352-8105 (LiveEventLog, tiles, KpiTile, kpiTileFor 5957). Proof: pm25Tile, sen66IndexTile, auroraTile, airQualityTile tests.
11. DeviceManagerPanel and Dm* views, L. 3270-5876. Last because it is tangled with step 1, 4 and Discovery overlay. Proof: DM section of App.test.jsx plus HaControls.test.jsx.
12. Rules/StatusChecks/Workflow, L. 8950-10210. Proof: RulesPanel location-split test, WorkflowRulesCard tests.

## 2. Top findings
1. 17 setInterval and 96 useEffect in one file with copy-pasted refresh loops; useStatusCheckFeed (8371-8417) is the good version (generation counter, focus/online refresh), most others are ad hoc. Extract a shared usePolledFetch.
2. useDraggableOrder 10294-10326: setItem at ~10311 is not in try/catch, unlike useCollapsedSections 3951 and the CLAUDE.md storage rule; throws in private mode. getId is recreated each render and hidden behind eslint-disable at 10315 and 10325.
3. useHubLocations ~10373: uses bare `fetch` (not trustedApiFetch/authedFetch) and mutates module-level LOCATIONS then bumps a counter; other components read LOCATIONS non-reactively (about 30 call sites per its own comment). Real stale-render risk; a context would fix it.
4. Clickable divs with no keyboard path: 4881 (pending import header), 5133 (DmDeviceRow), 5740 (modal-overlay). Grep found 0 `role="dialog"` in App.jsx, so DeviceDiscoveryOverlay (5632) has no dialog semantics, focus trap or Escape handling (not verified beyond grep).
5. Seven eslint-disable exhaustive-deps (6833, 6851, 6958, 7927, 9337, 10184, 10315). At 7927 and 6833 the disable comment sits above `useEffect(` rather than the deps line; the comment placement should be checked since it may not suppress anything.
6. 25 empty catches (`.catch(() => {})`/`catch {}`) swallow errors silently; for example useHubLocations hides a failed load with no state. Add an error state or at least a log in the polled hooks.

## 3. Preserve
- useStatusCheckFeed: generation counter, fail-open suppression, "outage is not evidence a condition cleared" comment (8371-8417).
- ALARM/CRITICAL collapse floor and CRITICAL_SNOOZE_DURATIONS (8637) as pure, tested rules.
- Exporting pure functions for direct tests, plus guard tests (AttentionCuesDrift, ThemeCatalogDrift, LayoutGuards).

## 4. Not verified
Did not run vitest, lint or the build. Did not read the bodies of most panels, so effect-dependency bugs beyond those cited are unchecked. Dependency-cycle risk in steps 5-6 is inferred from grep, not an import graph. Accessibility claims are from grep only (no rendered audit, no theming/contrast check). Line numbers are as of today's checkout.


---

# Reviewer: Tests and CI

# Test and CI review (read only, counts from files)

## 1. Coverage map (backend, 292 main .java, 200 test .java, 1,723 @Test/@ParameterizedTest)
Main files / test files by package (test files matched by path, so a rough proxy):
alerts 14/7, api 33/32, assistant 13/11, automation 2/1, devices 47/24, events 16/13, family 20/7, health 2/4, helpdesk 6/21, integrations 14/11, kafka 2/0, locations 3/1, mqtt 3/6, ontology 7/11, opportunities 8/5, platformimport 8/2, platforminfo 3/2, presence 12/7, recovery 1/1, roofspec 5/1, security 40/18, signalquality 1/1, storage 3/3, techid 5/0, weather 10/5, workflow 13/3, root 1/0.
Name-reference check (main class simple name never appears in any test file): 34 files. Notable: all of techid (5, incl. TechIdController, TechIdFindingService), family controllers (NotesController, ProfilesController, ChoreDefinitionsController, ChoreAssignmentsController, HolidaysController, ScheduleRulesController), OntologyController, LocationsController, RoofSpecController, JdbcRoofSpecStore, JdbcTrackedPersonStore, JdbcOccupancyHistory, CabinOrchestratorApplication. Name-reference is weak evidence (a controller can be hit via a differently named test), so treat as candidates.
Docker-gated: 46 test files use Testcontainers/@Container, 17 reference Docker availability or @EnabledIf/assumeTrue, 0 use @Disabled.
UI: 49 test files, 13,921 lines total; App.test.jsx is 8,226 lines (59%), 584 it/test calls, 99 describes, 106 waitFor, 55 querySelector, 6 beforeEach.
Python: 51 test_*.py files in 13 directories. No coverage tooling anywhere (no jacoco in pom.xml, none in package.json or workflows).

## 2. Top 8 findings
1. .github/workflows/family-notes-backend.yml (misnamed). It already runs full `mvn -B test` on ubuntu-latest for every backend PR, so CLAUDE.md "backend CI first runs after merge" is stale for the Java suite. Fix: S, rename to backend-pr-checks.yml and correct CLAUDE.md Testing. Caught by: docs-drift review only.
2. No PR-time CI for discovery-service: its 4 pytest files (tests/test_catalog, test_main, test_vendor_spec, test_web_lookup) are referenced by no workflow; only deploy-cabin-discovery.yml (self-hosted, post-merge) touches the dir. Fix: S, add a pytest job on paths discovery-service/**. Caught: PR job.
3. No coverage measurement (pom.xml has surefire 3.2.5 only; UI `"test": "vitest run"`). Techid (5 main, 0 tests) and the 6 family controllers are invisible. Fix: M, JaCoCo report plus `vitest --coverage` as artifact, no threshold at first. Caught: report diff in PR.
4. techid package untested (TechIdController, TechIdFindingService, TechIdFindingActionService). Fix: M, MockMvc and service tests. Caught: any PR touching it.
5. App.test.jsx 8,226 lines in one file: 55 querySelector (brittle to DOM/class change), only 3 fetch stubs, 6 beforeEach against 584 cases means setup is inlined per case. Fix: L, split by panel with a shared render helper; first step S, extract helper. Caught: UI job runtime and flake rate.
6. ZigbeeRedetectDryRunTest has 1 @Test and 0 assertions; it reads `redetect.bridge`/`redetect.live` system properties and prints a diff. In plain `mvn test` it cannot assert anything. Fix: S, move to a manual profile or add assertions. Caught: surefire run.
7. Docker-dependent tests (46 Testcontainers files) run in the same `mvn test` as unit tests with no split, so one daemon issue fails the whole PR job; 13 hits of Thread.sleep/@Timeout are potential flakes. Fix: M, tag Testcontainers tests, run unit and integration as two steps. Caught: separate failing step.
8. Path filters leave gaps: kiosk-cabin-ui.yml and family-notes-backend.yml watch only contracts/ and ui/ or backend/. Backend reads docs/ontology.yaml (ontology-catalog-gate covers part), but infra compose edits and docs/ontology.yaml-driven backend tests are not rerun by the backend job. Fix: S, add `docs/ontology.yaml` and `docs/ontology/**` to the backend and UI paths. Caught: PR job on those files.

Also checked: no `continue-on-error` or retries in the two PR jobs; both have timeout-minutes (25 and 15).

## 3. Proposed minimal PR-time job
Already close: reuse the existing two, add coverage and discovery.
```yaml
name: pr-checks
on:
  pull_request:
    paths: ['cabin-orchestration-platform/**','docs/ontology*','.github/workflows/pr-checks.yml']
permissions: { contents: read }
concurrency: { group: pr-${{ github.ref }}, cancel-in-progress: true }
jobs:
  backend:
    runs-on: ubuntu-latest
    timeout-minutes: 25
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with: { distribution: temurin, java-version: '21', cache: maven }
      - run: mvn -B test
        working-directory: cabin-orchestration-platform/backend
      - uses: actions/upload-artifact@v4
        if: always()
        with: { name: surefire, path: cabin-orchestration-platform/backend/target/surefire-reports }
  ui:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: '22', cache: npm, cache-dependency-path: cabin-orchestration-platform/ui/package-lock.json }
      - run: npm ci && npm test && npm run build
        working-directory: cabin-orchestration-platform/ui
  discovery:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with: { python-version: '3.12' }
      - run: pip install -r requirements.txt -r requirements-dev.txt && python -m pytest tests
        working-directory: cabin-orchestration-platform/discovery-service
```
Mark backend, ui, discovery as required status checks. No secrets, no self-hosted runner.

## 4. Not verified
Whether the PR jobs actually pass on main today (no runs executed); GitHub branch protection and which checks are required; the Python version and pip install working for discovery-service; whether the 34 name-unreferenced files are covered indirectly; the length of the longest single UI test case; flake rates; Docker availability semantics on ubuntu-latest for the 17 assumption-gated files.


---

# Reviewer: Readability and cleanup

# Craft review: FaceoftheCabin (read only, main as of 2026-12-06)

Base: backend/src/main/java/com/cabin/orchestrator (292 files, ~30k lines). Python, shell and mjs total 43 files, small and clean.

## 1. Top 10 cleanups (value over risk)

1. Delete three stub services. Paths: integrations/{google/GoogleHomeIntegration,kidde/KiddeIntegration,cameras/CameraIntegration}.java. Evidence: `grep -rln` for the three names across the repo returns only their own files. Two are empty TODO bodies; CameraIntegration returns two invented rtsp URLs. Action: delete. Size S. No behaviour change: yes (they are @Service beans with no callers; a bean-scan test is the only thing to run).
2. Fix swallowed interrupt. kafka/EventConsumer.java:133 `catch (InterruptedException ignored) {}`. Action: restore the flag with `Thread.currentThread().interrupt()`. S. Behaviour change: no, in practice only shutdown.
3. Merge duplicate `disconnect()`. mqtt/MqttBridgeService.java:763-767 and integrations/zigbee/Zigbee2MqttAdapter.java:1064-1068 are the same 4 lines. Action: one small `MqttClients.closeQuietly(client)` helper. S. Yes.
4. Merge duplicate MQTT connect boilerplate. Both classes do `new MqttClient`, `setCallback`, `setAutomaticReconnect(true)`, `setCleanSession(false)`, `connect` (MqttBridgeService:153-158, Zigbee2MqttAdapter:321-326). Action: shared factory (same file as item 3). S to M. Yes.
5. Unify the string-coercion helpers. 16 private static helpers named str/text/stringField/stringAttr/blankToNull/nullToEmpty across 13 files. Same name, different meaning: RoofSpecController.str returns only real Strings; PlatformSpecsCatalog.str does `String.valueOf`; AssistantInventoryService.text trims, PresenceRolesController.text throws. Action: one `Strings` utility with names that say what they do (`stringOrNull`, `trimmedOrNull`, `requiredString`). M. Not strictly: the str/text variants differ on non-String input, so do it per call site with tests.
6. Break up `GoogleAuthInterceptor.preHandle` (security/, 223 lines, longest method in the repo; 10 `"GET".equalsIgnoreCase` checks, 12 uses of startsWithBoth/equalsBoth). Action: table of open-read prefixes plus a `isOpenRead(request)` predicate; move the 2026-08-03 Firefox story to its own method javadoc. M. Security-critical, so only with WriteGateAuditTest and DemoAccessTest green. Yes if the table is equivalent.
7. Remove dated-diary comments. 62 comment lines start with a date, "Added 20..." or "Found 20..." (grep). Example: MqttBridgeService.connect has an 18-line comment on client IDs before one line of code. Action: keep the why in one or two lines, leave history to git blame and docs. M, mechanical. Yes.
8. Fix stale "home-hub isn't deployed yet" comments. 14 hits in 6 files (MqttBridgeService, HubLocationService, SecurityController, HomeAssistantAdapter, HaTokenHomeHealthIndicator, DeviceRegistry). CLAUDE.md (D23) says there is no home-hub and no second Home Assistant, so "yet" misleads. Action: reword per file. S. Yes. (Some hits are the intentionally blank HOME_HA_URL default, which is legitimate; check each.)
9. Unify `blank`. EntityResolver.java:367 defines `blank(String)`, used 6 times, while 131 call sites use `.isBlank()` directly. Action: inline or share with item 5. S. Yes.
10. Oversized methods that read badly (line counts from a brace-matching script): Zigbee2MqttAdapter.handleBridgeDeviceList 111, EntityResolver.decide 106, SystemStateManifestService.capture 102, DeviceRegistry.seedDefaults 90, MqttBridgeService.messageArrived 86. Action: extract per-step methods. L. Yes with tests.

TODO inventory: only 2 real TODOs in main (GoogleHomeIntegration:16, KiddeIntegration:17), both from one commit dated 2026-11-21 per git blame, and both die with item 1. Two other hits are historical comments about former TODO-stubs (AutomationRuleService:27 and its test). No FIXME, HACK or XXX in backend, infra, scripts, home-collector, discovery-service.

## 2. Sketches

Sketch A (item 1): before: `@Service class KiddeIntegration { void pollAlarmState() { // TODO } }` plus two siblings. After: files gone. Kidde is already bridged through HA to `cabin/kidde/co_alarm` (MqttBridgeService subscribes to it), so a stub claiming otherwise misleads.

Sketch B (items 3 and 4):
```java
// before, pasted in two classes
try { if (client != null && client.isConnected()) client.disconnect(); }
catch (MqttException ignored) {}
// after
MqttSessions.closeQuietly(client);   // one place, one comment on why failure is ignored
```

Sketch C (item 6):
```java
// before: ten inline blocks of path-and-method checks
boolean isKbRead = startsWithBoth(path, npath, ctx + "/api/kb/") && "GET".equalsIgnoreCase(m);
if (isKbRead) { return true; }
// after
private static final List<String> OPEN_READ_PREFIXES = List.of("/api/rules/", "/api/kb/");
if (isGet(request) && matchesAnyPrefix(request, OPEN_READ_PREFIXES)) return true;
```

## 3. Not verified
- No build or test run, so every "no behaviour change" is judged from reading.
- No unused private methods found by a same-file name count; unused public methods and unused Spring beans were checked only for the three stubs.
- Item 5 count (16 helpers, 13 files) is from a name-pattern grep, so helpers with other names are missed.
- Item 7 counts only comment lines beginning with a date or "Added/Found"; real total is higher.
- Not examined in depth: qa/cabin_qa.py (1049 lines), infra shell scripts, contracts/, ui/ (out of scope). Python env-var config looked tidy (5 uses, none duplicated), but I did not check .env files or compose for scattered constants.
- Method-length script counts only 4-space-indented members, so nested classes are skipped.

