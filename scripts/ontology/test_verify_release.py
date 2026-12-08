"""Tests for verify_release.py: outcomes, dispatch receipts, host evidence parsing and the workflows (R1b)."""
import fnmatch
import hashlib
import json
import pathlib
import subprocess
import tempfile
import unittest

import yaml

import verify_release as vr

ROOT = pathlib.Path(__file__).resolve().parents[2]
SHA, OTHER = "a" * 64, "b" * 64
HEAD = "1234abcd" + "0" * 32


def plan(state="deployed", parity=True, sha256=SHA, deployed=(HEAD,)):
    return {"parity": parity, "sha256": sha256, "state": state, "deployed": list(deployed)}


def seen(sha256=SHA, tag="1234abcd", ok=True, **extra):
    return {"ok": ok, "sha256": sha256, "image_tag": tag, **extra}


def run(head=HEAD, status="completed", conclusion="success", step="success"):
    return {"head_sha": head, "status": status, "conclusion": conclusion, "deploy_step": step}


class Outcomes(unittest.TestCase):
    def test_complete_needs_deploy_bytes_and_image(self):
        self.assertEqual(vr.outcome(plan(), seen())[0], "COMPLETE")

    def test_every_other_outcome(self):
        cases = [
            (plan(parity=False), seen(), "INVALID-PUBLICATION"),
            (plan("missing"), seen(), "INCOMPLETE-MISSING"),
            (plan("failed"), seen(), "INCOMPLETE-FAILED"),
            (plan("skipped"), seen(), "INCOMPLETE-SKIPPED-OR-CANCELLED"),
            (plan("pending"), seen(), "PENDING"),
            (plan("api-error"), seen(), "UNAVAILABLE"),
            (plan(), None, "UNAVAILABLE"),
            (plan(), {"ok": False, "reason": "several identity lines"}, "UNAVAILABLE"),
            (plan(), seen(sha256=OTHER), "MISMATCH"),               # healing restart loaded other bytes
            (plan(), seen(tag="deadbeef"), "MISMATCH"),             # image from some other commit
            (plan(), seen(tag="previous"), "MISMATCH"),             # rolled back
            (plan(), seen(tag="latest"), "UNAVAILABLE"),
        ]
        for planned, evidence, expected in cases:
            self.assertEqual(vr.outcome(planned, evidence)[0], expected, (planned, evidence))

    def test_missing_evidence_is_never_complete(self):
        self.assertNotIn("COMPLETE", [r[2] for r in vr.verdict({}, None)])
        both = {n: plan() for n in vr.CONSUMERS}
        self.assertEqual({r[2] for r in vr.verdict(both, None)}, {"UNAVAILABLE"})

    def test_superseded_only_when_the_newer_publication_verifies(self):
        current = {n: plan(sha256=OTHER) for n in vr.CONSUMERS}
        previous = {n: plan(sha256=SHA) for n in vr.CONSUMERS}
        good = {n: seen(sha256=OTHER) for n in vr.CONSUMERS}
        self.assertEqual([r[2] for r in vr.verdict(current, good, previous)], ["COMPLETE", "SUPERSEDED"] * 2)
        drifted = {n: seen(sha256="c" * 64) for n in vr.CONSUMERS}
        self.assertEqual({r[2] for r in vr.verdict(current, drifted, previous)}, {"MISMATCH"})
        unverified = {n: plan("pending", sha256=OTHER) for n in vr.CONSUMERS}
        self.assertNotIn("SUPERSEDED", [r[2] for r in vr.verdict(unverified, good, previous)])


class RunState(unittest.TestCase):
    def test_states(self):
        yes = lambda head: True
        self.assertEqual(vr.run_state([run()], yes), ("deployed", [HEAD]))
        self.assertEqual(vr.run_state([run(step="skipped")], yes)[0], "skipped")   # green run, deploy step skipped
        self.assertEqual(vr.run_state([run(conclusion="cancelled", step=None)], yes)[0], "skipped")
        self.assertEqual(vr.run_state([run(conclusion="failure", step="failure")], yes)[0], "failed")
        self.assertEqual(vr.run_state([run(status="in_progress", conclusion=None, step=None)], yes)[0], "pending")
        self.assertEqual(vr.run_state([], yes)[0], "missing")
        self.assertEqual(vr.run_state([run()], lambda head: False)[0], "missing")   # a run of other content


class FakeRepo:
    """Publication commit 'p'; heads named newer-* contain it; 'changed' carries different artifact bytes."""
    def publication_commit(self, ref, path):
        return "p"

    def sha256_at(self, ref, path):
        return OTHER if ref == "newer-changed" else SHA

    def is_ancestor(self, older, newer):
        return newer.startswith("newer") or newer == older

    def commit_time(self, ref):
        return 1000

    def resolve(self, ref):
        return "newer-tip"


