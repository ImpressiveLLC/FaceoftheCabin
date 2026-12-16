"""Synthetic in-memory integration of the S4 chain: screening, packet, delivery manifest,
run record and submission validation, using two independently assigned reviewers.

Test only. Every value is built by the real modules; no validator is duplicated here. The
only harness logic is a gate that refuses to continue while screening has findings.
"""
import copy
import hashlib
import json
import unittest
from unittest.mock import patch
from grading import blind_packet as bp
from grading import delivery_manifest as dm
from grading import run_record as rr
from grading import screening_check as sc
from grading import submission_check as sub
from test_blind_packet import sources

RUBRIC, SCHEMA, TOOL = "generic-rubric-v1", "schema-v1", "tool-r1"
BLOBS = sorted(hashlib.sha256(name).hexdigest() for name in (b"synthetic blob a", b"synthetic blob b"))
FAMILIES = ["private-family"]


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def screening_fixture():
    people = {name: {"lineage": [], "labeled": [], "trained_on": [], "label_exposure": [], "unknown_exposure": []}
              for name in ("reviewer-a", "reviewer-b", "auditor-1", "author-1")}
    assignments = [
        {"role": "labeler_a", "candidate": "reviewer-a", "family": "private-family", "decision": "ELIGIBLE"},
        {"role": "labeler_b", "candidate": "reviewer-b", "family": "private-family", "decision": "ELIGIBLE"},
        {"role": "auditor", "candidate": "auditor-1", "family": "private-family", "decision": "ELIGIBLE"}]
    return dict(assignments=assignments, families=list(FAMILIES), candidates=people,
                authors={"private-family": ["author-1"]}, audit_sample=list(FAMILIES))


def gate(fixture):
    """Harness gate, not a validator: stop the chain while screening reports anything."""
    findings = sc.check_screening(**fixture)
    if findings:
        raise RuntimeError(f"screening blocks progression: {findings}")


def build_chain(fixture):
    """Screen first; only a clean fixture reaches any build. Reviewer identities come from it."""
    gate(fixture)
    names = {row["role"]: row["candidate"] for row in fixture["assignments"] if row["decision"] == "ELIGIBLE"}
    return (Reviewer(names["labeler_a"], "recipient-" + names["labeler_a"], "a" * 32),
            Reviewer(names["labeler_b"], "recipient-" + names["labeler_b"], "b" * 32))


class Reviewer:
    """One independently assigned reviewer's full coordinator-side chain, from real module output."""

    def __init__(self, name, recipient, delivery_id):
        self.name, self.recipient, self.delivery_id = name, recipient, delivery_id
        self.rows = sources()                      # identical synthetic cohort for every reviewer
        self.rows[0]["card_target"] = {"device_name": "synthetic lamp", "location": "test room", "site": "test"}
        self.packet = bp.build_packet(self.rows, recipient_id=recipient,
                                      family_map={"private-family": [r["id"] for r in self.rows]})
        self.run = rr.build_run_record(self.packet, delivery_id=delivery_id, source_blob_sha256s=list(BLOBS),
                                       schema_revision=SCHEMA, rubric_version=RUBRIC, tool_revision=TOOL)
        self.record_pin = sha(self.run.record_bytes)
        self.record = rr.verify_run_record(
            self.run.record_bytes, self.packet, self.run.delivery_manifest_bytes,
            expected_record_sha256=self.record_pin, expected_recipient_id=recipient, delivery_id=delivery_id,
            source_blob_sha256s=list(BLOBS), schema_revision=SCHEMA, rubric_version=RUBRIC, tool_revision=TOOL)
        mapping = bp.strict_loads(self.packet.frozen_mapping)
        self.mapping, self.run_id = mapping, mapping["run_id"]
        self.order = [e["opaque_id"] for e in mapping["entries"]]
        self.source_target = {e["opaque_id"]: next(r for r in self.rows if r["id"] == e["source_id"])["target"]
                              for e in mapping["entries"]}
        self.card = {line["id"]: line["card_target"] for line in map(bp.strict_loads,
                     self.packet.packet_bytes.removesuffix(b"\n").split(b"\n"))}

    def rows_bytes(self, targets=None):
        targets = targets or self.source_target
        return b"".join(json.dumps({"target": targets[oid], "id": oid}).encode() + b"\n" for oid in self.order)

    def expectations(self, **overrides):
        args = dict(run_id=self.run_id, delivery_id=self.delivery_id, reviewer_id=self.name,
                    row_count=self.record["row_count"], rubric_version=RUBRIC,
                    expected_manifest_sha256=self.record["delivery_manifest_sha256"])
        args.update(overrides)
        return args

    def envelope(self, raw, **overrides):
        args = dict(run_id=self.run_id, delivery_id=self.delivery_id, reviewer_id=self.name,
                    row_count=self.record["row_count"], delivery_manifest_sha256=self.record["delivery_manifest_sha256"])
        args.update(overrides)
        return sub.build_submission_envelope(raw, **args)

    def verify(self, raw, *, envelope=None, manifest=None, files=None, **overrides):
        return sub.verify_submission(
            envelope if envelope is not None else self.envelope(raw), raw,
            manifest if manifest is not None else self.run.delivery_manifest_bytes,
            files if files is not None else [self.packet.packet_bytes], **self.expectations(**overrides))


