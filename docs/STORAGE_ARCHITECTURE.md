# Storage architecture

Where the M920q's data lives, which disk is which tier, what must never be dropped, and what is disposable. Numbers are from the live host on **2026-10-10** (read-only checks) unless stated. Written after `/storage` was found 94% full while sizing recording retention (W-8).

## The two disks

| Disk | Mount | Size | Role | Holds |
|---|---|---|---|---|
| NVMe SSD | `/` | 938 GB, 17% used (740 GB free) | **Hot tier** | Docker (images 58 GB, volumes 18 GB including Postgres `infra_cabin_pgdata`, build cache 43 GB), the OS, `/home` (18 GB, 13 GB of it `poc1-work`) |
| Rotational HDD | `/storage` | 916 GB, **94% used** (57 GB free) | **Warm and cold tier**, and bulk storage | Frigate recordings, telemetry archives, service configs, backups |

**The M920q's HDD (`/storage`) is the cold-storage tier** (Nate, 2026-10-10; `TelemetryArchivalService` has said the same since 2026-08-25). Anything long-lived and bulky goes there, and nothing that needs fast random reads (Postgres) does. A different deployment may use other hardware or a cloud bucket for cold storage; `EXECUTION_PLAN_2026-08-07_template-theme-camera.md` §4c names a `cold_storage_backend` ontology entity (`local_disk | s3_compatible | other`) for that. It is planned and **not yet in `docs/ontology.yaml`**. In this deployment its value is the local disk `/storage`.

## What is on `/storage` today (813 GB used)

| Path | Size | What |
|---|---|---|
| `/storage/backups/` | **640 GB** | Nightly rsync snapshots by four systemd timers (`backup-home`, `backup-configs`, `backup-services`, `backup-data`), run by `/usr/local/bin/backup-modular`. **No pruning** until W-48: 101 full copies of `/home` (577 GB, mostly the 13 GB `poc1-work`), about 100 of `/storage/services` (35 GB), plus one 29 GB system copy from 2026-06-29 |
| `/storage/cameras/frigate/recordings/` | 172 GB | Frigate continuous (5 days) and alert/detection (10 days, mode motion) recordings. The Reolink's 4K main stream measures **27 to 40 GB per day** (Frigate's own bandwidth figure, 6.3 GB per day, understates it; the old 80 to 160 GB estimate overstated it) |
| `/storage/archives/` | 0.43 GB | Telemetry cold copies, see below |
| `/storage/archives/weather/` | not yet measured | Outdoor weather cold copies (added 2026-10-29, `docs/OUTDOOR_WEATHER_BASELINE.md`): a raw download per run and a monthly CSV per location and station, written by `cabin-backend` through the bind mount `/app/archives/weather`. Nothing deletes them, and the same rows are in the Postgres table `outdoor_observation` |
| `/storage/services/` | 0.64 GB | Home Assistant, Zigbee2MQTT, Frigate config, Node-RED, mosquitto, uptime-kuma |

## Telemetry: the data that must be kept

The readings behind the BI metrics (temperature, humidity, presence, CO2, leak, battery and the rest) are `TELEMETRY` rows in Postgres `cabin_event`, plus the discrete events (`PRESENCE_CHANGED`, `KIDDE_CO_ALARM_CHANGED`, ...).

| Tier | Where | Detail |
|---|---|---|
| Hot | Postgres on the NVMe | 36-month window (`cabin.telemetryArchival.hotRetentionMonths`, raised from 3 on 2026-11-15 so the full history stays queryable and exportable from Postgres). 515 MB for 755,000 rows over 70 days, about 13,800 rows (about 7 MB) per day: roughly 2.5 GB per year. Telemetry is tiny next to video |
| Cold | `/storage/archives/cabin_event/` | Monthly: whole months older than the hot window are written as gzipped JSONL, then **deleted from the live table** (cron `0 0 2 1 * *`, the 1st at 02:00). Hourly additive copy to `incremental/incremental-YYYY-MM-DD.jsonl` since 2026-09-14 |
| Independent copy | `infra/telemetry-backup-agent/` (D19 Option B) | Documented in `MAINTENANCE.md`, but **no such container and no `/storage/telemetry-backup/` existed on 2026-10-10**. Both copies above depend on `cabin-backend` being alive |

