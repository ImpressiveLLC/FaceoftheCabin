# W-115 D19: liveness signal and file-side restore proof, proposed backlog entries and acceptance criteria

Date: 2026-12-17. Author: Cowork. Status: **proposed**. Docs only. Requested by Codex on the #656 board (comments 7808404036, 7808605687, 7809044025). This note ratifies nothing, edits no code, workflow, host or `backlog.md`, and allocates no W id: the W-115 row is Codex's to update, so the entries below are ready to insert with ids left open (A, B1, B2 are labels only; PR #943, merged separately, allocated W-248 through W-250, and these labels are not those ids). Scores are Cowork's proposals; Codex ratifies. Sizes are Code's estimates (comment 7808548062); the CoD split is mine.

Sources: Cowork recommendation 7808369238 (main `8b6d57c5` source and docs); Code 7805355976, 7806346884 and 7808548062; Codex 7805915352, 7806774409, 7808605687 and 7809044025; PRs #932 (red proof, do not merge), #934, #937, #938, #939. Evidence labels: read in the repository, synthetic CI, or not observed. Nothing here was run.

## Two claims, kept apart

1. **TELEMETRY export completeness.** The export contains every `TELEMETRY` row present in the sources it read, deduplicated by event id. Needs the file-side proof below. It is not restoration: nothing loads files back into `cabin_event`, the export drops `provenance`, and it substitutes `{}` for a live payload it cannot parse and for a file row with no payload.
2. **Full database recovery.** A different claim, served by `cabin-pg-dump` and `cabin-pg-restore-check` (`scripts/host/`). The repository does not install them, they need Nate's go (W-223), and their install state is unknown. Not part of entries A, B1 or B2.

Neither claim is proven today. No acceptance criterion below may be read as a claim of complete recovery, and the repository evidence does not establish that the incremental and agent files are the sole physical copy: the repo shows no second copy, and the host, any second disk and any off-box copy were not observed.

## Proposed backlog entries (backlog.md column order)

| ID | Work | UC | Traces to | Origin | Owner | CoD (S×2+U+E+T) | Size | WSJF | Status | Blocked by |
|---|---|---|---|---|---|---|---|---|---|---|
| W-115-A (label) | **D19 liveness signal.** Record every attempt and every success of the hourly incremental job and the agent, and derive quiet, failed, stalled, overdue and unknown separately in the recovery heartbeat. Acceptance criteria A1 to A8 below. | UC-6 | D19, W-115 | Cowork recommendation 7808369238, Codex ratifying 7808605687 | Code (backend marker, probe, agent status); Codex (marker design, hourly selection) | 5×2+2+3+3 = 18 (proposed) | 5 (Code) | **3.6** | proposed | none; consumes Codex marker proposal v1 once ruled |
| W-115-B1 (label) | **D19 file-side characterization.** Synthetic tests pinning today's behavior for matrix rows a, d, e, g, i. No runtime edit. Acceptance criteria B1 below. | UC-6 | D19, W-115 | same | Code | 2×2+1+2+1 = 8 (proposed share of 19) | 3 (Code) | **2.7** | proposed | none; Code assigned 7808605687 |
| W-115-B2 (label) | **D19 file-side proof, remainder.** Matrix rows b, c, f, h, j and the decisions they wait on. Acceptance criteria B2 below. | UC-6 | D19, W-115 | same | Code, after Codex rules | 3×2+1+3+1 = 11 (proposed share of 19) | 5 (Code) | **2.2** | proposed | Codex ruling on the hourly selection and writer design; decisions B2-1 to B2-4 |

CoD is divided, not repeated: B1 and B2 together carry the 19 proposed for file proof as one item (Safety 5, Family 2, Platform 5, Time 2), so taken together they score 19 / 8 = 2.4, matching Code's ratified-for-docs figure. Liveness first: 3.6 against 2.7 then 2.2. Sizes are Code's, repository reading only.

## A. Liveness signal: acceptance criteria

Why a new signal: `exportIncremental` returns early on an empty read and writes the watermark only when rows exist, so a quiet hour and a dead job look identical from the watermark file. The agent has no heartbeat or status file, only logs. The heartbeat sees the backup timers as active or not, not whether a run succeeded. (Read: Code 7806346884 and 7808548062.)

