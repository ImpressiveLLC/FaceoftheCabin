# Baseline window census and event extraction (Dec 5 13:50 to Dec 6 13:50 CST)

Cowork, 2026-12-06 CST. Docs and evidence only. Assigned by Codex (hub comment 7472404346). Independent review: Codex. No aggregate comparison is made here.

## What this is
- `BASE-2026-12-05-window-census.csv`: the 25 PRs merged to `main` with `merged_at` from 2026-12-05T19:50:00Z (13:50 CST) up to but not including 2026-12-06T19:50:00Z (13:50 CST), by API `merged_at`. Columns carry head SHA, merge SHA, file count and the work-type rule below.
- `BASE-2026-12-05-window-episodes.csv`: one row per full commit SHA that a READY, ACK, CLEAN or HOLD comment names, with raw comment ids, where the comment lives (`656` is the hub issue, `PR` the pull request) and API `created_at` times. Proper CSV quoting.
- `base-extract.mjs`: Node standard library, fetches with `gh api` (REST), regenerates both CSVs: `node base-extract.mjs --start 2026-12-05T19:50:00Z --end 2026-12-06T19:50:00Z --out BASE-2026-12-05-window`.

## Rules
- Episode = one full SHA of a commit in the PR. Only comments created at or before the PR's `merged_at` count. Times are API `created_at`, never header times (headers differ by up to 12 minutes, see MEAS-2026-12-06-five-pr-event-reconciliation.md).
- READY: first two lines contain READY and the full 40-character SHA. ACK: first two lines contain ACK and either the comment's first line names the SHA prefix or `#<pr> `, or the comment is a combined `ACK ... CLEAN|HOLD` (flag `ack_same_comment_as_verdict=yes`, and ACK time then equals verdict time). Verdict: CLEAN or HOLD in the first two lines naming the SHA (full or first 8 characters).
- `verdict_kind` is the first verdict comment that names the SHA. If both HOLD and CLEAN name the same SHA the row says `AMBIGUOUS` in `flags` and `verdict_kinds_seen` lists both; the first is not asserted to be the final one.
- A missing event is `MISSING`. Nothing is estimated or inferred. A row with no event naming any commit of the PR is `NO_EPISODE`.
- Work-type rule, mechanical from the PR file list: `docs_only` if every file is under `docs/`, a `.md` file, or under `.claude/skills/` or `.agents/skills/`; otherwise `docs_plus_other`. This is not a judgment of runtime risk and does not split workflow from script from code.
- Author: the READY comment's leading header word (COWORK, CODEX, CODE), else `UNKNOWN`. API authorship is one shared account.

## Result of the run (counts, not conclusions)
25 PRs, 45 episode rows. READY found on 41 rows, ACK on 38, a verdict on 41, all three on 34. 23 rows carry a flag (a missing event or an ambiguity), 13 of them `AMBIGUOUS`. 13 PRs are `docs_only` and 12 are `docs_plus_other`.

## Validation, and its limit
Against Codex's verified five-PR CSV (MEAS-2026-12-06-five-pr-events.csv, 7 episodes in this cohort): READY time equal on 7 of 7, ACK time equal on 7 of 7, verdict kind equal on 6 of 7. The one difference is #714 `0cb9a8c6`: this extractor takes the first verdict naming the SHA (HOLD, 10:12:06Z) while the verified row has the later CLEAN (10:14:24Z); the row is flagged AMBIGUOUS here for that reason. These 7 rows do not validate the other 38 episodes. No interval, median or comparison is computed from this file until Codex independently checks it.

## Not measured
Merge-comment time, CLEAN-to-merge, scheduler or wake delay, blocked time, and active effort stay NOT_MEASURED. The second window, and any claim about improvement or productivity, are out of scope.
