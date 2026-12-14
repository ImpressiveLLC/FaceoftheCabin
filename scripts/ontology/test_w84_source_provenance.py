"""W-84: offline contract for using a derived dew point or absolute humidity sample.

The rule here is test support. Nothing in the platform calls it, and it adds no runtime policy: it states what a later
implementation has to prove, and answers "unknown" whenever it cannot. It never returns a last-known value.
"""
import copy
import json
import math
import unittest
from datetime import datetime, timedelta
from pathlib import Path

FIXTURE = Path(__file__).with_name("fixtures") / "w84-source-provenance.json"
INPUTS = {"temperature": ("temperature_celsius", "C"), "humidity": ("humidity_percent", "%")}
DERIVED_UNITS = {"dew_point": "C", "absolute_humidity": "g/m3"}


def observed_at(part):
    """The part's own observation time, or None. A time without a zone is not a time."""
    try:
        when = datetime.fromisoformat(part["observedAt"].replace("Z", "+00:00"))
    except (KeyError, AttributeError, ValueError):
        return None
    return when if when.tzinfo else None


def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def why_unknown(sample, now, window):
    """None when the sample is usable, else the first reason it is not."""
    derived = sample.get("derived") or {}
    inputs = {role: sample.get(role) for role in INPUTS}
    quantity = derived.get("quantity")
    if quantity not in DERIVED_UNITS or not all(inputs.values()):
        return "missing"
    parts = [*inputs.values(), derived]
    if any(inputs[role].get("quantity") != INPUTS[role][0] for role in INPUTS):
        return "source-pair"
    for key in ("site", "hub"):
        if not derived.get(key) or any(part.get(key) != derived[key] for part in parts):
            return "source-pair"
    if derived.get("unit") != DERIVED_UNITS[quantity] or any(
            inputs[role].get("unit") != INPUTS[role][1] for role in INPUTS):
        return "unit"
    if not all(is_number(part.get("value")) for part in parts):
        return "value"
    # The firmware's dew point also needs humidity above zero.
    rh = inputs["humidity"]["value"]
    if not 0 <= rh <= 100 or (quantity == "dew_point" and rh == 0):
        return "value"
    times = [observed_at(part) for part in parts]
    if None in times:
        return "missing-time"
    if any(when > now for when in times):
        return "future"
    if any(now - when > window for when in times):
        return "stale"
    if any(times[-1] < when for when in times[:-1]):
        return "out-of-order"
    proof = derived.get("sourceProof") or {}
    for role in INPUTS:
        used = inputs[role].get("observationId")
        if not used or proof.get(role) != used:
            return "unlinked"
    return None


def changed(control, case):
    sample = copy.deepcopy(control)
    for path, value in case.get("set", {}).items():
        *parents, key = path.split(".")
        node = sample
        for name in parents:
            node = node[name]
        node[key] = value
    for path in case.get("drop", []):
        *parents, key = path.split(".")
        node = sample
        for name in parents:
            node = node.get(name, {})
        node.pop(key, None)
    return sample


class SourceProvenanceContractTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
        cls.now = datetime.fromisoformat(cls.fixture["now"].replace("Z", "+00:00"))
        cls.window = timedelta(minutes=cls.fixture["freshnessMinutes"])

    def why(self, sample):
        return why_unknown(sample, self.now, self.window)

    def test_the_fresh_proven_controls_are_usable(self):
        self.assertEqual(sorted(self.fixture["controls"]), sorted(DERIVED_UNITS))
        for name, control in self.fixture["controls"].items():
            with self.subTest(name):
                self.assertIsNone(self.why(control))

    def test_each_single_fault_is_unknown_for_its_own_reason(self):
        ids = [case["id"] for case in self.fixture["cases"]]
        self.assertEqual(len(ids), len(set(ids)))
        for name, control in self.fixture["controls"].items():
            for case in self.fixture["cases"]:
                with self.subTest(quantity=name, case=case["id"]):
                    sample = changed(control, case)
                    self.assertNotEqual(sample, control)
                    self.assertEqual(self.why(sample), case["reason"])

    def test_zero_humidity_has_no_dew_point_but_has_an_absolute_humidity(self):
        for name, expected in (("dew_point", "value"), ("absolute_humidity", None)):
            with self.subTest(name):
                sample = changed(self.fixture["controls"][name], {"set": {"humidity.value": 0}})
                self.assertEqual(self.why(sample), expected)


if __name__ == "__main__":
    unittest.main()
