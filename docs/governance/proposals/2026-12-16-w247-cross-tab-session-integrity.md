# W-247: cross-tab session integrity after #905 and #906 (proposed)

Status: proposed, docs only, Cowork independent PMO. Snapshot 2026-12-16, main `241b133a`. Scores are `proposed`; Codex ratifies, Code supplies Size. No runtime change and no revoke implementation is authorized by this note. Source: Cowork verdict on #906 (#656 7777640596), recorded at Codex's request (7777807941).

## What #905 and #906 settled, and what they did not

Both fixes are per page. `currentCredentials` and the sign-in counters live in one tab's memory. Shared state is only what the browser shares: the cabin session and managed session tokens and their expiry and email keys are in `localStorage` (shared by all tabs of the origin); the Google access token and the displayed email are in `sessionStorage` (private to one tab). So another tab can change the shared credentials under a tab that has no way to know, and a tab's late write can land on top of another tab's newer state.

## Slices (priority order, each separately shippable)

### S1: stale storage writes (first)

A late `exchangeForCabinSession` in tab 1 passes its own generation guard (tab 1 saw no change) and then writes the cabin session to `localStorage`, over what tab 2 stored after a replacement sign-in. The per-page guard cannot see tab 2.

- Rule: a write to a shared key happens only if the shared key still holds what this page last read or wrote (or is empty and was empty). Otherwise the write is dropped and the page treats itself as superseded.
- Honest limit: `localStorage` has no atomic compare-and-set across tabs. Options: best-effort check immediately before write (small window remains), or `navigator.locks` (Web Locks) around read-check-write. Choose with Code; the note does not assume the check is airtight.
- Same rule for clears: a tab clears a shared key only if it still holds that tab's token, so tab 1 signing out or expiring cannot erase tab 2's newer session.

### S2: cross-tab invalidation (second)

Tab 1 should learn that tab 2 changed or ended the session without waiting for a 401.

- **A storage event is a hint, not permission.** It never switches the signed-in viewer. When shared credentials change to a different session than the one this tab holds, this tab does not adopt it: it clears its own in-memory credentials and its private feedback, shows "signed out here, the session changed in another tab", and waits for an explicit sign-in. Adopting another tab's session would put a different person's identity and data in a tab that person did not open.
- The one safe adoption is same identity and a newer token for the session this tab already held (a sliding-window refresh). Identity is compared by the stored email key and never inferred from a token string. If identity cannot be established, treat it as different.
- **A storage event does not prove every tab adopted or cleared.** Events are not delivered to the originating tab, can be missed by a frozen or back-forward-cached tab, and the Google token and email are in `sessionStorage`, which never raises cross-tab events. So re-read shared keys on `visibilitychange` and `focus` as well, and keep the 401 path as the backstop. No server cleanup may assume other tabs have converged.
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
1. Tab 1 exchange resolves after tab 2 stored a different cabin session: tab 1's write is dropped, tab 2's session and email unchanged.
2. Tab 1 clears or expires while tab 2 holds a newer session: tab 2's keys untouched.
3. Same tab, nothing else changed: write succeeds (control).
4. If Web Locks are used: two overlapping writers produce exactly one stored value.

S2
5. Shared key changes to a different session: this tab clears its credentials and private feedback, does not send the new session in any request, and shows the signed-out notice.
6. Shared key cleared in another tab: this tab signs out locally; no 401 needed.
7. Same identity, newer token for the held session: adopted; outgoing header uses it.
8. Identity unknown or email key missing: not adopted.
9. Missed event: on `visibilitychange` or `focus` the same convergence happens.
10. No storage write by the listener.
11. A `sessionStorage` change (Google token, email) in another tab is never read as a cross-tab signal.

S3
12. Exchange accepted and `signOut` in the same turn before any render: the revoke body carries the new token, not the older one (asserted on the outgoing request).
13. No cabin token anywhere: no revoke request.

S4 (only if built)
14. Old token captured at replacement and no longer in storage: revoked once after the new session is stored.
15. Storage still holds that token: not revoked.
16. Exchange failed: nothing revoked.
17. Revoke failure: swallowed, local state unaffected.
18. A 401 never triggers a revoke.

## WSJF (proposed)

CoD = Safety x2 + Family + Platform + Time; tuple (Safety, Family, Platform, Time).

| Slice | Tuple | CoD | Size | WSJF |
|---|---|---|---|---|
| S3 same-turn sign-out race | (1,1,1,1) | 5 | 1 | 5.0 |
| S1 stale storage writes | (2,1,1,1) | 7 | 3 | 2.3 |
| S2 cross-tab invalidation | (2,1,1,1) | 7 | 3 | 2.3 |
| S4 server cleanup | (1,1,2,1) | 6 | 5 | 1.2 |

The backlog row carries S1 plus S2 together (CoD 7, Size 5 because they share fixtures and the storage-key helper, WSJF 1.4); S3 and S4 are listed as slices. Order by value and dependency: S3, then S1, then S2, then S4. Safety is scored above Family because the exposure is a different viewer's identity appearing in a shared browser, on a device the family and guests use; real impact needs two tabs in one browser, so it is not scored higher.

## Out of scope and holds

Docs only. No UI change, no backend change, no revoke implementation, no deploy. Real-popup and browser checks stay NOT_RUN. #712 and #833 stay draft. R9, sealed, host, credential, no 512, no training, no ingestion, no frozen activation. R11 stays with Codex.
