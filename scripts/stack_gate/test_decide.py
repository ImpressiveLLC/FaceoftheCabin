from unittest import TestCase
from unittest.mock import Mock, patch

from decide import decide
from plan import Refused
from route import STACK, Route
from test_plan import stack
from test_recovery import BASE, ENV


class Bridge(TestCase):
    def run_diff(self, path, *outputs, snapshot=BASE, env=ENV):
        with patch("decide.changed_paths", return_value=frozenset([path])) as diff, \
             patch("decide.git", side_effect=[b"base", b"head"] if path.endswith("compose.yml") else [b"same", b"same"]):
            render = Mock(side_effect=outputs or AssertionError("unexpected render"))
            result = decide(".", "a", "b", render, frozenset({"standard"}), snapshot=snapshot, current_env=env)
            diff.assert_called_once_with(".", "a", "b")
            return result

    def test_hosted_skips_render(self):
        self.assertEqual(self.run_diff(STACK + ".env.production-stack.example").route, Route.HOSTED_ONLY)

    def test_frigate_is_derived(self):
        out = {"standard": stack()}
        result = self.run_diff(STACK + "frigate/config.yml", out, out)
        self.assertEqual(result.scope.pins, (("frigate", BASE.pins["frigate"]),))
        self.assertEqual(len(result.digest), 64)

    def test_no_render_drift(self):
        with self.assertRaisesRegex(Refused, "drift"):
            self.run_diff(STACK + "frigate/config.yml", {"standard": stack()},
                          {"standard": stack(broker={"image": "other"})})

    def test_missing_or_extra_variant(self):
        for invalid in ({}, {"standard": stack(), "extra": stack()}):
            with self.assertRaisesRegex(Refused, "variant"):
                self.run_diff(STACK + "docker-compose.yml", {"standard": stack()}, invalid)

    def test_namespace_dependency_in_either_revision(self):
        for key in ("network_mode", "pid", "ipc", "volumes_from"):
            value = ["broker:ro"] if key == "volumes_from" else "service:broker"
            dep = {"image": "app", key: value}
            for a, b in [(dep, {"image": "app"}), ({"image": "app"}, dep)]:
                with self.subTest(key=key), self.assertRaisesRegex(Refused, "coupled"):
                    self.run_diff(STACK + "docker-compose.yml", {"standard": stack(app=a)},
                                  {"standard": stack(app=b, broker={"image": "new"})})

    def test_push_selection_requires_paired_evidence(self):
        before = {"standard": stack()}
        after = {"standard": stack(broker={"image": "next"})}
        path = STACK + "docker-compose.yml"
        with self.assertRaisesRegex(Refused, "snapshot"):
            self.run_diff(path, before, after, snapshot=None)
        with self.assertRaisesRegex(Refused, "env drift"):
            self.run_diff(path, before, after, env="0" * 64)
        proposal = self.run_diff(path, before, after)
        self.assertEqual(proposal.scope.pins, (("broker", BASE.pins["broker"]),))
        self.assertIsNone(self.run_diff(path, before, before, snapshot=None).scope)

    def test_new_target_refused_even_with_a_leftover_pin(self):
        before = stack()
        del before["services"]["broker"]
        with self.assertRaisesRegex(Refused, "first install"):
            self.run_diff(STACK + "docker-compose.yml", {"standard": before}, {"standard": stack()})
