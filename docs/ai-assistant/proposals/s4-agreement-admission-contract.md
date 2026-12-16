# S4 agreement and admission contract (proposal)

Status: **proposed, not approved, not implemented.** This document describes records and refusals for a later implementation. It adds no runtime behavior, admits no row, names no person to any role and authorizes no real data access, delivery or training.

Sources: [s4-authored-candidate-review-plan.md](s4-authored-candidate-review-plan.md) sections 5 and 6, [s4-packet-builder-spec.md](s4-packet-builder-spec.md), [s4-reviewer-election-mechanics.md](s4-reviewer-election-mechanics.md). Discussion on #656: 7760959537 (scope), 7761104051, 7761236994, 7761576517 and 7762021173 (Codex), 7760339396, 7760798252, 7761214275 and 7761702677 (Cowork).

## 1. What exists today

- `grading/submission_lock.py` locks two submissions by digest under a caller-pinned history head.
- `grading/submission_compare.py` compares two locked submissions and returns `MATCH` or `DIFFERS` per cohort row key.
- `grading/audit_precommit.py` commits a sample over any caller-supplied id list.

`test_n3_agreement_boundary.py` shows what these do not establish: two identical wrong answers are a `MATCH`, no hold or exclusion reaches the comparison, and the precommit helper accepts unlocked ids, differing rows and a shrunk denominator. This contract is for the step between them.

## 2. Order

Each step pins the digest of the step before it. A step whose predecessor is missing, stale or differently pinned refuses.

1. Open the run and lock both submissions (`SUBMISSIONS_LOCKED`).
2. Lock both reviewers' semantic disposition records in a second hash-chained history, separate from the submission history and bound to its `SUBMISSIONS_LOCKED` head. `submission_lock` is not widened.
3. Freeze disposition version 1 from both locked reviewer records, the pinned crosswalk and any pre-comparison rulings. This step refuses unless both submission locks and both disposition locks exist. The process rule is that the comparison result has not been disclosed to the adjudicator at this point; code cannot establish that (section 6).
4. Compare. The result goes to the coordinator and is bound to the lock head, crosswalk digest, cohort digest and disposition version 1 digest.
5. Run the protected author check and pin its complete outcome (section 3.4). This is required even when it finds nothing and no disposition changes.
6. Derive the admission record from the comparison, the exact final disposition version and the pinned author-check outcome.
7. Precommit the audit sample from the admission record.

## 3. Records

All records are closed-field canonical JSON. They carry no targets, no row text, no free text and no source ids. Row keys are random or keyed by the coordinator and are never an unkeyed hash of a source id.

### 3.1 Reviewer disposition

One per assigned delivery, bound to run id, delivery id and the locked submission digest. Exactly one value per delivered row from a closed set: `LABELLED`, `AMBIGUOUS_HOLD`, `POLICY_HOLD`, `UNSAFE_INVENTION`, `UNLABELABLE`, `ABSTAINED`. The two reviewers' records are preserved separately and are never merged into one value. Any value other than `LABELLED` from either reviewer is a hold on that row, whatever the comparison later says: two identical placeholder targets from two abstaining reviewers are a `MATCH` and still a hold.

### 3.2 Disposition version

An append-only, hash-chained history bound to run id and cohort digest. Each version states, for every cohort row, `CLEAR`, `HOLD` with a closed reason code, or `EXCLUDED` with a closed reason code.

- There is no default. A missing row is an error. Nothing becomes `CLEAR` automatically.
- A row with `suspect_source_label` is `HOLD` unless an explicit ruling cites that flag.
- A row on which either reviewer recorded any value other than `LABELLED` is `HOLD`, or `EXCLUDED` with a ruling, in this cohort. `CLEAR` is invalid for it **with or without a ruling**. A ruled or revised form of the row belongs to a new cohort.
- A suspect-source flag is different from a reviewer hold. The flag is a property of the source row that a ruling citing it can clear in version 1, provided both reviewers recorded `LABELLED`. No ruling clears a reviewer's non-`LABELLED` value.
- **Version 1 is never trusted on its own.** Verification replays both pinned reviewer disposition records through the pinned crosswalk and refuses a version 1 that clears a row those records hold, whether or not a ruling is attached.
- **A pre-comparison exclusion of a reviewer-held row is valid**, with its ruling. The row is `EXCLUDED`, and the reviewer hold values are retained and counted separately in the admission record. Exclusion does not erase a hold from the record.
- After the comparison has run, a later version may only add `HOLD`. It may not remove a hold, add an exclusion or add a clearance.
- Removing a hold, or re-admitting a ruled or revised row, requires a new cohort and a new precommit.

