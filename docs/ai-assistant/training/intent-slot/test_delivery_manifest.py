"""Synthetic-only checks of the recipient delivery manifest; in-memory, no files."""
import copy
import hashlib
import unittest
from grading import blind_packet as bp
from grading import delivery_manifest as dm

RUN, DELIVERY, RUBRIC = "a" * 32, "b" * 32, "generic-rubric-v1"


def line(opaque, text="synthetic text", card=None):
    return bp.canonical_bytes({"id": opaque, "text": text, "card_target": card}) + b"\n"


def files():
    return [line("1" * 32) + line("2" * 32), line("3" * 32)]


def manifest():
    return dm.build_delivery_manifest(files(), run_id=RUN, delivery_id=DELIVERY, rubric_version=RUBRIC)


class DeliveryManifestTests(unittest.TestCase):
    def expected(self, **overrides):
        args = dict(run_id=RUN, delivery_id=DELIVERY, row_count=3, rubric_version=RUBRIC,
                    expected_manifest_sha256=hashlib.sha256(manifest()).hexdigest())
        args.update(overrides)
        return args

    def test_closed_fields_and_digests_come_from_exact_bytes(self):
        packets = files()
        raw = dm.build_delivery_manifest(packets, run_id=RUN, delivery_id=DELIVERY, rubric_version=RUBRIC)
        value = bp.strict_loads(raw)
        self.assertEqual(set(value), {"format_version", "run_id", "delivery_id", "row_count",
                                      "files", "projection_fields", "rubric_version"})
        self.assertEqual(value["format_version"], 1)
        self.assertEqual(value["row_count"], 3)
        self.assertEqual(value["projection_fields"], ["id", "text", "card_target"])
        self.assertEqual(value["files"], [
            {"name": "packet-0001.jsonl", "sha256": hashlib.sha256(packets[0]).hexdigest()},
            {"name": "packet-0002.jsonl", "sha256": hashlib.sha256(packets[1]).hexdigest()}])
        self.assertEqual(raw, bp.canonical_bytes(value))
        self.assertFalse(raw.endswith(b"\n"))
        self.assertEqual(dm.verify_delivery_manifest(raw, packets, **self.expected()), value)

    def test_real_core_output_round_trips(self):
        rows = [{"id": "src-" + str(n), "text": "Turn on lamp " + str(n), "group": "fam",
                 "provenance": {"source": "synthetic", "revision": "r1", "sha256": "0" * 64, "license": "synthetic"},
                 "target": {"intent": "set_device_state", "slots": {"state": "on"},
                            "requires_confirmation": True, "clarification": None, "automation": None}}
                for n in range(2)]
        built = bp.build_packet(rows, recipient_id="a", family_map={"fam": [r["id"] for r in rows]})
        mapping = bp.strict_loads(built.frozen_mapping)
        raw = dm.build_delivery_manifest([built.packet_bytes], run_id=mapping["run_id"],
                                         delivery_id=DELIVERY, rubric_version=RUBRIC)
        dm.verify_delivery_manifest(raw, [built.packet_bytes], run_id=mapping["run_id"],
                                    delivery_id=DELIVERY, row_count=2, rubric_version=RUBRIC,
                                    expected_manifest_sha256=hashlib.sha256(raw).hexdigest())
        for hidden in (b"src-", b"fam", b"cohort_sha256", b"crosswalk", b"mapping", b'"target"'):
            self.assertNotIn(hidden, raw)

    def test_tampered_packet_bytes_rejected(self):
        raw = manifest()
        for index, change in enumerate((lambda b: b.replace(b"synthetic", b"synthetiC"),
                                        lambda b: b[:-1] + b" \n", lambda b: b + line("9" * 32))):
            packets = files()
            packets[0] = change(packets[0])
            with self.subTest(index=index), self.assertRaises(ValueError):
                dm.verify_delivery_manifest(raw, packets, **self.expected())

    def test_missing_extra_duplicate_or_reordered_files_rejected(self):
        raw = manifest()
        packets = files()
        for bad in (packets[:1], packets + [line("4" * 32)], [packets[0], packets[0]], packets[::-1], []):
            with self.assertRaises(ValueError):
                dm.verify_delivery_manifest(raw, bad, **self.expected())

    def test_wrong_assignment_rejected(self):
        raw = manifest()
        for key, value in (("run_id", "c" * 32), ("delivery_id", "c" * 32),
                           ("row_count", 2), ("rubric_version", "generic-rubric-v2")):
            with self.subTest(key=key), self.assertRaises(ValueError):
                dm.verify_delivery_manifest(raw, files(), **self.expected(**{key: value}))

    def test_manifest_fields_missing_extra_or_wrong_type_rejected(self):
        good = bp.strict_loads(manifest())
        edits = [lambda m: m.pop("rubric_version"), lambda m: m.update(cohort_sha256="0" * 64),
                 lambda m: m.update(crosswalk=[]), lambda m: m.update(source_id="x"),
                 lambda m: m.update(format_version=2), lambda m: m.update(format_version=True),
                 lambda m: m.update(row_count="3"), lambda m: m.update(row_count=True),
                 lambda m: m.update(projection_fields=["id", "text", "card_target", "target"]),
                 lambda m: m.update(projection_fields=["text", "id", "card_target"]),
                 lambda m: m["files"][0].update(path="/x"), lambda m: m["files"][0].pop("sha256"),
                 lambda m: m["files"][0].update(name="packet-0002.jsonl"),
                 lambda m: m["files"][0].update(name="../packet-0001.jsonl"),
                 lambda m: m["files"][0].update(sha256="A" * 64), lambda m: m["files"][0].update(sha256="0" * 63),
                 lambda m: m.update(files=[]), lambda m: m.update(files="x"),
                 lambda m: m.update(run_id="A" * 32), lambda m: m.update(delivery_id="b" * 31)]
        for index, edit in enumerate(edits):
            value = copy.deepcopy(good)
            edit(value)
            with self.subTest(index=index), self.assertRaises(ValueError):
                changed = bp.canonical_bytes(value)
                dm.verify_delivery_manifest(changed, files(), **self.expected(
                    expected_manifest_sha256=hashlib.sha256(changed).hexdigest()))

    def test_manifest_bytes_must_be_canonical_strict_json(self):
        good = bp.strict_loads(manifest())
        pretty = bp.canonical_bytes(good).replace(b",", b", ")
        for raw in (pretty, bp.canonical_bytes(good) + b"\n", b"\xef\xbb\xbf" + bp.canonical_bytes(good),
                    b'{"a":1,"a":2}', b"[]", b"", b"\xff"):
            with self.subTest(raw=raw[:20]), self.assertRaises(ValueError):
                dm.verify_delivery_manifest(raw, files(), **self.expected(
                    expected_manifest_sha256=hashlib.sha256(raw).hexdigest()))

    def test_malformed_packet_rows_rejected_even_when_digest_matches(self):
        bad_packets = [
            [line("1" * 32)[:-1]],                                   # no terminal LF
            [line("1" * 32) + b"\n"],                                # blank line
            [b""],                                                   # empty file
            [line("1" * 32).replace(b"\n", b"\r\n")],                # CRLF
            [bp.canonical_bytes({"id": "1" * 32, "text": "t"}) + b"\n"],                          # missing field
            [bp.canonical_bytes({"id": "1" * 32, "text": "t", "card_target": None, "target": {}}) + b"\n"],
            [bp.canonical_bytes({"id": "1" * 32, "text": "t", "card_target": None, "group": "g"}) + b"\n"],
            [bp.canonical_bytes({"id": "SRC-1", "text": "t", "card_target": None}) + b"\n"],        # not opaque
            [bp.canonical_bytes({"id": "1" * 32, "text": 5, "card_target": None}) + b"\n"],
            [b'{"id":"' + b"1" * 32 + b'","id":"' + b"2" * 32 + b'","text":"t","card_target":null}\n'],
            [line("1" * 32) + line("1" * 32)],                       # duplicate id in one file
            [line("1" * 32), line("1" * 32)],                        # duplicate id across files
            [b"not json\n"],
        ]
        for index, packet_files in enumerate(bad_packets):
            with self.subTest(index=index), self.assertRaises(ValueError):
                dm.build_delivery_manifest(packet_files, run_id=RUN, delivery_id=DELIVERY, rubric_version=RUBRIC)

    def test_verifier_also_rejects_malformed_rows_with_matching_digest(self):
        packets = [line("1" * 32)[:-1]]
        forged = {"format_version": 1, "run_id": RUN, "delivery_id": DELIVERY, "row_count": 1,
                  "files": [{"name": "packet-0001.jsonl", "sha256": hashlib.sha256(packets[0]).hexdigest()}],
                  "projection_fields": ["id", "text", "card_target"], "rubric_version": RUBRIC}
        changed = bp.canonical_bytes(forged)
        with self.assertRaises(ValueError):
            dm.verify_delivery_manifest(changed, packets, **self.expected(
                row_count=1, expected_manifest_sha256=hashlib.sha256(changed).hexdigest()))

    def test_builder_input_validation(self):
        good = dict(run_id=RUN, delivery_id=DELIVERY, rubric_version=RUBRIC)
        for key, value in (("run_id", "A" * 32), ("run_id", "a" * 31), ("run_id", None), ("run_id", 7),
                           ("delivery_id", "g" * 32), ("rubric_version", ""), ("rubric_version", "has space"),
                           ("rubric_version", "x" * 65), ("rubric_version", "../rubric"), ("rubric_version", 1)):
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                dm.build_delivery_manifest(files(), **{**good, key: value})
        with self.assertRaises(ValueError):
            dm.build_delivery_manifest(files(), **{**good, "delivery_id": RUN})
        for bad in ([], (files()[0],), [files()[0].decode()], [bytearray(files()[0])], None):
            with self.subTest(bad=type(bad).__name__), self.assertRaises(ValueError):
                dm.build_delivery_manifest(bad, **good)

    def test_verifier_demands_bytes_and_pinned_expectations(self):
        raw = manifest()
        with self.assertRaises(ValueError):
            dm.verify_delivery_manifest(raw.decode(), files(), **self.expected())
        with self.assertRaises(ValueError):
            dm.verify_delivery_manifest(raw, [f.decode() for f in files()], **self.expected())
        for key, value in (("run_id", None), ("delivery_id", "x"), ("row_count", True),
                           ("row_count", 0), ("rubric_version", "")):
            with self.subTest(key=key), self.assertRaises(ValueError):
                dm.verify_delivery_manifest(raw, files(), **self.expected(**{key: value}))

    def test_recipient_mixup_detected_by_assignment_and_bytes(self):
        a = files()
        b = [line("5" * 32) + line("6" * 32), line("7" * 32)]
        raw_a = dm.build_delivery_manifest(a, run_id=RUN, delivery_id=DELIVERY, rubric_version=RUBRIC)
        raw_b = dm.build_delivery_manifest(b, run_id="c" * 32, delivery_id="d" * 32, rubric_version=RUBRIC)
        pin_b = hashlib.sha256(raw_b).hexdigest()
        with self.assertRaises(ValueError):
            dm.verify_delivery_manifest(raw_a, b, **self.expected())
        with self.assertRaises(ValueError):
            dm.verify_delivery_manifest(raw_b, b, **self.expected())
        with self.assertRaises(ValueError):
            dm.verify_delivery_manifest(raw_b, b, **self.expected(run_id="c" * 32, delivery_id="d" * 32))
        dm.verify_delivery_manifest(raw_b, b, **self.expected(
            run_id="c" * 32, delivery_id="d" * 32, expected_manifest_sha256=pin_b))

    def test_inputs_not_mutated_and_pure(self):
        packets = files()
        before = [bytes(p) for p in packets]
        a = dm.build_delivery_manifest(packets, run_id=RUN, delivery_id=DELIVERY, rubric_version=RUBRIC)
        b = dm.build_delivery_manifest(packets, run_id=RUN, delivery_id=DELIVERY, rubric_version=RUBRIC)
        self.assertEqual(a, b)
        self.assertEqual(packets, before)

    def test_substitute_with_recomputed_hashes_fails_the_trusted_pin(self):
        original_pin = hashlib.sha256(manifest()).hexdigest()
        substitute = [line("1" * 32, text="synthetiC text") + line("2" * 32), line("3" * 32)]
        forged = dm.build_delivery_manifest(substitute, run_id=RUN, delivery_id=DELIVERY, rubric_version=RUBRIC)
        self.assertEqual(len(forged), len(manifest()))
        # Internally consistent and under the original IDs, but not the assigned build.
        with self.assertRaisesRegex(ValueError, "pin"):
            dm.verify_delivery_manifest(forged, substitute, **self.expected(expected_manifest_sha256=original_pin))
        other = [line("5" * 32) + line("6" * 32), line("7" * 32)]
        swapped = dm.build_delivery_manifest(other, run_id=RUN, delivery_id=DELIVERY, rubric_version=RUBRIC)
        with self.assertRaisesRegex(ValueError, "pin"):
            dm.verify_delivery_manifest(swapped, other, **self.expected(expected_manifest_sha256=original_pin))
        dm.verify_delivery_manifest(forged, substitute, **self.expected(
            expected_manifest_sha256=hashlib.sha256(forged).hexdigest()))

    def test_pin_must_be_a_lowercase_sha256_and_is_required(self):
        raw = manifest()
        for pin in (None, "", "A" * 64, "0" * 63, 7, b"0" * 64):
            with self.subTest(pin=pin), self.assertRaises(ValueError):
                dm.verify_delivery_manifest(raw, files(), **self.expected(expected_manifest_sha256=pin))
        args = self.expected()
        del args["expected_manifest_sha256"]
        with self.assertRaises(TypeError):
            dm.verify_delivery_manifest(raw, files(), **args)

    def test_card_target_must_pass_the_request_contract(self):
        legit = {"device_name": "synthetic lamp", "location": "test room", "site": "test"}
        packet = [line("1" * 32, card=legit)]
        raw = dm.build_delivery_manifest(packet, run_id=RUN, delivery_id=DELIVERY, rubric_version=RUBRIC)
        dm.verify_delivery_manifest(raw, packet, run_id=RUN, delivery_id=DELIVERY, row_count=1,
                                    rubric_version=RUBRIC, expected_manifest_sha256=hashlib.sha256(raw).hexdigest())
        forbidden = [{**legit, "target": {"intent": "set_device_state"}}, {**legit, "label": "x"},
                     {"target": {"intent": "x"}}, {}, {"device_name": 5}]
        for card in forbidden:
            bad = [line("1" * 32, card=card)]
            with self.subTest(card=sorted(card)), self.assertRaises(ValueError) as caught:
                dm.build_delivery_manifest(bad, run_id=RUN, delivery_id=DELIVERY, rubric_version=RUBRIC)
            self.assertNotIn("set_device_state", str(caught.exception))
            self.assertNotIn("synthetic lamp", str(caught.exception))
            # The verifier refuses the same bytes even when a forged manifest carries their digest.
            forged = {"format_version": 1, "run_id": RUN, "delivery_id": DELIVERY, "row_count": 1,
                      "files": [{"name": "packet-0001.jsonl", "sha256": hashlib.sha256(bad[0]).hexdigest()}],
                      "projection_fields": ["id", "text", "card_target"], "rubric_version": RUBRIC}
            raw_forged = bp.canonical_bytes(forged)
            with self.subTest(verify=sorted(card)), self.assertRaises(ValueError) as caught:
                dm.verify_delivery_manifest(raw_forged, bad, run_id=RUN, delivery_id=DELIVERY, row_count=1,
                                            rubric_version=RUBRIC,
                                            expected_manifest_sha256=hashlib.sha256(raw_forged).hexdigest())
            self.assertNotIn("set_device_state", str(caught.exception))

    def test_equal_run_and_delivery_ids_refused_on_both_paths(self):
        with self.assertRaises(ValueError):
            dm.build_delivery_manifest(files(), run_id=RUN, delivery_id=RUN, rubric_version=RUBRIC)
        forged = {"format_version": 1, "run_id": RUN, "delivery_id": RUN, "row_count": 3,
                  "files": [{"name": f"packet-000{n}.jsonl", "sha256": hashlib.sha256(f).hexdigest()}
                            for n, f in enumerate(files(), 1)],
                  "projection_fields": ["id", "text", "card_target"], "rubric_version": RUBRIC}
        raw = bp.canonical_bytes(forged)
        with self.assertRaises(ValueError):
            dm.verify_delivery_manifest(raw, files(), run_id=RUN, delivery_id=RUN, row_count=3,
                                        rubric_version=RUBRIC, expected_manifest_sha256=hashlib.sha256(raw).hexdigest())


if __name__ == "__main__":
    unittest.main()
