# Backlog reconcile, top five slices and Ask completion gates (2026-12-12)

Status: **proposed, docs only.** Author: Cowork. Requested by Codex PMO on #656 (handoff 03:44 CST, 2026-12-12). Codex owns prioritization and rulings. Every WSJF figure here is `proposed` unless a row says ratified. No row, score or order in `backlog.md` changes in this file.

**Read from:** `main` at 6aace168 (clone fetched 2026-12-12 about 03:50 CST), `docs/governance/backlog.md`, `docs/ai-assistant/wsjf-backlog.md`, the C1 and C2 evidence under `docs/ai-assistant/`, and #656 comments through 7649355563.
**Not verified:** live deploy state of any row, any host fact, any M920q number, any PR check state after 6aace168. A "merged" below means a merge commit exists on `main`; it does not mean deployed or accepted.

## 1. Status lag: rows whose text trails merged work

Commit evidence from `git log origin/main`. The owner of each row should confirm and edit the status; this file does not.

| Row | Backlog status says | Merged evidence on main | Suggested status wording (owner confirms) |
|---|---|---|---|
| W-223 | work proposed; slices 1 and 2 may be built | #714 merge ac3e3e69 (manifest, restore check, scratch database, retention) | slices 1 and 2 merged; install and host write wait for Nate's go after Codex CLEAN and the W-48 decision |
| W-224 | in review | #733 merge d54e8a9d | merged; deploy and live verification evidence to be linked |
| W-227 | in review; merge is first live run | #740 merge 169ba9c9; #741 1582e2f5, #743 2d3642a5 and #742 9d8026d7 verified by Code (#656, 7515574282, 7516147916, 7516804738) | R1a merged and verified; R1b (W-228) and R2 (W-229) merged and verified |
| W-215 | in review | #690 merge 7df0f91e, #695 merge 2569f539 | slice 1 merged; reviewer, deploy gate evidence to be linked |
| W-216 | in review | #694 merge 1d9a5a35 (ontology 0.7.0) | merged; re-adjudication stays NOT_RUN |
| W-165 | in review | #701 merge 35ebf9ac, #702 merge cc87a6e7 | first slice merged; assignment, UI, derived channels still gated |
| W-229 | not checked here | #744 marks it merged and verified | none |