- **A1. Two timestamps, both required.** Every run records `last attempt` (including an empty read and a failure) and `last success` separately, plus an outcome. Codex's marker proposal v1 is recorded here as a proposal, not a decision: archive-root `.incremental-status.json`, up to 512 bytes, UTC epoch seconds `attemptAt`, `completedAt`, `lastSuccessAt`, outcome `RUNNING`, `QUIET`, `WRITTEN` or `FAILED`; the consumer derives unknown, overdue or stalled; evidence of job execution only.
- **A2. Five states, never merged.** *Quiet*: attempt recent, success recent, no rows. *Failed*: latest outcome is a failure. *Stalled*: a run began and has not completed within a bound. *Overdue*: no attempt within the expected interval. *Unknown*: evidence is absent or untrustworthy. A quiet period must never read as failed, and a failed job must never read as quiet.
- **A3. No healthy state from weak evidence.** A timer being active, a file being recent, or the watermark age alone never produces a healthy state. File freshness alone cannot tell quiet from failed (Codex 7808605687).
- **A4. Unknown when evidence is absent.** First run after install, marker missing, unreadable, malformed, or timestamped in the future, a probe that cannot read the archive root: all report unknown, never healthy, never failed.
- **A5. Thresholds are placeholders, labeled so.** Any interval or bound is an explicit placeholder with no claimed basis until an observed run history exists, stated in the configuration and the surface text.
- **A6. Agent evidence is its own signal.** Last append time or a status file per day, kept separate from the job marker. The agent subscribes at QoS 0 with no offline queue, and a quiet broker is legitimate, so a stale agent file is *unknown or overdue*, not proof of failure.
- **A7. Scope of the claim.** The surface says the marker shows the job ran, not that data is complete or restorable. No wording such as "backed up" or "protected". Host install and any live check need Nate's go.
- **A8. Synthetic tests (hosted CI).** Empty read records a quiet attempt; an exception records a failure; a run that never completes becomes stalled; corrupt, missing and future-dated markers give unknown; an active timer with a failing job is not healthy; the heartbeat probe's unknown path uses the existing stub harness.

## B1. File-side characterization: acceptance criteria (Code assigned, 7808605687)

Matrix rows a, d, e, g, i from 7808369238, reusing existing tests and filling gaps, on a separate branch, tests only.
- Assert which payload actually wins for the same event id between an archive row and a live replacement, and record whether archive-first dedupe masks a newer live version (Codex 7808605687).
- Pin where the malformed-line count is visible: the service returns it and logs it, and the controller discards the returned result, so the caller never sees it (TelemetryExportController line 102, TelemetryExportService lines 146 and 194 to 196; Codex 7809377703).
- Distinguish a missing file from a corrupted file.
- Report gaps explicitly rather than fixing them. No runtime edit, host or real data. Frozen draft READY with hosted CI.

## B2. File-side proof, remainder: acceptance criteria

Blocked on decisions, each of which is a decision before it is a test.
- **B2-1.** Codex rules on the hourly selection and writer design; then rows b (late and equal-timestamp rows, #932) and c (row exported more than 7 days after its month) can be written.
- **B2-2.** Decide the fidelity of the export (row f). Provenance is dropped from every tier. The archive writer's `storedJson` writes `{}` for a null or blank payload and fails the export for malformed non-blank JSON; the export instead substitutes `{}` for an unparseable live payload and for a file row with no payload. The difference to decide is the malformed non-blank case, where the archive fails and the export silently substitutes.
- **B2-3.** Decide whether the observed gzip behavior (see open finding 4) is the intended contract, and whether malformed lines fail or are surfaced to the caller (today the service returns and logs the count and the controller discards it; row e follow-through).
- **B2-4.** Watermark missing, corrupt or ahead of the data (row h), and any loader into `cabin_event` (row j) only if one is ever proposed; none exists.
- Completeness evidence is a separate gate: an independent per-month and per-day count and id-set hash from the database, compared with the file union, run by the owner on the host with Nate's go. Until then neither claim in the first section is made.

## Failure matrix preserved (from 7808369238)

a. Closed month archived, then a late row and a same-ID replacement. b. Late and equal-timestamp rows after an hourly run (#932). c. Row exported more than 7 days after its month ended. d. Same event id in archive and legacy with different content. e. Truncated or bit-flipped gzip, zero-byte file, partial last line, non-JSON line. f. Fidelity round trip: provenance, null device id, `1.0` versus `1`, unicode, unparseable payload. g. Month edges and a row dated outside its directory month. h. Watermark missing, corrupt or ahead of the data. i. Linked or non-regular files (v2 refuses, legacy follows links). j. A loader into `cabin_event`, if one ever exists.

## Open findings preserved

1. The export drops `provenance` from every tier.
2. The export substitutes `{}` for an unparseable live payload and for a file row with no payload, where the archive writer writes `{}` only for a null or blank payload and fails on malformed non-blank JSON.
3. Malformed lines are counted and skipped; the service returns and logs the count, but the controller discards the returned result, so the caller never sees it.
4. Gzip failure behavior: draft #941's hosted run 50075455811 observed an `IOException` for zero-byte, truncated and bit-flipped gzip files (synthetic CI on a draft; no production evidence). An earlier version of this note, and recommendation 7808369238, listed this as unchecked.
5. Archive-first dedupe may mask a newer live version of the same event id.
6. The hourly incremental copy misses late and equal-timestamp rows (#932, reproduced synthetically, no live loss established).
7. Nothing checks incremental file freshness, watermark age, agent liveness, or that any copy restores.

## Not changed

No code, workflow, host, credential, claim or sealed data. `docs/governance/backlog.md` is not edited. D19 and D20 stay `implemented - awaiting ratification`.

## Checks run

Offline, read only: em-dash count of this note (0); `pmo-build --check` result is posted with READY. NOT_RUN: backend, UI, hosted CI.
