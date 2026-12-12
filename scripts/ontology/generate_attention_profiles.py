"""Generate the UI's meaning-band data (W-177) from docs/ontology/attention-profiles.yaml.

    python scripts/ontology/generate_attention_profiles.py          write the JSON
    python scripts/ontology/generate_attention_profiles.py --check  fail if the committed JSON differs

Every profile is checked against docs/ontology.yaml before anything is written.
W-229: physical reported_as rows require a nonblank unit. For a dimensionless
D7 index, declare quantity_kind: relative_index beside reported_as and write
unit: null inside it. This records the quantity only, without approving a pair.
"""
import hashlib
import json
import math
import re
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "docs" / "ontology" / "attention-profiles.yaml"
ONTOLOGY = ROOT / "docs" / "ontology.yaml"
OUTPUT = ROOT / "cabin-orchestration-platform" / "ui" / "src" / "attentionProfiles.json"
REPORTING_SCHEMA = ROOT / "docs" / "ontology" / "schema" / "device-reporting-relationship.schema.json"

STATES = {"normal", "watch", "alert"}
NUMBER = r"-?\d+(?:\.\d+)?(?:/\d+)?"
INTERVAL = re.compile(rf"^([\[(])\s*(-inf|{NUMBER})\s*,\s*(inf|{NUMBER})\s*([\])])$")


class ProfileError(ValueError):
    pass


class OntologyLoader(yaml.SafeLoader):
    """Reject ambiguous declarations before YAML overwrites keys or defaults a blank to null."""

    def construct_mapping(self, node, deep=False):
        mapping = super().construct_mapping(node, deep)
        if len(mapping) != len(node.value):
            raise ProfileError(f"duplicate ontology key near line {node.start_mark.line + 1}")
        for key, value in node.value:
            if key.value == "unit" and value.value == "":
                raise ProfileError(f"blank unit at line {key.start_mark.line + 1}")
        return mapping


def number(text):
    if text in ("inf", "-inf"):
        return None
    if "/" in text:
        top, bottom = text.split("/")
        return float(top) / float(bottom)
    value = float(text)
    return int(value) if value.is_integer() else value


def interval(text):
    match = INTERVAL.match(str(text).strip())
    if not match:
        raise ProfileError(f"not an interval: {text!r}")
    left, low, high, right = match.groups()
    out = {"min": number(low), "minInclusive": left == "[", "max": number(high), "maxInclusive": right == "]"}
    if (out["min"] is None and out["minInclusive"]) or (out["max"] is None and out["maxInclusive"]):
        raise ProfileError(f"an unbounded end cannot be inclusive: {text!r}")
    if out["min"] is not None and out["max"] is not None and out["min"] >= out["max"]:
        raise ProfileError(f"empty interval: {text!r}")
    return out


def check_ontology_range(band, text, where):
    """The band must share the boundary the ontology states: '< x', '>= x', '> x' or 'a-b'."""
    text = str(text).strip()
    one = re.match(rf"^(<|>=|>)\s*({NUMBER})$", text)
    span = re.match(rf"^({NUMBER})\s*[–-]\s*({NUMBER})$", text)
    if one:
        operator, value = one.group(1), number(one.group(2))
        ok = {
            "<": band["max"] == value and not band["maxInclusive"],
            ">=": band["min"] == value and band["minInclusive"],
            ">": band["min"] == value and not band["minInclusive"],
        }[operator]
    elif span:
        low, high = number(span.group(1)), number(span.group(2))
        # Whole-percent spans such as battery "10-19" stop one below the next band's start.
        ok = band["min"] == low and (band["max"] == high or (band["max"] == high + 1 and not band["maxInclusive"]))
    else:
        raise ProfileError(f"{where}: ontology range {text!r} is not understood")
    if not ok:
        raise ProfileError(f"{where}: band does not match the ontology range {text!r}")


