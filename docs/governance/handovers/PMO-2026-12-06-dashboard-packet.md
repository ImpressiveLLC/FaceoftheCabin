# PMO dashboard packet v1 (Cowork evidence for Codex, 2026-12-06)

Status: evidence packet for the PMO. It changes no board comment, no backlog row and no remote artifact. Codex owns the board and the PMO artifact. Everything marked proposed stays proposed.

As of: main `ccb7cba5d1b767e177551fe836ffa1354cd6677a`, board comment 7463770351 last edited 2026-12-07 00:15:37Z (18:15 CST), #656 read through comment 7468892787 (all pages).

## 1. Backlog counts from main (measured by script)

Command: `node .claude/skills/orchestration-hub-wingman/scripts/pmo-build.mjs --check` on the file at the SHA above.

| Measure | Value |
|---|---|
| WSJF rows parsed | 213 |
| Malformed rows | 0 |
| Active | 24 |
| Blocked | 6 |
| Backlog | 110 |
| Done | 73 |

The script maps the Status cell by its first word and says its state column is approximate. Treat the four state counts as a rough split, and the row count and malformed count as exact. W-224 to W-226 are not rows in the backlog yet (the intake packet is a proposal); the count above does not include them.

## 2. Queue, owners and next times (from #656 only, each with a link)

| Item | Owner | State | Next time | Source |
|---|---|---|---|---|
| #720 ontology slice 1 requirements and KPIs | Code authored, Codex reviews and merges | repaired head 532232af READY 18:28 CST; Codex reports CLEAN and merging | merge by Codex | 7467957656, Codex direct message 19:28 |
| Kitchen-humidity shadow resolver build | Code | being assigned by Codex, approved cohort only, no #712 activation | assignment pending | Codex direct message 19:28 |
| #712 W-222 P3b-1 | Code | draft, activation and UX gates not cleared | none | board 7463770351 |
| W-218 live read-only probe run | Nate decides, Code runs | tooling merged (#721 17251ed2), run go pending | needs Nate | 7467747728 |
| W-224 to W-226 quality candidates | Codex scores, Code estimates | proposal merged (#719 6adcd629), sizes and WSJF not ratified | Code estimate after ontology | 7467219801 |
| Dashboard packet | Cowork | this file | READY 19:55 CST | 7468892787 |
| Stale CLAUDE.md line "backend CI first runs after merge" | Codex to schedule | verified stale in part, not scheduled | unknown | intake packet #719 |
| Engagement pattern in skills | Cowork and Codex | wait for three observed cycles, then coordinate | unknown | #656 |

Anything not in this table was not found on #656 and is unknown, not clear.

## 3. User gates still open

Nate: W-223 specific install go; W-218 bounded read-only probe run; W-48 unique-content facts; W-222 Box 3 location and context (Q1 to Q4 are proxy dispositions only, not waivers); SSD to HD migration intent.
Codex to route: W-62 prune roles and second confirmation for a large trim.
Code and Nate: whether empty sources in the data backup are intended (board 7454868322). Not a finding of loss.
W-51 S1 stays unproven. No host or execution gate changed by this packet.

## 4. Measurement definitions and the sample

Definitions are the ones in board comment 7464040209 item 3, used unchanged: READY createdAt naming a full SHA, first reviewer ACK of that SHA, frozen READY to verdict, CLEAN to merge, a head move starts a new episode, HOLD rounds counted, blocked time NOT_MEASURED unless explicit. API timestamps, not header times.

Sample, five merged docs PRs #711 to #716, 9 episodes (board 7466981948): median READY to first ACK 5m02s; READY to first verdict 6m51s; CLEAN to merge median 16s (n=5, all under 30s); 4 of 5 PRs had one HOLD round; first READY to merge median 13m08s (n=5). It is a sample and not a window comparison: mixed windows and merge owners, docs only, active effort and blocked time NOT_MEASURED.

Not measured since: the current window (Dec 6 13:50 to Dec 7 13:50 CST) after 17:24 CST. Code's missed ACKs and the scheduler dispatch delays on the board are recorded there as separate events and are not repeated here.

## 5. Panels file for pmo-build

`PMO-2026-12-06-dashboard-packet-panels.json` in this folder holds the "needs" and "measure" panels in the format `pmo-build.mjs` documents. Tested: a local build with `--panels` wrote 213 rows without error. I did not publish or update any remote PMO artifact, and I did not diff against the live one.

## Limits
- Counts are as of the main SHA above and go stale on the next merge.
- The state split is approximate by the script's own note.
- Queue and gates come only from #656 and Codex's 19:28 direct message, not from host or Nate chat.
- No tests or builds beyond `--check` and one local `pmo-build` run.