### 3.3 Ruling reference

A clearance of a suspect-source flag, and every exclusion, carries: decision id, scope, decision version, SHA-256 of the recorded decision, adjudicator role and the flags or reviewer values it cites. Only Nate, or an adjudicator Nate has explicitly designated in a recorded decision, can make a ruling.

A ruling cannot resolve a disagreement inside this cohort. A `DIFFERS` row is `DISAGREEMENT_HOLD` or `EXCLUDED` here; admitting a corrected form of it takes a new cohort.

### 3.4 Author-check outcome

A closed record bound to run id, cohort digest, the comparison digest and the disposition version 1 digest, stating `NO_CONFLICT` or `CONFLICT` for **every** cohort row. A missing outcome, a missing row, an extra row or a binding to a different comparison or version 1 is an error: the check is then not done, and admission refuses.

- `CONFLICT` on a row holds that row with reason code source-label conflict, **whether or not any disposition version was appended and whatever version 1 said.** Admission reads the outcome directly. An outcome with a conflict and an unchanged `CLEAR` still holds the row. A conflict on a row that is already `EXCLUDED` leaves it `EXCLUDED` (first rule in section 3.5); the conflict stays in the pinned outcome and is counted in the admission record.
- A shared reviewer answer that conflicts with the author label is preserved as a proposed correction only, in protected custody outside these records. The row is never admitted in the same cohort.
- The author target is never an input to the coordinator and is never disclosed by this record. The check is run by someone who is neither a reviewer nor the coordinator; that custody is **unassigned**.

### 3.5 Admission record

Derived only. Verification rebuilds it byte for byte from the pinned comparison, the pinned final disposition version, the pinned reviewer dispositions and crosswalk, and the pinned author-check outcome. Per row, first matching rule wins:

1. `EXCLUDED` in the disposition gives `EXCLUDED`.
2. `HOLD` in the disposition, `DIFFERS` in the comparison, or `CONFLICT` in the author-check outcome gives `DISAGREEMENT_HOLD`.
3. `MATCH`, `CLEAR` and `NO_CONFLICT` gives `AGREED_PENDING_AUDIT`.

The record states the original cohort size N, the count in each state, the raw `MATCH` and `DIFFERS` counts, the reason-code counts for holds and exclusions, the reviewer-hold counts and author-conflict counts including those on excluded rows, the author-check outcome digest and the digest of the agreed row keys.

The admission record goes to the coordinator only. A matching row that is held after the author check reveals that the author label differs, so reviewers and labelers never see which rows the author check held, or why.

## 4. Numbers

N is the original locked cohort and is the denominator of every reported rate. Two rates are reported, each with all outcome counts beside it:

- **Raw match: `MATCH` count / N.** How often the two submissions were identical, before holds, exclusions or the author check.
- **Pre-audit agreement: `AGREED_PENDING_AUDIT` count / N.** How much of the original cohort reached the audit.

Neither is computed over admitted rows, so holding or excluding disagreements cannot raise it. Neither is accuracy, and neither is used for the 90 percent audit gate.

M is the `AGREED_PENDING_AUDIT` count in the pinned admission record. Apart from being the numerator above, its only use is sizing the audit sample, `ceil(M / 5)` for Track B.

## 5. Audit precommit

The precommit entry point takes admission bytes and their pin and derives its row keys from them. It accepts no caller id list. It refuses without a complete bound author-check outcome and when M is 0.

The custodian of a real selection seed is **unassigned**. It must be separate from authors, labelers and auditors. No real seed exists, and none belongs in Git, a PR or an issue comment.

## 6. What code cannot establish

These are custody and process facts. An implementation must not report them as verified:

- that the people behind the author, labeler, reviewer, auditor, adjudicator, author-check and seed-custodian roles are different or independent (code can only compare role strings);
- that the comparison result was withheld from the adjudicator before version 1 was frozen;
- that pins reached the verifier by a path independent of the bytes they pin;
- that the admission record and author-check outcome were withheld from reviewers and labelers.

