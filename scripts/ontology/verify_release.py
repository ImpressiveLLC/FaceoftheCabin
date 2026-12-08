#!/usr/bin/env python3
"""Verify that an ontology publication reached the services that load it (R1b, W-228).

Contract: docs/governance/proposals/2026-12-08-w228-release-identity-contract.md. Run by
.github/workflows/verify-release.yml, standard library only:

  verify_release.py plan    --out plan.json       GitHub-hosted, read only: publications, parity, deploy runs
  verify_release.py dispatch                      GitHub-hosted, write: start a deploy that never ran, once
  verify_release.py observe --out evidence.json   deploy host, read only: what each running service loaded
  verify_release.py verdict --plan plan.json --evidence evidence.json
  verify_release.py record  --verified "$LIST"    GitHub-hosted, write: the checkpoint for verified publications

A publication is one consumer's generated artifact, identified by the SHA-256 of its bytes at a commit of main.
Nothing here prints log lines, environment or response bodies: only hashes, tags, states and fixed reasons.
Missing evidence is never COMPLETE.
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
from datetime import datetime, timedelta
import urllib.request

CONSUMERS = {
    "backend": {
        "workflow": "deploy-cabin-backend.yml",
        "deploy_step": "Build, deploy, health-check, roll back on failure",
        "artifact": "docs/ontology/device-catalog.json",
        "parity": "scripts/ontology/generate_catalog.py",
        "container": "cabin-backend",
    },
    "ui": {
        "workflow": "deploy-family-hub.yml",
        "deploy_step": "Rebuild, restart and health-check family-hub + cabin-ui",
        "artifact": "cabin-orchestration-platform/ui/src/attentionProfiles.json",
        "parity": "scripts/ontology/generate_attention_profiles.py",
        "container": "cabin-ui",
    },
}
UI_URL = "http://localhost:4080"
MOUNTED_CATALOG = "/app/docs/ontology/device-catalog.json"
SETTLE_SECONDS = 15 * 60  # a push-triggered run may not be listed yet; no dispatch before this
OK_OUTCOMES = ("COMPLETE", "PENDING", "SUPERSEDED")
# History starts here: main before this verifier. Older publications are out of scope, except the current one.
BASELINE = "169ba9c956f0a174deb54fcb629a00173046306a"
MAX_OPEN = 10                    # unverified publications per consumer that one run evaluates
RUNS_PER_PAGE, MAX_PAGES = 50, 6
CLOCK_MARGIN = 3600              # between a commit time and the creation time of a run that contains it
STARTUP_SECONDS = 10 * 60        # the catalog is read once, while the backend starts
COMMAND_LIMIT = 4 * 1024 * 1024
INDEX_LIMIT, SCRIPT_LIMIT = 64 * 1024, 8 * 1024 * 1024

BACKEND_LINE = re.compile(r"Catalog loaded identity: source=(mount|image|unavailable) bytes_sha256=([0-9a-f]{64}|none)\b")
UI_MARKER = re.compile(r"profile-bytes-sha256:([0-9a-f]{64})")
UI_ENTRY = re.compile(r'<script type="module"[^>]*\ssrc="(/assets/[^"]+\.js)"')


class Unavailable(Exception):
    """Evidence could not be read. The message is a fixed reason, safe to publish."""


# ---------------------------------------------------------------- decisions (pure)

def run_state(runs, qualifies):
    """State of one consumer's deploy for one publication, from that workflow's runs."""
    mine = [r for r in runs if qualifies(r["head_sha"])]
    done = [r["head_sha"] for r in mine if r["deploy_step"] == "success"]
    if done:
        return "deployed", done
    if any(r["status"] != "completed" for r in mine):
        return "pending", []
    if any(r["conclusion"] == "failure" or r["deploy_step"] == "failure" for r in mine):
        return "failed", []
    if mine:
        return "skipped", []
    return "missing", []


def running_heads(runs, qualifies):
    """Commits of qualifying runs that are still going and have no result for their deploy step yet."""
    return [r["head_sha"] for r in runs
            if r["status"] != "completed" and r["deploy_step"] is None and qualifies(r["head_sha"])]


def outcome(plan, evidence):
    """One consumer's outcome. plan: {parity, sha256, state, deployed}. evidence: what the host read, or None."""
    if not plan["parity"]:
        return "INVALID-PUBLICATION", "the committed artifact does not match a regeneration"
    state = plan["state"]
    if state == "api-error":
        return "UNAVAILABLE", "the deploy runs could not be listed"
    if state == "pending":
        return "PENDING", "a deploy run is still in progress"
    if state != "deployed":
        names = {"missing": "INCOMPLETE-MISSING", "failed": "INCOMPLETE-FAILED", "skipped": "INCOMPLETE-SKIPPED-OR-CANCELLED"}
        if state == "missing" and plan.get("receipt"):
            return names[state], "a dispatch was claimed but no run is listed: unconfirmed, not retried"
        return names[state], "no run of this publication finished its deploy step"
    if not evidence or not evidence.get("ok"):
        return "UNAVAILABLE", (evidence or {}).get("reason", "the host evidence is missing")
    if evidence["sha256"] != plan["sha256"]:
        return "MISMATCH", "the running service loaded different bytes"
    if evidence.get("mounted_sha256", plan["sha256"]) != plan["sha256"]:
        return "MISMATCH", "the mounted file differs, so the next restart would load other bytes"
    tag = evidence["image_tag"]
    if not re.fullmatch(r"[0-9a-f]{7,40}", tag):
        if tag == "previous":
            return "MISMATCH", "the service runs the rollback image"
        return "UNAVAILABLE", "the image tag does not name a commit"
    if not any(head.startswith(tag) for head in plan["deployed"]):
        # An earlier run of the same bytes made the state "deployed" while a newer deploy was replacing the image.
        if any(head.startswith(tag) for head in plan.get("running", [])):
            return "PENDING", "the running image is from a deploy that has not finished its deploy step"
        return "MISMATCH", "the running image is not from a deploy of this publication"
    return "COMPLETE", "deployed, and the running service loaded these bytes"


