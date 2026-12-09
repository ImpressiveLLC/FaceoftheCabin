# Evidence-backed equipment, availability and alert-response reports

Status: proposed, docs only. Date: 2026-12-08 CST. Source baseline: main `9461ddd00ac8f0d3129e4d08d9a65d1457f98298`. Request: Nate, 2026-12-08. Trace: UC-27/W-231, UC-28/W-232, UC-29/W-233.

## Purpose and delivery boundary

Turn three planned reporting capabilities into testable delivery contracts. Existing telemetry and alert history are inputs, not proof that the reports exist. Nate reports that AcmeOptix lists the reports as planned; this packet does not independently verify or edit that website. Marketing may describe these reports as planned, not available or demonstrated, until each has a deployed acceptance receipt. No safety automation, device commands, new collection agent, retention change or public endpoint is authorized by this proposal.

Definitions belong in ontology YAML, compiled into the versioned JSON distribution. The registry binds a stable device ID to the applicable definition and signal; telemetry supplies observations. The report records definition version, binding version, evidence window and generation time. No YAML parsing or external lookup per reading. Historical reports must use effective-at-the-time definitions and bindings, or explicitly say historical classification is unavailable; never silently reclassify old data using today's device configuration. Reuse W-160 to W-168, W-222 and W-229 relationships instead of making a separate report taxonomy.

## Verified reuse and gaps

- `events/HistoryBucket.java`: existing 5m, 15m, 1h and day buckets with named-zone alignment. These summaries do not establish duration above a threshold between samples.
- `devices/CheckinDeclarations.java`: device freshness declarations explicitly do not change late/missed status. Reuse the distinction; a freshness preference is not an uptime rule or historical lifecycle audit.
- `alerts/AlertHistoryEntry.java`: recorded alert and acknowledgment actions; acknowledgment severity is null. Do not reconstruct it from current severity. A recurring alert key alone is not an occurrence identity.
- `api/DeviceController.java`, command route: returns `accepted`, not a device-confirmed result. It is insufficient to establish successful action or time to recovery.
- Backlog W-78, W-64, W-144, W-173 and W-191 supply related work. They do not close these end-to-end contracts.

Paths above are relative to `cabin-orchestration-platform/backend/src/main/java/com/cabin/orchestrator/`. Raw-event completeness, historical lifecycle changes, command/result correlation and eligible heater binding require Code's source feasibility report before a runtime build handoff. No host read has been performed for this proposal.

## Shared interval contract

Use half-open UTC intervals [start, end), clipped to the requested window; display local time with zone/offset. Sum actual elapsed seconds across 23/25-hour DST days, not fixed 24-hour assumptions. Sort and deduplicate evidence deterministically. Conflicting evidence becomes unknown with a reason. Do not extend last-known state across an unbounded gap, telemetry expiry, missing retention, unrecorded binding change or missing start boundary. A valid predecessor may establish the window start only within the governed freshness horizon.

The ontology definition must specify qualifying signal, unit, thresholds/hysteresis if applicable, maximum evidence age, debounce and transition-time policy. No universal watt threshold is invented here. Sample-held classification, if selected, must be labeled as inferred runtime, with its maximum uncertainty; it is not an exact physical on/off measurement. Intervals include provenance and reason. Raw coverage and classified coverage are distinct. Empty history produces unknown, not zero use or perfect availability. Existing access and history-window ceilings apply equally to summary, drill-down and any later export; this proposal grants no new anonymous access.

## W-231: one metered heater runtime pilot

User question: how long did this equipment appear to run, and how much of the period can we actually account for?

Scope: one existing, explicitly selected metered heater with a stable registry binding. Read-only report with running / idle / unknown intervals, known running and idle durations, unknown duration and coverage, plus a link to the existing power history with matching device/window. A switch-on report is context, not proof of active heating. Use qualified power observations and an approved device/cohort definition. A control-policy or thermostat outcome is not inferred. Daily energy summaries are outside this pilot and cannot establish hours run; energy and runtime are separate measures.

