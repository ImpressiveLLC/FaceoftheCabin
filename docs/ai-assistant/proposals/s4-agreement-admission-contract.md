# S4 agreement and admission contract (proposal)

Status: **proposed, not approved, not implemented.** This document describes records and refusals for a later implementation. It adds no runtime behavior, admits no row, names no person to any role and authorizes no real data access, delivery or training.

Sources: [s4-authored-candidate-review-plan.md](s4-authored-candidate-review-plan.md) sections 5 and 6, [s4-packet-builder-spec.md](s4-packet-builder-spec.md), [s4-reviewer-election-mechanics.md](s4-reviewer-election-mechanics.md). Discussion on #656: 7760959537 (scope), 7761104051 and 7761236994 (Codex), 7760339396, 7760798252 and 7761214275 (Cowork).

## 1. What exists today

- `grading/submission_lock.py` locks two submissions by digest under a caller-pinned history head.
- `grading/submission_compare.py` compares two locked submissions and returns `MATCH` or `DIFFERS` per cohort row key.
- `grading/audit_precommit.py` commits a sample over any caller-supplied id list.

`test_n3_agreement_boundary.py` shows what these do not establish: two identical wrong answers are a `MATCH`, no hold or exclusion reaches the comparison, and the precommit helper accepts unlocked ids, differing rows and a shrunk denominator. This contract is for the step between them.

## 2. Order

Each step pins the digest of the step before it. A step whose predecessor is missing, stale or differently pinned refuses.

1. Open the run and lock both submissions (`SUBMISSIONS_LOCKED`).
2. Lock each reviewer's semantic disposition record, separately from that reviewer's targets.
3. Freeze disposition version 1 from the independent records and any pre-comparison rulings. The comparison result has not been disclosed to the adjudicator at this point.
4. Compare. The result goes to the coordinator and is bound to the lock head, crosswalk digest, cohort digest and disposition version 1 digest.
5. Run the protected author check. It may produce a new disposition version that adds holds.
6. Derive the admission record from the comparison and the exact final disposition version.
7. Precommit the audit sample from the admission record.

## 3. Records

All records are closed-field canonical JSON. They carry no targets, no row text, no free text and no source ids. Row keys are random or keyed by the coordinator and are never an unkeyed hash of a source id.

### 3.1 Reviewer disposition

One per assigned delivery, bound to run id, delivery id and the locked submission digest. Exactly one value per delivered row from a closed set: `LABELLED`, `AMBIGUOUS_HOLD`, `POLICY_HOLD`, `UNSAFE_INVENTION`, `UNLABELABLE`, `ABSTAINED`. The two reviewers' records are preserved separately and are never merged into one value. Any value other than `LABELLED` from either reviewer is a hold on that row.

### 3.2 Disposition version

An append-only, hash-chained history bound to run id and cohort digest. Each version states, for every cohort row, `CLEAR`, `HOLD` with a closed reason code, or `EXCLUDED` with a closed reason code.

- There is no default. A missing row is an error. Nothing becomes `CLEAR` automatically.
- A row with `suspect_source_label` is `HOLD` unless an explicit ruling cites that flag.
- After the comparison has run, a later version may only add `HOLD`. It may not remove a hold, add an exclusion or add a clearance.
- Removing a hold, or re-admitting a ruled or revised row, requires a new cohort and a new precommit.

### 3.3 Ruling reference

A clearance of a disputed, held or suspect row, and every exclusion, carries: decision id, scope, decision version, SHA-256 of the recorded decision, and adjudicator role. Only Nate, or an adjudicator Nate has explicitly designated in a recorded decision, can resolve a dispute.

An implementation can check that the reference is complete, pinned and that the role string differs from author, labeler, auditor and seed custodian. It cannot establish that the people behind those roles are independent. That is a custody fact and must not be reported as verified by code.

### 3.4 Admission record

