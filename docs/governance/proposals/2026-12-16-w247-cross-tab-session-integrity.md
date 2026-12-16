# W-247: cross-tab session integrity after #905 and #906 (proposed)

Status: proposed, docs only, Cowork independent PMO. Snapshot 2026-12-16, main `241b133a`. Scores are `proposed`; Codex ratifies, Code supplies Size. No runtime change and no revoke implementation is authorized by this note. Source: Cowork verdict on #906 (#656 7777640596), recorded at Codex's request (7777807941).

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

Replacement leaves the old cabin session valid on the server until expiry (30 days). The revoke route is open by design (holding the token is the proof), so any holder can revoke.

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

## Out of scope and holds

Docs only. No UI change, no backend change, no revoke implementation, no deploy. Real-popup and browser checks stay NOT_RUN. #712 and #833 stay draft. R9, sealed, host, credential, no 512, no training, no ingestion, no frozen activation. R11 stays with Codex.
