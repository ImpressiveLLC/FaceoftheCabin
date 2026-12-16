# Local human grading (POC2 / UC-17 / D27)

## Versioned blind-packet core (synthetic implementation slice)

The in-memory blind-packet core implements the projection and commitment portion
of the [S4 packet-builder specification](../../../proposals/s4-packet-builder-spec.md).
It is coordinator-side code: its complete result includes protected mapping and
source commitments and must never be handed wholesale to a reviewer. Only the
explicit blind projection may become reviewer material after delivery gates pass.

Rebuilds require `expected_mapping_sha256`, pinned separately from the protected
`frozen_mapping` bytes at initial creation. The caller must retain that pin in trusted,
immutable custody; replacing both mapping and pin defeats authentication. Reordered
entries or a changed run ID are refused against the original pin. Hash consistency
alone does not establish reviewer eligibility or source authenticity.

Packet JSONL uses LF delimiters. Decode with UTF-8 and split on `"\n"`, not
`str.splitlines()`: valid text can contain raw U+2028/U+2029 separators, which are
content, not record boundaries. Canonical v1 preserves these characters.

This slice does not read source files, write operational packets, deliver data,
appoint reviewers, import labels, run an audit or promote training rows. The existing
`make-packet` CLI and its legacy hashes are unchanged; they are not upgraded Track B
compliance. No automatic migration of old evidence is performed.

`review_packets.check_blind_packet_paths_v1` now checks a caller-supplied approved
layout without opening file contents or writing anything. Existing directories,
absolute paths, disjoint source/coordinator/recipient roots, regular unique sources,
absent staging/final destinations, ancestor symlink/reparse refusal and storage
outside Git are checked. Staging and final paths are direct coordinator children.
Root identity and ancestor identity use `(st_dev, st_ino)` to catch aliases such
as short names; absent output names are compared case-insensitively under their
common parent. Components ending in dot/space are refused. This deliberately
rejects some distinct names on case-sensitive filesystems for portability.
Metadata access errors are surfaced as `ValueError`; hard-link checks cover only
the supplied source list. Git checks detect ancestor `.git` files/directories
(including worktree markers) and forbid a `.git` output name. They do not discover
bare repositories, `GIT_DIR` overrides or external gitdir arrangements without
an ancestor marker. Callers must approve storage with those limits in mind.
Absent-path preflight comparisons do not resolve NFC/NFD or future 8.3 aliases.
Dot/space refusal applies to every existing ancestor component too (for example,
`/data/proj.` is refused), not only new output names.
This is a metadata snapshot, not a race-safe handle or an authorization record.
Sibling delivery directories do not prove that recipients cannot access each other.

Remaining implementation gates include authority verification, isolated recipient
storage, no-overwrite atomic finalization, source-change checks, immutable submission
intake and audit/promotion integration. Actual recipient access isolation must be
verified separately; synthetic in-memory tests do not prove it. Private source/output
authorization and family-level reviewer eligibility remain prerequisites, independent
of this code or a merged PR. No S4/S5 completion is claimed.


`grading.atomic_publish.publish_directory` supplies a Linux-only atomic publication
primitive for a verified, coordinator-only staging directory. It uses one opened
parent descriptor and `renameat2(RENAME_NOREPLACE)`; unavailable support fails
without a copy/delete or replacing-rename fallback. Existing destinations, including
empty directories, are never replaced. Opaque ASCII hex names avoid Unicode/short-name
spellings for the new names. Parent and staging must be owned by the caller with no
group/other access. The caller must be the sole staging writer; another process with
the same identity is outside this primitive's protection.

