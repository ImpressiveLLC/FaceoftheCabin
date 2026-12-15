"""Synthetic S4 coordinator-side protected run record; in-memory only.

Derived from a Packet's own protected record, frozen mapping and packet bytes, plus
the coordinator's independent inputs. Hashes only: no source IDs, text, crosswalk or
targets. The record carries no hash of itself; its SHA-256 must be pinned separately
by the coordinator. It writes no file, delivers nothing and grants no eligibility.
Status stays BUILT_NOT_DELIVERED. Never give these bytes to a recipient.
"""
from dataclasses import dataclass
import hashlib
import re

from .blind_packet import VERSION, Packet, canonical_bytes, strict_loads
from .delivery_manifest import (_HEX32, _HEX64, _assignment, _pin, build_delivery_manifest,
                                verify_delivery_manifest)

STATUS = "BUILT_NOT_DELIVERED"
_TOKEN = re.compile(r"[A-Za-z0-9._-]{1,64}")
_FIELDS = {"format_version", "run_id", "recipient_id", "status", "cohort_sha256", "metadata_sha256",
           "mapping_sha256", "protected_record_sha256", "row_count", "packet_files", "delivery_id",
           "delivery_manifest_sha256", "source_blob_sha256", "schema_revision", "rubric_version",
           "tool_revision"}


@dataclass(frozen=True)
class RunRecord:
    record_bytes: bytes
    delivery_manifest_bytes: bytes


def _sha(raw):
    return hashlib.sha256(raw).hexdigest()


def _token(value, label):
    if type(value) is not str or not _TOKEN.fullmatch(value) or value in (".", ".."):
        raise ValueError(f"{label} must be a short plain token")
    return value


def _blobs(value):
    if type(value) is not list or not value:
        raise ValueError("a nonempty list of source blob SHA-256 digests is required")
    if any(type(item) is not str or not _HEX64.fullmatch(item) for item in value):
        raise ValueError("source blob digests must be lowercase SHA-256")
    if value != sorted(set(value)):
        raise ValueError("source blob digests must be sorted and unique")
    return list(value)


_PROTECTED = {"version", "recipient_id", "cohort_sha256", "metadata_sha256", "run_id", "status",
              "source_commitments", "metadata", "family_map", "crosswalk", "mapping_sha256",
              "packet_bytes_sha256"}
_MAPPING = {"version", "recipient_id", "cohort_sha256", "metadata_sha256", "run_id", "entries"}
_ENTRY = {"source_id", "row_sha256", "opaque_id", "family", "source_revision"}


def _check_consistency(protected, mapping):
    """Recompute every protected commitment and link from the frozen mapping's entries.

    Uses the same canonical formulas as blind_packet.build_packet. Source targets are
    not reconstructable here and are not needed: each row commitment is taken from
    the entries and bound to the cohort hash.
    """
    if set(protected) != _PROTECTED or set(mapping) != _MAPPING:
        raise ValueError("protected record or mapping fields are not the closed set")
    for value in (protected["version"], mapping["version"]):
        if type(value) is not int or value != VERSION:
            raise ValueError("unsupported protected record version")
    entries = mapping["entries"]
    if type(entries) is not list or not entries:
        raise ValueError("mapping has no entries")
    seen_source, seen_opaque = set(), set()
    for entry in entries:
        if type(entry) is not dict or set(entry) != _ENTRY:
            raise ValueError("invalid crosswalk fields")
        if (type(entry["source_id"]) is not str or not entry["source_id"].strip()
                or entry["source_id"] in seen_source):
            raise ValueError("invalid or duplicate source ID")
        if type(entry["opaque_id"]) is not str or not _HEX32.fullmatch(entry["opaque_id"]) \
                or entry["opaque_id"] in seen_opaque:
            raise ValueError("invalid or duplicate opaque ID")
        if type(entry["row_sha256"]) is not str or not _HEX64.fullmatch(entry["row_sha256"]):
            raise ValueError("invalid row commitment")
        seen_source.add(entry["source_id"])
        seen_opaque.add(entry["opaque_id"])
    if protected["crosswalk"] != entries:
        raise ValueError("protected crosswalk differs from the frozen mapping")
    commitments = sorted(({"source_id": e["source_id"], "row_sha256": e["row_sha256"]} for e in entries),
                         key=lambda item: item["source_id"])
    if protected["source_commitments"] != commitments:
        raise ValueError("source commitments differ from the frozen mapping")
    if protected["cohort_sha256"] != _sha(canonical_bytes({"version": VERSION, "rows": commitments})):
        raise ValueError("cohort commitment does not recompute")
    metadata = protected["metadata"]
    if (type(metadata) is not list or [m.get("source_id") if type(m) is dict else None for m in metadata]
            != [item["source_id"] for item in commitments]):
        raise ValueError("metadata rows differ from the cohort")
    family_map = protected["family_map"]
    if type(family_map) is not dict:
        raise ValueError("family map must be an object")
    owners = {}
    for family, ids in family_map.items():
        if type(ids) is not list or not ids:
            raise ValueError("invalid family binding")
        for source_id in ids:
            if source_id in owners:
                raise ValueError("duplicate family source ID")
            owners[source_id] = family
    if set(owners) != seen_source:
        raise ValueError("family map must cover exactly the cohort")
    by_source = {e["source_id"]: e for e in entries}
    for item in metadata:
        fields = item.get("metadata")
        entry = by_source[item["source_id"]]
        if (type(fields) is not dict or fields.get("group") != entry["family"]
                or owners[item["source_id"]] != entry["family"]
                or type(fields.get("provenance")) is not dict
                or fields["provenance"].get("revision") != entry["source_revision"]):
            raise ValueError("metadata or family binding differs from the frozen mapping")
    expected = _sha(canonical_bytes({"version": VERSION, "rows": metadata, "family_map": family_map}))
    if protected["metadata_sha256"] != expected:
        raise ValueError("metadata commitment does not recompute")


