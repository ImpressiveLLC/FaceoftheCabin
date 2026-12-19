"""Synthetic rendered Compose documents only. No live environment or Docker."""
import unittest

from plan import Refused, candidates


def stack(**services):
    return {"services": {"homeassistant": {"image": "core"}, "frigate": {"image": "video"},
                         "broker": {"image": "broker"}, **services}}


class Comparison(unittest.TestCase):
    def test_comment_or_key_order_is_not_a_change(self):
        after = stack()
        after["services"] = dict(reversed(after["services"].items()))
        self.assertEqual(candidates([(stack(), after)], frigate_changed=False), ())

    def test_explicit_union_across_variants_and_external_config(self):
        edited = stack(broker={"image": "other", "depends_on": {"homeassistant": {}}})
        variants = [(stack(), stack()), (stack(), edited)]
        self.assertEqual(candidates(variants, frigate_changed=False), ("broker",))
        self.assertEqual(candidates(variants, frigate_changed=True), ("broker", "frigate"))
        self.assertEqual(candidates([(stack(), stack())], frigate_changed=True), ("frigate",))

    def test_new_service_is_explicit(self):
        self.assertEqual(candidates([(stack(), stack(new={"image": "new"}))],
                                    frigate_changed=False), ("new",))

    def test_any_unsafe_variant_refuses_entire_plan(self):
        removed = stack()
        del removed["services"]["broker"]
        for after, reason in [
            (None, "render"), ({}, "services"), (removed, "removed"),
            (stack(homeassistant={"image": "different"}), "Home Assistant"),
            (stack(homeassistant={"image": "different"}, broker={"image": "changed"}), "Home Assistant"),
            (stack(**{"--all": {"image": "invalid"}}), "name"),
            (stack(broker={"build": "changed"}), "build"),
            (dict(stack(), networks={"other": {}}), "shared"),
        ]:
            with self.subTest(reason=reason):
                with self.assertRaisesRegex(Refused, reason):
                    candidates([(stack(), stack()), (stack(), after)], frigate_changed=True)

    def test_empty_evidence_is_never_a_noop(self):
        with self.assertRaises(Refused):
            candidates([], frigate_changed=True)

    def test_no_silent_omission_of_external_config_or_variant(self):
        with self.assertRaisesRegex(Refused, "Frigate"):
            candidates([(stack(), stack())], frigate_changed=None)
        with self.assertRaisesRegex(Refused, "Inconsistent"):
            candidates([(stack(), stack(new={"image": "new"})), (stack(), stack())],
                       frigate_changed=False)

    def test_unchanged_build_service_is_not_selected(self):
        built = {"build": {"context": "fixture"}}
        self.assertEqual(candidates([(stack(bridge=built), stack(bridge=built))],
                                    frigate_changed=True), ("frigate",))
