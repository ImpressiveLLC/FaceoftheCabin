# Engineering readiness packet: ontology and Ask (Code lane)

Date: 2026-12-12. Assignment: #656 comment 7649344664, with the addition in 7649365105. Source: `main` at `6aace1683f2eb1bfd7c56e4e6c2875723ebb3524`.

Method: two read-only helper investigations under Code ownership, with the main claims spot-checked against source. No host access, training, ingestion, sealed-set access or change to PR 712. None of the proposed tests exists yet; "fails today" comes from reading code or from probes with invented data, as noted. WSJF scoring stays with Cowork (PR 758) and Codex.

## Ontology

| Item | Merged | Not merged |
|---|---|---|
| W-222 | PR 738 (offline `attentionExplain.js`, imported only by its test), 739 (claim and proposal schemas, `check_discovery_proposal.py`), 742 | Runtime enforcement, replay prevention, version hashes. PR 712 (P3b-1) is held |
| W-229 | PR 742 (`reported_as` humidity, `build_measurements`, tests); no remaining gate | Other quantities are new scope and need an ontology-owner ruling |
| W-230 | `PIN_VALIDATE` in the backend and UI deploys | `deploy-cabin-discovery.yml:42`, `deploy-production-stack.yml:279`, `rotate-secrets.yml:45` still `git reset --hard origin/main` |
| W-235 | Proposed contract only (`2026-12-08-mobile-layout-acceptance.md`) | No requirement, test, CI and deploy map |

### Slices, in Codex's provisional order

1. **W-235 map, with a first guard.** Gap: `check-parity.sh` and `Dockerfile.parity` gate both deploys, but no pull-request workflow runs them. Failing test: `scripts/ontology/test_deploy_validation_in_ci.py` asserts every `PIN_VALIDATE` script named by a workflow is invoked by a `pull_request` workflow. CI: `ontology-catalog-gate.yml`, job `catalog`. Prerequisite: the contract requires a reviewed sprint plan and accepted estimate. No deploy expected.
2. **W-230, `rotate-secrets` first.** It has no push trigger, so merging deploys nothing. Failing test in `scripts/test_pin_build_source.sh`: an invalid publication must not move the checkout. CI: `deploy-pin-tests.yml` (add `rotate-secrets.yml` to its paths). Tradeoff: a "superseded" refusal could stop a rotation. The other two workflows list themselves in their push paths, so merging redeploys and needs Nate's go.
3. **W-222 discovery run ownership.** `DeviceDiscoveryController.applyDiscovery` never loads the run or checks its device, then marks that `runId` applied. Failing test: `DeviceDiscoveryApplyTest.applyRejectsARunThatIsNotThisDevicesRun`. CI: `family-notes-backend.yml`. Merge deploys the backend, so it needs a deploy go and a named verifier.

## Ask: three separate tracks

### Corpus and RAG

**New finding.** The valve expected answers added in PR 756 are not wired into any mapping or eval. Probes of the current routing: "why does my water valve say not responding" receives only leak guidance, because the `device_health` section (about 5,358 characters) does not fit after the leak sections and a tied secondary is skipped whole (`AskContextBuilder.java:183-213`). "Will the badge fix itself" matches no category. "Does the check shut the valve" routes to rules and workflows. Only the blue-light question receives the section.

Slice: add the four questions as cases and adjust patterns in both fixture copies (`backend/src/main/resources/rag/` and `docs/ai-assistant/rag/`). Failing test: `AskRoutingCoverageTest.valveNotRespondingDeliversDeviceSection`, for administrator and household. CI: `family-notes-backend.yml`. Gap to note: a docs-only guide edit runs no Ask test. Answer accuracy stays unmeasured; 103/103 is section delivery only.

### Intent-slot training

**S7 G8 is already delivered** by PR 566, with PR 582 for gold-family exclusion (`prepare_sft.py` `bind_families`; 51 related tests pass). PR 636 is the ladder `v2-stall` harness, not G8. Remaining gaps:

- `--family-map` is optional. A probe with 495 generated rows and invented approvals was accepted without a map and split 17 of 52 pairs.
- Committed maps bind 340 rows; 155 rows (75 templates) are unbound and documented as held.
- No generate, bind, packet end-to-end test was found.

Slice (about 1 to 2 hours, estimate): refuse pair-bearing input when no map is given. Failing test: `test_prepare_sft_g8.py::test_pairs_without_a_family_map_are_refused`. CI: `intent-slot-tooling.yml`, job `offline-tests`. The frozen-aware flag stays off.

Named gates (`dev-sft-r1-remaining-gates-status.md`): N2 sealed sets on the freeze machine (Nate); N3 packet creation (Nate's yes in Codex's chat); N5 and N8 to N11 (Nate or Cowork as written; Codex now holds proxy rulings); P9 labels (elected labelers); P10 audit (elected auditor); P11 freeze (Code, needs N2); P13 and P14 (Code, Codex review); frozen flag (separate PR, Cowork ruling, Codex review, approved-input mechanism); keys (one Code and one Codex comment, then Nate's go).

### Run9 (capacity ladder, not Ask acceptance)

Run `20261209T180450Z` exists. Verdict 7575777727: 128 and 256 PASS for the exact configuration, 512 FAIL on recorded swap, larger rungs NOT_RUN. The run does not bind source SHA or image digest, or retain `memory.swap.max` or the raw swap series. Failing test: `test_ladder.py::test_summary_binds_source_image_and_swap_limit`. CI: `sft-tokenize-tests.yml`, plus `ladder-launcher-tests.yml` for launcher changes. Gates: evidence-contract approval; a repeat needs Nate's separate go; trainer (`train_sft.py`) qualification is separate and not established.

## Recommended next build

The valve routing slice first if Ask answers are the priority (small, fixes a household question this week's release documented). Otherwise the W-235 guard, per Codex's order. They touch different files.
