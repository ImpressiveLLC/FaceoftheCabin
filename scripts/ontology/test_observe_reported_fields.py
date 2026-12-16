"""Synthetic fixtures only. Device ids, sources, mappings and the catalog below are invented for these tests."""
import json
import unittest
from datetime import datetime, timezone

import observe_reported_fields as obs

START = datetime(2030, 1, 1, tzinfo=timezone.utc)
END = datetime(2030, 1, 2, tzinfo=timezone.utc)
CATALOG = {"entries": [
    {"id": "MODELED", "status": "enum", "reported_fields": ["alpha"], "field_sources": {}},
    {"id": "EMPTY", "status": "enum", "reported_fields": [], "field_sources": {}},
    {"id": "PLANNED", "status": "ontology_only", "reported_fields": [], "field_sources": {"reason": "seed ontology_only"}},
]}
DEVICES = {
    "dev-modeled": {"type": "MODELED", "source": "src-a"},
    "dev-empty": {"type": "EMPTY", "source": "src-a"},
    "dev-planned": {"type": "PLANNED", "source": "src-a"},
    "dev-stranger": {"type": "NOT_IN_CATALOG", "source": "src-a"},
    "dev-no-source": {"type": "MODELED"},
}
MAPPINGS = {"src-a": {"raw_alpha": "alpha", "raw_beta": "beta"}}


def row(event_id, payload, device="dev-modeled", time="2030-01-01T06:00:00Z", event_type="TELEMETRY"):
    return json.dumps({"eventId": event_id, "time": time, "deviceId": device, "eventType": event_type,
                       "severity": "INFO", "payload": payload})


def run(lines, catalog=CATALOG, max_rows=1000, max_keys=1000):
    return obs.summarize(lines, devices=DEVICES, mappings=MAPPINGS, catalog=catalog,
                         start=START, end=END, max_rows=max_rows, max_keys=max_keys)


class Comparison(unittest.TestCase):
    def one(self, device, payload, catalog=CATALOG):
        [field] = run([row("e1", payload, device)], catalog)["fields"]
        return field

    def test_declared(self):
        self.assertEqual(self.one("dev-modeled", {"raw_alpha": 1})["comparison"], "declared")

    def test_unexpected_mapped_metric(self):
        field = self.one("dev-modeled", {"raw_beta": 2.5})
        self.assertEqual((field["mapped_to"], field["comparison"]), ("beta", "outside_declaration"))

    def test_a_numeric_string_alone_is_not_outside_the_declaration(self):
        self.assertEqual(self.one("dev-modeled", {"raw_beta": "2.5"})["comparison"], "no_json_number")

    def test_only_a_modeled_type_can_yield_outside_the_declaration(self):
        cases = [("dev-empty", CATALOG, "empty_declaration"), ("dev-planned", CATALOG, "ontology_only"),
                 ("dev-stranger", CATALOG, "no_entry"), ("dev-never-listed", CATALOG, "no_entry"),
                 ("dev-modeled", None, "unavailable_catalog")]
        for device, catalog, state in cases:
            with self.subTest(state=state, device=device):
                field = self.one(device, {"raw_beta": 2.5}, catalog)
                self.assertEqual(field["catalog_state"], state)
                self.assertIn(field["comparison"], {"not_comparable", "unmapped"})

    def test_an_empty_declaration_is_unknown_coverage_even_for_a_mapped_field(self):
        self.assertEqual(self.one("dev-empty", {"raw_alpha": 1})["comparison"], "not_comparable")

    def test_a_name_alone_establishes_nothing(self):
        field = self.one("dev-modeled", {"alpha": 1})
        self.assertEqual((field["mapped_to"], field["comparison"]), (None, "unmapped"))

    def test_without_recorded_provenance_the_source_is_unknown_and_no_mapping_applies(self):
        field = self.one("dev-no-source", {"raw_alpha": 1})
        self.assertEqual((field["source"], field["comparison"]), ("unknown", "unmapped"))

    def test_a_mapping_for_the_display_fallback_does_not_apply_to_a_device_with_no_source(self):
        for device in ({"type": "MODELED"}, {"type": "MODELED", "source": None}, {"type": "MODELED", "source": ""}):
            with self.subTest(device=device):
                [field] = obs.summarize([row("e1", {"raw_beta": 2.5}, "d")], devices={"d": device},
                                        mappings={"unknown": {"raw_beta": "beta"}, "": {"raw_beta": "beta"}, None: {"raw_beta": "beta"}},
                                        catalog=CATALOG, start=START, end=END, max_rows=10, max_keys=10)["fields"]
                self.assertEqual((field["source"], field["mapped_to"], field["comparison"]), ("unknown", None, "unmapped"))

    def test_ontology_only_comes_from_the_entry_status_not_from_provenance_text(self):
        for sources in ({}, {"reason": "worded differently"}, {"reason": None}):
            with self.subTest(sources=sources):
                catalog = {"entries": [{"id": "PLANNED", "status": "ontology_only", "reported_fields": [], "field_sources": sources}]}
                self.assertEqual(obs.catalog_state(catalog, "PLANNED")[0], "ontology_only")
        catalog = {"entries": [{"id": "E", "status": "enum", "reported_fields": [], "field_sources": {"reason": "seed ontology_only"}}]}
        self.assertEqual(obs.catalog_state(catalog, "E")[0], "empty_declaration")

    def test_units_stay_unknown(self):
        self.assertEqual(self.one("dev-modeled", {"raw_alpha": 1})["unit"], "unknown")