def superseded(old, current):
    """An older publication counts as replaced only when the newer one verifies COMPLETE on its own."""
    return ("SUPERSEDED", "a newer publication verifies COMPLETE") if current[0] == "COMPLETE" else old


def may_dispatch(plan, age_seconds, has_receipt):
    return plan["parity"] and plan["state"] == "missing" and age_seconds >= SETTLE_SECONDS and not has_receipt


def receipt_ref(name, commit, sha256):
    """One per publication and consumer, with the full identity. A ref can only be created once."""
    return f"release-receipts/{name}/{commit}-{sha256}"


# ---------------------------------------------------------------- plan (GitHub side)

def verified_ref(name, commit, sha256):
    """The checkpoint: this publication was once seen COMPLETE."""
    return f"release-receipts/verified-{name}/{commit}-{sha256}"


def open_publications(repo, github, name, artifact, ref):
    """(commits newest first, truncated). The current publication, then every older one back to the last that was
    recorded as verified, or to the baseline. A publication leaves this list only through a newer verified one."""
    history = repo.publication_commits(ref, artifact)
    found = history[:1]
    for position, commit in enumerate(history):
        if position and repo.is_ancestor(commit, BASELINE):
            break
        if github.has_ref(verified_ref(name, commit, repo.sha256_at(commit, artifact))):
            break
        if position:
            if len(found) == MAX_OPEN:
                return found, True
            found.append(commit)
    return found, False


def publication_item(repo, github, name, consumer, commit, sha256, parity_ok):
    artifact = consumer["artifact"]
    item = {"commit": commit, "sha256": sha256, "parity": parity_ok, "deployed": [], "running": [],
            "receipt": False, "dispatched": None, "verified": False}

    def qualifies(head):
        return repo.is_ancestor(commit, head) and repo.sha256_at(head, artifact) == sha256

    try:
        runs = github.runs(consumer["workflow"], consumer["deploy_step"],
                           repo.commit_time(commit) - CLOCK_MARGIN, qualifies)
        item["state"], item["deployed"] = run_state(runs, qualifies)
        item["running"] = running_heads(runs, qualifies)
        if item["state"] == "missing":
            item["receipt"] = github.has_ref(receipt_ref(name, commit, sha256))
        item["verified"] = github.has_ref(verified_ref(name, commit, sha256))
    except Unavailable:
        item["state"] = "api-error"
    return item


