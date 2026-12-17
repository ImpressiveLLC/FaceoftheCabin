# W-247: cross-tab session integrity after #905 and #906 (proposed)

Status: proposed, docs only, Cowork independent PMO. Snapshot 2026-12-16, main `241b133a`; implementation status and the release boundary are in the 2026-12-17 addendum below. Scores are `proposed`; Codex ratifies, Code supplies Size. No runtime change and no revoke implementation is authorized by this note. Source: Cowork verdict on #906 (#656 7777640596), recorded at Codex's request (7777807941).

## What #905 and #906 settled, and what they did not

Both fixes are per page. `currentCredentials` and the sign-in counters live in one tab's memory. Shared state is only what the browser shares: the cabin session and managed session tokens and their expiry and email keys are in `localStorage` (shared by all tabs of the origin); the Google access token and the displayed email are in `sessionStorage` (private to one tab). So another tab can change the shared credentials under a tab that has no way to know, and a tab's late write can land on top of another tab's newer state.

## Slices (priority order, each separately shippable)

### S1: stale storage writes (first cross-tab work)

A late `exchangeForCabinSession` in tab 1 passes its own generation guard (tab 1 saw no change) and then writes the cabin session to `localStorage`, over what tab 2 stored after a replacement sign-in. The per-page guard cannot see tab 2.

- **Guard the whole credential record, not one key.** The record is token, expiry, email and role (cabin and managed), which are separate keys today and can be read mid-update. A write is allowed only if the whole record is unchanged since this page last read or wrote it.
- **A final empty value proves nothing.** Absent, then replacement, then clear leaves the keys empty again, exactly as the stale writer saw them, so comparing values would let the stale write through. Require a persistent change marker: a single revision key that every write and every clear increments, kept after a clear. A writer compares the marker, not the values. Race to cover: this tab sees absent and starts an exchange; another tab stores a replacement and then clears it; the stale exchange resolves; it must be dropped because the marker moved.
- **Residual risk, stated.** `localStorage` has no atomic compare-and-set across tabs. Preferred: `navigator.locks` (Web Locks) around read-check-write of the record and marker, where the browser supports it. Fallback without it: check the marker immediately before the writes and bump it first; a window of a few statements remains in which two tabs can interleave, and the record can then be written partly by each. That risk is accepted only if the fallback also treats a mismatch found on the next read (marker, token and email disagree) as "invalid record, sign out locally", never as a session. State this limit in the PR that builds it; do not describe the fallback as safe.
- Same rule for clears: a tab clears shared keys only if the marker is the one it last saw, so tab 1 signing out or expiring cannot erase tab 2's newer session.

### S2: cross-tab invalidation (second cross-tab work)

Tab 1 should learn that tab 2 changed or ended the session without waiting for a 401.

- **A storage event is a hint, not permission.** It never switches the signed-in viewer and never authorizes adopting a credential from storage.
- **Default: local invalidation and explicit sign-in on any replacement, including a replacement with the same email.** Same email does not establish that the new token continues the same authenticated session, and the token and email are separate keys that can be read mid-update (old email with new token, or the reverse). So when the shared record changes, this tab clears its own in-memory credentials, its private feedback and its local tab identity, retires pending login work (an unanswered popup, an exchange in flight, via the popup and generation counters), shows "signed out here, the session changed in another tab", and waits for an explicit sign-in.
- Invalidation must not delete the replacement from shared storage. It clears this tab's state only, and never issues a request carrying the replacement credential.
- The only exception would be a server response proving continuity of the same authenticated session (for example an id the server returns for both tokens). No such signal exists today, so none is assumed here; if one is added later it needs its own decision and tests.
- **A storage event does not prove every tab converged.** Events are not delivered to the originating tab, can be missed by a frozen or back-forward-cached tab, and the Google token and displayed email are in `sessionStorage`, which never raises cross-tab events. So also re-read shared keys on `visibilitychange` and `focus`, and keep the 401 path as the backstop. No server cleanup may assume other tabs have converged.
- No write-back from the listener (avoids ping-pong between tabs).

### S3: same-turn sign-out race

`signOut` reads the cabin token from render state for its revoke request. In the tick between an accepted exchange (ref and storage updated) and the next render, that variable can be older. Read the token from `currentCredentials` at call time. Smallest and independent; can ship first if Code prefers (Size 1).

### S4: already-issued stale sessions, server side (last, separate)

Replacement leaves the old cabin session valid on the server until expiry (a rolling 30 days from its last successful use, see Addendum 2 item 1). The revoke route is open by design (holding the token is the proof), so any holder can revoke.