def check_tiling(profile_id, domain, bands):
    """A complete profile covers its domain with no gap and no overlap."""
    start = domain or {"min": None, "minInclusive": False, "max": None, "maxInclusive": False}
    first, last = bands[0], bands[-1]
    if (first["min"], first["minInclusive"]) != (start["min"], start["minInclusive"]):
        raise ProfileError(f"{profile_id}: the first band does not start where the domain starts")
    if (last["max"], last["maxInclusive"]) != (start["max"], start["maxInclusive"]):
        raise ProfileError(f"{profile_id}: the last band does not end where the domain ends")
    for left, right in zip(bands, bands[1:]):
        if left["max"] is None or left["max"] != right["min"] or left["maxInclusive"] == right["minInclusive"]:
            raise ProfileError(f"{profile_id}: gap or overlap between {left['label']!r} and {right['label']!r}")


def build_measurements(elements, profiles):
    """The ontology rows that say how a quantity is reported (W-229). Only rows that say so appear."""
    known = json.loads(REPORTING_SCHEMA.read_text(encoding="utf-8"))["properties"]["measurement_type"]["enum"]
    index, claimed = {}, set()
    for element_id, element in sorted(elements.items()):
        relative = "quantity_kind" in element
        if relative and element["quantity_kind"] != "relative_index":
            raise ProfileError(f"{element_id}: unknown quantity_kind {element['quantity_kind']!r}")
        if not relative and "reported_as" not in element:
            continue
        stated = element.get("reported_as")
        keys = ("measurement_type", "semantic_field", "unit")
        if not isinstance(stated, dict) or set(stated) != set(keys) or not all(
                isinstance(stated[k], str) and stated[k].strip() for k in keys[:2]):
            raise ProfileError(f"{element_id}: reported_as needs exactly {', '.join(keys)}")
        measurement, field, unit = (stated[k] for k in keys)
        if measurement not in known:
            raise ProfileError(f"{element_id}: unknown measurement type {measurement!r}")
        # Same D7 enum and index convention as check_discovery_proposal.INDEX_MEASUREMENTS.
        if relative != measurement.endswith("_index"):
            raise ProfileError(f"{element_id}: relative_index must correspond to a D7 index")
        if relative:
            # D7MeasurementTypes.toMeasurementType accepts snake_case and camelCase payload keys.
            if re.sub(r"(?=[A-Z])", "_", field).lower() != measurement:
                raise ProfileError(f"{element_id}: semantic_field does not match {measurement}")
            if unit is not None:
                raise ProfileError(f"{element_id}: relative_index requires unit: null")
        elif not isinstance(unit, str) or not unit.strip():
            raise ProfileError(f"{element_id}: reported_as requires a nonblank unit")
        for key in ("measurement_type", "semantic_field"):
            if (key, stated[key]) in claimed:
                raise ProfileError(f"{element_id}: {key} {stated[key]!r} is already claimed by another element")
            claimed.add((key, stated[key]))
        for pid, profile in profiles.items():
            if profile["element"] == element_id and profile["unit"] != unit:
                raise ProfileError(f"{element_id}: unit {unit!r} disagrees with profile {pid}")
        index[element_id] = {"measurementType": measurement, "semanticField": field, "unit": unit}
    return index


