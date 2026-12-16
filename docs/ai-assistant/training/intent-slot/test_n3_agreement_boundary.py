"""L3a: what a locked comparison and the audit precommit helper do NOT establish. Synthetic only, test only.

Several tests here assert a gap: they pass because nothing enforces admission yet. An agreement and admission step
must add that enforcement; these tests say where it is missing.
"""
import hashlib
import json
import unittest
from grading import audit_precommit as ap
from grading import blind_packet as bp
from grading import delivery_manifest as dm
from grading import submission_check as sc
from grading import submission_compare as cp
from grading import submission_lock as sl
from test_blind_packet import sources

A, B = "a" * 32, "b" * 32
RUN, RUBRIC = "c" * 32, "generic-rubric-v1"
REVIEWERS = {A: "reviewer-a", B: "reviewer-b"}


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


class Locked:
    """One deterministic run: fixed opaque ids, both deliveries locked, pinned crosswalk and cohort."""

    def __init__(self, target_a=None, target_b=None, flags=None, row_extra=None):
        rows = sources()
        rows[0]["card_target"] = {"device_name": "synthetic lamp", "location": "test room", "site": "test"}
        for row in rows:
            row.update(flags or {})
        self.sources = sorted(r["id"] for r in rows)
        self.keys = {s: sha(("row:" + s).encode())[:32] for s in self.sources}
        self.cohort = sha(bp.canonical_bytes(sorted(self.keys.values())))
        self.ids, files, manifests = {}, {}, {}
        for d in (A, B):
            packet = bp.build_packet(rows, recipient_id=d[0], family_map={"private-family": self.sources})
            ids, lines = {}, []
            by_opaque = {e["opaque_id"]: e["source_id"] for e in bp.strict_loads(packet.frozen_mapping)["entries"]}
            for raw in packet.packet_bytes.removesuffix(b"\n").split(b"\n"):
                line = bp.strict_loads(raw)
                source = by_opaque[line["id"]]
                line["id"] = ids[source] = sha((d + source).encode())[:32]
                lines.append(line)
            lines.sort(key=lambda x: x["id"])
            self.ids[d] = ids
            files[d] = [b"".join(bp.canonical_bytes(x) + b"\n" for x in lines)]
            manifests[d] = dm.build_delivery_manifest(files[d], run_id=RUN, delivery_id=d, rubric_version=RUBRIC)
        self.opened = sl.open_history(run_id=RUN, assignments=[
            {"delivery_id": d, "reviewer_id": REVIEWERS[d], "row_count": len(rows), "rubric_version": RUBRIC,
             "manifest_sha256": sha(manifests[d])} for d in (A, B)])
        self.history, self.submissions = self.opened, {}
        for d, override in ((A, target_a), (B, target_b)):
            raw = b"".join(json.dumps({"id": self.ids[d][r["id"]], "target": override or r["target"], **(row_extra or {})},
                                      sort_keys=True).encode() + b"\n" for r in rows)
            envelope = sc.build_submission_envelope(raw, run_id=RUN, delivery_id=d, reviewer_id=REVIEWERS[d],
                                                    row_count=len(rows), delivery_manifest_sha256=sha(manifests[d]))
            self.history = sl.lock_submission(self.history, expected_head_sha256=sha(self.history), delivery_id=d,
                envelope_bytes=envelope, submission_bytes=raw, delivery_manifest_bytes=manifests[d], packet_files=files[d])
            self.submissions[d] = raw
        self.crosswalk = bp.canonical_bytes({
            "format_version": 1, "run_id": RUN, "opening_sha256": sha(self.opened[:-1]), "cohort_sha256": self.cohort,
            "rows": sorted(({"row": k, "ids": {A: self.ids[A][s], B: self.ids[B][s]}} for s, k in self.keys.items()),
                           key=lambda r: r["row"])})

    def compare(self, **overrides):
        args = dict(expected_head_sha256=sha(self.history), expected_crosswalk_sha256=sha(self.crosswalk),
                    expected_cohort_sha256=self.cohort)
        args.update(overrides)
        return cp.compare_locked(self.history, self.crosswalk, self.submissions, **args)


def results(raw):
    return {r["result"] for r in bp.strict_loads(raw)["rows"]}