def build_plan(repo, github, parity, now, ref="origin/main", dispatch=False):
    """Per consumer: the publication on ref and, under "older", the unverified ones before it, each with its parity
    and deploy state. parity(script, commit) judges one commit; None means the checked-out tree. With dispatch, at
    most one attempt ever, for the current publication only: a dispatch from main cannot deploy older content."""
    result = {}
    for name, consumer in CONSUMERS.items():
        artifact = consumer["artifact"]
        commit = repo.publication_commits(ref, artifact)[0]
        item = publication_item(repo, github, name, consumer, commit, repo.sha256_at(ref, artifact),
                                parity(consumer["parity"], None))
        if dispatch:
            if item["state"] == "missing":
                item["dispatched"] = try_dispatch(name, consumer, item, repo, github, now, ref)
        else:
            try:
                commits, item["truncated"] = open_publications(repo, github, name, artifact, ref)
                item["older"] = [publication_item(repo, github, name, consumer, c, repo.sha256_at(c, artifact),
                                                  parity(consumer["parity"], c)) for c in commits[1:]]
            except Unavailable:
                item["older"], item["truncated"] = [], True
        result[name] = item
    return result


def try_dispatch(name, consumer, item, repo, github, now, ref):
    """At most one attempt, not exactly one delivery: the receipt is claimed first, so a crash, an unknown reply or a
    slow run list leaves the publication unconfirmed and never causes a second dispatch."""
    if not may_dispatch(item, now - repo.commit_time(item["commit"]), item["receipt"]):
        return None
    try:
        tip = repo.resolve(ref)
        github.claim(receipt_ref(name, item["commit"], item["sha256"]), item["commit"], {
            "consumer": name, "workflow": consumer["workflow"], "publication_commit": item["commit"],
            "sha256": item["sha256"], "main_at_dispatch": tip, "claimed_at": int(now)})
        github.dispatch(consumer["workflow"])
        return tip
    except Unavailable as e:
        return f"unconfirmed: {e}"


class Repo:
    def __init__(self, path="."):
        self.path = path

    def _git(self, *args, text=True):
        done = subprocess.run(["git", "-C", self.path, *args], capture_output=True, text=text)
        if done.returncode != 0:
            raise Unavailable(f"git {args[0]} failed")
        return done.stdout

    def resolve(self, ref):
        return self._git("rev-parse", ref).strip()

    def publication_commits(self, ref, path):
        return self._git("log", "--first-parent", "--format=%H", ref, "--", path).split()

    def export(self, ref, target):
        archive = os.path.join(target, "source.tar")
        self._git("-c", "core.autocrlf=false", "archive", "--format=tar", f"--output={archive}", ref)
        with tarfile.open(archive) as bundle:
            bundle.extractall(target, filter="data")

    def sha256_at(self, ref, path):
        try:
            return hashlib.sha256(self._git("show", f"{ref}:{path}", text=False)).hexdigest()
        except Unavailable:
            return None

    def is_ancestor(self, older, newer):
        return subprocess.run(["git", "-C", self.path, "merge-base", "--is-ancestor", older, newer],
                              capture_output=True).returncode == 0

    def commit_time(self, ref):
        return int(self._git("show", "-s", "--format=%ct", ref).strip())


class GitHub:
    """Through the gh CLI with the job token."""

    def __init__(self, repository):
        self.base = f"repos/{repository}"

    def _api(self, path, *args):
        done = subprocess.run(["gh", "api", f"{self.base}/{path}", *args], capture_output=True, text=True)
        if done.returncode != 0:
            raise Unavailable("a GitHub API call failed")
        return json.loads(done.stdout) if done.stdout.strip() else None

    def runs(self, workflow, deploy_step, since, qualifies):
        """Every qualifying run created since `since`. Runs are listed newest first, so the search is complete at
        the first run older than that, or at the last page. Anything less is Unavailable, never an empty list."""
        result = []
        for page in range(1, MAX_PAGES + 1):
            listed = self._api(f"actions/workflows/{workflow}/runs?branch=main&per_page={RUNS_PER_PAGE}&page={page}")
            listed = listed["workflow_runs"]
            for run in listed:
                if epoch(run["created_at"]) < since:
                    return result
                if not qualifies(run["head_sha"]):
                    continue
                jobs = self._api(f"actions/runs/{run['id']}/jobs")["jobs"]
                step = next((s["conclusion"] for j in jobs for s in j.get("steps", []) if s["name"] == deploy_step),
                            None)
                result.append({"head_sha": run["head_sha"], "status": run["status"],
                               "conclusion": run["conclusion"], "deploy_step": step})
            if len(listed) < RUNS_PER_PAGE:
                return result
        raise Unavailable("the run history is longer than the search covers")

    def has_ref(self, name):
        return any(r["ref"] == f"refs/{name}" for r in self._api(f"git/matching-refs/{name}"))

    def claim(self, name, commit, metadata):
        """An annotated tag object holds the record; creating the ref fails if it exists."""
        tag = self._api("git/tags", "-f", f"tag={name}", "-f", f"message={json.dumps(metadata)}",
                        "-f", f"object={commit}", "-f", "type=commit")
        self._api("git/refs", "-f", f"ref=refs/{name}", "-f", f"sha={tag['sha']}")

    def dispatch(self, workflow):
        self._api(f"actions/workflows/{workflow}/dispatches", "-f", "ref=main")