class FakeGitHub:
    def __init__(self, runs=(), fail=()):
        self._runs, self.fail, self.receipts, self.dispatched = list(runs), set(fail), set(), []

    def _check(self, call):
        if call in self.fail:
            raise vr.Unavailable("a GitHub API call failed")

    def runs(self, workflow, deploy_step):
        self._check("runs")
        return self._runs

    def has_status(self, sha, context):
        self._check("has_status")
        return (sha, context) in self.receipts

    def add_status(self, sha, context, description):
        self._check("add_status")
        self.receipts.add((sha, context))

    def dispatch(self, workflow):
        self._check("dispatch")
        self.dispatched.append(workflow)


LATE = 1000 + vr.SETTLE_SECONDS


def make(github, now=LATE, parity=True):
    return vr.build_plan(FakeRepo(), github, lambda script: parity, now)


class Dispatch(unittest.TestCase):
    BOTH = ["deploy-cabin-backend.yml", "deploy-family-hub.yml"]

    def test_a_missing_consumer_is_dispatched_once_however_often_it_is_checked(self):
        github = FakeGitHub()
        first = make(github)
        for _ in range(3):  # workflow_run, push and the hourly run, the new run still not listed
            again = make(github)
        self.assertEqual(github.dispatched, self.BOTH)
        self.assertEqual(first["ui"]["dispatched"], "newer-tip")
        self.assertIsNone(again["ui"]["dispatched"])
        self.assertEqual(again["ui"]["state"], "missing")

    def test_no_dispatch_before_the_run_list_can_have_caught_up(self):
        github = FakeGitHub()
        make(github, now=LATE - 1)
        self.assertEqual(github.dispatched, [])

    def test_no_dispatch_for_an_invalid_publication_or_a_run_that_exists(self):
        for github, parity in ((FakeGitHub(), False), (FakeGitHub([run("newer-a", conclusion="failure", step="failure")]), True),
                               (FakeGitHub([run("newer-a", "in_progress", None, None)]), True), (FakeGitHub([run("newer-a")]), True)):
            make(github, parity=parity)
            self.assertEqual(github.dispatched, [])

    def test_api_failures_never_dispatch_blind(self):
        for call in ("runs", "has_status", "add_status"):
            github = FakeGitHub(fail={call})
            result = make(github)
            self.assertEqual(github.dispatched, [], call)
            if call == "runs":
                self.assertEqual(result["ui"]["state"], "api-error")

    def test_a_failed_dispatch_keeps_its_receipt(self):
        github = FakeGitHub(fail={"dispatch"})
        self.assertTrue(make(github)["ui"]["dispatched"].startswith("failed"))
        github.fail.clear()
        make(github)
        self.assertEqual(github.dispatched, [])

    def test_a_run_of_newer_content_does_not_satisfy_this_publication(self):
        self.assertEqual(make(FakeGitHub([run("newer-changed")]), now=0)["ui"]["state"], "missing")
        self.assertEqual(make(FakeGitHub([run("newer-same")]), now=0)["ui"]["state"], "deployed")


class Publication(unittest.TestCase):
    def test_commit_and_bytes_come_from_git(self):
        with tempfile.TemporaryDirectory() as tmp:
            def git(*args):
                subprocess.run(["git", "-C", tmp, "-c", "user.email=t@example.invalid", "-c", "user.name=t",
                                "-c", "core.autocrlf=false", *args], check=True, capture_output=True)
            git("init", "-q", "-b", "main")
            pathlib.Path(tmp, "a.json").write_bytes(b"{}\n")
            git("add", "-A"); git("commit", "-qm", "base")
            git("checkout", "-qb", "side")
            pathlib.Path(tmp, "a.json").write_bytes(b"[]\n")
            git("commit", "-qam", "change")
            git("checkout", "-q", "main")
            git("merge", "-q", "--no-ff", "side", "-m", "merge")
            pathlib.Path(tmp, "other").write_bytes(b"x")
            git("add", "-A"); git("commit", "-qm", "later")
            repo = vr.Repo(tmp)
            merge = repo.resolve("HEAD~1")
            self.assertEqual(repo.publication_commit("main", "a.json"), merge)  # the merge, which a push run is for
            self.assertEqual(repo.sha256_at("main", "a.json"), hashlib.sha256(b"[]\n").hexdigest())


