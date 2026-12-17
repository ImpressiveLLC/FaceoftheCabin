"""Tests for verify_release.py: outcomes, dispatch receipts, host evidence parsing and the workflows (R1b)."""
import fnmatch
import hashlib
import json
import pathlib
import shutil
import subprocess
import sys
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
            (plan(), seen(mounted_sha256=OTHER), "MISMATCH"),       # mount drifted, process not restarted yet
        ]
        for planned, evidence, expected in cases:
            self.assertEqual(vr.outcome(planned, evidence)[0], expected, (planned, evidence))

    def test_missing_evidence_is_never_complete(self):
        self.assertNotIn("COMPLETE", [r[2] for r in vr.verdict({}, None)])
        both = {n: plan() for n in vr.CONSUMERS}
        self.assertEqual({r[2] for r in vr.verdict(both, None)}, {"UNAVAILABLE"})

    def test_superseded_only_when_the_newer_publication_verifies(self):
        current = {n: plan(sha256=OTHER) for n in vr.CONSUMERS}
        current = {n: {**plan(sha256=OTHER), "older": [plan(sha256=SHA)]} for n in vr.CONSUMERS}
        good = {n: seen(sha256=OTHER) for n in vr.CONSUMERS}
        self.assertEqual([r[2] for r in vr.verdict(current, good)], ["COMPLETE", "SUPERSEDED"] * 2)
        drifted = {n: seen(sha256="c" * 64) for n in vr.CONSUMERS}
        self.assertEqual({r[2] for r in vr.verdict(current, drifted)}, {"MISMATCH"})
        unverified = {n: {**plan("pending", sha256=OTHER), "older": [plan(sha256=SHA)]} for n in vr.CONSUMERS}
        self.assertNotIn("SUPERSEDED", [r[2] for r in vr.verdict(unverified, good)])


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
    def publication_commits(self, ref, path):
        return ["p"]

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
        self._runs, self.fail, self.receipts, self.dispatched = list(runs), set(fail), {}, []

    def _check(self, call):
        if call in self.fail:
            raise vr.Unavailable("a GitHub API call failed")

    def runs(self, workflow, deploy_step, since, qualifies):
        self._check("runs")
        return self._runs

    def has_ref(self, name):
        self._check("has_ref")
        return name in self.receipts

    def claim(self, name, commit, metadata):
        self._check("claim")
        if name in self.receipts:
            raise vr.Unavailable("the receipt already exists")
        self.receipts[name] = metadata

    def dispatch(self, workflow):
        self._check("dispatch")
        self.dispatched.append(workflow)


LATE = 1000 + vr.SETTLE_SECONDS


def make(github, now=LATE, parity=True):
    return vr.build_plan(FakeRepo(), github, lambda script, ref: parity, now, dispatch=True)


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
        self.assertIn("unconfirmed", vr.outcome(again["ui"], seen())[1])
        record = github.receipts[vr.receipt_ref("ui", "p", SHA)]
        self.assertEqual((record["sha256"], record["publication_commit"], record["main_at_dispatch"]), (SHA, "p", "newer-tip"))

    def test_losing_the_claim_race_does_not_dispatch(self):
        github = FakeGitHub()
        github.has_ref = lambda name: False          # both saw no receipt
        make(github)
        make(github)
        self.assertEqual(github.dispatched, self.BOTH)

    def test_planning_alone_never_writes(self):
        github = FakeGitHub()
        vr.build_plan(FakeRepo(), github, lambda script, ref: True, LATE)
        self.assertEqual((github.dispatched, github.receipts), ([], {}))

    def test_only_the_missing_consumer_heals_after_an_unrelated_push(self):
        for name, consumer in vr.CONSUMERS.items():
            with self.subTest(missing=name):
                github = FakeGitHub()
                github.runs = lambda workflow, *_: [] if workflow == consumer["workflow"] else [run("newer-tip")]
                make(github, now=LATE - 1)
                self.assertEqual(github.dispatched, [])
                make(github)
                make(github)
                self.assertEqual(github.dispatched, [consumer["workflow"]])

    def test_no_dispatch_before_the_run_list_can_have_caught_up(self):
        github = FakeGitHub()
        make(github, now=LATE - 1)
        self.assertEqual(github.dispatched, [])

    def test_no_dispatch_for_an_invalid_publication_or_a_run_that_exists(self):
        for github, parity in ((FakeGitHub(), False), (FakeGitHub([run("newer-a", conclusion="failure", step="failure")]), True),
                               (FakeGitHub([run("newer-a", step="skipped")]), True),
                               (FakeGitHub([run("newer-a", conclusion="cancelled", step=None)]), True),
                               (FakeGitHub([run("newer-a", "in_progress", None, None)]), True), (FakeGitHub([run("newer-a")]), True)):
            make(github, parity=parity)
            self.assertEqual(github.dispatched, [])

    def test_api_failures_never_dispatch_blind(self):
        for call in ("runs", "has_ref", "claim"):
            github = FakeGitHub(fail={call})
            result = make(github)
            self.assertEqual(github.dispatched, [], call)
            if call == "runs":
                self.assertEqual(result["ui"]["state"], "api-error")

    def test_a_failed_dispatch_keeps_its_receipt(self):
        github = FakeGitHub(fail={"dispatch"})
        self.assertTrue(make(github)["ui"]["dispatched"].startswith("unconfirmed"))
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
            self.assertEqual(repo.publication_commits("main", "a.json")[0], merge)  # the merge, which a push run is for
            self.assertEqual(repo.sha256_at("main", "a.json"), hashlib.sha256(b"[]\n").hexdigest())


