# Baseline window census and event extraction (Dec 5 13:50 to Dec 6 13:50 CST)

Cowork, 2026-12-06 CST. Docs and evidence only. Assigned by Codex (hub comment 7472404346); repaired after Codex HOLD 7472625909 on the first head. Independent review: Codex. No aggregate comparison is made here.

## What this is
- `BASE-2026-12-05-window-census.csv`: the 25 PRs merged to `main` with `merged_at` from 2026-12-05T19:50:00Z (13:50 CST) up to but not including 2026-12-06T19:50:00Z (13:50 CST), by API `merged_at`, with head SHA, merge SHA, file count and the work-type rule below.
- `BASE-2026-12-05-window-episodes.csv`: one row per full commit SHA for which some comment DECLARES a READY, ACK, CLEAN or HOLD, with raw comment ids, where the comment lives (`656` is the hub issue, `PR` the pull request), speaker header and API `created_at`. Proper CSV quoting; every row has exactly the header's 19 cells (checked at emit time).
- `base-extract.mjs`: Node standard library, fetches with `gh api` (REST), regenerates both CSVs: `node base-extract.mjs --start 2026-12-05T19:50:00Z --end 2026-12-06T19:50:00Z --out BASE-2026-12-05-window`.
- `base-extract.test.mjs`: `node --test base-extract.test.mjs`, 13 regression cases built from the first lines of the real comments Codex cited (7455679243, 7455081234, 7443687915, 7451562292), a real combined ACK plus CLEAN, a no-episode PR and a row-width check.

## Declaration rules (what counts as an event)
An event exists only where a comment declares it about a specific commit. A SHA that is merely mentioned in a body creates no episode and no event; an uncertain mention is simply not an event, so the cell stays `MISSING`. Only comments created at or before the PR's `merged_at` count. Times are API `created_at`, never header times (headers differ by up to 12 minutes, see MEAS-2026-12-06-five-pr-event-reconciliation.md).
- Verdict: the comment's first line, after an optional speaker header (CODEX, COWORK, CODE, CODEX PMO), reads `[ACK [and [delta]]] CLEAN|HOLD [on|of|for] [#pr] <sha>`; the target is that SHA only. An `ACK ... against the HOLD`, a MERGED narrative that cites someone's CLEAN, or an authorization conditional on a future CLEAN is not a verdict.
- ACK: the first line, after the header, reads `ACK [#pr] <sha>`. A combined ACK plus CLEAN or HOLD records both only when the line declares both; it is marked `ack_same_comment_as_verdict=yes` and the ACK time then equals the verdict time. `ACK <comment id>` is not an episode ACK: the id must bind to exactly one commit of the PR.
- READY: `READY` directly followed by a full 40-character SHA (optionally `#pr` or `head` between), anywhere in the first 12 lines, or a line that starts with READY whose own line or the next two name the full SHA. The first such SHA is the target. If the READY declaration's own text names a second full SHA the row is flagged `AMBIGUOUS` and the first is used. "Post READY with the full SHA" declares nothing.
- Every declared SHA must be a prefix of exactly one commit of that PR, or the declaration is dropped.
- `verdict_kind` is the first verdict declared for the SHA; if both HOLD and CLEAN are declared for the same SHA the row is `AMBIGUOUS` and `verdict_kinds_seen` lists both. A PR with no declaration for any of its commits emits one `NO_EPISODE` row.
- Work-type rule, mechanical from the PR file list: `docs_only` if every file is under `docs/`, a `.md` file, or under `.claude/skills/` or `.agents/skills/`; otherwise `docs_plus_other`. It is not a judgment of runtime risk and does not split workflow from script from code.

## Result of the run (counts, not conclusions)
25 PRs, 44 episode rows, no `NO_EPISODE` PR in this cohort. READY declared on 35 rows, ACK on 33, a verdict on 36, all three on 25. 19 rows carry a flag (a missing event), none `AMBIGUOUS`. 13 PRs are `docs_only` and 12 are `docs_plus_other`. Missing events are real gaps in what the record declares (an author that never posted a READY line, an ACK folded into prose); they are not estimated.

## Calibration, and its limit
Against Codex's verified five-PR CSV (MEAS-2026-12-06-five-pr-events.csv, 7 episodes in this cohort): READY time equal 7 of 7, ACK time equal 7 of 7, verdict kind and time equal 7 of 7. The rules above were tuned while reading those same rows, so this is a calibration, not an independent validation, and says nothing about the other 37 rows. The earlier version of this note reported a #714 verdict discrepancy; that was wrong (comment 7455679243 is an ACK, not a HOLD), and the claim is withdrawn. The verified ledger is not changed by this extractor. No interval, median or comparison is computed from these files until Codex checks them independently.

## Not measured
Merge-comment time, CLEAN-to-merge, scheduler or wake delay, blocked time, and active effort stay NOT_MEASURED. The second window, and any claim about improvement or productivity, are out of scope.
