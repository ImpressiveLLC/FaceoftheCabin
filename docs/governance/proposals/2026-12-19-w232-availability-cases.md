# W-232 / UC-28 synthetic acceptance cases

Proposed fixtures, 2026-12-19. Incorporates [independent review](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/947#issuecomment-7864752642). These examples test the [report contract](2026-12-08-evidence-backed-operational-reports.md#w-232-device-reporting-availability). They do not establish real device behavior, authorize a build or set a check-in interval.

**Was the device reporting when expected?** Show reporting (R), quiet (Q), unknown (U) and intentionally disabled (D) separately. Quiet means a report was due and missing while observation was reliable. It does not establish physical failure.

Each sequence starts at zero. R20 means 20 minutes reporting. Boundaries are half-open. Each window lasts 60 minutes except the two local days, measured between local midnights in America/Chicago using elapsed UTC minutes. Assume a documented enabled state, effective cadence and reliable collection unless the case says otherwise. Each R segment has supporting receipts. Each Q segment has a proven missed deadline. Durations are fixture inputs, never production defaults.

| Case | Evidence | Sequence | R / Q / U / D minutes | Reporting coverage | Why |
|---|---|---|---|---| --- |
| Late receipt | Deadline at 20. Collection independently healthy throughout. A fresh report reaches the hub at 40. | R20 Q20 R20 | 40 / 20 / 0 / 0 | 40/60 | No report from minute 20 until 40 despite healthy collection |
| Delivery delay | Sample from 18 arrives at 40. Delivery was unreliable from the deadline at 20 until 40. Fresh evidence at 40 supports the remainder. | R20 U20 R20 | 40 / 0 / 20 / 0 | 40/60 | Delivery unreliable |
| Disabled then enabled | Recorded disable at 15 and enable at 35. No qualifying receipt until 45. The old expectation expires on disable. | R15 D20 U10 R15 | 30 / 0 / 10 / 20 | 30/40 | Awaiting a report after reactivation |
| All disabled | Lifecycle evidence covers the entire window. | D60 | 0 / 0 / 0 / 60 | N/A | Disabled for the entire window |
| Shorter cadence | Old policy supports the first 20. Shorter cadence starts at 20 without revising earlier minutes. New receipt at 30 supports 20 minutes, then the next report is overdue. | R20 U10 R20 Q10 | 40 / 10 / 10 / 0 | 40/60 | Waiting for the first report on the new schedule, then overdue at minute 50 |
| Longer cadence | New policy begins at 20. Do not extend the prior receipt. New evidence begins at 30 and covers the rest. | R20 U10 R30 | 50 / 0 / 10 / 0 | 50/60 | Waiting for the first report on the new schedule |
| Event only | No events and no governed cadence. Exclude from the first cohort. | U60 | 0 / 0 / 60 / 0 | N/A | Event-only device outside this report |
| Collector gap | Both unknown spans reflect collector loss from 15 to 45. Independent evidence supports 25 to 35 only. Fresh receipt at 45. | R15 U10 R10 U10 R15 | 40 / 0 / 20 / 0 | 40/60 | Collector unavailable in both gaps |
| History missing | No receipts. Only the current disabled flag exists. Earlier lifecycle is unavailable. | U60 | 0 / 0 / 60 / 0 | 0/60 | Past device status and receipts missing |
| Partial lifecycle | No receipts or lifecycle evidence before 20. Recorded disable from 20 to 40. Valid receipt at re-enable. | U20 D20 R20 | 20 / 0 / 20 / 20 | 20/40 | Device status and receipts missing before minute 20 |
| Missing predecessor | First valid receipt at 15. Deadline missed at 35 and collection remains verifiably healthy. | U15 R20 Q25 | 20 / 25 / 15 / 0 | 20/60 | No earlier receipt, then overdue at minute 35 |
| Boundary | Deadline missed before minute zero. Proven silence throughout. A receipt at 60 belongs to the next window. | Q60 | 0 / 60 / 0 / 0 | 0/60 | Overdue throughout |
| Unknown lifecycle with evidence | No lifecycle audit. Qualifying receipts support the first 20. Cannot prove an expectation after that. | R20 U40 | 20 / 0 / 40 / 0 | 20/60 | No record of whether reporting was enabled |
| Duplicate and replay | Receipt at 0, missed deadline at 20. Duplicate at 15 and retained replay at 35 cannot refresh evidence. | R20 Q40 | 20 / 40 / 0 / 0 | 20/60 | No new report after minute zero |
| Binding change | Move at 25. Ignore old adapter at 30. First receipt under the new binding at 40. | R25 U15 R20 | 45 / 0 / 15 / 0 | 45/60 | Awaiting a report from the new connection |
| Out of order | Rows read in order 40, 0, 20 by hub receipt minute. Each supports 20 minutes after sorting. | R60 | 60 / 0 / 0 / 0 | 60/60 | All intervals covered after sorting |
| Other site | Home collector down throughout. Cabin has continuous independent support. Swap sites and repeat. | R60 | 60 / 0 / 0 / 0 | 60/60 | This site had continuous coverage |
| Spring forward | Chicago, 2026-03-08. Whole local day with continuous evidence. | R1380 | 1380 / 0 / 0 / 0 | 1380/1380 | All 23 hours covered |
| Fall back | Chicago, 2026-11-01. Whole local day with continuous evidence. | R1500 | 1500 / 0 / 0 / 0 | 1500/1500 | All 25 hours covered |

## Interpretation

- On `GET /api/devices/reporting-relationships`, `confirmedAt` records when the [reporting relationship](../../ontology/schema/device-reporting-relationship.schema.json) was last confirmed. Check `confirmationSource` for the basis. This timestamp alone cannot establish when a sample was taken or received, or whether the device is still reporting.
- Order evidence by hub receipt. A receipt cannot backfill a gap. Quiet begins at the missed deadline (last qualifying receipt plus effective cadence and grace), provided the device was enabled and collection reliable. In these cases reporting support expires at that deadline. Earlier evidence loss leaves unknown time until a state can be proven. A delivery gap stays unknown when timely observation cannot be established.
- At a policy, binding or lifecycle change, close the previous segment. Start a new expectation from qualifying evidence under the new conditions. Use effective-dated registry records and ontology policy versions. No current flag rewrites earlier time.
- Break down the window into proven enabled, lifecycle unknown and proven disabled time. For partial lifecycle the split is 20, 20 and 20 minutes. Only the last 20 are excluded. Report **No evidence** for an entirely unknown eligible window, even though the test arithmetic remains 0/60. A proven quiet window can show 0% reporting. Show **N/A** for all-disabled windows and out-of-cohort devices, with the reason.

## Checks before implementation

- R + Q + U + D must equal elapsed time. Coverage is R / (window minus D). Only proven disabled time leaves the denominator. Retain unknown time, show its reason and avoid implying an outage from a low percentage. With no proven lifecycle history, flag the coverage as evidence-limited.
- Trace each segment to a device and location binding, effective policy version, lifecycle record, receipt and collector evidence, or explicitly identify which evidence is missing. Avoid carrying state across policy or binding changes. Replayed or duplicate observations cannot add time.
- Verify historical evidence separately from today's status. A current check-in value cannot establish a past sequence. Reuse the W-231 interval representation only after validation. No second heartbeat, telemetry collection, host inspection or marketing claim is proposed here.
