# W-230 | Keep rotation independent of ontology publication

Proposed acceptance plan, December 12, 2026. Codex owns the offline proof. Production changes and an observed rotation each need a separate decision. This is the rotation slice only. Discovery and production stack remain open.

## Decision to review

Use a disposable detached Git worktree for the rotation job. The backend reads mounted docs from the deploy checkout. Rotation has no reason to publish docs. The job needs Git history, a writable index and the existing remote for a vault-only commit. An archive alone cannot provide those. Leave the deploy checkout on its current commit. Preserve the normal preflights and the documented manual recovery path.

## Observed scope

At main 874327dd, the workflow pulls before the playbook, and the playbook syncs after a successful push. Either reset can expose an intervening publication. A validation failure during the second reset can leave a modified vault blocking future deploys. The current commit guard checks the changed filename. A concurrent change to the same file has the right name too.

| Evidence | Result | Limit |
|---|---|---|
| [First synthetic proof](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7652682179) | Both extracted reset steps advanced to invalid marker content in temporary repositories. A stale request could proceed when only the remote had advanced. | Stand-in validator. No service ran. |
| [Independent challenge](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7652714019) | Identified the concurrent vault update and the three distinct file locations. | Static read. |
| Second synthetic proof, Codex, December 12 | The extracted push block replaced a concurrent synthetic vault edit. A prototype rejected template drift before work and vault or compose drift at push. A docs-only advance survived a successful vault-only push. | Local Git file remote. The interactive directory was a sentinel only. No real authentication, link validation, database mutation, rollback or Ansible execution. |

## Tests required before wiring

1. Model three paths. The job owns the vault edit. The interactive checkout owns the environment files. The deploy checkout supplies the active compose files and must resolve to those same environment files. Reuse the actual link checks in ansible/tests/test_rotate_env_link.sh. Reject a stale or different compose input before the first write.
2. Use the scheduled or dispatched commit on main. Fetch and compare the requested inputs against the exact fetched commit before starting. Cover the vault, inventory, roles, templates, playbook, workflow and relevant infra files. Refuse non-main, missing, stale or unverifiable inputs before any live change. An unrelated change may proceed.
3. Extend ansible/tests/test_vault_commit_guard.sh against the extracted shipping block. Inject a second writer after preflight and again during a push retry. On every attempt compare the original inputs with a freshly fetched, immutable parent. Build the tree, check the single-file diff and create the commit against that same parent. Preserve unrelated changes. A changed vault must stop the push and enter the established recovery path. An ambiguous push result needs reconciliation against the remote before deciding whether rollback is safe.
4. Assert both successful and failed runs leave the deployed commit, tracked files and mounted docs unchanged. Validate the worktree cleanup path on failure and cancellation. Keep any recovery evidence needed to reconcile an uncertain push. Never discard an operator checkout. Report a failed cleanup separately from the outcome of rotation.
5. Prove the deploy checkout can remain behind without an operator applying its old vault. Update the maintenance guide and Ansible README with the required freshness check before manual use. Keep the existing link and blank-value checks. Verify the actual runner can perform the preflight without changing permissions.
6. Require the Ansible secrets tests and ontology catalog job on the exact PR head. Replace the rotation exception in the W-235 inventory with an assertion that rotation never advances the shared checkout, including the playbook sync. Test a mutation that restores each reset. Inspect the hosted job results directly.

No deploy, rotation, credential change or change to the monthly schedule follows from this plan. A live check needs Nate's explicit go, a named verifier and a recovery plan. Confirm the resulting commit, service health and unchanged mounted publication separately. A failed scheduled run needs an owner and prompt notification.
