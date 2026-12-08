# Ontology release contract: publication, deployment and loaded identity

Status: R1b, version 1. Trace: W-228; follows W-227 (source pinning).
Assignment: board 656, comment 7513382076, after plan 7513179556.
Code: `scripts/ontology/verify_release.py`, `.github/workflows/verify-release.yml`; tests `scripts/ontology/test_verify_release.py`.

## Publication

A publication is one consumer's generated artifact on `main`, identified by the SHA-256 of its bytes (the git blob). Its commit is the last first-parent commit of `main` that changed the file.

| Consumer | Artifact | Deploy workflow and step that counts | What the running service shows |
|---|---|---|---|
| backend | `docs/ontology/device-catalog.json` (image copy byte-identical) | `deploy-cabin-backend.yml`, "Build, deploy, health-check, roll back on failure" | log line `Catalog loaded identity: source=… bytes_sha256=…`, the hash of the bytes the process parsed |
| ui | `cabin-orchestration-platform/ui/src/attentionProfiles.json` | `deploy-family-hub.yml`, "Rebuild, restart and health-check family-hub + cabin-ui" | marker `profile-bytes-sha256:…` compiled into the entry script that the served index names |

Family Hub is not a consumer.

## What drives the deployment

The existing path triggers: a source change forces a regenerated artifact (the catalog gate checks parity), and the regenerated file is under the consumer's trigger paths.

Both of the two deploys validate the requested commit before the deploy checkout moves. The commit is exported to the job's temporary directory, and `scripts/ontology/check-parity.sh` regenerates both artifacts there, in a container with no network, and compares the full output. A matching source stamp is not enough. A mismatch stops the run: the shared checkout, including the mounted `docs/`, is not moved, and nothing is built or replaced. Because both generators are checked, an invalid artifact for one service also stops the other service's deploy until it is regenerated. The first run on the host pulls the Python base image and two packages; if that fails, the deploy fails.

If no run exists at all for a publication 15 minutes after its commit, the verifier dispatches that deploy workflow from `main`. This is at most one attempt, not guaranteed delivery. Before dispatching, the job creates the git ref `refs/release-receipts/<consumer>/<publication commit>-<sha256>`, which points at an annotated tag object holding the consumer, workflow, publication commit, hash, `main` at dispatch and the claim time. GitHub refuses to create a ref that exists, so two runs cannot both claim. If a claim exists and no run is listed, the state is reported as unconfirmed and is not retried. The `dispatch` job runs one at a time. It and the `record` job are the only jobs with write permission. A dispatched run is judged like any other: its commit must contain the publication commit and carry the same artifact bytes. A failed, cancelled or skipped run is not dispatched again.

## Which publications a run evaluates

For each consumer: the current publication, and every older one back to the last that has a checkpoint, or to the baseline commit `169ba9c9` (main before this verifier). The checkpoint is the create-only ref `refs/release-receipts/verified-<consumer>/<publication commit>-<sha256>`, written by the `record` job when a publication is seen `COMPLETE`. So when two publications arrive before a verification, the first stays listed with its own outcome until a newer one verifies `COMPLETE`. Each older publication is judged by regenerating its own commit; an invalid one is never `COMPLETE`. A run evaluates at most 10 open publications per consumer; more than that, while the current one is not `COMPLETE`, is `UNAVAILABLE`. If the checkpoint cannot be written, the `record` job fails and the list keeps growing until it is red. Only the current publication can be dispatched.

Deploy runs are searched page by page until a run older than the publication commit (with a one hour clock margin), up to 300 runs. A search that is cut off, or any API or token failure, is `UNAVAILABLE`, never an empty run list and never a reason to dispatch.

## Outcomes

| Outcome | Meaning |
|---|---|
| COMPLETE | a run of this publication finished its deploy step, the running image is from such a run, and the service shows these bytes (the backend's mounted file included) |
| PENDING | a run is in progress and none has finished; or the running image is from a run of these bytes that has not finished its deploy step, with the loaded and mounted bytes already right. Never recorded as verified; the verify run that follows that deploy decides |
| INVALID-PUBLICATION | the artifact does not match a regeneration |
| INCOMPLETE-MISSING / -FAILED / -SKIPPED-OR-CANCELLED | no run finished its deploy step |
| MISMATCH | different bytes, an image from another commit, or the rollback image |
| UNAVAILABLE | evidence could not be read: API failure, no or several identity lines since the container started, rotated log, container replaced while reading, tag that names no commit, host job not run |
| SUPERSEDED | an older publication, reported only when the newer one is itself COMPLETE |

The verify run is red unless every row is COMPLETE, PENDING or SUPERSEDED. Missing evidence is never COMPLETE.

## When it runs

After either deploy completes, on a push of a publication path, hourly, and by hand. The hourly run re-reads the running services whatever the last result was, so a restart after healing that loads other bytes shows as MISMATCH. The hour is a target: GitHub's scheduler and the single runner decide the real time. No job waits for another host job.

## Limits

- **The validation covers two of the five workflows that move the deploy checkout.** `deploy-cabin-discovery`, `deploy-production-stack` and `rotate-secrets` can still move the mounted `docs/` to an invalid publication. The verifier reports it (`INVALID-PUBLICATION` or `MISMATCH`) but does not prevent it. The smallest correction is for those three to run the same validation before they move the checkout, or for the backend to stop mounting the shared `docs/`. Neither is part of this change. Follow-up: W-230.
- The `docs/` mount stays mutable: a later reset plus a restart can load a different catalog. The verifier compares the file mounted in the running backend, before and after reading the log, with the publication: different bytes are `MISMATCH`, a change during the observation is `UNAVAILABLE`. This is reported, not prevented.
- The UI proof is the hash compiled into the served bundle, not a hash of the bundle.
- The identity line is read from the container log, in the first 10 minutes after the start, because the catalog is read once while the backend starts. A rotated log, or a start slower than that, reports UNAVAILABLE until the next restart.
- Host reads are capped: 4 MiB for a command's output, 8 MiB for any UI response in transit (the index is also rejected over 64 KiB after it is read). Over a cap is UNAVAILABLE, and nothing read is published.
- Nothing rolls back automatically. Recovery is a revert of the publication commit through the same pipeline.
- The existing system state capture (W-215) describes completeness of that capture, not of a release.
