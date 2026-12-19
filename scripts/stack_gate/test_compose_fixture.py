"""#970 B3. Reviewed Compose inputs with synthetic values, no engine operations."""
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from route import STACK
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


def reviewed_stack():
    # Recheck file references, env_file and build paths before changing this pin.
    path = Path(__file__).resolve().parents[2] / STACK / "docker-compose.yml"
    source = path.read_bytes().replace(b"\r\n", b"\n")
    if sha256(source).hexdigest() != "0f839e1623ed72c99a70469e18e7d3e6c4e8339504fe6ae13b7a07190116c54f":
        raise Refused("Review stack inputs before rendering changed Compose content")
    return source


def render(expression, env_file):
    return compose_config(TEMPLATE.replace("__EXPRESSION__", expression).encode("ascii"), env_file)


def compose_config(source, env_file):
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        (root / ".env").write_text(env_file, encoding="ascii")
        (root / "compose.yml").write_bytes(source)
        environment = {k: os.environ[k] for k in ("PATH", "SystemRoot", "ProgramFiles", "ProgramData") if k in os.environ}
        environment["DOCKER_CONFIG"] = directory
        result = subprocess.run(
            ["docker", "compose", "--project-name", "offline", "--env-file", ".env",
             "-f", "compose.yml", "config", "--format", "json", "--no-path-resolution"],
            cwd=root, env=environment, capture_output=True, timeout=30)
        if result.returncode or result.stderr:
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

    def test_reviewed_stack_renders_with_synthetic_values(self):
        source = reviewed_stack()
        for name in VARIANTS:
            with self.subTest(name=name):
                value = "fixture-" + name
                env = f"CAMERA_PASSWORD={value}\nBLINK_USERNAME={value}\nBLINK_PASSWORD={value}\n"
                services = compose_config(source, env)["services"]
                self.assertEqual(len(services), 9)
                for service, keys in (("frigate", ("CAMERA_PASSWORD", "FRIGATE_RTSP_PASSWORD")),
                                      ("blinkbridge", ("BLINK_USERNAME", "BLINK_PASSWORD"))):
                    for key in keys:
                        self.assertEqual(services[service]["environment"][key], value)

    def test_real_stack_missing_variable_warning_blocks_render(self):
        with self.assertRaisesRegex(Refused, "warning"):
            compose_config(reviewed_stack(), "BLINK_USERNAME=fixture\nBLINK_PASSWORD=fixture\n")
