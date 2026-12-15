"""Synthetic S4 recipient delivery manifest; in-memory only.

Builds and verifies the minimal manifest a recipient receives. It writes no file,
publishes nothing and grants no access. The protected run manifest, crosswalk,
source commitments and eligibility records are NOT part of it and stay separate.
The coordinator supplies the expected run ID, delivery ID, row count and rubric
version from its own record; none is read from the manifest being verified.
"""
import hashlib
import re

from contract import request_content
from .blind_packet import VERSION, canonical_bytes, strict_loads

PROJECTION_FIELDS = ["id", "text", "card_target"]
_HEX32 = re.compile(r"[0-9a-f]{32}")
_HEX64 = re.compile(r"[0-9a-f]{64}")
_RUBRIC = re.compile(r"[A-Za-z0-9._-]{1,64}")
_FIELDS = {"format_version", "run_id", "delivery_id", "row_count", "files",
           "projection_fields", "rubric_version"}


def _file_name(index):
    return f"packet-{index:04d}.jsonl"


def _opaque(value, label):
    if type(value) is not str or not _HEX32.fullmatch(value):
        raise ValueError(f"{label} must be 32 lowercase hex characters")
    return value


def _rubric(value):
    if type(value) is not str or not _RUBRIC.fullmatch(value) or value in (".", ".."):
        raise ValueError("rubric version must be a short plain token")
    return value


def _assignment(run_id, delivery_id, rubric_version):
    """One validator for the coordinator's assignment, used by build and verify."""
    _opaque(run_id, "run ID")
    _opaque(delivery_id, "delivery ID")
    if run_id == delivery_id:
        raise ValueError("run ID and delivery ID must differ")
    _rubric(rubric_version)


def _pin(value):
    if type(value) is not str or not _HEX64.fullmatch(value):
        raise ValueError("trusted manifest SHA-256 pin required")
    return value


def _count(value):
    if type(value) is not int or value < 1:
        raise ValueError("row count must be a positive integer")
    return value


def _packet_rows(packet_files, seen):
    """Check exact projection rows in one file; return its row count."""
    if type(packet_files) is not bytes or not packet_files:
        raise ValueError("packet file must be nonempty bytes")
    if not packet_files.endswith(b"\n") or b"\r" in packet_files:
        raise ValueError("packet file must be LF-terminated JSONL without CR")
    lines = packet_files[:-1].split(b"\n")
    for raw in lines:
        row = strict_loads(raw) if raw else None
        if (type(row) is not dict or set(row) != set(PROJECTION_FIELDS)
                or canonical_bytes(row) != raw):
            raise ValueError("packet row must be exactly canonical id, text and card_target")
        _opaque(row["id"], "row id")
        if type(row["text"]) is not str or not (row["card_target"] is None or type(row["card_target"]) is dict):
            raise ValueError("packet row has wrong field types")
        try:
            request_content(row["text"], row["card_target"])
        except Exception:
            # Do not echo the row or the schema error: either may carry sensitive text.
            raise ValueError("packet row fails the request contract") from None
        if row["id"] in seen:
            raise ValueError("duplicate row id")
        seen.add(row["id"])
    return len(lines)


def _inspect_files(packet_files):
    if type(packet_files) is not list or not packet_files:
        raise ValueError("a nonempty list of packet files is required")
    seen, total = set(), 0
    for item in packet_files:
        total += _packet_rows(item, seen)
    return total


def build_delivery_manifest(packet_files, *, run_id, delivery_id, rubric_version):
    """Canonical manifest bytes (no terminal LF) derived from the exact packet bytes."""
    _assignment(run_id, delivery_id, rubric_version)
    total = _inspect_files(packet_files)
    return canonical_bytes({
        "format_version": VERSION, "run_id": run_id, "delivery_id": delivery_id,
        "row_count": total,
        "files": [{"name": _file_name(n), "sha256": hashlib.sha256(item).hexdigest()}
                  for n, item in enumerate(packet_files, 1)],
        "projection_fields": list(PROJECTION_FIELDS), "rubric_version": rubric_version})


def verify_delivery_manifest(manifest_bytes, packet_files, *, run_id, delivery_id,
                             row_count, rubric_version, expected_manifest_sha256):
    """Verify manifest and packet bytes against the coordinator's expected assignment.

    ``expected_manifest_sha256`` is the SHA-256 of the canonical manifest bytes taken
    from the coordinator's own independent build record, never from the delivery. The
    digests inside the manifest only show internal consistency; this pin is what ties
    the bytes to the assigned build. Returns the parsed manifest, or raises ValueError.
    """
    _assignment(run_id, delivery_id, rubric_version)
    _count(row_count)
    _pin(expected_manifest_sha256)
    if type(manifest_bytes) is not bytes:
        raise ValueError("manifest must be bytes")
    if hashlib.sha256(manifest_bytes).hexdigest() != expected_manifest_sha256:
        raise ValueError("manifest differs from the trusted pin")
    value = strict_loads(manifest_bytes)
    if canonical_bytes(value) != manifest_bytes:
        raise ValueError("manifest is not canonical bytes")
    if type(value) is not dict or set(value) != _FIELDS:
        raise ValueError("manifest fields are not the closed set")
    if type(value["format_version"]) is not int or value["format_version"] != VERSION:
        raise ValueError("unsupported manifest format")
    if (_opaque(value["run_id"], "run ID") != run_id
            or _opaque(value["delivery_id"], "delivery ID") != delivery_id
            or _rubric(value["rubric_version"]) != rubric_version):
        raise ValueError("manifest differs from expected assignment")
    if _count(value["row_count"]) != row_count:
        raise ValueError("manifest row count differs from expected assignment")
    if value["projection_fields"] != PROJECTION_FIELDS:
        raise ValueError("projection field list differs")
    listed = value["files"]
    if type(listed) is not list or not listed or type(packet_files) is not list \
            or len(listed) != len(packet_files):
        raise ValueError("file count differs from manifest")
    for number, (entry, item) in enumerate(zip(listed, packet_files), 1):
        if type(entry) is not dict or set(entry) != {"name", "sha256"}:
            raise ValueError("file entry fields are not the closed set")
        if entry["name"] != _file_name(number):
            raise ValueError("file names must be the numbered sequence")
        if type(entry["sha256"]) is not str or not _HEX64.fullmatch(entry["sha256"]):
            raise ValueError("file digest must be lowercase SHA-256")
        if type(item) is not bytes or hashlib.sha256(item).hexdigest() != entry["sha256"]:
            raise ValueError("packet bytes differ from manifest digest")
    if _inspect_files(packet_files) != row_count:
        raise ValueError("packet rows differ from expected row count")
    return value
