"""Synthetic-only tests of the two-delivery submission lock history. No real rows, no files."""
import hashlib
import json
import unittest
from unittest import mock
from grading import blind_packet as bp
from grading import delivery_manifest as dm
from grading import submission_check as sc
from grading import submission_lock as sl
from test_blind_packet import sources

A, B = "a" * 32, "b" * 32
RUBRIC = "generic-rubric-v1"
MARKER = "zz-private-marker"


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


class Base(unittest.TestCase):
    def setUp(self):
        rows = sources()
        rows[0]["card_target"] = {"device_name": "synthetic lamp", "location": "test room", "site": "test"}
        packet = bp.build_packet(rows, recipient_id="a", family_map={"private-family": [r["id"] for r in rows]})
        mapping = bp.strict_loads(packet.frozen_mapping)
        self.run_id = mapping["run_id"]
        self.files = [packet.packet_bytes]
        targets = {e["opaque_id"]: next(r for r in rows if r["id"] == e["source_id"])["target"]
                   for e in mapping["entries"]}
        self.lines = [json.dumps({"id": oid, "target": t}).encode() for oid, t in targets.items()]
        self.manifest = {d: dm.build_delivery_manifest(self.files, run_id=self.run_id, delivery_id=d,
                                                       rubric_version=RUBRIC) for d in (A, B)}
        self.assignments = [self.assignment(A, "reviewer-a"), self.assignment(B, "reviewer-b")]
        self.history = sl.open_history(run_id=self.run_id, assignments=self.assignments)

    def assignment(self, delivery, reviewer):
        return {"delivery_id": delivery, "reviewer_id": reviewer, "row_count": len(self.lines),
                "rubric_version": RUBRIC, "manifest_sha256": sha(self.manifest[delivery])}

    def raw(self, reverse=False):
        return b"".join(x + b"\n" for x in (self.lines[::-1] if reverse else self.lines))

    def envelope(self, delivery, submission, reviewer):
        return sc.build_submission_envelope(submission, run_id=self.run_id, delivery_id=delivery, reviewer_id=reviewer,
                                            row_count=len(self.lines), delivery_manifest_sha256=sha(self.manifest[delivery]))

    def lock(self, history, delivery, submission=None, *, head=None, supersedes=None, reviewer=None):
        submission = self.raw() if submission is None else submission
        reviewer = reviewer or {A: "reviewer-a", B: "reviewer-b"}[delivery]
        return sl.lock_submission(history, expected_head_sha256=sha(history) if head is None else head,
                                  delivery_id=delivery, envelope_bytes=self.envelope(delivery, submission, reviewer),
                                  submission_bytes=submission, delivery_manifest_bytes=self.manifest[delivery],
                                  packet_files=self.files, supersedes=supersedes)

    def state(self, history):
        return sl.history_state(history, expected_head_sha256=sha(history))


class StateTests(Base):
    def test_no_lock_is_delivered(self):
        self.assertEqual(self.state(self.history), "DELIVERED")

    def test_one_lock_is_incomplete_in_either_order(self):
        for delivery in (A, B):
            self.assertEqual(self.state(self.lock(self.history, delivery)), "SUBMISSION_INCOMPLETE")

    def test_both_locks(self):
        self.assertEqual(self.state(self.lock(self.lock(self.history, B), A)), "SUBMISSIONS_LOCKED")

    def test_history_only_grows(self):
        one = self.lock(self.history, A)
        self.assertTrue(one.startswith(self.history))
        self.assertTrue(self.lock(one, B).startswith(one))


class AssignmentTests(Base):
    def test_exactly_two(self):
        for value in ([], self.assignments[:1], self.assignments + self.assignments[:1]):
            with self.assertRaises(ValueError):
                sl.open_history(run_id=self.run_id, assignments=value)

    def test_same_reviewer_twice(self):
        for name in ("reviewer-a", "Reviewer-A"):
            with self.subTest(name), self.assertRaises(ValueError):
                sl.open_history(run_id=self.run_id, assignments=[self.assignments[0], self.assignment(B, name)])

    def test_same_delivery_twice(self):
        with self.assertRaises(ValueError):
            sl.open_history(run_id=self.run_id, assignments=[self.assignments[0], self.assignment(A, "reviewer-b")])

    def test_different_row_counts(self):
        other = {**self.assignments[1], "row_count": len(self.lines) + 1}
        with self.assertRaises(ValueError):
            sl.open_history(run_id=self.run_id, assignments=[self.assignments[0], other])

    def test_input_order_is_immaterial(self):
        self.assertEqual(sl.open_history(run_id=self.run_id, assignments=self.assignments[::-1]), self.history)


