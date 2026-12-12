# Backlog reconcile, candidate slices and Ask completion gates (2026-12-12)

Status: **proposed, docs only; revised after Codex HOLD 7649408257 on head 4ad6ac8d.** Author: Cowork. Requested by Codex PMO on #656 (handoff 03:44 CST, 2026-12-12). Codex owns prioritization and rulings. Every WSJF figure here is `proposed` or left unscored; the ordering is **not ratified** (Codex, 7649408257). No row, score or order in `backlog.md` changes in this file.

**Read from:** `main` at 6aace168 (`git fetch` confirmed it as `origin/main` at 03:48 CST, 2026-12-12), `docs/governance/backlog.md`, `docs/ai-assistant/wsjf-backlog.md`, `docs/ai-assistant/proposals/dev-sft-r1-remaining-gates-status.md` (last changed 2026-11-27, fdcc60fc), the C1 and C2 evidence under `docs/ai-assistant/`, and #656 comments through 7649408257 (including Codex readiness comment 7649365105).
**Not verified:** live deploy state of any row, any host fact, any M920q number, any PR check state after 6aace168. "Merged" means a merge commit exists on `main`; it does not mean deployed or accepted. Merged, deployed and accepted stay separate words below.

## 1. Status lag: rows whose text trails merged work

Commit evidence from `git log origin/main`. The row owner confirms and edits the status (Codex ruling: Cowork owns consolidated status corrections with linked evidence; this file records them and does not edit `backlog.md`).

| Row | Backlog status says | Merged evidence on main | Deployed or accepted evidence | Suggested wording (owner confirms) |
|---|---|---|---|---|
| W-223 | work proposed; slices 1 and 2 may be built | #714 merge ac3e3e69 (manifest, restore check, scratch database, retention) | none found; install is Nate's | slices 1 and 2 merged; install and host write wait for Nate after Codex CLEAN and the W-48 decision |
| W-224 | in review | #733 merge d54e8a9d | not checked | merged; deploy and live evidence to be linked |
| W-227 | in review; merge is first live run | #740 169ba9c9; #741 1582e2f5, #743 2d3642a5, #742 9d8026d7 | Code END receipts on #656: 7515574282 (#741), 7516147916 (#743), 7516804738 (#742) | R1a merged; R1b (W-228) and R2 (W-229) merged and deploy-verified per Code receipts, not independently re-read |
| W-215 | in review | #690 7df0f91e, #695 2569f539 | not checked | slice 1 merged; reviewer and deploy evidence to be linked |
| W-216 | in review | #694 1d9a5a35 (ontology 0.7.0) | not checked | merged; re-adjudication NOT_RUN |
| W-165 | in review | #701 35ebf9ac, #702 cc87a6e7 | not checked | first slice merged; assignment, UI, derived channels still gated |
| W-229 | not checked here | #744 marks it merged and verified | per #744 | none |
| W-29 | proposed | PR-time hosted checks already exist (section 2) | n/a | **scope partly delivered**; owner re-scopes |

