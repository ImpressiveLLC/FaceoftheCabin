# W-245: reconcile completed slices and rank the next two (proposed)

Status: proposed, docs only, Cowork independent PMO. Snapshot 2026-12-15 22:35 CST (system clock, before READY), main `dbe18b27`. Scores are `proposed`; Codex ratifies, Code supplies Size. Cowork read merge titles, file counts and the stat lines below. Cowork did not re-review the four diffs, run Java or Maven, or run the UI tests. Authorizes nothing.

## Completed slices (from `main`)

| Slice | PR | Merged | Footprint | What it is, and what it is not |
|---|---|---|---|---|
| Unused type parameter removed from `MqttBridgeService.determineState` | #860 | 2026-12-15 11:45 CST | 2 files +19/-2 | Private parameter cleanup. Live verification receipt: Code 7744552753, no behavior to observe |
| Occupancy history reads: pin behavior, bounded warning on failure, SQL NULL treated as unknown without a warning | #866 | 2026-12-15 14:20 CST | 2 files +152/-1 | Failure visibility, the first-ranked candidate in Codex 7727132793 |
| `RemoteAccessCard` and `MetaChips` characterized, then moved out of `App.jsx` | #867 | 2026-12-15 15:20 CST | 5 files +210/-63 | Candidate 1 first extraction, characterization first, as ranked |
| Timestamp fallback characterized in the recovery heartbeat, auto-trim status and trim service | #876 | 2026-12-15 20:07 CST | 2 files +327/-0 | **Test only.** No consolidation has happened. It is the guard that makes consolidation safe |

Candidate 1 (App.jsx size) is started, not finished: `ui/src/App.jsx` is 11,571 lines on main. The W-245 backlog row on main still reads "unscored, unsized, unassigned". Proposed row text, for Codex to apply or reject (Cowork does not edit the board or shared rows): add "slices done: #860, #866, #867, #876 (characterization only); next: timestamp consolidation, then one more App.jsx panel; proposed WSJF per the 2026-12-15 reconcile note".

## Next two, unclaimed, ranked (proposed)

WSJF = (Safety x2 + Family + Platform + Time) / Size. Tuples are (Safety, Family, Platform, Time).

| Rank | Item | Tuple | Size | WSJF | Basis |
|---|---|---|---|---|---|
| 1 | Timestamp fallback consolidation: one helper for the parse-or-unknown rule used by the three services #876 pins | (2,1,4,2) = 11 | 2 | 5.5 | Codex's earlier 3.67 used Size 3 before the guard existed. #876 pins absent, null, malformed, wrong-type and valid times through public paths, so Size drops to 2. Touches recovery and trim status, so the safety weight stays 2. Not unique to these three: the main tree has other parse sites (presence, telemetry export, last-report restore, camera media), so scope must stay at the three pinned services |
| 2 | Next `App.jsx` panel extraction, one component per PR | (1,1,5,1) = 9 | 3 | 3.0 | Candidate: `ManagedUsersCard` (about 354 lines, referenced in `App.test.jsx`), because it already has test references. `ArmedWhileOccupiedNotice` has a pure rule covered in `App.test.jsx` but is an admin banner with safety wording, so it needs the characterization step first. Pick by the existing guard, not by size |

Not ranked now: candidate 5 backend unused-code scan (needs a compiler-backed report from Code or CI; est. Size 3, WSJF about 2.7 if Safety 1, Platform 4, Time 2); candidates 4, 6, 7, 8 need a decision from Nate or Codex first; candidates 2 and 3 are closed as no debt.

## Acceptance criteria and delivery estimates (proposed)

**1. Timestamp consolidation (Code, estimate half a day after assignment)**
- The three call sites (`RecoveryHeartbeatService` writtenAt, lastOkAt, downSince; `AutoTrimStatus` plannedAt, finishedAt; `StorageTrimService` view and announceAutoResult) use one helper.
- All of #876's tests pass unchanged. Change no assertion.
- Mutation shown: break the helper for each of absent, null, malformed, wrong-type; the matching #876 test goes red.
- No new threshold, window or user-visible text; no host call, restart or trim.
- Hosted backend CI green; independent review; a read-only live verifier receipt as for #860.

**2. App.jsx panel extraction (Code, estimate half a day per component)**
- Characterization tests land in the same PR before the move, as in #867.
- After the move the new file is imported with no change to rendered output, props, keyboard behavior or disclosure state.
- `App.jsx` line count drops by about the component's size; full Vitest suite and Vite build pass.
- Protect the behavior and tests of recent `App.jsx` work (#852 and #864, both merged): their existing tests stay unchanged and green. For any other open PR touching `App.jsx` (check with `git merge-tree` against each), the overlapping region must merge clean, or the PR waits and says why. Add merged-tree regression coverage: run the full UI suite on the merge of the extraction branch with each overlapping open PR head. No blanket file-wide prohibition.
- One component per PR. No renames of exported names.

## Conflicts and gaps

- Codex's earlier scores (7727132793) are unchanged except the timestamp Size, with the reason above. I did not re-derive the other sub-scores.
- Both items are Code or Codex lanes. Cowork does not implement.
- Not run: Java tests, UI tests, any host action.
