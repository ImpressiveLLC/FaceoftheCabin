"""Synthetic-only tests of the locked two-submission comparison. No real rows, no files, no author targets."""
import hashlib
import json
import unittest
from grading import blind_packet as bp
from grading import delivery_manifest as dm
from grading import submission_check as sc
from grading import submission_compare as cmp
from grading import submission_lock as sl
from test_blind_packet import sources

A, B = "a" * 32, "b" * 32
RUBRIC = "generic-rubric-v1"


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


class Base(unittest.TestCase):
    def setUp(self):
        rows = sources()
        rows[0]["card_target"] = {"device_name": "synthetic lamp", "location": "test room", "site": "test"}
        self.side, order = {}, {}
        for delivery, recipient in ((A, "a"), (B, "b")):
            packet = bp.build_packet(rows, recipient_id=recipient, family_map={"private-family": [r["id"] for r in rows]})
            entries = bp.strict_loads(packet.frozen_mapping)["entries"]
            # Give each recipient visibly different opaque ids, as separate deliveries do.
            raw = packet.packet_bytes
            ids = {}
            for e in entries:
                new = sha((delivery + e["opaque_id"]).encode())[:32]
                raw = raw.replace(e["opaque_id"].encode(), new.encode())
                ids[e["source_id"]] = new
            lines = [bp.strict_loads(x) for x in raw.removesuffix(b"\n").split(b"\n")]
            lines.sort(key=lambda x: x["id"])
            raw = b"".join(bp.canonical_bytes(x) + b"\n" for x in lines)
            self.side[delivery] = {"files": [raw]}
            order[delivery] = ids
        self.run_id = "c" * 32
        self.targets = {r["id"]: r["target"] for r in rows}
        self.keys = {source: sha(source.encode())[:32] for source in self.targets}
        self.ids = order
        for delivery, reviewer in ((A, "reviewer-a"), (B, "reviewer-b")):
            s = self.side[delivery]
            s["reviewer"] = reviewer
            s["manifest"] = dm.build_delivery_manifest(s["files"], run_id=self.run_id, delivery_id=delivery,
                                                       rubric_version=RUBRIC)
        self.opened = sl.open_history(run_id=self.run_id, assignments=[
            {"delivery_id": d, "reviewer_id": s["reviewer"], "row_count": len(rows), "rubric_version": RUBRIC,
             "manifest_sha256": sha(s["manifest"])} for d, s in self.side.items()])
        self.sub = {A: self.submission(A), B: self.submission(B)}
        self.one = self.lock(self.opened, A)
        self.both = self.lock(self.one, B)
        self.cohort = sha(bp.canonical_bytes(sorted(self.keys.values())))

    def submission(self, delivery, *, reverse=False):
        lines = [json.dumps({"id": self.ids[delivery][src], "target": t}).encode() + b"\n"
                 for src, t in self.targets.items()]
        return b"".join(lines[::-1] if reverse else lines)

    def lock(self, history, delivery, submission=None, supersedes=None):
        s = self.side[delivery]
        submission = self.sub[delivery] if submission is None else submission
        envelope = sc.build_submission_envelope(submission, run_id=self.run_id, delivery_id=delivery,
            reviewer_id=s["reviewer"], row_count=len(self.targets), delivery_manifest_sha256=sha(s["manifest"]))
        return sl.lock_submission(history, expected_head_sha256=sha(history), delivery_id=delivery,
            envelope_bytes=envelope, submission_bytes=submission, delivery_manifest_bytes=s["manifest"],
            packet_files=s["files"], supersedes=supersedes)

    def crosswalk(self, **changes):
        value = {"format_version": 1, "run_id": self.run_id,
                 "opening_sha256": sha(self.opened[:-1]), "cohort_sha256": self.cohort,
                 "rows": sorted(({"row": key, "ids": {A: self.ids[A][src], B: self.ids[B][src]}}
                                 for src, key in self.keys.items()), key=lambda r: r["row"])}
        value.update(changes)
        return bp.canonical_bytes(value)

    def compare(self, history=None, crosswalk=None, submissions=None, **overrides):
        history = self.both if history is None else history
        crosswalk = self.crosswalk() if crosswalk is None else crosswalk
        args = dict(expected_head_sha256=sha(history), expected_crosswalk_sha256=sha(crosswalk),
                    expected_cohort_sha256=self.cohort)
        args.update(overrides)
        return cmp.compare_locked(history, crosswalk, self.sub if submissions is None else submissions, **args)


