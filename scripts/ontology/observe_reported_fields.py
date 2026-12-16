#!/usr/bin/env python3
"""W-164 proof: compare the fields that telemetry rows actually carry with the fields a catalog declares.

Measure only, on synthetic input. There is no command line, no database, no network and no file discovery: a caller
passes lines, a device table and a catalog. Lines have the shape TelemetryExportService.writeJson emits: eventId, time,
deviceId, eventType, severity, payload.

Nothing is inferred from a name. A device's type and source, and the meaning of a raw payload key, come only from the
device table and mapping the caller supplies; otherwise they are unknown or unmapped. Units are always unknown, because
a row does not carry one. An empty reported_fields list means unknown coverage, not "reports nothing".

If a cap is hit, a number is not finite, or one eventId arrives with two different contents, the result is INCOMPLETE and
carries no counts. On exporter output this has limits: the exporter keeps the first row per eventId and rounds decimals
to a double, so a conflict upstream of it is not visible here. Malformed lines are counted and count toward the row cap. Blank lines are skipped and not counted.
"""
import hashlib
import json
import math
import re
from datetime import datetime
from decimal import Decimal

KINDS = ("json_number", "numeric_string", "nonfinite_token", "other_string", "boolean", "null", "object_or_array")
# The exporter reads a number too large for a double as infinite and writes it back as one of these strings. A device
# could also have sent the word itself, so the value is counted apart and claimed as neither a number nor plain text.
_NONFINITE_TOKENS = frozenset({"Infinity", "-Infinity", "NaN"})
# The same textual test CabinEventService applies to decide that a value looks numeric.
_NUMERIC_TEXT = re.compile(r"-?[0-9]+\.?[0-9]*")
_FRACTION = re.compile(r"(\.\d{6})\d+")


def catalog_state(catalog, type_id):
    """Return (state, declared field names). Only the state 'modeled' has a declaration to compare against."""
    if catalog is None:
        return "unavailable_catalog", frozenset()
    for entry in catalog["entries"]:
        if type_id is not None and entry["id"] == type_id:
            if entry["status"] == "ontology_only":
                return "ontology_only", frozenset()
            declared = frozenset(entry["reported_fields"])
            return ("modeled", declared) if declared else ("empty_declaration", frozenset())
    return "no_entry", frozenset()


def kind_of(value):
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, (int, Decimal)):
        return "json_number"
    if isinstance(value, str):
        if value in _NONFINITE_TOKENS:
            return "nonfinite_token"
        return "numeric_string" if _NUMERIC_TEXT.fullmatch(value) else "other_string"
    return "object_or_array"


class _NonFinite(Exception):
    pass


def _reject_constant(name):
    raise _NonFinite(name)


def _finite_decimal(text):
    # Kept as Decimal so two numbers that would round to one float stay two different contents.
    if not math.isfinite(float(text)):
        raise _NonFinite(text)
    return Decimal(text)


def _canonical(value):
    if isinstance(value, dict):
        return ("object", tuple((k, _canonical(value[k])) for k in sorted(value)))
    if isinstance(value, list):
        return ("array", tuple(_canonical(v) for v in value))
    return (type(value).__name__, str(value))


def _parse(line):
    try:
        row = json.loads(line, parse_constant=_reject_constant, parse_float=_finite_decimal)
        when = datetime.fromisoformat(_FRACTION.sub(r"\1", row["time"]).replace("Z", "+00:00"))
        ok = (when.tzinfo is not None
              and isinstance(row["eventId"], str) and row["eventId"]
              and (row["deviceId"] is None or isinstance(row["deviceId"], str) and row["deviceId"])
              and isinstance(row["eventType"], str) and (row["payload"] is None or isinstance(row["payload"], dict)))
        return (row, when) if ok else None
    except (ValueError, TypeError, KeyError, AttributeError):
        return None


def _incomplete(reason):
    return {"status": "INCOMPLETE", "reason": reason}


def summarize(lines, *, devices, mappings, catalog, start, end, max_rows, max_keys):
    """devices: deviceId -> {"type": ..., "source": ...}. mappings: source -> {raw key: declared field name}."""
    if start.tzinfo is None or end.tzinfo is None or not start < end:
        raise ValueError("the window needs timezone-aware start < end")
    if max_rows < 1 or max_keys < 1:
        raise ValueError("caps must be positive")
    rows_read = 0
    excluded = {"malformed": 0, "not_telemetry": 0, "outside_window": 0, "duplicate": 0, "no_device_id": 0, "null_payload": 0}
    seen = {}
    fields = {}
    for line in lines:
        if not line.strip():
            continue
        rows_read += 1
        if rows_read > max_rows:
            return _incomplete("row_cap")
        try:
            parsed = _parse(line)
        except _NonFinite:
            return _incomplete("nonfinite_number")
        if parsed is None:
            excluded["malformed"] += 1
            continue
        row, when = parsed
        if row["eventType"] != "TELEMETRY":
            excluded["not_telemetry"] += 1
            continue
        if not start <= when < end:
            excluded["outside_window"] += 1
            continue
        digest = hashlib.sha256(repr(_canonical(row)).encode()).digest()
        first_digest = seen.setdefault(row["eventId"], digest)
        if first_digest is not digest:
            if first_digest != digest:
                return _incomplete("conflicting_duplicate")
            excluded["duplicate"] += 1
            continue
        if row["deviceId"] is None:
            excluded["no_device_id"] += 1
            continue
        if row["payload"] is None:
            excluded["null_payload"] += 1
            continue
        for key, value in row["payload"].items():
            slot = fields.get((row["deviceId"], key))
            if slot is None:
                if len(fields) >= max_keys:
                    return _incomplete("key_cap")
                slot = fields[(row["deviceId"], key)] = {"kinds": dict.fromkeys(KINDS, 0), "first": when, "last": when}
            slot["kinds"][kind_of(value)] += 1
            slot["first"] = min(slot["first"], when)
            slot["last"] = max(slot["last"], when)

    out = []
    for (device_id, key), slot in sorted(fields.items()):
        device = devices.get(device_id, {})
        recorded = device.get("source")
        source = recorded or "unknown"  # display only: a missing source never selects a mapping
        state, declared = catalog_state(catalog, device.get("type"))
        mapped_to = mappings.get(recorded, {}).get(key) if recorded else None
        if mapped_to is None:
            comparison = "unmapped"
        elif state != "modeled":
            comparison = "not_comparable"
        elif mapped_to in declared:
            comparison = "declared"
        elif slot["kinds"]["json_number"]:
            comparison = "outside_declaration"
        else:
            comparison = "no_json_number"
        out.append({
            "deviceId": device_id, "key": key, "source": source, "unit": "unknown", "catalog_state": state,
            "mapped_to": mapped_to, "comparison": comparison, "kinds": slot["kinds"],
            "first": slot["first"].isoformat(), "last": slot["last"].isoformat(),
        })
    return {"status": "COMPLETE", "rows_read": rows_read, "excluded": excluded, "fields": out}