def epoch(stamp):
    return datetime.fromisoformat(stamp.replace("Z", "+00:00")).timestamp()


def run_parity(script, ref=None, repo=None):
    """The regeneration check, on the checked-out tree or on an export of one commit."""
    if ref is None:
        return subprocess.run([sys.executable, "-B", script, "--check"], capture_output=True).returncode == 0
    with tempfile.TemporaryDirectory() as tmp:
        try:
            (repo or Repo()).export(ref, tmp)
        except (Unavailable, OSError, tarfile.TarError):
            return False  # not shown to be valid
        return subprocess.run([sys.executable, "-B", os.path.join(tmp, script), "--check"],
                              capture_output=True).returncode == 0


# ---------------------------------------------------------------- observe (deploy host, read only)

def command(*args, limit=COMMAND_LIMIT, timeout=60):
    """Output of one host command, never holding more than limit bytes."""
    process = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    expired = threading.Event()
    timer = threading.Timer(timeout, lambda: (expired.set(), process.kill()))
    timer.start()
    try:
        data = process.stdout.read(limit + 1)
        if len(data) > limit:
            process.kill()
        process.stdout.close()
        code = process.wait()
    finally:
        timer.cancel()
    if expired.is_set():
        raise Unavailable("a host command timed out")
    if len(data) > limit:
        raise Unavailable(f"{args[1]} output is over the size limit")
    if code != 0:
        raise Unavailable(f"{args[0]} {args[1]} failed")
    return data.decode("utf-8", errors="replace")


def fetch(url, limit=SCRIPT_LIMIT):
    request = urllib.request.Request(url, headers={"Cache-Control": "no-cache"})
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            data = response.read(limit + 1)
    except OSError:
        raise Unavailable("the UI did not answer") from None
    if len(data) > limit:
        raise Unavailable("a UI response is over the size limit")
    return data.decode("utf-8", errors="replace")


def container(name, run):
    parts = run("docker", "inspect", "--format", "{{.Id}} {{.Config.Image}} {{.State.StartedAt}} {{.State.Running}}", name).split()
    if len(parts) != 4 or parts[3] != "true":
        raise Unavailable("the container is not running")
    return {"id": parts[0], "image_tag": parts[1].rpartition(":")[2], "started": parts[2]}


def startup_end(started):
    """RFC 3339 end of the startup window, from docker's StartedAt (which may carry nanoseconds)."""
    try:
        moment = datetime.fromisoformat(started[:19]) + timedelta(seconds=STARTUP_SECONDS)
    except ValueError:
        raise Unavailable("the container start time could not be read") from None
    return moment.isoformat() + "Z"


def mounted_sha256(run):
    found = re.match(r"([0-9a-f]{64})\s", run("docker", "exec", "cabin-backend", "sha256sum", MOUNTED_CATALOG))
    if not found:
        raise Unavailable("the mounted catalog could not be hashed")
    return found.group(1)


def backend_identity(run, get):
    before = container("cabin-backend", run)
    mounted = mounted_sha256(run)
    found = BACKEND_LINE.findall(run("docker", "logs", "--since", before["started"],
                                     "--until", startup_end(before["started"]), "cabin-backend"))
    if len(found) != 1:
        raise Unavailable("no identity line since this start (rotated?)" if not found else "several identity lines")
    source, sha256 = found[0]
    if sha256 == "none":
        raise Unavailable("the backend loaded no catalog")
    if mounted_sha256(run) != mounted:
        raise Unavailable("the mounted catalog changed while it was being read")
    return before, {"sha256": sha256, "source": source, "mounted_sha256": mounted}


def ui_identity(run, get):
    before = container("cabin-ui", run)
    index = get(UI_URL + "/")
    if len(index) > INDEX_LIMIT:
        raise Unavailable("a UI response is over the size limit")
    entries = UI_ENTRY.findall(index)
    if len(entries) != 1:
        raise Unavailable("the served index does not name one entry script")
    found = set(UI_MARKER.findall(get(UI_URL + entries[0])))
    if len(found) != 1:
        raise Unavailable("the served entry script does not carry one profile hash")
    return before, {"sha256": found.pop(), "entry": entries[0]}


