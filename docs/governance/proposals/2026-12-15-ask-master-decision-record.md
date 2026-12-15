# Ask master decision record: N2 to N11, Run 10 authority, and the final gate audit

Status: record only, proposed by Cowork for Codex review. Snapshot 2026-12-15 11:50 CST, main `cd2529d4`. Static, read-only, nothing run. Every decision below is Nate's, as posted on issue #656 by Codex; Cowork records them and adds no decision. **Decisions are complete; execution gates are unchanged. Nothing here authorizes training, a launch, sealed-data access, a host change, a package install or an export.** Holds kept: #712, #833, R9 repeat rules, sealed sets, host, credentials, no 512 rung.

## Decisions (Nate, via Codex posts on #656)

| # | Decision | Receipt | What it allows | What stays unauthorized |
|---|---|---|---|---|
| N2 | Defer placing the safety (80) and test (170) sets on the freeze machine | 7725027395 (Dec 14 23:47 CST) | Synthetic preparation only | Placement needs a fresh explicit go, only after S4 and S5 evidence and dispute closure are verified and a real S6 freeze is otherwise ready |
| N3 | Option B, preparation only | 7725043877 (23:48) | Finish packet tooling and synthetic tests, document eligibility and conflict screening, appoint independent labelers, elect conflict-free auditors. Codex owns screening and verification | Real packet creation or distribution needs a separate explicit yes in Codex's chat. No real row access, sealed transfer, host change or run |
| Run 10 | Option A, then amended: Codex operates the capacity repeat if able | 7725072650, 7725087084, 7725099309 (23:50 to 23:51) | One Dec 15 09:00 CST capacity repeat through rung 256 only, Codex the sole start owner, one-time timer, after a Codex readiness receipt | Code and Cowork do not launch. No 512, training, sealed data or host reconfiguration. Missing gates, a busy host or a missed slot mean skip and report. No retry or parallel start. Gates in 7724107714 apply |
| N5 | Option B: compare base and adapter in the same constrained evaluation harness | 7725109841 (23:51) | Paired comparison design; r14 reported separately as descriptive context | No training, export or execution authority |
| N6 | Option B: a constrained-decoding library, with the specific dependency decision delegated to Codex after independent verification | 7725122050 (23:52) | Code prepares a candidate comparison with exact version, hashes, full intent-slot schema enforcement, compatibility and performance, and reports unsupported features and stops on any gap | No library is approved yet. No production install, model execution or training |
| N7 | Dormant | 7725109841, 7725122050 | None | Revisit only if scoring option D is reconsidered |
| N8 | Option B: report the evaluation base versus r14 calibration gap and investigate material discrepancies | 7725138262 (23:53) | The gap alone does not block the report; the paired comparison stays separate | Invalid evaluations still fail. No production equivalence or promotion implied |
| N9 | Option A: keep the POC1 hyperparameters for the first training plan | 7725151477 (23:54) | Revisit only with evidence | The 256-token capacity repeat cannot qualify the 2048-token plan. No silent truncation, no change to Run 10, no training approval |
| N10 | Option B: measure and record held-out validation loss after each of the three epochs | 7725168287 (23:54) | A reviewed trainer change with synthetic tests (three-epoch measurement, validation isolation, missing or invalid results, resource overhead) | No sealed data, launch, automatic model selection or change to Run 10 |
| N11 | Option B: keep one isolated versioned adapter snapshot per epoch (three) | 7725206323 (23:56) | Folded into the N10 trainer work with synthetic tests (three distinct snapshots, no overwrite, final adapter integrity) | No full optimizer recovery, automatic selection, promotion, export or training |

## Run 10 status, kept apart from rung results (Codex 7742719909 and later)

| Item | Status | Evidence |
|---|---|---|
| R10 `20261215T165115Z` | **NOT_RUN** (a start-condition failure, not a rung failure) | Empty ladder output, manifest verified by Codex. Memory headroom before and after WSL and Docker startup was 22.12 to 20.26 GiB against 21.79 required (Run 9 was 23.78 to 21.86) |
| R10B `20261215T171225Z` | Launcher reports 128 and 256 PASS. Not yet independently graded by Cowork | Manifest SHA-256 `872225e41f0ae1ced3e2d23f1dcef142c056a18a3008a44b37d38a98be237f6f` verified by Codex (7743874060). Code is reviewing host and swap evidence |
| R9 `20261209T180450Z` | 128 PASS, 256 PASS, 512 FAIL solely on recorded swap (630784 bytes), 1024 and 2048 NOT_RUN | Codex 7575777727 |

NOT_RUN for R10 is not counted as a failure of any rung and not as evidence about the configuration.

## Final gate audit (replaces partial 7724214925; read at main `cd2529d4`)

| Row | State now | Basis |
|---|---|---|
| N1 runtime | Superseded by the CPU-first ladder. R9 qualifying pass through 256 for the exact configuration; R10 NOT_RUN; R10B 128 and 256 reported PASS, grading pending. Capacity only, not trainer qualification, not model quality | above |
| N2 | Decided: defer (above) | 7725027395 |
| N3 | Decided: B, preparation only | 7725043877 |
| N4 | Closed 2026-11-20 | gates status file |
| N5, N6, N8, N9, N10, N11 | Decided (above). N6 dependency itself not yet approved | receipts above |
| N7 | Dormant | 7725109841 |
| P1 to P8 | Unchanged since 2026-11-27 in the repo. Run 10 work added launcher provenance and cgroup capture: #857, #858, #859 merged. Effect on P4, P5, P7, P8 not independently verified here | main log |
| P9 S4 labels | Not complete. No repo evidence of completed S4 reviews or approved rows; counts cited in section 3a are Codex's and not re-derived | candidates/manifest.json `human_approved: 0` |
| P10 S5 audit | Not started (needs P9) | gates status file |
| P11 S6 freeze | Tooling only. A real freeze needs N2 (now deferred), P9 and P10 | N2 receipt |
| P12 S7 gaps | G8 binding merged (#566, #582). `G8_BOUND_FAMILIES` is still False and the frozen-aware CLI is refused. The read-boundary ruling exists (Cowork ruling #244 7061638768). Activation and the approved-input mechanism remain deferred | prepare_sft.py lines 67 and 413 |
| P13 train manifest | Needs P9 to P12 | gates status file |
| P14 adapter checks | N5 decided; N6 library pending Codex verification | receipts above |
| P15 | Phase 2, never blocks the keys | gates status file |

## True remaining decisions

- Nate: a fresh explicit go for any sealed-set placement (N2); a separate explicit yes before real packet creation or distribution (N3); any new ladder run beyond the Codex-authorized capacity repeat.
- Codex (delegated): the specific N6 library, after independent verification.
- Not decisions: S4 and S5 evidence, G8 activation, trainer qualification on the real host. These are work, owned by Codex and Code.

## Location

This file is the Ask master decision record for N2 to N11 and Run 10. A later decision gets a new dated row or a new dated file; this one is not edited in place after Codex CLEAN.