class Counting(unittest.TestCase):
    def test_value_kinds_are_counted_separately(self):
        values = [3, 2.5, "3", "-2.5", "1e-5", "open", True, None, {"a": 1}, [1]]
        result = run([row(f"e{i}", {"k": v}) for i, v in enumerate(values)])
        self.assertEqual(result["fields"][0]["kinds"], {
            "json_number": 2, "numeric_string": 2, "nonfinite_token": 0, "other_string": 2, "boolean": 1, "null": 1, "object_or_array": 2})

    def test_no_minimum_or_maximum_is_reported(self):
        [field] = run([row("e1", {"k": 1}), row("e2", {"k": 99})])["fields"]
        self.assertFalse({"min", "max"} & set(field))

    def test_a_repeated_event_id_is_counted_once(self):
        line = row("same", {"k": 1})
        result = run([line, line])
        self.assertEqual(result["excluded"]["duplicate"], 1)
        self.assertEqual(result["fields"][0]["kinds"]["json_number"], 1)

    def test_one_event_id_with_two_contents_is_incomplete(self):
        lines = [row("same", {"k": 1}), row("same", {"k": 2})]
        for ordered in (lines, lines[::-1]):
            self.assertEqual(run(ordered), {"status": "INCOMPLETE", "reason": "conflicting_duplicate"})

    def test_the_window_includes_its_start_and_excludes_its_end(self):
        result = run([row("e1", {"k": 1}, time="2029-12-31T23:59:59Z"), row("e2", {"k": 1}, time="2030-01-01T00:00:00Z"),
                      row("e3", {"k": 1}, time="2030-01-02T00:00:00Z")])
        self.assertEqual(result["excluded"]["outside_window"], 2)
        self.assertEqual(result["fields"][0]["kinds"]["json_number"], 1)

    def test_first_and_last_do_not_depend_on_input_order(self):
        lines = [row("e1", {"k": 1}, time="2030-01-01T09:00:00Z"), row("e2", {"k": 1}, time="2030-01-01T03:00:00.123456789Z"),
                 row("e3", {"k": 1}, time="2030-01-01T06:00:00Z")]
        forward, backward = run(lines), run(lines[::-1])
        self.assertEqual(forward, backward)
        self.assertEqual(forward["fields"][0]["first"], "2030-01-01T03:00:00.123456+00:00")
        self.assertEqual(forward["fields"][0]["last"], "2030-01-01T09:00:00+00:00")

    def test_fields_are_kept_per_stable_device_id(self):
        result = run([row("e1", {"k": 1}, "dev-modeled"), row("e2", {"k": 1}, "dev-empty")])
        self.assertEqual([(f["deviceId"], f["key"]) for f in result["fields"]], [("dev-empty", "k"), ("dev-modeled", "k")])

    def test_other_event_types_are_excluded(self):
        result = run([row("e1", {"k": 1}, event_type="ALERT")])
        self.assertEqual((result["excluded"]["not_telemetry"], result["fields"]), (1, []))

    def test_malformed_rows_are_counted_and_contribute_nothing(self):
        good = json.loads(row("e1", {"k": 1}))
        bad = ["{", "[]", "null", '{"eventId":"x"}',
               json.dumps({**good, "eventId": None}), json.dumps({**good, "time": "noon"}),
               json.dumps({**good, "time": "2030-01-01T06:00:00"}), json.dumps({**good, "deviceId": ""}),
               json.dumps({**good, "payload": [1]}), ]
        result = run(bad)
        self.assertEqual((result["excluded"]["malformed"], result["fields"]), (len(bad), []))


class Numbers(unittest.TestCase):
    def raw(self, event_id, number):
        return row(event_id, {"k": "@"}).replace('"@"', number)

    def test_a_number_that_is_not_finite_is_incomplete_wherever_it_sits(self):
        for text in ("1e400", "-1e400", "NaN", "Infinity", "-Infinity", "[1, 1e400]", '{"deep": [{"x": 1e400}]}'):
            with self.subTest(text=text):
                self.assertEqual(run([row("ok", {"k": 1}), self.raw("e1", text)]),
                                 {"status": "INCOMPLETE", "reason": "nonfinite_number"})

    def test_one_event_id_with_two_overflowing_numbers_is_incomplete(self):
        self.assertEqual(run([self.raw("same", "1e400"), self.raw("same", "1e401")])["status"], "INCOMPLETE")

    def test_numbers_that_round_to_the_same_float_are_still_different_contents(self):
        lines = [self.raw("same", "0.1"), self.raw("same", "0.1000000000000000000001")]
        self.assertEqual(run(lines), {"status": "INCOMPLETE", "reason": "conflicting_duplicate"})

    def test_a_decimal_is_counted_as_a_json_number_and_repeats_as_a_duplicate(self):
        result = run([self.raw("same", "2.5"), self.raw("same", "2.5")])
        self.assertEqual(result["excluded"]["duplicate"], 1)
        self.assertEqual(result["fields"][0]["kinds"]["json_number"], 1)


