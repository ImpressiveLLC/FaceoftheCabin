"""#970 D/E. All arguments are synthetic. No commands are executed."""
from dataclasses import replace
import unittest

from plan import Refused
from recovery import Snapshot, dispatch, rollback


IMAGE = "sha256:" + "1" * 64
ENV = "2" * 64
STACK = {"services": {key: {"image": "fixture"} for key in ("homeassistant", "broker", "frigate")}}
BASE = Snapshot("6" * 64, ENV, {"broker": IMAGE, "frigate": IMAGE}, "3" * 64)


class RecoveryTests(unittest.TestCase):
    def test_bare_dispatch_never_applies_even_without_snapshot(self):
        for snapshot in (BASE, None):
            self.assertIsNone(dispatch([], STACK, snapshot, ENV))

    def test_manual_scope_rejects_unsafe_or_unrecoverable_targets(self):
        for names in (["unknown"], ["homeassistant"], ["broker", "homeassistant"],
                      ["--all"], ["broker", "broker"], "broker", [""]):
            with self.subTest(names=names), self.assertRaises(Refused):
                dispatch(names, STACK, BASE, ENV)
        with self.assertRaisesRegex(Refused, "snapshot"):
            dispatch(["broker"], STACK, None, ENV)

    def test_identical_bounded_scope_in_both_directions(self):
        plan = dispatch(["frigate", "broker"], STACK, BASE, ENV)
        undo = rollback(plan, BASE, ENV)
        expected = ("up", "-d", "--no-build", "--no-deps", "broker", "frigate")
        self.assertEqual(plan.arguments, expected)
        self.assertEqual(undo.arguments, expected)
        self.assertEqual(undo.restore_config, BASE.frigate_digest)
        self.assertEqual(undo.pins, (("broker", IMAGE), ("frigate", IMAGE)))
        self.assertEqual(undo.compose_digest, BASE.compose_digest)
        self.assertTrue(undo.release_failed)

    def test_never_copy_unrelated_config(self):
        for snapshot in (BASE, replace(BASE, frigate_digest=None)):
            plan = dispatch(["broker"], STACK, snapshot, ENV)
            self.assertIsNone(rollback(plan, snapshot, ENV).restore_config)

    def test_incomplete_evidence_fails_before_apply(self):
        for snapshot, reason in [(replace(BASE, pins={}), "pin"),
                                 (replace(BASE, pins={"frigate": "latest"}), "pin"),
                                 (replace(BASE, frigate_digest=None), "config"),
                                 (replace(BASE, env_digest="4" * 64), "env drift")]:
            with self.subTest(reason=reason), self.assertRaisesRegex(Refused, reason):
                dispatch(["frigate"], STACK, snapshot, ENV)

    def test_recheck_evidence_even_after_successful_planning(self):
        plan = dispatch(["frigate"], STACK, BASE, ENV)
        for snapshot, current in [(BASE, "4" * 64), (None, ENV),
                                  (replace(BASE, pins={}), ENV),
                                  (replace(BASE, compose_digest="7" * 64), ENV),
                                  (replace(BASE, pins={"frigate": "sha256:" + "4" * 64}), ENV),
                                  (replace(BASE, frigate_digest="5" * 64), ENV)]:
            with self.subTest(current=current), self.assertRaises(Refused):
                rollback(plan, snapshot, current)

    def test_manual_targets_checked_against_rendered_stack(self):
        for extra in ({"network_mode": "service:broker"}, {"volumes_from": ["broker:ro"]}):
            stack = {"services": {**STACK["services"], "client": {"image": "fixture", **extra}}}
            with self.assertRaisesRegex(Refused, "coupled"):
                dispatch(["broker"], stack, BASE, ENV)
        with self.assertRaisesRegex(Refused, "build"):
            dispatch(["broker"], {"services": {**STACK["services"], "broker": {"build": "."}}}, BASE, ENV)
