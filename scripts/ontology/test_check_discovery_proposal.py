"""Contract tests for check_discovery_proposal.py. Fixtures are synthetic; nothing here proves runtime enforcement."""
import copy
import hashlib
import json
import re
import tempfile
import unittest
from pathlib import Path

import yaml

import check_discovery_proposal as check
import generate_attention_profiles as attention

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = json.loads((Path(__file__).parent / "fixtures" / "discovery-proposal.synthetic.json").read_text("utf-8"))
HASHES = {"catalogHash": "a" * 64, "ontologyProvenanceHash": "b" * 64, "attentionProfileSourceSha256": "c" * 64}


BUNDLE = json.loads((ROOT / "cabin-orchestration-platform/ui/src/attentionProfiles.json").read_text("utf-8"))
PAIR = check.approved_pair(BUNDLE)


class Case:
    def __init__(self):
        self.data = copy.deepcopy(FIXTURE)
        self.device, self.run, self.pair = self.data["device"], self.data["run"], dict(PAIR)
        self.hashes = dict(HASHES)
        self.envelope = {
            "envelopeVersion": "v1", "deviceId": self.device["deviceId"], "runId": self.run["runId"],
            "matchIndex": 0, "mode": "replace", "hashes": dict(HASHES),
            "configurationPrecondition": {"version": "v1", "sha256": check.precondition_digest(self.device)},
            "selectedFields": {"name": "Synthetic RH sensor"},
            "claims": [self.claim("guidance")],
        }

    def claim(self, name, **changes):
        claim = copy.deepcopy(self.data["claims"][name])
        for key, value in changes.items():
            if value is KeyError:
                del claim[key]
            else:
                claim[key] = value
        return claim

    def result(self):
        return check.check_proposal(self.envelope, self.run, self.device, self.hashes, self.pair)


def claims_of(*claims):
    case = Case()
    case.envelope["claims"] = list(claims)
    return [(r["status"], r["reason"]) for r in case.result()["claims"]]


class ApprovedPair(unittest.TestCase):
    def test_the_pair_comes_from_the_index_and_only_for_the_approved_element(self):
        self.assertEqual(PAIR, {"measurementType": "humidity", "element": "humidity_percent", "unit": "%"})
        other = {"measurements": {"temperature_celsius": {"measurementType": "temperature", "unit": "C"}}}
        self.assertIsNone(check.approved_pair(other))
        self.assertIsNone(check.approved_pair({}))

    def test_power_is_indexed_but_cannot_supply_the_approved_pair(self):
        power = BUNDLE["measurements"]["power_watts"]
        self.assertIsNone(check.approved_pair({"measurements": {"power_watts": power}}))

    def test_indexing_canonical_voc_does_not_approve_or_apply_it(self):
        voc = "volatile_organic_compound_index"
        ontology = yaml.safe_load(attention.lf_text(attention.ONTOLOGY))
        element = next(e for e in ontology["elements"] if e["id"] == voc)
        element.update(lifecycle_status="used", quantity_kind="relative_index", reported_as={
            "measurement_type": "voc_index", "semantic_field": "voc_index", "unit": None})
        bundle = attention.build(yaml.safe_load(attention.lf_text(attention.SOURCE)), ontology)
        self.assertIsNone(bundle["measurements"][voc]["unit"])
        case = Case()
        case.pair = check.approved_pair(bundle)
        self.assertEqual(case.pair, {"element": "humidity_percent", "measurementType": "humidity", "unit": "%"})
        case.envelope["claims"] = [case.claim("relativeIndex", element=voc, measurementType="voc_index", unit=None)]
        self.assertEqual(case.result()["claims"], [
            {"status": "unproven", "reason": "unsupported-pair", "applyDestination": None}])

    def test_without_an_indexed_pair_nothing_is_reviewable(self):
        case = Case()
        case.pair = None
        self.assertEqual([(r["status"], r["reason"]) for r in case.result()["claims"]],
                         [("unproven", "unsupported-pair")])

    def test_the_one_declared_pair_is_the_existing_mapping_and_profile(self):
        pair = PAIR
        profile = yaml.safe_load((ROOT / "docs/ontology/attention-profiles.yaml").read_text("utf-8"))
        profile = next(p for p in profile["profiles"] if p["id"] == "indoor-rh")
        self.assertEqual((pair["element"], pair["unit"]), (profile["element"], profile["unit"]))
        mapping = (ROOT / "cabin-orchestration-platform/ui/src/attentionMapping.js").read_text("utf-8")
        self.assertEqual(
            re.findall(r'profileId: "([^"]+)", element: "([^"]+)", field: "([^"]+)"', mapping),
            [("indoor-rh", pair["element"], pair["measurementType"])])

    def test_measurement_types_come_from_the_reporting_relationship_schema(self):
        vocabulary = json.loads((check.SCHEMAS / "device-reporting-relationship.schema.json").read_text("utf-8"))
        names = set(vocabulary["properties"]["measurement_type"]["enum"])
        self.assertLessEqual({PAIR["measurementType"]} | check.INSTANTANEOUS_INDEXES, names)
        case = Case()
        self.assertEqual(claims_of(case.claim("guidance", measurementType="dew_point")), [("rejected", "malformed")])


