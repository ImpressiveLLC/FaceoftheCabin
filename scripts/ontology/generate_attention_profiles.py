"""Generate the UI's meaning-band data (W-177) from docs/ontology/attention-profiles.yaml.

    python scripts/ontology/generate_attention_profiles.py          write the JSON
    python scripts/ontology/generate_attention_profiles.py --check  fail if the committed JSON differs

Every profile is checked against docs/ontology.yaml before anything is written.
W-229: physical reported_as rows require a nonblank unit. For a dimensionless
D7 index, declare quantity_kind: relative_index beside reported_as and write
unit: null inside it. A single device type must report that exact field for
that quantity alone. Shared fields need separate review. This grants no approval.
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
CATALOG = ROOT / "docs" / "ontology" / "device-catalog.json"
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
            # PyYAML also constructs None for an empty value or an invalid tag such as !!null ppm.
            if (key.value == "unit" and value.tag == "tag:yaml.org,2002:null"
                    and value.value not in ("null", "Null", "NULL", "~")):
                raise ProfileError(f"invalid null unit at line {value.start_mark.line + 1}")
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


def normalized_field(field):
    """Use the D7 camelCase-to-snake_case identity when detecting collisions."""
    return re.sub(r"(?=[A-Z])", "_", field).lower()


def check_index_evidence(elements, element_id, measurement, field):
    """Require one direct reports edge and corroborate its endpoints and field in the device catalog."""
    quantity = elements[element_id]
    applies = quantity.get("applies_to_device_type")
    if (quantity.get("entity_type") != "owl:DatatypeProperty" or field != measurement
            or not isinstance(applies, list) or len(applies) != 1 or not isinstance(applies[0], str)):
        raise ProfileError(f"{element_id}: index needs one device type and its exact D7 field")

    reporters = []
    for key, row in elements.items():
        if row.get("entity_type") != "owl:Class":
            continue
        relationships = row.get("relationships", [])
        if not isinstance(relationships, list) or not all(isinstance(r, dict) for r in relationships):
            raise ProfileError(f"{key}: invalid device relationships")
        targets = [r.get("target") for r in relationships if r.get("type") == "reports"]
        types = row.get("applies_to_device_type")
        if element_id in targets or (isinstance(types, list) and applies[0] in types):
            reporters.append((key, row, targets))
    if len(reporters) != 1:
        raise ProfileError(f"{element_id}: expected one unambiguous index reporter")
    reporter_id, reporter, targets = reporters[0]
    if (targets != [element_id] or reporter.get("applies_to_device_type") != applies
            or reporter.get("reported_fields") != [field]):
        raise ProfileError(f"{element_id}: device type must report only this quantity and field")

    # Catalog fields come from DeviceType.java. A shared field cannot identify the quantity.
    entries = json.loads(CATALOG.read_text(encoding="utf-8"))["entries"]
    matching = [e for e in entries if e["id"] == applies[0]]
    # All applicable properties name the type. Only reports edges establish reporting exclusivity.
    if (len(matching) != 1 or matching[0]["status"] != "enum"
            or matching[0]["reported_fields"] != [field]
            or not {reporter_id, element_id}.issubset(matching[0]["triggers_naming_type"])):
        raise ProfileError(f"{element_id}: index identity not corroborated by device catalog")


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
            check_index_evidence(elements, element_id, measurement, field)
            if unit is not None:
                raise ProfileError(f"{element_id}: relative_index requires unit: null")
        elif not isinstance(unit, str) or not unit.strip():
            raise ProfileError(f"{element_id}: reported_as requires a nonblank unit")
        for key, identity in (("measurement_type", measurement), ("semantic_field", normalized_field(field))):
            if (key, identity) in claimed:
                raise ProfileError(f"{element_id}: {key} {stated[key]!r} is already claimed by another element")
            claimed.add((key, identity))
        for pid, profile in profiles.items():
            if profile["element"] == element_id and profile["unit"] != unit:
                raise ProfileError(f"{element_id}: unit {unit!r} disagrees with profile {pid}")
        # Checked last, so a mapping that is wrong in its own right is still reported as that. A row with no
        # lifecycle_status predates the field and is accepted.
        if element.get("lifecycle_status") == "candidate":
            raise ProfileError(f"{element_id}: a candidate element cannot state a reporting mapping")
        index[element_id] = {"measurementType": measurement, "semanticField": field, "unit": unit}
    return index


def index_sha256(index):
    """Hash of the index alone, so an unrelated ontology edit does not change it."""
    canonical = json.dumps(index, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def direction_labels(raw):
    """The approved card wording for a state and direction: Normal has none, Watch and Alert have exactly low and high."""
    if not isinstance(raw, dict) or set(raw) != {"normal", "watch", "alert"}:
        raise ProfileError("direction_labels: needs exactly normal, watch and alert")
    for key in ("normal",):
        if not isinstance(raw[key], str) or not raw[key].strip():
            raise ProfileError(f"direction_labels.{key}: needs non-empty text")
    for key in ("watch", "alert"):
        if not isinstance(raw[key], dict) or set(raw[key]) != {"low", "high"} or not all(isinstance(v, str) and v.strip() for v in raw[key].values()):
            raise ProfileError(f"direction_labels.{key}: needs non-empty text for exactly low and high")
    labels = {"normal": raw["normal"], "watch": {"low": raw["watch"]["low"], "high": raw["watch"]["high"]},
              "alert": {"low": raw["alert"]["low"], "high": raw["alert"]["high"]}}
    names = [labels["normal"], *labels["watch"].values(), *labels["alert"].values()]
    if len(set(names)) != len(names):
        raise ProfileError("direction_labels: every wording must be different, or two severities look the same")
    return labels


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
    labels = direction_labels(source.get("direction_labels"))
    return {
        "generatedBy": "scripts/ontology/generate_attention_profiles.py",
        "source": "docs/ontology/attention-profiles.yaml",
        "directionLabels": labels,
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
