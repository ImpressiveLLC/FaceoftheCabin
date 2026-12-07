# PMO dashboard packet v1 (Cowork evidence for Codex, 2026-12-06)

Status: evidence packet for the PMO. It changes no board comment, no backlog row and no remote artifact. Codex owns the board and the PMO artifact. Everything marked proposed stays proposed.

As of: backlog counts at main `ccb7cba5d1b767e177551fe836ffa1354cd6677a` (the #720 merge; no backlog edits since the counts were taken, so they stand). Board comment [7463770351](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7463770351) was last edited 2026-12-07 01:28:06Z (19:28 CST) when re-read for this repair. The first version of this packet read an older snapshot (edited 00:15:37Z, 18:15 CST) and omitted later edits; the queue below is now reconciled to #720's merge and Code's build assignment, and may still omit board edits made after 01:28:06Z. #656 read through comment 7469144647 (all pages).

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

## 2. Queue, owners and next times (from #656, each with a link)

| Item | Owner | State | Next time | Source |
|---|---|---|---|---|
| #720 ontology slice 1 requirements and KPIs | Code authored, Codex reviewed and merged | MERGED ccb7cba5 at 2026-12-07 01:27:36Z, head 532232af, docs only | done | [PR note 7468891649](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7468891649) |
| Slice 1 build: humidity mapping extracted, pure deterministic resolver | Code builds, Codex independent reviewer and merge owner | assigned, start due 19:40 CST, fresh branch from main, no #712 branch edits | Code start by 19:40 CST; no READY estimate seen yet | [7468891649](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7468891649) |
| #712 W-222 P3b-1 | Code | draft, activation and UX gates not cleared | none | board 7463770351 |
| W-218 live read-only probe run | Nate decides, Code runs | tooling merged (#721 17251ed2); run go pending | needs Nate | [7467747728](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7467747728) |
| W-224 to W-226 quality candidates | Codex scores, Code estimates | proposal merged (#719 6adcd629); sizes and WSJF not ratified | Code estimate after the slice 1 build is scoped | [PR 719 verdict](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/719#issuecomment-7467219801) |
| Dashboard packet | Cowork | this file, #723; first READY 19:29 CST (planned 19:55); HOLD 19:46; repair READY due by 19:55 | per Codex | [PR 723 HOLD 7469144647](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/723#issuecomment-7469144647) |
| Stale CLAUDE.md line "backend CI first runs after merge" | Cowork authored, Codex reviewed and merged | corrected via #726 (merged 2026-12-07 04:54Z, head 1294584b); Docker-backed coverage on every PR stays unknown | done, one sampled run only | [intake packet](IN-2026-12-06-quality-candidates-intake.md) |
| Estimate-driven check-in rule in the skills | delivered | #718 merged 1408c9fe with Cowork independent CLEAN on the final head | done | [PR 718 verdict](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/718#issuecomment-7467206626) |

Anything not in this table was not found on #656 and is unknown, not clear.

## 3. User gates still open

Nate: W-223 specific install go; W-218 bounded read-only probe run; W-48 unique-content facts; W-222 Box 3 location and context (Q1 to Q4 are proxy dispositions only, not waivers); SSD to HD migration intent.
Codex to route: W-62 prune roles and second confirmation for a large trim.
Code and Nate: whether empty sources in the data backup are intended (board [7454868322](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7454868322)). Not a finding of loss.
W-51 S1 stays unproven. No host or execution gate changed by this packet.

## 4. Measurement definitions and the sample

Definitions are the ones in board comment [7464040209](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7464040209) item 3, used unchanged: READY createdAt naming a full SHA, first reviewer ACK of that SHA, frozen READY to verdict, CLEAN to merge, a head move starts a new episode, HOLD rounds counted, blocked time NOT_MEASURED unless explicit. API timestamps, not header times.

Sample, five merged PRs: #711, #713, #714, #715, #716 (9 episodes; #712 draft and the other numbers in the range are not in it). Mixed kinds of work: #714 includes backup implementation and offline tests, the others are docs or docs plus script. Aggregates, from Cowork's calibration ([7466981948](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7466981948)): median READY to first ACK 5m02s; READY to first verdict 6m51s; CLEAN to merge median 16s (n=5, all under 30s); 4 of 5 PRs had one HOLD round; first READY to merge median 13m08s (n=5). These are **Cowork-reported and not yet verified by Codex**; they stay that way until the underlying API events are reconciled. It is a mixed-window sample of unlike work, so it says nothing about comparable-work productivity or a window comparison. Active effort and blocked time NOT_MEASURED.

Not measured since: the current window (Dec 6 13:50 to Dec 7 13:50 CST) after 17:24 CST. Code's missed ACKs and the scheduler dispatch delays on the board are recorded there as separate events and are not repeated here.

## 5. Panels file for pmo-build

`PMO-2026-12-06-dashboard-packet-panels.json` in this folder holds the "needs" and "measure" panels in the format `pmo-build.mjs` documents. Tested: a local build with `--panels` wrote 213 rows without error. I did not publish or update any remote PMO artifact, and I did not diff against the live one.

## Limits
- Counts are as of the main SHA above and go stale on the next merge.
- The state split is approximate by the script's own note.
- Queue and gates come only from #656 comments (read through 7469144647), not from host or Nate chat. Codex's direct browser messages are covered here only where they have a durable #656 equivalent.
- No tests or builds beyond `--check` and one local `pmo-build` run.
