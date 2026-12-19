# Maintenance & Operations Guide

## W-17 network scan identity

The backend saves bounded description, service type and host values in existing device config for newly accepted network scans. No schema migration, credential, new service or installation step is required. Existing rows are not backfilled. On a conflicting scan the hub keeps the configured endpoint and may expose a transient `identityReview` flag. Compare the source and configured device before changing anything. A scan name alone does not establish identity. There is no address editor in Devices.

A deliberate endpoint replacement clears old scan fields using blank values in the merged config. The backend hides those blanks from status. After rollback older versions may show blank rows, and will no longer guard against conflicting scans. Preserve device history and config. Revert any dependent guide change first, then follow normal backend rollback and repeat [QA](QA.md#w-17-network-scan-identity).

### Product identity and re-check

Acceptance can fill manufacturer and model from discovery. Cold lookup needs a complete Zigbee pair observed together and bound to the accepted endpoint. Legacy or unproven rows wait for rediscovery. Never backfill from labels or combine partial identities. Missing suggestions can be expected. Check the integration source and endpoint before re-checking. A display label alone supplies local context only.

Deploy the matching discovery service, backend and UI. Existing config storage is reused. No new secret, install parameter, training run or data migration is needed. For rollback revert guide changes first, then restore matching components. Keep registry data. Older clients may offer unsupported fields and older backends lack the replacement guards. Repeat the [re-check tests](QA.md#re-check-after-restart).

## Doc 27 incoming environmental equipment

The [canonical build plan](hardware/doc27-environmental-nodes.md#setup-maintenance-and-acceptance)
owns receipt, calibration, cleaning, drain inspection, freshness and recovery checks;
the [master inventory](hardware/doc27-device-inventory.json) records planned allocations.
Record commissioning evidence before changing ordered status to installed/verified.
Do not treat a retained online state, commanded outlet state or recirculation as proof
of fresh telemetry, airflow or equal conditions between floors.

*Audience: whoever is operating, deploying, or debugging this platform.
For product/day-to-day usage, see [`USER_GUIDE.md`](USER_GUIDE.md). For
standing up an independent instance, see [`REPLICATION.md`](REPLICATION.md).
For the strategic/architectural brief, see [`../ROADMAP.md`](../ROADMAP.md).*

---

## Architecture at a glance

```
                          Cloudflare Tunnel (public)
                                    │
        ┌───────────────┬──────────┼──────────┬───────────────┐
        │               │          │           │               │
   hub.…com         cabin.…com  api.…com   (Tailscale-only, not tunneled)
  family-hub         cabin-ui  cabin-backend      HA · Node-RED
  (static HTML)      (React)   (Spring Boot)      Frigate · Z2M
                                    │              Grafana
                          ┌─────────┼─────────┐
                     Postgres    Kafka       MQTT (Mosquitto)
```

- **family-hub** (static HTML, no build step) — the ambient Family Hub
  display. Deployed as-is, no compilation.
- **cabin-ui** (React + Vite) — the cabin-side control app, includes the
  authenticated Camera Events panel and the Opportunity Map panel (Tech
  ID Service findings, presented per the See/Think/Act model — see
  `docs/PRODUCT_NOTES.md`'s 2026-08-03 review).
- **cabin-backend** (Spring Boot) — the shared API: notes, chores,
  profiles, camera media proxy, device status, event ingestion, Tech ID
  Service findings intake and action log (`/api/tech-id/findings` — see
  below), ontology entity lookup (`/api/ontology/entities` — resolves
  raw entity ids to display names, backing the Opportunity Map's
  lineage chips; parses `docs/ontology.yaml` directly via a **read-only
  bind mount**, `../../docs:/app/docs:ro` in
  `docker-compose.m920q.yml` — the Docker build context is
  `../backend` only, so this file is not otherwise reachable inside the
  container; missing the mount degrades lookups to a best-effort
  humanized label rather than failing). Talks to Postgres (state),
  Kafka (event bus), and MQTT (device/camera telemetry in).
- **Frigate** — NVR: camera detection, recording, live streaming. Publishes
  detection/motion events to MQTT.
- **Home Assistant + Node-RED** — device automation (leak/freeze sensors,
  water shutoff, intrusion alarm, WiFi-based presence, camera alerts).
  Tailscale-only; not exposed through the tunnel.
- **Zigbee2MQTT** — Zigbee coordinator bridge (14 paired sensors/actuators).

**Public vs. private surface, by design**: `hub`/`cabin`/`api` are public
through Cloudflare Tunnel — that's the actual product. Everything else
(HA, Node-RED, Frigate's own admin UI, Zigbee2MQTT's UI, Grafana) is
Tailscale-only. This isn't an oversight to "fix" — it's the deliberate
boundary between the product surface and the reconfiguration surface. See
`docs/ontology.yaml` and `ROADMAP.md` for the full reasoning.

**This diagram is Cabin-specific.** A second location, Home, is a collector
for the cabin backend (D23; the old `locations/home/` overlay was removed in
W-59) and has a
seeded (currently disabled) device inventory in `DeviceRegistry` — see
"Home Location — Android/Termux Collector Bring-Up" below and
`ROADMAP.md`'s Phase 8 for the current state and architecture.

---

## Deployment

### Automated (family-hub, cabin-ui, cabin-backend, cabin-discovery, production-stack)

**This whole section used to say cabin-backend required a manual SSH
deploy. That's stale — corrected 2026-09-18.** A self-hosted GitHub
Actions runner on the M920q polls for pushes to `main` and auto-deploys
every one of these when their paths change:

| Service | Workflow | Contract |
|---|---|---|
| `family-hub`, `cabin-ui` | `deploy-family-hub.yml` | QA-validated, no explicit health gate |
| `cabin-backend` | `deploy-cabin-backend.yml` | `mvn test` gates the build; new image health-checked against `/actuator/health` before promotion; auto-rolls back to the last-known-good image on failure |
| `cabin-discovery` | `deploy-cabin-discovery.yml` | pytest-gated, same QA pattern as family-hub |
| production-stack (Mosquitto, Frigate, Z2M, HA, Node-RED, ...) | `deploy-production-stack.yml` | Validates, smoke-tests over real MQTT, auto-rolls back the compose file + images on failure |

No inbound ports, no secrets stored in GitHub — every runner connects
outbound over Tailscale. Setup/recovery instructions:
[`../ansible/README.md`](../ansible/README.md). To force a redeploy
without a code change, use each workflow's `workflow_dispatch` button in
the Actions tab.

**Always verify after a deploy**, don't trust a green run alone:

```bash
curl -s http://localhost:8090/actuator/health   # expect {"status":"UP",...}
```

A real, repeated lesson from this project: a passing build and a healthy
container status are not proof the *feature* works. Verify against the
actual live endpoint/response, not just process status — see "Known
Issues" below for cases where everything *looked* fine and wasn't.

### Two checkouts on the M920q

There are **two, deliberately separate** clones of this repo on the
M920q, sharing one Git object store as linked worktrees (`git worktree
list` shows both). Neither is subordinate to the other — they exist for
genuinely different purposes and both need to be kept working:

| Path | Purpose | Who touches it |
|---|---|---|
| `/home/nate/FaceoftheCabin` | Interactive — real dev work, one-off config/vault edits, agent sessions checking out feature branches | Humans, Claude Code sessions |
| `/home/nate/FaceoftheCabin-deploy` | Automation-only — every workflow in the table above reads its path from the `CABIN_REPO_PATH` repo variable, which points here | The self-hosted runner only, never by hand |

**Why**: every workflow above does `git fetch origin main && git reset
--hard origin/main` in `$DEPLOY_PATH` on every relevant push — a hard
discard of whatever was there. Found live, 2026-09-18: a merge to `main`
fired `deploy-cabin-backend.yml` while `CABIN_REPO_PATH` still pointed at
the interactive clone, which happened to be checked out on an unrelated
feature branch at the time. No work was actually lost (confirmed via
`git reflog` after the fact — the branch had no local-only commits), but
it was a real near-miss, and a near-identical incident had already
happened once before and cost a real uncommitted `vault.yml` edit
(2026-08-15, see `deploy-production-stack.yml`'s own preflight comment).
Splitting the two uses onto separate worktrees removes the whole risk
class structurally, rather than relying on everyone remembering not to
work in the deploy path. Every deploy workflow also carries its own
fail-closed preflight now (checks for a dirty tree or a checkout that
isn't `deploy-main` and refuses to proceed instead of guessing) as
defense-in-depth on top of that.

**The backend and UI deploys build the commit they were started for (W-227).**
`scripts/pin-build-source.sh` exports that commit into the job's own temporary
directory; their tests and image builds read only that copy, and the image tag is
that commit. This is **not an isolated deployment**: the deploy checkout still
supplies compose files, env files and mounted directories (`docs/`, `init-db`),
and these two workflows only move it forward. A run that finds the checkout
already ahead, with a difference in anything it reads, fails as **superseded**:
start the workflow again from `main` with **Run workflow** (Re-run keeps the old
commit). This includes a change to either compose file, even one for another
service, and for the backend any change under `docs/`.

**Serialization assumption, not enforced.** There is one self-hosted runner, so
jobs do not overlap. Just before `up`, each of the two runs checks that its inputs
in the checkout still match its commit. A write during `up`, or a later reset that
changes the live `docs/` mount, is not caught: the discovery, production-stack and
secret-rotation workflows still reset to `origin/main` and build from the checkout.
Do not add a second runner without a lock that all five workflows take.

**Did an ontology publication arrive? (W-228)** Open the latest **Verify ontology
release** run: one outcome per consumer. Meanings, and what a red result needs, are
in `docs/governance/proposals/2026-12-08-w228-release-identity-contract.md`.

**Host-only files stay owned by the interactive clone.** Three gitignored
files exist only on the host — `cabin-orchestration-platform/.env`,
`infra/.env`, `infra/production-stack/.env` — and Ansible's `secrets`
role writes them into `repo_path` (`ansible/inventory.ini`, still
`/home/nate/FaceoftheCabin`). The deploy worktree **symlinks** to those
files rather than holding copies, so a rotation never leaves the deploy
path with a stale secret. A fresh worktree has none of them, and deploying
from it without them starts services with blank variables.

**Never edit a `.env` through the deploy path, and never replace a link there.**
`sed -i`, and many editors, write a new file in place of a symlink. On 2026-12-04
`cabin-backend` crash-looped with `password authentication failed for user
"cabin"`: the deploy checkout's `infra/.env` had become a separate copy, the
2026-12-02 rotation updated only the other file and reported success, and the
next backend deploy recreated the backend with the old password. Check the links
(prints no values):

```bash
for f in cabin-orchestration-platform/.env cabin-orchestration-platform/infra/.env \
         cabin-orchestration-platform/infra/production-stack/.env; do
  a="/home/nate/FaceoftheCabin/$f"; b="/home/nate/FaceoftheCabin-deploy/$f"
  [ -f "$a" ] && [ -f "$b" ] && [ "$(readlink -f "$a")" = "$(readlink -f "$b")" ] && echo "ok   $f" || echo "BAD  $f"
done
```

A hard link also reads `BAD`: it shares contents only until the file is next
replaced. For a `BAD` file that exists in both places: compare the two files by hash or `cmp -s`, never by printing them.
If they differ, find which holds the working values and put those in the file
under `/home/nate/FaceoftheCabin`. Then replace the deploy copy with a link
(`ln -s <source> <copy>.new && mv -T <copy>.new <copy>`). The rotation playbook
now refuses to start while either `infra` file is not linked, and recreates
`cabin-backend` and `cabin-grafana` from the deploy checkout.

**What checks this, and what each does** (added after the same outage):

| When | Check | On failure |
|---|---|---|
| Monthly rotation | Both `infra` env files resolve to the files it writes | Stops before the password changes |
| Every backend deploy | `scripts/host/cabin-env-check`: the same links, and the password a deploy would read authenticates | Stops before the running container is touched, also when it cannot verify (fails closed; there is no override) |
| Backend deploy rollback | The rolled-back container is health-checked too | The run says `ROLLBACK DID NOT RECOVER` and the backend is down |
| Daily, host heartbeat | `cabin-env-check` again | High-priority push `Cabin: deploy secrets drift`. It repairs nothing |

By hand (read-only, prints no secret): `bash scripts/host/cabin-env-check`. Exit 0
good, 1 a deploy would break, 2 the password could not be verified. A backend
deploy continues only on 0. On 2, find out why first: usually `cabin-postgres` is
not running or not answering; start it, then re-run the deploy. A brand-new host
needs `cabin-postgres` up before its first backend deploy.

**Two things that are shared, not duplicated**: the production-stack
last-known-good snapshot lives in the *common* git dir
(`git rev-parse --git-common-dir`, i.e. `/home/nate/FaceoftheCabin/.git`),
because in a linked worktree `.git` is a pointer file; and Docker Compose
project state (named volumes, project name `infra`) is identical from
either path. The one visible effect of the switch: relative bind mounts of
tracked config (`init-db`, `prometheus.yml`, grafana provisioning, `docs`)
now resolve inside the deploy worktree. Compose recreates a container
only when something brings it up, so this lands per service, not all at
once: `cabin-backend` and `postgres` were recreated by the first deploy
from the new path (observed 2026-09-18 18:48Z, when the PR #83 UI deploy
ran against it — `cabin-ui` depends on `cabin-backend`, which depends on
`postgres`; a few seconds, all state is in named volumes or `/storage`).
`prometheus` and `cabin-grafana` still run from bind paths inside the
*interactive* clone until they are next recreated — until then they read
whatever branch that clone has checked out, so recreate them
(`docker compose ... up -d prometheus cabin-grafana`) rather than leaving
that coupling. The production stack — HA, Zigbee2MQTT, Frigate, Node-RED —
shows no config-hash change.

**If you ever need to repoint or rebuild the deploy worktree**:

```bash
ssh nate@nates-little-m920q.tailb20f8b.ts.net
cd /home/nate/FaceoftheCabin
git worktree add -B deploy-main /home/nate/FaceoftheCabin-deploy origin/main
for f in cabin-orchestration-platform/.env \
         cabin-orchestration-platform/infra/.env \
         cabin-orchestration-platform/infra/production-stack/.env; do
  ln -s "/home/nate/FaceoftheCabin/$f" "/home/nate/FaceoftheCabin-deploy/$f"
done
git -C /home/nate/FaceoftheCabin-deploy status --porcelain --untracked-files=all   # expect no output
```

`CABIN_REPO_PATH` (Settings → Secrets and variables → Actions →
Variables on the GitHub repo) is the actual source of truth for every
workflow's `$DEPLOY_PATH`; the `/home/nate/FaceoftheCabin-deploy`
literal baked into each workflow file is only the fallback if that
variable is ever unset.

---

## Secrets

Every credential (`POSTGRES_PASSWORD`, `GRAFANA_PASSWORD`, `HA_TOKEN`,
`CAMERA_PASSWORD`, `TECH_ID_API_KEY`) is Ansible Vault-managed — encrypted
at rest, committed to git (that's the point of Vault), templated into
`infra/.env` by the `secrets` role rather than hand-edited. Full setup and
rotation instructions: [`../ansible/README.md`](../ansible/README.md)'s
Secrets section.

`TECH_ID_API_KEY` (→ `cabin.techid.apiKey`) gates `POST
/api/tech-id/findings` — the shared secret any Tech ID Service provider
(this instance's own scheduled scan, an operator's paid tier, or an
instance owner's own AI pipeline) presents via `X-Tech-Id-Api-Key` to
submit findings. Unset by default; submission returns `503` until an
operator opts in. See `ROADMAP.md`'s "Tech ID Service — Provider Model"
and `REPLICATION.md` §8 for the full design and setup steps.

**Quick reference:**
```bash
cd ansible
# Template .env from the current vault (after any vault edit)
ansible-playbook -i inventory.ini site.yml --limit cabin --vault-password-file ~/.ansible_vault_pass --tags secrets

# Rotate POSTGRES_PASSWORD end to end (generate, apply live, re-encrypt, re-template, restart, validate)
ansible-playbook -i inventory.ini playbooks/rotate-secrets.yml --limit cabin --vault-password-file ~/.ansible_vault_pass
```

Runs automatically monthly via `.github/workflows/rotate-secrets.yml`.
`GRAFANA_PASSWORD`/`HA_TOKEN` rotation is not automated yet — different
mechanics needed (Grafana's admin API, HA's own token UI), still a manual
`ansible-vault edit` + matching account-side change.

**2026-10-01 incident — half-finished rotation, and how to recover from
one.** The first scheduled rotation to get past SSH (the 2026-09-01 run
died at `Permission denied (publickey)` before touching anything) ran
`ALTER USER` on the live DB, re-encrypted the vault and templated
`infra/.env`, then crashed rendering production-stack `.env`
(`'vault_blink_username' is undefined`) — so `cabin-backend` was never
recreated and kept the old password: `/actuator/health` DOWN, `password
authentication failed for user "cabin"`. The playbook now preflights and
rolls back (see `ansible/README.md`'s "Automatic rotation"), but if you
ever face a DB/`.env` password mismatch again, these are the traps found
recovering from this one:

- **`docker exec cabin-postgres printenv POSTGRES_PASSWORD` is not the live
  password.** It's whatever the container was created with; only `ALTER
  USER` changes the real one. Copying it into `.env` points `.env` at a
  stale value.
- **`docker restart` does not re-read `.env`** — it reuses the container's
  existing environment. Recreate with `docker compose -f docker-compose.yml
  -f docker-compose.m920q.yml up -d --no-deps cabin-backend` (both `-f`
  files — the overlay alone fails with `service "prometheus" has neither an
  image nor a build context`).
- **Fastest fix: make the DB match `.env`, not the other way round** —
  `ALTER USER` via the container's local socket needs no old password:
  `PW=$(grep -m1 '^POSTGRES_PASSWORD=' .env | cut -d= -f2-); printf
  "ALTER USER cabin WITH PASSWORD '%s';\n" "$PW" | docker exec -i
  cabin-postgres psql -U cabin -d cabin; unset PW`. Check `.env` matches
  the committed vault by hash first, so all three end up agreeing.
- **Health still DOWN with the DB fixed → check `HA_TOKEN`.**
  `HaTokenCabinHealthIndicator` reports DOWN on a blank token, and
  `show-details: never` hides which indicator failed — `docker logs
  cabin-backend` is the only way to tell. The 2026-10-01 rotation's
  templating blanked it because `vault_ha_token` was empty in the vault
  (restored from the top-level `cabin-orchestration-platform/.env`, which
  still had it).
- **Undo a stray vault edit in the deploy worktree**
  (`git -C /home/nate/FaceoftheCabin-deploy checkout --
  ansible/group_vars/cabin/vault.yml`) or every deploy workflow's
  clean-worktree preflight will refuse to run.
- **Verify a vault edit by decrypting and hash-comparing *before*
  committing — a successful re-encrypt proves nothing.** Two commits that
  day (`bb1a971`, `8348458`) claimed to restore `vault_ha_token` but were
  re-encryptions of unchanged plaintext: the patch script's `python3 -
  <<'PY' && \` line continuation swallowed the heredoc's first line, Python
  died, and the unchained encrypt step ran anyway. The follow-up script's
  abort guard was dead too (`ok=0` set inside `$(...)`, a subshell). Fixed
  for real at `5bbc751` (and the also-blank `vault_camera_password` at
  `989fb07`), both hash-verified against live. Put patch code in a
  file, never behind a `\` continuation, and keep abort flags out of
  command substitutions.
- **Commit vault fixes to `main` from a temp worktree** (`git worktree add
  /tmp/vault-fix origin/main --detach`), not from whatever branch the
  interactive clone happens to be on.

**If running Ansible directly on the M920q** (as opposed to from a
separate machine with SSH access), self-targeting via its own Tailscale
hostname doesn't work — it's a hairpin routing limitation, not a bug in
the playbook. Use `-c local -e ansible_become=false` in that case.

**Never diff a secret by its raw value.** Compare by presence/absence, a
hash, or a boolean the script prints — never `diff <(grep KEY old)
<(grep KEY new)` where the value itself lands in a terminal or log. This
project had a real incident where a password briefly appeared in a
session transcript this way; it's a very easy mistake to repeat if you're
not deliberately avoiding it.

---

### ESPHome node secrets (Doc 27 sensor boxes)

Each ESPHome node (Box 2, Box 3, later Box 4 and the S6 node) holds an API
encryption key, an OTA password and a setup-AP password. They are not in
Ansible Vault and not in git: system of record is Nate's password manager (Vaultwarden is not deployed yet, see the
cabin-monitor Backup note below; entry names `esphome/fotc-qtpy-boxN` and
`esphome/ap_password` are a convention until populated); the build machine keeps a
working copy in `docs/hardware/esphome/secrets.yaml` (gitignored; template
`secrets.yaml.example`). Without the API key a node cannot be adopted into
Home Assistant or read. Back the vault entry up before the first flash of a
new node, never after. Adoption, LED meanings and lost-key recovery:
[`hardware/esphome/README.md`](hardware/esphome/README.md). Ontology element:
`esphome_node_secret`.

## Vaultwarden (credential vault)

Self-hosted Bitwarden-compatible vault (`vaultwarden/server`, WSJF #8),
Tailscale-only at `http://100.77.44.113:8222` — not reachable from the open
internet. Two independent things live here, each gated by its own secret:

1. **Vaultwarden's own `/admin` config page** — `VAULTWARDEN_ADMIN_TOKEN`.
   Only needed to reach that page in a browser to manage the server itself
   (create the Organization below, etc). Generate with `openssl rand
   -base64 48`, add as `vault_vaultwarden_admin_token` in the vault.
2. **cabin-backend's own read/write access to vault contents** — the four
   vars below (WSJF #9). This is what lets `VaultwardenOAuthCredentialStore`
   actually store/retrieve SmartThings/Ring OAuth credentials instead of
   throwing on every call. Both are optional and independent: you can run
   Vaultwarden with no admin-page access, or give cabin-backend vault
   access without ever opening the admin page yourself.

### One-time setup for cabin-backend's vault access (WSJF #9)

`VaultwardenOAuthCredentialStore` shells out to the official `bw` CLI
(baked into the `cabin-backend` image — see `backend/Dockerfile`'s own
comment for why npm's `@bitwarden/cli` rather than Bitwarden's standalone
binary) rather than a raw REST client, because cipher content in
Bitwarden/Vaultwarden is end-to-end encrypted client-side — an
Organization API key alone can authenticate but cannot decrypt anything.
See that class's javadoc for the full verification. Concretely, this means
setup needs **three real secrets**, not one:

1. **Create an Organization** in Vaultwarden's own web vault (sign in at
   `http://100.77.44.113:8222`, or create the account first if this is a
   fresh instance) — Organizations → New Organization. Any name works
   (e.g. "Cabin Platform").
2. **Generate an Organization API key** — that Organization → Settings →
   My Organization → API Key (may require re-entering your master
   password). This gives you a `client_id` (looks like
   `organization.<uuid>`) and a `client_secret`.
3. **You already have the third secret** — it's the Vaultwarden account's
   own login master password. Not a new value to generate, just the
   existing password for the account you signed in with above.
4. Add all three to the vault:
   ```bash
   cd ansible
   ansible-vault edit group_vars/cabin/vault.yml --vault-password-file ~/.ansible_vault_pass
   # add:
   #   vault_vaultwarden_client_id: "organization.xxxxxxxx-xxxx-..."
   #   vault_vaultwarden_client_secret: "..."
   #   vault_vaultwarden_master_password: "..."
   ```
   `vault_vaultwarden_url` is optional — the default
   (`http://vaultwarden:80`, the container's own service name on the
   compose project's shared `default` network) is correct for this
   deployment and only needs overriding for a differently-shaped instance.
5. Re-template `.env` and restart cabin-backend:
   ```bash
   ansible-playbook -i inventory.ini site.yml --limit cabin --vault-password-file ~/.ansible_vault_pass --tags secrets
   ```
   then redeploy/restart `cabin-backend` (see "Manual (cabin-backend)"
   above) so it picks up the new env vars.
6. **Verify**: trigger a SmartThings platform-import call (or check
   `cabin-backend` logs for the first `store()`/`retrieve()` call) — a
   working setup logs a one-time `bw login --apikey` + `bw unlock`
   (session key then cached for that JVM's lifetime); a config problem
   throws a clear, actionable `IllegalStateException` naming exactly which
   of `url`/`clientId`/`clientSecret`/`masterPassword` to check.

Until this is done, SmartThings/Ring platform-import fails loudly (not
silently) — this is intentional graceful degradation, not a bug to chase.

**Never diff or log any of these three values raw** — same rule as every
other secret in this file's Secrets section above.

---

## CI/CD

Self-hosted GitHub Actions runner, registered on the M920q, connecting
outbound over Tailscale — no inbound ports, no SSH keys stored in GitHub.
Chosen specifically because the M920q is behind Starlink CGNAT (no public
IP to receive inbound connections on) and a GitHub-hosted runner has no
network path to a Tailscale-only host. Full setup/recovery runbook:
[`../ansible/README.md`](../ansible/README.md).

---

## Database & Storage

- **Postgres** (`cabin-postgres`) — application state: notes, chore
  completion, family profiles, camera events. Password is Vault-managed
  (see Secrets above); `POSTGRES_PASSWORD` only takes effect at *first*
  volume initialization — changing the env var alone does not change a
  running instance's actual password, only `ALTER USER` does (the
  rotation playbook handles this correctly; a naive env-var-only change
  would silently break the connection).
- **SSD vs. HDD, verified live on the M920q 2026-09-13 (Nate's own
  recollection checked directly, not assumed either way)**: `nvme0n1`
  (953GB NVMe SSD) backs `/` — the OS, Docker's own root, and every
  Docker-managed **named volume**, `cabin-postgres`'s included
  (`/var/lib/docker/volumes/infra_cabin_pgdata/_data`). `sda1` (931GB,
  a separate physical disk) is mounted at `/storage` and holds Frigate's
  recordings, Mosquitto's own data/log directories, and Zigbee2MQTT's
  service directory (its `coordinator_backup.json` lives there) — all
  **bind-mounted** there directly, confirming Nate's recollection for
  those three. **Not confirmed the same way: `cabin_event` itself has no
  standing HDD copy or log-shipping pipeline for its *live* (hot-tier)
  rows** — only rows already aged past the 3-month hot window reach
  `/storage` at all, via `TelemetryArchivalService`'s monthly export
  (below); recent data has exactly one copy, on the SSD-backed Docker
  volume. This gap is what made the 2026-09-13 Zigbee incident's data
  recovery depend entirely on Zigbee2MQTT's own `docker logs` output
  rather than any local telemetry backup — see "Known Issues &
  Operational Lessons" below. No Logstash or equivalent log-shipping
  process exists anywhere on this host today; an onsite secondary
  backup drive/host for exactly this gap has been discussed but isn't
  built — flagged as `proposed` in the ontology decisions artifact
  (D19) rather than assumed to already exist.
- **Kafka** (`cabin-kafka`) — single-broker event bus for camera/device
  events. **Known gotcha**: the internal `__consumer_offsets` topic
  defaults to replication factor 3, which silently fails to create on a
  single-broker cluster — the symptom is every consumer group hanging
  forever with zero partitions assigned, no visible error anywhere except
  a `FIND_COORDINATOR` timeout if you probe directly. Fixed via
  `KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: 1` (and the matching
  transaction-log settings) in `docker-compose.yml` — already applied,
  but worth knowing if you ever see consumers silently not consuming.
- **`/storage`** (`/dev/sda1`, ~931GB, separate from the boot NVMe) —
  where Frigate writes recordings. Check headroom before increasing any
  retention window: `df -h /storage`. Continuous recording is currently
  capped at 5 days deliberately conservative — the `front_door` (Reolink)
  camera's record role uses its full 4K stream, which at realistic
  bitrates could plausibly consume 80-160+ GB/day once it's back online.
  Re-measure real usage before extending retention, don't trust an
  estimate.
- **`cabin_event` telemetry archival** (added 2026-08-25,
  `TelemetryArchivalService`) — sensor-reading (`TELEMETRY`-typed) rows
  older than `cabin.telemetryArchival.hotRetentionMonths` (default 3)
  get exported monthly to `/storage/archives/cabin_event/{yyyy-MM}.jsonl.gz`
  and deleted from the live table. Checked live before setting the
  default: the whole table was 33MB for 36k rows after 19 days of real
  traffic (~2,200 events/day) — a 3-month hot window is on the order of
  a couple hundred MB, so there's real headroom before this needs
  revisiting. Runs at 2am on the 1st of each month
  (`cabin.telemetryArchival.cron`); disable entirely with
  `TELEMETRY_ARCHIVAL_ENABLED=false`. Camera events, workflow/alert
  history, and discrete state-change events (armed/presence/Kidde
  alarm) are deliberately untouched — see the service's own javadoc for
  why each has a different retention story. To read an archived month:
  `zcat 2026-05.jsonl.gz | jq .` — one JSON object per line, same shape
  as `GET /api/events` returns.
- **Motion history (Security & Presence)** — added 2026-09-19. A motion
  sensor's TELEMETRY rows repeat `occupancy` on every battery/link report
  (91 `true` rows for 43 real activations on 2026-09-15), so the archived
  TELEMETRY can't answer "when was someone there". `Zigbee2MqttAdapter`
  now also records each clear→motion / motion→clear change as its own
  event (`OCCUPANCY_SENSOR_ACTIVATED` / `_CLEARED`, id
  `occ:{device}:{epochMillis}:{A|C}`); being discrete events they are not
  archived or deleted, so per-day history is permanent.
  `PresenceActivityBackfill` rebuilds the same events from existing
  TELEMETRY on every start (idempotent — safe to leave on; disable with
  `cabin.presence.backfill.enabled=false`), which is how the ~44 days
  that predate this were filled in. Served by `GET /api/presence/activity` (optional `location=` limits it to one site's sensors)
  (signed-in adult/administrator only) and shown under Monitoring →
  Sensor History → Security & Presence. Days and hours use
  `cabin.timezone` (env `CABIN_TIMEZONE`, default `America/Chicago`).
- **Viewing sensor history in the UI** — the Monitoring panel only ever
  showed the *current* value per device, no history. **2026-08-25: moved
  in-app**, replacing the earlier Grafana link-out entirely. A "Sensor
  History" section now renders directly under each location's KPI grid
  (`SensorHistoryPanel`, App.jsx), with a sensor/field/range picker, a
  day-bucketed min/avg/max table, a trend line, and a "Download CSV"
  export — built specifically so a person can get a timestamped,
  presentable, exportable record (e.g. for an insurance claim) without
  logging into a separate tool. Backed by a new endpoint,
  `GET /api/events/telemetry-history?deviceId=&field=&days=`
  (`CabinEventService.dailyAggregates()`), which computes real
  `date_trunc('day', ...)` aggregates server-side rather than shipping
  raw rows — `/api/events`' own 200-row cap can't cover weeks of data at
  this sensor network's ~10-15min sample interval. Currently scoped to
  `TEMPERATURE_SENSOR`-type devices' `temperature`/`humidity` fields
  (Zigbee kitchen/mech-room/outside sensors); Kidde's CO/CO2 history and
  water-leak event history aren't wired into this picker yet — same
  underlying endpoint would serve them, just needs the picker widened.
  Only covers the hot tier — once a month is archived, it drops out
  (see the retention entry above).

  **Intraday resolution (W-173, 2026-11-27):** the same route takes
  `bucket=5m|15m|1h|1d` (default `1d`, unchanged). The finer ones return
  min, average, max, count and the time of the max per bucket, aligned to
  `cabin.timezone` (named in the response), capped at the same 60 days.
  They need a signed-in session or an `observations_read` guest link;
  anonymous callers get 401 and demo links get day values. Any other
  value is a 400. Example, today's CO2 at 5 minutes:
  `GET /api/events/telemetry-history?deviceId=<id>&field=co2&days=1&bucket=5m`.

  **Why Grafana was dropped for this, not just fixed again (2026-08-25):**
  three real incidents in one evening — a datasource-provisioning crash-
  loop, a stale-panel-uid "no data" bug, and then a login wall blocking
  exactly the "screenshot this for the claim" use case — made clear
  Grafana wasn't the right fit for *this* need specifically: a document a
  person can pull up and export without debugging a separate service or
  logging in. The Grafana dashboard files themselves
  (`infra/grafana/provisioning/dashboards/sensors/cabin-telemetry.json`,
  uid `cabin-sensor-telemetry`) are untouched and still real/working —
  just no longer linked from the app. **Datasource UID caveat**, still
  relevant if anyone edits that dashboard directly: its panels'
  `datasource.uid` is hardcoded to this instance's real, already-
  provisioned `CabinDB` UID (`P1274E9D34A851028` on the primary M920q),
  not the human-readable `cabindb` — never add an explicit `uid:` to
  `datasources/timescale.yml` for a datasource that may already exist
  under an auto-generated UID (see "Adding an explicit datasource uid…"
  below).

---

## Device Lifecycle — Discovery, Import, Renaming, and Workflow Activation

*Added 2026-09-16, consolidated from the AI-assistant eval pipeline's
grading rubric rather than a new standalone doc — see
`docs/ai-assistant/rag/questions_manifest_r1.json`'s Q04-Q08/Q18. Every
claim below was checked against the real, current code
(`DeviceRegistry.java`, `PlatformImportController.java`,
`WorkflowRule.java`), not carried forward from the manifest's own
expected-answer text, some of which had gone stale against the code it
was originally written to describe (see the correction note under
Renaming below).*

**The five lifecycle states** (`DeviceLifecycleState`):
`CANDIDATE` (passively discovered, no decision made) → `AVAILABLE`
(explicitly accepted into scope, not yet configured) → `ASSIGNED`
(configured for active use) — plus two side states, `DEFERRED` (revisit
later) and `IGNORED` (deliberately excluded). Only `AVAILABLE`/`ASSIGNED`
count as in-scope; only `ASSIGNED` allows active use.

**Passive discovery (Zigbee2MQTT, Home Assistant, MQTT topics, Frigate
reconciliation) — `DeviceRegistry.registerCandidate()`.** An undecided
`CANDIDATE` from these sources is **deliberately not persisted** across a
restart. This is by design, not an oversight: these sources continuously
re-announce, so a still-undecided candidate simply reappears the next
time its integration republishes — nothing is permanently lost, it just
needs that source's next announce cycle (or a restart of that
integration) to resurface. Treat "my newly-discovered device vanished
after a restart, before I accepted it" as expected here, not a bug to
file.

**Platform imports (SmartThings/Ring via `PlatformImportController`,
D10) — a different, persistent path.** `GET /api/platform-import/
{platform}/proposals` is read-only (safe to poll as a health check — it
does not mutate state) and lists pending import candidates.
`POST /api/platform-import/{platform}/confirm` calls
`DeviceRegistry.registerPersistentCandidate()`, which **does** persist
through `DeviceLifecycleStore` — because platform imports have no
ongoing rediscovery loop of their own, an unaccepted confirmation would
otherwise silently vanish on the next deploy with no way to get it back.
Confirming an import moves it to a **durable `CANDIDATE`** — durable,
but not yet `AVAILABLE`/`ASSIGNED`. Its provenance is durable with it:
`importedFrom` (the platform), `originalId` (that platform's own id) and
`registeredAt` (when it was confirmed) ride the lifecycle record's
`extraAttributes`, shown in Device Manager's device detail as "Imported
from", and filterable with the toolbar's **Imported from** select (which
appears only while at least one imported device is listed). A further explicit
`applyLifecycleAction(ACCEPT)` moves it to `AVAILABLE`; assigning/
configuring it (Device Manager's Change tab) moves it to `ASSIGNED`.

**Correction, 2026-09-16:** the eval manifest's own expected answer for
this previously said durability "depends on CANDIDATE persistence being
implemented — a known WSJF item," treating it as an open gap. That's
stale — `registerPersistentCandidate()` already exists and is already
wired into `confirm()`. The manifest's grading criteria have been
updated to match; if you're reading an older cached copy of this claim
anywhere else, prefer this doc.

**Moving a Zigbee device to another adapter (#965).** When a known
`z2m-` ID switches from `mqtt` to a different adapter, the old bridge
may still list it. State and availability updates check the current
adapter under the device lock before writing. Rejected reports cannot
refresh last seen, record signal quality or publish telemetry or motion
edges. State probes check eligibility at queue and send time. A read
already sent cannot be recalled. Check the new source for fresh reports.
This guard leaves historical readings and same-adapter moves unchanged.

**Renaming a device.** A device's `deviceId` is its immutable canonical
identifier — it's what telemetry history, workflow trigger/action
references, and reporting relationships all key on, and renaming it
would silently orphan all of that. **You cannot rename `deviceId`, and
you don't need to**: what actually shows on screen is the separate
`name` field, editable via Device Manager's Change tab
(`DeviceRegistry.saveConfiguration(deviceId, name, enabled, ...)`) —
rename that instead. Separately, and easy to confuse with this: D13
added a narrower `display_label` on `device_reporting_relationship`
rows, which relabels one specific *reported measurement* on a device
(e.g. what a particular sensor field is called), not the device itself
— don't reach for it when a plain rename is what's needed.

**Creating a workflow does not grant it unsupervised physical
authority.** A `WorkflowRule` has an explicit `enabled` flag and a
`resetMode` (`AUTO_ON_CLEAR` | `MANUAL_ONLY`). Whether a workflow can
reopen the main water valve depends on its configuration, not on which
trigger it uses — **any** workflow's action list can include
`action_main_water_valve_open`, not only a freeze-risk-triggered one.
`RulesController.validateReopenGuard()` enforces the same
privileged-action boundary server-side regardless of which trigger led
to it: a `resetMode=MANUAL_ONLY` workflow will fire its notify/log
actions when triggered but will not automatically reopen the valve — a
human must clear the execution explicitly
(`POST /api/rules/executions/{id}/clear`). Don't answer "can a workflow
reopen the valve automatically" by describing only the freeze-risk
example; the guard, not the trigger type, is what actually decides this.

---

## Platform specs — every version we depend on

Config > Platform (admin only) lists everything versioned that the platform
is built from or runs on: the application releases, languages and base
images, backend (Maven), UI (npm) and discovery-service (pip) libraries, the
container services (PostgreSQL/TimescaleDB, Kafka, Mosquitto, Home
Assistant, Zigbee2MQTT, Node-RED, Frigate, Grafana, Ollama and the rest), and
the host software that is not pinned in Git. Source of truth:
`cabin-orchestration-platform/backend/src/main/resources/platform-specs.yaml`,
served by `GET /api/system/platform-info` as `specs`.

- **How firmly each one is fixed** (`track`): *pinned* is an exact version;
  *series* fixes only the major/minor, so patch releases arrive on their own;
  *floating* follows `latest` / `stable` / `main` (or an untagged base), so
  what runs depends on when it was last pulled; *unmanaged* is host software
  installed by hand. Floating and unmanaged entries are the maintenance
  list. The card counts them and flags each.
- **Running version:** where the backend can ask (Java, Spring Boot, the
  backend release, PostgreSQL + TimescaleDB, Home Assistant, Zigbee2MQTT,
  Ollama) the running version is shown next to what Git declares. A floating
  tag with no probe shows only the tag; to see what is actually running on
  the host, `docker image inspect <image> --format '{{.Created}}'` and the
  image's version label. The backend deliberately has no Docker socket, so it
  cannot list running containers.
- **Adding or changing a version** anywhere in `cabin-orchestration-platform/`
  or `family-hub/` means editing `platform-specs.yaml` in the same commit.
  `PlatformSpecsGuardTest` (no Docker needed) reads every compose `image:`,
  Dockerfile `FROM`, `pom.xml`, `package.json` / `package-lock.json` and
  `requirements*.txt` and fails the build when a pin is missing from the
  file, an entry no longer matches its source, an npm `locked` value differs
  from `package-lock.json`, or a `track` is wrong. Out of scope until it is
  deployed: `docs/ai-assistant/training` (the POC1 fine-tuning image).
- **Host software** (Ubuntu, Docker Engine, Compose, Tailscale, the Actions
  runner, Ansible) has no pin in Git, so its entry says so and carries the
  command that reports the real version.

## Rules & Alerts — Status Checks, the alert banner, and their lineage

*Added 2026-09-18, per explicit user directive: any attribute/UI element
that derives a component or drives a click-through belongs in the
ontology as a real class, with explicit source lineage and a named
click-through destination — documented here in prose, with
`docs/ontology.yaml` as the structured source of truth
(`ui_status_check_item`, `nav_alert_summary_banner`, `ui_rules_panel`,
`ui_device_manager_panel` — read those entries for the full
relationships/cardinality, not repeated verbatim here.)*

**What Status Checks actually is.** Not a new fact source — a client-side
merge of two independently-fetched, independently-real things:
`active_alert_condition` (device health — `MISSED_CHECKIN`/`DEVICE_ALARM`
only, from `ActiveAlertService.java`) and `automation_alert_see_think_act`
(automation-engine decisions — `AUTOMATION_ALERT`/`WORKFLOW_ACTION`/
`WORKFLOW_UNCONFIRMED` events, from `AutomationRuleService`/
`WorkflowRuleService`). `App.jsx`'s `mergeStatusCheckItems()` normalizes
both into one shape and sorts them (critical first, then recency) — this
function is the only place that merge happens; nothing server-side
combines these two sources.

**Where the count comes from, and why it used to be wrong.** The nav
banner at the top of every alertable panel (`AlertControls`) and the
Status Checks list itself (`StatusChecksCard`) both call
`mergeStatusCheckItems()` against the *same* two fetches — `activeAlerts`
(`useNavAlerts`, root `App()`) and `automationAlerts`
(`useAutomationAlerts`, also lifted to root `App()` as of 2026-09-18).
Before that lift, `useAutomationAlerts` was fetched only inside
`RulesPanel`'s own subtree, so the banner — rendered on Device Manager
and Monitoring too, not just Rules & Alerts — had no access to it and
silently undercounted. Found by direct user comparison of the two numbers
on screen, not by code review. If you're debugging a count that looks
wrong again, check first whether something introduced a *third* place
that fetches or filters these two sources independently — the fix here
was specifically to make that structurally impossible (one function, two
callers), not just to correct the number once.

**Where a click actually goes.** This is the ontology's `relates_to.ui_components`
field, but stated plainly here too: "Open device" (present when a source
row carries a `sourceDeviceId`) navigates to Device Manager with that
device pre-focused (`setPendingDeviceFocus` + `setActivePanel`), not a
bare tab switch. The nav banner navigates to Rules & Alerts
(`setActivePanel("RULES_ENGINE")`) on click, added 2026-09-18 — before
that it was a static, unclickable summary, which was itself a
user-reported gap ("the See/Think/Act 'Act' step needs a real path to
the mitigating screen").

**Where the history lives (W-64, 2026-10-12).** Status Checks is the
live, last-24-hours view; the reviewable record is Monitoring → Sensor
History → Alert History (`AlertHistoryLog`, `GET /api/alerts/history`).
It merges two homes at read time, nothing copied between them:
automation alerts stay in `cabin_event`; the `alert_history` table holds
what nothing else did — device-condition RAISED/RESOLVED (written by
`AlertTransitionRecorder`, ~every 60 s, because `ActiveAlertService` is
stateless on purpose) and every IGNORED / SNOOZED / UN_IGNORED /
SNOOZE_EXPIRED. `alert_acknowledgment` is still only "what is suppressed
right now"; it is not the history. Things worth knowing when debugging:

- **Device-condition history starts at first deploy.** Nothing recorded
  those before, so an empty week for a flaky sensor means "not logged yet",
  not "quiet".
- **RESOLVED is deliberately slow.** A condition must be gone for two
  consecutive cycles, and none are written for the first
  `cabin.alerts.history.startupGraceMillis` (3 min) after boot, so a
  backend restart (adapters repopulate `DeviceRegistry` afterwards) cannot
  invent a resolve/raise pair for every open alert. Turn the recorder off
  with `cabin.alerts.history.enabled=false`.
- **The route is signed-in only.** It lists door/motion times and who
  silenced what, so unlike the other GETs under `/api/alerts` it is not in
  `GoogleAuthInterceptor`'s open-read carve-out, a guest `alerts_read` link
  is refused, and demo tokens are DENY (`DemoAccessPolicy`).
- **"Open workflow" / "Open rule"** read `payload.ruleId`
  (`"WORKFLOW_" + workflowId`, or a built-in rule id); a
  `WORKFLOW_UNCONFIRMED_` alert is a failed command confirmation and links
  to its device only. They hand off through `pendingRulesFocus`, the twin
  of `pendingDeviceFocus`. When the target is not there (removed, another
  location, or the list did not load), the card says so and clears the
  request (W-64b).
- **Paging stops at the newest 500 entries** (`PER_SOURCE_CAP`). A page that
  crosses it is cut there, and an `offset` of 500 or more gets 400. Filter
  by `deviceId` to see further back. The table itself has no retention yet.
- **UN_IGNORED means something was silenced.** Clearing a key that has no
  acknowledgment succeeds and logs nothing.
- **IGNORED has no expiry.** Un-ignore now exists in the UI (Alert History →
  "Silenced right now"); before W-64 the only way back was the DELETE API.

**Noisy alerts (W-65).** `AlertFrequencyAnalyticsService` runs hourly
(`cabin.opportunities.alertNoise.cron`, `.enabled`, `.windowDays` 7,
`.minRaises` 5, `.minSilences` 3) and opens one `NOISY_ALERT` row in
Optimization Opportunities per device. It reads the W-64 log, so it cannot
flag anything the log has not seen; an admin's Acknowledge/Resolve is never
overwritten, and after a Resolve only newer events count. The advice is a
fixed table (`AlertRecommendations`), mirrored in prose in the user guide's
"An alert keeps firing" section that Ask can retrieve; change both together.

**Box layout is a real preference, not a fixed screenshot.** Card order
in the Rules & Alerts grid is drag-reordered and persisted
(`localStorage` key `order.rulesAlertsBoxes`, `useDraggableOrder` — same
mechanism as `FamilyHubPanel`'s "My Places"). Every card in that grid is
a fixed 460px tall, scrolling internally past that, specifically so
cards align at both top and bottom regardless of how much real content
each one has — a card's height is not a signal about how much content
exists behind it.

**Traceability for Ask/Tiny Helpdesk, stated honestly.** The ontology
entries above are the real, structured lineage a training/RAG corpus
would need to answer "what feeds Status Checks" or "where does the alert
banner take you" correctly. Writing them down does not by itself make
Ask retrieve any of this: `OntologyLookupService` only does reverse
id→display-name lookup (Opportunity Map lineage chips), not general Q&A,
and `TinyHelpdeskService`'s real retrieval is stopword-filtered keyword
scoring against `KnowledgeNode` rows / `context-fixtures-r2.json` (C1a,
which can also supply named sections of `docs/ai-assistant/user-guide/` and
`docs/ai-assistant/contributing.md` -- nothing else under `docs/`), not a
live reader of this file. Actually wiring this into what Ask can
answer needs the same corpus-doc + C1a-fixture path already used for
this file's own Device Lifecycle section above, or the graph-aware
retrieval work discussed (and explicitly not started) in the ontology
discussion artifact this session — noted here so this isn't mistaken for
already-working.

---

## Cameras (Frigate)

**Where the config lives, and how it changes.** The live file is
`/storage/services/frigate/config.yml` on the M920q. Its git copy is
`cabin-orchestration-platform/infra/production-stack/frigate/config.yml`.
`deploy-production-stack.yml` (validated, smoke-tested, rolled back on
failure) copies the git file over the live one **whenever a merge to
`main` touches that file, `production-stack/docker-compose.yml` or the
workflow itself, and on every manual run.** Change cameras by pull
request: a hand edit of the live file lasts only until the next such
deploy, then silently reverts. (This section used to say the file had
"zero git history" and should be edited by hand and copied over with
`scp`. That was true before the workflow existed, and it made the
2026-09-30 drift below easy to cause. Corrected 2026-10-03.)

If you must hand-edit the live file in an emergency, back it up first,
validate it, and open the pull request that brings git in line **the same
day**:

```bash
cp /storage/services/frigate/config.yml /storage/services/frigate/config.yml.bak-$(date +%Y%m%d-%H%M%S)
python3 -c "import yaml; yaml.safe_load(open('config.yml'))"   # validate before copying it over
```

Write the edited file locally and `scp` it over. Never build it inline
inside a quoted SSH command from Git Bash: the local shell expands
backticks and special characters first, which has corrupted this file once
already.

**Never put the camera password in the file.** Use the
`{FRIGATE_RTSP_PASSWORD}` placeholder (Frigate only expands environment
variables whose names start with `FRIGATE_`). A literal password in the
live file is invisible to the vault and to git, so a later rotation or
deploy breaks the camera with no warning. To compare credentials, compare
length or equality and never print the value (see [Secrets](#secrets) and
[Never diff secrets by raw value](#never-diff-secrets-by-raw-value-found-2026-08-03)).

**Where the camera credential lives, and how to align it.** The vault key
`vault_camera_password` (`ansible/group_vars/cabin/vault.yml`) feeds
`CAMERA_PASSWORD` in `infra/production-stack/.env` (a host-only file; the
deploy worktree's copy is a symlink) and in `infra/.env`, which the Frigate
service passes in as `FRIGATE_RTSP_PASSWORD`, which fills the
`{FRIGATE_RTSP_PASSWORD}` placeholder in `production-stack/frigate/config.yml`.
All of them must hold the same value, and the container must be *recreated*
(`docker compose -p cabin --env-file <stack .env> -f <stack compose> up -d
--no-deps frigate`) after the `.env` changes; a restart does not re-read it.
Check without displaying anything: compare the container's value with the
working one by equality, then run `ffprobe` from inside the container using
`${FRIGATE_RTSP_PASSWORD}` against the sub stream. A stream means the value is
right; `401 Unauthorized` means it is not. A human vault change goes through a
PR and must merge before the monthly `rotate-secrets` run, which re-templates
`.env` from the vault. Done once on 2026-10-10; the previous `.env` files are
backed up on the host in `~/camera-credential-align-20261010-012651/backup`.

**Current cameras (2026-10-03).**
- `cabin_outside_reolink` — the Reolink RLC-820A (the unit earlier
  configured as `front_door`), renamed in the live config on 2026-09-30.
  Native RTSP at `192.168.1.121`, reached through the M920q's Ethernet
  port `eno2`. 4K record stream, 640×480 detect stream. Continuous
  recording works, and object detection has been on since 2026-10-10
  (W-39; the state table below is the 2026-10-03 history).
- `driveway` — a Blink camera bridged via `blinkbridge` + `mediamtx`. No
  true continuous stream: it is only "live" when Blink's own cloud has
  already detected motion, so Frigate's detection is a second, finer pass
  on top of Blink's trigger, not a replacement for it.
- `home_aldrich_front` — the Home-location Blink camera, same relay
  pattern; `enabled: false` in the live config.

The Reolink and `driveway` physically cover the same front-door/driveway
area from different angles. The names describe available semantic slots,
not fixed device identities; one is expected to eventually relocate to
cover the building's rear.

**Resolved 2026-10-10 (W-39).** The table below describes 2026-10-03. Since
then the camera credential was aligned (vault, both `.env` files and the
running container; checked from inside the Frigate container, never
printed), `cabin_outside_reolink` was brought under git ([#127](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/127)) with
detection on and the same eight classes as the other cameras, the vault copy
merged ([#133](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/133)), and `home_aldrich_front` was re-enabled. Verified from
Frigate's API afterwards: the Reolink running detection (about 3.8 detection
fps while idle motion was present), AldrichFront enabled with detection on.
**Gotcha found doing it: the deploy copies the Frigate config but does not
restart Frigate.** `docker compose up -d` sees no change to a bind-mounted file,
so a config-only deploy does not take effect until `docker restart frigate`
(W-46). The Frigate UI's own detection toggle lasts only until a restart or a
container recreate; the merged config is what makes it permanent.

**State on 2026-10-03 (verified read-only against the live host).** Live
and git disagree. The Frigate config was edited by hand on 2026-09-30
02:46, with no pull request.

| Item | Live (M920q) | Git (`production-stack/frigate/config.yml`) |
|---|---|---|
| The Reolink | key `cabin_outside_reolink`, `192.168.1.121` | key `front_door`, `192.168.2.200` |
| Camera password | literal in both RTSP URLs, and different from `FRIGATE_RTSP_PASSWORD` | `{FRIGATE_RTSP_PASSWORD}` placeholder |
| Object detection (Frigate's effective config) | `detect.enabled` **False**, `objects.track` `['person']`; `detection_fps` 0.0 | `detect.enabled: true`, eight classes |
| `home_aldrich_front` | `enabled: false` | `enabled: true` |
| Person On Foot classification | lists `animal` and `car` as well | `person` only |
| Default route | `eno2` via `192.168.1.1` (metric 100) ahead of Wi-Fi (600) | not in git |

Working: `camera_fps` about 5 for `cabin_outside_reolink`, and recordings on
each day from 2026-09-29 to 2026-10-03. Tracked as W-39 to W-41 in
`docs/governance/backlog.md`. **Until W-39 landed (2026-10-10), do not merge
anything that touches `production-stack/frigate/config.yml` or
`production-stack/docker-compose.yml`.** The deploy would copy git's
`front_door` block over the live file and the camera would go dark again.
Its smoke test checks Frigate's availability topic, not each camera, so it
would pass.

[#97](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/97) (the motion
sensitivity tuning) was **closed unmerged on 2026-10-04**: it tunes a
`front_door` camera that no longer exists under that name and would have
overwritten the live file. Its three values (`frame_height: 160`,
`contour_area: 5`, `threshold: 22`) return in a fresh PR, re-keyed to
`cabin_outside_reolink`, only after W-39 merges and detection has run for 24
hours at default sensitivity (the W-5 baseline); the 24-hour after-measurement
is posted on that PR. The camera key `cabin_outside_reolink` is settled (it is
the key recordings have been filed under since 2026-09-30), and the W-39
config-sync PR carries it. The address `192.168.1.121` comes from the Starlink
router's DHCP; **a reservation for it is not known to exist**, so if the
camera's address changes Frigate loses it. Record how the address is kept
stable, or that it is not, as a known risk.

**A camera that is not delivering frames, or sits on another network**:
see [A camera on a different network than the M920q](#a-camera-on-a-different-network-than-the-m920q),
below.

Restart after any config change: `docker restart frigate`, then verify:
```bash
curl -s http://localhost:5000/api/config | python3 -c "import sys,json; print(list(json.load(sys.stdin)['cameras'].keys()))"
```

**There are two Frigate container definitions on this host — only one is
real.** Confirmed 2026-08-03 after an external review flagged an
apparent "config disagrees with git" drift. `docker-compose.yml`'s own
bundled `frigate:` service (container name `cabin-frigate`, config
`cabin-orchestration-platform/infra/frigate.yml`, git-tracked) exists in
this repo but has never actually been started (`docker inspect
cabin-frigate` shows `Status=created`, `RestartCount=0`) — it's inert,
using zero resources, but its config file is genuinely stale (still has
the pre-rename camera names/settings) and reads as a live source of
truth if you don't check container state first. **The container that
actually matters is `frigate`** (no `cabin-` prefix), managed outside
this repo by CabinAutomations, config at `/storage/services/frigate/config.yml`
per the section above — `cabin-backend`'s `FRIGATE_URL` defaults to
`http://frigate:5000`, which resolves to this one on the shared
`cabin_default` Docker network. When debugging a camera/Frigate issue,
always check `docker ps` for which container is actually running before
trusting any config file's contents. Not yet cleaned up (removing the
orphaned service from `docker-compose.yml` is a real infra edit,
flagged for the user to confirm rather than done unilaterally) — this
note exists so the next person doesn't lose time to the same confusion.

**Latest occurrence, 2026-10-10, and how to recognize it in two minutes
(W-50).** Symptom: the driveway (or AldrichFront) shows "offline" in Frigate
and its log fills with `404 Not Found` on `rtsp://mediamtx:8554/outdoor_4_-_dhee`
or `.../aldrichfront`. **That 404 alone proves nothing**: Blink cameras only
have a stream while a liveview session is open, so Frigate logs it every ten
seconds when idle and healthy. The real test is blinkbridge itself:
```bash
docker logs -t --tail 1 blinkbridge      # the timestamp of its last log line
docker top blinkbridge                   # python -m blinkbridge.main, state S, 0% CPU
```
A healthy blinkbridge logs a "motion poll" every 30 to 40 seconds. If the last
line is minutes or hours old while the container still says "Up" and the
process is alive (Docker's `RestartCount` stays 0), it has hung. On 2026-10-10
it went silent at 16:43 UTC, right after a Blink live-view teardown error
(`ConnectionResetError`, then "endpoint possibly down or throttled"), and stayed
silent for 36 hours until noticed. (August's `max_failures` give-up was
patched to back off and retry; this was a different hang, after a live-view
teardown.) `docker restart blinkbridge` fixed it again:
it re-authenticated within 5 seconds, and a short liveview then fed Frigate at
about 5 fps with detection running. Two things in its log look alarming but are
not the cause: `Could not extract events: An app update is required` is
blinkpy's retired `get_events` call (blinkpy issue #757), and the startup line
`Unexpected error: days=...; must have magnitude` appears on every start.
> **Superseded 2026-10-21:** the legacy bridge described in this and the next sections is replaced by the in-repo
> rewrite (see "blinkbridge rewrite" below and `docs/BLINKBRIDGE_INSTALL_GUIDE.md`). The log-silence diagnosis below
> applies only while the legacy image is still running.

**Prevention (staged, not installed):** `scripts/host/blinkbridge-watchdog`
restarts it after 10 minutes of log silence, run every 5 minutes by
`blinkbridge-watchdog.timer`. Install with sudo:
```bash
sudo install -m 755 scripts/host/blinkbridge-watchdog /usr/local/bin/blinkbridge-watchdog
sudo cp scripts/host/blinkbridge-watchdog.service scripts/host/blinkbridge-watchdog.timer /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now blinkbridge-watchdog.timer
```

**Blink camera (`driveway`) went dark for hours with no auto-recovery
— found and fixed 2026-08-03.** External review's "no camera-event
pipeline activity" finding traced to `docker exec frigate curl
localhost:5000/api/stats`: both cameras showed `camera_fps: 0.0` — no
incoming video at all, so zero detections were possible regardless of
anything downstream (MQTT, Kafka, Postgres were all healthy and
correctly wired the whole time). Two independent causes:
- `front_door` (Reolink, 192.168.2.200): `ffmpeg` logs showed `No route
  to host` — the existing, already-documented off-network issue above,
  unrelated to this incident. (Resolved 2026-09-29/30; see "A camera on a different network than the M920q", above.)
- `driveway` (Blink): `blinkbridge`'s logs showed a transient failure
  reaching Blink's own cloud API (`rest-e003.immedia-semi.com`, "Cannot
  connect to host") around 05:17 UTC that morning, after which
  `blinkbridge` logged `too many failures, disabling` and never
  retried — the container itself never crashed or restarted
  (`RestartCount=0`), it just gave up internally and sat idle for
  hours, so no restart policy would have caught it. `mediamtx` logs
  confirmed nothing was publishing to `rtsp://mediamtx:8554/outdoor_4_-_dhee`
  (Frigate's configured source for this camera) the whole time, hence
  its own repeating `404 Not Found` / `Unable to read frames` errors.
  **Fixed with `docker restart blinkbridge`** — re-authenticated with
  Blink immediately, stream resumed, Frigate's `camera_fps` went from
  `0.0` to `5.1` within seconds. **Not yet fixed**: `blinkbridge` has no
  self-healing behavior for this specific failure mode (an internal
  "give up" state that a container restart clears but nothing else
  does) — worth an Uptime Kuma check against `mediamtx`'s stream health
  or Frigate's own `camera_fps` so this doesn't require someone to
  notice "no events in days" before catching it next time.
  **Recurred 2026-08-06**: same symptom (user reported Blink motion not
  registering; `driveway camera_fps` was `0.0`, `blinkbridge` logs showed
  liveview requests hitting "unknown/disabled camera"), same fix
  (`docker restart blinkbridge` — recovered to `camera_fps: 4.59` within
  ~25s). `RestartCount=0` the whole time it was stuck, confirming again
  this is an internal give-up state, not a crash — no Docker restart
  policy will ever catch it. The Uptime Kuma monitor recommended above is
  still not confirmed to exist; this is now a repeat incident, not a
  one-off, so it's been promoted to the open punch list rather than left
  as a suggestion buried in this note.

  **Root cause fully diagnosed, same day, after it went dark a third time
  within hours of the restart above.** `blinkbridge` is a third-party tool
  (`github.com/roger-/blinkbridge`, cloned locally at
  `/storage/services/blinkbridge-src` on the M920q) whose own README
  already describes exactly the "poll and download the latest clip, ~30s
  lag by design" model — it was never trying to be truly live, and its own
  TODO list admits "Better error handling" is unfinished. The actual bug,
  read directly from `blinkbridge/main.py`: `config/config.json` sets
  `max_failures: 3`, `restart_delay_seconds: 60`. On the 3rd failure
  within that window, the code does `self.stream_servers.pop(camera_name)`
  and logs "too many failures, disabling" — **nothing in the codebase ever
  adds the camera back.** The only recovery path is a full container
  restart. Confirmed via full log review that Blink's own API throws
  intermittent, clearly transient errors (`"throttled"`,
  `"Cannot connect to host rest-e003.immedia-semi.com"`) every 15
  minutes to a few hours — normal flakiness for a free-tier cloud API, not
  evidence of a lapsed trial or account problem, since re-authentication
  and streaming both succeed cleanly every time it's restarted. Three
  transient blips in a row (not unusual against this API) is enough to
  kill the camera for good until a human notices.

  **The fix, in two parts, deliberately not conflated:**
  1. **Immediate**: patch `main.py` so hitting `max_failures` retries with
     backoff instead of permanently disabling — small, scoped change to
     code with direct git access, targets the actual bug (permanent
     give-up) rather than the symptom (camera dark).
  2. **Separate, bigger question, intentionally not bundled into the
     patch above**: whether to decouple reliable clip-recording from the
     RTSP-live-relay entirely, since the live relay (FFmpeg muxing,
     liveview session handoff) is where most of the remaining complexity
     and fragility lives, and "recording first" doesn't structurally
     require it. The user recalled agreeing to exactly this direction in
     an earlier session — **that decision was never written down anywhere
     in this repo** and had to be reconstructed from memory alone. See
     `CLAUDE.md`'s new "Decisions made where Claude can't commit" section
     for the process fix that's meant to prevent this specific failure
     mode from recurring.

  **Part 1 shipped and deployed 2026-08-06.** Patched
  `/storage/services/blinkbridge-src/blinkbridge/main.py`: hitting
  `max_failures` now backs off (capped at 15 minutes, doubling each
  additional failure) and keeps retrying, instead of
  `self.stream_servers.pop(camera_name)` with nothing that ever adds it
  back. Rebuilt (`docker build -t cabin-blinkbridge:new4
  /storage/services/blinkbridge-src`) and redeployed following this
  section's own documented rebuild procedure below (credentials pulled
  from the running container's own env via `docker inspect`, never
  printed). Confirmed the new image is what's actually running
  (`docker exec blinkbridge grep MAX_RESTART_BACKOFF
  /app/blinkbridge/main.py` found it) and that `driveway` is recording
  again (`camera_fps: 5.0`, `detection_fps: 5.0`, both healthy
  immediately after redeploy). Also committed locally within
  `blinkbridge-src`'s own git history for the first time — the
  2026-08-03 liveview feature below had been sitting as permanent
  uncommitted drift in that clone since it was built; both changes are
  now one real commit there instead of invisible working-tree state.
  **Not yet proven**: whether the backoff actually saves a real transient
  failure without human intervention — that only shows up the next time
  Blink's API hiccups, which the pre-patch logs show happens every
  15 minutes to a few hours. Watch for it, don't assume it from the
  rebuild alone.

  **Part 2 — the decouple-from-RTSP-relay question — is still open,**
  deliberately not bundled into this fix. See the note above.

### A camera on a different network than the M920q

*Added 2026-10-03 after the Reolink was reconnected. "Verified" means read
from the live host that day; everything else was reported by Nate. The
earlier plan for this (never run) is in closed PR [#105](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/105).*

**When this applies.** Frigate shows `camera_fps: 0.0` for a camera whose
address you believe is right; its log says `No route to host`;
`ip neigh show <ip>` says `INCOMPLETE`; a port scan shows ports
**filtered** (silently dropped), not refused. That pattern means "nothing
on this network answers at that address". It does not mean the camera is
off.

**What is true at this site**, so nobody re-derives it:
- **One Starlink router hosts two subnets.** Its 5 GHz band is
  `192.168.2.0/24`, where the M920q's Wi-Fi sits. Its 2.4 GHz band is
  `192.168.1.0/24`, where the camera, the fridge's Wi-Fi module, the Nest
  Connect and the Blink sync module sit, because older devices only speak
  2.4 GHz (root cause confirmed by Nate 2026-08-07; see the
  `camera_role_front_door` notes in `docs/ontology.yaml`). The two do not
  route to each other. A cable into the `192.168.1.0/24` side puts a host
  on the camera's subnet (verified: the M920q's `eno2` leased
  `192.168.1.155` from `192.168.1.1`, and the camera answers ARP on it).
- **A network name does not identify a network.** Names are reused at the
  cabin and at Home and appear on several bands, and the M920q's saved
  Wi-Fi entry shares a name with more than one access point. Identify a
  network by the gateway and subnet a device reports, or by the router's
  client list.
- **The M920q has one Wi-Fi radio, and it can hold one client connection**
  (verified, `iw list`: `#{ managed } <= 1` in every valid interface
  combination). Joining another Wi-Fi network means *leaving* its own, and
  with it the LAN, Tailscale and the internet. It also has one wired port,
  `eno2`, which is what made the 2026-09-29 fix possible.

**Step 0 — find the camera's real address and probe it. Changes nothing.**
1. Get the camera's current address from its own app (device settings,
   network information) or the router's client list. Frigate's address may
   be stale: git held `192.168.2.200` for weeks after the camera had moved.
2. On the M920q:
   ```bash
   ip route get <CAMERA_IP>
   ping -c3 -W2 <CAMERA_IP>
   nc -zv -w3 <CAMERA_IP> 554
   ip neigh show <CAMERA_IP>
   ```

| Result | Meaning | Next |
|---|---|---|
| Route leaves via the Wi-Fi gateway (`via 192.168.2.1`), ping lost, port 554 times out, ARP `INCOMPLETE` | The camera is on a network the M920q is not on | Choose a connection option below |
| Route is `dev <nic>` with no gateway; ping and 554 answer | The M920q is on the camera's network; the address, stream path or password in Frigate is wrong | Test the stream (step 3) |
| Ping answers, 554 refused | Camera reachable, RTSP off or on another port | Check the camera's own settings |

3. If 554 answers, test the stream from inside the Frigate container. The
   password expands there and is never printed. `ffprobe` is not on that
   container's `PATH`, so use the full path:
   ```bash
   docker exec frigate sh -c 'timeout 15 /usr/lib/ffmpeg/7.0/bin/ffprobe -v error \
     -rtsp_transport tcp -show_entries stream=codec_name,width,height -of default=nw=1 \
     "rtsp://admin:${FRIGATE_RTSP_PASSWORD}@<CAMERA_IP>:554/<STREAM_PATH>"'
   ```
   Stream paths vary by firmware: this camera answers at `Preview_01_sub`
   (sub) and `h264Preview_01_main` (main), where older config used
   `h264Preview_01_sub`. Try a wrong password once, never in a loop;
   repeated failures may lock a camera's account.

**Ways to connect the camera's network to the M920q, in the order to try them**

| # | Option | Needs | Notes |
|---|---|---|---|
| 1 | **Wire it.** A cable from the M920q's `eno2` to a port on the camera's LAN (the router, or a switch on it) | Someone on site | **Worked 2026-09-29.** Leaves the M920q's own Wi-Fi LAN untouched. Read "After connecting" before leaving: the new link adds a default route |
| 2 | Move the camera onto the M920q's network | The camera's own app, and someone able to reach it | Changes the camera's address: update Frigate by pull request |
| 3 | Route between the two subnets on the router | Router admin | The ontology's 2026-08-07 note suggested checking for an inter-band routing or "same network" toggle. Whether this router has one was never confirmed |
| 4 | A second Wi-Fi radio (USB adapter) | A purchase; Nate's decision | Lets the M920q hold two Wi-Fi networks. Not built |
| 5 | A temporary Wi-Fi join with `never-default` and a timed auto-revert | Nate at the keyboard (no passwordless `sudo`, so no agent session can run it) | Last resort. While joined the M920q is off its LAN, Tailscale and the internet, so ntfy leak and freeze alerts cannot send. A draft safety design (profile fallback, two transient systemd timers armed before the join, an optional dead-man reboot) is on the unmerged branch `claude-code/w15-front-door-starlink-plan`; it was never run |

**After connecting**
1. **Host.** `ip -br addr show eno2` shows a lease, and `ip route get <CAMERA_IP>`
   leaves through it. **A DHCP link adds its own default route.** On
   2026-10-03 `ip route get 1.1.1.1` left through `eno2` via `192.168.1.1`
   (metric 100), ahead of Wi-Fi (metric 600). Decide whether the camera
   LAN may carry general traffic; if not, set `ipv4.never-default yes` on
   that profile (W-40). **Ruled 2026-10-04 (Cowork): accept the current path and
   document it; decide `never-default` at the next site visit**, because
   changing routes remotely risks cutting the host off and this runbook
   requires Nate on site with the timed revert (Cloudflare Tunnel and
   Tailscale are both up on the current path). For that visit, a wired uplink
   is usually the better default: if the Starlink LAN is the same internet
   path, keep `eno2` as the default and retire the Wi-Fi default instead.
   Keep `connection.autoconnect yes` so the
   link survives a reboot. The `cabin-camera-share` profile still has its
   old name and a leftover `192.168.3.1/24` address from when it served
   DHCP as a shared link.
2. **Frigate, by pull request.** Use the `{FRIGATE_RTSP_PASSWORD}`
   placeholder. **Set `detect.enabled: true` explicitly and list the
   classes in `objects.track`.** Frigate 0.17 defaults detection off and
   tracks `person` only, so a camera block without them records but never
   detects. That is the 2026-09-30 state of `cabin_outside_reolink`
   (W-39).
3. **Platform.** Add a new camera key to `CAMERA_FEED_CONTINUOUS` in
   `ui/src/App.jsx` (W-41). The clip filename's location prefix is added
   in front of the camera key, so a key that already starts with `cabin_`
   produces `cabin_cabin_…`.
4. **Verify all three, not one.** `camera_fps` above zero in
   `/api/stats`; a recording segment in the last hour
   (`/api/<camera>/recordings/summary`); and a detection event, from
   someone walking in front of the camera, in Frigate **and** in
   `cabin_event`. On 2026-10-03 only the first two held.
5. **Record it:** this section, the camera role entry in
   `docs/ontology.yaml`, and the governance backlog.

**Home (satellite) cameras: not built.** What Home has today is a
collector (a spare Android phone under Termux, plus a Zigbee coordinator)
that publishes Zigbee telemetry (`home_z2m/...`) and network-scan results
to the M920q over MQTT; see [Home Location](#home-location--androidtermux-collector-bring-up).
It carries **no video**, and there is no Home Assistant at Home (D23,
ratified 2026-10-13: the M920q is the head). So a camera on Home's own LAN
reaches Frigate only if the M920q can route to Home's LAN, and nothing does
today. The Blink camera at Home works because Blink's cloud, not Home's
LAN, is the path. If a Reolink-class camera is added at Home, run Step 0
from the M920q first. If it is unreachable, the choices are a route into
Home's LAN (for example a Home device advertising the subnet over
Tailscale) or a small relay or Frigate instance at Home. **Neither is
built or evaluated**, and opening one needs a new decision, not this
runbook. Do not tell a household member this is supported.

**Who can do what.** Anyone can run Step 0, which is read-only. Cabling,
any change to the M920q's network, and a camera's own password are done by
the owner on site, not by an agent session; see [Secrets](#secrets).

### Real on-demand liveview for the Blink camera (built 2026-08-03)

**The bug this fixes**: `driveway`'s "live view" was never actually
live. `blinkbridge` only republishes Blink's motion-triggered clips on
a loop (see the Frigate config section above), so watching "live"
during the day could show a stale frame from hours-old nighttime
motion — reported directly by the user ("camera view is still
nighttime and it's daytime now, so it's not live") after the previous
incident's fix already had the camera streaming again.

**The fix**: an actual on-demand Blink liveview session, triggered only
while someone is watching (explicit decision — Blink battery cameras
aren't built for continuous streaming; see
`docs/ontology.yaml`'s `cabin_camera_live_view` entry for the full
write-up). Three pieces:

1. **`blinkbridge` itself** (source at `/storage/services/blinkbridge-src`
   on the M920q — **also zero git history**, same known gap as
   `frigate/config.yml`, backed up to a timestamped copy in the same
   directory before this session's edits). Added:
   - A small `aiohttp.web` control API (`POST /liveview/{camera}/start`
     and `/stop`, port `8811`, reachable only from other containers on
     `cabin_default`, no host port published) that opens a real
     `blinkpy` `BlinkLiveStream` session and relays it into the same
     `mediamtx` path Frigate already reads from — nothing downstream
     (Frigate config, cabin-backend) needed to change.
   - Automatic fallback: if Blink's own liveview server ends the
     session early (observed twice during testing — see the `blinkpy`
     bug below), or after a 5-minute hard cap if nothing calls `/stop`,
     the motion-clip loop resumes on its own. Before this, a camera
     stuck in a dead live session had no recovery path but a manual
     `/stop` call.
   - **Found and fixed a real bug in the third-party `blinkpy`
     library** while building this: its `BlinkLiveStream.recv()` reads
     protocol data with `StreamReader.read(n)`, which asyncio does
     **not** guarantee returns exactly `n` bytes — reliably killed
     every liveview session within ~5 seconds against the real camera
     ("Insufficient data for payload"). Confirmed present in both the
     installed version (0.25.7) and the latest on PyPI (0.25.9) at the
     time — upgrading would not have helped. Patched at runtime via
     `blinkbridge/patches.py` (`readexactly()` instead of `read()`,
     applied by monkey-patching the class at import time) rather than
     forking `blinkpy` — delete that file if a future `blinkpy` release
     fixes this upstream.
2. **`cabin-backend`**: `CameraMediaController` gained
   `POST /api/camera/{cameraName}/liveview/start|stop`, gated the same
   as the rest of `/api/camera/**`. Config-driven and camera-agnostic —
   `cabin.devices.cameras.blinkCameraMap` (`TECH_ID`-style
   `cabinName:blinkDeviceName` pairs, e.g. `driveway:Outdoor 4 - DHEE`)
   maps this platform's camera names to Blink's own device names. Any
   camera not in that map (the Reolink) gets a harmless no-op —
   correct, since it's already continuously live over native RTSP and
   has nothing to "start."
3. **`cabin-ui`**: `CameraEventsPanel`'s existing "Watch live" toggle
   now fires the start/stop calls via a `useEffect` keyed on
   `liveCamera` — switching cameras, clicking "Stop," or leaving the
   panel all correctly end the previous session through the same
   cleanup path, no special-casing needed per trigger.

**Verified against the real camera**, not just code review: a snapshot
pulled directly from Frigate mid-session showed genuine, current
daylight footage (sunlit trees, visible ground debris) — a stark
contrast from the stale nighttime IR frame every attempt showed before
the `blinkpy` patch.

> **Superseded 2026-10-21:** after cutover, rebuild with the compose override in `docs/BLINKBRIDGE_INSTALL_GUIDE.md`,
> not the hand-built `docker run` below (kept for the legacy image only).

**Rebuild/redeploy procedure** (for the next time `blinkbridge`
needs a code change):
```bash
# On the M920q, after editing /storage/services/blinkbridge-src/blinkbridge/*.py
cp -r /storage/services/blinkbridge-src /storage/services/blinkbridge-src.bak-$(date +%Y%m%d-%H%M%S)
docker build -t cabin-blinkbridge:new /storage/services/blinkbridge-src
PASS=$(docker inspect blinkbridge --format '{{range .Config.Env}}{{println .}}{{end}}' | grep ^BLINK_PASSWORD= | cut -d= -f2-)
docker stop blinkbridge && docker rm blinkbridge
docker run -d --name blinkbridge --network cabin_default --restart unless-stopped \
  -v /storage/services/blinkbridge:/config \
  -v /storage/cameras/blinkbridge:/working \
  -e BLINKBRIDGE_CONFIG=/config/config.json \
  -e BLINK_USERNAME=nhsmrekar@gmail.com \
  -e "BLINK_PASSWORD=$PASS" \
  cabin-blinkbridge:new
unset PASS
```
Never print `$PASS` — keep it inside the remote shell only. (This
project had a real incident where `docker inspect`'s full environment
output was dumped without filtering and printed a live password into a
session transcript — see the Secrets section's "never diff a secret by
raw value" note; the same discipline applies here.)

### AldrichFront push-notification bridge (built 2026-08-16, runbook added 2026-08-24)

**The problem this exists for**: Blink's own clip/motion API is a
confirmed dead end for `home_aldrich_front` specifically — live M920q
diagnostics (2026-08-16) showed it identical to the working `driveway`
camera on every attribute `blinkpy` exposes (subscription, sync-module
arm state, `motion_enabled`, sync availability), yet only `driveway` has
ever produced a clip through that API. Whatever differs lives entirely
in Blink's own backend, invisible to any client API — **arming/disarming
either camera does not change this** (confirmed by that same
comparison; don't re-guess this in a future session). The one channel
that reliably fires for real AldrichFront motion is the Blink phone
app's own push notification.

**As of 2026-09-05, the primary trigger path is a native HA automation,
not a phone-side app.** `cabin_security_publish_blink_motion`
(`infra/cabin-security/homeassistant/cabin_security.yaml`) watches the
HA Companion App's own Last Notification sensor for Blink's push and
publishes to `MqttBridgeService`'s `cabin/blink/motion` topic — see that
automation and `MqttBridgeService.handleBlinkMotionTopic`'s javadoc for
the full wiring. The original trigger here was MacroDroid, a
phone-side notification-listener automation — it was validated working,
but has since been uninstalled in favor of the native HA path below,
which needs no separate app on the phone. The webhook documented in this
section is kept only as a manual/fallback trigger (e.g. a direct curl to
force a liveview open) — `BlinkLiveviewService.start()`'s idempotency
means both paths calling it is harmless.

**Endpoint**: `POST /api/webhooks/blink-motion` on `cabin-backend`
(port 8090 on the M920q; deliberately outside `/api/camera/**`'s
Google-token gate, since an unattended phone automation has no user
session to present).

**Auth**: header `X-Blink-Motion-Api-Key: <secret>`. **The secret itself
is never written here or anywhere in git** — it lives only as
`BLINK_MOTION_WEBHOOK_API_KEY` in `cabin-backend`'s live container
environment on the M920q (confirmed present 2026-08-24, checked by
length only, never printed — same discipline as the Blink password
above). To find or rotate it: `docker exec cabin-backend printenv
BLINK_MOTION_WEBHOOK_API_KEY` on the M920q itself (never pipe this to a
file, a commit, or a chat transcript); to rotate, set a new value in
whatever this deployment's real env source is (see the Secrets section
above) and restart `cabin-backend`.

**Body**: `{"camera": "<key>"}` — the key must be one of
`BlinkLiveviewService.blinkCameraMap()`'s configured left-hand names
(the same `cabinName:blinkDeviceName` pairs `cabin.devices.cameras.
blinkCameraMap` already defines for the liveview feature above — for
AldrichFront specifically, whatever that map's real key is on this
deployment; check `docker exec cabin-backend printenv
CABIN_DEVICES_CAMERAS_BLINKCAMERAMAP` to confirm rather than assuming).

**Manual test** (run once before trusting a phone automation to call
this correctly):
```bash
curl -s -X POST http://cabin-hub:8090/api/webhooks/blink-motion \
  -H "X-Blink-Motion-Api-Key: <the real secret, typed by hand, never saved to a file>" \
  -H "Content-Type: application/json" \
  -d '{"camera": "aldrichfront"}'
```
**Expected response**: `{"ok": true, "camera": "aldrichfront"}` — this
starts a real Blink liveview session and relays it into the same
`mediamtx` path Frigate reads from, exactly like the human-facing
"Watch live" button above. The resulting activity then shows up in
Camera Events the same way any Blink motion does today (a `MOTION_ON`/
`MOTION_OFF` pair in the motion-only section, tap to try the recording).

**Failure cases**:
- `503` — `cabin.blinkMotionWebhook.apiKey` unset on this deployment
  (webhook not configured at all).
- `401` — missing or wrong `X-Blink-Motion-Api-Key`.
- `400` — missing/blank `camera`, or a `camera` value not present in
  `blinkCameraMap()`.
- `502` — blinkbridge itself rejected or timed out on the liveview
  start (transient Blink API issue, not this endpoint's fault).
- A rapid duplicate call (e.g. a flaky notification firing twice) is a
  harmless no-op — `BlinkLiveviewService.start()` extends an already-active
  session rather than starting a second one, by design.

**Verified end to end 2026-10-10.** With `home_aldrich_front` enabled in
Frigate, `POST liveview/AldrichFront/start` through blinkbridge published the
`aldrichfront` path to mediamtx and Frigate read it at about 5 fps within 40
seconds; `.../stop` ended the session. Between sessions the path has no stream,
so Frigate shows `camera_fps` 0 for it by design (the same as `driveway`).
Detection only has something to work on while a liveview is open, which the
push-notification automation below starts on real Blink motion.

**Known limitation, not yet built**: nothing today tracks whether the
`cabin_security_publish_blink_motion` HA automation is actually still
firing on a live schedule — it can silently stop working after an
Android/HA Companion App update with no visible signal anywhere in this
app (the same class of risk that applied to the MacroDroid trigger it
replaced). A "last successful call" timestamp plus a stale-heartbeat
indicator is a real, scoped follow-up (see this session's plan file,
Item 3) — not built as of this entry.

---

### blinkbridge rewrite (built 2026-10-21, not yet deployed)

The third-party bridge hung silently three times (08-03, 08-06, 10-10) and again 2026-10-20 (ffmpeg `Broken pipe`,
then blinkpy "possibly down or throttled", then 30+ hours with no log line and `RestartCount 0`). It was replaced by an
in-repo rewrite at `cabin-orchestration-platform/infra/blinkbridge/` (infra convention: next to `production-stack`,
own Dockerfile and tests, built by hand on the host).

Design: per-camera state machine (idle, starting, live, backoff); every Blink and ffmpeg call has a timeout; ffmpeg is
terminated, killed and reaped on every exit path; teardown steps are isolated so one error cannot stop the loop;
exponential backoff with jitter; a throttle signal pauses all Blink calls for 5 to 30 minutes; a status line containing
"motion poll" is logged at least every 35 s; `GET :8811/healthz` returns 503 when the loop is stale (2 min) or no Blink
poll succeeded for 30 min; a Docker HEALTHCHECK uses it; a watchdog thread exits the process if the loop dies for 10 min.
Tests (fake blinkpy and ffmpeg) run in `.github/workflows/blinkbridge-tooling.yml`.

Camera set (added 2026-10-31): Blink can answer a poll with fewer cameras (blinkpy `homescreen possibly down or throttled`),
which silently dropped the driveway from 2026-10-28 until a restart. The bridge now knows the expected set (the
`cameras.enabled` list, else every camera seen at login), logs `camera set shrank: <name> missing`, re-discovers with a fresh
login (backoff 60 s to 10 min, deferred while a camera is live), and `/healthz` shows `expected`, `live`, `missing` and fails
(503) when a configured camera has been missing over 15 minutes, so Docker and the host watchdog restart it. A camera
permanently removed from the Blink account: put it in `cameras.disabled`.

Motion signal (verified 2026-10-31): the bridge polls blinkpy `motion_detected`, which is derived from cloud clips and is
structurally False for cameras without clips (AldrichFront); `get_events` is retired. So `motion_liveview_enabled` cannot fire
for AldrichFront, in the legacy bridge or this one. The real trigger is the push path: Blink app notification on the S23 ->
HA Companion -> `cabin/blink/motion` -> cabin-backend -> bridge `/liveview/<camera>/start`. `/healthz` now reports
`last_liveview_request_age_s` per camera: if it never moves after real motion, the break is upstream of the bridge (check the
S23 notification access and the HA automation), not in the bridge.

Activity detector (added 2026-10-31, after Blink alerted on a real AldrichFront walk the bridge never saw): every poll the bridge
diffs each camera's whole homescreen record (volatile fields such as signal and battery excluded), logs
`camera record changed {...}` with exactly which keys moved, and treats a change in `cameras.motion_signal_keys` (default
`thumbnail`, `last_record`, `video`) as activity: it starts a liveview for cameras in `motion_liveview_enabled`. The keys
Blink really updates for this camera are not known yet. After cutover, walk past AldrichFront and read
`docker logs blinkbridge | grep "record changed"` and `curl http://<blinkbridge ip>:8811/debug/cameras` (redacted); then set
`motion_signal_keys` to what moved. `/healthz` shows `last_activity` per camera (age and source).

How it self-heals: a failed liveview (Blink ended it, `Broken pipe`, stalled ffmpeg, open timeout) is torn down and
retried by the camera's own backoff (5 s doubling to 5 min, jittered); a Blink throttle pauses every Blink call for
5 to 30 min; an expired token triggers a fresh login. Diagnose: `docker ps` shows `(healthy)`/`(unhealthy)`;
`docker logs -t --tail 20 blinkbridge` should show `motion poll ok` every 30 to 40 s; `docker exec blinkbridge wget -qO-
http://127.0.0.1:8811/healthz` gives loop age, last good poll age and per-camera state. Install, cutover and rollback:
[`BLINKBRIDGE_INSTALL_GUIDE.md`](BLINKBRIDGE_INSTALL_GUIDE.md) and
[`BLINKBRIDGE_CUTOVER_RUNBOOK.md`](BLINKBRIDGE_CUTOVER_RUNBOOK.md). Support steps:
[`BLINKBRIDGE_SUPPORT_GUIDE.md`](BLINKBRIDGE_SUPPORT_GUIDE.md). `scripts/host/blinkbridge-watchdog` now also restarts on
Docker `unhealthy`. The legacy source under `/storage/services/blinkbridge-src` stays until a quiet week after cutover.

## Overnight Camera Alerts (Node-RED)

**Status 2026-10-12 (read-only checks).** Two reasons this flow could not have
alerted recently: (1) it fires on Frigate *detection* events, and the Reolink had
object detection off from 2026-09-30 until 2026-10-10 (W-39); (2) it also needs
`cabin/security/armed_away` ON and `cabin/presence/nate` not_home, and
`armed_away` was OFF. This flow is separate from the backend's own push: the
backend publishes to ntfy only when `CABIN_ALERT_NTFY_TOPIC` is set, and it is
blank on the M920q, so CRITICAL events from the backend (leak, smoke, alarm, the
UI's "Notify me" workflows) never reach a phone (W-51).

A dedicated Node-RED tab ("Camera Overnight Alerts") pushes a real
notification via [ntfy.sh](https://ntfy.sh) when Frigate detects an
alert-tier object while the cabin is armed-away and no one's present.
Gated on the same MQTT-published state (`cabin/security/armed_away`,
`cabin/presence/nate`) the existing intrusion-alarm flow already tracks,
subscribed independently rather than sharing Node-RED flow-context
directly (flow context is tab-scoped by default; MQTT pub/sub is the
intended decoupling point).

**Editing this flow**: prefer Node-RED's Admin API (`POST`/`PUT
/flow/:id` at `http://localhost:1880`) over hand-editing
`/storage/services/nodered/flows.json` directly — the file gets
overwritten by the running editor's own autosave, and if anyone is
actively editing a different tab in the Node-RED UI at the time, a raw
file edit risks losing their in-progress work.

**Known timing gotcha**: immediately after a fresh deploy via the Admin
API, retained MQTT state may not be delivered to a brand-new
subscription's local flow-context yet — a detection tested within the
first second or two of deploy can be incorrectly gated out. This
self-resolves within about a minute as the existing WiFi-presence
automation (`cabin_security_presence.yaml`) republishes state every 60s
regardless. Not a broken subscription — confirmed via direct testing that
a fresh (non-retained) publish is received correctly immediately.

**Real bug found and fixed, 2026-08-07 — this "known gap" note
undersold what was actually wrong.** Both Node-RED `mqtt in` nodes
gating on armed state (`armed-in` on the intrusion-alarm tab,
`cam-alert-armed-in` on Camera Overnight Alerts) were subscribed to
`cabin/security/node_red_armed` — a topic HA's own `cabin_security.yaml`
package has **never published to**. The real, live-published topic is
`cabin/security/armed_away` (see `packages/cabin_security.yaml`'s
`cabin_security_publish_arm_state` automation, `retain: true`, fires on
every toggle of `input_boolean.cabin_security_armed_away` and again on
every HA restart). This wasn't "no ongoing publisher, relying on a
one-off manual value" — it was two topics that were never the same
string, so toggling the real HA arm/disarm switch never reached either
Node-RED flow at all, ever. Fixed by repointing both `mqtt in` nodes to
`cabin/security/armed_away` (Node-RED Admin API,
`POST /flows` with `Node-RED-Deployment-Type: full`, both nodes' topic
field changed, nothing else touched). Verified: both nodes' `topic`
field confirmed correct via a fresh `GET /flows` after deploy, and a
live retained value (`OFF`) confirmed present on the corrected topic —
MQTT delivers retained messages to a new subscription immediately, so
no separate fresh-publish test was needed to prove propagation.

No additional heartbeat/polling was added for the armed-state topic
itself — unlike `cabin/presence/nate` (which has a genuine 60s
`scan_interval` from `cabin_security_presence.yaml`'s WiFi-detection
sensor), armed-state only republishes on toggle and on HA startup. That
remains sufficient self-healing for a boolean that changes rarely and is
now correctly retained on the topic both consumers actually read — a
broker restart without persistence would still need the startup-republish
automation to run once, same as before, just now on the topic that
matters.

---

## Node-RED editor/admin authentication (found unset 2026-08-24, fix runbook)

**The problem**: live diagnostics on the M920q found `adminAuth` and
`httpNodeAuth` both commented out in `/storage/services/nodered/settings.js`
— Node-RED's editor and admin API run with **zero authentication**, and
Node-RED sends no `Content-Security-Policy`/`X-Frame-Options` headers
either. Anyone who can reach `cabin-hub:1880` (directly, or by clicking
through the resident-facing app's Rules & Alerts embed and accepting
Chrome's Local Network Access prompt — see `USER_GUIDE.md`'s matching
FAQ entry) gets a fully unauthenticated, *editable* Node-RED admin panel.
Confirmed zero `http in` nodes exist in the live flow (`flows.json`), so
enabling `httpNodeAuth` alongside `adminAuth` carries no risk of breaking
an existing unauthenticated webhook-style flow — both are safe to enable
together.

**The fix — known recovery pattern via Ansible, matching this project's
existing secrets discipline** (`ansible/roles/nodered_auth/`,
`ansible/playbooks/enable-nodered-auth.yml`):

1. Choose credentials and add them to the vault:
   ```bash
   cd ansible
   ansible-vault edit group_vars/cabin/vault.yml --vault-password-file ~/.ansible_vault_pass
   # add:
   #   vault_nodered_admin_username: "..."
   #   vault_nodered_admin_password: "..."
   ```
2. Run the playbook:
   ```bash
   ansible-playbook -i inventory.ini playbooks/enable-nodered-auth.yml \
     --limit cabin --vault-password-file ~/.ansible_vault_pass
   ```
   **Running this directly on the M920q** (not from a separate control
   machine)? Add `-c local -e ansible_become=false` — self-targeting via
   its own Tailscale hostname hits the same hairpin-routing limitation
   documented in this file's Secrets section above.

   This backs up `settings.js` (timestamped, never overwritten), computes
   the bcrypt hash via Ansible's `password_hash` filter (needs `passlib`
   on the control node), replaces the commented `adminAuth`/`httpNodeAuth`
   blocks with real ones, restarts `nodered`, waits for its port to come
   back, and fails loudly (via an `assert`) if `GET /flows` doesn't come
   back `401` — it does not report success on a guess.
3. Recovery if something goes wrong: the timestamped backup at
   `/storage/services/nodered/settings.js.bak-<timestamp>` is the
   original, unmodified file — copy it back over `settings.js` and
   `docker restart nodered` to fully revert.

**Verified live on the M920q, 2026-08-24** — real end-to-end run (via SSH,
`-c local` workaround for the hairpin issue above): vault populated,
playbook applied both blocks, restarted `nodered`, `GET /flows` returned
`401`. One real gotcha worth recording precisely: `GET /` (the editor's
root URL) correctly stays `200` even with `adminAuth` fully enabled —
that's Node-RED's own by-design behavior (the static editor shell loads
without auth; its own JS then hits `/flows`/`/nodes`/etc., which *do*
require auth, and that's where a real user actually hits the login wall).
Don't mistake a `200` at `/` for the fix not having worked — check
`/flows` (or any other Admin API path) instead, exactly what the
playbook's own assertion now checks after an earlier version of it
wrongly checked `/`.

**Known limitation, not an oversight**: the playbook is written for
*first-time* enablement — it matches the commented-out stock example
block specifically. If you later rotate the password, re-running the
playbook won't find that pattern anymore (the block is already
uncommented) and will silently no-op. Until real in-place rotation
support is built, rotating this credential means: back up `settings.js`
by hand, generate a new hash (`docker exec -i nodered node-red admin
hash-pw`, piping the new password to it — see Node-RED's own
[security docs](https://nodered.org/docs/security.html) for the exact
command), edit the already-uncommented block's `username`/`password`
fields directly, restart `nodered`, and update the vault to match so it
stays the source of truth for the *current* live value.

**Manual apply, if you're not running this through Ansible**: the same
steps the playbook automates — back up `settings.js`, generate a bcrypt
hash via `docker exec -i nodered node-red admin hash-pw` (reads the
password from stdin), replace the two commented blocks with real
uncommented ones using that hash, `docker restart nodered`, then verify
`curl -I http://localhost:1880/flows` returns `401` — **not** `curl
http://localhost:1880/`, which stays `200` by design even when
`adminAuth` is fully working (see the verified-live note above).

---

## Node-RED sign-in with Google

Replaces the editor's username and password with the owner's Google sign-in
(`ansible/roles/nodered_google_auth`). Only the addresses in `nodered_google_admin_emails`
(`ansible/group_vars/cabin/vars.yml`) are admitted, each with full permission. Not yet run on a host.

Setup, once:

1. In Google Cloud Console, open the web OAuth client the apps already use and add the authorized redirect
   URI `https://nates-little-m920q.tailb20f8b.ts.net/auth/strategy/callback`.
2. The vault needs `vault_google_client_secret` (that client's secret). The playbook stops before changing
   anything if it is empty.
3. On the M920q, from `ansible/`:
   ```bash
   ansible-playbook -i inventory.ini playbooks/enable-nodered-google-auth.yml \
     --limit cabin -c local -e ansible_become=false --vault-password-file ~/.ansible_vault_pass
   ```

The playbook installs `passport-google-oauth20` (needs npm registry access), writes `google-auth.js` and
`google-auth.json` (the secret, mode 0600) beside `settings.js`, backs up `settings.js`, appends one marked
block and restarts Node-RED, which pauses flows for a few seconds. If Node-RED does not come back offering
Google sign-in, the block is removed and Node-RED restarted with the earlier sign-in. The playbook refuses
to start unless a sign-in already works. If the Google files or package go missing later, Node-RED still
starts, keeps the earlier sign-in and logs "Google sign-in is unavailable"; with no earlier sign-in, nobody
can sign in.

Undo: the same command with `-e nodered_google_auth_state=absent`. The username and password below then
apply again. `httpNodeAuth` is not changed either way.

Sign in with **Open ↗** on Rules & Alerts, which opens the editor in its own tab, over Tailscale. Google
does not run inside the embedded panel, and the panel may still ask to sign in because the browser can keep
its storage separate from the tab. A sign-in lasts seven days (Node-RED's default).

If Google refuses with `redirect_uri_mismatch`, the URI in step 1 differs from `nodered_public_url`. If the
page returns to the sign-in button, the account is not listed.

---

## Grafana — Off-Tailscale Access via Cloudflare + Google OAuth

**UPDATE 2026-08-08: the embedded panel's white-screen is NOT fixable
by more cabin/Grafana config — it's Google's own iframe policy.**
Direct header checks against `grafana.unicornpingpong.com` confirm
Grafana itself sends no `X-Frame-Options`/CSP frame-blocking headers,
and the 2026-08-07 `GF_SECURITY_COOKIE_SAMESITE=none` fix is genuinely
live on the container. But: (1) a session cookie issued *before* that
config change keeps its old `SameSite=Lax` attribute until the user
actually re-authenticates — changing the server setting doesn't
retroactively rewrite cookies already sitting in the browser; (2) when
the iframe's Grafana session is invalid for that reason (or any reason)
and needs a fresh login, it has to redirect through Google's OAuth
sign-in page — and Google's sign-in pages refuse to render inside any
iframe at all, by design, for anti-clickjacking reasons Grafana has no
control over. Net effect: this embed can only ever work by reusing an
already-valid Grafana session established in a real top-level tab; it
can never complete a first-time or expired login on its own, and no
further server-side config change will alter that. **Concrete fix for
the user right now**: open `grafana.unicornpingpong.com` directly (not
inside cabin-ui), sign out and back in with Google there to get a fresh
`SameSite=None` cookie, then reload cabin-ui's Monitoring panel. Fixed
the embed's own hint text (App.jsx) to say this instead of the
previous, incorrect "may prompt inside the frame on first load" claim.

**UPDATE 2026-08-07: Google OAuth login is now confirmed actually
working** — `docker logs cabin-grafana` shows a real, current,
successfully authenticated session for `nhsmrekar@gmail.com` from a real
external IP against the public URL, checked live via SSH (Tailscale SSH
access to the M920q became available this session). This directly
contradicts the "Current real state" 403 diagnosis below, which was
accurate as of 2026-08-04 and is not accurate as of 2026-08-07. Root
cause of the change not investigated — worth confirming next session
whether something else fixed it incidentally, or whether the original
403 was intermittent/account-state-dependent. See
`docs/ontology.yaml`'s `cabin_grafana_public_access` entry for the full
correction, including two other real things found live in the same
check: an intermittent session-token-rotation bug (`error="[session.
token.rotate] token needs to be rotated"`, looping in the logs) and — at
the time of checking — no dashboards were actually provisioned into the
running container yet.

**Status as of 2026-08-04, end of session: all infrastructure is
deployed, but neither of the two intended access gates is confirmed
working — Grafana's password login was deliberately disabled as a
result. See "Current real state" below before touching this again.**
(Superseded in part by the 2026-08-07 update above — Google OAuth does
work now.) Grafana was Tailscale-only by design,
alongside HA/Node-RED/Zigbee2MQTT (see "Public vs. private surface, by
design" at the top of this doc) — this is a deliberate, one-off
exception for Grafana specifically, made after the redirect-bug fix
above prompted the user to ask for real off-Tailscale reachability, not
just a working Tailscale link. **Node-RED, Frigate's admin UI, HA, and
Zigbee2MQTT are unchanged** — still Tailscale-only, still not exposed
through the tunnel.

**Design**: Grafana gets its own HTTPS hostname
(`grafana.unicornpingpong.com`) through the existing Cloudflare Tunnel
(`cloudflared` and `cabin-grafana` already share the `infra_default`
Docker network, so the tunnel routes straight to
`http://cabin-grafana:3000` internally — no host port involved), gated
by a Cloudflare Access policy at the edge (email-based One-Time PIN,
**not** Google — see below for why), then Grafana's own login requires
Google OAuth using the **same** Google Cloud OAuth client
family-hub/cabin-ui already use (`GOOGLE_CLIENT_ID`), not a second
registered app. Explicit user requirement: "I don't want to oauth
twice." Realistic version of that: one OAuth *client* to manage (done),
not literal zero-click SSO across apps (Grafana's OAuth is its own
server-side redirect — not something this setup collapses into cabin-
ui's session). Cloudflare Access uses email OTP rather than its own
Google sign-in specifically so the *Google* OAuth prompt only ever
happens once, at Grafana's own login — stacking two separate Google
sign-in prompts (Access, then Grafana) would have been a real "OAuth
twice" in the way the user meant it, even though technically
same-account, different mechanism.

### What's done (code side)

- `ansible/group_vars/cabin/vars.yml` / `roles/secrets/templates/env.j2`
  / `.env.m920q.example`: new `GOOGLE_CLIENT_SECRET` — a **real** secret
  (unlike `GOOGLE_CLIENT_ID`, which is safe client-side by design),
  needed because Grafana's OAuth is a server-side authorization-code
  flow. Empty by default; Grafana's Google auth block stays inert
  (falls back to its own admin/password login) until this is set.
- `docker-compose.m920q.yml`'s `cabin-grafana` service: `GF_AUTH_GOOGLE_*`
  block (enabled, reuses `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`,
  `GF_AUTH_GOOGLE_ALLOWED_EMAILS` reuses `ADMIN_EMAILS`), and
  `GF_SERVER_ROOT_URL` updated to `https://grafana.unicornpingpong.com/grafana`
  (was the Tailscale IP — see the redirect-bug entry above).
- `cabin-ui`'s `VITE_CABIN_GRAFANA_URL` build arg updated to match, so
  the embedded dashboard panel and the "Grafana" quick-link both point
  at the new hostname.
- **Not yet verified**: `GF_AUTH_GOOGLE_ALLOWED_EMAILS` is a real
  Grafana setting in reasonably recent releases, but this hasn't been
  confirmed against whatever `grafana/grafana:latest` resolves to at
  actual deploy time. Confirm on first real login (step 6 below) that
  an email *not* in `ADMIN_EMAILS` is genuinely refused, not just
  untested.

### Current real state (end of session, 2026-08-04)

All the infrastructure setup described above was actually completed
this session — Cloudflare Tunnel token rotated (multiple times; see
the dedicated Cloudflare Tunnel setup lesson below), `GOOGLE_CLIENT_SECRET`
retrieved and added to the vault, redirect URI added in Google Cloud
Console, Cloudflare Tunnel Public Hostname added
(`grafana.unicornpingpong.com` → `http://cabin-grafana:3000`), and a
Cloudflare Access Application + Policy created (Allow, Emails matching
`ADMIN_EMAILS`, One-Time PIN). **Despite all of that being in place,
neither access gate is confirmed actually working:**

- **Cloudflare Access is not gating the hostname.** A fresh,
  cookie-free request to `https://grafana.unicornpingpong.com/grafana/login`
  returns Grafana's own login page directly (`200`, real Grafana HTML)
  with no Access challenge at all — confirmed at the very end of the
  session. It briefly *appeared* to be enforcing earlier (an in-browser
  test showed a challenge), but the last direct verification says
  otherwise. Not yet root-caused — possible leads for next time: the
  Application's domain-match config, whether the Application needs an
  explicit "publish" step beyond "saved," or a Cloudflare-side
  propagation delay that a longer wait would resolve (unlike everything
  else in this saga, this one hasn't been given a clean multi-minute
  settle-and-retest).
- **Grafana's own Google OAuth login fails with a Google-side 403**
  ("We're sorry, but you do not have access to this page. That's all
  we know.") for `nhsmrekar@gmail.com` — the same account that already
  works fine for cabin-ui/family-hub through the same OAuth client.
  Ruled out, confirmed NOT the cause: the account is listed as a Test
  user on the OAuth consent screen; the Google People API is enabled
  on the project; the outgoing authorization request itself
  (`client_id`, `redirect_uri`, `scope`, PKCE params) is correctly
  formed and matches what's registered. Root cause not found. One
  untested lead: this request uses `access_type=offline` (requesting a
  refresh token) with `prompt=consent`, a meaningfully different
  request shape than cabin-ui's implicit-flow `openid email` scopes —
  worth checking whether offline/refresh-token access has a stricter
  or different requirement for Testing-mode apps that hasn't been hit
  by the simpler flow.

**Because neither gate is confirmed working, Grafana's password login
was deliberately disabled** (`GF_AUTH_DISABLE_LOGIN_FORM: "true"` in
`docker-compose.m920q.yml`, commit `6794ae0`) rather than leave a
guessable admin password reachable from the open internet overnight.
Confirmed via `curl`: password login now returns `400
auth.client.notConfigured`. **This means nobody — including the
admin — can currently log into Grafana at all**, by any method, until
one of the two gates above is fixed. `hub`/`cabin`/`api` are
unaffected; this only touches Grafana.

**Next session, in order:**
1. Give the Cloudflare Access question a real multi-minute settle
   period and retest with a fresh, cookie-free `curl` (or private
   browser window) before assuming it's still broken — this specific
   check was never given the "wait and retry" treatment everything
   else in this session's Cloudflare work needed.
2. If Access still isn't gating after that, re-check the Application's
   exact domain-match configuration in Zero Trust → Access →
   Applications.
3. Separately, investigate the Google 403 — the `access_type=offline`
   lead above is the most promising untried thread. Chrome/Firefox
   DevTools' Network tab on the actual failed request may show a more
   specific error than the generic page does.
4. Once **at least one** gate is confirmed genuinely working, decide
   whether to re-enable `GF_AUTH_DISABLE_LOGIN_FORM` as a fallback or
   leave it off now that a real gate exists — don't re-enable it
   reflexively without that decision.

---

## MQTT WebSocket listener (cabin-ui's Live MQTT tile)

**Added 2026-08-08.** cabin-ui's Monitoring panel has always had a "Live
MQTT" tile pointed at `LOCATIONS.cabin.wsBase`
(`ws://100.77.44.113:9001`), and always shown "No live messages" — not
a bug in that URL, there was simply no WebSocket listener on mosquitto
at all. Confirmed directly: `mosquitto.conf` only had `listener 1883`
(raw MQTT), and nothing was listening on port 9001 anywhere on the
M920q (`ss -tln`, empty).

**Fixed on the M920q's pre-existing stack, not this repo** — mosquitto
here is managed by `/storage/containers/compose/cabin/docker-compose.yml`
(the same "M920q docker-compose.yml, currently local-only" flagged as a
Phase 1 blocker in `ROADMAP.md` — still not pushed to CabinAutomations,
still a real gap, this fix lives on top of that same gap):

1. `/storage/services/mosquitto/config/mosquitto.conf` — appended a
   second listener:
   ```
   listener 9001
   protocol websockets
   ```
   (backed up first: `mosquitto.conf.bak-<timestamp>` in the same dir).
2. `docker-compose.yml`'s `mosquitto` service — the config change alone
   wasn't enough; mosquitto bound port 9001 *inside* the container
   (confirmed in its logs: "Websockets support available" / "Opening
   ipv4 listen socket on port 9001") but nothing published it to the
   host — `docker port mosquitto` only showed `1883`. Added `- "9001:9001"`
   to that service's `ports:` list (backed up first, same convention),
   then `docker compose up -d mosquitto` to recreate the container with
   the new port binding — a plain `docker restart` would not have picked
   this up, since port publishing is set at container-creation time.

**Verified working, not just deployed**: a real WebSocket handshake
against `http://100.77.44.113:9001` (curl, `Upgrade: websocket`,
`Sec-WebSocket-Protocol: mqtt`) returns `HTTP/1.1 101 Switching
Protocols` with `Sec-WebSocket-Protocol: mqtt` echoed back — a genuine
MQTT-over-WebSocket connection, not just an open port. All existing MQTT
clients (`cabin-orchestrator`, `z2m-adapter`, `nodered-cabin-security`)
reconnected cleanly after the container recreate; `cabin-backend`'s
`/actuator/health` stayed `UP` throughout.

**Not yet verified**: that cabin-ui's actual `useMqttTelemetry` hook
renders real live messages end-to-end in a browser once connected — the
transport now works, but the tile's own message-handling code hasn't
been exercised against a real live connection since this fix (it was
never reachable before, so it's realistically untested code, not just
unverified today).

### Live MQTT tile blocked as mixed content on the public site — browser error silenced, real fix deferred (found 2026-09-13, correctly NOT fully fixed same day)

Answers the "not yet verified" gap directly above: the reason it was
never verified is that it never actually worked for a real visitor.
Reported live by Nate via a real browser console check (Chrome's mixed-
content advisory), reproduced directly rather than assumed: `useMqttTelemetry`
opens `new WebSocket(wsBase)` against the raw URL from the 2026-08-08
work above — `ws://100.77.44.113:9001`, a plain, unencrypted connection
to mosquitto's Tailscale-IP WS listener. That was fine for a
Tailscale-only app, but cabin-ui is now served publicly over HTTPS via
Cloudflare Tunnel (`cabin.unicornpingpong.com`) — browsers hard-block a
`ws://` connection from an `https://` page as mixed content, no
exception for being on the same tailnet. The tile has silently shown
"No live messages" for every visitor to the public site since it went
public, not a new regression.

**First attempt (PR #58) was wrong and is superseded, not a working fix
— caught before it went live, not after.** Added an nginx `/mqtt-ws`
location proxying to mosquitto's WS port via the M920q's LAN IP
(`192.168.2.46:9001`), reasoning it was the same cross-project-network
workaround `HA_URL: http://192.168.2.46:8123` already uses. Two things
wrong with that, found immediately while verifying it live: (1) it
doesn't even work — `docker exec cabin-ui curl .../mqtt-ws` returns a
plain `502 Bad Gateway`; the LAN IP isn't reachable from `cabin-ui`'s
own container the way it is from `cabin-backend` (which is *also*
directly attached to `cabin_default`, mosquitto's own network — the
real reason that one resolves `mosquitto` by hostname at all, not a
LAN-IP fallback). (2) Far more importantly: re-reading
`docker-compose.m920q.yml`'s own comment on `VITE_CABIN_WS_BASE`
surfaced a **prior, deliberate decision** this fix would have reversed
without anyone noticing: *"Left Tailscale-only deliberately: raw MQTT
pub/sub (device control channel, not just viewing)... a meaningfully
different risk than the read-only status/link-out this round is
actually about."* Mosquitto runs `allow_anonymous true` with no topic
ACLs — a raw WebSocket connection to it isn't a scoped telemetry feed,
it's a full MQTT client connection, able to *publish* to any topic
(including device command topics — `main_water_valve/set`, lock
control, etc.), not just subscribe. The follow-up fix (attaching
`cabin-ui` to `cabin_default` and proxying straight to `mosquitto:9001`
by hostname) would have made that unauthenticated control channel
reachable from the public internet, reversing that decision silently.
Caught and stopped before merging anything that would have actually
worked that way.

**Current state, left as-is deliberately**: the mixed-content *browser
error* is gone (PATCH `/api/locations/cabin {"wsBase":
"wss://cabin.unicornpingpong.com/mqtt-ws"}` applied, PR #58's inert
`/mqtt-ws` nginx block still returns 502) — the tile still shows no
data for public visitors, same as it always has, just failing quietly
instead of loudly. This is the safer state to sit in, not a regression:
nothing is more exposed than before.

**Real fix, decided but deliberately deferred to a fresh, reviewed
PR — not built same-session as a live incident follow-up:** replace the
tile's direct broker connection with a real, read-only, sanitized
relay served *from cabin-backend* (most likely Server-Sent Events over
the existing `/api/` path — no new Docker networking, no new nginx
proxy, reuses the exact mediation pattern every other endpoint in this
app already follows; a raw WebSocket handler is the alternative but adds
more moving parts for a one-directional need). Never proxies to
mosquitto directly; only relays already-classified `CabinEvent`s (same
shape `/api/events` already returns), gated the same way D14 gates
`/api/events`'s bare collection today so this doesn't quietly reopen
that boundary. Logged as **Proposed D20** in the shared ontology
decisions artifact with three concrete implementation options — Nate's
own call, applying Occam's razor: this is real new backend surface
touching a security boundary, not an urgent fix, and deserves a normal
review cycle rather than being rushed at the tail end of tonight's
Zigbee incident.

### `temp_outside_lowest` briefly shows UNKNOWN/"—" in Monitoring right after a restart — expected, not a bug (clarified 2026-09-13)

Reported directly by Nate mid-incident: Monitoring's KPI tile showed
this device as unavailable (state `UNKNOWN`, value `—`) while its
Devices list entry looked fine. Checked live rather than assumed either
way: `cabin_event` shows this device reporting on its own real, roughly
hourly cadence throughout the night, including three genuine live
reports *after* the Zigbee fix landed (06:27, 06:46, 06:52 UTC) — the
pipeline is working correctly for it. The Monitoring tile's empty
reading is simply `DeviceRegistry`'s in-memory state, wiped clean by
the *next* restart minutes later (`PR #57`'s deploy, ~06:53 UTC) — this
device just hadn't had its next natural check-in yet by the time it was
looked at. Devices list looked fine because it draws on durable state
(lifecycle/config/last-known-good), not the same live in-memory
snapshot. Tonight's several rapid redeploys made this unusually visible
for a device with a naturally slow (hourly-ish, `expectedCheckinMinutes:
1560` battery grace window) reporting cadence — under normal single-
restart operation this same brief gap would still occur but go
unnoticed. Self-resolves on its own next report; no fix needed, no code
changed.

---

## Home Location — Android/Termux Collector Bring-Up

**Decision, 2026-10-01: the M920q is the head for both locations.** Home
Assistant runs only on the M920q; Home is a collector (Termux Zigbee2MQTT
under `home_z2m/...`, plus the phone-side network-scan agent), reporting
over MQTT/Tailscale. There is **no Home Assistant at Home**, so
`HOME_HA_URL`/`HOME_HA_TOKEN`/`vault_home_ha_token` stay blank and
`HOME_HA_DEPLOYED=false` on purpose (renamed from `HOME_HUB_DEPLOYED`, W-60; the old name is still read for one release) — despite the name, that flag only
means "a separate HA instance exists at Home for cabin-backend to call,"
not "Home is live." `HaTokenHomeHealthIndicator` reports `OUT_OF_SERVICE`
for it by design, and the rotation preflight allows the blank because the
live value is blank too. A Home HA gets stood up only if a Home-only
integration ever needs one; then: token in the vault (hash-verified, same
method as `989fb07`), `HOME_HA_URL` as a Tailscale IP (Termux/MagicDNS
gotcha below), `HOME_HA_DEPLOYED=true`.

*Home is a second physical property, distinct from Cabin. Per `ROADMAP.md`'s
Phase 8 (Accessible Hardware Program), Home is designed as a lightweight
**collector**, not a second full stack: whatever runs there (currently a
spare Android phone under Termux, running Zigbee2MQTT) collects device
telemetry and ships it to the M920q as the one shared "main brain." It does
NOT run its own Postgres/Kafka/cabin-backend, and it does NOT need its own
Home Assistant instance for the Zigbee path specifically — only MQTT
telemetry needs to reach the M920q. A never-deployed full-stack
overlay once existed at `cabin-orchestration-platform/locations/home/`; it
predated the Phase 8 lightweight-collector correction and was removed in
W-59 (D23).*

**Status as of 2026-09-10**: a real bench POC (SMLIGHT SLZB-MR5U coordinator
+ Termux on a Sony Xperia) passed — Zigbee2MQTT formed a real Zigbee network
over a plain TCP socket to the coordinator. Full replayable command log at
[`docs/RUNLOG_2026-09-10_home-collector-mr5u-termux.md`](RUNLOG_2026-09-10_home-collector-mr5u-termux.md).
Three reusable gotchas from that bring-up, worth checking first on any
future device before re-debugging them from scratch:

1. **Termux's auto-selected apt mirror can silently serve corrupted large
   packages** — looks exactly like a slow/hung download, isn't. `apt`
   prints `Ign:` (hash-sum mismatch) lines rather than a loud error.
   **Fix, do this first on any fresh Termux install, before the first
   `pkg install`:**
   ```bash
   echo "deb https://packages.termux.dev/apt/termux-main stable main" > \
     $PREFIX/etc/apt/sources.list
   apt clean && pkg update -y
   ```
2. **TypeScript 7's native compiler has no `android` build target at all**
   (confirmed via `npm view @typescript/typescript-android-arm64` —
   returns nothing; the package's own `optionalDependencies` list every
   other OS/arch combination except Android). **Never `git clone` +
   `npm run build` a TypeScript project like Zigbee2MQTT on Termux** —
   `npm install zigbee2mqtt` instead, which pulls the already-published,
   pre-built JS and sidesteps the gap entirely.
3. **Zigbee2MQTT's own `cli.js` silently redirects all config to `~/.z2m/`**,
   not the installed package's bundled `data/` folder:
   ```js
   process.env.ZIGBEE2MQTT_DATA = process.env.ZIGBEE2MQTT_DATA || path.join(process.env.HOME, ".z2m");
   ```
   Always edit `~/.z2m/configuration.yaml` directly — an edit to
   `node_modules/zigbee2mqtt/data/configuration.yaml` is silently written
   correctly and never once read.

**Resolved 2026-09-11**: Zigbee2MQTT's MQTT traffic reaches the M920q via
Tailscale, confirmed end-to-end (client log shows `Connected to MQTT
server`; independently confirmed on the M920q itself via `mosquitto_sub`
receiving the real `zigbee2mqtt/bridge/state` message). **One real
gotcha**: use the M920q's numeric Tailscale IP (`100.77.44.113`) for
`mqtt.server`, not the `cabin-hub` MagicDNS hostname — Termux's own
resolver doesn't pick up Tailscale's MagicDNS names even while actively
connected and routing (`ping cabin-hub` fails, `ping 100.77.44.113`
succeeds with a real tailnet TTL). Full detail in
`docs/RUNLOG_2026-09-10_home-collector-mr5u-termux.md`'s Step 5.

**Found and fixed same day (2026-09-11), before any real Home device was
paired through it**: reaching the M920q's broker wasn't the whole story.
Zigbee2MQTT defaults its MQTT `base_topic` to `zigbee2mqtt` — the exact
same topic cabin's real 13-device bridge already publishes under, on the
same broker. Left as-is, the two bridges would have fought over retained
topics (`zigbee2mqtt/bridge/state`, `bridge/devices`), and
`Zigbee2MqttAdapter.java` had no way to know which mesh a device came
from at all — it hardcoded one topic prefix and tagged every device
`location: cabin` (its own class comment already flagged this: "extend
if home-hub gets a coordinator").

**Fix, two parts:**
1. **Termux side (operational, not code)** — give Home's Z2M instance its
   own base topic, distinct from cabin's. Edit `~/.z2m/configuration.yaml`
   (not the package's bundled `data/` copy — see gotcha #3 above):
   ```yaml
   mqtt:
     base_topic: home_z2m
   ```
   Restart Z2M after the edit. This alone makes the two bridges fully
   independent topic trees on the shared broker — no code change required
   for the collision itself.
2. **Backend** — `Zigbee2MqttAdapter` now reads a configurable, ordered
   list of bridges instead of one hardcoded prefix/location:
   `cabin.zigbee.topicPrefixes` / `cabin.zigbee.locations` (comma-separated,
   matched by index; env vars `CABIN_ZIGBEE_TOPIC_PREFIXES` /
   `CABIN_ZIGBEE_LOCATIONS`). Defaults to the single cabin bridge that's
   run since 2026-07-25, so nothing changes until Home is actually added:
   ```
   CABIN_ZIGBEE_TOPIC_PREFIXES=zigbee2mqtt,home_z2m
   CABIN_ZIGBEE_LOCATIONS=cabin,home
   ```
   Each bridge gets its own `knownFriendlyNames` scope (a friendly name
   reused across both meshes can't cross-contaminate device state) and
   cabin's devices keep their original unqualified `z2m-<friendlyName>`
   ids — every already-persisted cabin device id depends on that staying
   unchanged. Home's (or any other new location's) devices get
   `z2m-<location>-<friendlyName>` instead. Zigbee pairing
   (`permit_join`) now broadcasts to every configured bridge rather than
   targeting one — safe, since a Zigbee join is RF-proximity bound, so
   opening pairing on a coordinator the new device can't physically reach
   is a no-op there, not a wrong-mesh pairing risk.

**Two things checked and confirmed NOT to need changes**, worth recording
so they aren't re-investigated later: `DeviceRegistry.seedDefaults()`
never seeds Zigbee devices at all (its own comment: "Zigbee devices
auto-registered by Zigbee2MqttAdapter... Seeds here are non-Zigbee cabin
devices only") — both meshes are purely live-discovered via
`bridge/devices`, so there's no hardcoded cabin-only seed list to touch.
And Mosquitto (`infra/mosquitto.conf`) has `allow_anonymous true` on both
listeners with no `acl_file` at all — already fully open, consistent with
this project's existing security posture (Tailscale is the boundary, not
per-topic broker ACLs — see REPLICATION.md §7), not a new gap introduced
by adding a second bridge.

**Not done in this pass, deliberately**: no ontology.yaml entity for the
Home bridge itself. This file's ontology models real physical *devices*
(`zigbee_motion_entry`, `zigbee_leak_mech_room`, etc.), not bridge
infrastructure — there's no existing "Zigbee bridge" entity class to
extend, and inventing one before any real Home device is paired would be
documenting something speculative rather than real. Once Home's actual
Zigbee devices are paired, add each one following the exact
`zigbee_motion_entry`-style entity template and REPLICATION.md §6's
onboarding checklist (ontology entity before configuration,
`migration_status: complete` only after a live-device test) — same
process already used for every cabin device, nothing new invented for
Home.

Code: `Zigbee2MqttAdapter.java`, `Zigbee2MqttAdapterTest.java` (new
`secondBridgeKeepsHomeDevicesSeparateFromCabinEvenWithAClashingFriendlyName`
test), `application.yml`.

**Home network scan agent, added 2026-09-11** — closes the gap the
Zigbee bridge work above surfaced immediately: Home had a real Add flow
for Zigbee (pairing) but nothing for anything else, because
`HomeAssistantDiscoveryService`'s passive 60s-poll discovery — the thing
that makes Cabin's Candidates list rich — only works because Cabin has
its own real Home Assistant instance to poll. Home doesn't (deliberate,
Phase 8), so nothing was ever going to arrive that way, and "Register
manually" requires already knowing an HA entity ID / RTSP URL / MQTT
topic, which isn't a substitute for actual discovery.

**Hard constraint that shaped the whole design**: `cabin-backend` runs on
the M920q, physically at the *cabin*. mDNS (the discovery protocol
behind finding devices on a LAN) is link-local multicast — it cannot
cross Tailscale to reach Home's physical network. A scanner built inside
`cabin-backend` would only ever see the cabin's own network, never
Home's, no matter how it's implemented. The only thing that actually
sits on Home's LAN is the Termux phone (same one running Zigbee2MQTT) —
so the scan has to run there, with results relayed back over MQTT, same
shape as every other push-style integration this project already has
(Kidde's CO alarm, Blink's motion push).

**What shipped**:
1. `cabin-orchestration-platform/home-collector/network-scan-agent/` —
   new standalone Node.js script (`mqtt` + `multicast-dns`, both pure JS,
   no native compile step — same reasoning as picking `npm install
   zigbee2mqtt` over the git-clone-and-build path during the original
   Termux bring-up). Subscribes to `home/network-scan/request`, browses a
   curated list of common smart-home mDNS service types (Chromecast,
   HomeKit, AirPlay, Hue, Matter, ESPHome, printers, NAS/SMB, generic
   HTTP, ...) for the requested window, and publishes each device found
   to `home/network-scan/results`. Deployed and run the same way as
   Zigbee2MQTT (`setsid env ... nohup node agent.js >> ~/network-scan-agent.log 2>&1 &`).
2. `MqttBridgeService.java` — new `requestNetworkScan()` (publishes the
   request) and `handleNetworkScanResult()` (turns each result into a
   `location: home` candidate via the same `registerCandidate()` every
   other discovery path already uses — repeat scans refresh rather than
   duplicate, for free).
3. `POST /api/devices/network-scan` (`DeviceController.java`) — same
   shape as `permit-join`.
4. `App.jsx` — new `NetworkScanFlow` component, a near-exact copy of
   `ZigbeePairingFlow` (254s countdown, poll for new devices), plus a
   fourth "Scan for devices" option next to Zigbee/Manual/Import in the
   Add flow. Also fixed the Add screen's Zigbee copy while touching this
   area — it hardcoded "the cabin hub's Zigbee coordinator," stale
   wording from before Home had its own bridge; now says "this location's
   Zigbee coordinator."

**Live-verified end to end, 2026-09-12** — real devices on Home's actual
WiFi (`Unicorn Ping-Pong`), not a fixture: `netscan-lg_webos_tv_oled42c5pua`,
`netscan-brother_hl_l2480dw`, `netscan-slzb_mr5u`, `netscan-myrouter`,
`netscan-retropie`, `netscan-oled42c5pua`, all correctly tagged
`location: home` and visible via `GET /api/devices/candidates`.

**Two real bugs found and fixed during that verification, both worth
knowing before touching this again:**

1. **Wrong outgoing interface on any multi-homed host.** Both the Home
   phone and (separately, confirmed on this Windows dev machine on the
   same LAN) a completely different device got zero mDNS responses at
   first, despite the query clearly being sent. Root cause: both hosts
   also run Tailscale, and the OS's default outgoing interface for a
   multicast destination isn't guaranteed to be the real WiFi adapter —
   it can go out the Tailscale virtual interface instead, where it
   reaches nothing. Fixed by explicitly detecting and binding to the
   real LAN interface (`pickLanInterface()` in `agent.js`, skips
   Tailscale's 100.64.0.0/10 CGNAT range).
2. **`multicast-dns`'s own `interface` option breaks receiving if used
   alone.** The library uses `opts.interface` for two different things:
   which interface to join the multicast group on (correct, what we
   want), and — unless overridden — the socket's own bind address too.
   Binding the receiving socket to one specific unicast address instead
   of the wildcard silently breaks multicast reception on this network
   stack (confirmed: zero `'response'` events fired at all with
   `opts.interface` alone, despite the interface being correctly picked).
   Fixed by also passing `bind: '0.0.0.0'`, which the library's own code
   prioritizes over `opts.interface` for the bind call specifically.

**A third finding that isn't a code bug — it's a real Android platform
constraint, and it's the one that actually matters operationally:**
Android suppresses incoming WiFi multicast traffic in Doze mode (screen
off/idle) unless an app holds a `WifiManager.MulticastLock` — something
Termux has no standard way to acquire (`termux-wifi-connectioninfo`,
`-enable`, `-scaninfo` are Termux:API's only WiFi commands; no
multicast-lock equivalent exists). Confirmed directly: a scan with the
phone locked found nothing; the identical scan seconds later with the
phone merely unlocked (screen on) found all 6 devices immediately.
`agent.js` calls `termux-wake-lock` around each scan as a cheap attempt
at a workaround — **confirmed NOT sufficient by itself** (tested with
the screen off: still zero devices, even with the wake lock held) — kept
in anyway since it's harmless and may help on other Android versions,
but don't rely on it. **The phone's screen must be unlocked/on for the
duration of a scan until this is solved properly** — the real fix would
be a small companion Android app (or Termux:Tasker-style integration)
that holds an actual multicast lock via Android's own API, which is out
of scope for this pass.

Code: `home-collector/network-scan-agent/agent.js` + `package.json`,
`MqttBridgeService.java` (+ `MqttBridgeServiceTest.java`),
`DeviceController.java` (+ `DeviceControllerTest.java` constructor
update), `App.jsx`.

**The real reason none of this was visible in the app yet, found the same
night** — `VITE_HOME_API_BASE` (added above) was necessary but not
sufficient. `App.jsx`'s `useHubLocations()` fetches `GET /api/locations`
(the real `hub_location` Postgres table) on every page load and
**mutates the module-level `LOCATIONS` object at runtime**
(`Object.assign(LOCATIONS, mergeHubLocations(LOCATIONS, list))`), and
`mergeHubLocations()` prefers the database's own `apiBase` over whatever
the build baked in. The `home` row had never been touched since it was
first seeded (`createdAt === updatedAt`) and still held the placeholder
`http://home-hub:8080` — silently overwriting the correct build-time
value seconds after every page load, regardless of how many times the
frontend was rebuilt or how thoroughly the browser cache was cleared.
`cabin`'s row had already been fixed once, the same way, back on
2026-08-08 (see `AddPlaceForm`'s own field list comment referencing "the
live hub_locations URL fix used 2026-08-08") — the precedent was already
in the codebase, just not connected to this incident until found live.

**Fixed** with `PATCH /api/locations/home` (`{"apiBase":
"https://api.unicornpingpong.com"}`), the same documented endpoint
`AddPlaceForm`/cabin's own prior fix already uses — not a code change,
a one-time data fix. Live-verified afterward: all 20 Home devices (14
seeded placeholders + 6 real network-scan candidates) render correctly
in Device Manager for the first time.

**Also explains a second symptom that looked unrelated at first**:
viewing "Home" made *both* the Cabin and Home cards on My Places show
0 — `refreshDevices()` only fetches Cabin's devices when
`activeLocation` is "cabin" or "both" (see that function's own comment,
"Fetch from cabin hub always; also fetch home hub when viewing home or
both"), so viewing Home alone never fetches Cabin at all; when Home's
fetch hit the dead placeholder URL, the shared `devices` array ended up
completely empty, zeroing out both cards' derived counts, not just
Home's.

**Left alone, deliberately**: `home`'s other `hub_locations` columns
(`wsBase`, `grafanaUrl`, `noderedUrl`, `haUrl`, `frigateUrl`) still hold
placeholders — correctly, since Home genuinely has none of those yet.
Only `apiBase` was real to fix.

**Worth remembering for any future location-config change**: this
project now has *two* places a location's connection info can live —
the frontend build args (`VITE_*_API_BASE` etc., fixed at image-build
time) and the `hub_location` database row (fetched and merged at
runtime, taking priority). Changing only one is not enough; check both.

### Reviving the Home Zigbee collector (W-82 runbook, Termux interim, 2026-10-16)

Home's Zigbee2MQTT was last seen running in `~/z2m.log` on 2026-09-11 (the log
ends 17:35 with `Not connected to MQTT server`); the phone left the tailnet on
2026-09-19, `home_z2m/bridge/state` stayed `offline`, and nothing noticed for
four weeks (W-57 adds the alarm; W-82 moves the collector to an always-on
host, after which this section is replaced).
Every command below was run on 2026-10-16 from `ilikethelights` with the phone
(G3223, Android 8.0) on USB; nothing here is a guess.

**Preconditions, check in this order** (`SSH="ssh -i $HOME/.ssh/mr5u_termux_ed25519 -p 8022 u0_a220@192.168.1.127"`;
if SSH is refused run `sshd` in Termux, or `adb` to open Termux):

1. `$SSH 'grep -A3 "^mqtt:" ~/.z2m/configuration.yaml'` must show
   `base_topic: home_z2m` (any other value overwrites the cabin bridge's
   retained state) and `server: mqtt://100.77.44.113:1883` (numeric; MagicDNS
   does not resolve in Termux). `serial:` must be `tcp://192.168.1.142:6638`.
2. `$SSH '(echo > /dev/tcp/192.168.1.142/6638 && echo OPEN)'` (the SLZB-MR5U).
3. `$SSH '(timeout 5 bash -c "echo > /dev/tcp/100.77.44.113/1883" && echo OPEN)'`.
   "No route to host" means Tailscale is not connected on the phone: open the
   Tailscale app (`tailscale status` on any peer shows `g3223 ... offline`).
4. Battery optimization: `adb shell dumpsys deviceidle whitelist | grep -E "tailscale|termux"`
   must list **both** `com.termux` and `com.tailscale.ipn`. On 2026-10-16 only
   Termux was exempt; Tailscale was not, the likely reason it dropped.

**Start command** (installed copy is `~/z2m-run/node_modules/zigbee2mqtt`,
v2.14.1; the log is `~/z2m.log`; keep the wake lock or Android will doze it):

```bash
termux-wake-lock; cd ~/z2m-run/node_modules/zigbee2mqtt && Z2M_ONBOARD_NO_SERVER=true ZIGBEE2MQTT_DATA=$HOME/.z2m setsid nohup node index.js > ~/z2m.log 2>&1 < /dev/null &
```

**Run it under the supervisor, not bare.** Found the same afternoon: two minutes
after the first bare start, `MQTT error: read ECONNABORTED` and `Port Error: read
ECONNABORTED` hit the MQTT and MR5U sockets at the same instant (the phone's
network blipped), Z2M exited (`restart=false, code=2`) and stayed down, so
`home_z2m/bridge/state` went `offline` before anyone paired anything. The loop in
[`home-collector/z2m-supervise.sh`](../cabin-orchestration-platform/home-collector/z2m-supervise.sh)
holds the wake lock, runs the command above, and restarts Z2M 15 s after any exit
(its log: `~/z2m-supervisor.log`). Install: `scp -P 8022 -i ~/.ssh/mr5u_termux_ed25519 z2m-supervise.sh u0_a220@192.168.1.127:`
then `$SSH 'chmod +x ~/z2m-supervise.sh; setsid nohup ~/z2m-supervise.sh > /dev/null 2>&1 < /dev/null &'`.

Success is these lines in `~/z2m.log`: `zigbee-herdsman started (resumed)`,
`Connected to MQTT server`, `Zigbee2MQTT started!`. Independent check on the
M920q: `mosquitto_sub -h localhost -p 1883 -t home_z2m/bridge/state -C 1`
must print `{"state":"online"}`. Not yet in place: `~/.termux/boot` (no
Termux:Boot installed), so a phone reboot or Android killing Termux still needs
the supervisor started by hand; W-82 removes that by moving the collector to an
always-on host.

**Backend must subscribe to Home.** Two variables, both unset in the live
`.env` on 2026-10-16 (so the compose defaults `zigbee2mqtt` / `cabin` applied
and Home's bridge was never listened to):
`CABIN_ZIGBEE_TOPIC_PREFIXES=zigbee2mqtt,home_z2m` and
`CABIN_ZIGBEE_LOCATIONS=cabin,home`. Read what the running backend uses with
`docker exec cabin-backend printenv CABIN_ZIGBEE_TOPIC_PREFIXES CABIN_ZIGBEE_LOCATIONS`;
after a restart the log line `Zigbee2MQTT adapter connected to ... (2 bridge(s)`
confirms it. The live file is `~/FaceoftheCabin-deploy/.../infra/.env`, a
symlink to `~/FaceoftheCabin/.../infra/.env`. A restart must keep the running
image tag (`docker inspect cabin-backend --format '{{.Config.Image}}'`), or
compose falls back to `cabin-backend:latest`. **Done 2026-10-16 17:00 CDT** (Nate approved): both
lines appended to the live `.env`, then `IMAGE_TAG=f81147f docker compose -f docker-compose.yml -f docker-compose.m920q.yml up -d cabin-backend`
(the deploy workflow's own form); `/actuator/health` UP in about 10 s and the log
read `2 bridge(s): [zigbee2mqtt=cabin, home_z2m=home]`. Undo: delete the two
lines and repeat the `up -d`.

**Pairing payloads, read from Z2M 2.14.1's `dist/extension/bridge.js`**
(`permitJoin`): it requires `time`, ignores `value`. The adapter's open
payload `{"value":true,"time":254}` is accepted. Its close payload
`{"value":false}` has no `time`, so Z2M answers `Invalid payload`; the window
then closes only by timing out. Raised under W-83 with the fix (`{"time":0}`).

### Adding a Zigbee smart plug or switch that measures power (W-88 use case, 2026-10-21)

**Found with:** the cabin dehumidifier plugged into a new SONOFF S61SZBTPB switch, and the attic
SONOFF SNZB-02P sensor. Four symptoms, three causes.

| Symptom | Cause | What the platform does now |
|---|---|---|
| The switch is listed twice (a `z2m-*` device and `ha-cabin-*` entities), with no link, or linked the wrong way round | HA discovery imported each entity of a Zigbee device as its own unrelated candidate; the attic sensor had been drawn as a *child of its own humidity entity* | Discovery makes the native `z2m-*` device the **parent** and each Home Assistant entity of it a **service** (a child), matched by friendly-name slug at the same location (longest slug wins; a name shared by two devices is never linked). It repairs the reversed link. It never replaces a parent a person chose elsewhere, and a candidate stays a candidate |
| The attic humidity (and temperature) chart showed two aligned series from one sensor | The native device and its HA humidity/temperature entities each logged `TELEMETRY` under their own device id | A `sensor` entity of a native Zigbee device keeps its live value but writes no second telemetry series; only the Zigbee parent is logged (D13: the device is the lineage, the measurement type is the service). Switches and binary sensors still publish so workflows watching them keep firing. **Old double-logged rows were left alone**; deleting telemetry is a dry-run script the owner runs |
| Power, voltage, current and energy read "unknown" | Z2M publishes `null` for a property the device has not reported yet; the adapter stored the text `null` | Nulls are skipped, never stored, and never overwrite a real earlier reading. An empty reading now means "nothing reported yet" |
| No on/off control and no power tile on the card | Z2M puts the on/off under a `switch` expose whose access flag is absent, so no COMMAND capability was inferred; the description said "switch", so the device was typed as a generic entity instead of a power meter | A switch, plug or relay that exposes power is typed `POWER_METER` and a `switch`, `light`, `fan` or `cover` expose now contributes COMMAND. Applies to devices paired after this change |

**Steps for the next smart plug:**
1. Pair it (Device Manager, Add, pairing window). It appears as a Candidate `z2m-<friendly name>` plus its `ha-cabin-*` entities, already linked under it.
2. Check the parent card says **Power meter**, has an on/off control and lists the HA entities underneath. Rename the parent; the entities keep their ids.
3. **Enable it.** "Assigned" is a lifecycle label only: a device that is assigned but not enabled is not on the dashboard and not monitored. Turn on *Enabled* in the card's edit form (a person's decision, never automatic).
4. Power still empty after a few minutes with a load connected: **first check whether Zigbee2MQTT supports the model.** In the bridge's device list a device with `supported: false` and the description "Automatically generated definition" has no converters; Z2M advertises power, voltage, current and energy for it but publishes `null`, and its reporting setup (`configured_reportings: []`) fails. Reconfigure will not fix that. The fix is a Zigbee2MQTT version that knows the model. **Found 2026-10-21:** the cabin's Zigbee2MQTT (2.12.1, image `koenkk/zigbee2mqtt:latest` built 2026-09-03) did not support the SONOFF S61SZBTPB (firmware 1.0.3, date code 20260701), so the dehumidifier switch gave on/off only and every power service read unknown, while the current Zigbee2MQTT documentation lists the model with power, voltage, current and total energy. For a supported model with nulls, use **Reconfigure** in the Zigbee2MQTT UI, then switch the load on and off once. Do not conclude a plug is faulty from one empty reading.
5. **Upgrading Zigbee2MQTT is a whole-mesh change, not a device fix.** Take a copy of `/storage/services/zigbee2mqtt` (`configuration.yaml`, `database.db`, `coordinator_backup.json`) first, do it at a quiet hour, and confirm afterwards that the 13 other devices report and `zigbee2mqtt/bridge/state` is online (see the 2026-09-13 mesh outage entry). The production stack workflow overwrites compose and Z2M files from git, so a manual pull is a one-off until the image tag is pinned there. This is an owner action, not an agent session.
   **Script:** `scripts/host/cabin-zigbee2mqtt-upgrade` does this safely and is a dry run by default; `--apply` copies the data directory to `/storage/services/zigbee2mqtt.bak-<timestamp>`, keeps the running image as `cabin-rollback/zigbee2mqtt:<timestamp>`, pulls, recreates, requires the container healthy and `zigbee2mqtt/bridge/state` online (skipped with a warning if the broker cannot be read), and restores the copy and old image on failure. It never deletes a backup; old ones are listed with sizes for `cabin-storage-prune` or the owner. The owner installs and runs it on the M920q; nothing schedules it. Tests: `bash scripts/host/test_cabin_zigbee2mqtt_upgrade.sh`.
6. Monitoring and the weekly power suggestions read the Zigbee parent's readings, so they begin once real power values arrive; allow the usual window of consistent draw before expecting a suggestion.

**Charts and cards after the link (found 2026-10-24).** Making the Zigbee device the parent stopped the linked Home Assistant sensor entity writing its own readings, so a chart that had been built on that entity (the outside temperature sensor, renamed "Temp Outside | Lower Level Temperature" in the chart) stopped on 2026-10-20 while the readings carried on under the Zigbee device, which showed up as a second, blank card under its raw name. Fixed: a Zigbee parent's history (`/api/events/telemetry-history`) and its picker entry (`/api/events/reported-fields`) now include the rows logged under its linked HA sensor entities, so the series is continuous and offered once; Monitoring shows one card per physical device (an entity that repeats a reading its Zigbee parent reports is not a second card, and a blank parent reading after a backend restart is filled from the entity until the next report). To get the name you want on the chart and card, rename the **Zigbee device** (Device Manager, edit, name); the history follows it. Battery sensors report about hourly, so a Zigbee card can read blank for up to an hour after any backend restart.

**Linking by Zigbee address, and a Home Assistant device renamed there (found 2026-10-29).** The first version of the link matched a Home Assistant entity to its Zigbee device by the Zigbee friendly name at the start of the entity id, so a device renamed in Home Assistant (the mech room sensor, "Mech Room Temp and Humidity") matched nothing: its temperature entity stood alone as a second "parent" beside the Zigbee device and its humidity entity hung under the temperature entity. Discovery now also reads the Zigbee hardware address from the entity's Home Assistant device identifiers (`zigbee2mqtt_0x...`) and links by that, which survives any rename; the name match is the fallback. A sibling entity of the same Home Assistant device is replaced as a parent, never kept. An address two Zigbee devices claim is left unlinked. Nothing is renamed or deleted, and history stays under its old ids and is included in the parent's chart. If a renamed device still shows as its own parent after a discovery cycle, the Home Assistant template call is failing (it fails safe to the name match); enable debug logging for the homeassistant package and look for `HA device_id lookup unavailable`.

**A device registered before this change keeps its old shape** (type and capabilities are sticky once configured, by design). The cabin dehumidifier switch `z2m-0xa4c1381f3884ffff` is one: use *Re-check device info* on its card, or the one-time `discovery/apply` `mode=replace` correction in the `cabin-3rd-party-device-onboarding` skill, Step 4 (confirm with the owner first). Tracked as W-93.

---

### UI deploy health check and rollback (W-14)

`deploy-family-hub.yml` runs `scripts/deploy-ui.sh`: it tags the running `family-hub` and `cabin-ui` images `:previous`, builds
`:<short sha>`, starts them, and waits up to a minute for both to be running and to serve their page. If that fails it redeploys
`:previous` through compose and the job still fails. A healthy deploy is promoted to `:latest`, which a plain manual
`docker compose up` uses. Manual rollback on the host, from `cabin-orchestration-platform/infra`:

```bash
UI_IMAGE_TAG=previous docker compose -f docker-compose.yml -f docker-compose.m920q.yml up -d --no-deps --no-build family-hub cabin-ui
```

**First real run (2026-11-30, run 46516842593) failed before replacing anything.** The M920q uses Docker's containerd image
store, where a container's `.Image` cannot be inspected or tagged (`No such image`). The script now saves the name the
container was created from, only when it still resolves to the platform manifest the container runs; a service with no
nameable running image is deployed without a rollback image and the log says so (`no rollback image for ...`).

Offline test: `bash scripts/test_deploy_ui.sh` (stub `docker` and `curl`). The health check proves the page is served, not that it works.

---

### Alert history retention (W-64a): 365 days, warn at 300, the owner deletes

`alert_history` (Postgres) is kept 365 days (Nate, 2026-11-30). Nothing deletes it automatically: not the backend, not a
timer. `GET /api/system/health` carries `alertHistory` with `status` (`ok`, `warn` from 300 days, or `unavailable`) and
`oldestRemovableRowAgeDays`; the backend also logs a warning when it reads a row that old. No screen shows it yet.

Each alert's latest raised or resolved row is kept however old, because it says whether that alert is still open; those
rows are not counted in the age.

Run on the M920q, from the repository checkout. The first form only lists:

```bash
scripts/host/cabin-alert-history-prune
```

Check the count, make sure a current database backup exists, then delete (it asks you to type the count). There is no
undo outside a backup:

```bash
scripts/host/cabin-alert-history-prune --apply
```

`--list` also prints the rows (the first 200). `--days N` keeps longer (never less than 365). `--apply` deletes in one
statement that is undone if the number of rows differs from the number you typed. The health figures follow
`cabin.alert-history.retention-days` (365) and `cabin.alert-history.warn-after-days` (300); they change what is
reported, not what the script deletes. Tests: `bash scripts/host/test_cabin_alert_history_prune.sh`.

---

## Known Issues & Operational Lessons

*A working incident log — real problems found and fixed, kept here so
the next person (or session) doesn't have to rediscover them.*

### Recognize this device offered Type and Capabilities and ignored them (found 2026-11-30, W-178)

**Symptom.** In the lookup overlay for a candidate, Type and Capabilities were ticked by default. Import reported success, but the device kept its old type and capabilities.

**Root cause.** `POST /api/devices/{id}/discovery/apply` with `mode=new` read only `name` and `enabled`. On `main` that day the Python lookup providers sent no suggested type or capabilities; the backend's local-only fallback (lookup service unreachable) suggested the device's current ones.

**Fix.** The overlay shows suggestions as text in new mode and sends neither. The endpoint rejects a `mode=new` request that would change either, before accepting the candidate; values equal to the current ones are accepted, so a page loaded before the deploy keeps working. To change type or capabilities, import first, then use *Re-check device info* (`mode=replace`).

### Two Kidde temperatures (72.5 °F and 48.9 °F): the 72.5 is a frozen retained MQTT test message, not a second reporter (found 2026-11-22, cleanup pending)

**Symptom.** The cabin shows two Kidde temperature tiles at once, 72.5 °F and 48.9 °F, with humidity 45.2 % and 46.7 %. They look like one device reporting twice.

**Root cause (verified on the M920q broker 2026-11-22).** They are two HA devices:

| | Real | Dead |
|---|---|---|
| HA device | "Living room Kidde CO Temp and Humidity Cabin Upstairs" (`haDeviceId` `e4ea…`, platform `kidde_homesafe`) | "Kidde Air Quality Alarm" (`haDeviceId` `0f97…`, platform `mqtt`) |
| Entities | `sensor.living_room_kidde_co_temp_and_humidity_cabin_upstairs_*` (20) | `sensor.kidde_air_quality_alarm_temperature`, `…_humidity`, `binary_sensor.kidde_air_quality_alarm_carbon_monoxide_alarm` |
| Source | Kidde cloud, polled | One retained message on `home/kidde_iaq_01/state`: `{"temperature": 72.5, "humidity": 45.2, "co_alarm": "Off"}` |

`mosquitto_sub -t 'home/kidde_iaq_01/#' -v -C 1` returns that message instantly, because it is retained. That command shows only that a retained message exists; a one-message subscription does not prove that nothing publishes to the topic. The 2026-11-22 diagnosis that this was a frozen test message rests on the unchanged values recorded since at least 2026-07-03 (see the ontology trace below); publisher evidence for the topic was not separately recorded, so "nothing publishes" is unverified. The same three values (72.5 °F, 45.2 %, CO Off) are already recorded as frozen since at least 2026-07-03 in `docs/ontology.yaml` (`smart_appliance_co_air_quality_kidde`, 2026-08-21 trace). The three MQTT-discovery configs (`homeassistant/sensor/kidde_iaq_01_temp/config`, `…/kidde_iaq_01_hum/config`, `homeassistant/binary_sensor/kidde_iaq_01_co/config`) are retained too, so HA recreates the entities on every restart.

**Why it looked new.** It is not a new reporter and the recent ontology work did not create one. The platform's own lifecycle rows for the dead entities were set to `ASSIGNED` on 2026-11-22 (06:25 and 06:34 UTC), which put them on the Devices list. And `lastSeen` on a platform row is the last HA poll, not the source's own timestamp, so a value that has not moved since July still reads `ONLINE` and current. **Rule: a reading that has not changed for days while its siblings move is a reason to investigate, not proof that it is stuck, because a healthy stable or event-driven reading can also stay unchanged; check `lastSeen` against the source before trusting it.**

**Which reading is real: neither (corrected 2026-11-24).** An earlier version of this entry named 48.9 °F as the real reading. That was wrong. The `kidde_homesafe` unit's own `…_last_seen` entity reads `11/6/2026 9:40:08 AM`, and its temperature (48.9 °F), humidity (46.69 %) and CO₂ (1017.97 ppm) have not been fresh since; the platform still shows the rows `ONLINE` because its `lastSeen` is the poll time. Treat the whole unit, including CO alarm state, as not reporting until the Kidde app or the Home Assistant integration shows a current `last_seen`.

**Cleanup (a person runs it; agents may not write to the M920q broker).** Before deleting anything, the operator confirms that exactly these four topics belong to the retired test integration and that the live Kidde integration (`kidde_homesafe`, the Kidde cloud entities) stays intact. The scope stays these four topics. Then delete the four retained messages and remove the leftover HA entities:

```bash
for t in home/kidde_iaq_01/state \
         homeassistant/sensor/kidde_iaq_01_temp/config \
         homeassistant/sensor/kidde_iaq_01_hum/config \
         homeassistant/binary_sensor/kidde_iaq_01_co/config; do
  docker exec mosquitto mosquitto_pub -t "$t" -r -n
done
```

An empty retained payload on a discovery topic makes HA remove that entity. Check `mosquitto_sub -t 'home/kidde_iaq_01/#' -C 1 -W 3` times out afterwards and the three `kidde_air_quality_alarm_*` entities are gone from HA. Then use Remove on those platform rows in Device Manager (their ids start `ha-cabin-sensor-kidde-air-quality-alarm-` and `ha-cabin-binary-sensor-kidde-air-quality-alarm-`). Remove is `DELETE /api/devices/{id}`, which sets the row's lifecycle to Ignored; it does not hard-delete the row, and it is not the Enabled toggle. A `deviceId` cannot be renamed.

**Recurring check (monthly, with the device-list review).** List candidate retained MQTT topics, then investigate ownership and freshness for each and compare against the Devices list: `docker exec mosquitto mosquitto_sub -t '#' -v --retained-only -W 4`. This lists messages whose retained flag is set; it does not report which publisher owns a topic, and it exits at the first non-retained message ([mosquitto_sub reference](https://mosquitto.org/man/mosquitto_sub-1.html)). Anything outside `zigbee2mqtt/`, `home_z2m/`, the Zigbee2MQTT `homeassistant/` discovery topics and `cabin/` or `home/` topics with a known publisher is a candidate orphan. Same class of bug as the retained `zigbee2mqtt/bridge/state` entry below: a retained value trusted as if it were live.

### `zigbee2mqtt/bridge/state` stuck retained "offline" for 4+ days on a genuinely healthy bridge (found and fixed 2026-09-11)

`/api/system/health`'s `zigbeeBridge` field and the Monitoring panel's
"Z2M:" chip both read `Zigbee2MqttAdapter.getBridgeState()`, which is
just whatever last arrived on the retained `zigbee2mqtt/bridge/state`
topic. `mosquitto_sub -h localhost -p 1883 -t zigbee2mqtt/bridge/state
-C 1` on the M920q returned `{"state":"offline"}` — twice, with unique
client IDs, ruling out a one-off subscribe glitch — while `docker logs
zigbee2mqtt` showed a continuous stream of fresh telemetry for all 13
paired devices and periodic `bridge/health` pings reporting
`"mqtt":{"connected":true}` roughly every 10 minutes. The container
itself had been `Up 4 days (healthy)` with no restart (health payload's
`process.uptime_sec` climbed monotonically the whole time) — a false
"offline" reading users would see directly, with the real bridge fully
functional underneath it.

**Root cause, as far as the evidence goes**: `docker logs zigbee2mqtt`'s
own `MQTT publish: topic 'zigbee2mqtt/bridge/state'` lines show Z2M
correctly republishing retained `online` on every reconnect it noticed —
including twice within the incident window itself, `online` at
2026-09-07 00:04:53 and again at 00:05:49 (moments after an `offline`
publish at 00:04:31). Then, at 05:04:42 that same morning, **both**
the `mosquitto` and `zigbee2mqtt` containers restarted together
(`docker inspect --format '{{.State.StartedAt}}'` matched to the
second on both) — and no further `bridge/state` publish line appears
anywhere in the log after that. `mosquitto.conf` has `persistence true`
with no `autosave_interval` override (Mosquitto's default), so whatever
was on disk in its retained-message store at that restart is what won —
and it evidently wasn't the 00:05:49 `online` value. This is the exact
same *class* of bug as the `main_water_valve` retained-replay incident
`Zigbee2MqttAdapter.java` already documents from 2026-09-01 (a stale
retained value getting trusted as if it were live), just triggered by a
broker-side restart race instead of an adapter-side resubscribe.
**The precise trigger at 05:04:42 couldn't be forensically confirmed
further**: `docker logs mosquitto` only went back about 15 minutes at
investigation time (its `log_dest` is `stdout` with no configured
retention), so there's no way to see what Mosquitto's persistence
reload was doing at that exact moment, or whether the restart was clean
enough to autosave the newer value first. That log-retention gap is
itself worth fixing (see follow-up below) — this incident could not be
fully root-caused because of it.

**Fixed** in `Zigbee2MqttAdapter` by no longer trusting the retained
`bridge/state` topic on its own. The adapter now also parses
`zigbee2mqtt/bridge/health` — a periodic, **non-retained** self-report
Z2M was already publishing every ~10 minutes on this install (v2.12.1)
containing its own live `mqtt.connected` view. Because that topic is
never retained, there is no stale copy for the broker to hand back —
each ping is Z2M asserting its connection state fresh, right now.
`getBridgeState()` now reports `online` if the raw retained value says
so, **or** if a `bridge/health` ping with `mqtt.connected:true` arrived
within the last `cabin.zigbee.bridgeHealthLivenessWindowMinutes`
(default 20 — twice this install's observed 10-minute cadence). A
bridge running an older Z2M without `bridge/health`, or with it
disabled, falls straight through to the raw retained value exactly as
before — this is a pure override, not a replacement. No manual
remediation (e.g. restarting the `zigbee2mqtt` container to force a
fresh retained publish) was needed to clear the live false reading —
the fix takes effect on the next `bridge/health` ping after deploy,
since those were already flowing the whole time.

**Follow-up, not done in this pass**: Mosquitto's own Docker log
retention is too short to debug an incident like this after the fact.
Worth adding either a `max-size`/`max-file` bump to its logging driver
in the compose file, or pointing `mosquitto.conf`'s `log_dest` at a
rotated file, so a future retained-message or broker-restart question
has more than ~15 minutes of history to look at.

### Grafana redirected every remote request to "localhost" (found and fixed 2026-08-03)

Reported as "won't load off Tailscale" — cabin-ui already carries an
honest warning label next to the Grafana embed to that effect
(`App.jsx`: "Won't load off Tailscale — Grafana is cabin-network-only"),
so the report read at first like a case of that label finally getting
noticed, not a bug. It was a bug. `GF_SERVER_ROOT_URL` was set to
`"%(protocol)s://%(domain)s:%(http_port)s/grafana"` — Grafana fills
`%(domain)s`/`%(http_port)s` from its own `[server]` settings, neither
of which was ever configured, so they silently defaulted to
`domain=localhost` and `http_port=3000` (Grafana's *internal* container
port — it has no idea this host remaps it to `3002`). Confirmed via
`curl -I http://100.77.44.113:3002/`: connection succeeded fine (so it
was never actually a Tailscale/network/firewall issue), but the
response was `301` to `http://localhost:3000/grafana/` — "localhost"
meaning the *viewer's own machine*, which has nothing listening on port
3000. Every real browser hit this same redirect and failed to load,
regardless of network path. **Fixed** by making `GF_SERVER_ROOT_URL`
fully explicit (`http://${GRAFANA_EXTERNAL_HOST:-100.77.44.113}:3002/grafana`,
new optional env var, see `.env.m920q.example`) instead of relying on
template substitution that had no way to know about the host's port
remap. **Lesson**: when a Docker port mapping remaps the external port
(`3002:3000`), any app-level "what's my own URL" template variable
needs to be told the *external* port explicitly — it cannot infer the
remap from inside the container.

**Follow-up, 2026-08-04**: once this redirect bug was fixed, the user
asked a fair follow-up — did they actually want Tailscale-only, or did
they want Grafana reachable from anywhere? They chose the latter.
`GRAFANA_EXTERNAL_HOST`'s meaning and default changed accordingly (now
a public hostname, not the Tailscale IP) — see the new "Grafana — Off-
Tailscale Access" section below for the real fix that followed this one.

### Adding an explicit datasource `uid:` to an already-provisioned datasource crash-looped Grafana (found and fixed 2026-08-25)

Shipping the new Sensors dashboard (`aad940d`), an explicit `uid: cabindb`
was added to `datasources/timescale.yml`'s `CabinDB` entry so the
dashboard JSON could reference it by a stable, human-readable string
instead of depending on Grafana's auto-generated UID. Reasonable in
isolation, wrong for this repo: the `CabinDB` datasource already existed
on the live M920q (provisioned by *name* originally, no `uid:` field,
so Grafana had long since auto-generated its own — `P1274E9D34A851028`).
New dashboard *files* hot-reload on their provider's own
`updateIntervalSeconds` with no restart, so `docker restart cabin-grafana`
was run to pick up the brand-new `Sensors` dashboard *provider* (a new
provider block in `dashboards.yml`, which does need a restart to be
discovered at all — unlike a new file under an existing provider). That
restart crash-looped Grafana: `level=error msg="Failed to provision data
sources" error="Datasource provisioning error: data source not found"`
— Grafana tried to reconcile the by-name `CabinDB` record against the
newly-added explicit `uid: cabindb`, found no existing datasource under
that UID, and failed instead of silently renaming the existing one.
**Fixed** by removing `uid: cabindb` from `timescale.yml` (leaving the
datasource's real, pre-existing auto-generated UID alone) and updating
the dashboard JSON's 12 panel/target `datasource.uid` references to the
real UID (`P1274E9D34A851028`) instead of the aspirational `cabindb`
string — confirmed via `docker exec cabin-grafana curl -u admin:$PW
http://localhost:3000/api/datasources` that this is the datasource's
actual, permanent UID on this instance. **Lesson**: never add an explicit
`uid:` to a datasource-provisioning entry for a datasource that may
already exist under an auto-generated UID — look the real UID up first
(`GET /api/datasources/name/<name>`) and either use that real value or
only set an explicit `uid:` on a genuinely first-ever boot, before
Grafana has created the record at all (see the caveat note under
"Viewing sensor history in the UI" above). Separately confirmed a second,
independent gotcha while diagnosing this: a *new dashboard provider*
(new folder/provider block in `dashboards.yml`) needs a Grafana restart
to be discovered; a new *dashboard file* under an *existing* provider's
folder does not, it hot-reloads on `updateIntervalSeconds` — don't
restart Grafana reflexively for "dashboard not found," since (as this
incident shows) an unnecessary restart can itself cause an outage if
anything else in provisioning has silently drifted.

### CORS preflight requests were silently rejected (found 2026-08-03)

`GoogleAuthInterceptor` checked for a valid Bearer token on *every*
request matching its gated paths, including CORS preflight `OPTIONS`
requests — which never carry a real credential, by design. Browsers
require the preflight response itself to be a plain 2xx or they refuse
to send the real request at all, **regardless of which CORS headers are
present on a non-2xx response**. `curl` does not enforce this rule,
which is exactly why extensive `curl`-based testing repeatedly (and
wrongly) looked correct. **Real impact**: this silently broke notes,
chores, profile, and camera sync from any real browser this entire
project, the whole time — each has a graceful offline fallback, which is
exactly why it went unnoticed. **Lesson**: `curl` cannot validate CORS
preflight behavior. Any endpoint gated by an auth interceptor and called
cross-origin needs a real-browser test, not just a `curl` check, however
thorough the `curl` check looks.

### Kafka `__consumer_offsets` replication factor (found 2026-08-02)

See "Database & Storage" above — single-broker Kafka silently fails to
create the internal offsets topic at its default replication factor 3,
with consumers hanging forever and no visible error.

### `-parameters` compiler flag missing (found 2026-08-02)

Unnamed `@RequestParam`/`@PathVariable` arguments throw
`IllegalArgumentException` at the *first real invocation* without
Spring Boot's `-parameters` javac flag — not at compile time, not at
startup, only when the endpoint is actually hit. Fixed globally in
`pom.xml`'s compiler plugin config, since it silently affected every
other unnamed `@RequestParam` in the codebase, not just the one endpoint
that surfaced it.

### JDBC `jsonb` columns return `PGobject`, not `String` (found 2026-08-02)

Casting a `jsonb` column's value directly to `String` in a generic
`JdbcTemplate` row-mapping throws `ClassCastException` — the driver
returns a `PGobject`. Call `.toString()` on the raw `Object` first.

### Docker Compose build args silently dropped without matching `ARG`/`ENV` (found 2026-08-02)

A `docker-compose.yml` `args:` entry does nothing unless the Dockerfile
has a matching `ARG` *and* re-exports it via `ENV` — otherwise Vite (and
similar build tools) never sees the value, and the build silently falls
back to whatever default is baked into the source. Confirmed this had
been happening for `VITE_CABIN_HA_URL`/`VITE_CABIN_Z2M_URL`/
`VITE_CABIN_FAMILY_HUB_URL` for some time before being caught.

### Cloudflare edge-caching a build-time config file (found 2026-08-01)

`host-config.js` (carries `GOOGLE_CLIENT_ID`/`ADMIN_EMAILS`/`CABIN_API_URL`,
regenerated on every deploy) got caught by a blanket `.js` cache rule
meant for genuinely static assets, then cached at Cloudflare's edge for
7 days as `immutable`. A stale cached copy silently disables
cross-device sync for real visitors with no visible error — it just
degrades to the offline/localStorage-only fallback. Fixed with an
exact-match no-cache rule for this specific file; **an already-cached
edge copy still needs a manual Cloudflare purge** to take effect
immediately rather than waiting out the TTL.

### Ansible role search path breaks when a playbook is nested (found 2026-08-02)

`ansible/playbooks/rotate-secrets.yml`'s `include_role: name: secrets`
failed to find `ansible/roles/secrets` — Ansible's default role search
path is relative to the *playbook's own directory*, not the `ansible/`
root. Fixed via `ansible/ansible.cfg`'s `roles_path`, discovered via
cwd-relative lookup (matches every documented usage's `cd ansible`
first).

### Self-targeting via Tailscale hostname fails when run from the same host (found 2026-08-02)

See "Secrets" above — a genuine hairpin routing limitation, not an
Ansible bug.

### Never diff secrets by raw value (found 2026-08-03)

See "Secrets" above.

### Manual MQTT test publishes leave permanent fake events behind (found 2026-08-03)

Testing the overnight camera alert flow via `mosquitto_pub` directly
against the live `cabin/camera/events` topic worked correctly for
verifying the pipeline, but `MqttBridgeService` has no way to
distinguish a real Frigate detection from a manually-injected test
message on the same topic — every test publish became a permanent,
real-looking `cabin_event` row (complete with a plausible `person`/`dog`
label and confidence score), indistinguishable from a genuine detection
in `/api/events` or the Camera Events panel. Found when the user
reasonably asked why "detected" events had no video — they were never
real detections, just leftover test artifacts nobody cleaned up.
**Lesson**: after any live MQTT test against a production topic, delete
the resulting event rows explicitly (`DELETE FROM cabin_event WHERE
event_id IN (...)`, exact IDs only, never a broad time-range or label
match) — don't leave test data mixed into a table real users see through
the actual product UI. This action correctly requires explicit user
confirmation (Claude Code's auto-mode classifier blocks unconfirmed
`DELETE`s against a live database) — that's working as intended, not a
tool to route around.

### `RemoteTrigger` scheduled routine returns 403 without explicit repo access grant (found and resolved 2026-08-03)

Creating a claude.ai cloud routine (the mechanism behind the Tech ID
Service's reference scheduled scan — see `ROADMAP.md`'s "Tech ID Service
— Provider Model") against `ImpressiveLLC/FaceoftheCabin` failed with
`HTTP 403: "You don't have access to a repository this routine uses."`
even with full push access to the repo via git/SSH. Root cause: the
general claude.ai GitHub connector (repo read/search) is a separate
grant from the GitHub App's own per-repo access used by Code
environments/routines — the latter needs explicit approval for an
org-owned repo (`ImpressiveLLC`), which a personal-account connector
doesn't cover. **Resolved**: the org owner opened a regular (non-
scheduled) Code session against the repo from claude.ai, which
succeeded once GitHub access was actually in place and provisioned a
real environment. Routines require `job_config.ccr.environment_id` (or
`self_hosted_runner_pool_id`) — confirmed via a live `400` from the
`RemoteTrigger create` API when a bare repo URL was tried instead — and
that Code session's own chat UUID turned out to double as its
`environment_id`, so no separate lookup UI was needed once the session
existed. The reference routine (`trig_0188XfA9eewXVEoumKr7tmkC`,
monthly, `0 8 1 * *` UTC) is now live using that environment.

**Still open**: the routine's cloud sandbox has repo access but no path
to the Ansible-vaulted `TECH_ID_API_KEY`, so it currently reports
findings via a PR against `docs/ontology.yaml` rather than `POST
/api/tech-id/findings` — hardcoding a real secret into a stored,
remotely-visible trigger definition was rejected as unsafe, and no
secrets/env-injection field was found on the trigger schema during
setup. The prompt checks for `TECH_ID_API_KEY` as a sandbox env var and
POSTs opportunistically if present, but nothing sets it today.

### Camera panel: stale auth looked signed-in, failures rendered as silent blanks (found and fixed 2026-08-03)

An external code review of cabin-ui's Camera Events panel (no code
changed by the reviewer — read-only findings from a real browser
session) found the underlying bugs were in cabin-ui's own error
handling, not the backend or Frigate:

- **Expired Google token treated as authenticated.** `useGoogleAuth`
  stored the access token in `sessionStorage` with no expiry tracking,
  so a genuinely expired token still rendered "signed in" (email shown,
  "Sign out" present) while every authenticated request 401'd and
  callers quietly converted that into an empty list. **Fixed**: token
  storage now includes `expires_in` (with a 30s safety margin); a
  stored token already past that expiry is refused on load, not
  resurrected; and every authenticated call now goes through one
  `authedFetch` helper that clears the session and sets
  `sessionExpired` on any `401`, instead of each caller independently
  swallowing the failure.
- **A dead camera stream rendered as an unexplained blank box.**
  `CameraLiveView`'s `<img>` against Frigate's MJPEG stream had no
  `onLoad`/`onError` handling — a broken stream produced a "completed"
  load event with `naturalWidth`/`naturalHeight` of `0`, which looked
  identical to a working-but-quiet camera. **Fixed**: explicit
  `loading`/`ok`/`error` status, a zero-dimension "load" now counts as
  a failure, an 8s bounded timeout catches a request that never
  resolves either way, and an error state renders "Camera unavailable"
  instead of nothing.
- **The "API offline" badge was checking the wrong thing.** It pinged
  `/actuator/health` directly from the browser, which — unlike every
  business endpoint (`@CrossOrigin`) — has no CORS configuration, so the
  browser blocked reading the response every time regardless of whether
  the backend was actually up. **Fixed**: "connected" is now derived
  from whether the `/api/devices` fetch this panel already depends on
  actually succeeded, rather than a second, separately-broken check.
  Deliberately did not add CORS to Actuator just to drive a status
  badge — that would widen Actuator's exposure for a cosmetic fix.

### Frigate crash-looped after the production-stack cutover — `{CAMERA_PASSWORD}` was never resolvable (found and fixed 2026-08-14)

Phase 0.5 of bringing the M920q's production stack under version control
(see `docs/ontology.yaml`'s `production_stack_compose_project`) cut the
live stack over to running `docker compose` from the git-tracked
`infra/production-stack/docker-compose.yml` instead of a standalone,
untracked directory. The resolved config diffed byte-identical
beforehand, so the cutover looked like a safe no-op — it wasn't. Compose
also tracks the project's working directory internally, so every
container except `mediamtx` (no relative-path bind mounts, so its
resolved config genuinely didn't change) got recreated anyway, and that
recreation surfaced two real, previously-dormant bugs at once:

1. **A transient empty `CAMERA_PASSWORD`** in the freshly-recreated
   Frigate container (confirmed via `docker exec frigate ... wc -c` —>
   `0`), while the same variable resolved correctly moments later via
   `docker compose config`. Root cause not fully isolated (a `.env`
   file-copy race against the `up -d` that created the container is the
   working theory) — resolved by force-recreating just Frigate once
   `.env` was confirmed resolving correctly.
2. **The real, underlying bug**: Frigate's own config substitution
   (`frigate/config/env.py`) only expands env vars *prefixed* `FRIGATE_`
   into `{VAR}` placeholders in `config.yml` — confirmed via Frigate's
   actual Python traceback, not inferred. `config.yml` used
   `{CAMERA_PASSWORD}` (no prefix), which was **never** going to
   resolve, regardless of the value — a stale comment in the compose
   file claiming plain `{VAR}` substitution worked was simply wrong.
   `CAMERA_PASSWORD` itself was correct and present the entire time
   (verified length 14, functioning) — nothing wrong with the secret
   itself. **Fixed**: wired the compose file's existing, unused
   `FRIGATE_RTSP_PASSWORD: ""` slot to `${CAMERA_PASSWORD}`, and
   repointed `config.yml`'s four RTSP-path placeholders at
   `{FRIGATE_RTSP_PASSWORD}` instead. Both cameras confirmed reporting
   real FPS again; `RestartCount` reset to 0 and stayed there.

**A live-debugging session got cut short mid-fix by an unrelated Claude
Code crash** (Windows reported the working folder "no longer available"
— root cause not confirmed, a Google-Drive-mounted working directory
hitting a sync hiccup is the leading theory) after the fix had been
correctly diagnosed but before it could be applied — the session's own
auto-mode classifier had also blocked the `sed` edit from running
autonomously against live infra, twice, so it was already queued as a
manual step when the crash hit. The next session recovered full context
from the crashed session's still-intact local transcript (nothing was
actually lost, despite the UI suggesting otherwise) and applied the
already-diagnosed fix directly.

**Also found in that recovered transcript, worth naming explicitly**: a
literal password-like value got typed into a live terminal command and
landed in that transcript in plaintext — the same class of incident as
"Never diff secrets by raw value" below. Not reproduced here or anywhere
downstream; irrelevant to the real fix either way since `CAMERA_PASSWORD`
was never actually wrong.

**Lesson**: a byte-identical resolved-config diff is necessary but not
sufficient proof a Compose cutover is a no-op — the working directory
itself is part of Compose's change-detection, invisible to a `config`
diff. Treat any change to *where* `docker compose` is invoked from as a
real deploy, not a bookkeeping move, even when the file contents don't
change.

### Blink camera silently stopped producing frames for hours, no auto-recovery (found and fixed 2026-08-03)

Same external review flagged `/api/events` returning empty and asked
whether Frigate detection, MQTT, or the event adapter were at fault.
Root-caused via `docker exec frigate curl localhost:5000/api/stats`:
both cameras showed `camera_fps: 0.0` — genuinely no incoming video, so
MQTT/Kafka/Postgres (all confirmed healthy) had nothing to carry. Full
detail and fix in "Cameras (Frigate)" above — summary: `blinkbridge`
disabled itself after a transient Blink cloud-API failure and never
retried; `docker restart blinkbridge` recovered it immediately
(`camera_fps` `0.0` → `5.1`). `front_door`'s `0.0` is the separate,
already-documented off-network issue, not part of this incident.

### HA sensor-domain entities never published their real reading, only connectivity (found and fixed 2026-08-25)

Found while building the sensor telemetry Grafana dashboard and
verifying its queries against live data: Kidde's indoor-temperature,
co2-level, humidity, etc. entities had real, recent `cabin_event` rows
(discovery was working), but every payload only ever contained metadata
(`device_class`, `unit_of_measurement`, `friendly_name`) — never the
actual number. Root cause: `HomeAssistantAdapter.mapHaState()` maps HA's
raw state string into a small categorical set (`ONLINE`/`UNKNOWN`/
`ALARM`) for `DeviceStatus.state` — correct for `binary_sensor` entities
(on/off), but for `sensor`-domain entities HA's own convention is that
the state *is* the reading (e.g. `"72.5"`), which falls through to
`mapHaState()`'s `default -> "ONLINE"` and gets silently discarded.
Fixed in `HomeAssistantDiscoveryService.discoverLocation()`: the raw
`entity.state()` is now also captured into `attrs["value"]` for
`sensor`-domain entities specifically, alongside (not replacing)
`mapHaState()`'s own categorical `DeviceStatus.state` — device-health
classification and the actual reading are different concerns. Kidde's
dedicated CO-level entity has no `device_class` set at all on the live
account (a HA-side gap, not something this fix invents) — the Grafana
dashboard above matches it by `device_id` instead.

### Cabin's entire Zigbee mesh silently stopped reporting for ~34 hours, two independent root causes (found and fixed 2026-09-13)

**Symptom, reported directly by Nate against a live insurance-claim
report**: the Sensor History humidity chart showed real data for
Upstairs (Kidde, HA-polled) but a hard gap for Kitchen and Mech Room
(both Zigbee) starting 2026-09-11. Live investigation (SSH + psql +
`mosquitto_sub` on the M920q, not assumed from logs alone) showed this
wasn't just humidity -- **all 13 cabin Zigbee devices** (leak sensors,
contacts, motion, the heater/breaker-box plugs, `main_water_valve`)
stopped advancing `cabin_event` at the same moment, ~19:30-20:14 UTC
2026-09-11 -- exactly when that evening's Zigbee multi-bridge refactor
(`67f9745`, adding Home's second bridge) first deployed. Z2M itself
never stopped (confirmed live via `docker logs zigbee2mqtt`, continuously
publishing the whole time) -- this was purely a `cabin-backend`-side
ingestion failure, surviving 7+ redeploys across the rest of that
session before being reported.

**Root cause #1 -- `Zigbee2MqttAdapter`'s MQTT client id was still
random.** `client = new MqttClient(brokerUrl, "z2m-adapter-" +
UUID.randomUUID())` -- the exact anti-pattern `MqttBridgeService.connect()`
was already fixed for on 2026-08-15 (a random id every connect defeats
`setCleanSession(false)`, so the broker never resumes a session and each
restart/redeploy abandons another orphaned persistent session), just
never applied to this sibling class. Fixed: stable `cabin-z2m-adapter`
id (`cabin.mqtt.zigbeeClientId`, `application.yml`). Confirmed live via
mosquitto's own connection log (`New client connected ... as
cabin-z2m-adapter`) and a new lightweight `messagesReceived` counter
(logs at INFO on the 1st and every 500th `messageArrived()` call --
staying flat for several minutes while Z2M's own logs keep publishing is
now the fastest first check for a repeat of this exact failure mode).

**Root cause #2, found only because #1 wasn't sufficient by itself --
Zigbee2MQTT's own retained `bridge/devices` message had gone stale at
just the Coordinator.** After fixing #1, `messageArrived()` confirmed
messages were reaching the adapter again, but `handleBridgeDeviceList()`
logged "processing 1 device(s)" / "all 0 device(s) processed
successfully" (the lone entry was `Coordinator`, which this method
always skips) -- meaning `knownFriendlyNames` never got populated, so
every real per-device state message (which *were* now arriving) was
still being silently dropped by `messageArrived()`'s own
`bridge.knownFriendlyNames.contains(friendlyName)` gate. Z2M's **on-disk**
device database (`database.db`) still had all 13 devices intact the
whole time -- this was purely Z2M not having re-published a fresh,
complete `bridge/devices` list in a long time, not a lost pairing.
Fixed by restarting the `zigbee2mqtt` container (forces a fresh republish
from its intact on-disk database -- does **not** re-pair or erase
anything); confirmed via `mosquitto_sub -t zigbee2mqtt/bridge/devices -C1`
going from 1 entry to the real 14 (Coordinator + 13 devices) immediately
after. A permanent self-healing signal for this half is now in the code
too: `handleBridgeDeviceList()` logs a WARN when a non-empty
`bridge/devices` payload yields zero real devices.

**Why the fix took three deploy cycles, not one -- a genuine, unrelated
third finding, not part of the Zigbee bug itself:** the *first* redeploy
of the client-id fix failed its `mvn test` gate (`deploy-cabin-backend.yml`'s
auto-rollback correctly kept the previous, still-broken image running,
exactly as designed) on `CabinEventServiceTest.averagesMultipleSameDayReadingsIntoOneBucket`
-- a pre-existing, coincidental day-boundary flake (`dailyAggregates()`'s
`date_trunc('day', time)` buckets by the JDBC session's *effective*
timezone, which follows the connecting JVM's default -- America/Chicago
on this M920q -- not UTC; the test's `Instant.now()`-relative timestamps
genuinely crossed a calendar-day boundary because this run happened to
land within an hour of local midnight). Fixed by anchoring that test to
a fixed mid-day instant instead of `Instant.now()`. Worth remembering:
an urgent, obviously-unrelated deploy can still be blocked by an old,
dormant flake nobody was thinking about -- check *what* failed before
assuming the new change is the cause.

**Data recovery -- no MQTT/Kafka backlog existed to replay** (a QoS0
wildcard subscription nobody was listening on doesn't queue anywhere,
and `EventPublisher.publish()` was simply never called for this whole
window), **but Zigbee2MQTT's own `docker logs` output did**, retained
back to 2026-09-02 with no rotation loss. Recovered by parsing
`MQTT publish: topic '...', payload '...'` lines directly out of
`docker logs zigbee2mqtt --since <window start>`, converting each
line's local-time log timestamp to real UTC (confirmed the container's
own local time -- America/Chicago/CDT -- via `docker exec zigbee2mqtt date`
vs `date -u`, rather than assuming UTC), classifying severity
identically to the real `AlertSeverityClassifier.classify()`, and
excluding anything at or before each device's own real last-captured
`cabin_event` timestamp (avoids duplicating the tail of the
already-good pre-outage window). **3,215 real historical readings**
recovered across 12 devices (3,147 INFO / 68 WARN / 0 CRITICAL -- no
active leak/smoke/alarm condition was silently lost) and inserted
directly into `cabin_event` in one transaction. `main_water_valve` had
nothing to recover either way -- it simply wasn't publishing in this
window, unrelated to this incident.

**This is the concrete playbook for "MQTT-side telemetry gap, adapter
was silently not ingesting" in general, not just this one incident** --
see the "Data-loss / telemetry-gap triage" entry under Incident Response
below, and the matching Tiny Helpdesk KB entries (added the same day,
`entityRef: zigbee2mqtt_bridge`/`cabin_event_ingestion`) so this
recovery path is queryable locally through Ollama even with zero
internet connectivity, not just written down here.

### D19 -- cabin_event hot-tier backup, MVP (built 2026-09-14)

The incident above was only recoverable because Zigbee2MQTT's own
`docker logs` happened to retain the whole outage window -- a lucky side
effect of a different service's log retention, not a designed recovery
path, and it only covered Zigbee, not every topic `cabin-backend`
consumes. `cabin_event`'s hot tier itself has exactly one copy
(`cabin-postgres`, SSD-backed root filesystem) until a row ages 3+
months into `TelemetryArchivalService`'s existing monthly archive. See
the Cabin Platform Decisions artifact's D19 pin for the three options
weighed; Nate's direction: ship A and B together now (both were
reasonable effort), defer C (an onsite Android backup host, mirroring
the Home-collector precedent) to the WSJF backlog since no second
device exists for that role yet.

**Option A -- `TelemetryArchivalService.exportIncremental()`, hourly,
additive-only.** Appends every new `TELEMETRY` row written since the
last run to a plain (non-gzipped, since it's appended-to rather than
written once) JSONL file at `/storage/archives/cabin_event/incremental/
incremental-YYYY-MM-DD.jsonl`, tracked by a watermark file
(`.watermark`, the last exported row's timestamp) so a missed run never
drops rows -- next run just covers the wider gap. Never deletes from
the live table; this is a redundant copy, not a retention mechanism,
and is completely independent of the existing monthly
archive-and-delete job. **Explicitly a partial mitigation, not the fix
for the traced incident**: it still depends on `cabin-backend` itself
being alive to run its `@Scheduled` job, which is exactly what was NOT
true during the outage above -- kept anyway because it's cheap, reuses
existing export code, and helps for every *other* failure mode (a
Postgres-side data problem, an accidental delete) where `cabin-backend`
stays healthy.

**Option B -- `infra/telemetry-backup-agent/`, a new standalone Docker
container, the real redundancy.** A small Node.js side-car (same
`mqtt` dependency and deployment shape as the Home `network-scan-agent`)
that subscribes directly to mosquitto -- never to `cabin-backend` --
on `cabin/#`, `home/#`, `zigbee2mqtt/#`, and `home_z2m/#`, and appends
every message verbatim (`{receivedAt, topic, payload}` JSONL, one file
per UTC day) to `/storage/telemetry-backup/`. Runs on the `cabin_default`
Docker network only -- no `depends_on` on `cabin-backend`, postgres, or
kafka, since the entire point is that this keeps recording even when
`cabin-backend` doesn't, which is exactly the failure mode the incident
above hit. Default 30-day retention (`RETENTION_DAYS`,
`TELEMETRY_BACKUP_RETENTION_DAYS` in `.env`), pruned by the agent itself
once a day by filename date, not file mtime. Deploy it the same way as
every other service in `docker-compose.m920q.yml`:
```
docker compose -f docker-compose.yml -f docker-compose.m920q.yml up -d telemetry-backup-agent
```

**Option C -- deferred to the WSJF backlog, not built.** Nate's own
onsite-Android-as-backup-host idea (a second, cheap, physically separate
device with its own attached HDD) is the most resilient option -- it
would survive a whole-M920q hardware failure, not just a `cabin-backend`
code bug -- but there's no such device provisioned today. Tracked as a
future WSJF item in the Cabin Platform Decisions artifact rather than
built speculatively against hardware that doesn't exist yet.

**Recovery procedure using either backup, when the live table has a
gap:** both formats are the same shape as `TelemetryArchivalService`'s
existing monthly export (Option A) or a raw `{receivedAt, topic,
payload}` record (Option B) -- read the relevant day's file(s), filter
to the gap window, and either replay through the same
`AlertSeverityClassifier.classify()` logic the 2026-09-13 incident's
manual recovery used, or restore Option A's rows directly (they're
already in `cabin_event`'s own shape). Option B's raw MQTT capture is
the fallback of last resort if `cabin-backend` itself was down long
enough that even Option A has a gap -- exactly the scenario this was
built for.

---

### Variable-speed appliance control: characterize, calibrate, replace (recorded 2026-11-23)

The CLOUDLINE S6 speed path (W-78) needs the platform to know what each speed level does. The full pattern, measured table, setup steps, use cases and the generic recipe live in [`docs/hardware/variable-speed-appliance-control.md`](hardware/variable-speed-appliance-control.md). This section is the maintenance summary.

**What exists.** A SONOFF S61SZBTPB plug (`s6_fan_switch_home`, IEEE `0xa4c1381f38eaffff`, Home bridge `home_z2m`) powers the S6. Its `current` reading at a known supply voltage identifies the dial level: 0.03, 0.04, 0.09, 0.13, 0.18, 0.25, 0.34, 0.50, 0.66, 0.86 A for levels 1 to 10 (bench, about 121 V). Levels 1 and 2 cannot be told apart at the plug's 0.01 A resolution. No airflow was measured.

**When to repeat the ladder.** Fan or controller replaced, duct, filter or mounting changed, plug replaced with a different model, or the plug moved from Home to the cabin (repeat levels 1 and 10 at least, installed and ducted). Once a year read level 10 and compare; more than 10% drift is a prompt to inspect, not a conclusion.

**Replacing the plug.** Pair the new plug, close the pairing window with `{"time": 0}` (not `{"value": false}`, which this Zigbee2MQTT rejects), and give it the same friendly name so the platform device id and any automation that names it stay valid. If the model differs, confirm it exposes `current` and `voltage` and repeat one level.

**Pitfalls found while doing it.**
- `mosquitto_sub` writing to a file through `docker exec` buffers and writes nothing; use `docker exec -t` and strip carriage returns.
- `pkill -f` with a pattern that is also in your own `ssh` command line kills your own shell. Use explicit PIDs.
- Do not kill process 1 inside the `mosquitto` container: it is the broker.
- Log an explicit start and end mark per level; marks written after the person changes level pull the next level's readings into the previous window.
- The plug's `power` field showed 0 W at 0.11 A and then sat unrefreshed at 4.38 W. Request it explicitly and compare with current times voltage before relying on it.
- The platform device list does not yet contain this plug (checked 2026-11-23). Registering it is a signed-in Device Manager action at location Home. Do not confuse it with the cabin dehumidifier switch (`0xa4c1381f3884ffff`).

---

### A valve or relay shows Not responding (quiet-device probe, PR 753, 2026-12-10)

**Meaning.** The badge describes missing check-ins, not a confirmed hardware failure or the physical position of the valve. A successful state read gives a reported state; it does not establish water flow or mechanical position. The blue indicator alone does not establish a fresh report; its meaning is in the model-specific guide.

**Evidence of the original case.** `z2m-main_water_valve` (Tuya TS0001, a mains Zigbee router) had 89 `cabin_event` rows from 2026-08-10 to 2026-12-04, 2 in the final 12 days, and one state-only `/get` was answered at once. This supports quiet reporting as a cause of the stale badge on that valve. It does not show that every TS0001 reports only on toggles or restarts. No physical operation was tested.

**What runs now** (`DeviceHealthMonitor.probeZ2mState`, `Zigbee2MqttAdapter.requestState`, merged `9068e2c0`, reviewed head `6810b518`):
- Only a device whose bridge list reports a mains power source and a `state` property with GET access, that the registry has enabled and whose lifecycle allows active use, is asked. Routing uses the exact bridge and friendly name that listed it. A device missing from a later list loses eligibility at once.
- After at least five quiet minutes, at most one request per device per five minutes. The request is `{"state":""}` to that device's own `/get` topic. Never `/set`, ON/OFF/TOGGLE, pairing or a movement.
- The request is queued on a bounded sender and goes through the asynchronous Paho client on the existing connection. The sender waits at most 10 s for the application completion callback. That limit covers this wait only; it does not bound the client's synchronous validation or persistence work, and whole-client shutdown behavior is unchanged. On a local timeout it logs `delivery UNRESOLVED`, frees the sender, and keeps a guard: no further probe is sent until that probe's own successful completion arrives. A failure callback is also a completion but intentionally does not clear the guard, because a persistent MQTT session can keep the unfinished message. The guard is cleared at once only for a known rejection before the client accepted the message (not connected, too many in flight, client closed). The guard is held per client connection, so while it is set no device is probed, not just the affected one.
- Last seen moves only when a fresh inbound state message arrives, never on send, failure or retained replay. Sending does not prove health, and ordinary stale classification continues.
- Success is not logged; failures are (`UNRESOLVED`, `outcome unknown`, `not accepted`, `dropped`). No such line was present after deploy.

**Thresholds.** For the default ten-minute mains-Zigbee window the classifier is ON_SCHEDULE through ten minutes, LATE after ten through thirty, MISSED after thirty. Checks run on scheduled cycles, not exact deadlines; a device-provided interval or recent telemetry changes the result. A user-declared freshness interval is separate from these lateness thresholds.

**Live check on 2026-12-10** (read-only, [#656 VERIFY 7584398834 and 7584567354](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7584567354)): image `cabin-backend:9068e2c0` healthy, RestartCount 0; the valve was marked off-schedule at 11:26:14Z, its `lastSeen` moved to 11:31:15Z with a new `cabin_event` row, with no one toggling it. Limit: the timing fits probing but no broker capture proves the cause; an unresolved timeout against a real broker and long-run cadence were not run.

**What to do when a valve shows Not responding.** Check Last seen and the status explanation, the exact bridge and friendly name, recent Z2M logs and the latest persisted event (a stored event is history, not present reachability). No response can mean the device, the mesh, the bridge or the broker. Do not use `/set`, ON/OFF/TOGGLE, pairing, reset or valve movement as a liveness test. Before power-cycling or resetting a valve, use the device-specific procedure and confirm the consequences for water service. Enabling Z2M availability is a separate host configuration change and is not part of this change.

## Monitoring

Uptime Kuma + Homepage on the M920q (`http://192.168.2.46:3001` /
`100.77.44.113:3001`). Pre-existing monitors (Homepage, Home Assistant,
Frigate root, Node-RED, a Tailscale reachability ping) just check that
each service responds — they say nothing about whether cameras are
actually recording.

**`Frigate driveway camera_fps`** (added 2026-08-07, id `7` in Uptime
Kuma's own DB) is the first monitor that actually checks that: a
JSON-query monitor hitting `http://frigate:5000/api/stats`, evaluating
`cameras.driveway.camera_fps > 0` (JSONata syntax — Uptime Kuma 2.x's
`json-query` monitor type). This is the health check the `blinkbridge`
incidents above kept flagging as missing — if `driveway`'s `camera_fps`
ever drops back to `0` (the exact symptom of `blinkbridge` silently
disabling again), this goes DOWN and pages instead of requiring someone
to notice days later. `maxretries: 2` / `retry_interval: 60s` gives a
brief grace window so a single transient blip doesn't page.

**Uptime Kuma had zero notification channels configured before this** —
every existing monitor could go red with nobody told, silently, possibly
for a long time. Added one: `ntfy - cabin alerts`, set as the account
default, reusing the same ntfy.sh topic `cabin_critical_event_alert`
already established (see `docs/ontology.yaml`) — not a second
subscription for you to add in the app. **Not yet attached to the
pre-existing monitors** (Homepage/HA/Frigate/Node-RED/Tailscale) — see
`DEFINITION_OF_DONE.md`'s punch list; a reasonable, cheap follow-up now
that a channel actually exists.

Built via direct SQLite manipulation of Uptime Kuma's own
`/app/data/kuma.db` (`monitor`, `notification`, `monitor_notification`
tables) followed by a container restart to load it — there's no simpler
config-as-code path in this Uptime Kuma version; the web UI is the
normal way to do this, but wasn't reachable from this session's browser
tool (private-IP access gate). Verified live: `SELECT ... FROM heartbeat
WHERE monitor_id=7` showed a real passing check
(`"JSON query passes (comparing 5.1 > 0)"`), not just a green icon
trusted at face value.

---

## Recovery check: boot summary, component heartbeats and the dead-man's switch

*Added 2026-11-03 (W-144). Design and every default decision: [`docs/governance/proposals/2026-11-03-recovery-heartbeat-service.md`](governance/proposals/2026-11-03-recovery-heartbeat-service.md). Use this section after any restart or outage, and whenever the Critical banner says "Recovery service not reporting".*

**What it is.** `cabin-recovery-heartbeat` is a root systemd service on the M920q, outside Docker. After each host boot it runs the checklist below once and sends one summary push. Every 60 seconds it probes each component; five misses in a row (5 minutes) is a CRITICAL push and a Critical banner entry for that component, cleared automatically after two good beats, with a reminder after 1 hour and then every 6 hours. It pings an external dead-man URL each cycle and sends a "stopped on purpose" notice when it is stopped. It writes `/var/lib/cabin-recovery/state.json`, which `cabin-backend` reads for the banner and the Monitoring section "Recovery and heartbeats".

**Run the recovery check by hand** (read-only, sends nothing; add `--notify` to also push the summary, which is also the way to test that a phone receives it):

```bash
sudo cabin-recovery-heartbeat check
```

It prints one line per check (`OK`/`WARN`/`CRIT`) and the same one-line summary the boot push carries. Exit status is 0 only when everything is clear.

**What the checklist covers.**

| Check | Passes when | Level if not |
|---|---|---|
| previous-shutdown | A clean-shutdown marker was left (a reboot or poweroff). No marker means power loss or a crash; stated in the summary, not a warning by itself | info |
| backend, postgres, kafka, mosquitto, zigbee2mqtt, frigate, blinkbridge, cloudflared, homeassistant, nodered | Container running and not unhealthy, plus a real answer where cheap (actuator `UP`, `pg_isready`, a broker message, Zigbee bridge `online`, HTTP reply) | CRITICAL |
| gateway | Default route exists and the router answers a ping | CRITICAL |
| internet | At least one of two ping targets or two HTTPS targets answers | CRITICAL |
| dns | One of two names resolves | CRITICAL |
| tailscale | `tailscaled` Running and a peer online (named peers in `HB_TAILSCALE_PEERS` must answer) | CRITICAL |
| public-url | Every `HB_PUBLIC_URLS` answers below HTTP 500 from the host (Cloudflare answers 530 when the tunnel has no connection) | CRITICAL |
| sshd | An OpenSSH service is active and port 22 is listening | CRITICAL |
| tailscale-ssh | Tailscale SSH is enabled | CRITICAL |
| `<name>-restarts` | Fewer than 3 daemon restarts | WARN |
| cabin-ui, family-hub, cabin-grafana, uptime-kuma, mediamtx | Container running and not unhealthy | WARN |
| cabin-event-ingest | Newest `cabin_event` under 15 minutes old (also proves Kafka to Postgres works) | WARN at 15 minutes, CRITICAL at 60 or if the query fails |
| telemetry-gap | Reported: time between the last event before boot and the first after | info |
| zigbee-devices | No device reports `offline` | WARN, devices named |
| frigate-cameras | No camera at 0 fps | WARN, cameras named |
| disk/storage, disk/ | Under 60% used (the storage monitor owns the 75% critical alert) | WARN at most |
| timer-backup-home, -configs, -services, -data | Timer active | WARN |
| cabin-storage-trim-agent.service, blinkbridge-watchdog.timer | Active | WARN |
| ntp | Clock synchronized | WARN |
| secrets-drift (also once a day) | `cabin-env-check` passes: deploy env files resolve and the password authenticates | WARN |

**Reading the pushes.** `Cabin restarted: all clear` (default priority): nothing to do. `Cabin restarted: needs a look` (high): warnings only, named. `Cabin restarted: PROBLEMS` (urgent): at least one component is down, named; the heartbeat then tracks it and sends `Cabin: <name> recovered` when it is back. `Cabin: <name> is down` / `STILL down`: a component missed its heartbeats. `Cabin: heartbeat STOPPED on purpose`: someone stopped the service; start it with `sudo systemctl start cabin-recovery-heartbeat`.

**What is and is not detected** (full table in the design note). The host service sees any component failing and any restart. If the heartbeat service itself dies or hangs, the backend sees a stale state file after 5 minutes and shows the Critical banner "Recovery service not reporting" (banner only, no push). **If the whole host is dead, nothing on the host can report it: only the external dead-man URL notices.** Until that is set up, a dead host is found by looking.

**Install once on the M920q** (Nate; an agent session cannot write there). Every step is safe to run again:

```bash
git -C ~/repos/FaceoftheCabin pull --ff-only origin main && cd ~/repos/FaceoftheCabin
sudo install -m 0755 scripts/host/cabin-recovery-heartbeat /usr/local/bin/cabin-recovery-heartbeat
sudo install -m 0755 scripts/host/cabin-env-check /usr/local/bin/cabin-env-check
sudo install -m 0644 scripts/host/cabin-recovery-heartbeat.service /etc/systemd/system/cabin-recovery-heartbeat.service
sudo touch /etc/cabin-recovery-heartbeat.env && sudo chmod 600 /etc/cabin-recovery-heartbeat.env
sudo grep -q '^HB_NTFY_TOPIC=.' /etc/cabin-recovery-heartbeat.env || grep -E '^CABIN_ALERT_NTFY_TOPIC=.+' cabin-orchestration-platform/infra/.env | sed 's/^CABIN_ALERT_NTFY_TOPIC=/HB_NTFY_TOPIC=/' | sudo tee -a /etc/cabin-recovery-heartbeat.env >/dev/null
sudo grep -c '^HB_NTFY_TOPIC=.' /etc/cabin-recovery-heartbeat.env
```

The last line prints `1` when the push topic is set and `0` when it is not (the topic was blank in `infra/.env` on 2026-10-12, W-51: set `CABIN_ALERT_NTFY_TOPIC` there first, or add `HB_NTFY_TOPIC=<topic>` to the env file by hand; without it nothing is pushed). It never prints the topic. Then try it before enabling, and fix any container or timer name that does not match this host by setting `HB_COMPONENTS`, `HB_EXTRA_CONTAINERS`, `HB_BACKUP_TIMERS` or `HB_HOST_UNITS` in the env file:

```bash
sudo cabin-recovery-heartbeat check
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now cabin-recovery-heartbeat
sudo systemctl status cabin-recovery-heartbeat --no-pager | head -5; sudo ls -l /var/lib/cabin-recovery/
```

Then do one controlled reboot (`sudo reboot`) and expect exactly one "Cabin restarted" push about 3 to 5 minutes after boot and no "heartbeat STOPPED on purpose" push. That confirms the shutdown detection on this host; if a stop notice arrives at reboot, tell the session that built this before relying on it.

The backend half (`CABIN_RECOVERY_ENABLED` is already set in `docker-compose.m920q.yml`) arrives with the normal backend deploy, which needs Nate's go. Until it deploys, the pushes work and the banner and Monitoring section do not.

**Dead-man's switch (W-56).** Two kinds of ping, so silence tells you which part is down: *host alive* (`HB_DEADMAN_URL`, every minute, no dependencies) and *platform healthy* (`HB_DEADMAN_PLATFORM_URL`, only while the backend and the Zigbee bridge both answered). Two ways to receive them; pick one.

*Cloudflare Worker `cabin-deadman` (source and tests in `cabin-orchestration-platform/infra/cabin-deadman-worker/`; contract in the design note).* Nate creates it in the Cloudflare dashboard: a KV namespace (put its id in `wrangler.toml`), a Worker `cabin-deadman` deployed from that folder with a cron trigger `*/5 * * * *`, binding `HEARTBEAT_KV`, and two secrets, `HEARTBEAT_TOKEN` (a long random string) and `NTFY_TOPIC`. Then on the host:

```bash
sudo tee -a /etc/cabin-recovery-heartbeat.env >/dev/null <<'EOF'
HB_DEADMAN_URL=https://cabin-deadman.<account>.workers.dev/ping/host
HB_DEADMAN_PLATFORM_URL=https://cabin-deadman.<account>.workers.dev/ping/platform
HB_DEADMAN_STOP_URL=https://cabin-deadman.<account>.workers.dev/stop/host
HB_DEADMAN_TOKEN=<the same value as the Worker's HEARTBEAT_TOKEN>
EOF
sudo chown root:root /etc/cabin-recovery-heartbeat.env && sudo chmod 600 /etc/cabin-recovery-heartbeat.env
sudo systemctl restart cabin-recovery-heartbeat
```

The token is sent only to hosts listed in `HB_DEADMAN_TOKEN_HOSTS` (default `.workers.dev`; add a custom Worker domain there), so a third-party monitor URL never receives it, and it travels on curl's standard input so it does not appear in `ps` output. The Worker stores each ping at most once every 4 minutes to stay inside the Workers KV free tier (1000 writes a day), so its `/status` ages are accurate to about 4 minutes, and its silence threshold is never lower than 8 minutes whatever `SILENCE_MINUTES` says. The token is sent only over `https://`, never to a URL with a user name in it, and `HB_DEADMAN_TOKEN` must not contain control characters (a token with a line break is refused and the ping reports failed).

*healthchecks.io.* A check with period 5 minutes and grace 5 minutes and an integration for where admins are reached; put its ping URL in `HB_DEADMAN_URL` (no token, no platform URL, or a second check for it). A deliberate stop calls `<url>/fail`.

Either way, silence of about ten minutes alerts, repeats hourly, and says when it is back. The ping URLs and the token are secrets: root-only env file, never git.

**SSH for non-interactive recovery checks (decision: option A, Nate, 2026-11-03).** The `sshd` and `tailscale-ssh` components watch that SSH is up. Reaching the host *without* a browser re-auth link uses a read-only user with a forced command (design note, "SSH for non-interactive recovery checks", has the options and the reasons). Nate applied this on 2026-11-03; the commands below are the record and the way to redo it on a new host (they need sudo). Option A, with an extra OpenSSH port because Tailscale SSH holds port 22 on the tailnet address:

```bash
sudo useradd --create-home --shell /bin/bash --comment "read-only recovery monitor" cabin-monitor
sudo install -d -m 700 -o cabin-monitor -g cabin-monitor /home/cabin-monitor/.ssh
echo 'restrict,command="cat /var/lib/cabin-recovery/state.json /var/lib/cabin-recovery/report.txt" ssh-ed25519 <PUBLIC KEY> cabin-monitor' | sudo tee /home/cabin-monitor/.ssh/authorized_keys >/dev/null
sudo chown cabin-monitor:cabin-monitor /home/cabin-monitor/.ssh/authorized_keys && sudo chmod 600 /home/cabin-monitor/.ssh/authorized_keys
printf 'Match User cabin-monitor\n  PasswordAuthentication no\n  AllowTcpForwarding no\n  X11Forwarding no\n  PermitTTY no\nMatch LocalPort 2222\n  AllowUsers cabin-monitor\n  PermitRootLogin no\n  PasswordAuthentication no\n  KbdInteractiveAuthentication no\n' | sudo tee /etc/ssh/sshd_config.d/cabin-monitor.conf >/dev/null
sudo sshd -t && sudo systemctl reload ssh
```

   The `Match LocalPort 2222` block makes the extra port usable by `cabin-monitor` only (no root, no passwords, no other account), even though the socket listens on every address. If the first block was already applied from an earlier version of this runbook, run the same `printf ... | sudo tee` line again to replace the file, then `sudo sshd -t && sudo systemctl reload ssh`, and confirm with `sudo sshd -T -C user=root,host=x,addr=1.2.3.4,laddr=100.77.44.113,lport=2222 | grep -Ei '^(allowusers|permitrootlogin)'` (expect `allowusers cabin-monitor` and `permitrootlogin no`).

   Then open port 2222. **How depends on how OpenSSH is started, and a `Port 2222` line is ignored on Ubuntu 24.04**, where `ssh.socket` (socket activation) owns the listening ports; this is what a first attempt on 2026-11-03 hit ("Connection refused" on 2222 while 22 answered). Check which applies, then do the matching step:

```bash
systemctl is-active ssh.socket
```

   If it prints `active` (expected on Ubuntu 24.04), add the port to the socket:

```bash
sudo mkdir -p /etc/systemd/system/ssh.socket.d
printf '[Socket]\nListenStream=\nListenStream=0.0.0.0:22\nListenStream=[::]:22\nListenStream=0.0.0.0:2222\nListenStream=[::]:2222\n' | sudo tee /etc/systemd/system/ssh.socket.d/cabin-monitor.conf >/dev/null
sudo systemctl daemon-reload && sudo systemctl restart ssh.socket
```

   **Name every address.** A bare `ListenStream=2222` binds IPv6 only here, because Ubuntu's `ssh.socket` sets `BindIPv6Only=ipv6-only`; `ss` then shows only `[::]:2222`, and a connection to the IPv4 tailnet address (`100.77.44.113`) is accepted and closed before the SSH banner ("kex_exchange_identification: write: Connection refused"), which is exactly what the first attempt on 2026-11-03 did. The leading empty `ListenStream=` clears the default before the four explicit addresses. Expect four listeners (`0.0.0.0:22`, `[::]:22`, `0.0.0.0:2222`, `[::]:2222`).

   Otherwise (`inactive`), add the port to the daemon instead:

```bash
printf 'Port 22\nPort 2222\n' | sudo tee /etc/ssh/sshd_config.d/cabin-monitor-port.conf >/dev/null
sudo sshd -t && sudo systemctl restart ssh
```

   Either way, confirm both ports listen (open sessions keep running through the restart; Tailscale SSH on port 22 is served by `tailscaled`, not by this service):

```bash
sudo ss -ltn | grep -E ':(22|2222) '

```

**Using the monitoring key (installed and verified 2026-11-03).** Verified from `ILikeTheLights` over Tailscale: the key connects on 2222 as `cabin-monitor` and runs only the forced `cat` (it printed `No such file or directory` for both files, as expected until the recovery service is installed and has written them; the content itself has not been seen yet). Without the key the host answers `Permission denied (publickey)`. The key pair was generated on the Windows PC `ILikeTheLights`, where the agent sessions run. The private key is `%USERPROFILE%\.ssh\cabin-monitor_ed25519` (no passphrase so checks can run unattended; permissions limited to the signed-in account; never in git). Only the public half went to the host. Fingerprint: `SHA256:dKY+MgpLiYvJgsOLuMVNRRvSqiOCyPDpskIegtiI33E`. The M920q's tailnet address is `100.77.44.113` (name `nates-little-m920q.tailb20f8b.ts.net`; the short name `cabin-hub` only resolves where MagicDNS search domains are set, which this PC does not have). To read the cabin's state:

```powershell
ssh -T -i "$env:USERPROFILE\.ssh\cabin-monitor_ed25519" -p 2222 -o IdentitiesOnly=yes -o BatchMode=yes cabin-monitor@100.77.44.113
```

It prints the live component state (JSON) and the last boot check report, and nothing else: the key is forced to run one `cat` and has no shell, terminal or forwarding. **Path change (2026-11-03, review fix):** the state folder moved from `/storage/archives/cabin_event/.recovery` to the root-only `/var/lib/cabin-recovery`. A host whose key was installed before the move updates the forced command once (safe to repeat): `sudo sed -i 's#/storage/archives/cabin_event/.recovery#/var/lib/cabin-recovery#g' /home/cabin-monitor/.ssh/authorized_keys`. An old `/storage/archives/cabin_event/.recovery` folder, if one exists, can be removed.

It cannot run a new check or fix anything; for that, use the owner's Tailscale SSH (`ssh nate@nates-little-m920q.tailb20f8b.ts.net`). If live diagnostics are wanted later, add a sudoers entry limited to `cabin-recovery-heartbeat check` for this user rather than widening the key.

*Backup.* The key is read-only and revocable, so losing the PC costs one regeneration, not an incident. An optional copy can go in the password manager as a Secure Note ("cabin-monitor SSH key"). Vaultwarden is not installed on the cabin host yet (the `vaultwarden` service in `docker-compose.m920q.yml` has not been deployed), so until it is, use whatever password manager Nate already uses, and if Vaultwarden is later hosted on the M920q remember it cannot be reached during a cabin outage, which makes it a backup only. Do not put the private key in git or in `ansible/group_vars/cabin/vault.yml` (that vault is for values templated into `.env`).

*Revoke or rotate.* On the host: `sudo rm /home/cabin-monitor/.ssh/authorized_keys` (revokes at once), or `sudo userdel -r cabin-monitor` to remove the user. To rotate, generate a new pair with `ssh-keygen -t ed25519 -N '' -f <path>`, replace the line in `authorized_keys` with the new public key, then delete the old private key. Verify with the command above: a successful print is the check, a `Permission denied (publickey)` means the old key is revoked.

*Troubleshooting.* `Connection refused` or an immediate close on 2222 with 22 working: the port was not opened, or only on IPv6 (`ssh.socket` notes above; check `sudo ss -ltn | grep 2222` shows `0.0.0.0:2222`). `PTY allocation request failed` is harmless (terminals are disabled for this key); `-T` suppresses it. `Permission denied (publickey)`: wrong key, or `authorized_keys` ownership or mode (it must be `600`, owned by `cabin-monitor`). `No such file` from the `cat`: the recovery service has not yet written `state.json` (not installed, or still in its first minute). A hang: Tailscale is down on this PC or the host, and the `tailscale` and `internet` heartbeats should already say so.

**Tuning** (in `/etc/cabin-recovery-heartbeat.env`, then restart the service): `HB_MISS_LIMIT` (5), `HB_INTERVAL` (60 s), `HB_RECOVER_OKS` (2), `HB_REPAGE_FIRST` (3600 s), `HB_REPAGE_EVERY` (21600 s), `HB_BOOT_GRACE` (180 s), `HB_BOOT_RETRY` (120 s), `HB_PUBLIC_URLS`, `HB_PING_TARGETS`, `HB_HTTPS_TARGETS`, `HB_DNS_NAMES`, `HB_TAILSCALE_PEERS`, `HB_NOTIFY_HOOK` (an executable called as `HOOK LEVEL TITLE MESSAGE`, for email or SMS). Backend: `cabin.recovery.staleAfterSeconds` (300).

**Stopping it for maintenance.** `sudo systemctl restart cabin-recovery-heartbeat` (an upgrade, a settings change) does not page and does not tell the dead-man the heartbeat ended; `sudo systemctl stop` pages by design (that is the "heartbeat stopped" notice). There is no maintenance mute yet. Stopping a monitored container for more than 5 minutes also pages.

**Tests.** `bash scripts/host/test_cabin_recovery_heartbeat.sh` (see the test file for the count; against stand-in `docker`, `curl`, `systemctl`, `ping` and `tailscale`; needs Linux), `node --test` in `cabin-orchestration-platform/infra/cabin-deadman-worker` (12 checks), `RecoveryHeartbeatServiceTest`, `RecoveryControllerTest`, `ActiveAlertServiceTest`, and `ui/src/RecoveryStatus.test.jsx`.

## Incident Response — quick triage

0. **The cabin restarted or lost power, or the banner says "Recovery service not reporting"**: run `sudo cabin-recovery-heartbeat check` and read
   [Recovery check](#recovery-check-boot-summary-component-heartbeats-and-the-dead-mans-switch) first; it is the codified version of the checks below.
1. **Public site unreachable** — check `docker ps` for `cloudflared`
   first; a crashed tunnel container is the most common single cause.
   `docker restart cloudflared` if it's not running.
2. **A feature "isn't syncing"** — check the browser's Network tab for
   the actual request/response, not just that the UI looks broken. A
   surprising number of real bugs in this project (see Known Issues
   above) looked like application bugs but were actually silent
   network-layer failures invisible to `curl`-based testing.
3. **`cabin-backend` returns 401 unexpectedly** — check
   `GoogleAuthInterceptor`'s OPTIONS bypass is still in place (see Known
   Issues) before assuming it's a token problem.
4. **A container won't start after a config change** — check the
   relevant service's logs first (`docker logs <container> --since 1m`),
   and confirm the config file is valid before assuming the container
   itself is broken.
5. **Data-loss / telemetry-gap triage** — a device (or a whole class of
   devices) has a real gap in `cabin_event`/Sensor History with no
   corresponding error anywhere obvious. Generalized from the 2026-09-13
   Zigbee mesh incident above — work this list in order, don't guess:
   1. **Is the source actually still alive?** For Zigbee: `docker logs
      zigbee2mqtt --since 5m` (or `mosquitto_sub -t 'zigbee2mqtt/#' -v`
      for a few seconds) — if it's still publishing real device topics,
      the source is fine and the break is on `cabin-backend`'s ingestion
      side. For HA-polled devices, check `HA_TOKEN`/`HOME_HA_TOKEN`
      health first (see the HA_TOKEN pin in the ontology decisions
      artifact) — that failure mode is already well-documented and has
      recurred before.
   2. **Is `cabin-backend` even receiving anything?** Check
      `docker logs cabin-backend --since 5m | grep -i 'messageArrived\|
      MQTT message arrived'` — `Zigbee2MqttAdapter` and `MqttBridgeService`
      each log a liveness counter/debug line per message. A count that
      never advances while the source (step 1) keeps publishing means
      the MQTT client itself is stuck — check for a stable (not
      `UUID.randomUUID()`-suffixed) client id first, since that's the
      exact bug this incident found.
   3. **Is the device just not *known* yet?** For Zigbee specifically,
      `mosquitto_sub -t 'zigbee2mqtt/bridge/devices' -C1` should return
      every real paired device, not just `Coordinator` — if it doesn't,
      Z2M's own retained device-list has gone stale (its on-disk
      `database.db` is usually still fine; check it before assuming a
      device un-paired). `docker restart zigbee2mqtt` forces a fresh
      republish and is safe -- it does not re-pair or erase anything.
   4. **Recovering the gap itself**: check whether the *source*'s own
      logs cover the missing window before assuming it's unrecoverable
      (`docker logs <source-container>`, no `--since`, to see how far
      back retention actually goes) — Zigbee2MQTT's own `docker logs`
      output carried real historical readings for this incident's whole
      outage window. `cabin_event` itself has **no** live-tier backup of
      its own (see "Database & Storage" above — only rows already aged
      into the 3-month archival tier reach `/storage`) — a source-side
      log is often the *only* recovery path for anything still in the
      hot tier.
   5. See the matching Tiny Helpdesk KB entries
      (`entityRef: zigbee2mqtt_bridge`/`cabin_event_ingestion`,
      `data_recovery_pipeline`) for the same playbook, queryable locally
      through Ollama with zero internet connectivity.

---

## Disk space alerts (W-11)

`cabin-backend` watches two disks and raises an event when one crosses a line: the HDD `/storage` (the cold tier, `storage-hdd`) and the NVMe `/` (the hot tier, `root-nvme`). At 80% it publishes a WARN `STORAGE_THRESHOLD` event, at 90% a CRITICAL one; a `STORAGE_CLEARED` follows when the disk falls 3 points below the line. The event appears in Rules & Alerts' 24-hour list with what to do, repeats every 24 hours while the disk stays above the line, and does not repeat because of a deploy. If `CABIN_ALERT_NTFY_TOPIC` is set it is also pushed to the phone; **it was blank on 2026-10-12, so until W-51 S1 the in-app list is the only place it shows.**

Check it by hand against the host: `GET http://<m920q>:8090/api/system/storage` should match `df -h /storage /` (the HDD figure comes through the archive mount `/app/archives/cabin_event`, which reports the whole `/storage` filesystem). Change the lines with `STORAGE_WARN_PERCENT`, `STORAGE_CRITICAL_PERCENT`, `STORAGE_RENOTIFY_HOURS` in `infra/.env` (the compose file must pass them through), or switch it off with `STORAGE_MONITOR_ENABLED=false`.

**It never deletes anything.** When it fires, the owner decides: prune old nightly backups with `scripts/prune-storage-backups.sh` (dry run first), review recording retention, check `docker system df`. BI telemetry is never removed without a warning (`docs/STORAGE_ARCHITECTURE.md`).

### Camera Health tile: idle Blink cameras read "Idle", not "No signal" (2026-10-21)

`driveway` and `home_aldrich_front` are motion-gated Blink relays: Frigate reports exactly 0.0 fps for them until Blink's cloud sees motion, so the Monitoring "Camera Health" tile showed "No signal" for a healthy idle camera. `GET /api/frigate-metrics` now adds `motionGated` per camera (true for the keys of `cabin.devices.cameras.blinkCameraMap`, the same set the Frigate-stats heartbeat in `MqttBridgeService` uses), and the tile shows "Idle · waits for motion" for those at 0 fps. A continuous camera (`cabin_outside_reolink`) at 0 fps still reads "No signal". The panel also lists only cameras for its own site (`home_` prefix = Home), so `home_aldrich_front` no longer shows under Cabin. Design: `docs/governance/proposals/2026-10-19-blink-camera-health-design.md`.

## Aurora visibility and alert tiles (C2)

Monitoring shows two aurora tiles at the Cabin. The percentage tile binds the Home Assistant Aurora entity
(`sensor.aurora_visibility_visibility`, device `ha-cabin-sensor-aurora-visibility-visibility`, unit `%`).
A bare percent sensor, another site or a differently named entity gets no tile. The tile always says
"NOAA estimate, freshness unknown": the Home Assistant bridge does not expose NOAA's observation or
forecast-valid times, and the discovery poll time is not a provider time. A missing, non-numeric or
out-of-range value reads "unavailable", never 0%.

The alert tile binds `binary_sensor.aurora_visibility_visibility_alert` (device
`ha-cabin-binary-sensor-aurora-visibility-visibility-alert`) and reads the attribute `value`.
The backend sets it to `on` or `off` from Home Assistant's state for the entities listed in
`EXPOSED_BINARY_VALUES` (`HomeAssistantDiscoveryService`), and to `unavailable` for any other state.
Device reads need no sign-in, so add an entity to that list only when its value is public provider data;
never a door, motion or occupancy sensor. On or Off reflects the threshold configured in the Home
Assistant Aurora integration; Cabin sets no threshold and raises no alarm from it. Both tiles carry the same note. A disabled device
gets no tile. Do not read ONLINE as "alert off".

If a tile reads "unavailable": check the entity's state in Home Assistant, then that discovery has run
since the last backend restart. If Home Assistant cannot be reached, the last reported value stays on
the tile, which is why both tiles say freshness is unknown. Still open for a later PR: provider
timestamps, a freshness policy, closed-vocabulary and Java parity, and first-enrollment defaults in
the shared preferences.

## PM2.5 sensor tile (SEN66 slice)

A Home Assistant `sensor` entity with `device_class` `pm25` and the unit µg/m³ (written with the Greek
mu U+03BC or the micro sign U+00B5, or `ug/m3`) is discovered as `PM2_5_SENSOR` and stores the field
`pm2_5`. Nothing is converted. It is a mass concentration: no air quality index is computed, no
threshold or alarm applies, and `airQualityIndex` is never written from it. PM1, PM4, PM10 and any
other unit stay generic entities.

A new entity arrives as a disabled candidate: enable and assign it in Device Manager to get the tile.
A device someone already configured keeps the type it was given; change the type there. History starts
at the first reading stored under `pm2_5`; earlier generic readings are not backfilled. The bridge
gives no source reading time, so the tile says "freshness unknown". An unavailable, non-numeric or
negative state shows a dash, not zero.

## Electrical reading digits (W-176)

Power, energy, current and voltage use the shared precision in `ui/src/readingFormat.js` on the
Monitoring card and in the device detail view: at most 2, 3, 3 and 2 decimals, with trailing zeros
dropped. A nonzero value that would round to zero keeps two significant digits. The device detail
tooltip shows the stored value. Stored values, API payloads and rules are unchanged. If a long number
still appears, find the view that prints the attribute without `formatReading` or `formatAttribute`.

## VOC and NOx index tiles (SEN66 slice)

Two Home Assistant entities are bound by exact site and id in `INDEX_CHANNELS`
(`HomeAssistantDiscoveryService`): `sensor.box_3_sen66_voc_index` and `sensor.box_3_sen66_nox_index`
at the cabin. Nothing is classified from a name. They become `VOC_INDEX_SENSOR` and `NOX_INDEX_SENSOR`
and store `voc_index` and `nox_index`.

Each value is a Sensirion relative index from 1 to 500. It has no unit, is not ppb or ppm, and is not an
air quality index; `airQualityIndex` is never written from it. No threshold or alarm applies. A value
outside 1 to 500 (0 is the sensor's "not ready"), an unavailable state, or a unit or device_class on a
bound entity stores nothing and removes the last value.

A new entity arrives as a disabled candidate: enable and assign it in Device Manager to get the tile. A
device someone already configured keeps its type. If a tile is missing after a rename in Home Assistant,
add the new id to `INDEX_CHANNELS`. The catalog comparison shows these two as different from the rules,
because the binding is not a rule. History starts at the first stored reading.

## Meaning bands (W-177 P2)

`docs/ontology/attention-profiles.yaml` is the only place a band number is written. It holds the five pilot
profiles (`indoor-rh`, `ambient-local`, `freeze-precaution`, `co2-ventilation`, `battery-local`) and
`aurora-forecast`. After an edit, raise that profile's `version`, then run
`python scripts/ontology/generate_attention_profiles.py` and commit `ui/src/attentionProfiles.json`. The
generator refuses gaps, overlaps, a boundary that differs from the named `normal_range` in
`docs/ontology.yaml`, and a temperature profile that narrows the freeze alert below 3.3 C. The catalog gate
runs its tests. It does not compare a changed band with the previous version: the reviewer checks that.

`bandFor` in `ui/src/bandFor.js` evaluates a stored value before display rounding. Only the humidity tile
line below calls it, and it does not raise, clear or change any alert. Normal needs a reading proven current. No profile defines
a freshness limit, so without a `maxAgeMs` from the caller a value inside the Normal range is
`unclassified` with reason `freshness_unknown`. VOC and NOx indices have no profile.

`aurora-forecast` copies Home Assistant's default threshold. The core aurora binary sensor is on when the
forecast is strictly greater than `forecast_threshold` (default 75). If someone sets that option in Home
Assistant, change the profile too; nothing reads the option automatically.

## Check-in windows and reading freshness (source-reviewed 2026-11-30)

How the running code decides that a device is late, and what is designed but not built.

**Window, first match wins** (`DeviceHealthMonitor.staleThresholdFor`):

1. The device attribute `expectedCheckinMinutes`. The only writer is `Zigbee2MqttAdapter`: 1560 for
   `power_source` battery, otherwise it removes the attribute. No add or edit endpoint accepts it.
   A person's declared interval (W-181, below) is separate and never changes this window.
2. A `z2m-` device: battery (power source, or a battery attribute) 1560 minutes, otherwise 10.
3. By `DeviceType`: `CAMERA` 5; `THERMOSTAT`, `LOCK`, `SMOKE_ALARM`, `CO_ALARM`, `DISHWASHER`,
   `WASHING_MACHINE`, `DRYER`, `POWER_METER` 15.
4. Everything else 30.

LATE is past the window and MISSED is past three times it. Disabled or unaccepted devices are not
monitored. `CO_SENSOR` is exempt. Past the window, a successful direct Home Assistant fetch, or a
telemetry event within `cabin.deviceHealth.telemetryLivenessWindowMinutes` (30), also counts as on
schedule. Read the result at `GET /api/devices/checkin-details` (`expectedMinutes` per device).

**Limits.**

- `lastSeen` for a Home Assistant entity is the poll time (`cabin.homeassistant.discovery-interval-ms`,
  default 60 seconds), including for an `unavailable` state. The adapter keeps no source timestamp. The
  window therefore says the bridge saw the entity, not that the reading is new.
- The window belongs to a device or service row, not to a measurement type.
- The device lookup (`cabin-discovery`) runs only when a person starts it. Its result carries no
  check-in interval, and registering or editing a device does not require it.
- `docs/ontology/device-catalog.json` records the same per-type defaults, held equal to the code by
  tests. The monitor does not read the catalog.
- `bandFor` has no freshness limit of its own. A tile that uses it must pass one. Using the check-in
  window for it is a proposal, not yet ruled.

**Designed, not built** ([roadmap](governance/proposals/2026-11-14-ontology-drives-device-adds-roadmap.md),
D29 and the backlog): unknown devices held until the catalog matches them (W-162), the check-in window
read from the catalog (W-163), and source staleness from a source-reported time for the Kidde unit
(W-171). D29 is recorded and still waits for Nate's direct confirmation. A required online lookup at add
or edit that fetches check-in intervals was not found in these records or in the code.

**Declared interval and its source (W-181).** `checkin-details` also carries `source` (`declared`, `adapter`,
`catalog_default`, `unknown`) and, only for the first two, `freshnessMinutes`: how long a reading may be called current.
A signed-in person who may edit (not a Viewer, guest or demo session) sets it with `PUT /api/devices/{id}/checkin-interval` (`{"minutes": 1..10080}`) or the device edit
screen, and clears it with `DELETE`. It is stored in `device_checkin_declaration` with who and when; who is not returned
by any open route. It changes freshness only, never LATE or MISSED. For leak, valve, lock, CO and smoke types it may not
exceed the check-in window. If the declarations cannot be read, `source` is `unknown` and no
`freshnessMinutes` is sent, so nothing is judged current from a possibly longer interval; lateness keeps answering. A removed device keeps its row. No interval is looked up online.

## Device state after a backend restart

Live device state is held in memory. At startup, `LastReportRestore` gives each MQTT device that has not
reported yet its newest `TELEMETRY` row from the last 7 days: readings and that row's time as last seen. A
broker's retained replay is not a report: values and state it already set are kept, and the time is still
restored. The row is `ALARM` if it already was, or its combined values hold a leak, smoke or alarm flag;
otherwise an unheard `UNKNOWN` row becomes `ONLINE`. It publishes no event. A write assembled before the
restore and applied after it still carries the start time; the registry keeps the restored time and lays
that write's values over the restored ones, or ignores them if a live report has arrived since. The check-in monitor
then judges the real time, so a long-silent device reads late or not responding. Home Assistant rows are not
restored; the next poll (about a minute) reads them.

A row with no report since startup carries `awaitingFirstReport`. The app shows "Waiting for report" instead
of `UNKNOWN`, and does not show the start time as Last seen. Cameras and network-scan rows send no
`TELEMETRY`, so they stay waiting until their own adapter updates them. If many sensors wait after a deploy,
look for "Restored the last report for" in the backend log.

## Humidity band on a Monitoring tile (W-177 P3)

A tile shows a band line only when its device id is in a profile's `bindings`; today that is
`indoor-rh` on `z2m-temp_kitchen`. To add one, edit `docs/ontology/attention-profiles.yaml`, run the
generator and commit the JSON. Bind only a sensor that measures indoor room air.

The freshness limit is the device's check-in window (`expectedMinutes` from
`/api/devices/checkin-details`, 26 hours for a battery sensor; ruling #244 7289203449). The report time is
the newest telemetry row that carries the value on screen, read from `/api/events`, which needs a signed-in
session. Signed out, with a demo link, or when no row matches, a value in the Normal range reads
"not classified"; Watch and Alert still show, marked "freshness unknown".

The report time is when the device last reported. Zigbee2MQTT sends the whole cached state with each report,
so it is not proof that humidity was measured at that moment. A retained replay after a backend restart is
not logged as a report; a cached state that Zigbee2MQTT itself republishes would be.

The Signal theme adds the W-109 chip icon and colour to the line; other themes show the words. The tile
border still shows device state only. If the line is missing, check the device id and that the tile is the
native Zigbee device, not its Home Assistant entity.

---

## Monitoring tile order (drag and saved view)

Tiles on Monitoring can be dragged with a mouse, finger or pen only while **Reorder** is on (the button at
the top of Monitoring > See); otherwise they select, copy and open as normal. When the build flag
`MONITORING_PREFERENCES_ENABLED` is on (the default in `docker-compose.m920q.yml`), the server keeps each
location's card order and visibility: a drop by a signed-in account that can write saves it for everyone
(`PATCH /api/devices/monitoring-preferences?location=`). Signed-out and view-only screens keep their own
order in the browser. No flag removes Reorder or stops it working. A failed save turns Reorder off and
shows why. If a screen says "Saved order unavailable",
the preferences read failed: check the `cabin-backend` log; the screen keeps working with its own order.
With Reorder on, a tile cannot be dragged while it is in alarm or critical, or while its section is saving.
