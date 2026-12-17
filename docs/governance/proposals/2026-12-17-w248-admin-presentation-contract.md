# W-248 admin presentation: acceptance contract for the backup-job status card

Date: 2026-12-17. Author: Cowork. Status: **proposed**. Docs only. Requested by Codex on the #656 board (comment 7810762303), accepting Cowork recommendation 7810664494. This note ratifies nothing and changes no route, host, alert or runtime. It does not mark telemetry recovered, and job status is never evidence of completeness (W-250, D19, and the 2026-12-17 liveness note).

Sources read at main `ca4286fd`: `RecoveryController`, `RecoveryHeartbeatService.view`, `RecoveryControllerTest`, `RoleMatrixTest`, `DemoAccessPolicy`, `RecoveryStatusWidget`, `HourlyExportProbe` (#944) and `HourlyExportEvidence`. Nothing was run.

## Scope

One future implementation slice: a separate, administrator-only, read-only route and a card that show the latest hourly-export job record. Out of scope: wiring into `/api/alerts/active`, the Critical banner or Status Checks; any change to `/api/system/recovery`; the agent signal (its own later entry); history of past attempts; host install; any writer change.

## Contract

**C1. Separate surface.** A new route (name chosen at implementation) and a card beside the recovery card. The recovery view, its `state` word and its banner conditions are unchanged. Job status, alert state and component health are three separate things and none is derived from another.

**C2. Gate.** Administrator only. A signed-in non-administrator gets 403 and the probe is never called. An anonymous caller may get 401 from the session interceptor before the role check is reached; either refusal is acceptable and neither calls the probe. Demo policy DENY. Class-level `@CrossOrigin`. Read only: the route creates, writes and touches nothing.

**C3. Latest record only.** One object per job, `hourlyExport` first. The marker holds one record, so no history is shown.

**C4. Fields, exact set.** `job`, `state`, `lastOutcome` (nullable: RUNNING, QUIET, WRITTEN or FAILED as the marker recorded it, null when no record was read), `attemptAt`, `completedAt`, `lastSuccessAt` (UTC ISO-8601, null when absent), `attemptAgeSeconds` (from the attempt time, never from file mtime), `schedule`, `evidenceKind` (fixed text "job marker"), `scope` (fixed text, see C7), `placeholders` (see C6). No path, host name, raw marker text, row count or payload. A test asserts the exact key set.

**C5. States and card lines.** Server sends the state word; the UI maps it to the line below. UTC ISO from the server is shown in local time by the UI, as the recovery widget does.

| State | Card line | Notes |
|---|---|---|
| quiet | Run completed. No new rows to write. | Normal. Not "healthy". A late attempt for the current hour also qualifies; the card does not claim it ran on the hour. |
| written | Run completed. Wrote rows. | Says the job ran, nothing about completeness. Same late-attempt rule as quiet. |
| running | Running now, started <time>. | Inside the runtime limit. |
| awaiting | No attempt recorded yet for this hour. | Inside the grace window only. Neutral colour. Says what the record shows, not that the job has not started. |
| overdue | No run recorded for an hour that is due. Last outcome: <lastOutcome>. | Counted from the attempt. The last recorded outcome stays visible, including FAILED. |
| failed | Last run failed. Last success: <time or "none seen">. | Last success shown beside, never replaced. |
| stalled | A run started <time> and has not finished. | RUNNING past the runtime limit. |
| unknown | Cannot tell. No readable job record. | The job may have run: publishing the marker can fail, so a missing or stale record is not proof the job did not run. Absent, malformed, unsafe path, changed while read, future-dated or unexpected schedule. Never shown as ok or as off. |
| disabled | Turned off in configuration. | Only from an explicit setting or the `-` schedule sentinel. Never from a missing file. |

Alarm colour only for failed, stalled and overdue.

**C6. Placeholders labeled in details.** The grace window and runtime limit have no observed basis. The card shows them only inside a collapsed "Details" section, each labeled "placeholder, not measured", with the schedule. They are not shown in the headline line and never described as a service level.

**C7. Fixed footer on every state.** "Shows whether the job ran. It does not show that the backup is complete." Wording such as "backed up", "protected" or "recovered" is forbidden anywhere on the card.

**C8. Failure handling.** If the route fails (not 401 or 403), the card says "The hub could not read the job status." and shows no state. A 401 or 403 is quiet for non-administrators, as in the recovery widget.

## Acceptance tests (all new, hosted CI)

1. Every signed-in non-admin role: 403, probe never called. Anonymous: 401 (interceptor) or 403, probe never called.
2. Admin: 200, exact key set from C4, nothing else.
3. Demo classification (`DemoAccessTest.everyMappedGetRouteIsClassified`) and `RestControllerCorsGuardTest` pass with the new route; `RoleMatrixTest` has an ADMIN row.
4. A response built from a path-like root, a raw marker and a host name contains none of them.
5. One backend state test per C5 state, including running, unknown (each cause), disabled (explicit and sentinel, not absent). An OVERDUE case whose last recorded outcome is FAILED returns `state` overdue with `lastOutcome` FAILED and the card shows both. A null record gives `lastOutcome` null.
6. Observing twice leaves the archive directory unchanged (no write, no marker creation).
7. UI: one render test per state, the C6 details block, the C7 footer on every state, quiet 401 and 403, the OVERDUE line naming its last outcome, and the C8 error line.
8. Static check: the card source contains none of the C7 forbidden words.

## Does not change, does not claim

No route, workflow, deploy, host, alert, banner or recovery behavior changes in this PR. No telemetry is shown or claimed recovered, complete or restorable. Release HOLD stays for anything not verified. D19 stays `implemented - awaiting ratification`. Backlog id and score for the implementation slice are Codex's call: W-248 already carries "in progress, backend marker merged" and this contract is its presentation acceptance, so I propose no new W id and no score change.

Evidence tokens: backend, UI and hosted tests `NOT_RUN` (read-only design). Probe wiring `NOT_MEASURED`.