class History(unittest.TestCase):
    """Two publications, P1 then P2, both after the baseline."""

    class TwoRepo(FakeRepo):
        def publication_commits(self, ref, path):
            return ["p2", "p1", "base"]

        def sha256_at(self, ref, path):
            return {"p1": SHA, "newer-p1": SHA, "base": "c" * 64}.get(ref, OTHER)

        def is_ancestor(self, older, newer):
            if newer == vr.BASELINE:
                return older == "base"
            return older == newer or newer == HEAD or (older, newer) == ("p1", "newer-p1")

    def planned(self, github, parity=lambda script, ref: True):
        return vr.build_plan(self.TwoRepo(), github, parity, LATE)

    def rows(self, plan, evidence, name="ui"):
        return [r[2] for r in vr.verdict(plan, {n: evidence for n in vr.CONSUMERS}) if r[0] == name]

    def test_a_publication_that_never_deployed_stays_listed_until_a_newer_one_verifies(self):
        github = FakeGitHub([run(HEAD, "in_progress", None, None)])   # coalesced: only P2 ever started
        plan = self.planned(github)
        self.assertEqual([o["commit"] for o in plan["ui"]["older"]], ["p1"])
        self.assertEqual(self.rows(plan, seen()), ["PENDING", "INCOMPLETE-MISSING"])
        done = self.planned(FakeGitHub([run()]))
        self.assertEqual(self.rows(done, seen(sha256=OTHER)), ["COMPLETE", "SUPERSEDED"])

    def test_the_walk_stops_at_the_checkpoint(self):
        github = FakeGitHub()
        github.receipts[vr.verified_ref("ui", "p1", SHA)] = {}
        plan = self.planned(github)
        self.assertEqual(plan["ui"]["older"], [])
        self.assertEqual([o["commit"] for o in plan["backend"]["older"]], ["p1"])

    def test_an_older_invalid_publication_is_not_complete_while_the_newer_one_is_pending(self):
        github = FakeGitHub([run("newer-p1"), run(HEAD, "in_progress", None, None)])
        parity = lambda script, ref: ref is None        # the checked-out tree is valid, the old commit is not
        plan = self.planned(github, parity)
        self.assertEqual(self.rows(plan, seen()), ["PENDING", "INVALID-PUBLICATION"])
        self.assertEqual(vr.newly_verified(plan, {n: seen() for n in vr.CONSUMERS}), [])

    def test_more_open_publications_than_one_run_covers_is_red(self):
        repo = self.TwoRepo()
        repo.publication_commits = lambda ref, path: [f"q{i}" for i in range(vr.MAX_OPEN + 2)]
        repo.is_ancestor = lambda older, newer: False
        plan = vr.build_plan(repo, FakeGitHub(), lambda script, ref: True, LATE)
        self.assertTrue(plan["ui"]["truncated"])
        self.assertEqual(self.rows(plan, seen())[-1], "UNAVAILABLE")

    def test_only_a_complete_publication_is_recorded_and_only_once(self):
        github = FakeGitHub([run()])
        evidence = {n: seen(sha256=OTHER) for n in vr.CONSUMERS}
        found = vr.newly_verified(self.planned(github), evidence)
        self.assertEqual(found, [["backend", "p2", OTHER], ["ui", "p2", OTHER]])
        self.assertEqual(vr.record(found, github, LATE), 0)
        self.assertEqual(vr.record(found, github, LATE), 0)
        self.assertEqual(vr.newly_verified(self.planned(github), evidence), [])
        self.assertEqual(vr.record(found, FakeGitHub(fail={"claim"}), LATE), 1)


