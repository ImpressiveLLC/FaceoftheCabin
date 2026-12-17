"""W-115 / D17: structural place edges and lineage, independent of inventory and decision text."""
import copy
import json
import unittest

import yaml

import generate_attention_profiles as ga


EDGES = (
    ("device_room", "hub_location", "located_in", "N:1"),
    ("hub_location", "device_room", "consumed_by", "1:N"),
)


class PlaceLineageTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.elements = yaml.load(ga.lf_text(ga.ONTOLOGY), Loader=ga.OntologyLoader)["elements"]

    def element(self, name):
        matches = [e for e in self.elements if e["id"] == name]
        self.assertEqual(len(matches), 1, name)
        return matches[0]

    def check_edges(self, graph):
        for source, target, kind, cardinality in EDGES:
            edges = [(r.get("type"), r.get("cardinality")) for r in graph[source] if r.get("target") == target]
            self.assertEqual(edges, [(kind, cardinality)], f"{source} -> {target}")

    def test_room_and_site(self):
        self.check_edges({source: self.element(source)["relationships"] for source, *_ in EDGES})

    def test_broken_edges_are_rejected_in_either_direction(self):
        for source, target, _, cardinality in EDGES:
            for change in ("missing", "duplicate", "target", "type", "cardinality"):
                with self.subTest(source=source, change=change):
                    graph = {s: copy.deepcopy(self.element(s)["relationships"]) for s, *_ in EDGES}
                    edge = next(r for r in graph[source] if r["target"] == target)
                    if change == "missing":
                        graph[source].remove(edge)
                    elif change == "duplicate":
                        graph[source].append(edge)
                    elif change == "cardinality":
                        edge[change] = cardinality[::-1]
                    else:
                        edge[change] = "wrong"
                    with self.assertRaisesRegex(AssertionError, f"{source} -> {target}"):
                        self.check_edges(graph)

    def test_d6_reporting_location_is_a_reference_to_an_object_with_a_string_id(self):
        reporting = json.loads(ga.REPORTING_SCHEMA.read_text(encoding="utf-8"))
        self.assertEqual(reporting["properties"]["location"]["$ref"], "./location.schema.json")
        location = json.loads(ga.REPORTING_SCHEMA.with_name("location.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(location["type"], "object")
        self.assertIn("location_id", location["required"])
        self.assertEqual(location["properties"]["location_id"]["type"], "string")

    def test_knowledge_node_is_composite_at_class_level(self):
        node = self.element("knowledge_node")
        self.assertEqual(node["data_class"], "composite")
        self.assertIs(node["primitive"], False)

    def check_product(self, element):
        if element.get("data_class") == "product":
            self.assertIs(element.get("primitive"), False, element.get("id"))

    def test_product_is_nonprimitive_when_declared(self):
        # Product may describe curated rows without any class being exclusively product.
        for element in self.elements:
            self.check_product(element)
        self.check_product({"data_class": "product", "primitive": False})
        with self.assertRaises(AssertionError):
            self.check_product({"data_class": "product", "primitive": True})