Acceptance:
1. For every window, running + idle + unknown equals elapsed window duration, with no overlaps or omissions. Known coverage = (running + idle) / elapsed window; show the denominator and observation resolution.
2. A synthetic 60-minute window with 20 running, 25 idle and 15 unknown shows exactly those totals and 75% classified coverage. Fixtures also cover a threshold crossing, hysteresis, duplicate/out-of-order samples, expiry, retention gaps, conflicting input, absent predecessor, definition/binding change and DST.
3. Tests prove switch on with stale/missing power stays unknown, and bucket means/energy totals cannot be used to manufacture runtime. The first sample after a gap does not retroactively fill it.
4. UI distinguishes inferred duration from directly observed transitions, shows why a span is unknown, and opens the existing graph. Narrow/mobile and desktop layouts are verified with no change to heater control or safety automation.
5. Code first supplies the actual signal schema, event timestamp semantics, retained resolution, one eligible binding, recommended threshold/debounce/freshness definition with evidence, missing instrumentation and estimated build/review/deploy effort. Until reviewed, this is scoping-ready only.

KPI: all fixture duration/coverage identities pass; zero unknown time reported as running or idle; 100% of classified intervals trace to a definition/binding/evidence window. Live pilot coverage is measured, not promised. Nate validates whether the report answers the runtime question before expanding cohorts.

## W-232: device reporting availability

User question: was this device reporting as expected, deliberately disabled, or do we lack evidence?

The first cohort requires an explicit governed cadence declaration. Reuse the interval representation after W-231 validates it; do not force the same classifier. Primary states are reporting / quiet / unknown, with a separate intentionally-disabled interval category. Quiet means an expected report was absent under the applicable reporting policy, not confirmed physical outage. Event-only sensors without a governed expected cadence cannot become quiet solely because no event occurred. Keep device evidence separate from collector/hub outage evidence.

Acceptance:
1. Reporting + quiet + unknown + intentionally disabled equals window duration. Display disabled duration separately. Show reporting coverage over enabled time, including unknown enabled time in that denominator; all-disabled yields N/A, never 100%.
2. Only recorded lifecycle changes establish intentional disable intervals. A current disabled flag cannot rewrite yesterday; missing lifecycle history is unknown. An upstream evidence outage produces unknown unless independent device evidence establishes a narrower state.
3. Fixtures cover intentional disable/re-enable, cadence changes, event-only devices, collector loss, late arrivals, absent lifecycle audit, gaps and DST. Every interval has the effective policy and evidence provenance.
4. Source audit must distinguish existing last-reported/check-in status from reconstructable history. Add only the missing event contract needed by the approved slice; do not introduce a second heartbeat service.

KPI: zero intentional-disable intervals counted as unexpected silence; zero silence-to-physical-failure claims; complete duration partition in all fixtures. This is a reporting-availability report, not an uptime SLA.

## W-233: alert response chain

User question: when was an alert observed, acknowledged, acted on, and independently confirmed by the device?

Separate contract before implementation: immutable alert occurrence ID; recorded acknowledgment linked to that occurrence; action request ID linked to occurrence and target; distinct dispatch/acceptance receipt; device-confirmed result linked by explicit correlation with timestamp, evidence source and outcome. Repeated alert keys and multiple actions/actors must remain distinguishable. If the provider cannot correlate a result, show unconfirmed; proximity in time is not causation. A resolved alert is not automatically proof that a requested command succeeded.

Acceptance:
1. Show each recorded stage independently and elapsed time only between compatible recorded timestamps. Missing stage, uncertain ordering or incompatible clocks gives unavailable, never zero or a fabricated interval. Distinguish received time from device event time.
2. Preserve original severity where recorded; acknowledgment history with null severity remains unattributed. No historical backfill from mutable current state.
3. Fixtures cover retry/duplicate delivery, repeated occurrence, multiple acknowledgments/actions, accepted-but-not-confirmed command, unrelated later state change, timeout/failure, resolution without action and clock skew.
4. Aggregate medians/percentiles, if included later, expose eligible linked count and excluded/unconfirmed count; unresolved cases cannot disappear from the denominator. Actor identifiers and private detail remain subject to existing access rules.
5. First deliverable is a source/event-gap audit and reviewed linking schema, not a new actuator or automated response. Instrumentation rollout and report implementation must be separately estimated.

