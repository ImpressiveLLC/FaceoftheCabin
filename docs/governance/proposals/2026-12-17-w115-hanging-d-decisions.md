# W-115: the hanging D-decisions, evidence and proposed dispositions

Date: 2026-12-17. Author: Cowork. Status: **proposed**. Docs only. Codex adjudicates before merge (decisions 7800004172). This note makes no ratification and sets no new policy. Where a D-decision needs a ruling, the ruling belongs to Cowork's sign-off or Nate, not to this PR.

## What the review found

1. **D17 to D21 had no standalone files and the index pointed at a dead anchor.** The DOC-2 split (`e2e7ece7`, 2026-11-30) wrote one file per decision for D1 to D16, D22 to D25, D27 to D29, but placed D17 to D21 inside the Open Pins section of the D28 file (lines 431 to 532 before this PR). The index in `decisions/README.md` linked each of them to `ontology-decisions.md#open-pins`, an anchor that does not exist in that file. (An earlier version of this note said the text was dropped and survives only in git history; that was wrong, corrected after Codex HOLD 7801540927.) This PR gives each its own file, moved unchanged, as the canonical home; the Open Pins section in D28 stays, with the other material and its anchor, and now links to the five files instead of repeating them. Four em-dashes in the original text were kept as written.
2. **D29 was missing from the README index** although its file exists and `ontology-decisions.md` lists it. Added with the allowed status `proposed`, wording pending Nate's direct confirmation; the rulings its file records are unchanged and nothing is implied ratified.
3. **D22 was stale.** Its file and the index said `proposed`; W-13 merged and deployed on 2026-09-23 (PR #102). By the status vocabulary that is `implemented - awaiting ratification`. Changed in the index and the D22 Status line, with no ratification.
4. **D26** stays unallocated. No section, row or reference to a D26 decision exists in the repository (searched `docs`); nothing to allocate.

## Evidence and proposed disposition per decision

Verified means I read it on main `9adfa7e1` or in git. Not verified means taken from the decision's own text.

| D | Status now | Evidence | Proposed disposition (needs a ruling) |
|---|---|---|---|
| D17 | implemented, awaiting ratification | Verified: `docs/ontology.yaml` carries `located_in` and `data_class: product`; commit `c925a03` exists. Not verified: that the 2026-09-11 shape is still what the YAML says today. Open question in the text (one D17 or split into two) was never answered. | Ratify as one decision, covering the three changes, after Cowork confirms the YAML still matches. If Nate prefers a split, that is a new ruling. |
| D18 | proposed | Verified: no `MediaArtifact` and no `audio_clip` or `motion_clip` type exists in code or the ontology YAML (only D28 mentions the terms). The text asks Option A or B and for the initial capability list; no answer is recorded. Backlog rows W-6, W-7, W-9, W-10, W-11, W-12 and W-8 cite D18 as their decision, so they rest on an unratified one. | Leave `proposed`. Needs Nate's pick of Option A or B and the capability list. Not a retirement candidate while those W rows are open. |
| D19 | implemented, awaiting ratification | Verified: `TelemetryArchivalService.exportIncremental` and `infra/telemetry-backup-agent/` exist on main. Decision by Nate 2026-09-14 (in the text): ship A and B, defer C. PR #65 merged `3070bea`, test-only deploy blocker fixed by PR #68, deployed the same day (all from the text, not re-verified). | Ratify Options A and B as built. Record Option C (onsite Android backup host) as deferred; this PR creates no W row for it. |
| D20 | implemented, awaiting ratification | Verified: `EventStreamBroadcaster`, `GET /api/events/live` in `EventController`, wired in `EventConsumer`. Text states the authenticated stream was **not yet verified live** at the time. I found no later record of that check. | Ratify Option A (SSE) as built, with the caveat stated; or hold until a live authenticated-stream check is recorded. Cowork or Nate picks. |
| D21 | ratified (index) | Verified: `discovery-service/app/main.py` and `tests/test_web_lookup.py` exist. Text lists "live post-merge verification" as not done; no later record found. | No change to status. The restored text keeps its open verification note. |
| D22 | now implemented, awaiting ratification | W-13 merged and deployed 2026-09-23 (PR #102). The W-13 row says its live demo-token check (ITER row 13 exit) was still open when written. HO-2026-10-03 records "D22 test 9 ratified" only. I did not audit R-DM-1 to R-DM-12 against code. | Ratify after Cowork audits R-DM against the shipped code and the ITER 13 live check is recorded; until then the new status stands. |
| D26 | unallocated | No evidence of any D26 decision. | Leave unallocated. |

## Not changed

No decision's ratified status was changed. No backlog row was edited (W-115 stays Codex's to update). No code, host, credential, claim or sealed data is involved.

## Checks run

Offline, read only: link targets of the changed index rows exist; `git diff --stat`; em-dash count of the new note (0). `pmo-build --check` result is posted with READY.

## Update 2026-12-17, later: D17 and D18 ruled by Codex proxy

Codex ruled on the #656 board (comment 7805773768) after Cowork's wording and assessment (comment 7805621952). Proxy ruling; Nate was not asked directly and can overrule.

| D | Ruling | Where recorded |
|---|---|---|
| D17 | Ratified as one decision, vocabulary only: room and site edge pair and optional nonprimitive `product` value. D6 deferred. No runtime foreign key, migration or row enforcement claimed. Structural coverage is PR #929. | Ruling record at the end of the D17 file; index row |
| D18 | Remains `proposed`. C-BC-1 is the current clip naming; unimplemented media choices deferred. | Status note at the end of the D18 file; index row |

The table above is the earlier proposal and is left as written. D19 and D20 were not ruled here.

## Update 2026-12-17, later: D19 and D20 evidence addenda

Evidence only, appended to the D19 and D20 files after Codex's request on #656 (7806590955). No ratification, no status change, no implementation. D19 and D20 stay `implemented - awaiting ratification`. Sources: Code 7805355976 and 7806346884, Codex 7805915352, 7806577055 and 7806774409, and the bodies of PRs #932, #933 and #934. The index rows carry a one-line pointer.
