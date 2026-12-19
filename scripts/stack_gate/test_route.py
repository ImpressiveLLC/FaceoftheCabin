"""Offline #970 routing contracts. No Docker, host, workflow or remote access."""
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch

from decide import decide
from plan import Refused
from policy import base_policy

from route import INFRA, STACK, changed_paths, route, Route, UnsupportedGit


class Routing(unittest.TestCase):
    @patch("route.git", side_effect=subprocess.CalledProcessError(129, "git"))
    def test_old_git_refuses_with_reason(self, _git):
        with self.assertRaisesRegex(UnsupportedGit, "--no-lazy-fetch"):
            changed_paths(".", "a" * 40, "b" * 40)

    def test_isolated_changes_are_hosted_only(self):
        for path in (".github/workflows/deploy-production-stack.yml",
                     INFRA + "homeassistant.image", INFRA + "cabin-security/homeassistant/test/ha-sim/run_sim.py",
                     "scripts/stack_gate/route.py", STACK + "README.md"):
            with self.subTest(path=path):
                self.assertEqual(route([path]), Route.HOSTED_ONLY)

    def test_strongest_check_wins_in_both_orders(self):
        app = INFRA + "docker-compose.m920q.yml"
        self.assertEqual(route([app]), Route.VALIDATE_SMOKE)
        for asset in ("docker-compose.yml", "frigate/config.yml"):
            paths = [STACK + asset, app, INFRA + "homeassistant.image"]
            self.assertEqual(route(paths), Route.REQUIRE_PLAN)
            self.assertEqual(route(paths[::-1]), Route.REQUIRE_PLAN)

    def test_unknown_stack_inputs_and_incomplete_evidence_fail_closed(self):
        for paths in ([], [STACK + "new.yaml", STACK + "docker-compose.yml"],
                      ["../bad"], ["/absolute"], ["bad\\path"], [""]):
            with self.subTest(paths=paths):
                self.assertEqual(route(paths), Route.REFUSE)

    def test_push_spans_all_commits_and_both_sides_of_moves(self):
        def classify_push(root, before, after):
            try:
                return route(changed_paths(root, before, after))
            except UnsupportedGit as exc:
                self.skipTest(str(exc))

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)

            def git(*args):
                return subprocess.check_output(["git", "-C", directory, *args], text=True).strip()

            def commit():
                git("add", "-A")
                git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid",
                    "-c", "commit.gpgSign=false", "commit", "-qm", "fixture")
                return git("rev-parse", "HEAD")

            git("init", "-q")
            config = root / STACK / "docker-compose.yml"
            config.parent.mkdir(parents=True)
            config.write_text("services: {}")
            policy = root / "scripts/stack_gate"
            policy.mkdir(parents=True)
            for module in ("route.py", "plan.py", "decide.py", "recovery.py"):
                (policy / module).write_bytes(b"base policy")
            variants = policy / "variants.json"
            variants.write_text('{"fixture": "SIM_MODE=base"}')
            base = commit()
            config.rename(root / "moved.yml")
            middle = commit()
            (root / "notes.md").write_text("notes")
            head = commit()
            self.assertEqual(classify_push(root, base, head), Route.REQUIRE_PLAN)
            self.assertEqual(classify_push(root, middle, head), Route.HOSTED_ONLY)
            for before in ("", "0" * 40, "a" * 40, head, "--help"):
                self.assertEqual(classify_push(root, before, head), Route.REFUSE)
            self.assertEqual(classify_push(root, head, base), Route.REFUSE)
            doc = {"services": {"homeassistant": {"image": "core"}, "frigate": {"image": "video"}}}
            render = Mock(return_value={"fixture": doc})
            with self.assertRaisesRegex(Refused, "Missing Compose"):
                decide(root, base, head, render)
            config.write_text("next committed version")
            variants.write_text('{"head": "SIM_MODE=head"}')
            final = commit()
            config.write_text("uncommitted drift")
            render.reset_mock()
            result = decide(root, base, final, render)
            self.assertEqual(result.route, Route.VALIDATE_SMOKE)
            for call in render.call_args_list:
                self.assertEqual(dict(call.args[1]), {"fixture": "SIM_MODE=base"})
                with self.assertRaises(TypeError):
                    call.args[1]["fixture"] = "changed"
            self.assertEqual([c.args[0] for c in render.call_args_list],
                             [b"services: {}", b"next committed version"])

            # A4. Extract only base bytes even when the push edits its own policy.
            (policy / "route.py").write_bytes(b"head policy")
            (policy / "other.py").write_bytes(b"unexpected module")
            changed = commit()
            (policy / "route.py").write_bytes(b"worktree policy")
            self.assertEqual(classify_push(root, base, changed), Route.REQUIRE_PLAN)
            bundle = base_policy(root, base)
            self.assertEqual(bundle["route.py"], b"base policy")
            self.assertNotIn("other.py", bundle)
            self.assertEqual(git("rev-parse", "HEAD"), changed)
            self.assertEqual((policy / "route.py").read_bytes(), b"worktree policy")
            with self.assertRaises(Refused):
                base_policy(root, "main")
            (policy / "route.py").unlink()
            missing = commit()
            with self.assertRaises(Refused):
                base_policy(root, missing)
