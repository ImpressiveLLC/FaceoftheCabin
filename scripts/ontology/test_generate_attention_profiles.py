import copy
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import yaml

import generate_attention_profiles as ga
import generate_catalog as gc


class RelativeIndexContractTest(unittest.TestCase):
    """Opt-in requires independent evidence for the exact quantity and reported field."""

    @staticmethod
    def element(measurement="voc_index", field="voc_index"):
        # lifecycle_status: several targets are candidates, and a candidate may not report.
        return {"lifecycle_status": "used", "quantity_kind": "relative_index", "reported_as": {
            "measurement_type": measurement, "semantic_field": field, "unit": None}}

    VOC = "volatile_organic_compound_index"
    SENSOR = "device_type_voc_index_sensor"

    @classmethod
    def setUpClass(cls):
        rows = yaml.safe_load(ga.lf_text(ga.ONTOLOGY))["elements"]
        cls.elements = {row["id"]: row for row in rows}

    def test_identity_requires_a_unique_matching_report(self):
        for target, measurement, field in (
            (self.VOC, "nox_index", "nox_index"),
            (self.VOC, "voc_index", "vocIndex"),
            ("contact_state", "voc_index", "voc_index"),
            ("total_volatile_organic_compound_concentration", "air_quality_index", "airQualityIndex"),
            ("indoor_air_quality_index", "air_quality_index", "airQualityIndex"),
        ):
            with self.subTest(target=target, field=field):
                rows = self.elements.copy()
                rows[target] = {**rows[target], **self.element(measurement, field)}
                with self.assertRaises(ga.ProfileError):
                    ga.build_measurements(rows, {})

    def test_missing_conflicting_or_ambiguous_evidence_fails_closed(self):
        for target, changes in (
            (self.VOC, {"applies_to_device_type": []}),
            (self.VOC, {"applies_to_device_type": ["NOX_INDEX_SENSOR"]}),
            (self.SENSOR, {"applies_to_device_type": ["NOX_INDEX_SENSOR"]}),
            (self.SENSOR, {"reported_fields": []}),
            (self.SENSOR, {"reported_fields": ["vocIndex"]}),
            (self.SENSOR, {"reported_fields": ["voc_index", "nox_index"]}),
            (self.SENSOR, {"relationships": [{"target": self.VOC, "type": "consumed_by"}]}),
            (self.SENSOR, {"relationships": [{"target": self.VOC, "type": "reports"},
                                             {"target": "contact_state", "type": "reports"}]}),
        ):
            with self.subTest(target=target, changes=changes):
                rows = self.elements.copy()
                rows[self.VOC] = {**rows[self.VOC], **self.element()}
                rows[target] = {**rows[target], **changes}
                with self.assertRaises(ga.ProfileError):
                    ga.build_measurements(rows, {})

    def test_matching_self_declarations_cannot_override_catalog_evidence(self):
        rows = self.elements.copy()
        rows[self.VOC] = {**rows[self.VOC], **self.element("nox_index", "nox_index")}
        rows[self.SENSOR] = {**rows[self.SENSOR], "reported_fields": ["nox_index"]}
        with self.assertRaisesRegex(ga.ProfileError, "catalog"):
            ga.build_measurements(rows, {})

        # Repointing a valid device's sole reports edge cannot transfer its identity either.
        target = "contact_state"
        rows[target] = {**rows[target], **self.element(), "entity_type": "owl:DatatypeProperty",
                        "applies_to_device_type": ["VOC_INDEX_SENSOR"]}
        rows[self.SENSOR] = {**self.elements[self.SENSOR],
                             "relationships": [{"type": "reports", "target": target}]}
        del rows[self.VOC]
        with self.assertRaisesRegex(ga.ProfileError, "catalog"):
            ga.build_measurements(rows, {})

    def test_unrelated_property_naming_the_device_is_not_another_report(self):
        rows = self.elements.copy()
        rows[self.VOC] = {**rows[self.VOC], **self.element()}
        expected = ga.build_measurements(rows, {})
        rows["maintenance_note"] = {"id": "maintenance_note", "entity_type": "owl:DatatypeProperty",
                                    "applies_to_device_type": ["VOC_INDEX_SENSOR"]}
        ontology = yaml.safe_dump({"elements": list(rows.values())}).encode("utf-8")
        catalog = gc.build(ga.lf_text(gc.DEVICE_TYPE_JAVA), ontology, gc.lf_bytes(gc.SEED))
        gc.validate_schema(catalog)
        sensor = next(e for e in catalog["entries"] if e["id"] == "VOC_INDEX_SENSOR")
        names = sensor["triggers_naming_type"]
        self.assertIn("maintenance_note", names)
        with patch.object(ga, "CATALOG") as path:
            path.read_text.return_value = gc.render(catalog)
            self.assertEqual(ga.build_measurements(rows, {}), expected)
            for missing in (self.VOC, self.SENSOR):
                sensor["triggers_naming_type"] = [name for name in names if name != missing]
                path.read_text.return_value = gc.render(catalog)
                with self.subTest(missing=missing), self.assertRaisesRegex(ga.ProfileError, "catalog"):
                    ga.build_measurements(rows, {})

    def test_normalized_field_collision_in_either_order(self):
        for other in ("a", "z"):
            rows = self.elements.copy()
            rows[self.VOC] = {**rows[self.VOC], **self.element()}
            rows[other] = {"reported_as": {
                "measurement_type": "temperature", "semantic_field": "vocIndex", "unit": "C"}}
            with self.subTest(other=other), self.assertRaisesRegex(ga.ProfileError, "already claimed"):
                ga.build_measurements(rows, {})

    def test_no_implicit_opt_in_or_null_physical_units(self):
        for name, unit in (("voc_index", None), ("voc_index", "index"), ("humidity", None),
                           ("temperature", None), ("temperature", "  ")):
            with self.subTest(name=name, unit=unit):
                row = self.element(name, name)
                del row["quantity_kind"]
                row["reported_as"]["unit"] = unit
                with self.assertRaises(ga.ProfileError):
                    ga.build_measurements({"synthetic": row}, {})

    def test_bad_or_misplaced_kinds_are_refused(self):
        for kind in (None, False, [], {}, "", "relative_index ", "unknown"):
            with self.subTest(kind=kind):
                row = self.element("humidity", "humidity")
                row["reported_as"]["unit"] = "%"
                row["quantity_kind"] = kind
                with self.assertRaises(ga.ProfileError):
                    ga.build_measurements({"synthetic": row}, {})
        with self.assertRaises(ga.ProfileError):
            ga.build_measurements({"synthetic": {"quantity_kind": "relative_index"}}, {})
        row = self.element()
        row["reported_as"]["quantity_kind"] = row.pop("quantity_kind")
        with self.assertRaises(ga.ProfileError):
            ga.build_measurements({"synthetic": row}, {})

    def test_only_matching_d7_index_fields_qualify(self):
        for name, field in (("humidity", "humidity"), ("invented_index", "invented_index"),
                            ("voc_index", "airQualityIndex"), ("nox_index", "voc_index"),
                            ("voc_index", "  ")):
            with self.subTest(name=name, field=field), self.assertRaises(ga.ProfileError):
                ga.build_measurements({"synthetic": self.element(name, field)}, {})

    def test_duplicate_claim_and_element_id_are_refused(self):
        row = {"measurement_type": "temperature", "semantic_field": "temp", "unit": "C"}
        with self.assertRaisesRegex(ga.ProfileError, "already claimed"):
            ga.build_measurements({"a": {"reported_as": row},
                                   "b": {"reported_as": {**row, "semantic_field": "temp2"}}}, {})
        with self.assertRaisesRegex(ga.ProfileError, "declared twice"):
            ga.build({"profiles": []}, {"elements": [{"id": "a"}, {"id": "a"}]})

    def test_yaml_requires_explicit_null_and_unique_keys(self):
        text = """elements:
  - id: device_type_voc_index_sensor
    entity_type: owl:Class
    applies_to_device_type: [VOC_INDEX_SENSOR]
    reported_fields: [voc_index]
    relationships: [{type: reports, target: volatile_organic_compound_index}]
  - id: volatile_organic_compound_index
    entity_type: owl:DatatypeProperty
    applies_to_device_type: [VOC_INDEX_SENSOR]
    quantity_kind: relative_index
    reported_as:
      measurement_type: voc_index
      semantic_field: voc_index
      unit: null
"""
        with tempfile.TemporaryDirectory() as tmp:
            source, ontology = Path(tmp, "source.yaml"), Path(tmp, "ontology.yaml")
            source.write_text("direction_labels: {normal: N, watch: {low: A, high: B}, alert: {low: C, high: D}}\nprofiles: []", encoding="utf-8")
            ontology.write_text(text, encoding="utf-8")
            result = json.loads(ga.generate(source, ontology))
            self.assertIsNone(result["measurements"][self.VOC]["unit"])
            for invalid in (text.replace("unit: null", "unit: !!null ppm"),
                            text.replace("unit: null", "unit:"), text + "      unit: null\n",
                            text + "    quantity_kind: relative_index\n",
                            text + "    reported_as: {}\n"):
                ontology.write_text(invalid, encoding="utf-8")
                with self.subTest(invalid=invalid), self.assertRaises(ga.ProfileError):
                    ga.generate(source, ontology)