class ResultTests(Base):
    def test_identical_targets_match_across_different_opaque_ids(self):
        record = bp.strict_loads(self.compare())
        self.assertEqual({r["result"] for r in record["rows"]}, {"MATCH"})
        self.assertEqual([r["row"] for r in record["rows"]], sorted(self.keys.values()))

    def test_closed_record_binds_head_crosswalk_and_cohort_and_holds_no_targets_or_ids(self):
        raw = self.compare()
        record = bp.strict_loads(raw)
        self.assertEqual(bp.canonical_bytes(record), raw)
        self.assertEqual(set(record), {"format_version", "run_id", "history_head_sha256", "crosswalk_sha256",
                                       "cohort_sha256", "rows"})
        self.assertEqual(record["history_head_sha256"], sha(self.both))
        self.assertTrue(all(set(r) == {"row", "result"} for r in record["rows"]))
        for ids in self.ids.values():
            for opaque in ids.values():
                self.assertNotIn(opaque.encode(), raw)

    def test_key_order_is_immaterial(self):
        self.assertTrue(cmp._same({"x": 1, "y": 2}, {"y": 2, "x": 1}))

    def test_no_other_normalization(self):
        for left, right in ((1, 1.0), (1, True), ("on", "On"), ("a", "a "), ([1, 2], [2, 1]), ({"x": None}, {})):
            with self.subTest(left=left, right=right):
                self.assertFalse(cmp._same(left, right))

    def test_one_differing_target_is_reported_for_that_row_only(self):
        src = sorted(self.targets)[1]
        saved = dict(self.targets)
        self.targets[src] = {**saved[src], "slots": {"state": "off"}}
        other = self.submission(B)
        self.targets = saved
        history = self.lock(self.one, B, other)
        record = bp.strict_loads(self.compare(history, submissions={A: self.sub[A], B: other}))
        self.assertEqual({r["row"] for r in record["rows"] if r["result"] == "DIFFERS"}, {self.keys[src]})


class RefusalTests(Base):
    def test_before_any_lock(self):
        with self.assertRaisesRegex(ValueError, "locked"):
            self.compare(self.opened)

    def test_after_one_lock(self):
        with self.assertRaisesRegex(ValueError, "locked"):
            self.compare(self.one)

    def test_stale_head(self):
        for pin in (sha(self.one), None, "0" * 64):
            with self.subTest(pin=pin), self.assertRaises(ValueError):
                self.compare(expected_head_sha256=pin)

    def test_superseded_submission(self):
        newer = self.submission(A, reverse=True)
        line = self.one[:-1].split(b"\n")[-1]
        history = self.lock(self.lock(self.opened, A), A, newer, supersedes=sha(line))
        history = self.lock(history, B)
        with self.assertRaises(ValueError):
            self.compare(history)
        self.compare(history, submissions={A: newer, B: self.sub[B]})

    def test_submission_set(self):
        cases = {"missing": {A: self.sub[A]}, "foreign": {A: self.sub[A], "d" * 32: self.sub[B]},
                 "extra": {**self.sub, "d" * 32: self.sub[B]}, "swapped": {A: self.sub[B], B: self.sub[A]},
                 "altered": {A: self.sub[A] + b" ", B: self.sub[B]}, "text": {A: "x", B: self.sub[B]}}
        for name, value in cases.items():
            with self.subTest(name), self.assertRaises(ValueError):
                self.compare(submissions=value)


class CrosswalkTests(Base):
    def test_digest_must_be_pinned_independently(self):
        for pin in (None, "", "0" * 64):
            with self.subTest(pin=pin), self.assertRaises(ValueError):
                self.compare(expected_crosswalk_sha256=pin)

    def test_cohort_pin(self):
        for pin in (None, "0" * 64):
            with self.subTest(pin=pin), self.assertRaises(ValueError):
                self.compare(expected_cohort_sha256=pin)

    def test_bad_crosswalks_with_a_matching_pin(self):
        rows = bp.strict_loads(self.crosswalk())["rows"]
        first, second = rows[0], rows[1]

        def with_first(**ids):
            return [{"row": first["row"], "ids": {**first["ids"], **ids}}, *rows[1:]]

        cases = {
            "missing row": dict(rows=rows[1:]),
            "duplicate row": dict(rows=sorted(rows + [first], key=lambda r: r["row"])),
            "foreign row": dict(rows=sorted([{**first, "row": "e" * 32}, *rows[1:]], key=lambda r: r["row"])),
            "duplicate mapping": dict(rows=with_first(**{B: second["ids"][B]})),
            "foreign opaque id": dict(rows=with_first(**{A: "f" * 32})),
            "missing side": dict(rows=[{"row": first["row"], "ids": {A: first["ids"][A]}}, *rows[1:]]),
            "foreign delivery": dict(rows=[{"row": first["row"], "ids": {A: first["ids"][A], "d" * 32: first["ids"][B]}}, *rows[1:]]),
            "unsorted": dict(rows=rows[::-1]),
            "author target": dict(rows=[{**first, "target": {}}, *rows[1:]]),
            "other run": dict(run_id="d" * 32),
            "other opening": dict(opening_sha256="0" * 64),
            "other cohort": dict(cohort_sha256="0" * 64),
            "extra field": dict(note="x"),
            "bool version": dict(format_version=True),
        }
        for name, change in cases.items():
            with self.subTest(name), self.assertRaises(ValueError):
                self.compare(crosswalk=self.crosswalk(**change))

    def test_noncanonical(self):
        with self.assertRaises(ValueError):
            self.compare(crosswalk=self.crosswalk() + b"\n")


if __name__ == "__main__":
    unittest.main()
