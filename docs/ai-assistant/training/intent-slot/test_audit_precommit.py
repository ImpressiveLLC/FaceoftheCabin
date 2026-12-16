"""Synthetic tests for the Track B audit-sample precommit. No rows, files or reviewers."""
import copy
import hashlib
import hmac
import unittest
from grading import audit_precommit as ap
from grading import blind_packet as bp
from grading import review_packets as rp

RUN = "a" * 32
SEED = bytes(range(32))
IDS = [f"synthetic-{n:03d}" for n in range(495)]


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def build(ids=IDS, **overrides):
    args = dict(track="B", run_id=RUN, seed=SEED)
    args.update(overrides)
    return ap.precommit_audit_sample(ids, **args)


def verify(raw, ids=IDS, **overrides):
    args = dict(track="B", run_id=RUN, seed=SEED, expected_sha256=sha(raw))
    args.update(overrides)
    return ap.verify_audit_precommit(raw, ids, **args)


class SizeTests(unittest.TestCase):
    def test_ceiling_of_one_fifth(self):
        for m, n in {1: 1, 4: 1, 5: 1, 6: 2, 10: 2, 11: 3, 494: 99, 495: 99, 496: 100, 500: 100}.items():
            with self.subTest(m=m):
                record = bp.strict_loads(build(IDS[:m] if m <= 495 else [f"s{i}" for i in range(m)]))
                self.assertEqual((record["cohort_size"], record["sample_size"], len(record["sample_ids"])), (m, n, n))

    def test_empty_cohort_cannot_pass(self):
        with self.assertRaisesRegex(ValueError, "empty"):
            build([])


class CommitmentTests(unittest.TestCase):
    def test_closed_canonical_record(self):
        raw = build()
        record = bp.strict_loads(raw)
        self.assertEqual(bp.canonical_bytes(record), raw)
        self.assertEqual(set(record), {"format_version", "track", "run_id", "selection_rule", "cohort_size", "cohort_sha256",
                                       "seed_sha256", "sample_size", "sample_ids"})
        self.assertEqual(record["seed_sha256"], sha(SEED))
        self.assertNotIn(SEED.hex(), raw.decode())

    def test_selection_matches_an_independent_computation(self):
        key = lambda i: (hmac.new(SEED, RUN.encode() + b"\0" + i.encode(), hashlib.sha256).digest(), i)
        self.assertEqual(bp.strict_loads(build())["sample_ids"], sorted(sorted(IDS, key=key)[:99]))

    def test_input_order_is_immaterial_and_inputs_are_not_mutated(self):
        backwards = list(reversed(IDS))
        before = copy.copy(backwards)
        self.assertEqual(build(backwards), build())
        self.assertEqual(backwards, before)

    def test_seed_run_and_cohort_each_change_the_commitment(self):
        base = build()
        self.assertNotEqual(build(seed=b"\x01" * 32), base)
        self.assertNotEqual(build(run_id="b" * 32), base)
        self.assertNotEqual(build(IDS[:-1] + ["synthetic-other"]), base)


class TrackTests(unittest.TestCase):
    def test_track_must_be_stated_and_be_b(self):
        with self.assertRaises(TypeError):
            ap.precommit_audit_sample(IDS, run_id=RUN, seed=SEED)
        for track in (None, "", "A", "C", "b", " B", 2):
            with self.subTest(track=track), self.assertRaises(ValueError):
                build(track=track)
            with self.subTest(verify=track), self.assertRaises(ValueError):
                verify(build(), track=track)


class NoRedrawTests(unittest.TestCase):
    def test_same_inputs_with_the_prior_record_return_it(self):
        raw = build()
        self.assertEqual(build(prior=raw), raw)

    def test_any_change_against_a_prior_record_is_refused(self):
        raw = build()
        changes = {"seed": dict(seed=b"\x02" * 32), "run": dict(run_id="b" * 32),
                   "shrunk": dict(ids=IDS[:400]), "replaced": dict(ids=IDS[:-1] + ["synthetic-other"]),
                   "grown": dict(ids=IDS + ["synthetic-extra"])}
        for name, change in changes.items():
            with self.subTest(name), self.assertRaisesRegex(ValueError, "redraw"):
                build(prior=raw, **change)

    def test_a_prior_that_is_not_bytes_is_refused(self):
        for prior in ("", {}, b"", b"{}"):
            with self.subTest(prior=prior), self.assertRaises(ValueError):
                build(prior=prior)


class VerifyTests(unittest.TestCase):
    def test_round_trip(self):
        raw = build()
        self.assertEqual(verify(raw), tuple(bp.strict_loads(raw)["sample_ids"]))

    def test_the_pin_is_required_and_checked(self):
        raw = build()
        with self.assertRaises(TypeError):
            ap.verify_audit_precommit(raw, IDS, track="B", run_id=RUN, seed=SEED)
        for pin in (None, "", "0" * 64, sha(raw).upper()):
            with self.subTest(pin=pin), self.assertRaises(ValueError):
                verify(raw, expected_sha256=pin)

    def test_substitutes_with_a_recomputed_pin_are_refused(self):
        good = bp.strict_loads(build())
        outside = sorted(set(IDS) - set(good["sample_ids"]))
        edits = {
            "swapped hard case": lambda r: r.update(sample_ids=sorted(r["sample_ids"][1:] + outside[:1])),
            "short": lambda r: r.update(sample_ids=r["sample_ids"][:50], sample_size=50),
            "denominator": lambda r: r.update(cohort_size=400),
            "rule": lambda r: r.update(selection_rule="convenient"),
            "extra field": lambda r: r.update(note="x"),
            "bool version": lambda r: r.update(format_version=True),
        }
        for name, edit in edits.items():
            record = copy.deepcopy(good)
            edit(record)
            with self.subTest(name), self.assertRaises(ValueError):
                verify(bp.canonical_bytes(record))

    def test_noncanonical_bytes_are_refused(self):
        with self.assertRaises(ValueError):
            verify(build() + b"\n")

    def test_a_different_cohort_seed_or_run_is_refused(self):
        raw = build()
        for change in (dict(ids=IDS[:-1]), dict(seed=b"\x03" * 32), dict(run_id="b" * 32)):
            with self.subTest(change=list(change)), self.assertRaises(ValueError):
                verify(raw, **change)


class InputTests(unittest.TestCase):
    def test_bad_ids(self):
        for ids in (IDS + IDS[:1], ["ok", ""], ["ok", " padded"], ["ok", 7], ["ok", "nul\0id"], "abc", None):
            with self.subTest(ids=str(ids)[:40]), self.assertRaises(ValueError):
                build(ids)

    def test_bad_run_and_seed(self):
        for run in ("", "A" * 32, "a" * 31, None):
            with self.subTest(run=run), self.assertRaises(ValueError):
                build(run_id=run)
        for seed in (b"", b"x" * 31, "x" * 32, 7, None):
            with self.subTest(seed=seed), self.assertRaises(ValueError):
                build(seed=seed)

    def test_errors_do_not_echo_ids(self):
        with self.assertRaises(ValueError) as caught:
            build(["zz-private-marker", "zz-private-marker"])
        self.assertNotIn("zz-private-marker", str(caught.exception))


class LegacyUnchangedTests(unittest.TestCase):
    def test_the_legacy_importer_still_sizes_at_ten_percent(self):
        self.assertEqual(rp.AUDIT_SHARE, 0.10)
        self.assertEqual(rp.audit_size(495), 50)


if __name__ == "__main__":
    unittest.main()