This is not the complete finalizer: authority, source/projection/hash verification,
staging creation, incomplete-build records, recipient identity isolation and delivery
are still unimplemented. It does not fsync a bundle or claim crash durability; the
intended filesystem must be validated separately. Windows publication is refused.
No automatic cleanup/retry is performed on error; preserve and inspect staging.
The Linux syscall semantics are documented in the
[Linux rename manual](https://man7.org/linux/man-pages/man2/rename.2.html).

## S4 offline slice: traceability and open gaps (synthetic, as of PR 883)

This maps [s4-packet-builder-spec.md](../../../proposals/s4-packet-builder-spec.md) to code and tests that exist on `main`. It records coverage, not readiness. The tests use synthetic fixtures only and fall in three kinds: in-memory tests (packet, manifest, run record, screening and submission checks, and the chain integration test); read-only metadata checks on temporary synthetic paths (path preflight, which opens no file contents and writes nothing); and a Linux test that really renames a temporary synthetic staging directory on the CI runner's filesystem (atomic publication). None of them touches real data or delivers anything. No real source file, reviewer, delivery, receipt lock, election, writer or audit has been built or run, and no S4 or S5 completion is claimed. Paths are relative to this folder's parent (`docs/ai-assistant/training/intent-slot`); tests are `unittest` classes named `test_*.py` there.

Hosted discovery: `.github/workflows/intent-slot-tooling.yml` runs `python -m unittest discover -s docs/ai-assistant/training/intent-slot -p 'test_*.py'` on `ubuntu-latest`, so every file named here runs on Linux CI. Local Windows runs skip the real-publication test in `test_atomic_publish.py` (`skipUnless linux`).

| Spec area | Code | Tests (names are exact) | PR | Not covered or not built |
|---|---|---|---|---|
| Path preflight (custody, roots, symlink/reparse, outside Git) | `grading/packet_paths.py` `preflight_paths`, reached by `review_packets.check_blind_packet_paths_v1` | `test_packet_paths.py`: `test_valid_layout_is_read_only_and_not_content_dependent`, `test_roots_must_be_existing_disjoint_directories`, `test_simulated_ancestor_reparse_and_symlink_fail_closed`, `test_audit_hook_proves_no_open_or_filesystem_mutation`, `test_real_symlink_and_broken_destination_refused` | earlier | Metadata snapshot only, not a race-safe handle. No recorded-authority check, no effective-access check for the actual recipient identity, no bare-repository or `GIT_DIR` discovery. |
| Opaque identity, projection, crosswalk, shuffle | `grading/blind_packet.py` `build_packet` | `test_blind_packet.py`: `test_projection_and_commitments`, `test_recipient_ids`, `test_real_shuffle_changes_sorted_source_order`, `test_target_changes_hidden_only_card_changes_projection`, `test_frozen_rebuild_immutable_and_null`, `test_mapping_pin_rejects_order_and_run_id_changes` | earlier | Reads no source files; nothing reaches a reviewer. |
| Canonical serialization and commitments | `grading/blind_packet.py` `canonical_bytes`, `strict_loads` | `test_blind_packet.py`: `test_strict_json_and_canonical_bytes`, `test_key_order_is_code_point_not_utf16`, `test_unicode_line_separators_are_text_not_jsonl_delimiters`, `test_metadata_commitment_covers_provenance_and_flags`, `test_metadata_commitment_covers_family_map` | 869 | Cross-runtime reproduction of frozen mappings is claimed by the spec, not tested here. |
| Minimal recipient delivery manifest | `grading/delivery_manifest.py` `build_delivery_manifest`, `verify_delivery_manifest` | `test_delivery_manifest.py`: `test_closed_fields_and_digests_come_from_exact_bytes`, `test_substitute_with_recomputed_hashes_fails_the_trusted_pin`, `test_card_target_must_pass_the_request_contract`, `test_recipient_mixup_detected_by_assignment_and_bytes` | 870 | The pin must be held in trusted custody by the coordinator; nothing here stores it. |
| Protected run record | `grading/run_record.py` `build_run_record`, `verify_run_record` | `test_run_record.py`: `test_record_binds_the_packet_commitments_and_delivery_pin`, `test_stale_or_missing_pin_rejected`, `test_only_built_not_delivered_status_accepted`, `test_resigned_but_inconsistent_commitments_and_links_rejected` | 871 | The run record itself only holds `BUILT_NOT_DELIVERED`. The later states are derived separately by the submission lock history below. |
| Reviewer screening (family-level conflict and eligibility) | `grading/screening_check.py` `check_screening`, `check_reassignment` | `test_screening_check.py`: `test_author_and_coauthor_conflicts`, `test_prior_label_exposure_and_unknown_exposure`, `test_auditor_own_labels_training_and_labeler_role`, `test_exposure_is_inherited_from_lineage`, `test_two_hop_ancestry_is_resolved_once_for_every_check`, `test_reassignment_must_keep_coverage_and_sample` | 872 | Returns findings only. It does not elect anyone, grant eligibility or block a build. |
| Audit sample | same module | `test_screening_check.py`: `test_audit_sample_is_fixed_covered_and_not_double_counted`, `test_partitioned_sample_across_two_auditors_is_clean` | 872 | Family checks and sampling are different things. The module checks that a caller-supplied precommitted family list is covered and not double counted. It does not draw a sample, compute a 20% rule or audit any row. |
| Submission import, structural | `grading/submission_check.py` `verify_submission`, `build_submission_envelope` | `test_submission_check.py`: `test_accepts_exact_coverage_and_preserves_original_bytes`, `test_targets_validated_against_trusted_card_only`, `test_envelope_must_be_closed_canonical_and_match_expectations`, `test_bool_is_not_an_integer_for_a_single_row_cohort`, `test_delivered_files_and_manifest_must_be_exact`, `test_errors_never_echo_payloads` | 873 | Structural success is not semantic clearance, a locked submission or eligibility. Reviewer id is a claim, not authentication. Disposition is out of v1. Legacy `review_packets.load_labels` is unchanged and still validates without a trusted card. |
| Chain integration | `screening_check`, `blind_packet`, `delivery_manifest`, `run_record` and `submission_check` only. Path preflight and atomic publication are standalone and are not part of this chain | `test_n3_integration.py`: `test_screening_findings_stop_the_chain_before_any_build`, `test_valid_reassignment_changes_the_reviewer_identity_in_the_verified_chain`, `test_two_reviewers_get_separate_mappings_over_identical_families`, `test_crossed_deliveries_and_submissions_fail`, `test_stale_pins_fail_at_both_layers`, `test_structural_validity_is_separate_from_semantic_disagreement` | 874 | See the next paragraph. |
| Submission lock | `grading/submission_lock.py` `open_history`, `lock_submission`, `history_state` | `test_submission_lock.py`: `test_one_lock_is_incomplete_in_either_order`, `test_both_locks`, `test_replacing_a_lock_must_name_it`, `test_nothing_is_superseded_after_both_locked`, `test_structurally_broken_history_with_a_recomputed_pin` | 882 | `DELIVERED` means two assignments were opened, not that anything was handed over. Append-only is relative to a caller-pinned head; nothing is persisted. |
| Comparison of locked submissions | `grading/submission_compare.py` `compare_locked` | `test_submission_compare.py`: `test_after_one_lock`, `test_superseded_submission`, `test_bad_crosswalks_with_a_matching_pin`, `test_no_other_normalization`; `test_n3_agreement_boundary.py`: `test_two_identical_wrong_answers_match`, `test_source_side_hold_or_exclusion_flags_do_not_reach_the_result`, `test_a_partial_cohort_refuses_even_with_recomputed_pins` | 883 | **`MATCH` is not agreement, admission or a hold clearance.** No hold, abstention, exclusion or source-label-conflict input exists. No crosswalk builder; row keys for real use must be random or keyed. |
| Audit-sample precommit, Track B helper | `grading/audit_precommit.py` `precommit_audit_sample`, `verify_audit_precommit` | `test_audit_precommit.py`: `test_ceiling_of_one_fifth`, `test_any_change_against_a_prior_record_is_refused`; `test_n3_agreement_boundary.py`: `test_accepts_ids_that_no_lock_or_comparison_has_seen`, `test_accepts_rows_that_differed`, `test_accepts_a_shrunk_denominator_when_no_prior_is_supplied` | 880 | The helper alone enforces neither admission nor ordering nor the denominator. Unstratified, unwired, not approved for real use. The legacy 10% paths are unchanged. |
| Atomic publication | `grading/atomic_publish.py` `publish_directory` | `test_atomic_publish.py`: `test_unsupported_platform_never_touches_paths`, `test_missing_syscall_has_no_fallback`, `test_existing_empty_or_populated_destination_is_never_replaced`, `test_two_publishers_have_one_winner_and_keep_losing_staging` | earlier | Linux-only primitive, not a finalizer. Its real-rename test uses a temporary synthetic directory on Linux CI; it is standalone, not chained to the packet modules. Windows publication is refused. No staging creation, source rehash, incomplete-build record, fsync or cleanup. |

Test fixture gate versus production enforcement. In `test_n3_integration.py` the function `build_chain` runs the screening check first and only then builds, and call counters prove zero builds on every blocked fixture. That ordering lives in the test harness. No production code calls `check_screening` before `build_packet`: `build_packet`, `build_run_record` and the verifiers do not require screening evidence, so a caller could build without it. A production orchestrator that enforces the order, with recorded authority, is unbuilt.

Unbuilt or untested, for the avoidance of doubt: the orchestrator and staged writer; source reading and pinned-hash verification; authority and access-isolation verification for real recipients; delivery itself and receipt locks; persistence of the lock history; agreement and admission records; the disagreement queue; independent auditor assignment and any enforced audit sampling; any use of real rows. Merged tests prove behavior on synthetic fixtures only. Mutation checks recorded in each PR showed a few redundant defenses that no test isolates (named in those PRs).

This screen reviews expected labels and, separately, actual model responses.
No model is trained or called by the screen. No devices are controlled.
Serve it with Python; opening index.html directly cannot load or save data.

## Every session, in order (the screen shows these too)

1. Open **PowerShell** in your clone (the folder that holds `docs`) and run `.\docs\ai-assistant\training\intent-slot\grading\start.ps1`
   (if scripts are disabled: `powershell -ExecutionPolicy Bypass -File .\docs\ai-assistant\training\intent-slot\grading\start.ps1`).
   It checks you are on main, pulls the latest, stops any old copy of the tool (even one you cannot find), and starts the tool in
   that window; leave the window open, Ctrl+C stops it. Windows PowerShell 5.1 has no `&&`: use `;` between commands.
   On macOS or Linux: `git checkout main && git pull`, then stop the old server and run
   `python docs/ai-assistant/training/intent-slot/grading/server.py`.
   If the tool cannot find the packages it needs, run once: `python -m pip install -r docs/ai-assistant/training/intent-slot/requirements.txt`.
   No other options are needed: the journal is kept in `~/.fotc-grading/`, one file per dataset and contract, so a
   changed vocabulary or contract starts a fresh journal by itself (the old one is left there, untouched).
2. Open http://127.0.0.1:8766. The checklist at the top must be all green: on main, up to date, gold clean, code unchanged since start.
3. Grade.
4. Press **Done, move to gold**, then confirm. The tool merges your approved examples into `gold.jsonl`, runs the package
   tests (and puts the file back if they fail), creates a `grading/gold-YYYYMMDD-HHMM` branch, commits, pushes it, and shows
   the pull request link. It never touches main and never merges. Tell Code or Cowork "gold PR ready".
   In a candidate session (`--purpose training-candidate`) the button writes `<journal>.approved.jsonl` instead and never edits gold.

**Approved work is kept.** A new journal starts with every example gold already records as approved (it must still pass the contract), so the screen asks only about new or changed examples. Done writes back only the examples you approved or corrected this session; every other line of `gold.jsonl` keeps its exact bytes. Editing a concept's definition, examples or proposed asks does not reset anything; changing a concept id or alias, a room, the contract or a schema does start a fresh journal and an example that no longer passes is asked again.

## Details

1. Start `server.py --package PATH_TO_MATCHING_PACKAGE --state PRIVATE_JOURNAL.json --port 8766`.
   The package needs gold.jsonl, contract.py, schemas and system.txt, plus its Python dependencies.
   Current main supplies 47 fixtures (41 already reviewed, 6 pending).
   **Vocabulary (2026-10-16).** `concepts.json` (11 human needs) and `areas.json` (rooms and sites) are part of the
   package and of the journal's fingerprint: changing either, the schema or `contract.py` makes an older journal
   refuse to load, on purpose, so the default journal name (which includes the hashes) changes by itself; with an explicit `--state` start a new file.
2. Enter a reviewer name. Search/filter examples, correct intent/details or the advanced JSON,
   explain corrections/rejections, then approve, reject or save for later. Decisions persist on disk.
   While you edit, the screen asks the server to check the answer (`/api/validate`, the same rules approval uses):
   a room or site outside the vocabulary is flagged under its field and **Approve stays disabled** until it is fixed
   (reject and save-for-later still work); `Mechanical Room`, `mech-room` and `the mech room` are saved as `mech room`
   and the screen says so; a human need can be added only to a need request, each need shows its definition,
   aliases and neighbours, and a direct command such as "turn on the hall lights" shows, read-only, which needs
   it would satisfy. To add a room, edit `areas.json` in a PR; to add a need, edit `concepts.json` and re-run the tests.
3. Fetch the selected pinned public sources with `collect_sources.py --package PATH_TO_MATCHING_PACKAGE --output PRIVATE_SOURCE_FOLDER`.
   This makes candidates.jsonl, quarantine.jsonl, manifest.json and upstream copies/license notices.
   Start a second server with `--dataset PRIVATE_SOURCE_FOLDER/candidates.jsonl --purpose training-candidate --port 8768`
   and a different `--state` journal. Candidate approval is not promotion into held-out gold.
4. Curate template/paraphrase families and a separate holdout before making any training split.
   Exact duplicate filtering is implemented; semantic deduplication and human label approval remain required.
5. Run the selected package's evaluate.py against the exact gold file on a machine with local Ollama.
   Load its JSON report in the Model response tab. Grade actual output separately.
   A mismatched gold fingerprint is rejected. Changed expected answers invalidate associated human model grades.
6. Download approved examples and the full review history. The original fixtures are never overwritten.
   No export is a release approval; existing evaluate.py gates are unchanged.

The server binds only 127.0.0.1 and uses same-origin/token checks. It is a local tool,
not a publicly authenticated website. Keep journals outside Git. Stop/restart the process
after code updates. Dataset/contract/purpose changes require a new journal, never recycled approvals.
Navigation links use local ports 8766 and 8768; adjust them if using other ports.

## Review packets for the SFT data path (S4/S5)

`grading/review_packets.py` (tests: `test_review_packets.py`). Private files only; nothing here is committed except a counts-only report if wanted.

1. `python grading/review_packets.py make-packet --sample <private>/sample.jsonl --track A --out <private>/packets` writes packet files of `id` and `text` only (blind: no source label) and `packet.manifest.json` (sample hash, ids hash).
2. A reviewer (agent or person) returns `{"id", "target"}` lines; every target must pass `contract.validate`.
3. `python grading/review_packets.py import --sample ... --packet <private>/packets --track A --labels l1.jsonl --reviewer <name> --reviewer-model <model> [--second-labels l2.jsonl --second-reviewer <name2> --second-model <model2>] --out <private>/review` writes `agreed.jsonl`, `queue-nate.jsonl`, `audit.jsonl` and `report.json`.

Rules enforced: Track A approves when the blind label equals the source label; a `suspect_source_label` row is **never** approved by source agreement and needs a second reviewer who matches the first; a disagreement needs a second reviewer, and anything still unsettled goes to `queue-nate.jsonl`. Tracks B and C (authored rows) need two blind reviewers who agree and ignore the author's label. Two labels agree only when the whole semantic target is equal (intent, slots, confirmation, and any automation trigger, conditions and actions, so a different time or action is a disagreement); only the wording of a clarification question is not compared. Agreed rows carry `reviewer_kind: agent`, `reviewer_model`, `second_reviewer`, `agreement`, `track` and `review_status: agent-agreed`: **they are not approved**, and `prepare_sft.py` refuses any agent row without a linked, passed human audit. About 10 percent of agreed rows go to `audit.jsonl` for Nate. After Nate records `{id, agree}` for exactly that sample, `python grading/review_packets.py record-audit --agreed agreed.jsonl --audit-sample audit.jsonl --decisions decisions.jsonl --audited-by Nate --out promoted.jsonl` promotes the cohort at 90 percent agreement or better (a row he marked wrong is withheld) and refuses below it. The audit is bound to the exact cohort: the importer writes `audit.manifest.json` (cohort hash, track, seed, sample ids, required size of 10 percent), and `record-audit` refuses an audit sample that is not that drawn sample (unrelated ids, wrong size, a different sample, another cohort's audit, an agreed row edited after import), then links `cohort_sha256`, `audit_ids_sha256`, `cohort_n` and `track` into each promoted row. `prepare_sft.py` checks that linkage and each row's own hash, so an edited row or a missing link is refused. An agent name is refused as auditor, but `--audited-by` is attribution only: it does not prove who made the decisions, which must be Nate's. The import also checks the packet itself: same files, same bytes, same ids and text as the sample, no extra fields, no duplicates. Duplicate or unknown ids, missing labels, invalid targets, a stale or altered packet and a reused reviewer name are refused; the sample file is never modified.