class IntegrationTests(unittest.TestCase):
    def setUp(self):
        self.a, self.b = build_chain(screening_fixture())

    def test_screening_findings_stop_the_chain_before_any_build(self):
        counts = {"packet": 0, "record": 0, "manifest": 0}

        def counted(module, name, key):
            real = getattr(module, name)

            def wrapper(*args, **kwargs):
                counts[key] += 1
                return real(*args, **kwargs)
            return wrapper

        with patch.object(bp, "build_packet", counted(bp, "build_packet", "packet")), \
                patch.object(rr, "build_run_record", counted(rr, "build_run_record", "record")), \
                patch.object(rr, "build_delivery_manifest", counted(rr, "build_delivery_manifest", "manifest")):
            build_chain(screening_fixture())                       # clean: proceeds
            self.assertEqual(counts["packet"], 2)
            self.assertGreaterEqual(counts["record"], 2)     # one build each, plus the verify rebuilds
            self.assertGreaterEqual(counts["manifest"], 2)
            blocked = self.blocked_cases()
            for name, change in blocked.items():
                fixture = screening_fixture()
                change(fixture)
                before = dict(counts)
                with self.subTest(name), self.assertRaises(RuntimeError):
                    build_chain(fixture)
                self.assertEqual(counts, before, name)             # zero builds on findings

    def blocked_cases(self):
        return {
            "author labels own family": lambda f: f["assignments"][0].update(candidate="author-1"),
            "prior exposure": lambda f: f["candidates"]["reviewer-b"].update(label_exposure=["private-family"]),
            "auditor labeled it": lambda f: f["candidates"]["auditor-1"].update(labeled=["private-family"]),
            "auditor is also a labeler": lambda f: f["assignments"][2].update(candidate="reviewer-a"),
            "second labeler missing": lambda f: f["assignments"].pop(1),
            "authorship missing": lambda f: f.update(authors={}),
            "two-hop ancestry": lambda f: (f["candidates"].update(
                {"spare": {"lineage": ["author-1"], "labeled": [], "trained_on": [], "label_exposure": [],
                           "unknown_exposure": []}}),
                f["candidates"]["reviewer-a"].update(lineage=["spare"])),
        }

    def test_valid_reassignment_changes_the_reviewer_identity_in_the_verified_chain(self):
        before = screening_fixture()
        after = copy.deepcopy(before)
        after["candidates"]["spare-reviewer"] = {"lineage": [], "labeled": [], "trained_on": [],
                                                  "label_exposure": [], "unknown_exposure": []}
        after["assignments"][0]["candidate"] = "spare-reviewer"           # clean replacement for labeler_a
        self.assertEqual(sc.check_reassignment(
            before["assignments"], after["assignments"], families=after["families"],
            candidates=after["candidates"], authors=after["authors"], audit_sample=after["audit_sample"]), ())
        new_a, same_b = build_chain(after)
        self.assertEqual((new_a.name, same_b.name), ("spare-reviewer", "reviewer-b"))
        self.assertNotEqual(new_a.recipient, self.a.recipient)
        self.assertEqual(new_a.record["recipient_id"], "recipient-spare-reviewer")
        self.assertNotEqual(new_a.record["run_id"], self.a.record["run_id"])
        raw = new_a.rows_bytes()
        result = new_a.verify(raw)
        self.assertEqual(result.reviewer_id, "spare-reviewer")
        self.assertIs(result.submission_bytes, raw)
        self.assertEqual(bp.strict_loads(result.envelope_bytes)["reviewer_id"], "spare-reviewer")
        # The previous reviewer's submission is refused under the new assignment, in both directions.
        old_raw = self.a.rows_bytes()
        with self.assertRaises(ValueError):
            new_a.verify(old_raw, envelope=self.a.envelope(old_raw))
        with self.assertRaises(ValueError):
            new_a.verify(raw, reviewer_id=self.a.name)
        with self.assertRaises(ValueError):
            self.a.verify(raw, envelope=new_a.envelope(raw))
        # An unscreened replacement never reaches a build.
        bad = copy.deepcopy(after)
        bad["candidates"]["spare-reviewer"]["label_exposure"] = ["private-family"]
        with self.assertRaises(RuntimeError):
            build_chain(bad)

    def test_two_reviewers_get_separate_mappings_over_identical_families(self):
        pa, pb = bp.strict_loads(self.a.packet.protected_bytes), bp.strict_loads(self.b.packet.protected_bytes)
        self.assertEqual(pa["cohort_sha256"], pb["cohort_sha256"])         # identical synthetic cohort
        self.assertEqual(pa["metadata_sha256"], pb["metadata_sha256"])
        self.assertNotEqual(pa["mapping_sha256"], pb["mapping_sha256"])
        self.assertNotEqual(self.a.run_id, self.b.run_id)
        self.assertFalse(set(self.a.order) & set(self.b.order))
        self.assertNotEqual(self.a.packet.packet_bytes, self.b.packet.packet_bytes)

    def test_both_valid_chains_preserve_original_bytes_under_their_own_pins(self):
        for reviewer in (self.a, self.b):
            raw = reviewer.rows_bytes()
            result = reviewer.verify(raw)
            self.assertIs(result.submission_bytes, raw)
            self.assertEqual(result.reviewer_id, reviewer.name)
            self.assertEqual(dict(result.targets), reviewer.source_target)
            self.assertEqual(reviewer.record["status"], "BUILT_NOT_DELIVERED")
            self.assertEqual(reviewer.record["delivery_manifest_sha256"], sha(reviewer.run.delivery_manifest_bytes))

    def test_structural_validity_is_separate_from_semantic_disagreement(self):
        different = {oid: copy.deepcopy(t) for oid, t in self.b.source_target.items()}
        for target in different.values():
            target["slots"]["state"] = "off"
        raw_a, raw_b = self.a.rows_bytes(), self.b.rows_bytes(different)
        result_a, result_b = self.a.verify(raw_a), self.b.verify(raw_b)
        self.assertNotEqual({t["slots"]["state"] for _, t in result_a.targets},
                            {t["slots"]["state"] for _, t in result_b.targets})
        for result in (result_a, result_b):          # structural result carries no lock, status or comparison
            self.assertEqual(set(vars(result)), {"submission_bytes", "envelope_bytes", "reviewer_id", "targets"})

    def test_crossed_deliveries_and_submissions_fail(self):
        raw_a, raw_b = self.a.rows_bytes(), self.b.rows_bytes()
        with self.assertRaises(ValueError):       # B's submission under A's assignment
            self.a.verify(raw_b, envelope=self.b.envelope(raw_b))
        with self.assertRaises(ValueError):       # A's rows with B's envelope
            self.a.verify(raw_a, envelope=self.b.envelope(raw_a))
        with self.assertRaises(ValueError):       # A's rows against B's delivered files
            self.a.verify(raw_a, files=[self.b.packet.packet_bytes])
        with self.assertRaises(ValueError):       # A's rows against B's manifest
            self.a.verify(raw_a, manifest=self.b.run.delivery_manifest_bytes)
        with self.assertRaises(ValueError):       # A's own envelope presented as B's reviewer
            self.a.verify(raw_a, reviewer_id=self.b.name)
        with self.assertRaises(ValueError):       # B's run, delivery or manifest pin on A's submission
            self.a.verify(raw_a, run_id=self.b.run_id)
        with self.assertRaises(ValueError):
            self.a.verify(raw_a, delivery_id=self.b.delivery_id)
        with self.assertRaises(ValueError):
            self.a.verify(raw_a, expected_manifest_sha256=self.b.record["delivery_manifest_sha256"])
        with self.assertRaises(ValueError):       # B's packet under A's run record
            rr.verify_run_record(self.a.run.record_bytes, self.b.packet, self.a.run.delivery_manifest_bytes,
                                 expected_record_sha256=self.a.record_pin, expected_recipient_id=self.a.recipient,
                                 delivery_id=self.a.delivery_id, source_blob_sha256s=list(BLOBS),
                                 schema_revision=SCHEMA, rubric_version=RUBRIC, tool_revision=TOOL)

    def test_stale_pins_fail_at_both_layers(self):
        raw = self.a.rows_bytes()
        rebuilt = rr.build_run_record(self.a.packet, delivery_id=self.a.delivery_id,
                                      source_blob_sha256s=[BLOBS[0], "f" * 64], schema_revision=SCHEMA,
                                      rubric_version=RUBRIC, tool_revision=TOOL)
        with self.assertRaisesRegex(ValueError, "pin"):                 # new record under the old record pin
            rr.verify_run_record(rebuilt.record_bytes, self.a.packet, rebuilt.delivery_manifest_bytes,
                                 expected_record_sha256=self.a.record_pin, expected_recipient_id=self.a.recipient,
                                 delivery_id=self.a.delivery_id, source_blob_sha256s=[BLOBS[0], "f" * 64],
                                 schema_revision=SCHEMA, rubric_version=RUBRIC, tool_revision=TOOL)
        redelivered = dm.build_delivery_manifest([self.a.packet.packet_bytes], run_id=self.a.run_id,
                                                 delivery_id="c" * 32, rubric_version=RUBRIC)
        self.assertNotEqual(sha(redelivered), self.a.record["delivery_manifest_sha256"])
        with self.assertRaises(ValueError):                              # redelivery manifest, old pin
            self.a.verify(raw, manifest=redelivered)
        with self.assertRaises(ValueError):                              # submission envelope naming the old digest
            self.a.verify(raw, envelope=self.a.envelope(raw, delivery_manifest_sha256=sha(redelivered)))

    def test_wrong_trusted_card_target_fails_while_card_free_rows_are_unaffected(self):
        card_oid = next(oid for oid in self.a.order if self.a.card[oid])
        wrong = {oid: copy.deepcopy(t) for oid, t in self.a.source_target.items()}
        wrong[card_oid]["slots"]["location"] = "another room"
        with self.assertRaises(ValueError):
            self.a.verify(self.a.rows_bytes(wrong))
        other = next(oid for oid in self.a.order if not self.a.card[oid])
        same = {oid: copy.deepcopy(t) for oid, t in self.a.source_target.items()}
        same[other]["slots"]["location"] = "another room"      # no delivered card constrains this row
        self.a.verify(self.a.rows_bytes(same))

    def test_submitted_bytes_altered_after_the_envelope_fail(self):
        raw = self.a.rows_bytes()
        envelope = self.a.envelope(raw)
        altered = raw.replace(b'"state": "on"', b'"state": "off"', 1)   # still a valid target
        self.assertNotEqual(altered, raw)
        with self.assertRaisesRegex(ValueError, "digest"):
            self.a.verify(altered, envelope=envelope)


if __name__ == "__main__":
    unittest.main()
