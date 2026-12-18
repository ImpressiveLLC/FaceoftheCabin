# W-251 decommission procedure: retire a self-hosted app without orphans

**Rule (Nate, 2026-12-17):** remove bloated or unused self-hosted apps without leaving orphaned data. Back up the configuration first, tear down the running services, then purge the leftover storage volumes and images.

This is the single procedure for that rule (backlog W-251). The [definition of done](definition-of-done.md) makes it a gate (DoD-Iteration item 9, DoD-Product item 7), and the session checklist in [`docs/DEFINITION_OF_DONE.md`](../DEFINITION_OF_DONE.md) section 4 checks it at iteration close.

## When it applies
- A change removes, replaces or retires a container, compose service, host unit or timer, integration, bridge or add-on.
- A review finds a candidate: nothing references it (compose, docs, ontology, dashboards, monitors), it has not been used in 30 days, or something else now does its job. A candidate gets a backlog row; it is not removed on sight.

## Protected, never purged by this procedure
The [storage rules](../STORAGE_ARCHITECTURE.md) apply unchanged: BI telemetry, databases and their archives (any path containing `archives`, `cabin_event`, `telemetry` or `postgres`, and the database volumes) are never purged here, and are never deleted without a warning first (W-49). The decommission backup location (step 3) is protected too. A protected item found in the inventory is kept, migrated or exported, and the record says which.

## Steps, in order
Each step finishes before the next starts. Record ids, counts, sizes and hashes only: no secrets, addresses or private values.

1. **Inventory (read only).** List everything the app owns or touches: compose services and their project, containers, named **and anonymous** volumes, images and tags, bind-mount paths, host units, timers and cron entries, secrets and env keys (names only), tunnel or DNS routes, Home Assistant and Node-RED references, Uptime Kuma monitors, Homepage links, ontology entries, backlog rows and docs. For every volume, image and path, list **every** container that references it, running or stopped, and any rollback tag or retained backup that points to it. Note disk use per item.
2. **Classify the data.**
   - *Configuration*: back up (step 3).
   - *Protected* (see above): keep, migrate or export, never purge.
   - *Shared*: anything step 1 shows another service also uses. Keep it.
   - *Disposable* (caches, regenerable images, recorded video past retention): may be purged in step 6.
3. **Back up the configuration, then prove it restores.**
   - Copy config files, compose fragments, env files and exported settings to a backup location **outside every purge scope** (not inside the app's own folders, volumes or `allowed_root` of any prune tool), with a SHA-256 manifest.
   - **Restore proof:** restore that copy into an isolated scratch location (not the live paths, not the running stack), compare it with the manifest, and where the app can start from it, start it there, offline and on no shared port, then stop it.
   - No shutdown until the manifest and the restore proof are recorded.
4. **Tear down the named service only.**
   - First stop it from coming back: set its restart policy to `no` and disable any unit, timer, cron entry or watcher that would recreate it. Keep its service definition in the compose file until step 4 is finished, so Compose can still address it.
   - Then stop and remove only that service's containers, with the full Compose prefix on both commands: `docker compose -p <project> -f <files> stop <service>`, then `docker compose -p <project> -f <files> rm -s -f <service>`. For a host unit: `systemctl disable --now <unit>`. Never a project-wide `docker compose down`, never a hand `docker rm` of anything not named in the plan.
   - Only after the containers are gone, remove the service definition from the compose file (in a PR) and the unit file.
5. **Prove dependents are healthy.** Check the actual health of every service that depended on it or shared anything with it (health endpoint, container health, a real reading or event flowing), not just that it is running. Nothing is purged until every dependent is healthy or was changed and verified in the same work.
6. **Purge leftovers.**
   - Re-check, at purge time, that each volume (named and anonymous), image and path is referenced by no container (running or stopped), no compose file, no rollback tag and no retained backup. Anything still referenced is kept.
   - Remove images by exact tag (never `docker system prune -a` or a blind `volume prune`), volumes by exact name, and bind-mount directories by exact path.
   - Permanent deletion is run by the owner from a dry-run-first command that lists, then removes only with an explicit apply flag. Protected paths are refused.
7. **Verify nothing is orphaned.** Re-run the step 1 inventory: every item is gone or listed as kept with a reason. Record disk use before and after. Remove or mark retired the app's references in ontology, docs, dashboards and monitors.
8. **Temporary holds.** Anything kept for rollback or retention (an old image tag, a volume, a container) gets an **owner and a recheck date** in the record. On that date the owner re-runs steps 1 and 6 for those items: once nothing references them and retention has expired, they are purged; otherwise the hold is renewed with a new date and reason.
   - **The step 3 backup is never a step 6 item, even after a hold expires.** It stays protected and outside every purge scope. Whether and when it is retired is a separate retention review by its owner (Nate), recorded with its own date and reason, and done through the storage rules, not this procedure.
9. **Record.** A decommission record in the PR or sign-off: what was removed, what was kept and why, holds with owner and recheck date, the backup manifest hash and restore-proof result, dependent health evidence, before and after disk use, and the date of each step.

## Who does what
| Step | Owner |
|---|---|
| Candidates, inventory, classification and the written plan | Cowork, or the session doing the change |
| Checking the plan and the record at review and merge | Codex (merge gate) |
| Backup, restore proof, teardown, dependent health and the dry-run listing on the host | Code, after Nate's go for host work |
| Permanent deletion (`apply`) and renewing or ending holds | Nate, or the hold's named owner with Nate's go |
| Retention review of the step 3 backups | Nate, separately from this procedure |

Until the record exists, the item stays `in review` or `merged`, never `released`.