class Claims(unittest.TestCase):
    def test_kitchen_humidity_is_the_only_reviewable_pair(self):
        case = Case()
        self.assertEqual(
            claims_of(case.claim("guidance"), case.claim("sensorRange"), case.claim("relativeIndex")),
            [("reviewable", None), ("reviewable", None), ("unproven", "unsupported-pair")])

    def test_no_claim_has_an_apply_destination(self):
        self.assertEqual([c["applyDestination"] for c in Case().result()["claims"]], [None])

    def test_rejected_claims(self):
        case = Case()
        source = case.data["claims"]["guidance"]["source"]
        table = {
            "uncited": case.claim("guidance", source=KeyError),
            "unknown-kind": case.claim("guidance", kind="comfort_score"),
            "malformed": case.claim("guidance", source={**source, "publishedAt": None}),
            "source-not-in-match": case.claim("guidance", source={**source, "url": "https://example.test/other"}),
            "missing-unit": case.claim("guidance", unit=KeyError),
            "wrong-unit": case.claim("guidance", unit="fraction"),
            "relative-index-with-physical-unit": case.claim("relativeIndex", unit="ppm"),
            "sensor-range-as-alert-limit": case.claim("sensorRange", proposedUse="alert_limit"),
            "not-an-alert-policy": case.claim("guidance", proposedUse="alert_limit"),
            "missing-averaging-window": case.claim("guidance", averagingWindow=KeyError),
            "averaging-window-required": case.claim("guidance", averagingWindow={"kind": "not_applicable"}),
            "wrong-applicability": case.claim("guidance", applicability={"setting": "outdoor", "models": []}),
        }
        for reason, claim in table.items():
            with self.subTest(reason):
                self.assertEqual(claims_of(claim), [("rejected", reason)])

    def test_boundaries(self):
        case = Case()
        other_model = case.claim("sensorRange", applicability={"setting": "indoor", "models": ["OTHER"]})
        self.assertEqual(claims_of(other_model), [("rejected", "wrong-applicability")])
        policy = case.claim("guidance", kind="alert_policy", proposedUse="alert_limit")
        self.assertEqual(claims_of(policy), [("reviewable", None)])
        index_without_window = case.claim("relativeIndex", averagingWindow=KeyError)
        self.assertEqual(claims_of(index_without_window), [("rejected", "missing-averaging-window")])
        not_instantaneous = case.claim("relativeIndex", measurementType="air_quality_index", element="aqi")
        self.assertEqual(claims_of(not_instantaneous), [("rejected", "averaging-window-required")])
        unknown_setting = Case()
        del unknown_setting.device["setting"]
        self.assertEqual(unknown_setting.result()["claims"][0]["reason"], "applicability-unknown")

    def test_a_relative_index_claim_needs_an_index_measurement(self):
        case = Case()
        disguised = case.claim("guidance", kind="relative_index", unit=None)
        self.assertEqual(claims_of(disguised), [("rejected", "kind-measurement-mismatch")])
        for name in ("voc_index", "nox_index"):
            index = case.claim("relativeIndex", measurementType=name, element=name)
            self.assertEqual(claims_of(index), [("unproven", "unsupported-pair")])
        as_policy = case.claim("guidance", kind="alert_policy", measurementType="voc_index", element="voc_index",
                               unit="ppm")
        self.assertEqual(claims_of(as_policy), [("rejected", "relative-index-with-physical-unit")])

    def test_limits_must_be_finite_and_in_order(self):
        case = Case()
        for reason, limits in (("reversed-limits", {"min": 80, "max": 20}),
                               ("non-finite-limit", {"min": float("nan"), "max": 20}),
                               ("non-finite-limit", {"max": float("inf")})):
            self.assertEqual(claims_of(case.claim("guidance", limits=limits)), [("rejected", reason)])
        for limits in ({"min": 30}, {"max": 50}, {"min": 30, "max": None}, {"min": 40, "max": 40}):
            self.assertEqual(claims_of(case.claim("guidance", limits=limits)), [("reviewable", None)])

    def test_dates_must_exist_on_the_calendar(self):
        case = Case()
        source = case.data["claims"]["guidance"]["source"]
        bad = [("fetchedAt", "2026-99-99T99:99:99Z"), ("fetchedAt", "2026-02-29T00:00:00Z"),
               ("fetchedAt", "2026-12-08T24:00:00Z"), ("fetchedAt", "2026-12-08T00:00:60Z"),
               ("publishedAt", "2026-13-01"), ("publishedAt", "2026-04-31")]
        for field, value in bad:
            with self.subTest(value):
                claim = case.claim("guidance", source={**source, field: value})
                self.assertEqual(claims_of(claim), [("rejected", "impossible-date")])
        for field, value in (("fetchedAt", "2028-02-29T23:59:59.123Z"), ("publishedAt", "2028-02-29"),
                             ("publishedAt", "unknown")):
            claim = case.claim("guidance", source={**source, field: value})
            self.assertEqual(claims_of(claim), [("reviewable", None)])

    def test_conflicting_claims_are_both_unproven(self):
        case = Case()
        other = case.claim("guidance", limits={"min": 35, "max": 55})
        self.assertEqual(claims_of(case.claim("guidance"), other), [("unproven", "conflicting-claims")] * 2)
        self.assertEqual(claims_of(case.claim("guidance"), case.claim("guidance")), [("reviewable", None)] * 2)

    def test_the_local_only_match_supports_no_claim(self):
        case = Case()
        case.envelope.update(matchIndex=1, selectedFields={})
        self.assertEqual(case.result()["claims"][0]["reason"], "source-not-in-match")