class OverlappingDeploys(unittest.TestCase):
    """An earlier run of the same bytes succeeded; a newer deploy has started its container and is still going."""
    NEW = "9876fedc" + "0" * 32
    CHANGED = "5555aaaa" + "0" * 32

    class HexRepo(FakeRepo):
        """Every head contains the publication; only CHANGED carries other artifact bytes."""
        def is_ancestor(self, older, newer):
            return newer != vr.BASELINE

        def sha256_at(self, ref, path):
            return OTHER if ref == OverlappingDeploys.CHANGED else SHA

    def planned(self, later):
        github = FakeGitHub([later, run()])
        return vr.build_plan(self.HexRepo(), github, lambda script, ref: True, LATE)["backend"]

    def going(self, step=None):
        return run(self.NEW, "in_progress", None, step)

    def test_the_new_image_is_pending_not_complete_and_not_a_mismatch(self):
        item, evidence = self.planned(self.going()), seen(tag="9876fedc")
        self.assertEqual((item["state"], item["deployed"], item["running"]), ("deployed", [HEAD], [self.NEW]))
        self.assertEqual(vr.outcome(item, evidence)[0], "PENDING")
        self.assertEqual(vr.newly_verified({"backend": item}, {"backend": evidence}), [])
        after = self.planned(run(self.NEW))
        self.assertEqual(vr.outcome(after, evidence)[0], "COMPLETE")

    def test_nothing_else_becomes_pending_because_a_run_is_going(self):
        item = self.planned(self.going())
        cases = [
            (seen(tag="deadbeef"), "MISMATCH"),
            (seen(tag="previous"), "MISMATCH"),
            (seen(tag="9876fedc", sha256=OTHER), "MISMATCH"),
            (seen(tag="9876fedc", mounted_sha256=OTHER), "MISMATCH"),
            (seen(tag="latest"), "UNAVAILABLE"),
            ({"ok": False, "reason": "several identity lines"}, "UNAVAILABLE"),
            (None, "UNAVAILABLE"),
        ]
        for evidence, expected in cases:
            self.assertEqual(vr.outcome(item, evidence)[0], expected, evidence)
        for changed, expected in (({"parity": False}, "INVALID-PUBLICATION"), ({"state": "api-error"}, "UNAVAILABLE")):
            self.assertEqual(vr.outcome({**item, **changed}, seen(tag="9876fedc"))[0], expected)

    def test_a_failed_cancelled_or_skipped_run_leaves_its_image_a_mismatch(self):
        for later in (self.going("failure"), self.going("skipped"), self.going("cancelled"),
                      run(self.NEW, "completed", "failure", "failure"),
                      run(self.NEW, "completed", "cancelled", None),
                      run(self.NEW, "completed", "success", "skipped"),
                      run(self.CHANGED, "in_progress", None, None)):
            item = self.planned(later)
            self.assertEqual(item["running"], [], later)
            self.assertEqual(vr.outcome(item, seen(tag=later["head_sha"][:8]))[0], "MISMATCH", later)


