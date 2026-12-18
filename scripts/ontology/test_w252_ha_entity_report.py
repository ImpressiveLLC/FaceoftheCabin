"""W-252 / D27: HA report metadata stays outside measurement and workflow vocabularies."""
import unittest

import yaml

import generate_attention_profiles as ga


class HaEntityReportTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.elements = yaml.load(ga.lf_text(ga.ONTOLOGY), Loader=ga.OntologyLoader)["elements"]

    def element(self, name):
        matches = [e for e in self.elements if e["id"] == name]
        self.assertEqual(len(matches), 1, name)
        return matches[0]

    def test_source_and_internal_binding(self):
        report = self.element("ha_entity_report_time")
        self.assertEqual(report["entity_type"], "owl:DatatypeProperty")
        self.assertEqual(report["source"], "Home Assistant REST state.last_reported")
        self.assertEqual(report["rendering"]["technical"], "DeviceStatus.haLastReportedAt()")
        self.assertEqual(report["constraint"]["format"], "date-time")
        self.assertTrue(report["primitive"])
        self.assertEqual(report["data_class"], "raw")

    def test_separate_from_health_measurement_and_workflow(self):
        report = self.element("ha_entity_report_time")
        for target in ("device_checkin_status", "environmental_measurement_service"):
            self.element(target)
            self.assertEqual([r["cardinality"] for r in report["relationships"]
                              if r["target"] == target and r["type"] == "distinct_from"], ["N:N"])
        for key in ("reported_as", "normal_range", "trigger_source", "action_kind", "requires_capability",
                    "applies_to_capability", "applies_to_device_type"):
            self.assertNotIn(key, report)
        self.assertFalse(any(r["type"] in {"controls", "triggers", "notifies"} for r in report["relationships"]))