def observe(run=command, get=fetch):
    result = {}
    for name, identity in (("backend", backend_identity), ("ui", ui_identity)):
        try:
            before, loaded = identity(run, get)
            if container(CONSUMERS[name]["container"], run) != before:
                raise Unavailable("the container changed while it was being read")
            result[name] = {"ok": True, "image_tag": before["image_tag"], "started": before["started"], **loaded}
        except (Unavailable, subprocess.TimeoutExpired) as e:
            result[name] = {"ok": False, "reason": str(e) if isinstance(e, Unavailable) else "a host command timed out"}
    return result


# ---------------------------------------------------------------- verdict

def verdict(plan, evidence):
    """One row per open publication: (consumer, sha256, outcome, why), the current one first."""
    rows = []
    for name in CONSUMERS:
        item, seen = plan.get(name), (evidence or {}).get(name)
        if item is None:
            rows.append((name, "", "UNAVAILABLE", "the plan is missing"))
            continue
        current = outcome(item, seen)
        rows.append((name, item["sha256"], *current))
        for old in item.get("older", []):
            rows.append((name, old["sha256"], *superseded(outcome(old, seen), current)))
        if item.get("truncated") and current[0] != "COMPLETE":
            rows.append((name, "", "UNAVAILABLE", "older unverified publications could not all be evaluated"))
    return rows


def newly_verified(plan, evidence):
    """[consumer, commit, sha256] for each publication seen COMPLETE that has no checkpoint yet."""
    found = []
    for name in CONSUMERS:
        item, seen = plan.get(name), (evidence or {}).get(name)
        for entry in [item, *item.get("older", [])] if item else []:
            if not entry.get("verified") and outcome(entry, seen)[0] == "COMPLETE":
                found.append([name, entry["commit"], entry["sha256"]])
    return found


def record(found, github, now):
    """Create the checkpoints. One that already exists is left as it is."""
    failed = 0
    for name, commit, sha256 in found:
        ref = verified_ref(name, commit, sha256)
        try:
            if not github.has_ref(ref):
                github.claim(ref, commit, {"consumer": name, "publication_commit": commit, "sha256": sha256,
                                           "verified_at": int(now)})
            print(f"{name}: verified {sha256[:12]} recorded")
        except Unavailable as e:
            print(f"{name}: {sha256[:12]} not recorded: {e}")
            failed = 1
    return failed


def load(path):
    try:
        with open(path, encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return None


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("step", choices=["plan", "dispatch", "observe", "verdict", "record"])
    parser.add_argument("--out")
    parser.add_argument("--plan")
    parser.add_argument("--evidence")
    parser.add_argument("--verified")
    args = parser.parse_args(argv)

    if args.step == "observe":
        result = observe()
    elif args.step == "plan":
        result = {"current": build_plan(Repo(), GitHub(os.environ["GITHUB_REPOSITORY"]), run_parity, time.time())}
    elif args.step == "record":
        return record(json.loads(args.verified or "[]"), GitHub(os.environ["GITHUB_REPOSITORY"]), time.time())
    elif args.step == "dispatch":
        done = build_plan(Repo(), GitHub(os.environ["GITHUB_REPOSITORY"]), run_parity, time.time(), dispatch=True)
        for name, item in done.items():
            print(f"{name}: {item['state']}, dispatch {(item['dispatched'] or 'none')[:60]}")
        return 1 if any(str(i["dispatched"]).startswith("unconfirmed") for i in done.values()) else 0
    else:
        plan = load(args.plan) or {}
        evidence = load(args.evidence)
        rows = verdict(plan.get("current", {}), evidence)
        found = newly_verified(plan.get("current", {}), evidence)
        output = os.environ.get("GITHUB_OUTPUT")
        if output and found:
            with open(output, "a", encoding="utf-8") as handle:
                handle.write(f"verified={json.dumps(found, separators=(',', ':'))}\n")
        lines = ["### Ontology release", "", "| Consumer | Publication bytes | Outcome | Why |", "|---|---|---|---|"]
        lines += [f"| {n} | `{(sha or '')[:12]}` | **{o}** | {why} |" for n, sha, o, why in rows]
        text = "\n".join(lines) + "\n"
        print(text)
        summary = os.environ.get("GITHUB_STEP_SUMMARY")
        if summary:
            with open(summary, "a", encoding="utf-8") as handle:
                handle.write(text)
        return 0 if all(o in OK_OUTCOMES for _, _, o, _ in rows) else 1

    with open(args.out, "w", encoding="utf-8") as handle:
        json.dump(result, handle, indent=1)
    print(json.dumps(result, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