def _checked_packet(packet):
    """Cross-check the Packet's three byte strings; return (protected, mapping)."""
    if type(packet) is not Packet:
        raise ValueError("a Packet is required")
    for raw in (packet.packet_bytes, packet.protected_bytes, packet.frozen_mapping):
        if type(raw) is not bytes:
            raise ValueError("packet fields must be bytes")
    protected = strict_loads(packet.protected_bytes)
    mapping = strict_loads(packet.frozen_mapping)
    if type(protected) is not dict or type(mapping) is not dict:
        raise ValueError("protected record and mapping must be objects")
    if protected.get("status") != STATUS:
        raise ValueError("only BUILT_NOT_DELIVERED may be recorded")
    if (protected.get("mapping_sha256") != _sha(packet.frozen_mapping)
            or protected.get("packet_bytes_sha256") != _sha(packet.packet_bytes)):
        raise ValueError("packet bytes or mapping differ from the protected record")
    for key in ("run_id", "recipient_id", "cohort_sha256", "metadata_sha256"):
        if mapping.get(key) != protected.get(key):
            raise ValueError("mapping differs from the protected record")
    if type(protected["run_id"]) is not str or not _HEX32.fullmatch(protected["run_id"]):
        raise ValueError("invalid run ID")
    _check_consistency(protected, mapping)
    ids = [entry["opaque_id"] for entry in mapping["entries"]]
    rows = packet.packet_bytes.removesuffix(b"\n").split(b"\n")
    if [strict_loads(row).get("id") for row in rows] != ids:
        raise ValueError("packet rows differ from the mapping")
    return protected, mapping


def build_run_record(packet, *, delivery_id, source_blob_sha256s, schema_revision,
                     rubric_version, tool_revision):
    protected, mapping = _checked_packet(packet)
    _assignment(protected["run_id"], delivery_id, rubric_version)
    blobs = _blobs(source_blob_sha256s)
    manifest = build_delivery_manifest([packet.packet_bytes], run_id=protected["run_id"],
                                       delivery_id=delivery_id, rubric_version=rubric_version)
    record = {
        "format_version": VERSION, "run_id": protected["run_id"], "recipient_id": protected["recipient_id"],
        "status": STATUS, "cohort_sha256": protected["cohort_sha256"],
        "metadata_sha256": protected["metadata_sha256"], "mapping_sha256": protected["mapping_sha256"],
        "protected_record_sha256": _sha(packet.protected_bytes), "row_count": len(mapping["entries"]),
        "packet_files": [{"name": "packet-0001.jsonl", "sha256": _sha(packet.packet_bytes)}],
        "delivery_id": delivery_id, "delivery_manifest_sha256": _sha(manifest),
        "source_blob_sha256": blobs, "schema_revision": _token(schema_revision, "schema revision"),
        "rubric_version": rubric_version, "tool_revision": _token(tool_revision, "tool revision")}
    return RunRecord(canonical_bytes(record), manifest)


def verify_run_record(record_bytes, packet, delivery_manifest_bytes, *, expected_record_sha256,
                      expected_recipient_id, delivery_id, source_blob_sha256s, schema_revision,
                      rubric_version, tool_revision):
    """Verify against the coordinator's independent pin and expectations; return the record.

    The record is rebuilt from the Packet and the expected inputs and must match
    byte for byte; the pin ties it to the original build, so a stale or substituted
    record fails even when it is internally consistent.
    """
    _pin(expected_record_sha256)
    if type(expected_recipient_id) is not str or not expected_recipient_id.strip():
        raise ValueError("expected recipient ID required")
    if type(record_bytes) is not bytes or type(delivery_manifest_bytes) is not bytes:
        raise ValueError("record and manifest must be bytes")
    if _sha(record_bytes) != expected_record_sha256:
        raise ValueError("record differs from the trusted pin")
    value = strict_loads(record_bytes)
    if canonical_bytes(value) != record_bytes or type(value) is not dict or set(value) != _FIELDS:
        raise ValueError("record is not the closed canonical field set")
    if value["recipient_id"] != expected_recipient_id:
        raise ValueError("record belongs to a different recipient")
    rebuilt = build_run_record(packet, delivery_id=delivery_id, source_blob_sha256s=source_blob_sha256s,
                               schema_revision=schema_revision, rubric_version=rubric_version,
                               tool_revision=tool_revision)
    if rebuilt.record_bytes != record_bytes or rebuilt.delivery_manifest_bytes != delivery_manifest_bytes:
        raise ValueError("record or manifest differs from the independent rebuild")
    verify_delivery_manifest(delivery_manifest_bytes, [packet.packet_bytes], run_id=value["run_id"],
                             delivery_id=delivery_id, row_count=value["row_count"],
                             rubric_version=rubric_version,
                             expected_manifest_sha256=value["delivery_manifest_sha256"])
    return value
