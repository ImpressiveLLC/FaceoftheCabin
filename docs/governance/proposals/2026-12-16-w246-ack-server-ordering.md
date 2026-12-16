# W-246: server-side ordering for alert acknowledgments (proposed)

Status: proposed, docs only, Cowork independent PMO. Snapshot 2026-12-16, main `232343e9`. Scores are `proposed`; Codex ratifies, Code supplies Size. No implementation is authorized by this note. Source: Cowork trace and scoping on #656 (7774559884); recorded at Codex's request (7774948490).

## Problem

`alert_acknowledgment` is keyed by `alert_key` alone. `JdbcAlertAcknowledgmentStore.save` is an unconditional upsert (`ON CONFLICT (alert_key) DO UPDATE`) and `clear` is an unconditional delete. Whichever request reaches the server last wins, whatever the writer last saw. The UI repair in #903 orders requests inside one browser tab. It cannot order two tabs, two devices, or a request whose response was lost. Only the server can.

## Proposal

Add an optional precondition to `POST /api/alerts/acknowledgments` and `DELETE /api/alerts/acknowledgments/{alertKey}`. The writer states the revision it last saw (or "absent"). The server applies the write only when the stored state still matches, in one conditional statement, not read-then-write.

- Failure status is **412 Precondition Failed**, not 409. The UI maps every 409 to the CRITICAL guidance ("Alert is CRITICAL; refresh and explicitly snooze the critical alert"), so reusing 409 would show the wrong message.
- The response carries the current stored state so the client can refresh without a second round trip.
- **How the client learns the revision of an absent key.** `activeAcknowledgments()` lists only present rows, so after a delete or an expiry the client cannot tell "never seen" from "was cleared". An unversioned "absent" marker therefore fails (see race 8). Require a revision-bearing read: the acknowledgments feed (or a keyed read) returns, for each key the client asks about, `{revision, present}` where `revision` comes from the durable per-key revision and covers keys with no live row. Old readers keep working because the existing list shape is unchanged; the revision data is an added field or an added route, not a change to the current response.
- A request without the precondition behaves as today (compatible with old clients and the existing UI until it sends one).

### Why a durable revision, not only `acknowledged_at`

A timestamp precondition breaks across delete. `DELETE` removes the row, and with it the timestamp. A later create-delete-recreate can reproduce the same or an older timestamp, and a clock step can do the same. Candidate (Codex asked to consider this): a durable per-key revision that survives deletion, for example a small `alert_acknowledgment_revision(alert_key, revision)` table, or a tombstone kept after clear. Cost is one more table or column and a migration; benefit is that "absent" and "was present, now deleted" are distinguishable and ordering never depends on the wall clock. Cowork leans toward the durable revision. Code and Codex decide.

## Race cases the design must answer

1. **Alias.** One backend reached under two base strings is two owners in the UI (reservation key is normalized owner plus key). The server sees one `alert_key`. The server revision orders them; the UI reservation does not. Codex ruled C1: keep owner/key in the UI and do not infer server identity from a URL.
2. **Cross-device and cross-tab.** Tab A reads revision 3, tab B reads revision 3. B snoozes (rev 4). A's later ignore carries 3 and must get 412, not overwrite.
3. **Absent row.** A writer that saw no row sends "absent". If another writer created one meanwhile, the create fails 412 instead of replacing it.
4. **Create-delete-recreate.** A reads rev 1, B deletes, C creates again. Without a durable revision A's stale write could match a recreated row by timestamp or by "present". With it, the recreated row has a higher revision and A fails.
5. **Stale clients.** A client that never sends the precondition keeps today's last-writer-wins. Rollout therefore needs the UI to send it, and a decision on when the server may start requiring it (not before the UI is deployed everywhere).
6. **Lost responses.** A write commits, the response is lost, the client retries with the old revision and gets 412. The 412 body shows the stored state. If that state equals the intended write, the client may report "desired state observed", with **attribution unknown**: another actor could have written the same value, so matching state does not prove this request committed. Only a durable request receipt (a client-generated request id stored with the revision) proves authorship. Without one, nothing may be logged or shown as "your change was saved", and `alert_history` is not written for the retry. No blind retry with a stale precondition.
7. **Expiry.** `activeAcknowledgments()` deletes expired SNOOZED rows. Expiry must bump the revision or leave a tombstone, or a stale writer can recreate against a vanished row.
8. **Absent then created and cleared.** A reads the key as absent (revision 0). B creates it (revision 1) and then clears it, so the row is absent again. A attempts a stale create carrying revision 0 while the key is still absent. It must be rejected: the durable revision is now 2, not 0. An unversioned "absent" marker alone would accept it, which is why the absent read must carry a revision.

## Constraints that do not change

- CRITICAL floor and `expectedSeverity` are evaluated **before** the write and are unaffected. A 412 never lets a CRITICAL alert be ignored open-endedly.
- `alert_history` logging stays one entry per real change; a rejected write logs nothing.
- Guarded routes stay guarded (`WriteGateAuditTest`, `DemoAccessTest`). New fields need no new route.

## Acceptance criteria (test first)

1. Matching precondition writes and returns the new revision; stale precondition returns 412 with current state and changes nothing.
2. "Absent" precondition fails when a row exists.
3. Create-delete-recreate: the stale revision is rejected after recreate.
4. Expired snooze followed by a stale write is rejected.
5. Two concurrent writers with the same revision: exactly one succeeds (real database, not a mock).
6. No precondition: behavior identical to today.
7. CRITICAL floor still returns its own 409 and is checked first; 412 and 409 are distinguishable by the client.
8. Rejected writes add no `alert_history` row.
9. Absent-key revision read: after delete, and after snooze expiry, the revision-bearing read returns the bumped revision with `present: false`; the old list route is unchanged.
10. Race 8: A reads absent, B creates then clears, A's stale create (revision 0) is rejected while the key is still absent.
11. Lost response: a retry whose 412 shows the same value reports "desired state observed, attribution unknown" and writes no history row and no success audit, unless a stored request receipt proves authorship (receipt present: success, one history row from the original write only).

## WSJF (proposed)

CoD = Safety x2 + Family + Platform + Time. Tuple (Safety, Family, Platform, Time) = (1, 1, 3, 1), CoD 7 (safety counted twice: 2 + 1 + 3 + 1). Size 5 (store, controller, migration, concurrency tests, UI follow-up). **WSJF 1.4.**

Lower than the UI repair because the failure needs two writers acting within one refresh window on one alert, and the CRITICAL floor already blocks the worst outcome.

## Dependencies and order

1. #903 (UI grouped partial-failure repair) first; this note builds on it.
2. Backend change deploys through the `cabin-backend` gate (`mvn test`, health check, rollback). Needs Code, not Cowork.
3. UI follow-up (send the precondition, handle 412) is a separate PR after the backend is live, so an old UI and a new server stay compatible.

## Holds

Docs only. No implementation, no schema change, no deploy. #712 and #833 stay draft. R9, sealed, host, credential, no 512, no training, no ingestion, no frozen activation. R11 stays with Codex.