Nate reviews `queue-nate.jsonl` and `audit.jsonl` in a candidate session: `python grading/server.py --package . --dataset <private>/review/queue-nate.jsonl --purpose training-candidate --port 8768 --state <private>/queue.journal.json`, and the same for `audit.jsonl`. His decisions go to that journal; the Done button writes `<journal>.approved.jsonl` and never edits gold.

## Verified preparation, 2026-10-16

Recommended sources recovered from the original PR #159 sources.json:
Enfuse smart-home JSONL, OHF-Voice concrete English on/off tests, Snips lights sample.
CASAS remains deferred behavioral research, not an intent corpus.

- Enfuse revision 39056ca057ae92d71fb7a272f7960567e55dca70: 1,042 candidates.
- OHF-Voice revision a64026f9359dc705138314d7c363fef1f6d7bf5d: 86 candidates from four selected files.
- Snips revision 74b2893c91fc0bafc919a7e088ecb0b2bd611acf: 12 candidates.
- Total 1,140 unapproved candidates; 988 quarantine entries retained, including duplicate sentences,
  duplicate slots, temperature labels needing explicit-unit review and unsupported/guarded mappings.
  Counts are mixed source-record/sentence units; do not subtract them from input-record counts.
- Source revisions, hashes, URLs, record positions and license notices are retained locally.
  HA's pinned test format derives the intent from the file path; only light/fan/climate domains map.
  Lock/valve/cover and unknown-domain cases stay quarantined for governed manual mapping.