### Exporting the full history (2026-11-14)

The telemetry in all three places above (live Postgres table, monthly `.jsonl.gz` archives, hourly incremental copy) can be downloaded as one de-duplicated set, with no day limit. The 60-day cap on the Monitoring history chart (`cabin.history.max-days`) does not apply to it.

**Endpoint.** `GET /api/events/export`, administrator only. A caller who is not signed in gets 401; a signed-in caller who is not an administrator, a guest link and a demo link get 403 (see the "Telemetry export (full history)" row in `docs/ai-assistant/user-guide/access-and-storage.md`, which a test keeps in step with the code). Parameters, all optional:

| Parameter | Meaning |
|---|---|
| `from`, `to` | `from` inclusive, `to` exclusive; an ISO instant (`2026-08-01T00:00:00Z`) or a UTC date (`2026-08-01`). Default: everything |
| `deviceId` | Comma-separated exact device ids. Default: every device |
| `field` | Comma-separated payload fields to keep (`temperature,humidity`). Rows with none of them are dropped. Default: the whole payload |
| `format` | `jsonl.gz` (default), `jsonl`, `csv.gz`, `csv`. CSV is long format, one line per payload field: `time,eventId,deviceId,severity,field,value` |

JSONL rows have the same shape as the archive files: `eventId`, `time`, `deviceId`, `eventType`, `severity`, `payload`. Only `TELEMETRY` rows are exported (camera, workflow and discrete state-change events are not), and outdoor weather is not included: it is in `outdoor_observation` and `/storage/archives/weather` and is a separate download if the review needs it.

**How it merges the tiers.** The range is read one UTC month at a time. For each month the export reads that month's archive file, then the live table, then the incremental files written in that month and the week after it, and writes each `eventId` once. A row that is in two places (an incremental row still in Postgres, or an archive written just before a failed delete) is counted once. Memory holds only the current month's id set and one page of 5,000 rows, so a multi-year export does not load into memory. Output is grouped by month, ascending; inside a month it is archive rows, then live rows, then incremental-only rows, so sort by `time` after loading if strict order matters. A malformed line in an archive file is skipped and counted in the backend log (counts only, never values); an unreadable file aborts the download rather than returning a quietly short one.

**Script.** `scripts/export_telemetry.py` (Python 3.8+, standard library) downloads one file per UTC month. Keep `manifest.tsv` (month, rows, bytes, SHA-256, file) and the hidden `.telemetry-resume.json` together with the downloads. The latter stores hashes of the source and filters and of each bounded request, plus completion and file information. It stores no raw URLs, filters or authorization headers.

- **Resume.** Use one writer per directory. Before downloading anything, the script checks for untracked exports, checks the manifest against the resume metadata and verifies the size and SHA-256 of each requested existing file. A conflict exits with code 2 before writing. An identical closed-month request skips the download. A month still open when requested is fetched again, including once after it closes. Its exclusive end can advance with the same start and filters. Adding new months is safe when all overlapping chunks match.
- **Change selection or migrate.** Use a new, empty `--out-dir` for a changed source, device list, field list, or incompatible date boundary. Keep the spelling and order of filters stable. An older export without resume metadata cannot prove its original selection. Preserve that directory and download into a fresh one. Do not manufacture metadata from timestamps. Narrowing a run to a subset of whole months leaves other months in the folder, so concatenate only the files you intend to include.
- **Recover late data.** A matching digest proves local integrity only. To pick up historical corrections or backfills, repeat the affected range in a fresh directory and compare the results before using them. Rerunning in the old directory skips verified closed months.
- **Transfer checks.** The script checks the received byte count against a single valid Content-Length when supplied. It rejects partial HTTP 206 responses and zero-byte gzip responses and reads each gzip stream through its trailer. A valid compressed empty stream or empty plain response can represent zero rows. Without an authoritative length, a clean early end of plain data or a valid gzip stream containing only some rows can go undetected. Local hashes cannot prove that the server returned all requested rows. HTTP failures report the status without echoing the response body. Use a fresh directory for exports made by the earlier draft without these checks.
- **Interruption.** A failed transfer can leave a `.part` file. Rerun the same command to retry. Each verified download, resume index and manifest is replaced separately. A stop between these replacements can leave an untracked file or inconsistent metadata. Preserve that output and use a fresh directory if preflight refuses it. Do not combine old and new copies of the same month.