- Revoke only the token captured at replacement, never "whatever is stored".
- Compare-and-revoke: re-read shared storage first. If it still holds that token, another tab treats it as current: do not revoke.
- Only after the new exchange has succeeded and been stored, so a failed exchange never leaves the person with nothing.
- Never on a 401 path (the server already rejected it).
- Depends on S1 and S2: with two tabs sharing one session, revoking it before the other tab has left it signs that tab out on its next request.
- Needs a Code decision on whether revocation stays best-effort from the browser or moves to the server (a replace-session route that retires the previous token atomically). Not decided here.

## Acceptance tests (synthetic fixtures only, no real credentials, no live auth; written before code)

S1
1. Tab 1 exchange resolves after tab 2 stored a different cabin session: tab 1's write is dropped, tab 2's record (token, expiry, email, role) unchanged.
2. Tab 1 clears or expires while tab 2 holds a newer session: tab 2's keys untouched.
3. Same tab, nothing else changed: write succeeds (control).
4. Absent, then replacement, then clear, while tab 1's exchange is pending: the keys are empty again, the stale write is still dropped (marker moved).
5. Partial overlap: stale writer would change the token but not the expiry or email, or the reverse: dropped as a whole, no mixed record is ever stored.
6. With Web Locks: two overlapping writers produce exactly one stored record. Without Web Locks (fallback): a record whose marker, token and email disagree is treated as invalid on the next read and signs out locally.
7. The marker survives a clear and increments on every write and clear.

S2
8. Shared record changes to a different session: this tab clears its credentials, private feedback, local identity and pending login work, sends no request carrying the replacement, shows the signed-out notice.
9. Shared record cleared in another tab: this tab signs out locally; no 401 needed.
10. Same email, new token: not adopted; same local invalidation as test 8.
11. Mixed read mid-update (old email with new token, and new email with old token): not adopted, no request sent with either mix.
12. Invalidation leaves the replacement in shared storage untouched (asserted on all keys).
13. Missed event: on `visibilitychange` or `focus` the same convergence happens.
14. The listener writes nothing to storage.
15. A `sessionStorage` change (Google token, email) in another tab is never read as a cross-tab signal.

S3
16. Exchange accepted and `signOut` in the same turn before any render: the revoke body carries the new token, not the older one (asserted on the outgoing request).
17. No cabin token anywhere: no revoke request.

S4 (only if built)
18. Old token captured at replacement and no longer in storage: revoked once after the new session is stored.
19. Storage still holds that token: not revoked.
20. Exchange failed: nothing revoked.
21. Revoke failure: swallowed, local state unaffected.
22. A 401 never triggers a revoke.

## WSJF (proposed)

CoD = Safety x2 + Family + Platform + Time; tuple (Safety, Family, Platform, Time).

| Slice | Tuple | CoD | Size | WSJF |
|---|---|---|---|---|
| S3 same-turn sign-out race | (1,1,1,1) | 5 | 1 | 5.0 |
| S1 stale storage writes | (2,1,1,1) | 7 | 3 | 2.3 |
| S2 cross-tab invalidation | (2,1,1,1) | 7 | 3 | 2.3 |
| S4 server cleanup | (1,1,2,1) | 6 | 5 | 1.2 |

The backlog row carries S1 plus S2 together (CoD 7, Size 5 because they share fixtures and the storage-key helper, WSJF 1.4); S3 and S4 are listed as slices. WSJF order is S3, then S1 and S2, then S4. That is a ranking by value over size, not a statement of what the cross-tab work starts with: **S1 and S2 are the first cross-tab work**, S3 is a one-line same-tab fix that can ship before or alongside them. Safety is scored above Family because the exposure is a different viewer's identity appearing in a shared browser, on a device the family and guests use; real impact needs two tabs in one browser, so it is not scored higher.

## Addendum 2026-12-17: status, what S1 does and does not claim, release boundary

Recorded at Codex's request (#656 7795799310, 7796510163, 7796742971). Docs only: no code, no deploy script change, no new revoke behavior. Evidence below was read by Cowork; nothing here is a deployment, a merge approval or a CLEAN of record.

### Status

