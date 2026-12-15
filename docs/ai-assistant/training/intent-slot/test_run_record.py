"""Synthetic-only checks of the coordinator's protected run record; in-memory, no files."""
import copy
import dataclasses
import hashlib
import unittest
from grading import blind_packet as bp
from grading import delivery_manifest as dm
from grading import run_record as rr
from test_blind_packet import sources

DELIVERY, SCHEMA, RUBRIC, TOOL = "d" * 32, "schema-v1", "generic-rubric-v1", "tool-r1"
BLOBS = sorted(hashlib.sha256(name).hexdigest() for name in (b"synthetic blob a", b"synthetic blob b"))


def packet(recipient="a", rows=None):
    rows = rows or sources()
    return bp.build_packet(rows, recipient_id=recipient, family_map={"private-family": [r["id"] for r in rows]})


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


class RunRecordTests(unittest.TestCase):
    def setUp(self):
        self.packet = packet()
        self.built = self.build()
        self.pin = sha(self.built.record_bytes)

    def args(self, **overrides):
        args = dict(delivery_id=DELIVERY, source_blob_sha256s=list(BLOBS), schema_revision=SCHEMA,
                    rubric_version=RUBRIC, tool_revision=TOOL)
        args.update(overrides)
        return args

    def build(self, pkt=None, **overrides):
        return rr.build_run_record(pkt or self.packet, **self.args(**overrides))

    def verify(self, record=None, manifest=None, pkt=None, **overrides):
        args = self.args(expected_record_sha256=self.pin, expected_recipient_id="a")
        args.update(overrides)
        return rr.verify_run_record(record if record is not None else self.built.record_bytes,
                                    pkt or self.packet,
                                    manifest if manifest is not None else self.built.delivery_manifest_bytes,
                                    **args)

    def test_record_binds_the_packet_commitments_and_delivery_pin(self):
        record = bp.strict_loads(self.built.record_bytes)
        private = bp.strict_loads(self.packet.protected_bytes)
        mapping = bp.strict_loads(self.packet.frozen_mapping)
        self.assertEqual(set(record), {
            "format_version", "run_id", "recipient_id", "status", "cohort_sha256", "metadata_sha256",
            "mapping_sha256", "protected_record_sha256", "row_count", "packet_files", "delivery_id",
            "delivery_manifest_sha256", "source_blob_sha256", "schema_revision", "rubric_version", "tool_revision"})
        for key in ("run_id", "recipient_id", "cohort_sha256", "metadata_sha256", "mapping_sha256"):
            self.assertEqual(record[key], private[key])
        self.assertEqual(record["status"], "BUILT_NOT_DELIVERED")
        self.assertEqual(record["protected_record_sha256"], sha(self.packet.protected_bytes))
        self.assertEqual(record["row_count"], len(mapping["entries"]))
        self.assertEqual(record["packet_files"], [{"name": "packet-0001.jsonl", "sha256": sha(self.packet.packet_bytes)}])
        self.assertEqual(record["delivery_manifest_sha256"], sha(self.built.delivery_manifest_bytes))
        self.assertEqual(record["source_blob_sha256"], BLOBS)
        self.assertEqual((record["schema_revision"], record["rubric_version"], record["tool_revision"]),
                         (SCHEMA, RUBRIC, TOOL))
        dm.verify_delivery_manifest(self.built.delivery_manifest_bytes, [self.packet.packet_bytes],
                                    run_id=record["run_id"], delivery_id=DELIVERY, row_count=3,
                                    rubric_version=RUBRIC, expected_manifest_sha256=record["delivery_manifest_sha256"])
        self.assertEqual(self.built.record_bytes, bp.canonical_bytes(record))
        self.assertFalse(self.built.record_bytes.endswith(b"\n"))

    def test_no_self_hash_and_hashes_only(self):
        self.assertNotIn(self.pin.encode(), self.built.record_bytes)
        for hidden in (b"semantic-source", b"private-family", b"lumi", b"crosswalk", b"opaque_id", b"suspect"):
            self.assertNotIn(hidden, self.built.record_bytes)

    def test_recipient_outputs_carry_no_protected_values(self):
        record = bp.strict_loads(self.built.record_bytes)
        for output in (self.packet.packet_bytes, self.built.delivery_manifest_bytes):
            for key in ("cohort_sha256", "metadata_sha256", "mapping_sha256", "protected_record_sha256"):
                self.assertNotIn(record[key].encode(), output)
            for value in (*BLOBS, TOOL, SCHEMA, b"BUILT_NOT_DELIVERED".decode(), "recipient_id"):
                self.assertNotIn(value.encode(), output)

    def test_deterministic_and_verifies(self):
        again = self.build()
        self.assertEqual(again, self.built)
        self.assertEqual(self.verify(), bp.strict_loads(self.built.record_bytes))

    def test_stale_or_missing_pin_rejected(self):
        other = self.build(source_blob_sha256s=[BLOBS[0], "f" * 64])
        self.assertNotEqual(other.record_bytes, self.built.record_bytes)
        with self.assertRaisesRegex(ValueError, "pin"):
            self.verify(record=other.record_bytes, manifest=other.delivery_manifest_bytes)
        for pin in (None, "", "A" * 64, "0" * 63, 7):
            with self.subTest(pin=pin), self.assertRaises(ValueError):
                self.verify(expected_record_sha256=pin)
        with self.assertRaises(ValueError):
            self.verify(expected_record_sha256="0" * 64)

    def test_changed_expectations_rejected_even_with_matching_pin(self):
        for key, value in (("source_blob_sha256s", [BLOBS[0], "f" * 64]), ("schema_revision", "schema-v2"),
                           ("rubric_version", "generic-rubric-v2"), ("tool_revision", "tool-r2"),
                           ("delivery_id", "e" * 32)):
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.verify(**{key: value})

    def test_same_size_substitution_rejected(self):
        raw = self.packet.packet_bytes
        swapped = raw.replace(b"lumi", b"LUMI", 1)
        self.assertEqual(len(swapped), len(raw))
        self.assertNotEqual(swapped, raw)
        with self.assertRaises(ValueError):
            self.verify(pkt=dataclasses.replace(self.packet, packet_bytes=swapped))
        # A forged protected record that recomputes the packet digest still fails the pin.
        private = bp.strict_loads(self.packet.protected_bytes)
        private["packet_bytes_sha256"] = sha(swapped)
        forged = dataclasses.replace(self.packet, packet_bytes=swapped, protected_bytes=bp.canonical_bytes(private))
        with self.assertRaisesRegex(ValueError, "pin"):
            self.verify(pkt=forged, record=self.build(forged).record_bytes,
                        manifest=self.build(forged).delivery_manifest_bytes)

    def test_mismatched_packet_mapping_or_recipient_rejected(self):
        other = packet(recipient="b")
        for index, mixed in enumerate((
                dataclasses.replace(self.packet, frozen_mapping=other.frozen_mapping),
                dataclasses.replace(self.packet, protected_bytes=other.protected_bytes),
                dataclasses.replace(self.packet, packet_bytes=other.packet_bytes))):
            with self.subTest(index=index), self.assertRaises(ValueError):
                self.build(mixed)
            with self.subTest(verify=index), self.assertRaises(ValueError):
                self.verify(pkt=mixed)
        with self.assertRaises(ValueError):
            self.verify(pkt=other)
        with self.assertRaises(ValueError):
            self.verify(expected_recipient_id="b")
        with self.assertRaises(ValueError):
            self.verify(expected_recipient_id="")

    def test_build_alone_rejects_inconsistent_packets(self):
        raw = self.packet.packet_bytes
        swapped = raw.replace(b"lumi", b"LUMI", 1)
        with self.subTest("packet bytes differ from protected digest"), self.assertRaises(ValueError):
            self.build(dataclasses.replace(self.packet, packet_bytes=swapped))
        mapping = bp.strict_loads(self.packet.frozen_mapping)
        private = bp.strict_loads(self.packet.protected_bytes)

        def forged(mapping_change=None, rows_change=None):
            m, p, rows = copy.deepcopy(mapping), copy.deepcopy(private), raw
            if mapping_change:
                mapping_change(m)
            frozen = bp.canonical_bytes(m)
            p["mapping_sha256"] = sha(frozen)
            if rows_change:
                rows = rows_change(rows)
                p["packet_bytes_sha256"] = sha(rows)
            return dataclasses.replace(self.packet, packet_bytes=rows, frozen_mapping=frozen,
                                       protected_bytes=bp.canonical_bytes(p))

        with self.subTest("mapping altered, protected digest recomputed"), self.assertRaises(ValueError):
            self.build(forged(lambda m: m.update(recipient_id="b")))
        with self.subTest("mapping entry altered only"), self.assertRaises(ValueError):
            changed = copy.deepcopy(mapping)
            changed["entries"][0]["family"] = "renamed-family"
            self.build(dataclasses.replace(self.packet, frozen_mapping=bp.canonical_bytes(changed)))
        with self.subTest("packet rows reordered against mapping"), self.assertRaises(ValueError):
            self.build(forged(rows_change=lambda r: b"".join(reversed(r.splitlines(keepends=True)))))
        self.build(forged())  # control: an unchanged forgery path builds

    def test_inconsistent_protected_record_rejected_before_pinning(self):
        # Only protected_bytes changes; mapping, packet bytes and their digests stay valid.
        private = bp.strict_loads(self.packet.protected_bytes)
        for key, empty in (("crosswalk", []), ("metadata", []), ("source_commitments", []), ("family_map", {})):
            changed = copy.deepcopy(private)
            changed[key] = empty
            forged = dataclasses.replace(self.packet, protected_bytes=bp.canonical_bytes(changed))
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.build(forged)

    def test_commitments_and_links_must_recompute(self):
        private = bp.strict_loads(self.packet.protected_bytes)
        mapping = bp.strict_loads(self.packet.frozen_mapping)
        edits = {
            "cohort hash": lambda p: p.update(cohort_sha256="0" * 64),
            "metadata hash": lambda p: p.update(metadata_sha256="0" * 64),
            "commitment row hash": lambda p: p["source_commitments"][0].update(row_sha256="0" * 64),
            "commitment source id": lambda p: p["source_commitments"][0].update(source_id="invented"),
            "commitment order": lambda p: p["source_commitments"].reverse(),
            "crosswalk opaque id": lambda p: p["crosswalk"][0].update(opaque_id="0" * 32),
            "crosswalk row hash": lambda p: p["crosswalk"][0].update(row_sha256="0" * 64),
            "crosswalk order": lambda p: p["crosswalk"].reverse(),
            "metadata group": lambda p: p["metadata"][0]["metadata"].update(group="renamed"),
            "metadata revision": lambda p: p["metadata"][0]["metadata"]["provenance"].update(revision="r9"),
            "metadata source id": lambda p: p["metadata"][0].update(source_id="invented"),
            "family map ids": lambda p: p["family_map"].update({"private-family": p["family_map"]["private-family"][:-1]}),
            "family name": lambda p: p["family_map"].update({"other": p["family_map"].pop("private-family")}),
            "protected version": lambda p: p.update(version=2),
            "extra protected field": lambda p: p.update(target={}),
            "missing protected field": lambda p: p.pop("family_map"),
        }
        for name, edit in edits.items():
            changed = copy.deepcopy(private)
            edit(changed)
            forged = dataclasses.replace(self.packet, protected_bytes=bp.canonical_bytes(changed))
            with self.subTest(name), self.assertRaises(ValueError):
                self.build(forged)
        # Mapping side, with the protected digest recomputed so only consistency can catch it.
        for name, edit in {"mapping version": lambda m: m.update(version=2),
                           "entry family": lambda m: m["entries"][0].update(family="renamed"),
                           "entry revision": lambda m: m["entries"][0].update(source_revision="r9"),
                           "extra entry field": lambda m: m["entries"][0].update(target={})}.items():
            changed_map, changed = copy.deepcopy(mapping), copy.deepcopy(private)
            edit(changed_map)
            frozen = bp.canonical_bytes(changed_map)
            changed["mapping_sha256"] = sha(frozen)
            changed["crosswalk"] = changed_map["entries"]
            forged = dataclasses.replace(self.packet, frozen_mapping=frozen,
                                         protected_bytes=bp.canonical_bytes(changed))
            with self.subTest(name), self.assertRaises(ValueError):
                self.build(forged)

    def reforge(self, edit, recompute=True):
        """Rewrite a Packet so every digest and link is internally re-signed after ``edit``."""
        mapping = bp.strict_loads(self.packet.frozen_mapping)
        private = bp.strict_loads(self.packet.protected_bytes)
        edit(mapping, private)
        if recompute:
            commitments = sorted(({"source_id": e["source_id"], "row_sha256": e["row_sha256"]}
                                  for e in mapping["entries"]), key=lambda item: item["source_id"])
            private["source_commitments"] = commitments
            private["cohort_sha256"] = sha(bp.canonical_bytes({"version": 1, "rows": commitments}))
            private["metadata_sha256"] = sha(bp.canonical_bytes(
                {"version": 1, "rows": private["metadata"], "family_map": private["family_map"]}))
        mapping["cohort_sha256"], mapping["metadata_sha256"] = private["cohort_sha256"], private["metadata_sha256"]
        private["crosswalk"] = mapping["entries"]
        frozen = bp.canonical_bytes(mapping)
        private["mapping_sha256"] = sha(frozen)
        return dataclasses.replace(self.packet, frozen_mapping=frozen, protected_bytes=bp.canonical_bytes(private))

    def test_resigned_but_inconsistent_commitments_and_links_rejected(self):
        self.build(self.reforge(lambda m, p: None))  # control: resigning an unchanged record is accepted
        cases = {
            "cohort hash not recomputed": (lambda m, p: p.update(cohort_sha256="0" * 64), False),
            "metadata hash not recomputed": (lambda m, p: p.update(metadata_sha256="0" * 64), False),
            "metadata group differs from entry": (lambda m, p: p["metadata"][0]["metadata"].update(group="x"), True),
            "family map owner differs from entry": (
                lambda m, p: p.update(family_map={"other": p["family_map"]["private-family"]}), True),
        }
        for name, (edit, recompute) in cases.items():
            with self.subTest(name), self.assertRaises(ValueError):
                self.build(self.reforge(edit, recompute))

    def test_only_built_not_delivered_status_accepted(self):
        for status in ("DELIVERED", "SUBMISSION_INCOMPLETE", "SUBMISSIONS_LOCKED", "", None, 1):
            private = bp.strict_loads(self.packet.protected_bytes)
            private["status"] = status
            forged = dataclasses.replace(self.packet, protected_bytes=bp.canonical_bytes(private))
            with self.subTest(status=status), self.assertRaises(ValueError):
                self.build(forged)

    def test_tampered_record_or_manifest_rejected(self):
        record = bp.strict_loads(self.built.record_bytes)
        edits = [lambda r: r.update(status="DELIVERED"), lambda r: r.update(extra="x"),
                 lambda r: r.pop("tool_revision"), lambda r: r.update(row_count=2),
                 lambda r: r.update(cohort_sha256="0" * 64), lambda r: r["packet_files"].append({"name": "x"})]
        for index, edit in enumerate(edits):
            value = copy.deepcopy(record)
            edit(value)
            changed = bp.canonical_bytes(value)
            with self.subTest(index=index), self.assertRaises(ValueError):
                self.verify(record=changed, expected_record_sha256=sha(changed))
        with self.assertRaises(ValueError):
            self.verify(record=self.built.record_bytes + b"\n", expected_record_sha256=sha(self.built.record_bytes + b"\n"))
        with self.assertRaises(ValueError):
            self.verify(manifest=self.built.delivery_manifest_bytes.replace(b"packet-0001", b"packet-0002"))
        with self.assertRaises(ValueError):
            self.verify(record=self.built.record_bytes.decode())

    def test_builder_input_validation(self):
        for key, value in (("source_blob_sha256s", []), ("source_blob_sha256s", BLOBS[::-1]),
                           ("source_blob_sha256s", [BLOBS[0], BLOBS[0]]), ("source_blob_sha256s", ["A" * 64]),
                           ("source_blob_sha256s", tuple(BLOBS)), ("source_blob_sha256s", [b"0" * 64]),
                           ("schema_revision", ""), ("schema_revision", "has space"), ("tool_revision", "x" * 65),
                           ("rubric_version", "../x"), ("delivery_id", "G" * 32)):
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.build(**{key: value})
        run_id = bp.strict_loads(self.packet.frozen_mapping)["run_id"]
        with self.assertRaises(ValueError):
            self.build(delivery_id=run_id)
        for not_packet in (None, b"x", self.packet.packet_bytes):
            with self.assertRaises(ValueError):
                rr.build_run_record(not_packet, **self.args())

    def test_inputs_not_mutated(self):
        blobs = list(BLOBS)
        before = copy.deepcopy(self.packet)
        self.build(source_blob_sha256s=blobs)
        self.assertEqual(blobs, BLOBS)
        self.assertEqual(self.packet, before)


if __name__ == "__main__":
    unittest.main()
