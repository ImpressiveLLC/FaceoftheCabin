import copy
import unittest

import yaml

import generate_attention_profiles as ga

KIDDE_RH = "ha-cabin-sensor-living-room-kidde-co-temp-and-humidity-cabin-upstairs-humidity"
KIDDE_CO2 = "ha-cabin-sensor-living-room-kidde-co-temp-and-humidity-cabin-upstairs-co2-level"
BOX3_CO2 = "ha-cabin-sensor-box-3-sen66-co2"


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

    def test_only_the_ruled_tiles_are_bound(self):
        # The kitchen humidity binding is ruled (#244 7289203449). The kitchen temperature binding is W-222 P3b-1,
        # provisional on Nate's answer to Q1 and Cowork's ruling; widen this list only with a ruling.
        profiles = ga.build(self.source, self.ontology)["profiles"]
        self.assertEqual(
            {pid: p["bindings"] for pid, p in profiles.items() if p["bindings"]},
            {
                "indoor-rh": ["z2m-temp_kitchen", KIDDE_RH],
                "ambient-local": ["z2m-temp_kitchen"],
                "co2-ventilation": [KIDDE_CO2, BOX3_CO2],
            },
        )
        # Only the Home Assistant ids carry the unproven-freshness flag; the native Zigbee id does not.
        self.assertEqual(profiles["indoor-rh"]["unprovenBindings"], [KIDDE_RH])
        self.assertEqual(profiles["ambient-local"]["unprovenBindings"], [])

    def test_a_home_assistant_id_needs_the_unproven_flag(self):
        self.profile("indoor-rh")["bindings"] = [{"id": "ha-cabin-sensor-humidity"}]
        self.assert_refused("freshness: unproven only")
        self.profile("indoor-rh")["bindings"] = [{"id": "ha-cabin-sensor-humidity", "freshness": "fresh"}]
        self.assert_refused("freshness: unproven only")
        self.profile("indoor-rh")["bindings"] = [{"id": "ha-cabin-sensor-humidity", "freshness": "unproven"}]
        profiles = ga.build(self.source, self.ontology)["profiles"]
        self.assertEqual(profiles["indoor-rh"]["unprovenBindings"], ["ha-cabin-sensor-humidity"])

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