class HostEvidence(unittest.TestCase):
    LINE = f"INFO c.c.o.ontology.DeviceCatalogService : Catalog loaded identity: source=mount bytes_sha256={SHA}\n"
    INDEX = '<script src="https://example.invalid/x.js"></script><script type="module" crossorigin src="/assets/index-n.js"></script>'

    def host(self, logs=None, index=None, scripts=None, ids=None):
        ids = iter(ids or [])

        def command(*args):
            if args[1] == "inspect":
                name = args[-1]
                return f"{next(ids, 'id1')} {name}:1234abcd 2026-12-08T10:00:00Z true\n"
            self.assertEqual(args[2:4], ("--since", "2026-12-08T10:00:00Z"))  # only this start's lines
            return self.LINE if logs is None else logs

        def get(url):
            if url.endswith("/"):
                return self.INDEX if index is None else index
            return (scripts or {"/assets/index-n.js": f'x="profile-bytes-sha256:{SHA}"'})[url[len(vr.UI_URL):]]

        return vr.observe(command, get)

    def test_reads_both_identities(self):
        result = self.host()
        self.assertEqual((result["backend"]["sha256"], result["backend"]["source"]), (SHA, "mount"))
        self.assertEqual((result["ui"]["sha256"], result["ui"]["image_tag"]), (SHA, "1234abcd"))

    def test_ambiguous_or_missing_logs_are_unavailable(self):
        for logs in ("", self.LINE * 2, "Catalog loaded identity: source=unavailable bytes_sha256=none\n"):
            self.assertFalse(self.host(logs=logs)["backend"]["ok"], logs)

    def test_only_the_script_the_served_index_names_counts(self):
        stale = {"/assets/index-n.js": "no marker", "/assets/index-old.js": f"profile-bytes-sha256:{SHA}"}
        self.assertFalse(self.host(scripts=stale)["ui"]["ok"])
        self.assertFalse(self.host(index="<html></html>")["ui"]["ok"])

    def test_a_container_replaced_while_reading_is_unavailable(self):
        self.assertFalse(self.host(ids=["id1", "id2"])["backend"]["ok"])

    def test_log_content_is_not_published(self):
        result = self.host(logs="password=hunter2\n" + self.LINE)
        self.assertNotIn("hunter2", json.dumps(result))


class Versioned(unittest.TestCase):
    """The names the verifier relies on, checked against the parsed workflows and sources."""

    def workflow(self, name):
        return yaml.safe_load((ROOT / ".github" / "workflows" / name).read_text(encoding="utf-8"))

    def test_deploy_steps_triggers_and_parity(self):
        triggers = {"backend": "cabin-orchestration-platform/backend/src/main/resources/ontology/device-catalog.json",
                    "ui": vr.CONSUMERS["ui"]["artifact"]}
        for name, consumer in vr.CONSUMERS.items():
            doc = self.workflow(consumer["workflow"])
            steps = doc["jobs"]["deploy"]["steps"]
            names = [s.get("name") for s in steps]
            self.assertIn(consumer["deploy_step"], names)
            paths = doc[True]["push"]["paths"]  # YAML reads the key `on` as true
            self.assertTrue(any(fnmatch.fnmatch(triggers[name], p.replace("**", "*")) for p in paths), (name, paths))
            gate = [i for i, s in enumerate(steps) if consumer["parity"] in s.get("run", "") and "--check" in s["run"]]
            self.assertEqual(len(gate), 1, name)
            builds = [i for i, s in enumerate(steps) if i != gate[0] and names[i] != "Pull latest" and
                      any(w in s.get("run", "") for w in ("mvn test", "docker build", "build cabin-backend", "deploy-ui.sh"))]
            self.assertLess(gate[0], min(builds), name)

    def test_the_backend_still_writes_the_line_that_is_read(self):
        source = (ROOT / "cabin-orchestration-platform/backend/src/main/java/com/cabin/orchestrator/ontology/"
                         "DeviceCatalogService.java").read_text(encoding="utf-8")
        self.assertIn('"Catalog loaded identity: source={} bytes_sha256={}"', source)

    def test_verify_workflow_permissions_and_no_waiting(self):
        doc = self.workflow("verify-release.yml")
        jobs = doc["jobs"]
        self.assertEqual(doc["permissions"], {"contents": "read"})
        self.assertEqual([n for n, j in jobs.items() if "write" in j.get("permissions", {}).values()], ["plan"])
        self.assertEqual(jobs["plan"]["concurrency"]["cancel-in-progress"], False)
        hosted = [n for n, j in jobs.items() if j["runs-on"] != "ubuntu-latest"]
        self.assertEqual(hosted, ["observe"])
        self.assertLessEqual(jobs["observe"]["timeout-minutes"], 5)
        self.assertNotIn("needs", jobs["plan"])     # a missing deploy is handled even if the host is offline
        self.assertNotIn("needs", jobs["observe"])
        self.assertNotIn("pull_request", doc[True])  # nothing from a pull request reaches the host runner
        for job in jobs.values():
            for step in job["steps"]:
                self.assertNotRegex(step.get("run", ""), r"\bsleep\b|gh run watch")


if __name__ == "__main__":
    unittest.main()