class PagedGitHub(vr.GitHub):
    """Pages of runs; every run's deploy step succeeded."""

    def __init__(self, pages):
        super().__init__("o/r")
        self.pages = pages

    def _api(self, path, *args):
        if path.endswith("/jobs"):
            return {"jobs": [{"steps": [{"name": "deploy", "conclusion": "success"}]}]}
        page = self.pages[int(path.rsplit("page=", 1)[1]) - 1]
        if page is None:
            raise vr.Unavailable("a GitHub API call failed")
        return {"workflow_runs": page}


class RunSearch(unittest.TestCase):
    SINCE = vr.epoch("2026-12-08T00:00:00Z")

    def entry(self, number, head="other", created="2026-12-08T01:00:00Z"):
        return {"id": number, "head_sha": head, "created_at": created, "status": "completed", "conclusion": "success"}

    def search(self, *pages):
        return PagedGitHub(list(pages)).runs("w.yml", "deploy", self.SINCE, lambda head: head == "mine")

    def full(self):
        return [self.entry(i) for i in range(vr.RUNS_PER_PAGE)]

    def test_a_qualifying_run_on_page_two_is_found(self):
        self.assertEqual([r["head_sha"] for r in self.search(self.full(), [self.entry(99, "mine")])], ["mine"])

    def test_the_search_ends_at_a_run_older_than_the_publication(self):
        old = self.entry(1, "mine", "2026-12-07T00:00:00Z")
        self.assertEqual(self.search([old]), [])

    def test_a_later_page_that_fails_or_a_search_that_is_cut_off_is_unavailable(self):
        for pages in ((self.full(), None), tuple(self.full() for _ in range(vr.MAX_PAGES))):
            with self.assertRaises(vr.Unavailable):
                self.search(*pages)


class Bounds(unittest.TestCase):
    def python(self, code, **limits):
        return vr.command(sys.executable, "-c", code, **limits)

    def test_output_within_the_limit_is_returned(self):
        self.assertEqual(self.python("print('ok')", limit=100).strip(), "ok")

    def test_output_over_the_limit_is_unavailable_and_not_quoted(self):
        with self.assertRaises(vr.Unavailable) as caught:
            self.python("import sys\nwhile True: sys.stdout.write('hunter2' * 1000)", limit=10000, timeout=30)
        self.assertIn("over the size limit", str(caught.exception))
        self.assertNotIn("hunter2", str(caught.exception))

    def test_a_silent_command_is_stopped_at_the_timeout(self):
        with self.assertRaisesRegex(vr.Unavailable, "timed out"):
            self.python("import time; time.sleep(30)", timeout=1)

    def test_a_large_ui_response_is_unavailable(self):
        with tempfile.TemporaryDirectory() as tmp:
            big = pathlib.Path(tmp, "big.js")
            big.write_bytes(b"x" * 101)
            self.assertEqual(len(vr.fetch(big.as_uri(), limit=101)), 101)
            with self.assertRaisesRegex(vr.Unavailable, "over the size limit"):
                vr.fetch(big.as_uri(), limit=100)


class OldCommitParity(unittest.TestCase):
    def test_parity_is_judged_on_the_commit_it_names(self):
        with tempfile.TemporaryDirectory() as tmp:
            def git(*args):
                subprocess.run(["git", "-C", tmp, "-c", "user.email=t@example.invalid", "-c", "user.name=t",
                                "-c", "core.autocrlf=false", *args], check=True, capture_output=True)
            git("init", "-q", "-b", "main")
            script = pathlib.Path(tmp, "check.py")
            script.write_bytes(b"raise SystemExit(1)\n")
            git("add", "-A"); git("commit", "-qm", "bad")
            repo = vr.Repo(tmp)
            bad = repo.resolve("HEAD")
            script.write_bytes(b"raise SystemExit(0)\n")
            git("commit", "-qam", "good")
            self.assertFalse(vr.run_parity("check.py", bad, repo))
            self.assertTrue(vr.run_parity("check.py", "HEAD", repo))
            self.assertFalse(vr.run_parity("check.py", "no-such-ref", repo))