class Proposals(unittest.TestCase):
    def assert_rejected(self, reason, change):
        case = Case()
        change(case)
        self.assertEqual((case.result()["decision"], case.result()["reason"]), ("rejected", reason))

    def test_accepted_baseline(self):
        result = Case().result()
        self.assertEqual((result["decision"], result["descriptorChanges"]),
                         ("accepted", {"name": "Synthetic RH sensor"}))

    def test_binding_to_device_run_and_match(self):
        self.assert_rejected("unknown-run", lambda c: c.envelope.update(runId="run-nobody"))
        self.assert_rejected("run-of-another-device", lambda c: c.run.update(deviceId="z2m-other"))
        self.assert_rejected("unknown-match", lambda c: c.envelope.update(matchIndex=2))
        self.assert_rejected("value-not-in-match", lambda c: c.envelope.update(selectedFields={"name": "Typed"}))
        self.assert_rejected("value-not-in-match", lambda c: c.envelope.update(selectedFields={"location": "home"}))

    def test_each_hash_is_checked_under_its_own_name(self):
        for name in check.HASH_NAMES:
            self.assert_rejected(f"changed-{name}", lambda c: c.hashes.update({name: "d" * 64}))
            self.assert_rejected(f"unknown-{name}", lambda c: c.hashes.update({name: None}))

    def test_configuration_precondition(self):
        for key, value in {"lifecycle": "AVAILABLE", "name": "Renamed", "type": "HUMIDITY_SENSOR",
                           "capabilities": ["TELEMETRY"], "location": "home", "enabled": False,
                           "overriddenFields": ["name"]}.items():
            with self.subTest(key):
                self.assert_rejected("changed-configuration", lambda c: c.device.update({key: value}))
        for key in check.PRECONDITION_INPUTS:
            with self.subTest(key):
                self.assert_rejected("unknown-precondition", lambda c: c.device.pop(key))

    def test_mode_rules(self):
        def new_mode(case):
            case.envelope.update(mode="new")
        self.assert_rejected("mode-not-allowed-for-lifecycle", new_mode)
        self.assert_rejected("field-not-allowed-for-mode",
                             lambda c: c.envelope.update(selectedFields={"enabled": True}))
        case = Case()
        case.device.update(lifecycle="CANDIDATE", enabled=False)
        case.envelope.update(mode="new", selectedFields={"name": "Synthetic RH sensor", "enabled": True},
                             configurationPrecondition={"version": "v1",
                                                        "sha256": check.precondition_digest(case.device)})
        self.assertEqual(case.result()["decision"], "accepted")
        case.envelope["selectedFields"] = {"type": "TEMPERATURE_SENSOR"}
        self.assertEqual(case.result()["reason"], "field-not-allowed-for-mode")

    def test_a_manual_override_is_preserved(self):
        case = Case()
        case.device["overriddenFields"] = ["name"]
        case.envelope["configurationPrecondition"]["sha256"] = check.precondition_digest(case.device)
        result = case.result()
        self.assertEqual((result["descriptorChanges"], result["preservedOverrides"]), ({}, ["name"]))

    def test_determinism_only(self):
        """Same inputs, same answer. This is not durable replay prevention."""
        case = Case()
        self.assertEqual(case.result(), case.result())