```bash
# token: an administrator CabinSession token (never on the command line, never printed)
export CABIN_SESSION_TOKEN="$(cat ~/.cabin-token)"
python3 scripts/export_telemetry.py --out-dir ./telemetry-export
```

Options: `--from` and `--to` (days, default the last four years to tomorrow), `--format`, `--device-id`, `--field`, `--token-file`, `--auth-scheme Bearer` (for a Google access token), `--base-url` (default `https://api.unicornpingpong.com`, or `CABIN_API_BASE`). To join the months into one file: `zcat telemetry-export/telemetry-*.jsonl.gz | gzip > all.jsonl.gz`.

**Tested** by `TelemetryExportServiceTest` (Postgres in Testcontainers plus real archive and incremental files: hot only, cold only, hot and cold overlap, empty range, range edges, filters, CSV, paging across a page boundary), `TelemetryExportAccessTest` (the real auth interceptor in front of the real route: unauthenticated 401, every non-administrator 403) and `scripts/test_export_telemetry.py`, run on every pull request by `.github/workflows/telemetry-export-tests.yml`.

### The dump-warning rule (Nate, 2026-10-10)

**BI telemetry is never deleted, archived-and-deleted or "dumped" without a warning first.** When the amount gets large, the system tells the owner what it is about to remove (how much, which range, where the cold copy is) and waits, rather than deleting on a schedule. The monthly archive-and-delete job above is exactly such a dump, and **today it has no warning**. At current volume it is small, so "massive" has to be defined by the owner (a size or row-count threshold on the live table, or on the archive directory). Tracked as **W-49**.

## What is disposable

- **Recorded video.** Nate, 2026-10-10: he reviews the cameras himself, anything he wanted is already downloaded, and he is fine losing stored video. What the cabin claim needs is the **presence history**, not footage. Retention stays at the configured 5 days continuous and 10 days alerts/detections (W-8); no purge of existing video is needed once backups are pruned.
- **Old nightly backups, and anything regenerable inside them** (`poc1-work`, build tools, caches, the GitHub runner).

## Rules for any session touching storage

1. Check `df -h /storage` and `/` first. A volume above 60% is a finding, not background.
2. Size before you propose: `du` the real directories and say which tier each belongs to. Do not assume.
3. Telemetry follows the dump-warning rule above. Video and backups do not, but are still removed oldest-first and never while a dry run has not been read.
4. Permanent deletion of files is run by the owner. Prepare a script that lists first and removes only with `--apply` (see `scripts/prune-storage-backups.sh`), and say what it will not touch.
5. Anything bulky and long-lived goes to `/storage`; anything that needs fast random I/O stays on the NVMe.

## Retiring self-hosted apps

At iteration close and major deliveries, PMO compares deployed services with
the product inventory. Flag unused, replaced, duplicate or disproportionately
costly apps using usage, resource and dependency evidence. Check seasonal,
standby and recovery roles. Record keep, right-size or retire with a reason
and owner. Low activity alone never authorizes removal.

For each approved retirement, the service owner follows this order.

1. **Inventory before shutdown.** Identify consumers, deployment and restart
   sources, containers, image tags and digests, named and anonymous volumes,
   bind mounts, networks and scheduled jobs. Record disk usage by tier.
   Identify shared resources and rollback dependencies, including stopped
   containers. Hold anything with uncertain ownership.
2. **Back up first.** Save configuration, version pins and required app state
   outside the removal scope. Protect secrets. Verify an isolated restore
   and record a private backup reference, restore procedure and retention
   deadline. Stop here if recovery cannot be demonstrated.
3. **Retire the service.** Migrate consumers, disable automatic recreation
   in deployment and recovery configuration, then stop and remove only the
   app's services and containers. Reconcile routes, monitors, backup jobs,
   inventory and docs. Verify dependent services before releasing storage.
   Restore from the pinned backup if checks fail.