class HostEvidence(unittest.TestCase):
    LINE = f"INFO c.c.o.ontology.DeviceCatalogService : Catalog loaded identity: source=mount bytes_sha256={SHA}\n"
    INDEX = '<script src="https://example.invalid/x.js"></script><script type="module" crossorigin src="/assets/index-n.js"></script>'

    def host(self, logs=None, index=None, scripts=None, ids=None, mounted=None):
        ids = iter(ids or [])
        mounted = iter(mounted or [])

        def command(*args):
            if args[1] == "inspect":
                name = args[-1]
                return f"{next(ids, 'id1')} {name}:1234abcd 2026-12-08T10:00:00Z true\n"
            if args[1] == "exec":
                return f"{next(mounted, SHA)}  {vr.MOUNTED_CATALOG}\n"
            self.assertEqual(args[2:6], ("--since", "2026-12-08T10:00:00Z", "--until", "2026-12-08T10:10:00Z"))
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

    def test_the_mounted_file_is_compared_and_must_hold_still(self):
        self.assertEqual(self.host(mounted=[OTHER, OTHER])["backend"]["mounted_sha256"], OTHER)
        self.assertFalse(self.host(mounted=[SHA, OTHER])["backend"]["ok"])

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
            self.assertEqual(steps[names.index("Pull latest")]["env"]["PIN_VALIDATE"], "scripts/ontology/check-parity.sh")
        check = (ROOT / "scripts/ontology/check-parity.sh").read_text(encoding="utf-8")
        for consumer in vr.CONSUMERS.values():
            self.assertIn(pathlib.Path(consumer["parity"]).name, check)

    def test_deploy_push_paths(self):
        # These two workflows use only positive literals and directory/** patterns.
        # A deletion contributes the old path; a rename contributes both sides.
        paths = {}
        for name, consumer in vr.CONSUMERS.items():
            events = self.workflow(consumer["workflow"])[True]
            self.assertIn("workflow_dispatch", events)
            self.assertEqual(events["push"]["branches"], ["main"])
            paths[name] = events["push"]["paths"]
            for pattern in paths[name]:
                self.assertRegex(pattern, r"^[a-zA-Z0-9_./-]+(?:/\*\*)?$")

        platform = "cabin-orchestration-platform/"
        backend = platform + "backend/"
        ui = platform + "ui/"
        java = backend + "src/main/java/com/cabin/orchestrator/"
        controller = java + "locations/LocationsController.java"
        image = backend + "src/main/resources/ontology/device-catalog.json"
        profile = ui + "src/attentionProfiles.json"
        catalog = "docs/ontology/device-catalog.json"
        oracle = "docs/governance/verification/measurement-attention/oracle-cases.json"
        both = {"backend", "ui"}
        cases = [
            ("backend only", [controller, backend + "src/test/java/DemoAccessTest.java"], {"backend"}),
            ("backend build", [backend + "pom.xml"], {"backend"}),
            ("mixed", [controller, ui + "src/App.jsx"], both),
            ("shared fixture", [controller, platform + "contracts/pm25-history.json"], both),
            ("generated catalog", [catalog, image], both),
            ("image copy only", [image], both),
            ("catalog input", [java + "devices/model/DeviceType.java"], both),
            ("profile only", [profile], {"ui"}),
            ("both artifacts", [catalog, image, profile], both),
            ("removed UI input", [ui + "nginx.conf"], {"ui"}),
            ("rename into UI", ["notes.txt", ui + "public/icon.svg"], {"ui"}),
            ("rename out of Hub", ["family-hub/old.js", "old.js"], {"ui"}),
            ("rename across consumers", [ui + "old.json", backend + "new.json"], both),
            ("deleted backend test", [backend + "src/test/java/OldTest.java"], {"backend"}),
            ("unrelated rename", ["docs/a.md", "docs/b.md"], set()),
        ]
        for path in ("family-hub/test/Dockerfile", ui + "test/Dockerfile", platform + "contracts/data.json",
                     "scripts/deploy-ui.sh", ".github/workflows/deploy-family-hub.yml", oracle, "docs/ontology.yaml",
                     catalog, "docs/ontology/catalog-seed.yaml", "docs/ontology/attention-profiles.yaml",
                     "docs/ontology/schema/device-catalog.schema.json",
                     "docs/ontology/schema/device-reporting-relationship.schema.json",
                     "scripts/ontology/generate_catalog.py", "scripts/ontology/generate_attention_profiles.py",
                     "scripts/ontology/Dockerfile.parity", "scripts/ontology/check-parity.sh"):
            cases.append((path, [path], {"ui"}))
        for path in ("scripts/pin-build-source.sh", platform + "infra/docker-compose.yml",
                     platform + "infra/docker-compose.m920q.yml"):
            cases.append((path, [path], both))
        for path in ("docs/MAINTENANCE.md", "scripts/ontology/test_verify_release.py",
                     platform + "infra/init-db/schema.sql", platform + "discovery-service/Dockerfile",
                     platform + "ui-notes/example.md", "family-hub-old/file.js"):
            cases.append((path, [path], set()))
        for label, changed, expected in cases:
            with self.subTest(change=label):
                matched = {name for name, patterns in paths.items()
                           if any(fnmatch.fnmatchcase(path, pattern) for pattern in patterns for path in changed)}
                self.assertEqual(matched, expected)

    def test_release_watches_both_deployments_and_publications(self):
        events = self.workflow("verify-release.yml")[True]
        self.assertIn("workflow_dispatch", events)
        self.assertTrue(events["schedule"])
        self.assertEqual(events["push"]["branches"], ["main"])
        self.assertEqual(events["workflow_run"]["types"], ["completed"])
        self.assertEqual(events["workflow_run"]["branches"], ["main"])
        for consumer in vr.CONSUMERS.values():
            workflow = self.workflow(consumer["workflow"])
            self.assertIn(workflow["name"], events["workflow_run"]["workflows"])
            self.assertTrue(any(fnmatch.fnmatchcase(consumer["artifact"], p) for p in events["push"]["paths"]))

    def test_parity_rejects_changed_content_with_unchanged_source_stamps(self):
        import generate_attention_profiles as profiles
        committed = profiles.lf_text(profiles.OUTPUT)
        data = json.loads(committed)
        tampered = committed.replace('"version"', '"version_"', 1)
        self.assertEqual(json.loads(tampered)["sourceSha256"], data["sourceSha256"])
        self.assertNotEqual(profiles.generate(), tampered)
        with tempfile.TemporaryDirectory() as tmp:
            for part in ("scripts/ontology", "docs/ontology.yaml", "docs/ontology",
                         "cabin-orchestration-platform/backend/src/main", "cabin-orchestration-platform/ui/src/attentionProfiles.json"):
                source, target = ROOT / part, pathlib.Path(tmp, part)
                target.parent.mkdir(parents=True, exist_ok=True)
                if source.is_dir():
                    shutil.copytree(source, target, dirs_exist_ok=True)
                else:
                    shutil.copy2(source, target)
            check = [sys.executable, "-B", str(pathlib.Path(tmp, vr.CONSUMERS["backend"]["parity"])), "--check"]
            self.assertEqual(subprocess.run(check, capture_output=True).returncode, 0)
            for copy in ("docs/ontology/device-catalog.json",
                         "cabin-orchestration-platform/backend/src/main/resources/ontology/device-catalog.json"):
                path = pathlib.Path(tmp, copy)
                text = path.read_bytes()
                changed = text.replace(b'"category"', b'"category_"', 1)
                self.assertNotEqual(changed, text)
                path.write_bytes(changed)
            self.assertNotEqual(subprocess.run(check, capture_output=True).returncode, 0)

    def test_the_backend_still_writes_the_line_that_is_read(self):
        source = (ROOT / "cabin-orchestration-platform/backend/src/main/java/com/cabin/orchestrator/ontology/"
                         "DeviceCatalogService.java").read_text(encoding="utf-8")
        self.assertIn('"Catalog loaded identity: source={} bytes_sha256={}"', source)

    def test_verify_workflow_permissions_and_no_waiting(self):
        doc = self.workflow("verify-release.yml")
        jobs = doc["jobs"]
        self.assertEqual(doc["permissions"], {"contents": "read"})
        self.assertEqual([n for n, j in jobs.items() if "write" in j.get("permissions", {}).values()], ["dispatch", "record"])
        self.assertEqual(jobs["dispatch"]["concurrency"]["cancel-in-progress"], False)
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
