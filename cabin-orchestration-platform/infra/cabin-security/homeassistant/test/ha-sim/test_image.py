"""#970 / W-25 S4. Offline contract for the synthetic presence harness."""
import unittest
from unittest.mock import patch
import run_sim


class ImageTests(unittest.TestCase):
    def test_reviewed_pin(self):
        pin = run_sim.HERE.parents[3] / "homeassistant.image"
        self.assertEqual(run_sim.IMAGE, pin.read_text().strip())
        self.assertRegex(run_sim.IMAGE, r"^ghcr\.io/home-assistant/home-assistant:\d{4}\.\d+\.\d+@sha256:[a-f0-9]{64}$")

    def test_reject_floating_and_invalid_references(self):
        for value in ("stable", "ghcr.io/home-assistant/home-assistant:stable",
                      run_sim.IMAGE.split("@")[0], run_sim.IMAGE + "0", "other/" + run_sim.IMAGE):
            with self.subTest(value=value), self.assertRaises(ValueError):
                run_sim.validate_image(value)

    def test_runtime_version_must_match(self):
        sim = run_sim.Sim(False)
        self.addCleanup(sim.cfg.rmdir)
        with patch.object(sim, "http", return_value={"version": "0.0.0"}):
            with self.assertRaisesRegex(RuntimeError, "version"):
                sim.verify_version()

    @patch("run_sim.subprocess.run")
    def test_name_collision_leaves_existing_container_alone(self, docker):
        sim = run_sim.Sim(False)
        docker.return_value.returncode = 1
        docker.return_value.stderr = "name in use"
        try:
            with self.assertRaises(SystemExit):
                sim.setup()
        finally:
            sim.teardown()
        self.assertEqual(docker.call_count, 1)
        self.assertFalse(sim.cfg.exists())

    @patch("run_sim.subprocess.run")
    def test_failed_start_removes_only_the_container_we_created(self, docker):
        sim = run_sim.Sim(False)
        docker.side_effect = [
            run_sim.subprocess.CompletedProcess([], 0, stdout="our-id\n"),
            run_sim.subprocess.CalledProcessError(1, ["docker", "start"]),
            run_sim.subprocess.CompletedProcess([], 0),
        ]
        try:
            with self.assertRaises(run_sim.subprocess.CalledProcessError):
                sim.setup()
        finally:
            sim.teardown()
        create, start, remove = [call.args[0] for call in docker.call_args_list]
        self.assertIn("127.0.0.1:18123:8123", create)
        self.assertIn(run_sim.IMAGE, create)
        self.assertEqual(start, ["docker", "start", "our-id"])
        self.assertEqual(remove, ["docker", "rm", "-f", "our-id"])

    @patch("run_sim.urllib.request.urlopen", side_effect=AssertionError("default proxy opener"))
    @patch("run_sim.urllib.request.build_opener")
    def test_onboarding_uses_bound_ipv4_without_environment_proxy(self, build, default_open):
        sim = run_sim.Sim(False)
        self.addCleanup(sim.cfg.rmdir)
        response = build.return_value.open.return_value.__enter__.return_value
        response.read.side_effect = [b'{"auth_code":"example"}', b'{"access_token":"fixture","expires_in":1800,"refresh_token":"temporary"}']
        sim.onboard()
        self.assertEqual(build.call_args.args[0].proxies, {})
        default_open.assert_not_called()
        user, token = [call.args[0] for call in build.return_value.open.call_args_list]
        origin = "http://127.0.0.1:18123/"
        self.assertEqual(user.full_url, origin + "api/onboarding/users")
        self.assertEqual(token.full_url, origin + "auth/token")
        self.assertEqual(run_sim.json.loads(user.data)["client_id"], origin)
        sim.refresh_at = 0
        response.read.side_effect = [b'{"access_token":"renewed","expires_in":1800}', b'{}']
        sim.http("GET", "/api/config")
        renew, config = [call.args[0] for call in build.return_value.open.call_args_list[-2:]]
        self.assertEqual(renew.full_url, origin + "auth/token")
        self.assertIn(b"grant_type=refresh_token", renew.data)
        self.assertFalse(renew.has_header("Authorization"))
        self.assertEqual(config.get_header("Authorization"), "Bearer renewed")