- No human approvals, training, tuning, model results or quality claims were produced by collection.
- Local Ollama on this workstation was unavailable; model-response grading awaits a matching run.
- Requested Karpathy skill was not found in accessible skill catalogs/checkouts; no claim it was applied.

Code review and current main integration of the separate POC2 contract remain pending.

`grading.delivery_manifest` builds and verifies the minimal recipient manifest in memory only: format version, opaque run and delivery IDs, row count, numbered packet names with SHA-256 of the exact bytes, the fixed projection field list and a pinned rubric token. The coordinator supplies the expected assignment and a separately held SHA-256 pin of the canonical manifest bytes (the digests inside the manifest prove only internal consistency); nothing is read from the manifest being checked. Row cards are checked against the request contract. It writes no file, publishes nothing and grants no access. The protected run manifest, crosswalk, commitments and eligibility records stay separate and are never part of it. Manifest bytes are canonical JSON without a terminal LF; the LF rule applies to the JSONL packet files.

`grading.run_record` builds and verifies the coordinator-side protected run record in memory only, derived from a Packet's own protected record, frozen mapping and packet bytes plus the coordinator's independent inputs (source blob SHA-256 digests, schema, rubric and tool revisions, delivery ID). It carries hashes only, no self-hash and no source IDs, text, crosswalk or targets; its own SHA-256 must be pinned separately and verification rebuilds it byte for byte. Status stays BUILT_NOT_DELIVERED. It writes no file, delivers nothing, grants no eligibility and must never be given to a recipient.