| Slice | State | Evidence |
|---|---|---|
| S3 same-turn sign-out race | merged and deployed | #908, merge `465910b1`; Codex verified deploy `49976206134` and release `49976599752` (UI `465910b1`, backend `dc36046f` COMPLETE, catalog `54a595bb99cd` matched). Cowork post-merge review CLEAN-WITH-NOTES (#656 7795324064) |
| S1 stale storage writes | draft, review only, release HOLD | #909, frozen head `18159dff7165d4286a571f4ebfbaa84eed281f48`; Code CLEAN and Cowork CLEAN-WITH-NOTES on the HOLD-1 repair, Codex ruling stands on HOLD for release |
| S2 cross-tab invalidation | not started | after S1 |
| S4 server cleanup, S4a dropped-exchange revoke | not started | S4a is proposed, not scored in the backlog row |

### What S1 protects, and what it does not

- **Protects:** the whole credential record is one value with a revision and a random nonce; a clear is a tombstone, never `removeItem`. A late write or late clear from a tab that did not see the newest record is rejected, and the writer reads the value back. A failed or contested write leaves that tab signed out locally and never adopts or deletes the other tab's record.
- **No-lock limit:** without Web Locks (for example when the UI is served over plain http) the check and the write are two steps. Two tabs can both report success and the last writer wins. S1 gives consistency of the stored record, not mutual exclusion.
- **Not in S1, belongs to S2:** detection before a credential is used, and on focus, visibility and storage events. A tab that lost a race keeps sending its in-memory token until it next writes, signs out or gets a 401. **Do not describe S1 as viewer-switch protection.**
- **Revision after bad JSON:** the revision is kept while the stored value still parses as an object with a usable `rev`. After invalid or unreadable JSON nothing promises a monotonic revision, because the number may restart. What identifies a record is its nonce, and recovery writes a new tombstone with a new nonce.

### One-time effects on users when S1 releases

- **Ambiguous or malformed records** (both a cabin and a managed legacy session present, or an unreadable shared value): that browser is signed out once. Neither legacy identity is preferred. Private Google state is cleared, a guarded tombstone is written against the original bytes, and matching legacy keys are retired afterward. A single-use magic link is not consumed until that recovery has committed.
- **Google users** sign in once more. Migrated records carry no email, so the private Google state is dropped on upgrade.
- **Legacy managed sessions** keep their token but lose the stored role and display email: the role becomes read-only (VIEWER) until the next fresh managed sign-in, which restores it. Server rules are unchanged; this is a least-privilege UI downgrade. Whether to import at all or to force a fresh sign-in is Nate's call; either way the release note must say it.
- **Blocked or unavailable storage:** the tab runs in memory only and shows the storage notice. It does not persist a session and does not read a stale one.

### Rollback boundary (required before any release)

- A previous UI image reads the old keys and ignores the new record and its tombstone. After an interrupted cleanup, or a write by an old tab, a downgraded client can restore stale legacy credentials. This corrects an earlier note in this review thread that said rollback only needs old tabs closed.
- The deploy script rolls the UI back automatically when the health check fails. That path must not be the first time a previous image meets the new format. Needed before new writes: a compatible previous image, proven offline, so a rollback cannot resurrect a retired session. No deploy script change is proposed here. Offline compatibility proof is assigned to Ptolemy.
- A manual rollback must exclude stale clients, and invalidate both storage formats and private state before anyone re-enters.
- The S4a revoke of a dropped-exchange token does not address this case and adds no rollback safety. S4 stays server cleanup only.

## Addendum 2 2026-12-17: rollback bridge limits for the release note (design under review)

Recorded at Codex's request (#656 7798561948) and revised after Codex HOLD on #917 (7799188189). Docs only; no code, no deploy script change, no new revoke behavior, and no release approval. This describes the rollback bridge **as designed at #913 head `aa4aafea0cab384d25d1592971c50ab44ceaea7e`, dated 2026-12-17 01:52 CST**, which Codex, Code and Cowork hold (Codex HOLD 7798978377, Code HOLD 7799035723, Cowork HOLD on #656). Two required fixes are open at that head (MagicLinkLanding private-Google cleanup, and the interrupted sign-out wording). Every statement below is a dated finding about that head. Final wording is reconciled after the next #913 READY, and nothing here is a release note.

**Reconciliation with #913 head `8d6df795f03575b035b054458c8f61f05eb458f2` (Codex PMO delta review, #656 7799337657).** Codex records that both former HOLD cases (items 5 and 7 below) are addressed in source and tests at that head. Cowork has not yet reviewed that head; its verdict is pending and this note does not rest on it. The findings below stay dated to `aa4aafea`. Codex's candidate wording for that head says, in summary: opening a sign-in link leaves the current Google sign-in alone; Continue clears this app's Google sign-in in the tab before the link is checked and stops if cleanup cannot be verified; a failure after consumption can require a replacement link; no first shared record, migration or cross-tab protection ships in that step.

