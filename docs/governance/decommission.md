# Decommissioning a self-hosted app

**Rule (Nate, 2026-12-17):** remove bloated or unused self-hosted apps without leaving orphaned data. Back up the configuration first, tear down the running services, then purge the leftover storage volumes and images.

This file is the procedure. The [definition of done](definition-of-done.md) makes it a gate: DoD-Iteration item 9 and DoD-Product item 7.

## When it applies
- A change removes, replaces or retires a container, compose service, host unit or timer, integration, bridge or add-on.
- A review finds a candidate: nothing references it (compose, docs, ontology, dashboards, monitors), it has not been used in 30 days, or something else now does its job. A candidate gets a backlog row; it is not removed on sight.

## Steps, in order
Each step finishes before the next starts. Record ids, counts, sizes and hashes only: no secrets, addresses or private values.

1. **Inventory (read only).** List everything the app owns or touches: compose services, containers, named volumes, images and tags, bind-mount paths, host units, timers and cron entries, secrets and env keys (names only), tunnel or DNS routes, Home Assistant and Node-RED references, Uptime Kuma monitors, Homepage links, ontology entries, backlog rows and docs. Note disk use per item.
2. **Classify the data.**
   - *Configuration*: back up (step 3).
   - *BI telemetry and databases*: never deleted without a warning first ([storage rules](../STORAGE_ARCHITECTURE.md), W-49). Keep, migrate or export them, and say which.
   - *Disposable* (caches, regenerable images, recorded video past retention): may be purged in step 5.
3. **Back up the configuration first.** Copy config files, compose fragments, env files and exported settings to the backup tier with a SHA-256 manifest. Read the copy back. No teardown until the manifest exists.
4. **Tear down the running services.** Stop and remove through the same tool that started them (`docker compose ... down` for that service, `systemctl disable --now` for a unit), never a hand `docker rm`. Then check that every service that depended on it is healthy, or was changed in the same PR.
5. **Purge leftovers.** Named volumes, images by exact tag (never a blind `docker system prune -a`), and bind-mount directories. Permanent deletion is run by the owner from a dry-run-first command that lists, then removes only with an explicit apply flag. Telemetry and database paths are refused.
6. **Verify nothing is orphaned.** Re-run the step 1 inventory: every item is gone or listed as deliberately kept with a reason. Record disk use before and after. Remove the app's references from ontology, docs, dashboards and monitors, or mark them retired.
7. **Record.** A decommission record in the PR or sign-off: what was removed, what was kept and why, the backup manifest hash, before and after disk use, and the date of each step.

## Who does what
| Step | Owner |
|---|---|
| Spotting candidates, inventory, classification and the written plan | Cowork, or the session doing the change |
| Checking the plan and the record at review and merge | Codex (merge gate) |
| Backup, teardown and the dry-run listing on the host | Code, after Nate's go for host work |
| Permanent deletion (`apply`) | Nate |

Until the record exists, the item stays `in review` or `merged`, never `released`.