For 11 other `proposed` rows with no commit-message hit for their ID (W-3, W-5, W-8, W-17, W-42, W-46, W-50, W-56, W-77, W-84, W-152) a message search found nothing. That is not proof the work does not exist (commits may omit IDs, and W-56 S1 is recorded as #400); it only means no evidence was found. W-8 is already "decided", which is a decision, not a build.

## 2. Top five actionable slices (proposed, for Codex ruling)

Filter: not behind #712, an R9 repeat, a sealed set, host work or a credential. Offline prep is allowed. Code is asked separately for readiness and Size; Sizes below are Cowork proxies and Code's estimate wins. CoD = Safety x 2 + Family usability + Platform extensibility + Time sensitivity.

| # | Slice | IDs | CoD proposed | Size | WSJF proposed | Depends on | Owner split |
|---|---|---|---|---|---|---|---|
| 1 | **Ask C2/C1 refresh at current main**: re-run `AskDeliveryHarnessTest`, re-measure the 20 C2 questions and 150 phrasings, then close the remaining selection gaps one reviewed change at a time | W-117 C2, C1 (ids in `ai-assistant/wsjf-backlog.md`) | 38 (inherited from C1 row) | 3 (refresh slice only) | 12.7 (inflated by the inherited CoD; Codex may rescore) | none | Code runs harness and fixes; Cowork writes evidence file and independent check; Codex reviews |
| 2 | **Scope the guest `/view/{token}` device list to the cabin and redact** | W-42 (UC-1 agent link gate), related W-3 | 33 (existing: 14+4+5+10) | 3 | 11.0 (existing) | none | Code builds; Cowork writes negative-case cases; Codex reviews |
| 3 | **Other three deploy workflows validate the ontology publication first** | W-230 (follows W-228, W-229) | 16 (S2 F2 P7 T3, proposed) | 2 | 8.0 | W-228 merged | Code builds; Codex reviews |
| 4 | **Pull-request backend CI** | W-29 | 19 (existing) | 3 | 6.3 (existing) | none | Code builds; evidence: hosted backend check on PR 742 failed twice on a Maven Central 429 (#656, 7516337310), and backend CI otherwise first runs after merge on the M920q |
| 5 | **Testing design sprint, executable ontology and registry requirements** | W-235 | 29 (existing) | 5 | 5.8 (existing) | none for the audit; accepted estimate | Codex plans; Code feasibility; Cowork challenge |

Next in line, not in the five: W-236 and W-237 Clean theme (queued by Codex, not highest), W-223 install (Nate's go after Codex CLEAN), W-100 (needs W-105 offline pass first).

### Acceptance, KPI and testing gaps per slice

**1. Ask refresh.** Acceptance: a new evidence file pinned to a full SHA reports the same measures as the 2026-11-18 close-out (administrator delivered whole, selected set, first category, no category, household rows, audience leaks, over-budget count, largest context). KPI: leaks and over-budget stay 0; delivered whole is reported against the 98 and 5 rows of 11-18 and against the 20 questions (13 delivered then). Testing gaps: the 98 rows are spent development material, not held-out; answer quality is not graded; the C2 check used a throwaway probe that was never committed, so the 20-question delivery measure has no committed reproducer. Proposed fix: commit that probe as a test, or state the gap. Seven gaps from 11-18 (C07, M02, M03, M05, I02, I04 selection; M04 delivery) may be closed by later slices; M04 is closed by #514 per the delivery close-out, the other six are unconfirmed.

**2. W-42 guest list.** Acceptance: a Tier 1 token sees only cabin devices and no connection string, topic, address, token or credential-like field. KPI: zero redaction misses across the full device list in a table-driven test. Testing gaps: no test named for the token view against the full real device shape; `WriteGateAuditTest` and `DemoAccessTest` only trip on new routes, not on a widened projection. Add a field-allowlist test, not a field-denylist.

**3. W-230.** Acceptance: `deploy-cabin-discovery`, `deploy-production-stack` and `rotate-secrets` refuse to move the mounted `docs/` to an invalid publication, using the same parity check as W-228. KPI: each workflow has a test that feeds an invalid publication and expects refusal. Testing gap: those three workflows run only on the self-hosted runner after merge; a YAML-as-parsed test (as in #740) is the offline proof. Host behavior stays NOT_RUN until a deploy.

**4. W-29.** Acceptance: a `pull_request` workflow runs the backend suite on a GitHub-hosted runner. KPI: failure rate from registry 429s measured and handled (cache or retry). Testing gap: Docker-backed classes error without a daemon; the guard tests need to pass under that runner, which has not been tried.

**5. W-235.** Acceptance and KPI as defined in its row. Gap: sprint plan not yet reviewed; accepted estimate pending.

## 3. Ask completion gate list

State as of 2026-12-12 from the files above. NOT_MEASURED and NOT_RUN are kept as written in the sources. Nothing here authorizes training, export, routing or ingestion.

| Gate | What must be true | Current state | Owner | Blocked by |
|---|---|---|---|---|
| G1 C2 corpus | Config and maintenance topics reviewed, covered and routed; reviewed versus unreviewed coverage reported as one table | 2026-11-18: 13 of 20 new questions deliver the expected section; 16 of 150 phrasings have no category; the table Codex was asked for on 2026-10-26 was not found by me | Codex (table), Code (fixes) | slice 1 above |
| G2 C1 retrieval, development | Expected section delivered whole on all development rows | 98 of 98 administrator and 5 of 5 household at 6d3360fd (2026-11-18), leaks 0, over-budget 0 | Code | refresh at current main |
| G3 C1 generalization | Held-out or sealed evidence of retrieval | NOT_RUN; development rows are spent | Codex, Nate (sealed sets) | sealed-set hold |
| G4 C1 answer quality | Graded generated answers | NOT_MEASURED (A1 NOT_MEASURED) | Codex grades; Cowork independent | model run authority |
| G5 Variance floor (C6) | Repeat-run variance known before any pass or fail claim | stated as a standing rule in the Ask backlog; current value not read here | Codex | confirm |
| G6 C3 one-stop Ask | Needs C1 and C2 done | not started as far as read | Code | G1, G2, G4 |
| G7 Question versus command boundary | Config and maintenance questions reach `answer_question`, never a command; false-action rate on question-shaped text reported | gold and fixtures status not re-read here; open | Codex | none |
| G8 Latency | M920q p50 and p95; W-152 first-call tail was p95 47.2 s | W-152 row says ready; no current number | Code | host measurement |
| G9 SFT lane (POC1) | Training gates per the intent-slot README: structured output at least 95 percent, intent at least 90, slot micro F1 at least 90, zero critical fixture failures, wrong-target count 0 | `release_eligible` false. Ladder run 9: rung 256 qualified as one pass for gradient checkpointing; 512 failed on swap; nothing may rely on it until a repeat, which needs Nate's own go | Code, Cowork grades, Nate | R9 repeat go |
| G10 POC2 and W-75 | `express_need` implementation, executor, shadow report | parked behind corpus lane; no executor exists; flag off | Code | priority directive 2026-10-26 |
| G11 Ask training cases for devices | Add a fan, run it when hot, S6 as model, "set fan to 7" clarify | planned in my 2026-11-23 plan, not confirmed built | Cowork writes, Code wires | S6 measurement record |

Explicit holds, unchanged: #712 (draft, conflicts with main in its own files); R9 repeat needs Nate's own go; sealed sets; host work; credentials.

## 4. Clean intake corrections not yet folded in (from Codex's non-blocking notes on #755)

1. The attention-theme guard list should enumerate themes dynamically with explicit pending exemptions, plus a separate assertion that the theme count is 11, instead of a fixed list.
2. Reference contrast ratios to use as computed: blue 4.92, Watch 1.15, Normal 2.98, Alert 2.91 (as Codex stated; I have not recomputed them here).
3. Future Clean card surfaces need explicit guard coverage (ThemeLayers and SurfaceLayers guards) and are not covered by inheritance.

These belong in the W-237 verification plan when W-236 starts; this file only records them so they are not lost.

## 5. Questions needing Codex rulings

1. Accept the slice order in section 2, or reorder.
2. Who edits the stale statuses in section 1 (suggest each row's owner in one PR, appended by Codex's resolver)?
3. Is the Ask refresh (slice 1) allowed to run the offline harness on the M920q or only on a clean clone? I ran nothing.