## 7. Negative acceptance cases

An implementation is not reviewable until each of these is a test on synthetic fixtures.

| # | Case | Required result |
|---|---|---|
| A1 | `DIFFERS` with `CLEAR` | `DISAGREEMENT_HOLD` |
| A2 | `MATCH` with `HOLD` | `DISAGREEMENT_HOLD` |
| A3 | `DIFFERS` with a pre-comparison `EXCLUDED` | `EXCLUDED`, still counted in N |
| A4 | One reviewer `LABELLED`, the other any hold value, row excluded before comparison with a ruling | `EXCLUDED`; both reviewer values preserved and the hold counted separately |
| A5 | Cohort row absent from a reviewer record or a disposition version | Error, no admission record |
| A6 | Suspect row, `CLEAR` without a ruling citing the flag | Refused |
| A7 | Ruling reference missing any field, or with a stale decision digest | Refused |
| A8 | Post-comparison version that removes a hold | Refused |
| A9 | Post-comparison version that adds `CLEAR` or `EXCLUDED` | Refused |
| A10 | Version history with a dropped, reordered or edited version | Refused |
| A11 | Comparison bound to a different disposition version 1, cohort or lock head | Refused |
| A12 | Admission pinned to a non-final disposition version | Refused |
| A13 | Admission bytes edited and re-pinned by the caller | Rebuild differs, refused |
| A14 | Most differing rows excluded before comparison | Both reported rates still use original N |
| A15 | Author-check outcome missing | Admission refused |
| A16 | Precommit with M = 0 | Refused |
| A17 | Precommit offered a caller id list, or ids not derived from the pinned admission | No such input exists, or refused |
| A18 | Precommit before both submissions lock, or before admission | Refused |
| A19 | Row keys equal to an unkeyed hash of fixture source ids | Refused by the crosswalk builder's tests |
| A20 | Both reviewers `ABSTAINED` with identical placeholder targets, comparison says `MATCH` | Not `AGREED_PENDING_AUDIT`; `CLEAR` refused even with a ruling |
| A21 | Either reviewer hold value and a version 1 `CLEAR` with no ruling | Replay against the crosswalk refuses version 1 |
| A22 | One reviewer `UNSAFE_INVENTION`, `CLEAR` with a ruling, including one that cites that value | Refused |
| A23 | `MATCH`, version 1 `CLEAR`, author check `CONFLICT`, no later version appended | `DISAGREEMENT_HOLD`, reason source-label conflict |
| A24 | Author-check outcome covering only some cohort rows, or with a foreign row | Not done; admission refused |
| A25 | Author-check outcome bound to a different comparison or version 1 | Admission refused |
| A26 | Complete author check, every row `NO_CONFLICT`, no disposition change, rows `MATCH` and `CLEAR` | `AGREED_PENDING_AUDIT` |
| A27 | Only one reviewer disposition record locked | Version 1 refused |
| A28 | `MATCH`, one reviewer `POLICY_HOLD`, `CLEAR` with a complete ruling citing it, author check `NO_CONFLICT` | Version 1 refused; the row cannot reach this cohort's audit |
| A29 | Suspect-source row, both reviewers `LABELLED`, `CLEAR` with a ruling citing the flag, `MATCH`, `NO_CONFLICT` | `AGREED_PENDING_AUDIT` |
| A30 | Row `EXCLUDED` before comparison, author check `CONFLICT` | `EXCLUDED`; conflict retained and counted |

## 8. Open items outside this contract

- **G4 stays open.** `review_packets.audit_size`, the legacy audit manifest and `prepare_sft.check_agent_audit` still compute 10 percent. That path cannot qualify a Track B cohort. Before any real use, the admission-bound precommit must be the only Track B audit path, or this remains a tracked blocker.
- `compare_locked` has no disposition-version input today, so step 4 implies an additive change to that module or a wrapping record. The choice belongs to the implementation review.
- Persistence, delivery, access control, and the disagreement queue's user interface.
- Stratification and mandatory coverage for the audit sample.
- Partitioning a sample across auditors and computing audit acceptance.
- Appointment of an adjudicator, an author-check custodian and a seed custodian. All are owner decisions.