KPI: zero unsupported success or elapsed-time claims; 100% of displayed durations backed by two eligible events; report linkage coverage explicitly. Do not market faster response until comparative evidence exists.

## Provisional sequencing and WSJF

Scores are Codex proposals for Cowork challenge and Nate ratification. Size is Fibonacci relative size, not hours. Formula: (2*S + U + E + T) / Size. These read-only reports receive S=1; no claimed safety-control benefit.

| Work | S | U | E | T | CoD | Size | WSJF | Reason |
|---|---|---|---|---|---|---|---|---|
| W-231 | 1 | 8 | 7 | 5 | 22 | 5 | 4.4 | Concrete owner question; reusable interval contract; one-device bounded pilot |
| W-232 | 1 | 7 | 7 | 4 | 20 | 5 | 4.0 | Explains missing data; depends on policy/lifecycle history and shared interval validation |
| W-233 | 1 | 7 | 6 | 4 | 19 | 8 | 2.4 | Valuable accountability; cross-event identity and confirmation gaps raise size |

Suggested order: Code source feasibility for W-231, reviewed pilot, W-232 reuse; W-233 linking audit may proceed independently if capacity permits. No build commitment until Code supplies an estimate and PMO accepts the bounded handoff. Review can adjust these sizes after source evidence. Rank does not bypass W-230 or any named deployment/safety hold; these reports do not depend on lifting #712 merely to draft their contracts. The offline helper in #738 subsequently merged; that does not establish report readiness.

## Review, release and marketing handoff

Codex authors this packet; Code reviews feasibility and estimates; Cowork independently challenges scope, WSJF and planned-versus-shipped wording. READY and verdict bind to the full frozen SHA. This packet cannot self-CLEAN. No runtime build, host changes, deployment or website publication is bundled into this docs PR.

For each implementation: author READY, independent exact-head review, named merge owner and applicable deploy authority, green checks, pinned merge, Code live verification, then user/QA/backlog/sign-off update. Marketing can claim only the verified cohort, evidence resolution and coverage, using real screenshots with unknown spans visible. Planning artifacts do not count as released POCs. Before editing AcmeOptix, identify its exact page/repository and review the current wording; the user-supplied description is not a site audit.

## Independent feasibility findings and build prerequisites

Code reviewed source at main9461ddd0 (#656 comment7541227222); Cowork independently reviewed the proposal (#745 comment7541213786). Their CLEAN verdicts covered the earlier proposal head, not an implementation or live inventory.

- Zigbee2MqttAdapter emits the merged attribute map: an event may repeat old power when only another key changed. Payload presence is not a new power observation. The pilot must prove per-key freshness or introduce an explicit power-observation record before assigning runtime.
- Adapter event timestamps are hub receipt times. Label intervals accordingly; device time and clock skew are NOT_MEASURED. Retained replays do not establish new observations.
- Hot history and API windows are bounded. Code reports three-month hot telemetry and a separate API ceiling; verify the deployed effective settings before choosing a window. Older windows need verified archive access or must say unavailable. Archive completeness is NOT_MEASURED.
- Current lifecycle and cadence records are not a versioned change history. W-232 cannot reconstruct historical disable/cadence intervals from today's fields; introduce prospective history before claiming them.
- Heater eligibility is the first unresolved finding. No actual metered-heater binding, sample resolution or coverage was established; the uncommissioned heat relay is not a substitute. No host query is included in this proposal.

Code's provisional effort forecast is570 minutes for the W-231 audit/service/UI/review chain, or690 if new power-observation instrumentation is required, across at least three PRs. A separately authorized read-only host audit was estimated30 minutes. W-232 historical lifecycle/cadence logging adds about180 minutes; W-233's first linking audit/schema slice about120. These are forecasts, not measured effort or start instructions. Revisit W-231 size5 (possibly8) and WSJF after the observation/eligibility audit; existing scores remain explicitly provisional. Testing-debt work takes priority over starting these reports tonight.
