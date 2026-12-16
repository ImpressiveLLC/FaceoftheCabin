"""Offline structural validation of one reviewer submission; in memory, synthetic.

Structural success is NOT semantic clearance, a locked submission, an eligibility
decision or an agreement: this module locks nothing, compares nothing, persists
nothing and changes no status. A separate review disposition and reason are still
required before any real access or complete review (plan section 5). The reviewer id
is a claim checked against the assigned reviewer, not authentication. Original
submission bytes are returned untouched. Errors never echo submitted payloads.
"""
from dataclasses import dataclass
import hashlib
import re

from contract import validate
from .blind_packet import VERSION, canonical_bytes, strict_loads
from .delivery_manifest import _HEX32, _HEX64, _pin, verify_delivery_manifest

_REVIEWER = re.compile(r"[A-Za-z0-9._-]{1,64}")
_ENVELOPE = {"format_version", "run_id", "delivery_id", "reviewer_id", "row_count",
             "delivery_manifest_sha256", "submission_sha256"}


@dataclass(frozen=True)
class SubmissionCheck:
    submission_bytes: bytes
    envelope_bytes: bytes
    reviewer_id: str
    targets: tuple


def _sha(raw):
    return hashlib.sha256(raw).hexdigest()


def _reviewer(value):
    if type(value) is not str or not _REVIEWER.fullmatch(value) or value in (".", ".."):
        raise ValueError("reviewer id must be a short plain token")
    return value


def _count(value):
    if type(value) is not int or value < 1:
        raise ValueError("row count must be a positive integer")
    return value


def _opaque(value, label):
    if type(value) is not str or not _HEX32.fullmatch(value):
        raise ValueError(f"{label} must be 32 lowercase hex characters")
    return value


def build_submission_envelope(submission_bytes, *, run_id, delivery_id, reviewer_id, row_count,
                              delivery_manifest_sha256):
    """Canonical envelope bytes (no terminal LF) for exact submission bytes."""
    if type(submission_bytes) is not bytes:
        raise ValueError("submission must be bytes")
    _opaque(run_id, "run ID")
    _opaque(delivery_id, "delivery ID")
    if run_id == delivery_id:
        raise ValueError("run ID and delivery ID must differ")
    if type(delivery_manifest_sha256) is not str or not _HEX64.fullmatch(delivery_manifest_sha256):
        raise ValueError("delivery manifest digest must be lowercase SHA-256")
    return canonical_bytes({
        "format_version": VERSION, "run_id": run_id, "delivery_id": delivery_id,
        "reviewer_id": _reviewer(reviewer_id), "row_count": _count(row_count),
        "delivery_manifest_sha256": delivery_manifest_sha256, "submission_sha256": _sha(submission_bytes)})


def _delivered(packet_files):
    """Trusted projection: opaque id -> delivered card_target (already contract-checked)."""
    cards = {}
    for item in packet_files:
        for raw in item.removesuffix(b"\n").split(b"\n"):
            row = strict_loads(raw)
            cards[row["id"]] = row["card_target"]
    return cards


def verify_submission(envelope_bytes, submission_bytes, delivery_manifest_bytes, packet_files, *,
                      run_id, delivery_id, reviewer_id, row_count, rubric_version,
                      expected_manifest_sha256):
    """Structurally validate one submission against the coordinator's own expectations.

    The run, delivery, reviewer, row count, rubric and the delivery manifest pin all
    come from the coordinator, never from the envelope. Returns a SubmissionCheck or
    raises ValueError without echoing any payload.
    """
    _reviewer(reviewer_id)
    _pin(expected_manifest_sha256)
    _count(row_count)
    if type(envelope_bytes) is not bytes or type(submission_bytes) is not bytes:
        raise ValueError("envelope and submission must be bytes")
    # The delivered files must be exactly what the pinned manifest describes.
    verify_delivery_manifest(delivery_manifest_bytes, packet_files, run_id=run_id, delivery_id=delivery_id,
                             row_count=row_count, rubric_version=rubric_version,
                             expected_manifest_sha256=expected_manifest_sha256)
    cards = _delivered(packet_files)
    if len(cards) != row_count:
        raise ValueError("delivered rows differ from the expected count")
    try:
        envelope = strict_loads(envelope_bytes)
    except Exception:
        raise ValueError("envelope is not strict JSON") from None
    if type(envelope) is not dict or canonical_bytes(envelope) != envelope_bytes:
        raise ValueError("envelope is not canonical bytes")
    if set(envelope) != _ENVELOPE:
        raise ValueError("envelope fields are not the closed set")
    if type(envelope["format_version"]) is not int or envelope["format_version"] != VERSION:
        raise ValueError("unsupported envelope format")
    if (envelope["run_id"] != run_id or envelope["delivery_id"] != delivery_id
            or envelope["reviewer_id"] != reviewer_id):
        raise ValueError("envelope differs from the assigned run, delivery or reviewer")
    if type(envelope["row_count"]) is not int or envelope["row_count"] != row_count:
        raise ValueError("envelope row count differs from the assignment")
    if envelope["delivery_manifest_sha256"] != expected_manifest_sha256:
        raise ValueError("envelope names a different delivery manifest")
    if envelope["submission_sha256"] != _sha(submission_bytes):
        raise ValueError("submission bytes differ from the envelope digest")
    if not submission_bytes or not submission_bytes.endswith(b"\n") or b"\r" in submission_bytes:
        raise ValueError("submission must be nonempty LF-terminated JSONL without CR")
    seen, targets = set(), []
    for raw in submission_bytes[:-1].split(b"\n"):
        try:
            row = strict_loads(raw) if raw else None
        except Exception:
            row = None
        if type(row) is not dict or set(row) != {"id", "target"} or type(row["id"]) is not str:
            raise ValueError("submission row must be exactly id and target")
        if row["id"] not in cards:
            raise ValueError("submission names an id that was not delivered")
        if row["id"] in seen:
            raise ValueError("submission repeats an id")
        seen.add(row["id"])
        try:
            validate(row["target"], card_target=cards[row["id"]])
        except Exception:
            raise ValueError("submission target fails the contract with the delivered card") from None
        targets.append((row["id"], row["target"]))
    if seen != set(cards):
        raise ValueError("submission does not cover every delivered id")
    return SubmissionCheck(submission_bytes, envelope_bytes, reviewer_id, tuple(targets))
