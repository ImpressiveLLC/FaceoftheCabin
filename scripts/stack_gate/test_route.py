"""Offline #970 routing contracts. No Docker, host, workflow or remote access."""
from pathlib import Path
import subprocess
import tempfile
import unittest

from route import INFRA, STACK, classify_push, route, Route


class Routing(unittest.TestCase):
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
