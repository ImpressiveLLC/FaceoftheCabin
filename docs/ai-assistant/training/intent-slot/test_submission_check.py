"""Synthetic-only checks of structural submission validation; no real rows, no files."""
import copy
import hashlib
import json
import unittest
from grading import blind_packet as bp
from grading import delivery_manifest as dm
from grading import submission_check as sc
from test_blind_packet import sources

RUN_DELIVERY = "d" * 32
RUBRIC, REVIEWER = "generic-rubric-v1", "reviewer-a"
MARKER = "zz-private-marker"


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


class SubmissionTests(unittest.TestCase):
    def setUp(self):
        self.rows = sources()
        self.rows[0]["card_target"] = {"device_name": "synthetic lamp", "location": "test room", "site": "test"}
        self.pkt = bp.build_packet(self.rows, recipient_id="a",
                                   family_map={"private-family": [r["id"] for r in self.rows]})
        mapping = bp.strict_loads(self.pkt.frozen_mapping)
        self.run_id = mapping["run_id"]
        self.targets = {e["opaque_id"]: next(r for r in self.rows if r["id"] == e["source_id"])["target"]
                        for e in mapping["entries"]}
        self.order = [e["opaque_id"] for e in mapping["entries"]]
        self.files = [self.pkt.packet_bytes]
        self.manifest = dm.build_delivery_manifest(self.files, run_id=self.run_id, delivery_id=RUN_DELIVERY,
                                                   rubric_version=RUBRIC)
        self.pin = sha(self.manifest)
        self.lines = [json.dumps({"id": oid, "target": self.targets[oid]}).encode() for oid in self.order]

    def submission(self, lines=None):
        return b"".join(line + b"\n" for line in (self.lines if lines is None else lines))

    def envelope(self, submission, **overrides):
        value = {"format_version": 1, "run_id": self.run_id, "delivery_id": RUN_DELIVERY,
                 "reviewer_id": REVIEWER, "row_count": len(self.order),
                 "delivery_manifest_sha256": self.pin, "submission_sha256": sha(submission)}
        value.update(overrides)
        return bp.canonical_bytes(value)

    def verify(self, submission=None, envelope=None, manifest=None, files=None, **overrides):
        submission = self.submission() if submission is None else submission
        args = dict(run_id=self.run_id, delivery_id=RUN_DELIVERY, reviewer_id=REVIEWER, row_count=len(self.order),
                    rubric_version=RUBRIC, expected_manifest_sha256=self.pin)
        args.update(overrides)
        return sc.verify_submission(self.envelope(submission) if envelope is None else envelope, submission,
                                    self.manifest if manifest is None else manifest,
                                    self.files if files is None else files, **args)

    def rejects(self, **kwargs):
        with self.assertRaises(ValueError) as caught:
            self.verify(**kwargs)
        self.assertNotIn(MARKER, str(caught.exception))
        return str(caught.exception)

    def test_accepts_exact_coverage_and_preserves_original_bytes(self):
        raw = self.submission()
        result = self.verify(raw)
        self.assertIs(result.submission_bytes, raw)
        self.assertEqual(result.reviewer_id, REVIEWER)
        self.assertEqual({oid for oid, _ in result.targets}, set(self.order))
        self.assertEqual(dict(result.targets), self.targets)

    def test_row_key_order_and_whitespace_are_immaterial_and_bytes_untouched(self):
        lines = [b'{ "target" : ' + json.dumps(self.targets[oid]).encode() + b', "id" : "' + oid.encode() + b'" }'
                 for oid in self.order[::-1]]
        raw = self.submission(lines)
        self.assertIs(self.verify(raw).submission_bytes, raw)

    def test_row_structure_rejections(self):
        first = bp.strict_loads(self.lines[0])
        cases = {
            "unknown id": [*self.lines[:2], json.dumps({"id": "0" * 32, "target": first["target"]}).encode()],
            "missing id": self.lines[:2],
            "repeated id": [*self.lines, self.lines[0]],
            "extra field": [json.dumps({**first, "disposition": "LABELLED"}).encode(), *self.lines[1:]],
            "reviewer card": [json.dumps({**first, "card_target": {}}).encode(), *self.lines[1:]],
            "missing target": [json.dumps({"id": first["id"]}).encode(), *self.lines[1:]],
            "missing id field": [json.dumps({"target": first["target"]}).encode(), *self.lines[1:]],
            "duplicate key": [b'{"id":"' + first["id"].encode() + b'","id":"x","target":{}}', *self.lines[1:]],
            "nonfinite": [b'{"id":"' + first["id"].encode() + b'","target":NaN}', *self.lines[1:]],
            "not an object": [b"[]", *self.lines[1:]],
            "bad json": [b"{", *self.lines[1:]],
            "id not a string": [json.dumps({"id": 5, "target": first["target"]}).encode(), *self.lines[1:]],
            "empty": [],
        }
        for name, lines in cases.items():
            with self.subTest(name):
                raw = self.submission(lines)
                if name == "empty":
                    raw = b""
                self.rejects(submission=raw)

    def test_line_framing_rejections(self):
        good = self.submission()
        for name, raw in {
                "no terminal LF": good[:-1], "blank row": good.replace(b"\n", b"\n\n", 1),
                "CRLF": good.replace(b"\n", b"\r\n", 1), "leading blank": b"\n" + good,
                "BOM": b"\xef\xbb\xbf" + good, "not UTF-8": good.replace(b"id", b"\xff\xfe", 1)}.items():
            with self.subTest(name):
                self.rejects(submission=raw)

    def test_targets_validated_against_trusted_card_only(self):
        card_oid = next(oid for oid in self.order
                        if bp.strict_loads(self.pkt.packet_bytes.splitlines()[self.order.index(oid)])["card_target"])
        wrong = copy.deepcopy(self.targets[card_oid])
        wrong["slots"]["location"] = f"wrong room {MARKER}"
        bad_lines = [json.dumps({"id": oid, "target": wrong if oid == card_oid else self.targets[oid]}).encode()
                     for oid in self.order]
        self.rejects(submission=self.submission(bad_lines))
        for name, mutate in {"unknown intent": lambda t: t.update(intent=MARKER),
                             "extra target field": lambda t: t.update(note=MARKER),
                             "missing required": lambda t: t.pop("slots"),
                             "mutation without confirmation": lambda t: t.update(requires_confirmation=False)}.items():
            changed = copy.deepcopy(self.targets[self.order[0]])
            mutate(changed)
            lines = [json.dumps({"id": oid, "target": changed if oid == self.order[0] else self.targets[oid]}).encode()
                     for oid in self.order]
            with self.subTest(name):
                self.rejects(submission=self.submission(lines))
        # A target valid only for a reviewer-claimed context is refused: the card comes from delivery.
        no_card = [oid for oid in self.order if oid != card_oid][0]
        claimed = copy.deepcopy(self.targets[card_oid])
        lines = [json.dumps({"id": oid, "target": claimed if oid == no_card else self.targets[oid]}).encode()
                 for oid in self.order]
        self.verify(submission=self.submission(lines))  # control: card-free row accepts a card-free-valid target

    def test_envelope_must_be_closed_canonical_and_match_expectations(self):
        raw = self.submission()
        good = bp.strict_loads(self.envelope(raw))
        edits = {"run": lambda e: e.update(run_id="c" * 32), "delivery": lambda e: e.update(delivery_id="c" * 32),
                 "reviewer": lambda e: e.update(reviewer_id="reviewer-b"),
                 "padded reviewer": lambda e: e.update(reviewer_id="reviewer-a "),
                 "rows": lambda e: e.update(row_count=2), "bool rows": lambda e: e.update(row_count=True),
                 "format": lambda e: e.update(format_version=2), "bool format": lambda e: e.update(format_version=True),
                 "manifest hash": lambda e: e.update(delivery_manifest_sha256="0" * 64),
                 "submission hash": lambda e: e.update(submission_sha256="0" * 64),
                 "extra": lambda e: e.update(disposition="LABELLED"), "missing": lambda e: e.pop("reviewer_id")}
        for name, edit in edits.items():
            value = copy.deepcopy(good)
            edit(value)
            with self.subTest(name):
                self.rejects(submission=raw, envelope=bp.canonical_bytes(value))
        env = self.envelope(raw)
        for name, bad in {"newline": env + b"\n", "pretty": env.replace(b",", b", "), "bom": b"\xef\xbb\xbf" + env,
                          "text": env.decode(), "empty": b"", "duplicate key": b'{"a":1,"a":2}'}.items():
            with self.subTest(name):
                self.rejects(submission=raw, envelope=bad)

    def test_bool_is_not_an_integer_for_a_single_row_cohort(self):
        rows = self.rows[:1]
        pkt = bp.build_packet(rows, recipient_id="a", family_map={"private-family": [rows[0]["id"]]})
        mapping = bp.strict_loads(pkt.frozen_mapping)
        manifest = dm.build_delivery_manifest([pkt.packet_bytes], run_id=mapping["run_id"], delivery_id=RUN_DELIVERY,
                                              rubric_version=RUBRIC)
        oid = mapping["entries"][0]["opaque_id"]
        raw = json.dumps({"id": oid, "target": rows[0]["target"]}).encode() + b"\n"
        args = dict(run_id=mapping["run_id"], delivery_id=RUN_DELIVERY, reviewer_id=REVIEWER, row_count=1,
                    delivery_manifest_sha256=sha(manifest))
        good = sc.build_submission_envelope(raw, **args)
        expected = dict(run_id=mapping["run_id"], delivery_id=RUN_DELIVERY, reviewer_id=REVIEWER, row_count=1,
                        rubric_version=RUBRIC, expected_manifest_sha256=sha(manifest))
        sc.verify_submission(good, raw, manifest, [pkt.packet_bytes], **expected)
        value = bp.strict_loads(good)
        value["row_count"] = True
        with self.assertRaises(ValueError):
            sc.verify_submission(bp.canonical_bytes(value), raw, manifest, [pkt.packet_bytes], **expected)
        value["row_count"], value["format_version"] = 1, True
        with self.assertRaises(ValueError):
            sc.verify_submission(bp.canonical_bytes(value), raw, manifest, [pkt.packet_bytes], **expected)
        with self.assertRaises(ValueError):
            sc.verify_submission(good, raw, manifest, [pkt.packet_bytes], **{**expected, "row_count": True})

    def test_coordinator_expectations_are_independent_of_the_envelope(self):
        raw = self.submission()
        for key, value in (("run_id", "c" * 32), ("delivery_id", "c" * 32), ("reviewer_id", "reviewer-b"),
                           ("row_count", 2), ("row_count", True), ("rubric_version", "other"),
                           ("expected_manifest_sha256", "0" * 64), ("reviewer_id", ""), ("reviewer_id", " x")):
            with self.subTest(key=key, value=value):
                self.rejects(submission=raw, **{key: value})

    def test_delivered_files_and_manifest_must_be_exact(self):
        tampered = [self.files[0].replace(b"synthetic", b"synthetiC", 1)]
        self.rejects(files=tampered)
        other = bp.build_packet(self.rows, recipient_id="b",
                                family_map={"private-family": [r["id"] for r in self.rows]})
        self.rejects(files=[other.packet_bytes])
        self.rejects(manifest=self.manifest.replace(b"packet-0001", b"packet-0002"))
        self.rejects(files=[])
        self.rejects(files=[self.files[0], self.files[0]])

    def test_other_recipients_submission_is_rejected(self):
        other = bp.build_packet(self.rows, recipient_id="b",
                                family_map={"private-family": [r["id"] for r in self.rows]})
        om = bp.strict_loads(other.frozen_mapping)
        lines = [json.dumps({"id": e["opaque_id"], "target": next(r for r in self.rows if r["id"] == e["source_id"])["target"]}).encode()
                 for e in om["entries"]]
        self.rejects(submission=self.submission(lines))

    def test_errors_never_echo_payloads(self):
        lines = [json.dumps({"id": MARKER, "target": {"intent": MARKER}}).encode(), *self.lines[1:]]
        message = self.rejects(submission=self.submission(lines))
        for forbidden in (MARKER, "set_device_state", "synthetic lamp"):
            self.assertNotIn(forbidden, message)

    def test_inputs_not_mutated_and_pure(self):
        raw, files, manifest = self.submission(), list(self.files), self.manifest
        a = self.verify(raw)
        b = self.verify(raw)
        self.assertEqual(a, b)
        self.assertEqual(self.files, files)
        self.assertEqual(self.manifest, manifest)

    def test_builder_helper_matches_the_verified_envelope(self):
        raw = self.submission()
        built = sc.build_submission_envelope(raw, run_id=self.run_id, delivery_id=RUN_DELIVERY, reviewer_id=REVIEWER,
                                             row_count=len(self.order), delivery_manifest_sha256=self.pin)
        self.assertEqual(built, self.envelope(raw))
        for key, value in (("reviewer_id", ""), ("reviewer_id", "a b"), ("run_id", "A" * 32),
                           ("delivery_id", self.run_id), ("row_count", True), ("row_count", 0),
                           ("delivery_manifest_sha256", "x")):
            args = dict(run_id=self.run_id, delivery_id=RUN_DELIVERY, reviewer_id=REVIEWER, row_count=3,
                        delivery_manifest_sha256=self.pin)
            args[key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                sc.build_submission_envelope(raw, **args)


if __name__ == "__main__":
    unittest.main()