class MatchIsNotAgreement(unittest.TestCase):
    def test_two_identical_wrong_answers_match(self):
        wrong = {**sources()[0]["target"], "slots": {"state": "off"}}
        self.assertEqual(results(Locked(wrong, wrong).compare()), {"MATCH"})

    def test_rows_flagged_as_suspect_at_source_still_match(self):
        self.assertTrue(all(r["suspect_source_label"] for r in sources()))
        self.assertEqual(results(Locked().compare()), {"MATCH"})

    def test_source_side_hold_or_exclusion_flags_do_not_reach_the_result(self):
        flags = {"synthetic_hold": "POLICY_HOLD", "synthetic_admission": "EXCLUDED"}
        self.assertEqual(results(Locked(flags=flags).compare()), {"MATCH"})

    def test_the_result_has_no_agreement_admission_or_disposition_field(self):
        record = bp.strict_loads(Locked().compare())
        self.assertEqual(set(record), {"format_version", "run_id", "history_head_sha256", "crosswalk_sha256",
                                       "cohort_sha256", "rows"})
        self.assertTrue(all(set(r) == {"row", "result"} for r in record["rows"]))

    def test_a_submission_cannot_carry_a_hold(self):
        # The field is present before locking and the envelope is computed over those bytes, so only the
        # row validator can refuse it. The sibling without the field locks.
        self.assertEqual(sl.history_state((run := Locked(row_extra={})).history,
                                          expected_head_sha256=sha(run.history)), "SUBMISSIONS_LOCKED")
        with self.assertRaisesRegex(ValueError, "^submission row must be exactly id and target$"):
            Locked(row_extra={"disposition": "POLICY_HOLD"})


class CompleteBinding(unittest.TestCase):
    def setUp(self):
        self.run_ = Locked()
        self.raw = self.run_.compare()

    def test_same_fixture_reproduces_the_same_bytes(self):
        self.assertEqual(Locked().compare(), self.raw)

    def test_record_carries_each_fixture_pin(self):
        record = bp.strict_loads(self.raw)
        self.assertEqual(record["history_head_sha256"], sha(self.run_.history))
        self.assertEqual(record["crosswalk_sha256"], sha(self.run_.crosswalk))
        self.assertEqual(record["cohort_sha256"], self.run_.cohort)
        self.assertEqual({r["row"] for r in record["rows"]}, set(self.run_.keys.values()))

    def test_any_one_pin_from_elsewhere_refuses(self):
        for name in ("expected_head_sha256", "expected_crosswalk_sha256", "expected_cohort_sha256"):
            with self.subTest(name), self.assertRaises(ValueError):
                self.run_.compare(**{name: sha(b"elsewhere")})

    def test_a_differently_answered_run_has_a_different_head(self):
        wrong = {**sources()[0]["target"], "slots": {"state": "off"}}
        other = bp.strict_loads(Locked(wrong, wrong).compare())
        self.assertNotEqual(other["history_head_sha256"], bp.strict_loads(self.raw)["history_head_sha256"])

    def test_a_partial_cohort_refuses_even_with_recomputed_pins(self):
        value = bp.strict_loads(self.run_.crosswalk)
        value["rows"] = value["rows"][1:]
        value["cohort_sha256"] = sha(bp.canonical_bytes([r["row"] for r in value["rows"]]))
        self.run_.crosswalk = bp.canonical_bytes(value)
        self.run_.cohort = value["cohort_sha256"]
        with self.assertRaises(ValueError):
            self.run_.compare()


class PrecommitAloneDoesNotEnforceAdmission(unittest.TestCase):
    """Gaps in the PR 880 helper, asserted on purpose."""

    def precommit(self, ids):
        raw = ap.precommit_audit_sample(ids, track="B", run_id=RUN, seed=b"s" * 32)
        return bp.strict_loads(raw)

    def test_accepts_ids_that_no_lock_or_comparison_has_seen(self):
        self.assertEqual(self.precommit(["never-locked-1", "never-locked-2"])["cohort_size"], 2)

    def test_accepts_rows_that_differed(self):
        other = {**sources()[0]["target"], "slots": {"state": "off"}}
        record = bp.strict_loads(Locked(None, other).compare())
        differing = [r["row"] for r in record["rows"] if r["result"] == "DIFFERS"]
        self.assertTrue(differing)
        self.assertEqual(self.precommit(differing)["cohort_size"], len(differing))

    def test_accepts_a_shrunk_denominator_when_no_prior_is_supplied(self):
        keys = sorted(Locked().keys.values())
        self.assertEqual(self.precommit(keys)["cohort_size"], 3)
        self.assertEqual(self.precommit(keys[:1])["cohort_size"], 1)

    def test_has_no_parameter_for_a_comparison_or_an_admission_record(self):
        for name in ("comparison_sha256", "admission_sha256"):
            with self.subTest(name), self.assertRaises(TypeError):
                ap.precommit_audit_sample(["x"], track="B", run_id=RUN, seed=b"s" * 32, **{name: "0" * 64})


if __name__ == "__main__":
    unittest.main()