Derived only. Verification rebuilds it byte for byte from the pinned comparison and the pinned final disposition version. Per row, first matching rule wins:

1. `EXCLUDED` in the disposition gives `EXCLUDED`.
2. `HOLD` in the disposition, or `DIFFERS` in the comparison, gives `DISAGREEMENT_HOLD`.
3. `MATCH` and `CLEAR` gives `AGREED_PENDING_AUDIT`.

The record states the original cohort size N, the count in each state, the raw comparison counts (`MATCH`, `DIFFERS`), the reason-code counts for holds and exclusions, the digest of the agreed row keys and `author_check` (`DONE` with its version digest, or `NOT_RUN`).

## 4. Two different numbers

- **N** is the original locked cohort. Any reported agreement rate is computed over N, with all outcome counts shown beside it. It is never computed over admitted rows, so excluding or holding disagreements cannot raise it.
- **M** is the number of `AGREED_PENDING_AUDIT` rows in the pinned admission record. It is used only to size the audit sample, `ceil(M / 5)` for Track B.

## 5. Audit precommit

The precommit entry point takes admission bytes and their pin and derives its row keys from them. It accepts no caller id list. It refuses when `author_check` is `NOT_RUN` and when M is 0.

The custodian of a real selection seed is **unassigned**. It must be separate from authors, labelers and auditors. No real seed exists, and none belongs in Git, a PR or an issue comment.

## 6. Negative acceptance cases

An implementation is not reviewable until each of these is a test on synthetic fixtures.

| # | Case | Required result |
|---|---|---|
| A1 | `DIFFERS` with `CLEAR` | `DISAGREEMENT_HOLD` |
| A2 | `MATCH` with `HOLD` | `DISAGREEMENT_HOLD` |
| A3 | `DIFFERS` with a pre-comparison `EXCLUDED` | `EXCLUDED`, still counted in N |
| A4 | One reviewer `LABELLED`, the other any hold value | Row is held; both values preserved |
| A5 | Cohort row absent from a disposition record or version | Error, no admission record |
| A6 | Suspect row, `CLEAR` without a ruling citing the flag | Refused |
| A7 | Ruling reference missing any field, or with a stale decision digest | Refused |
| A8 | Post-comparison version that removes a hold | Refused |
| A9 | Post-comparison version that adds `CLEAR` or `EXCLUDED` | Refused |
| A10 | Version history with a dropped, reordered or edited version | Refused |
| A11 | Comparison bound to a different disposition version 1, cohort or lock head | Refused |
| A12 | Admission pinned to a non-final disposition version | Refused |
| A13 | Admission bytes edited and re-pinned by the caller | Rebuild differs, refused |
| A14 | Most differing rows excluded before comparison | Reported agreement rate still uses original N |
| A15 | Precommit with `author_check` `NOT_RUN` | Refused |
| A16 | Precommit with M = 0 | Refused |
| A17 | Precommit offered a caller id list, or ids not derived from the pinned admission | No such input exists, or refused |
| A18 | Precommit before both submissions lock, or before admission | Refused |
| A19 | Row keys equal to an unkeyed hash of fixture source ids | Refused by the crosswalk builder's tests |

## 7. Open items outside this contract

- **G4 stays open.** `review_packets.audit_size`, the legacy audit manifest and `prepare_sft.check_agent_audit` still compute 10 percent. That path cannot qualify a Track B cohort. Before any real use, the admission-bound precommit must be the only Track B audit path, or this remains a tracked blocker.
- Comparing across the existing `compare_locked` signature: it has no disposition-version input today, so step 4 implies an additive change to that module or a wrapping record. The choice belongs to the implementation review.
- Persistence, delivery, access control, and the disagreement queue's user interface.
- Stratification and mandatory coverage for the audit sample.
- Partitioning a sample across auditors and computing audit acceptance.
- Appointment of an adjudicator and of a seed custodian. Both are owner decisions.