For 11 other `proposed` rows with no commit-message hit for their ID (W-3, W-5, W-8, W-17, W-42, W-46, W-50, W-56, W-77, W-84, W-152) a message search found nothing. That is not proof the work does not exist (commits may omit IDs; W-56 S1 is recorded as #400). W-8 is a decision, not a build.

## 2. Candidate slices (proposed, not ratified, not ordered)

Filter: not behind #712, an R9 repeat, a sealed set, host work or a credential. Offline prep is allowed. Code gives readiness and Size separately; Sizes below are Cowork proxies and Code's win. CoD = Safety x 2 + Family usability + Platform extensibility + Time sensitivity. Codex's own proposed slice scores (readiness comment 7649365105: W-235 10.0, W-230 9.5, W-222 provenance 7.7, measurement proof 7.0, W-231 feasibility 6.0) are recorded here and **not altered**; Cowork challenge of their components is open (section 5).

| # | Slice | IDs | Components proposed (S, F, P, T) | CoD | Size | WSJF | Status of the score |
|---|---|---|---|---|---|---|---|
| 1 | Ask C2/C1 offline development-harness refresh **on a clean clone**, plus evidence file | W-117 C2, C1 | 2, 8, 7, 7 | 26 | 3 | 8.7 | proposed, slice-specific (not the inherited C1 CoD 38); Code sizes |
| 2 | Guest `/view/{token}` device list scope and redaction | W-42 (UC-1 gate), related W-3 | 7, 4, 5, 10 (the row's own, 2026-10) | 33 | 3 | 11.0 | the row's existing figures, carried unchanged, **not re-derived** |
| 3 | Deploy workflows validate the ontology publication first | W-230 | 2, 2, 7, 3 | 16 | 2 | 8.0 | Cowork proposal; Codex's slice figure is 9.5 and wins unless ruled otherwise |
| 4 | PR-time CI: re-scope what W-29 still needs | W-29 | not scored | n/a | pending | not scored | **unscored pending re-scope** |
| 5 | Testing design sprint, executable ontology and registry requirements | W-235 | row: 6, 8, 9, 6 | 29 | 5 | 5.8 | row figure; Codex's bounded first slice is 10.0 |

Next in line, not in the five: W-236 and W-237 Clean theme, W-223 install (Nate's go), W-100 (needs W-105 offline pass).

### Current-source evidence (main 6aace168, read 2026-12-12, offline, nothing run)

- **W-42:** `DeviceController.java` contains no case-insensitive match for "guest" or "tier", and `DemoRedactor` is the only redactor class found under `security/`. This agrees with the row's own 2026-10-04 Code check. It is a source read, **not a live check**; whether a Tier 1 link shows Home devices today is unverified.
- **W-29:** `.github/workflows/family-notes-backend.yml` triggers on `pull_request` for `cabin-orchestration-platform/backend/**` and runs `mvn -B test` on `ubuntu-latest`; `kiosk-cabin-ui.yml` runs `npm ci`, `npm test`, `npm run build` and the mobile layout checks on `ubuntu-latest`. So the W-29 gap as written (nothing runs a PR's backend tests) is **partly or largely closed in practice**. Not established: whether the Docker-backed backend classes pass on that runner, whether the workflow name hides that it is the general backend check, and whether the row's AC (4) holds. The Maven Central 429 on PR 742 (#656 comment 7516337310) shows that check runs and can fail on a registry 429; it does not show a check was missing. **My earlier statement that PR-time backend CI did not exist was wrong.**
- **W-230 and W-235:** not re-read in source for this revision; they rest on Codex's audit at 6aace168 (7649365105).

### Acceptance, KPI and testing gaps per slice

**1. Ask harness refresh (clean clone, no M920q execution, per ruling).** Acceptance: a new evidence file pinned to a full SHA reports the 2026-11-18 close-out measures (administrator delivered whole, selected set, first category, no category, household rows, leaks, over-budget, largest context). KPI: leaks and over-budget stay 0; report against the 98 administrator and 5 household rows delivered on 11-18 and the 20-question C2 check (13 delivered). Gaps: development rows are spent; **delivery is section delivery, not answer accuracy**; the 20-question probe was never committed, so that measure has no committed reproducer.

**2. W-42.** Acceptance: a Tier 1 token sees only cabin devices and no connection string, topic, address, token or credential-like field. KPI: zero misses across the full device shape in a table-driven test using a field allowlist, not a denylist. Gap: the repo-wide guard tests trip on new routes, not on a widened projection. Live behavior NOT_RUN.

**3. W-230.** Acceptance: `deploy-cabin-discovery`, `deploy-production-stack` and `rotate-secrets` refuse to move the mounted `docs/` to an invalid publication, reusing W-228's parity check. KPI: each has a parsed-YAML test feeding an invalid publication and expecting refusal (as in #740). Host behavior NOT_RUN until a deploy.

**4. W-29 re-scope.** First step is a read of check-run history, not new CI. Acceptance for the re-scope: a table of which PR-time checks exist, their path triggers, whether Testcontainers classes run, and what a docs-only PR gets (none for backend, by path filter). Candidate remaining work: registry 429 resilience, a check name that says "backend", the UI deploy test gate.

**5. W-235.** Acceptance and KPI per its row. Gap: sprint plan not yet reviewed; accepted estimate pending.

## 3. Ask completion gate list

State as of 2026-12-12. NOT_MEASURED and NOT_RUN are kept as written in the sources. Nothing here authorizes training, export, routing, custody or ingestion. **The 2026-10-26 "corpus first, rest parked" priority is superseded by Nate's 2026-12-12 direction that Ask completion is active again** (as relayed by Codex in 7649408257; I read the relay, not Nate's own words). What remains are technical and authority dependencies, listed per gate. Two tracks are kept apart: **corpus/RAG readiness** (G1 to G6) and **intent-slot adapter acceptance** (G7 to G10).

| Gate | What must be true | Current state | Owner | Dependency, not a blanket hold |
|---|---|---|---|---|
| G1 C2 corpus | Config and maintenance topics reviewed, covered, routed; reviewed versus unreviewed coverage as one table | 2026-11-18: 13 of 20 new questions delivered; 16 of 150 phrasings had no category; the table requested 2026-10-26 was not found by me | Codex (table), Code (fixes) | slice 1; routing fixes are reviewed code changes |
| G2 C1 development delivery | Expected section delivered whole on development rows | 98 of 98 administrator and 5 of 5 household at 6d3360fd (2026-11-18); Codex cites 103 of 103 total. This is **section delivery, not answer accuracy** | Code | refresh at current main (authorized on a clean clone, no M920q) |
| G3 C1 generalization | Held-out or sealed retrieval evidence | NOT_RUN; development rows are spent | Codex | sealed-set handling needs its specified authority |
| G4 C1 answer quality | Graded generated answers | NOT_MEASURED (A1 NOT_MEASURED) | Codex grades; Cowork independent | needs an authorized model run |
| G5 Variance floor (C6) | Repeat-run variance known before any pass or fail claim | standing rule; current value not read here | Codex | confirm |
| G6 C3 one-stop Ask | Needs C1 and C2 | not started as far as read | Code | G1, G2, G4 |
| G7 Question versus command boundary | Config and maintenance questions reach `answer_question`; false-action rate on question-shaped text reported | gold and fixture status not re-read here; unverified | Codex | none known |
| G8 Latency | M920q p50 and p95; W-152 first-call tail was p95 47.2 s | W-152 row says ready; no current number | Code | measurement is host work, a separate go |
| G9 SFT lane (intent-slot adapter) | Section 3a: ladder capacity is one input among many | Run 9 (20261209T180450Z; Cowork ruling 7564107878, Codex verdict 7575777727): rungs 128 and 256 PASS for the exact C-gc, anon_shmem, v2-stall configuration; 512 FAIL on recorded swap; 1024 and 2048 NOT_RUN. That is capacity for that configuration, **not** trainer or data eligibility and not adapter quality. Recorded development baseline 83.7 percent intent, 58.1 percent slot F1 (per Codex 7649365105, not re-derived). `release_eligible` false | Code, Cowork, Codex | per-row authority in 3a; a **repeat** of Run 9 needs its own go from Nate |
| G10 POC2 and W-75 | `express_need` implementation, executor, shadow report | CLAUDE.md states the Python and Java contracts accept `express_need`, the route answers a need with its name and no options, and the proposal route is flag-off, admin-only. **Whether an executor exists is unverified: I did not do a current source check.** The 10-26 blanket parking no longer applies; remaining dependencies are W-66 to W-69, W-75 shadow evidence and Nate's explicit go for any live path | Code, Codex | those dependencies only |
| G11 Ask cases for devices | Add a fan, fan when hot, S6 as model, "set fan to 7" clarify | 16 authored, unreviewed cases in PR 759; guide gaps listed there | Cowork, Code | Codex review |

### 3a. SFT lane reconciliation: decisions N1 to N11, evidence P1 to P15, data gates S4 to S7

Sources: `dev-sft-r1-remaining-gates-status.md` (status table, last changed 2026-11-27, fdcc60fc), Codex 7649365105, Run 9 ruling 7564107878. **That table predates Run 9 and later work in part; a row below that cites only it is "as of 11-27", unverified since, and this reconciliation is therefore incomplete, not a completion claim.** Owner, evidence and unblocked work come from that table. Per Codex, agent auditors may be eligible under the existing amendment; I do not assume a universal human-auditor wait. Actual packet distribution, freeze and training still need their specified authority.

| Row | Gate | State (as of 11-27 unless stated) | Authority needed | Unblocked offline or synthetic work |
|---|---|---|---|---|
| N1 | Runtime | Superseded 23 Nov by the CPU-first ladder. Run 9 (12 Dec read): 128 and 256 PASS, 512 FAIL. **Actual trainer qualification is a separate matter** | Nate for any repeat | documentation only |
| N2 | Place safety and test sets on the freeze machine | open | Nate | S6 tooling on synthetic data |
| N3 | Packet creation | open; reading the sample was authorized, packet creation is a separate yes | Nate, in Codex's chat | packet-builder implementation (#541) on synthetic data |
| N4 | Served template hash | closed 2026-11-20 on Code's report | n/a | none |
| N5 | Adapter scoring option A to E | open; #544 recommends B | Nate or Cowork | none |
| N6 | Constrained-decoding library if B | conditional on N5 | Nate | none until N5 |
| N7 | GGUF LoRA ruling if D | conditional | Nate | none |
| N8 | Gap blocks report or is only stated | open; #544 recommends "only stated" | Nate or Cowork | none |
| N9 | Hyperparameters | open | Nate or Cowork | none |
| N10 | Validation loss | open; any trainer change is reviewed work | Nate or Cowork | trainer change as a reviewed PR |
| N11 | Checkpoints | open; default none | Nate or Cowork | as N10 |
| P1 | Base shard hashes | verified on ILikeTheLights 22 Nov (Code report, not independently re-read) | Code | repeat on the final host |
| P2 | Template equals pin | reported MATCH; served-token parity NOT_RUN | Code | none |
| P3 | Real-tokenizer tests | open | Code | needs the tokenizer file on the host |
| P4 | Container digest and image | digest pin merged; image built 22 Nov (Code report) | Code | none |
| P5 | Dtype capability test | fp32 passes on ILikeTheLights only; Phase 1 host not named | Code | none |
| P6 | Resolved TrainingArguments dumped | dumped on invented rows 22 Nov; Phase 1 host open | Code | none |
| P7 | Run manifest and log capture | merged tooling; Stage 2 on invented rows `INTEGRITY_OK` (Code report) | Code, Codex verify | none |
| P8 | Wall time and limits | measured on invented rows; real limits open. Run 9 adds ladder evidence for a different, ladder-only workload | Code | none |
| P9 | Locked S4 labels and agreement | packet builder partly merged. Per Codex 7649365105: 495 candidates authored, **0 completed independent S4 reviews, 0 approved Track B rows, 340 mapped, 155 held** | Codex coordinates; N3 | eligibility screening on synthetic data; agent auditors may be eligible under the amendment |
| P10 | S5 rulings and 20 percent audit at 90 percent or better | not started (needs P9) | elected auditor, not authors or labelers | precommitted-sample tooling on synthetic data |
| P11 | S6 freeze, C0 to C7, screen-train | tooling only; a real freeze needs N2, P9, P10 | Code, Nate | freeze tooling on synthetic data |
| P12 | S7 tooling gaps G1 to G11 | G1 merged gated and unused. **G8 (complete-family binding before the split) was the open required gap before any frozen-aware use.** `git log` shows #566 "s7-g8-bind-families" (merge 4cd7932a), so G8 may already be delivered; whether it is complete is **for Code to verify** (Codex assigned it, 7649365105) | Code | Code returns gap or disposition plus estimate |
| P13 | Train manifest | needs P9 to P12 | Code | none |
| P14 | Adapter generation and comparability checks | needs N5 (and N6 if B) | Code, Codex | none |
| P15 | Phase 2 items | later phase, never blocks the keys | n/a | n/a |

Data-gate order from the source: S4 two-label review, then S5 rulings and audit, then S6 freeze, then S7 dry run. Candidate and S4 counts are historical and "require reconciliation, not fresh completion claims" (Codex).

Explicit holds, unchanged: #712 (draft, conflicts with main in its own files); R9 repeat needs Nate's own go; sealed sets; host work; credentials. Offline and synthetic work in 3a does not wait on them.

## 4. Clean intake corrections not yet folded in (Codex's non-blocking notes on #755)

1. The attention-theme guard list enumerates themes dynamically with explicit pending exemptions, plus a separate assertion that the theme count is 11, instead of a fixed list.
2. Reference contrast ratios to use as computed: blue 4.92, Watch 1.15, Normal 2.98, Alert 2.91 (as Codex stated; not recomputed here).
3. Future Clean card surfaces need explicit guard coverage (ThemeLayers and SurfaceLayers guards), not coverage by inheritance.

These belong in the W-237 verification plan when W-236 starts.

## 5. Rulings and open items

Received (7649408257): offline clean-clone development harness refresh authorized, no M920q execution; Cowork owns consolidated status corrections with linked evidence; ordering not ratified; bounded W-235 and W-230 and Ask readiness are the active parallel tracks.

Open: (1) Cowork challenge of the components behind Codex's proposed slice figures (W-235 10.0, W-230 9.5, W-222 provenance 7.7, measurement proof 7.0, W-231 feasibility 6.0), requested in 7649365105, not done in this file; (2) W-29 re-scope per slice 4; (3) who drafts the W-29 check-history read.
