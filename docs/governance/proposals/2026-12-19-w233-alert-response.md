# W-233 / UC-29 · What happened after an alert?

Proposed evidence contract, 2026-12-19. [Report requirements](2026-12-08-evidence-backed-operational-reports.md#w-233-alert-response-chain). No new commands, data collection, access, live testing or report implementation.

**Example:** “Alert at 8:00. Snoozed at 8:02. Command accepted at 8:04. Device confirmation unavailable.” The two minutes measure time to snooze only when both records identify the same occurrence and their clocks agree. Whether silencing qualifies as acknowledgment or requires a distinct response event is an open policy decision.

## What the backend records today

Static review of main `6d38b2c6`. Paths below are relative to [the backend](../../../cabin-orchestration-platform/backend/src/main/java/com/cabin/orchestrator) and describe source behavior only.

| Record | Evidence available | Missing guarantee |
|---|---|---|
| `alerts/AlertHistoryService.java`, `alerts/AlertHistoryEntry.java` | Merges stored alert transitions and automation events. Automation entries use an event ID. The combined history has a cap. | Entry identity alone cannot join a later acknowledgment to one particular recurrence. A partial read cannot establish absence. |
| `alerts/AlertAcknowledgment.java`, `AlertHistoryEntry.ofAcknowledgment` | Key, action, actor and time. The acknowledgment model can carry server-derived severity. History acknowledgment severity can be null. | Current acknowledgment state cannot reconstruct earlier severity or occurrence. |
| `workflow/model/WorkflowExecution.java`, `workflow/WorkflowRuleService.java` | Execution, trigger event and per-action results. A skipped action can have success set to true. | A result flag cannot prove dispatch or physical completion. An execution can cover multiple actions. |
| `api/HaServiceController.java`, `events/CabinEvent.java` | Service outcome and separate timestamped telemetry with optional provenance. | These records alone do not guarantee a durable, explicit link from an alert through a request to a device result. |

## Proposed links

Every record needs its own immutable ID, site, evidence source, recorded UTC receipt time and clock identity. Preserve original event time and clock separately when known. Restrict readers to authorized sites and roles. Never infer actor identity or expose private details through aggregate views.

1. **Occurrence** — Assign an occurrence ID at raise. Preserve the original alert key, source binding and recorded severity. A recurrence gets a new ID. Resolution references that occurrence only.
2. **Acknowledgment** — Link each acknowledgment event to one occurrence. Preserve action and authorized actor reference. Count only explicit acknowledgment actions under an approved policy. Automatic expiry, clearing and mere viewing do not qualify.
3. **Request** — Link a logical request ID to the occurrence, exact target binding and action. Keep separate requests separate, even from the same actor. A request can precede acknowledgment.
4. **Attempt** — Give each dispatch attempt its own ID under the request. Record dispatch and provider acceptance, rejection, timeout or failure as distinct events. A skipped action is never dispatched. A timeout leaves the outcome unknown. Never trigger a retry from this report.
5. **Confirmation** — Require a recorded provider correlation that uniquely links independent device evidence to the attempt, target, site and requested outcome. A matching state alone cannot establish the link. Show the actual outcome, including failure. Missing or ambiguous correlation stays unconfirmed.

Deduplicate by source and immutable event identity. Conflicting duplicates remain disputed. Never join by nearest timestamp, alert key alone or today's device assignment. Keep unlinked history visible within existing permissions. No retrospective assignment.

## Synthetic acceptance cases

| Input | Expected report |
|---|---|
| Same key raised twice, one acknowledgment explicitly linked to the second | First remains without a linked acknowledgment. |
| Two people acknowledge one occurrence, two distinct requests follow | Preserve both acknowledgments and both request chains. Label first eligible acknowledgment separately. |
| Retry after timeout, duplicate delivery of the second receipt | One request, two attempts, one copy of the receipt. Timeout remains visible and does not prove failure. |
| Timeout followed by a uniquely correlated device confirmation | Keep the timeout and its initially unknown outcome. Show the later confirmation separately. Measure from dispatch only with compatible, ordered timestamps. No retry is implied. |
| Provider accepts, then unrelated telemetry matches | Accepted, unconfirmed. No time to confirmation. |
| Skipped action with success flag, or explicit rejection | Show skipped or rejected respectively. Neither counts as device success. |
| Alert resolves without any action | Resolution only. No invented acknowledgment or command. |
| Confirmation for a different site, stale binding or ambiguous reused provider ID | No attribution. Preserve the authorized evidence separately. |
| Result delivered before its request record | Reconcile by explicit IDs when available. Suppress durations until ordering and clocks are established. |
| Correlated device failure after acceptance | Show acceptance and confirmed failure separately. |
| Missing timestamp, incompatible clocks, negative delta or truncated history | Mark affected timing unavailable. Do not substitute zero. |
| Legacy acknowledgment with null severity | Leave acknowledgment severity unknown even when current severity is known. |

Show elapsed time only between explicitly linked stages using compatible clocks and proven order. Label hub receipt durations separately from device event durations. For any later aggregate, disclose the cohort, eligible linked count, unresolved or unconfirmed count and other exclusions by reason. Keep missing evidence in the cohort. Do not publish faster-response claims from these examples.

## Before building

Review the acknowledgment policy, per-provider correlation guarantees, access controls, retention boundaries and clock provenance. Estimate instrumentation separately from the read-only report. Require tests proving every displayed duration has two eligible records and no unsupported success claim.
