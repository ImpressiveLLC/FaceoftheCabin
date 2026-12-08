"""Offline contract for a discovery proposal and its claims (W-222, use cases B and C).

Pure: no file is written, nothing is looked up, and no runtime code calls this. It says what a backend apply
step and a claim review would have to refuse. It does not show that the backend refuses any of it today.
"""
import json
from pathlib import Path

from jsonschema import Draft7Validator
from referencing import Registry, Resource

from generate_catalog import canonical_hash

SCHEMAS = Path(__file__).resolve().parents[2] / "docs" / "ontology" / "schema"
HASH_NAMES = ("catalogHash", "ontologyProvenanceHash", "attentionProfileSourceSha256")
PRECONDITION_INPUTS = ("lifecycle", "name", "type", "capabilities", "location", "enabled", "overriddenFields")
# DeviceDiscoveryController.applyNew/applyReplace and the DeviceRegistry calls behind them.
FIELDS_BY_MODE = {"new": {"name", "enabled"}, "replace": {"name", "type", "capabilities", "location"}}
LIFECYCLE_BY_MODE = {"new": {"CANDIDATE", "AVAILABLE"}, "replace": {"AVAILABLE", "ASSIGNED"}}
SUGGESTION = {"name": "suggestedName", "type": "suggestedType", "capabilities": "suggestedCapabilities"}
# Index measurements that have no exposure period.
INSTANTANEOUS_INDEXES = {"voc_index", "nox_index"}


def _load(name):
    return json.loads((SCHEMAS / name).read_text(encoding="utf-8"))


def _validator(name):
    registry = Registry()
    for other in ("device-reporting-relationship.schema.json", "location.schema.json"):
        schema = _load(other)
        registry = registry.with_resource(schema["$id"], Resource.from_contents(schema))
    return Draft7Validator(_load(name), registry=registry)


CLAIM_SCHEMA = _validator("interpretation-claim.schema.json")
PROPOSAL_SCHEMA = _validator("discovery-proposal.schema.json")


def precondition_digest(device):
    """v1 digest, or None when any input is unknown. An empty list is known; a missing or null value is not."""
    if any(device.get(key) is None for key in PRECONDITION_INPUTS):
        return None
    value = {key: device[key] for key in PRECONDITION_INPUTS}
    value["capabilities"] = sorted(value["capabilities"])
    value["overriddenFields"] = sorted(value["overriddenFields"])
    return canonical_hash({"version": "v1", **value})


def check_claim(claim, device, match, pair):
    """(status, reason). status is reviewable, unproven or rejected; none of them means applied."""
    source = claim.get("source")
    if not isinstance(source, dict) or not source.get("url"):
        return "rejected", "uncited"
    if claim.get("kind") not in CLAIM_SCHEMA.schema["properties"]["kind"]["enum"]:
        return "rejected", "unknown-kind"
    if not CLAIM_SCHEMA.is_valid(claim):
        return "rejected", "malformed"
    if source["url"] not in {s.get("url") for s in match.get("sources") or []}:
        return "rejected", "source-not-in-match"

    kind, unit, window = claim["kind"], claim.get("unit"), claim.get("averagingWindow")
    if claim["proposedUse"] == "alert_limit" and kind != "alert_policy":
        reason = "sensor-range-as-alert-limit" if kind == "sensor_operating_range" else "not-an-alert-policy"
        return "rejected", reason
    if kind == "relative_index" and unit is not None:
        return "rejected", "relative-index-with-physical-unit"
    if kind != "relative_index" and not unit:
        return "rejected", "missing-unit"
    instantaneous = kind == "relative_index" and claim["measurementType"] in INSTANTANEOUS_INDEXES
    if window and window["kind"] == "not_applicable" and not instantaneous:
        return "rejected", "averaging-window-required"
    if window is None and kind != "sensor_operating_range":
        return "rejected", "missing-averaging-window"

    setting, models = claim["applicability"]["setting"], claim["applicability"]["models"]
    if device.get("setting") is not None and setting != device["setting"]:
        return "rejected", "wrong-applicability"
    if models and device.get("model") is not None and device["model"] not in models:
        return "rejected", "wrong-applicability"
    if device.get("setting") is None or (models and device.get("model") is None):
        return "unproven", "applicability-unknown"

    if (claim["measurementType"], claim["element"]) != (pair["measurementType"], pair["element"]):
        return "unproven", "unsupported-pair"
    if kind != "relative_index" and unit != pair["unit"]:
        return "rejected", "wrong-unit"
    return "reviewable", None


def _conflicts(claims):
    """Indexes of claims that say different limits about the same thing."""
    seen = {}
    for index, claim in claims:
        key = json.dumps([claim["kind"], claim["measurementType"], claim["element"],
                          claim["applicability"]["setting"], claim.get("averagingWindow")], sort_keys=True)
        seen.setdefault(key, []).append((index, json.dumps([claim.get("unit"), claim.get("limits")], sort_keys=True)))
    return {index for group in seen.values() if len({value for _, value in group}) > 1 for index, _ in group}


def check_proposal(envelope, run, device, current_hashes, pair):
    """The decision a reviewer or apply step would reach. The same inputs always give the same answer."""
    def reject(reason):
        return {"decision": "rejected", "reason": reason, "descriptorChanges": {}, "preservedOverrides": [],
                "claims": []}

    if not PROPOSAL_SCHEMA.is_valid(envelope):
        return reject("malformed")
    if run is None or run.get("runId") != envelope["runId"]:
        return reject("unknown-run")
    if not run.get("deviceId") == envelope["deviceId"] == device.get("deviceId"):
        return reject("run-of-another-device")
    if envelope["matchIndex"] >= len(run["matches"]):
        return reject("unknown-match")
    match = run["matches"][envelope["matchIndex"]]

    for name in HASH_NAMES:
        if not current_hashes.get(name):
            return reject(f"unknown-{name}")
        if current_hashes[name] != envelope["hashes"][name]:
            return reject(f"changed-{name}")
    digest = precondition_digest(device)
    if digest is None:
        return reject("unknown-precondition")
    if digest != envelope["configurationPrecondition"]["sha256"]:
        return reject("changed-configuration")

    mode, selected = envelope["mode"], envelope["selectedFields"]
    if device["lifecycle"] not in LIFECYCLE_BY_MODE[mode]:
        return reject("mode-not-allowed-for-lifecycle")
    if set(selected) - FIELDS_BY_MODE[mode]:
        return reject("field-not-allowed-for-mode")
    for field, value in selected.items():
        if field == "enabled":  # a person's choice, not a lookup claim
            continue
        offered = match.get(SUGGESTION.get(field, ""))
        same = sorted(value) == sorted(offered or []) if field == "capabilities" else value == offered
        if not same:
            return reject("value-not-in-match")

    kept = sorted(set(selected) & set(device["overriddenFields"]))
    results = [dict(zip(("status", "reason"), check_claim(c, device, match, pair))) for c in envelope["claims"]]
    usable = [(i, envelope["claims"][i]) for i, r in enumerate(results) if r["status"] != "rejected"]
    for index in _conflicts(usable):
        results[index] = {"status": "unproven", "reason": "conflicting-claims"}
    return {
        "decision": "accepted",
        "reason": None,
        "descriptorChanges": {f: v for f, v in selected.items() if f not in kept},
        "preservedOverrides": kept,
        "claims": [{**r, "applyDestination": None} for r in results],
    }