### What the bridge is

A UI that never creates the first shared session record. Until a shared record exists it keeps using the legacy keys, so an automatic rollback to the previous UI still finds a session it understands. Once the shared key exists, even with empty or malformed bytes, the bridge ignores the legacy credentials and the private Google state. A fresh explicit sign-in or sign-out updates the existing shared format, so a later upgrade cannot undo it.

### The sign-out marker has two forms

A tab-private marker in `sessionStorage` (`cabinSignedOut`) never carries identity or token material. It has exactly two forms, and they behave differently:

- **`[rev, nonce]` (a shared record existed):** if the tab reloads while its sign-out is pending and the shared record still matches, the tab retries the guarded tombstone once, under the same raw-bytes ownership check. This is the only form that can resume and complete a clear. If the record no longer matches (another tab signed in or out), the marker is obsolete and is dropped without replay.
- **The literal `legacy` (legacy keys only):** non-destructive suppression only. It stops that tab from restoring a viewer on reload, but it has no authority to clear anything and is never replayed. The legacy keys stay on disk.

### Limits that a release note would have to state (findings at `aa4aafea`)

1. **A resumed sign-out does not revoke the server session.** The document that held the token is gone after the reload, so the resumed clear clears storage but has no token to send. The server session may remain valid until it expires. Expiry differs by session kind: a cabin session (from a Google sign-in) is a rolling 30 days, renewed from each successful validation with no absolute maximum (`CabinSessionService`, `SESSION_TTL` 30 days, `validateAndExtend`), so a session in use may stay valid well beyond 30 days from issue; a managed session (from a magic link) has a fixed 90-day TTL set at issue, and I found no extension of it (`ManagedUserService`, `SESSION_TTL` 90 days). This is not covered by S4a.
2. **Legacy suppression is tab-local.** The marker lives in `sessionStorage`. A new tab, or a reopened browser, has no marker, so with legacy-only storage it may restore the previous viewer if that session is still valid. A duplicated tab may inherit a copy of the marker and then is suppressed. A legacy-only interrupted sign-out is not completed or replayed: that tab stays signed out and the stored session may remain valid for other tabs. Say "signed out in this tab", not "signed out".
3. **Tab close or process kill during a pending sign-out** may leave the earlier session valid and able to return, if it was not cleared before the kill. A cancelled queued lock request never writes. Browser warnings need a user interaction and are not guaranteed on a forced close. Guaranteed recovery would need a separate durable intent design, out of scope here.
4. **Blocked or unavailable storage.** If storage is inaccessible from the start, a Google sign-in, where Google sign-in is available, may work in memory in that tab only, and a previous sign-in may return on reload. Managed (magic-link) sign-in requires storage: with storage unavailable it cannot persist a session and is refused. If storage fails later, a prior viewer may remain on disk and the tab cannot prove it was cleared; the sign-out screen says storage is unavailable.
5. **Interrupted sign-out screen** must say the previous sign-in may still be active elsewhere and may return after this tab closes. A tab whose `[rev, nonce]` marker became obsolete shows signed out until the next load, which then loads the other tab's current record; that is a fresh load, not live adoption, and the wording must not tell the person to replace a session they did not need to replace.
6. **Guard limits that remain:** the legacy snapshot cannot tell a change followed by restoration of identical bytes; writers outside the lock can interleave between checks without Web Locks; revoke stays best effort. The bridge adds no cross-tab convergence (S2) and no server cleanup (S4).
7. **Magic links:** before a single-use link is spent, private Google cleanup on a legacy switch must be verified, and opening an invalid link must not clear a valid private session. Both are open required fixes at `aa4aafea`.

### Sequence, and the successor gate

Order of events, each a separate gate with its own approval, none granted here:

1. The rollback bridge (#913, after its fixes and a CLEAN) is verified and released **on its own first**, with no S1 writes.
2. A compatible running image is confirmed on the host (the old reader meeting the new format is exactly the hazard the bridge exists to remove).
3. Only then one reconciled successor tree: #909 (S1) does not understand the marker, so #909 and #913 are reconciled as one reviewed tree, with marker suppression ahead of the S1 migration, before S1 writes anything.

Release stays on HOLD. This addendum is not a release approval, a deploy authorization, a migration authorization or a merge decision for either draft.

## Out of scope and holds

Docs only. No UI change, no backend change, no revoke implementation, no deploy. Real-popup and browser checks stay NOT_RUN. #712 and #833 stay draft. R9, sealed, host, credential, no 512, no training, no ingestion, no frozen activation. R11 stays with Codex.