4. **Purge only confirmed leftovers.** After the rollback window, recheck
   references and have the owner review the exact removal list. Remove only
   exclusive volumes, data directories, networks and unused images. Follow
   the storage rules above and the reviewed pruning process below. If a
   target lacks safe tooling, leave cleanup open. Never use blanket prune
   or project-wide volume removal. Exclude shared resources, BI telemetry,
   database storage, archives and protected service paths.
5. **Verify and close.** Re-inventory after deployment reconciliation, check
   that the app stays down and remaining services work, and compare disk
   usage. Record evidence in the iteration handoff without secrets.

Receipt per app: decision and owner, restore proof, shutdown result, removed
resources, measured space recovered, health checks and retained items with
reason and owner. Give temporary holds a review date. Unexplained leftovers
or pending purges keep the retirement open.

## Pruning: `cabin-storage-prune` (W-61)

`scripts/host/cabin-storage-prune` is the one reviewed place that decides what disposable storage may be removed. It reports first, plans second, and removes only what is named. It replaces improvised `rm` and extends the one-time `scripts/prune-storage-backups.sh` (still valid for the four dated backup folders).

**Install once on the M920q** (Nate; an agent session cannot write there):

```bash
# from a clone that has this merged; a scripts-only merge does not update ~/FaceoftheCabin-deploy
git -C ~/repos/FaceoftheCabin pull --ff-only origin main && cd ~/repos/FaceoftheCabin
sudo install -m 0755 scripts/host/cabin-storage-prune /usr/local/bin/cabin-storage-prune
# optional: only if you want to change a default (see the file for examples)
sudo install -m 0644 scripts/host/cabin-storage-prune.conf.example /etc/cabin-storage-prune.conf
```

**Use it, in this order:**

```bash
cabin-storage-prune report                       # what is prunable and the estimated space (read-only; a few minutes on the HDD, --no-sizes is instant)
cabin-storage-prune plan --only all-safe         # exactly which folders would go (read-only)
sudo cabin-storage-prune apply --only all-safe   # shows the plan, asks you to type APPLY, then removes
sudo cabin-storage-prune apply --only system-copy --yes-delete system-copy   # a whole directory needs both flags
```

`report --json` gives the same data for a program (the in-app control, W-62, reads it).

**What it will and will not do**

- Targets are `dated-dirs` (keep the newest N of `YYYY-MM-DD` folders), `old-files` (older than N days, optional glob), `whole-dir`, `docker-cache` and `journal`. `all-safe` is every target except `whole-dir`.
- It never touches BI telemetry or databases: any path containing `archives`, `cabin_event`, `telemetry`, `postgres` or docker volumes is refused, as is a symlink that resolves into one. This holds whatever the config says.
- A target must be strictly inside an `allowed_root` (default `/storage/backups`), and deletion never crosses a filesystem.
- Nothing is removed without `apply`, an explicit `--only`, and a typed confirmation (or `--yes`). Every removal is logged to `/var/log/cabin-storage-prune.log`.

**Adjusting it.** Settings live in `/etc/cabin-storage-prune.conf` (root-edited today; the in-app control for an authorized user is W-62). Change how many snapshots to keep, add a target, or turn one `off`. To manage other storage, mount it and add its directory with `allowed_root`: an SD card or extra disk, a LAN share (NFS or SMB), or a remote volume are all managed through the path they are mounted at (W-63 covers registering and monitoring them, not just pruning them).

**Tested** by `scripts/host/test_cabin_storage_prune.sh` (32 checks against a scratch folder, including refusal of outside paths, protected names and symlink escapes; the symlink checks need Linux).

## Disk monitor (W-11, PR #145)

