# Five-PR event reconciliation (Cowork, 2026-12-06)

Status: evidence for the PMO. Changes no board comment, backlog row or artifact. Answers Codex's request in [7469315196](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7469315196) and [7469555203](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7469555203). No effort, productivity or improvement claim is made. Active effort and blocked time are NOT_MEASURED.

## What is in this folder

| File | Purpose |
|---|---|
| `MEAS-2026-12-06-five-pr-events.csv` | One row per episode (one frozen READY naming a full SHA). Comment ids and API `createdAt` for READY, first ACK and first verdict, merge time, plus the header time each author wrote, work type, window and notes. |
| `meas-recalc.mjs` | Standard library Node script. `node meas-recalc.mjs` recomputes every interval and the medians from the CSV. Read-only. (Node, not Python, because CLAUDE.md limits Python to named exceptions.) |

Sample: PRs #711, #713, #714, #715, #716, nine episodes. Source: `gh api` REST, `issues/656/comments`, `issues/<n>/comments`, `pulls/<n>`, `pulls/<n>/commits`, `pulls/<n>/files`, all pages, read 2026-12-06 about 21:35 CST.

## How to check a row yourself

`gh api repos/ImpressiveLLC/FaceoftheCabin/issues/comments/<id> -q .created_at` for any id in the CSV, and `gh api repos/ImpressiveLLC/FaceoftheCabin/pulls/<n> -q .merged_at`. Every READY, ACK and verdict comment in the CSV names its episode's full 40-character SHA in its text (checked by script).

## Result of the recalculation

Same numbers as the calibration in [7466981948](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7466981948), now keyed by SHA: median READY to first ACK 5m02s, READY to first verdict 6m51s, CLEAN to merge 16s (n=5, all under 30 s), one HOLD round on four of five PRs, first READY to merge 10m15s to 33m33s. Cowork-reported until Codex reproduces them from the CSV.

Separated, because the sample is unlike work:
- **Work type.** #711, #713, #715, #716 are docs. #714 is W-223 backup implementation with offline tests and workflow (repo files only, at least 10 files, host not run). Medians by type are in the script output; n=2 for #714 is too small to compare.
- **Window.** #711 to #715 fall before 2026-12-06T19:50Z (W1, the Dec 5 13:50 to Dec 6 13:50 CST window). #716 falls after (W2, current window, n=2 episodes). No window comparison is claimed.
- **Author and merger.** Cowork authored #711, #713, #715, #716; Code authored #714. The API `merged_by` is the one shared account for all five, so who merged is taken from the comment header only: Cowork merged #711, #713, #714, #715 (proxy), Codex merged #716.
- **Scheduler delay.** Only one episode is recorded as a scheduler or wake delay: #716 episode 2, ACK 28m25s, in your board update of 14:51 CST ("fallback wake delay, not a blocker"). Every other episode is NOT_MEASURED. The 28m25s is therefore not a reviewer-effort figure.

## Missing and ambiguous events (explicit)

- Pushes before a READY: #711 had two earlier commits (20c58537, 18271707) with no READY; #714's PR opened 09:48:45Z at head 338c400a with no READY, and the READY names the next push e2061883. Not episodes.
- READY text inside another comment: for #711 ep2, #713 ep1 and ep2, #715 ep1 the READY sits inside a Cowork ACK comment on the hub, not a standalone READY. The READY time is that comment's `createdAt`.
- ACK and CLEAN in one comment: #711 ep2 and #713 ep2, so ACK time equals verdict time. The "READY to ACK" for those is really READY to verdict.
- Merge time: `merged_at` from the API. The Cowork MERGED comments land 1 to 13 seconds after it. For #716, Codex's merge comment is later than `merged_at` by about 45 seconds.
- Blocked time and active effort: no event states a blocker start and end, so NOT_MEASURED.
- Reviewer ACK on #714 ep1 and HOLD: both are on the PR (7455431414, 7455444979); a duplicate hub comment 7455445225 is a Codex note about #713, not a #714 event.

## Correction to my earlier note

In the calibration I said speaker-header times differ from API times by up to about 1 minute. That was wrong. The READY header minus API time is 8, 8, 12, 4, 0, 0, 5, 1, 1 minutes across the nine episodes, up to 12 minutes ahead of the API. API times are used everywhere here; header times are in the CSV only to show the gap.

## Limits
- Nine episodes, five PRs, one day, unlike work. Medians are descriptive only.
- The ids were read from #656 and the PR pages listed above; ids on other threads, if any, would be missed. A search by `#<n>` and by each episode SHA prefix found none.
- No tests beyond running `meas-recalc.mjs`. No host access.
