"""#969: Guard discovery step order and failure propagation. W-230 owns source pinning."""
from pathlib import Path
import unittest

import yaml


WORKFLOW = Path(__file__).resolve().parents[2] / ".github/workflows/deploy-cabin-discovery.yml"


class DiscoveryContract(unittest.TestCase):
    def test_release_sequence(self):
        flow = yaml.safe_load(WORKFLOW.read_text(encoding="utf8"))
        job = flow["jobs"]["deploy"]
        steps = job["steps"][:3]
        self.assertEqual([s["name"] for s in steps], [
            "Pull latest", "Validate cabin-discovery (pytest)", "Rebuild and restart cabin-discovery"])
        for scope in (flow, job):
            self.assertFalse({"env", "defaults", "container"} & scope.keys(), "Review inherited settings")
        for scope in (job, *steps):
            self.assertFalse({"if", "continue-on-error", "shell", "working-directory"} & scope.keys(),
                             scope.get("name", "deploy"))
        binding = steps[0]["env"]
        self.assertEqual(set(binding), {"DEPLOY_PATH"})
        self.assertRegex(binding["DEPLOY_PATH"], r"^\$\{\{\s*vars\.CABIN_REPO_PATH\s*\|\|\s*'/[^']+'\s*\}\}$")
        for step in steps:
            self.assertEqual(step["env"], binding)
            self.assertIn("$DEPLOY_PATH", step["run"])
        # The summary is written after pytest. Capture its status before any other command.
        qa = steps[1]["run"].strip()
        lines = [line.strip() for line in qa.splitlines()]
        run = lines.index('OUTPUT=$(docker run --rm "$QA_TAG" 2>&1)')
        self.assertEqual(lines[run + 1], "TEST_EXIT=$?")
        self.assertEqual(lines[-1], "exit $TEST_EXIT")


if __name__ == "__main__":
    unittest.main()
