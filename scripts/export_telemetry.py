#!/usr/bin/env python3
"""Download the full cabin telemetry history from cabin-backend, one calendar month per file.

Calls GET /api/events/export (administrator only) once per UTC month between --from and --to and saves
telemetry-YYYY-MM.jsonl.gz (or .csv.gz and so on, see --format) in --out-dir. Standard library only, Python 3.8+.

Resume-safe: each month is first written to a .part file and renamed only after it has been read back
completely (gzip files are decompressed to the end and their lines counted), so a finished file is always
checked before publication. Reruns verify the request and file digest before skipping closed months.
Open months can advance. Keep .telemetry-resume.json and manifest.tsv with the files. Use a fresh --out-dir
for historical corrections, changed selections, legacy downloads or inconsistent publication metadata.

Credentials: an administrator CabinSession token, from the environment (CABIN_SESSION_TOKEN) or a file
(--token-file). It is never taken from the command line, so it does not land in shell history or a process list,
and it is never printed. For a Google access token use --auth-scheme Bearer.

  export CABIN_SESSION_TOKEN="$(cat ~/.cabin-token)"
  python3 scripts/export_telemetry.py --out-dir ./telemetry-export
  python3 scripts/export_telemetry.py --from 2026-08-01 --device-id z2m-temp_mech_room --field temperature,humidity
"""
import argparse
import datetime
import gzip
import hashlib
import http.client
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib

DEFAULT_BASE_URL = "https://api.unicornpingpong.com"
CHUNK = 1024 * 1024


class FatalError(Exception):
    """Not worth retrying: bad credentials, a refused request, or a bad argument."""


def month_start(year, month):
    return datetime.datetime(year, month, 1, tzinfo=datetime.timezone.utc)