def index_sha256(index):
    """Hash of the index alone, so an unrelated ontology edit does not change it."""
    canonical = json.dumps(index, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def build(source, ontology):
    elements = {}
    for element in ontology["elements"]:
        if element["id"] in elements:
            raise ProfileError(f"{element['id']}: declared twice")
        elements[element["id"]] = element
    profiles = {}
    for raw in source["profiles"]:
        pid = raw["id"]
        if pid in profiles:
            raise ProfileError(f"{pid}: declared twice")
        if not isinstance(raw.get("version"), int) or raw["version"] < 1:
            raise ProfileError(f"{pid}: version must be a positive integer")
        element = raw.get("element")
        if element is None and not raw.get("feeder"):
            raise ProfileError(f"{pid}: needs an ontology element or a feeder")
        if element is not None and element not in elements:
            raise ProfileError(f"{pid}: ontology element {element!r} does not exist")
        for key in ("unit", "selected", "sources", "note", "bands"):
            if not raw.get(key):
                raise ProfileError(f"{pid}: {key} is required")
        domain = interval(raw["domain"]) if raw.get("domain") else None
        bands = []
        for item in raw["bands"]:
            if item["state"] not in STATES:
                raise ProfileError(f"{pid}: unknown state {item['state']!r}")
            direction = item.get("direction")
            if direction not in (None, "low", "high") or (item["state"] == "normal") != (direction is None):
                raise ProfileError(f"{pid}: Watch and Alert take a direction, Normal does not")
            band = {"state": item["state"], "direction": direction, "label": item["label"], **interval(item["range"])}
            key = item.get("ontology_range")
            if key:
                stated = (elements.get(element, {}).get("normal_range") or {}).get(key)
                if stated is None:
                    raise ProfileError(f"{pid}: {element} has no normal_range {key!r}")
                check_ontology_range(band, stated, f"{pid}/{key}")
            bands.append(band)
        bands.sort(key=lambda b: -math.inf if b["min"] is None else b["min"])
        coverage = raw.get("coverage")
        if coverage == "complete":
            check_tiling(pid, domain, bands)
        elif coverage != "partial" or any(b["state"] == "normal" for b in bands):
            raise ProfileError(f"{pid}: coverage is complete, or partial with no Normal band")
        # The freeze alert the ontology states is a safety trigger: a temperature profile may not narrow it.
        if element == "temperature_celsius":
            limit = float(re.search(NUMBER, elements[element]["normal_range"]["freeze_risk"]).group())
            low = bands[0]
            if not (low["state"] == "alert" and low["min"] is None and low["max"] is not None and low["max"] >= limit):
                raise ProfileError(f"{pid}: the freeze alert below {limit} C must not be weakened")
        bindings = raw.get("bindings") or []
        for device in bindings:
            # A native Zigbee row's report time is a real report; other sources do not carry one yet.
            if not str(device).startswith("z2m-"):
                raise ProfileError(f"{pid}: binding {device!r} is not a native Zigbee device id")
            if any(device in p["bindings"] and p["element"] == element for p in profiles.values()):
                raise ProfileError(f"{pid}: {device} already has a profile for {element}")
        profiles[pid] = {
            "version": raw["version"], "element": element, "feeder": raw.get("feeder"), "unit": raw["unit"],
            "domain": domain, "selected": raw["selected"], "sources": raw["sources"], "note": raw["note"],
            "bands": bands, "bindings": bindings,
        }
    measurements = build_measurements(elements, profiles)
    return {
        "generatedBy": "scripts/ontology/generate_attention_profiles.py",
        "source": "docs/ontology/attention-profiles.yaml",
        "profiles": profiles,
        "measurements": measurements,
        "measurementsSha256": index_sha256(measurements),
    }


def lf_text(path):
    return Path(path).read_bytes().replace(b"\r\n", b"\n").decode("utf-8")


def render(data, source_text):
    data = {**data, "sourceSha256": hashlib.sha256(source_text.encode("utf-8")).hexdigest()}
    return json.dumps(data, indent=2, ensure_ascii=False) + "\n"


def generate(source_path=SOURCE, ontology_path=ONTOLOGY):
    source_text = lf_text(source_path)
    ontology = yaml.load(lf_text(ontology_path), Loader=OntologyLoader)
    return render(build(yaml.safe_load(source_text), ontology), source_text)


def main(argv):
    try:
        text = generate()
    except ProfileError as error:
        print(f"attention profiles FAILED: {error}")
        return 1
    if "--check" in argv:
        if not OUTPUT.exists() or lf_text(OUTPUT) != text:
            print("attention profiles FAILED: run python scripts/ontology/generate_attention_profiles.py and commit")
            return 1
    else:
        OUTPUT.write_bytes(text.encode("utf-8"))
    print(f"attention profiles OK: {len(json.loads(text)['profiles'])} profiles")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