class AttentionProfileGeneratorTest(unittest.TestCase):
    def setUp(self):
        self.source = yaml.safe_load(ga.lf_text(ga.SOURCE))
        self.ontology = yaml.safe_load(ga.lf_text(ga.ONTOLOGY))

    def profile(self, pid):
        return next(p for p in self.source["profiles"] if p["id"] == pid)

    def element(self, eid):
        return next(e for e in self.ontology["elements"] if e["id"] == eid)

    def assert_refused(self, message):
        with self.assertRaisesRegex(ga.ProfileError, message):
            ga.build(self.source, self.ontology)

    def test_committed_json_equals_a_regeneration(self):
        self.assertEqual(ga.generate(), ga.lf_text(ga.OUTPUT))

    def test_the_pilot_feeder_and_air_reading_profiles_exist(self):
        self.assertEqual(
            set(ga.build(self.source, self.ontology)["profiles"]),
            {"indoor-rh", "ambient-local", "freeze-precaution", "co2-ventilation", "battery-local", "aurora-forecast",
             "sensirion-voc", "sensirion-nox", "pm25-24h-screen", "pm25-sample-compare"},
        )

    def test_55_fahrenheit_is_the_exact_freeze_watch_boundary(self):
        bands = ga.build(self.source, self.ontology)["profiles"]["freeze-precaution"]["bands"]
        self.assertEqual(bands[-1]["min"], (55 - 32) * 5 / 9)

    def test_a_lowered_freeze_alert_is_refused(self):
        bands = self.profile("freeze-precaution")["bands"]
        bands[0] = {**bands[0], "range": "(-inf, 2)"}
        del bands[0]["ontology_range"]
        bands[1]["range"] = "[2, 115/9)"
        self.assert_refused("must not be weakened")

    def test_a_changed_ontology_boundary_is_refused(self):
        self.element("humidity_percent")["normal_range"]["mold_risk"] = ">= 65"
        self.assert_refused("does not match the ontology range")

    def test_the_index_holds_humidity_and_power(self):
        data = ga.build(self.source, self.ontology)
        self.assertEqual(data["measurements"], {
            "power_watts": {"measurementType": "power", "semanticField": "power", "unit": "W"},
            "humidity_percent": {"measurementType": "humidity", "semanticField": "humidity", "unit": "%"}})
        self.assertEqual(data["measurementsSha256"], ga.index_sha256(data["measurements"]))

    def test_power_definition_does_not_activate_a_profile(self):
        row = self.element("power_watts")
        self.assertEqual(row["lifecycle_status"], "used")
        self.assertNotIn("normal_range", row)
        data = ga.build(self.source, self.ontology)
        self.assertFalse(any(p["element"] == "power_watts" for p in data["profiles"].values()))
        without_power = {k: v for k, v in data["measurements"].items() if k != "power_watts"}
        self.assertNotEqual(data["measurementsSha256"], ga.index_sha256(without_power))

    def test_power_mapping_guards(self):
        row = self.element("power_watts")
        profile = {"power": {"element": "power_watts", "unit": "kW"}}
        with self.assertRaisesRegex(ga.ProfileError, "disagrees with profile"):
            ga.build_measurements({"power_watts": row}, profile)
        row["reported_as"]["unit"] = " "
        self.assert_refused("nonblank unit")
        row["reported_as"]["unit"] = "W"
        row["lifecycle_status"] = "candidate"
        self.assert_refused("candidate element")
        row["lifecycle_status"] = "used"
        self.element("contact_state")["reported_as"] = {
            "measurement_type": "contact", "semantic_field": "power", "unit": "W"}
        self.assert_refused("semantic_field 'power' is already claimed")

    def test_synthetic_voc_preserves_explicit_null_and_hashes_the_full_index(self):
        voc = "volatile_organic_compound_index"
        row = {"measurement_type": "voc_index", "semantic_field": "voc_index", "unit": None}
        self.element(voc).update(lifecycle_status="used", quantity_kind="relative_index", reported_as=row)
        expected = {
            "power_watts": {"measurementType": "power", "semanticField": "power", "unit": "W"},
            "humidity_percent": {"measurementType": "humidity", "semanticField": "humidity", "unit": "%"},
            voc: {"measurementType": "voc_index", "semanticField": "voc_index", "unit": None},
        }
        canonical = json.dumps(expected, sort_keys=True, separators=(",", ":")).encode("utf-8")
        digest = hashlib.sha256(canonical).hexdigest()
        self.assertEqual(ga.index_sha256(expected), digest)
        self.assertEqual(ga.index_sha256(dict(reversed(list(expected.items())))), digest)
        data = ga.build(self.source, self.ontology)
        self.assertEqual(data["measurements"], expected)
        self.assertEqual(data["measurementsSha256"], digest)
        self.ontology["elements"].reverse()
        self.element(voc)["reported_as"] = dict(reversed(list(row.items())))
        self.assertEqual(ga.build(self.source, self.ontology)["measurementsSha256"], digest)

    def test_voc_requires_the_unit_key_and_rejects_unit_strings(self):
        row = {"measurement_type": "voc_index", "semantic_field": "voc_index"}
        self.element("volatile_organic_compound_index").update(quantity_kind="relative_index", reported_as=row)
        self.assert_refused("reported_as")
        for unit in ("", "  ", "index", "1", "ppm", 1, False):
            with self.subTest(unit=unit):
                row["unit"] = unit
                with self.assertRaises(ga.ProfileError):
                    ga.build(self.source, self.ontology)

    def test_the_index_hash_ignores_prose_and_follows_the_relationship(self):
        before = ga.build(self.source, self.ontology)["measurementsSha256"]
        self.element("humidity_percent")["notes"] = "reworded"
        self.assertEqual(ga.build(self.source, self.ontology)["measurementsSha256"], before)
        self.element("humidity_percent")["reported_as"]["semantic_field"] = "relativeHumidity"
        self.assertNotEqual(ga.build(self.source, self.ontology)["measurementsSha256"], before)

    def test_a_candidate_cannot_state_a_reporting_mapping(self):
        # The one reporting row has no lifecycle_status (legacy), and stays accepted as it is.
        row = self.element("humidity_percent")
        self.assertNotIn("lifecycle_status", row)
        ga.build(self.source, self.ontology)
        row["lifecycle_status"] = "candidate"
        self.assert_refused("humidity_percent: a candidate element cannot state a reporting mapping")

    def test_a_candidate_cannot_claim_a_relative_index(self):
        voc = self.element("volatile_organic_compound_index")
        self.assertEqual(voc["lifecycle_status"], "candidate")
        ga.build(self.source, self.ontology)  # a candidate that reports nothing is fine
        voc.update(quantity_kind="relative_index", reported_as={
            "measurement_type": "voc_index", "semantic_field": "voc_index", "unit": None})
        self.assert_refused("volatile_organic_compound_index: a candidate element cannot state a reporting mapping")

    def test_an_unknown_measurement_type_is_refused(self):
        self.element("humidity_percent")["reported_as"]["measurement_type"] = "dew_point"
        self.assert_refused("unknown measurement type")

    def test_an_incomplete_relationship_is_refused(self):
        del self.element("humidity_percent")["reported_as"]["unit"]
        self.assert_refused("needs exactly")

    def test_a_unit_that_disagrees_with_a_profile_is_refused(self):
        self.element("humidity_percent")["reported_as"]["unit"] = "g/m3"
        self.assert_refused("disagrees with profile indoor-rh")

    def test_two_elements_cannot_claim_the_same_report(self):
        row = self.element("humidity_percent")["reported_as"]
        self.element("contact_state")["reported_as"] = dict(row)
        self.assert_refused("already claimed")
        self.element("contact_state")["reported_as"] = {**row, "measurement_type": "contact"}
        self.assert_refused("semantic_field 'humidity' is already claimed")

    def test_the_approved_direction_wording_is_generated_verbatim(self):
        built = ga.build(self.source, self.ontology)
        self.assertEqual(built["directionLabels"], {"normal": "Normal", "watch": {"low": "Slightly low", "high": "Slightly high"},
                                                    "alert": {"low": "Low", "high": "High"}})
        self.assertNotIn("Not optimal", json.dumps(built))

    def test_every_watch_and_alert_band_in_all_profiles_has_a_direction_the_wording_covers(self):
        built = ga.build(self.source, self.ontology)
        seen = 0
        # the six profiles a Monitoring card reads: temperature, humidity, CO2, PM2.5 sample, VOC and NOx
        for pid in ("ambient-local", "indoor-rh", "co2-ventilation", "pm25-sample-compare", "sensirion-voc", "sensirion-nox"):
            profile = built["profiles"][pid]
            for band in profile["bands"]:
                if band["state"] == "normal":
                    self.assertIsNone(band["direction"], pid)
                else:
                    seen += 1
                    self.assertIn(band["direction"], built["directionLabels"][band["state"]], pid)
        self.assertEqual(seen, 15)   # Nate 7727956030: all 15 Watch and Alert bands across the profiles

    def test_incomplete_or_ambiguous_wording_is_refused(self):
        for broken, message in (
            (None, "needs exactly normal, watch and alert"),
            ({"normal": "Normal", "watch": {"low": "Slightly low"}, "alert": {"low": "Low", "high": "High"}}, "exactly low and high"),
            ({"normal": "Normal", "watch": {"low": "Low", "high": "High"}, "alert": {"low": "Low", "high": "High"}}, "must be different"),
            ({"normal": " ", "watch": {"low": "a", "high": "b"}, "alert": {"low": "c", "high": "d"}}, "non-empty"),
        ):
            self.source["direction_labels"] = broken
            if broken is None:
                del self.source["direction_labels"]
            self.assert_refused(message)

    def test_a_gap_is_refused(self):
        self.profile("co2-ventilation")["bands"][1]["range"] = "(1000, 1500]"
        self.assert_refused("gap or overlap")

    def test_an_overlap_is_refused(self):
        self.profile("co2-ventilation")["bands"][0]["range"] = "[0, 1000]"
        self.assert_refused("gap or overlap")

    def test_an_unknown_element_is_refused(self):
        self.profile("battery-local")["element"] = "battery_guess"
        self.assert_refused("does not exist")

    def test_a_partial_profile_cannot_claim_normal(self):
        self.profile("aurora-forecast")["bands"].append({"state": "normal", "range": "[0, 75]", "label": "Quiet"})
        self.assert_refused("partial with no Normal band")

    def test_a_duplicate_profile_is_refused(self):
        self.source["profiles"].append(copy.deepcopy(self.profile("indoor-rh")))
        self.assert_refused("declared twice")

    def test_only_the_ruled_first_tile_is_bound(self):
        profiles = ga.build(self.source, self.ontology)["profiles"]
        self.assertEqual(
            {pid: p["bindings"] for pid, p in profiles.items() if p["bindings"]},
            {"indoor-rh": ["z2m-temp_kitchen"]},
        )

    def test_a_binding_that_is_not_native_zigbee_is_refused(self):
        self.profile("indoor-rh")["bindings"] = ["ha-cabin-sensor-humidity"]
        self.assert_refused("not a native Zigbee device id")

    def test_two_profiles_for_one_reading_are_refused(self):
        self.profile("ambient-local")["bindings"] = ["z2m-temp_kitchen"]
        self.profile("freeze-precaution")["bindings"] = ["z2m-temp_kitchen"]
        self.assert_refused("already has a profile")

    def test_relative_indices_have_no_profile(self):
        elements = {p.get("element") or "" for p in self.source["profiles"]}
        self.assertFalse([e for e in elements if "voc" in e or "nox" in e])


if __name__ == "__main__":
    unittest.main()