class GoldenVectors(unittest.TestCase):
    """A later implementation in another language must reproduce these bytes."""

    def test_configuration_precondition_digest(self):
        device = {"lifecycle": "ASSIGNED", "name": "Küche", "type": "TEMPERATURE_SENSOR",
                  "capabilities": ["TELEMETRY", "BATTERY"], "location": "cabin", "enabled": True,
                  "overriddenFields": []}
        serialized = ('{"capabilities":["BATTERY","TELEMETRY"],"enabled":true,"lifecycle":"ASSIGNED",'
                      '"location":"cabin","name":"Küche","overriddenFields":[],"type":"TEMPERATURE_SENSOR",'
                      '"version":"v1"}')
        self.assertEqual(check.precondition_digest(device), hashlib.sha256(serialized.encode("utf-8")).hexdigest())
        self.assertEqual(check.precondition_digest(device),
                         "349b6b48001cdcbddb7a226bb389f3088559bd0e189fdad63b5f47ad5a35e46f")

    def test_attention_source_hash_ignores_line_ends(self):
        with tempfile.TemporaryDirectory() as folder:
            lf, crlf = Path(folder, "lf.yaml"), Path(folder, "crlf.yaml")
            lf.write_bytes(b"a: 1\nb: 2\n")
            crlf.write_bytes(b"a: 1\r\nb: 2\r\n")
            digests = {hashlib.sha256(attention.lf_text(p).encode("utf-8")).hexdigest() for p in (lf, crlf)}
        self.assertEqual(digests, {hashlib.sha256(b"a: 1\nb: 2\n").hexdigest()})
        generated = json.loads((ROOT / "cabin-orchestration-platform/ui/src/attentionProfiles.json").read_text("utf-8"))
        source = attention.lf_text(attention.SOURCE).encode("utf-8")
        self.assertEqual(generated["sourceSha256"], hashlib.sha256(source).hexdigest())


if __name__ == "__main__":
    unittest.main()
