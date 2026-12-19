"""#970 B3. Only fixed synthetic Compose inputs, no engine operations."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from policy import variants_from
from plan import Refused, candidates


TEMPLATE = """services:
  homeassistant:
    image: fixture/core:1
  frigate:
    image: fixture/video:1
  broker:
    image: fixture/broker:1
    environment:
      MODE: __EXPRESSION__
"""
VARIANTS = variants_from(Path(__file__).with_name("variants.json").read_bytes())


def render(expression, env_file):
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        (root / "fixture.env").write_text(env_file, encoding="ascii")
        (root / "compose.yml").write_text(TEMPLATE.replace("__EXPRESSION__", expression), encoding="ascii")
        environment = {k: os.environ[k] for k in ("PATH", "SystemRoot", "ProgramFiles", "ProgramData") if k in os.environ}
        environment["DOCKER_CONFIG"] = directory
        result = subprocess.run(
            ["docker", "compose", "--project-name", "offline", "--env-file", "fixture.env",
             "-f", "compose.yml", "config", "--format", "json", "--no-path-resolution"],
            cwd=root, env=environment, capture_output=True, timeout=30)
        if result.returncode or result.stderr.strip():
            raise Refused("Compose configuration failed or emitted a warning")
        return json.loads(result.stdout)


@unittest.skipUnless(shutil.which("docker"), "Docker CLI with Compose required for B3")
class SyntheticCompose(unittest.TestCase):
    def test_one_variant_changes_only_broker(self):
        if "SIM_MODE" in os.environ:
            self.addCleanup(os.environ.__setitem__, "SIM_MODE", os.environ["SIM_MODE"])
        else:
            self.addCleanup(os.environ.pop, "SIM_MODE", None)
        os.environ["SIM_MODE"] = "must-not-leak"
        pairs = [(render("standard", env), render("${SIM_MODE:-standard}", env)) for env in (VARIANTS["standard"], VARIANTS["alternate"])]
        self.assertEqual(pairs[0][0], pairs[0][1])
        self.assertEqual(pairs[1][1]["services"]["broker"]["environment"]["MODE"], "alternate")
        self.assertEqual(candidates(pairs, frigate_changed=False), ("broker",))

    def test_unset_variable_cannot_be_silently_defaulted_to_empty(self):
        for expression in ("${SIM_MODE}", "${SIM_MODE:?required}"):
            with self.subTest(expression=expression), self.assertRaises(Refused):
                render(expression, "")