`StorageMonitorService` in `cabin-backend` measures `storage-hdd` (the HDD, seen through the archive mount `/app/archives/cabin_event`) and `root-nvme` (`/`) every 5 minutes. At **60%** (was 80% until 2026-10-13) it publishes a WARN `STORAGE_THRESHOLD` event, at **75%** (was 90%) a CRITICAL one, and `STORAGE_CLEARED` once it falls 3 points below the line; the notice repeats every 24 hours while above, and survives a restart without re-paging. The event shows in Rules & Alerts' 24-hour list and, when `CABIN_ALERT_NTFY_TOPIC` is set (W-51 S1), is pushed to the phone (WARN at ntfy priority high, CRITICAL urgent). `GET /api/system/storage` reports the current figures. Tune with `STORAGE_WARN_PERCENT`, `STORAGE_CRITICAL_PERCENT`, `STORAGE_RENOTIFY_HOURS`, `STORAGE_MONITOR_MOUNTS`. **The monitor itself only reports and never deletes**; the host agent's automatic trim of old backups (W-11b, below) is separate and bounded.

## Open work

| ID | What |
|---|---|
| W-61 | `scripts/host/cabin-storage-prune`: report, plan and discrete owner-run removal with a config file (built, install and run by Nate) |
| W-62 | In-app Act on storage: the Trim control in the disk alert's Act step (built; needs the host agent installed, see "Trim control" below). Authorized-user settings editing is not built |
| W-63 | Storage beyond `/storage`: SD cards, extra disks, and LAN or WAN network storage, registered, monitored and prunable (proposed) |
| W-48 | Backup retention and exclusions: `scripts/host/backup-modular` (prunes to the newest N, leaves regenerable data out) and the one-time `scripts/prune-storage-backups.sh` |
| W-49 | Dump warning before telemetry is archived-and-deleted, with an owner-set threshold |
| W-11 | `/storage` thresholds, in-app and ntfy. Built (PR #145) at 80% / 90%; lowered to 60% / 75% on 2026-10-13 after the disk reached 99% |
| W-11b | Automatic oldest-first trim of old **backups** at a low threshold. Built 2026-10-13 (host agent, needs installing); telemetry and video are not included |
| W-8 / W-10 / W-12 | Recording retention decision (kept at 5/10 days), Warm and Cold rules |
| D19 Option B | Deploy `telemetry-backup-agent` so a copy exists that does not depend on `cabin-backend` |

### Why it filled to 99%, and what keeps it from doing so again

Found 2026-10-13, `/storage` at 99% (852 GB used). Three things were true at once: (1) the nightly backups appear to still run the **old** `backup-modular` (the disk grew from 813 to 852 GB in three days, and the retention-fixed version was never installed as far as the record shows), which copies everything into a new dated folder and never deletes one, so the disk fills at a steady rate; (2) the 80% and 90% warnings (W-11) were in-app only, because `CABIN_ALERT_NTFY_TOPIC` is blank on the host (W-51), so nothing reached a phone; (3) the automatic purge W-11 first described was split out as W-11b on 2026-10-12 and held, so nothing acted on its own. The first is the cause and the other two are why nobody was told or protected.

What now keeps it down (Nate, 2026-10-13: "notification and auto trimming at a much lower threshold"):

| Layer | Setting | Where |
|---|---|---|
| Warn | **60%** used (WARN, in-app, ntfy once the topic is set) | `STORAGE_WARN_PERCENT` |
| Critical | **75%** used | `STORAGE_CRITICAL_PERCENT` |
| Auto-trim | at **70%** the host agent removes the oldest backup folders, one at a time, until the disk is at **55%**, never leaving fewer than **3** per folder | `TRIM_AUTO_ABOVE`, `TRIM_AUTO_TO`, `TRIM_AUTO_FLOOR` in `/etc/cabin-storage-trim-agent.env`; `TRIM_AUTO=0` turns it off |
| Told | every automatic trim publishes a `STORAGE_AUTO_TRIM` event: INFO when it reached its line, WARN (and a push) when it hit the floor with the disk still full or failed | `StorageTrimService.announceAutoResult` |

**What the critical alert means (2026-10-31).** The `storage-hdd` alert at 75% is not always an emergency, so its severity follows the agent. The monitor reads the agent's `plan.json` and `result.json` (`AutoTrimStatus`):

| Agent state | Critical-line alert | Push |
|---|---|---|
| Installed, auto on, plan under 12 hours old, last automatic run did not fail or hit the floor | Published as **WARN**, text says "Not a true emergency", quotes the plan's own thresholds and the level corrects itself | No |
| Not installed, `TRIM_AUTO=0`, plan older than 12 hours, or the last automatic run (within 24 hours) failed or hit the floor | **CRITICAL**, text says automatic trim is not doing the job and manual action is needed | Yes |
| Was WARN as above, and the agent then goes away or hits its floor while the disk is still over the line | Raised to **CRITICAL** once | Yes |
| Still over the line after the 24-hour repeat interval | The repeat is **CRITICAL** even with auto-trim on, since it should have cleared by then | Yes |

The NVMe has no automatic remedy and stays CRITICAL. Nothing repeats on every pass: a level change, the escalation and the daily repeat are the only publishes. The 60% warning is unchanged.

Automatic trimming touches only the dated backup folders (`cabin-storage-prune apply --auto-below`). BI telemetry, databases and recorded video are never touched by it. **The root fix is still to install the new `backup-modular`** (W-48), which keeps 7/14/30/14 copies and leaves out regenerable data, so the backups stop growing in the first place. Auto-trim is the safety net, not the plan.

**Room for a big job.** The Trim control has a "Free up at least N GB" box: it sets the slider to the most copies you can keep and still free that much, and says plainly when even the minimum is not enough (then the remaining space is recorded video, set by Frigate retention, and the one-off 29 GB system copy). Setting `TRIM_AUTO=0` and `allowed_root` entries for a new mount is how a big job gets the disk without the agent trimming under it.

### Trim control (W-62)

Nate, 2026-10-13: the disk alert's Act step took him to Device Manager. It now shows a **Trim old backups** control: a slider for how many of the newest nightly copies to keep in each backup folder (toward "Trim more" or "Trim less"), what that frees, what the disk would be afterwards, and **Go**.

**How it works.** The web container cannot delete host files, so it never does. It shares a hidden spool folder with a small root service on the host, inside the one bind mount the backend already writes to (`/storage/archives/cabin_event/.trim/`):

| File | Written by | Meaning |
|---|---|---|
| `plan.json` | host agent | every dated backup folder and its size (from `cabin-storage-prune report --json --snapshots`), refreshed every 6 hours and after each trim |
| `request.env` | backend, when the administrator presses Go | `requestId` and `keep.<target>=N` lines |
| `result.json` | host agent | what the last request removed and how much it freed |

The backend (`StorageTrimService`, `GET` and `POST /api/system/storage/trim`, **administrator only**) validates the request; the agent (`scripts/host/cabin-storage-trim-agent`) validates it again and runs `cabin-storage-prune apply --only ... --keep ... --yes`, which still refuses telemetry and database paths. The newest copy of every folder is never removed, one request runs at a time, and the UI only says it is done when the host reports back.

**Install once on the M920q** (Nate; an agent session cannot write there):

```bash
git -C ~/repos/FaceoftheCabin pull --ff-only origin main && cd ~/repos/FaceoftheCabin
sudo install -m 0755 scripts/host/cabin-storage-prune /usr/local/bin/cabin-storage-prune
sudo install -m 0755 scripts/host/cabin-storage-trim-agent /usr/local/bin/cabin-storage-trim-agent
sudo install -m 0644 scripts/host/cabin-storage-trim-agent.service /etc/systemd/system/cabin-storage-trim-agent.service
sudo systemctl daemon-reload && sudo systemctl enable --now cabin-storage-trim-agent
```

The backend deploy picks up the new route on its own. Until the agent has written its first plan the widget says automatic trim is not running, shows these same commands with a Copy button and the disk's current usage, and offers no slider (there is nothing to act on). On 2026-10-31 the agent was not installed on the M920q and the disk was at 80%. **Where to find the control:** a Storage section on Monitoring (administrators; hidden for everyone else) and the Act step of the storage-disk alert. The first plan lists folder names at once and the sizes follow once the host has measured them (several minutes on the HDD).

**Scope.** It trims the dated nightly backup folders only. Recorded video is governed by Frigate's retention (days), and BI telemetry is never touched. Other storage (W-63) uses the same tool through `allowed_root`.

**Decisions Nate has made by using it:** a root host service is acceptable (W-62 question 1). Still open for Cowork: which roles may trim (today administrator only) and whether a large trim needs a second confirmation.