def next_month(d):
    return month_start(d.year + (d.month // 12), (d.month % 12) + 1)


def parse_day(value):
    return datetime.datetime.strptime(value, "%Y-%m-%d").replace(tzinfo=datetime.timezone.utc)


def month_chunks(start, end):
    """(label, chunk_start, chunk_end) for every UTC month touched by [start, end), clipped to the range."""
    out = []
    cursor = month_start(start.year, start.month)
    while cursor < end:
        following = next_month(cursor)
        out.append((cursor.strftime("%Y-%m"), max(start, cursor), min(end, following), following))
        cursor = following
    return out


def read_token(args):
    if args.token_file:
        with open(args.token_file, "r", encoding="utf-8") as f:
            token = f.read().strip()
    else:
        token = os.environ.get("CABIN_SESSION_TOKEN", "").strip()
    if not token:
        raise FatalError("no token: set CABIN_SESSION_TOKEN or pass --token-file (an administrator CabinSession token)")
    return token


def request_url(args, chunk_start, chunk_end):
    params = {
        "from": chunk_start.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "to": chunk_end.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "format": args.format,
    }
    if args.device_id:
        params["deviceId"] = args.device_id
    if args.field:
        params["field"] = args.field
    return args.base_url.rstrip("/") + "/api/events/export?" + urllib.parse.urlencode(params)


def download(url, token, scheme, part_path, timeout):
    """Stream the response into part_path. Returns (bytes, sha256 hex). Raises FatalError on 4xx."""
    req = urllib.request.Request(url, headers={"Authorization": scheme + " " + token, "Accept": "*/*"})
    digest = hashlib.sha256()
    size = 0
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp, open(part_path, "wb") as out:
            if resp.status == 206:  # This client never requests a byte range.
                raise FatalError("HTTP 206")
            lengths = resp.headers.get_all("Content-Length", [])
            expected = None
            if lengths:
                value = lengths[0].strip(" \t")
                if len(lengths) != 1 or not value.isascii() or not value.isdecimal():
                    raise ValueError("invalid Content-Length")
                expected = int(value)
            while True:
                block = resp.read(CHUNK)
                if not block:
                    break
                out.write(block)
                digest.update(block)
                size += len(block)
            if expected is not None and size != expected:
                raise ValueError("response size differs from Content-Length")
    except urllib.error.HTTPError as e:
        e.close()
        if e.code == 429 or e.code >= 500:
            raise  # retryable
        raise FatalError("HTTP %d" % e.code) from None
    return size, digest.hexdigest()


def verify(part_path, fmt):
    """Read the file back completely. Returns the number of data rows, or raises ValueError if it is not whole."""
    rows = 0
    if fmt.endswith(".gz"):
        if os.path.getsize(part_path) == 0:
            raise ValueError("missing gzip member")
        with gzip.open(part_path, "rb") as f:  # reads to the end, so a cut-off file fails here
            for _ in f:
                rows += 1
    else:
        with open(part_path, "rb") as f:
            for _ in f:
                rows += 1
    if fmt.startswith("csv"):
        rows = max(0, rows - 1)  # header line
    return rows


RESUME_FILE = ".telemetry-resume.json"


def scope_hash(args):
    # Months in one directory can be concatenated, even if two runs never overlap.
    # Earlier draft indexes could authenticate a truncated download against its own hash.
    scope = ["length-checked-v1", args.base_url.rstrip("/"), args.device_id or "", args.field or ""]
    return hashlib.sha256(json.dumps(scope).encode("utf-8")).hexdigest()


def request_hash(args, start, end, closed):
    # Hash exactly the request sent, without the Authorization header. Never persist the URL.
    identity = [request_url(args, start, end), closed]
    return hashlib.sha256(json.dumps(identity).encode("utf-8")).hexdigest()


def file_hash(path):
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(CHUNK), b""):
            digest.update(block)
    return digest.hexdigest()


def manifest_text(records):
    lines = ["month\trows\tbytes\tsha256\tfile\n"]
    for name, entry in sorted(records.items()):
        lines.append("%s\t%d\t%d\t%s\t%s\n" % (
            name[10:17], entry["rows"], entry["bytes"], entry["sha256"], name))
    return "".join(lines)


def preflight(args, chunks):
    """Plan every month before touching output. Never adopt a file based on its name or mtime."""
    root = args.out_dir
    index = os.path.join(root, RESUME_FILE)
    manifest = os.path.join(root, "manifest.tsv")
    records = {}
    if os.path.lexists(index):
        with open(index, encoding="utf-8") as f:
            state = json.load(f)
        if state["scope"] != scope_hash(args):
            raise ValueError
        records = state["files"]
        if not isinstance(records, dict):
            raise ValueError
    if os.path.isdir(root):
        for name in os.listdir(root):
            if (name.startswith("telemetry-") and name.endswith((".jsonl", ".csv", ".jsonl.gz", ".csv.gz"))
                    and name not in records):
                raise ValueError
    if os.path.lexists(manifest):
        with open(manifest, encoding="utf-8") as f:
            if f.read() != manifest_text(records):
                raise ValueError
    elif records:
        raise ValueError

    plan = []
    for label, start, end, month_end in chunks:
        name = "telemetry-%s.%s" % (label, args.format)
        final = os.path.join(root, name)
        skip = False
        if name in records:
            entry = records[name]
            previous_end = parse_day(entry["to"])
            if (type(entry["closed"]) is not bool
                    or not start < previous_end <= end
                    or (entry["closed"] and previous_end != end)
                    or entry["request"] != request_hash(args, start, previous_end, entry["closed"])
                    or not os.path.isfile(final) or os.path.islink(final)
                    or os.path.getsize(final) != entry["bytes"]
                    or file_hash(final) != entry["sha256"]):
                raise ValueError
            skip = entry["closed"]
        elif os.path.lexists(final):
            raise ValueError
        plan.append((label, start, end, month_end, name, skip))
    return records, plan


def publish_text(path, text):
    if os.path.lexists(path + ".part"):
        os.remove(path + ".part")
    with open(path + ".part", "x", encoding="utf-8") as f:
        f.write(text)
    os.replace(path + ".part", path)


def main(argv=None):
    p = argparse.ArgumentParser(description="Download the cabin telemetry history, one file per month, resume-safe.")
    p.add_argument("--base-url", default=os.environ.get("CABIN_API_BASE", DEFAULT_BASE_URL))
    p.add_argument("--out-dir", default="telemetry-export")
    p.add_argument("--from", dest="start", help="first day, YYYY-MM-DD (default: 4 years ago)")
    p.add_argument("--to", dest="end", help="day after the last day wanted, YYYY-MM-DD (default: tomorrow)")
    p.add_argument("--format", default="jsonl.gz", choices=["jsonl.gz", "jsonl", "csv.gz", "csv"])
    p.add_argument("--device-id", help="comma-separated exact device ids")
    p.add_argument("--field", help="comma-separated payload fields to keep (for example temperature,humidity)")
    p.add_argument("--token-file", help="file holding the token (default: environment variable CABIN_SESSION_TOKEN)")
    p.add_argument("--auth-scheme", default="CabinSession", help="Authorization scheme: CabinSession (default) or Bearer")
    p.add_argument("--retries", type=int, default=3)
    p.add_argument("--timeout", type=int, default=600, help="seconds of silence before a request is abandoned")
    args = p.parse_args(argv)

    try:
        token = read_token(args)
        today = datetime.datetime.now(datetime.timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
        end = parse_day(args.end) if args.end else today + datetime.timedelta(days=1)
        start = parse_day(args.start) if args.start else today.replace(year=today.year - 4, month=1, day=1)
        if start >= end:
            raise FatalError("--from must be earlier than --to")
    except FatalError as e:
        print("error: %s" % e, file=sys.stderr)
        return 2
    except (ValueError, OSError):
        print("error: invalid date or unreadable token", file=sys.stderr)
        return 2

    try:
        records, plan = preflight(args, month_chunks(start, end))
        os.makedirs(args.out_dir, exist_ok=True)
    except (KeyError, TypeError, ValueError, OSError):
        print("error: incompatible or unverifiable export; preserve it and use a fresh --out-dir", file=sys.stderr)
        return 2

    total_rows = 0
    fetched = skipped = 0
    for label, chunk_start, chunk_end, month_end, name, skip in plan:
        final = os.path.join(args.out_dir, name)
        if skip:
            print("%s: already downloaded, skipped" % label)
            skipped += 1
            continue
        part = final + ".part"
        url = request_url(args, chunk_start, chunk_end)
        for attempt in range(1, args.retries + 1):
            try:
                if os.path.lexists(part):
                    os.remove(part)
                closed = time.time() >= month_end.timestamp()
                size, sha = download(url, token, args.auth_scheme, part, args.timeout)
                rows = verify(part, args.format)
                os.replace(part, final)
                records[name] = {
                    "request": request_hash(args, chunk_start, chunk_end, closed),
                    "to": chunk_end.strftime("%Y-%m-%d"), "closed": closed,
                    "rows": rows, "bytes": size, "sha256": sha,
                }
                state = {"scope": scope_hash(args), "files": records}
                try:
                    publish_text(os.path.join(args.out_dir, RESUME_FILE), json.dumps(state, sort_keys=True))
                    publish_text(os.path.join(args.out_dir, "manifest.tsv"), manifest_text(records))
                except OSError:
                    raise FatalError("metadata publication interrupted; preserve output and use a fresh --out-dir")
                print("%s: %d rows, %d bytes, sha256 %s" % (label, rows, size, sha[:12]))
                total_rows += rows
                fetched += 1
                break
            except FatalError as e:
                print("error: %s" % e, file=sys.stderr)
                return 1
            except (http.client.HTTPException, OSError, EOFError, ValueError, zlib.error) as e:
                reason = "HTTP %d" % e.code if isinstance(e, urllib.error.HTTPError) else type(e).__name__
                print("%s: attempt %d/%d failed (%s)" % (label, attempt, args.retries, reason), file=sys.stderr)
                if attempt == args.retries:
                    print("error: %s could not be downloaded; run the same command again to resume" % label, file=sys.stderr)
                    return 1
                time.sleep(2 ** attempt)
    print("done: %d month file(s) fetched (%d rows), %d already present, in %s" % (fetched, total_rows, skipped, args.out_dir))
    return 0


if __name__ == "__main__":
    sys.exit(main())