`grading.screening_check` is an offline, in-memory consistency check over supplied synthetic screening decisions (labeler_a, labeler_b and auditor per family) against supplied evidence, following s4-reviewer-election-mechanics. It returns sorted findings and decides nothing: it elects nobody, grants no access, holds no roster or real record, and Codex retains screening and election. Missing or unknown evidence is a finding or an error, never a pass. It checks family coverage with two distinct eligible labelers, duplicate and lineage-overlapping reviewers, author and coauthor conflict, prior and unknown label exposure, an auditor's own labels or training, the fixed audit sample (covered once, nothing outside it), and coverage lost by a reassignment.

Limits of `screening_check`: it is family-level and findings-only. The supplied fixed family list does not verify per-row sampling or the 20% denominator, delivery authorization, revocation, or the truth of the supplied provenance and exposure evidence. Exposure is inherited from lineage members (a lineage member with no evidence record is a finding), prior labeling or training implies exposure, every cohort family needs recorded authorship, each labeler slot may hold only one ELIGIBLE candidate, and identifiers must be canonical (no padding) with family references scoped to the supplied cohort.

`grading.submission_check` is offline, in-memory structural validation of one reviewer submission (rows exactly `id` and `target`, strict UTF-8 JSONL, one LF per row, key order immaterial) plus a closed canonical envelope (run, delivery, reviewer, row count, delivery manifest digest, submission digest). It checks them against the coordinator's own expectations, the pinned delivery manifest and the exact delivered files, requires every delivered id exactly once, and validates targets with the contract against the trusted delivered card only. Original submission bytes are returned untouched and errors never echo payloads. Structural success is not semantic clearance, a locked submission, agreement or eligibility: it locks, compares and persists nothing and changes no status. The reviewer id is a claim checked against the assignment, not authentication. A separate review disposition and reason are still required before any real access or complete review. The legacy `load_labels` is unchanged.
