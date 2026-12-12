"""W-235: the catalog PR job must exercise the deploy validator on tracked files."""
from copy import deepcopy
from pathlib import Path
import re
import unittest

import yaml

WORKFLOWS = Path(__file__).resolve().parents[2] / ".github/workflows"
VALIDATOR = "scripts/ontology/check-parity.sh"
# W-230 owns these existing unvalidated resets. A new one must fail review.
LEGACY = {"deploy-cabin-discovery.yml", "deploy-production-stack.yml", "rotate-secrets.yml"}


def check_publishers(workflows):
    pinned, resets = set(), set()
    for name, doc in workflows.items():
        for job in doc["jobs"].values():
            for step in job.get("steps", []):
                run = step.get("run", "")
                env = step.get("env", {})
                if re.search(r"(?m)^\s*git reset --hard origin/main\b", run):
                    resets.add(name)
                if re.search(r"(?m)^\s*bash \S*pin-build-source\.sh", run):
                    pinned.add(name)
                    if env.get("PIN_VALIDATE") != VALIDATOR:
                        raise ValueError(f"{name} must validate the pinned export with {VALIDATOR}")
                if "PIN_VALIDATE" in env and env["PIN_VALIDATE"] != VALIDATOR:
                    raise ValueError(f"{name} introduces a validator without PR coverage")
    if not {"deploy-cabin-backend.yml", "deploy-family-hub.yml"} <= pinned:
        raise ValueError(f"Missing pinned deploy, found {pinned}")
    if resets != LEGACY:
        raise ValueError(f"Reconcile W-230 reset inventory: {resets ^ LEGACY}")


class PublicationCI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.docs = {p.name: yaml.safe_load(p.read_text(encoding="utf-8"))
                    for p in WORKFLOWS.iterdir() if p.suffix in {".yml", ".yaml"}}
        cls.gate = cls.docs["ontology-catalog-gate.yml"]

    def test_publication_inventory(self):
        check_publishers(self.docs)

    def test_missing_validator_fails(self):
        workflows = deepcopy(self.docs)
        steps = workflows["deploy-family-hub.yml"]["jobs"]["deploy"]["steps"]
        env = next(s["env"] for s in steps if "PIN_VALIDATE" in s.get("env", {}))
        del env["PIN_VALIDATE"]
        with self.assertRaisesRegex(ValueError, "deploy-family-hub.yml must validate"):
            check_publishers(workflows)

    def test_pr_trigger(self):
        # PyYAML interprets the unquoted key 'on' as True.
        trigger = self.gate[True]["pull_request"]
        self.assertEqual(set(trigger), {"paths"})
        self.assertTrue({"scripts/ontology/**", "scripts/pin-build-source.sh",
                         ".github/workflows/**"} <= set(trigger["paths"]))
        self.assertFalse(any(p.startswith("!") for p in trigger["paths"]))

    def test_required_catalog_step(self):
        job = self.gate["jobs"]["catalog"]
        matches = [s for s in job["steps"] if s.get("name") == "Validate publication in deploy container"]
        self.assertEqual(len(matches), 1)
        step = matches[0]
        for scope in (job, step):
            self.assertNotIn("if", scope)
            self.assertNotIn("continue-on-error", scope)
        self.assertEqual(step["shell"], "bash")
        self.assertEqual(step["run"].splitlines(), [
            'export_dir=$(mktemp -d)',
            'git archive HEAD | tar -x -C "$export_dir"',
            f'bash "$export_dir/{VALIDATOR}" "$export_dir"',
            'echo "- deploy container parity: PASS" >> "$GITHUB_STEP_SUMMARY"',
        ])