class ValidationTests(Base):
    def test_raw_bytes_go_through_the_existing_validator(self):
        with mock.patch.object(sl, "verify_submission", wraps=sc.verify_submission) as spy:
            self.lock(self.history, A)
        spy.assert_called_once()

    def test_partial_submission_does_not_lock(self):
        with self.assertRaises(ValueError):
            self.lock(self.history, A, b"".join(x + b"\n" for x in self.lines[:-1]))

    def test_wrong_reviewer_does_not_lock(self):
        with self.assertRaises(ValueError):
            self.lock(self.history, A, reviewer="reviewer-b")

    def test_unassigned_delivery(self):
        self.manifest["c" * 32] = self.manifest[A]
        with self.assertRaises(ValueError):
            self.lock(self.history, "c" * 32, reviewer="reviewer-a")

    def test_error_and_history_carry_no_submitted_text(self):
        with self.assertRaises(ValueError) as caught:
            self.lock(self.history, A, json.dumps({"id": MARKER, "target": MARKER}).encode() + b"\n")
        self.assertNotIn(MARKER, str(caught.exception))
        locked = self.lock(self.history, A)
        for line in self.lines:
            self.assertNotIn(bp.strict_loads(line)["id"].encode(), locked)


class SupersessionTests(Base):
    def entry_sha(self, history):
        return sha(history[:-1].split(b"\n")[-1])

    def test_replacing_a_lock_must_name_it(self):
        one = self.lock(self.history, A)
        for named in (None, "0" * 64):
            with self.subTest(named=named), self.assertRaises(ValueError):
                self.lock(one, A, self.raw(reverse=True), supersedes=named)
        two = self.lock(one, A, self.raw(reverse=True), supersedes=self.entry_sha(one))
        self.assertTrue(two.startswith(one))
        self.assertEqual(self.state(two), "SUBMISSION_INCOMPLETE")

    def test_first_lock_cannot_claim_to_supersede(self):
        with self.assertRaises(ValueError):
            self.lock(self.history, A, supersedes="0" * 64)

    def test_only_the_current_lock_can_be_superseded(self):
        one = self.lock(self.history, A)
        two = self.lock(one, A, self.raw(reverse=True), supersedes=self.entry_sha(one))
        with self.assertRaises(ValueError):
            self.lock(two, A, supersedes=self.entry_sha(one))

    def test_nothing_is_superseded_after_both_locked(self):
        one = self.lock(self.history, A)
        both = self.lock(one, B)
        with self.assertRaises(ValueError):
            self.lock(both, A, self.raw(reverse=True), supersedes=self.entry_sha(one))


class HistoryIntegrityTests(Base):
    def setUp(self):
        super().setUp()
        self.one = self.lock(self.history, A)
        self.both = self.lock(self.one, B)

    def test_stale_or_absent_pin(self):
        for pin in (sha(self.one), None, "", "0" * 64):
            with self.subTest(pin=pin), self.assertRaises(ValueError):
                sl.history_state(self.both, expected_head_sha256=pin)
        with self.assertRaises(ValueError):
            self.lock(self.one, B, head=sha(self.history))

    def test_structurally_broken_history_with_a_recomputed_pin(self):
        g, a, b, _ = self.both.split(b"\n")

        def edit(line, **changes):
            return bp.canonical_bytes({**bp.strict_loads(line), **changes})

        cases = {
            "dropped middle": [g, b], "reordered": [g, b, a], "repeated entry": [g, a, a],
            "no genesis": [a, b], "edited earlier": [g, edit(a, submission_sha256="0" * 64), b],
            "extra field": [g, edit(a, note="x")], "foreign run": [g, edit(a, run_id="f" * 32)],
            "unassigned delivery": [g, edit(a, delivery_id="c" * 32)],
            "other reviewer": [g, edit(a, reviewer_id="reviewer-z")],
            "bool version": [edit(g, format_version=True)], "noncanonical": [g + b" "],
        }
        for name, lines in cases.items():
            raw = b"".join(x + b"\n" for x in lines)
            with self.subTest(name), self.assertRaises(ValueError):
                sl.history_state(raw, expected_head_sha256=sha(raw))

    def test_coordinator_fields_in_the_opening_line_are_refused_even_re_pinned(self):
        def relinked(history, **injected):
            lines = history[:-1].split(b"\n")
            out = [bp.canonical_bytes({**bp.strict_loads(lines[0]), **injected})]
            for line in lines[1:]:  # keep the hash chain valid, so only the opening line can be the reason
                out.append(bp.canonical_bytes({**bp.strict_loads(line), "prev": sha(out[-1])}))
            return b"".join(x + b"\n" for x in out)

        self.assertEqual(relinked(self.both), self.both)
        fields = ("crosswalk_sha256", "source_flags_sha256", "coordinator_opening_sha256", "cohort_sha256")
        for field in fields:
            for name, history in (("opened", self.history), ("locked", self.both)):
                raw = relinked(history, **{field: "0" * 64})
                with self.subTest(field=field, history=name), \
                        self.assertRaisesRegex(ValueError, "^history does not start with a valid opening record$"):
                    sl.history_state(raw, expected_head_sha256=sha(raw))


    def test_truncated_last_line(self):
        raw = self.both[:-1]
        with self.assertRaises(ValueError):
            sl.history_state(raw, expected_head_sha256=sha(raw))


if __name__ == "__main__":
    unittest.main()
