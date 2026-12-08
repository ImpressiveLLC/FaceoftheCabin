import copy
import unittest

import yaml

import generate_attention_profiles as ga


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

    def test_the_five_pilot_profiles_and_the_feeder_profile_exist(self):
        self.assertEqual(
            set(ga.build(self.source, self.ontology)["profiles"]),
            {"indoor-rh", "ambient-local", "freeze-precaution", "co2-ventilation", "battery-local", "aurora-forecast"},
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

    def test_the_index_holds_the_one_reported_element(self):
        data = ga.build(self.source, self.ontology)
        self.assertEqual(data["measurements"], {
            "humidity_percent": {"measurementType": "humidity", "semanticField": "humidity", "unit": "%"}})
        self.assertEqual(data["measurementsSha256"], ga.index_sha256(data["measurements"]))

    def test_the_index_hash_ignores_prose_and_follows_the_relationship(self):
        before = ga.build(self.source, self.ontology)["measurementsSha256"]
        self.element("humidity_percent")["notes"] = "reworded"
        self.assertEqual(ga.build(self.source, self.ontology)["measurementsSha256"], before)
        self.element("humidity_percent")["reported_as"]["semantic_field"] = "relativeHumidity"
        self.assertNotEqual(ga.build(self.source, self.ontology)["measurementsSha256"], before)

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
