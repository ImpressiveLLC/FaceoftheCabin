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
        self.assertFalse(hasattr(undo, "arguments"))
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

    def test_new_service_and_mixed_proposal_require_first_install(self):
        from plan import candidates

        after = {"services": {**STACK["services"], "new": {"image": "added"}}}
        for external in (False, True):
            selected = candidates([(STACK, after)], frigate_changed=external)
            self.assertIn("new", selected)
            with self.assertRaisesRegex(Refused, "pin"):
                dispatch(selected, after, BASE, ENV)

    def test_restore_binds_saved_bytes_and_old_images(self):
        from hashlib import sha256
        from recovery import bind_restore

        saved = b"saved definition"
        snapshot = replace(BASE, compose_digest=sha256(saved).hexdigest())
        scope = dispatch(["broker"], STACK, snapshot, ENV)
        undo = rollback(scope, snapshot, ENV)
        override = {"services": {"broker": {"image": IMAGE}}}
        def resolve(compose, images):
            self.assertEqual(compose, saved)
            self.assertEqual(images, override)
            return {"broker": IMAGE}
        bind_restore(undo, saved, override, resolve)
        for data, mapping in [(b"new definition", override), (saved, None),
                              (saved, {"services": {}}), (saved, STACK),
                              (saved, {"services": {"broker": {"image": IMAGE, "command": "extra"}}})]:
            with self.subTest(mapping=mapping), self.assertRaises(Refused):
                bind_restore(undo, data, mapping, resolve)
        for actual in ({}, {"broker": "sha256:" + "8" * 64}, {"broker": IMAGE, "frigate": IMAGE}):
            with self.subTest(actual=actual), self.assertRaisesRegex(Refused, "resolved"):
                bind_restore(undo, saved, override, lambda *_: actual)

    def test_frigate_needs_matching_bytes_only_when_selected(self):
        from hashlib import sha256
        from recovery import bind_restore

        config = b"saved config"
        compose = b"saved compose"
        snapshot = replace(BASE, compose_digest=sha256(compose).hexdigest(),
                           frigate_digest=sha256(config).hexdigest())
        for name in ("broker", "frigate"):
            undo = rollback(dispatch([name], STACK, snapshot, ENV), snapshot, ENV)
            override = {"services": {name: {"image": IMAGE}}}
            def resolve(*_):
                return {name: IMAGE}
            expected = config if name == "frigate" else None
            bound = bind_restore(undo, compose, override, resolve, saved_frigate=expected)
            override["services"].clear()
            self.assertEqual(bound.pins, ((name, IMAGE),))
            self.assertEqual(bound.compose, compose)
            self.assertEqual(bound.frigate, expected)
            self.assertEqual(bound.arguments, ("up", "-d", "--no-build", "--no-deps", name))
            for bad in ([None, b"changed"] if name == "frigate" else [config]):
                with self.assertRaisesRegex(Refused, "Frigate"):
                    bind_restore(undo, compose, {"services": {name: {"image": IMAGE}}},
                                 resolve, saved_frigate=bad)
