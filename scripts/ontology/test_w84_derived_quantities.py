"""W-84: dew point and absolute humidity stay derived from two inputs, and stay out of reporting until enrolled.

Both are candidate definitions. Enrolling one means changing this test on purpose, together with the D7 vocabulary,
the discovery mapping and the freshness proof the ontology notes ask for.
"""
import copy
import json
import unittest

import yaml

import generate_attention_profiles as ga

DERIVED = ("dew_point", "absolute_humidity")
INPUTS = {"temperature_celsius", "humidity_percent"}


def edge_problems(elements):
    """The derives_from edges of each derived quantity are exactly the two inputs, and both exist."""
    problems = []
    for name in DERIVED:
        element = elements.get(name)
        if element is None:
            problems.append(f"{name}: missing")
            continue
        if element.get("data_class") != "derived":
            problems.append(f"{name}: not marked derived")
        targets = sorted(r["target"] for r in element.get("relationships", []) if r.get("type") == "derives_from")
        if targets != sorted(INPUTS):
            problems.append(f"{name}: derives_from {targets}")
        problems += [f"{name}: input {t} does not exist" for t in targets if t not in elements]
    return problems


def exposure_problems(elements, profiles, measurement_types):
    """Every way the ontology files could put a candidate quantity into active reporting."""
    problems = []
    for name in DERIVED:
        element = elements[name]
        if element.get("lifecycle_status") != "candidate":
            problems.append(f"{name}: no longer a candidate")
        if "reported_as" in element:
            problems.append(f"{name}: has reported_as")
        if name in measurement_types:
            problems.append(f"{name}: in the D7 vocabulary")
        problems += [f"{name}: profile {pid} binds it" for pid, p in profiles.items() if p.get("element") == name]
    for element_id, element in elements.items():
        stated = element.get("reported_as") or {}
        claimed = {stated.get("measurement_type"), ga.normalized_field(stated.get("semantic_field") or "")}
        for name in DERIVED:
            if claimed & {name, ga.normalized_field(name)}:
                problems.append(f"{element_id}: reports as {name}")
    return problems


def walk(node):
    if isinstance(node, dict):
        yield node
    for child in node.values() if isinstance(node, dict) else node if isinstance(node, list) else []:
        yield from walk(child)


def rules_for(catalog, device_class):
    """What the device catalog returns for a Home Assistant sensor of exactly this device_class."""
    return {n["returns"] for n in walk(catalog)
            if "returns" in n and n.get("input", {}).get("attributes", {}).get("device_class") == device_class}


class DerivedQuantityContractTest(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.ontology = yaml.load(ga.lf_text(ga.ONTOLOGY), Loader=ga.OntologyLoader)
        cls.source = yaml.safe_load(ga.lf_text(ga.SOURCE))
        schema = json.loads(ga.REPORTING_SCHEMA.read_text(encoding="utf-8"))
        cls.measurement_types = set(schema["properties"]["measurement_type"]["enum"])

    def setUp(self):
        self.elements = {e["id"]: copy.deepcopy(e) for e in self.ontology["elements"]}
        self.profiles = copy.deepcopy(self.source["profiles"])
        if isinstance(self.profiles, list):
            self.profiles = {p["id"]: p for p in self.profiles}

    def exposure(self, measurement_types=None):
        return exposure_problems(self.elements, self.profiles, measurement_types or self.measurement_types)

    def test_both_derive_from_temperature_and_humidity(self):
        self.assertEqual(edge_problems(self.elements), [])

    def test_neither_is_in_active_reporting(self):
        self.assertEqual(self.exposure(), [])

    def test_a_broken_source_edge_is_found(self):
        edges = self.elements["dew_point"]["relationships"]
        for change in (
            lambda rows: [r for r in rows if r["target"] != "humidity_percent"],
            lambda rows: [{**r, "target": "temperature_fahrenheit"} if r["target"] == "temperature_celsius" else r
                          for r in rows],
            lambda rows: rows + [{"target": "co2_ppm", "type": "derives_from"}],
        ):
            self.elements["dew_point"]["relationships"] = change(copy.deepcopy(edges))
            self.assertTrue(edge_problems(self.elements))

    def test_an_input_that_no_longer_exists_is_found(self):
        del self.elements["humidity_percent"]
        self.assertIn("absolute_humidity: input humidity_percent does not exist", edge_problems(self.elements))

    def test_each_way_into_reporting_is_found(self):
        self.elements["dew_point"]["reported_as"] = {
            "measurement_type": "temperature", "semantic_field": "temperature", "unit": "C"}
        self.assertIn("dew_point: has reported_as", self.exposure())
        self.setUp()
        self.elements["humidity_percent"]["reported_as"]["semantic_field"] = "absolute_humidity"
        self.assertIn("humidity_percent: reports as absolute_humidity", self.exposure())
        self.setUp()
        self.assertIn("dew_point: in the D7 vocabulary", self.exposure(self.measurement_types | {"dew_point"}))
        next(iter(self.profiles.values()))["element"] = "dew_point"
        self.assertTrue(any(p.startswith("dew_point: profile ") for p in self.exposure()))
        self.setUp()
        del self.elements["absolute_humidity"]["lifecycle_status"]
        self.assertIn("absolute_humidity: no longer a candidate", self.exposure())

    def test_absolute_humidity_is_not_typed_as_an_ambient_sensor(self):
        catalog = json.loads(ga.CATALOG.read_text(encoding="utf-8"))
        self.assertEqual(rules_for(catalog, "absolute_humidity"), {"HOME_ASSISTANT_ENTITY"})
        for node in walk(catalog):
            if node.get("id") == "ha-19-absolute-humidity":
                node["returns"] = "HUMIDITY_SENSOR"
        self.assertNotEqual(rules_for(catalog, "absolute_humidity"), {"HOME_ASSISTANT_ENTITY"})


if __name__ == "__main__":
    unittest.main()