class ExporterOutput(unittest.TestCase):
    """Lines as TelemetryExportService.parseLine and writeJson emitted them for synthetic archive input (run at 2e706b04)."""

    def line(self, device='"dev-modeled"', payload='{}', fraction=""):
        return ('{"eventId":"e","time":"2030-01-01T06:00:00' + fraction + 'Z","deviceId":' + device +
                ',"eventType":"TELEMETRY","severity":"INFO","payload":' + payload + '}')

    def test_an_overflowed_number_arrives_as_a_quoted_token_and_gets_its_own_kind(self):
        for token in ("Infinity", "-Infinity", "NaN"):
            with self.subTest(token=token):
                [field] = run([self.line(payload='{"raw_beta":"%s"}' % token)])["fields"]
                self.assertEqual(field["kinds"]["nonfinite_token"], 1)
                self.assertEqual(sum(field["kinds"].values()), 1)
                self.assertEqual(field["comparison"], "no_json_number")

    def test_text_that_only_resembles_the_token_stays_a_string(self):
        for text in ("infinity", " NaN", "Infinity W"):
            with self.subTest(text=text):
                [field] = run([self.line(payload=json.dumps({"k": text}))])["fields"]
                self.assertEqual(field["kinds"]["other_string"], 1)

    def test_a_null_device_id_is_its_own_exclusion(self):
        result = run([self.line(device="null", payload='{"k":1}')])
        self.assertEqual((result["excluded"]["no_device_id"], result["excluded"]["malformed"], result["fields"]), (1, 0, []))

    def test_a_null_payload_is_its_own_exclusion(self):
        result = run([self.line(payload="null")])
        self.assertEqual((result["excluded"]["null_payload"], result["excluded"]["malformed"], result["fields"]), (1, 0, []))

    def test_each_fraction_width_the_exporter_emits_parses(self):
        for fraction, micros in (("", 0), (".500", 500000), (".123456", 123456), (".123456789", 123456)):
            with self.subTest(fraction=fraction):
                [field] = run([self.line(payload='{"k":1}', fraction=fraction)])["fields"]
                self.assertEqual(datetime.fromisoformat(field["first"]).microsecond, micros)


class Caps(unittest.TestCase):
    def test_at_the_row_cap_the_result_is_complete(self):
        self.assertEqual(run([row("e1", {"k": 1}), row("e2", {"k": 1})], max_rows=2)["status"], "COMPLETE")

    def test_over_the_row_cap_there_are_no_totals(self):
        lines = [row(f"e{i}", {"k": 1}) for i in range(3)]
        self.assertEqual(run(lines, max_rows=2), {"status": "INCOMPLETE", "reason": "row_cap"})

    def test_the_row_cap_stops_reading(self):
        def endless():
            i = 0
            while True:
                i += 1
                self.assertLess(i, 10)
                yield "not json"
        self.assertEqual(run(endless(), max_rows=3)["reason"], "row_cap")

    def test_at_the_key_cap_the_result_is_complete(self):
        self.assertEqual(run([row("e1", {"a": 1, "b": 1}), row("e2", {"a": 1})], max_keys=2)["status"], "COMPLETE")

    def test_over_the_key_cap_there_are_no_totals(self):
        self.assertEqual(run([row("e1", {"a": 1, "b": 1, "c": 1})], max_keys=2), {"status": "INCOMPLETE", "reason": "key_cap"})

    def test_the_key_cap_counts_device_and_key_pairs(self):
        lines = [row("e1", {"a": 1}, "dev-modeled"), row("e2", {"a": 1}, "dev-empty")]
        self.assertEqual(run(lines, max_keys=1)["reason"], "key_cap")

    def test_the_window_must_be_bounded_and_aware(self):
        for start, end in [(END, START), (START, START), (START.replace(tzinfo=None), END)]:
            with self.assertRaises((ValueError, TypeError)):
                obs.summarize([], devices={}, mappings={}, catalog=None, start=start, end=end, max_rows=1, max_keys=1)


class Boundaries(unittest.TestCase):
    def test_the_module_cannot_reach_a_host_database_network_or_file(self):
        with open(obs.__file__, encoding="utf-8") as handle:
            source = handle.read()
        imported = {line.split()[1] for line in source.splitlines() if line.startswith(("import ", "from "))}
        self.assertEqual(imported, {"hashlib", "json", "math", "re", "datetime", "decimal"})
        self.assertNotIn("open(", source)


if __name__ == "__main__":
    unittest.main()
