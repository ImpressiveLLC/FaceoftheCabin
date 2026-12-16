"""Submission lock history for one run and its two assigned deliveries. In memory, synthetic.

The history is canonical JSONL. Line one fixes the run and both assignments; every later line locks one delivery's
submission by digest and names the digest of the line before it. A lock is taken only from raw bytes that pass
submission_check.verify_submission against the assignment in line one. The history holds digests, never submitted
ids or targets.

"Append-only" is relative to the head digest the caller pins: this module persists nothing and cannot detect a
history that was discarded together with its pin. DELIVERED records that two assignments were opened; it is not
evidence that anything was handed to anyone. Nothing here compares submissions, judges them or grants disclosure.
"""
import hashlib

from .blind_packet import VERSION, canonical_bytes, strict_loads
from .delivery_manifest import _HEX32, _HEX64, _rubric
from .submission_check import _count, _reviewer, verify_submission

DELIVERED = "DELIVERED"
SUBMISSION_INCOMPLETE = "SUBMISSION_INCOMPLETE"
SUBMISSIONS_LOCKED = "SUBMISSIONS_LOCKED"

_GENESIS = {"format_version", "kind", "run_id", "assignments"}
_ASSIGNMENT = {"delivery_id", "reviewer_id", "row_count", "rubric_version", "manifest_sha256"}
_LOCK = {"format_version", "kind", "run_id", "delivery_id", "reviewer_id", "manifest_sha256",
         "envelope_sha256", "submission_sha256", "supersedes", "prev"}


def _sha(raw):
    return hashlib.sha256(raw).hexdigest()


def _hex(value, pattern):
    return type(value) is str and pattern.fullmatch(value) is not None


def _genesis(run_id, assignments):
    if not _hex(run_id, _HEX32):
        raise ValueError("run ID must be 32 lowercase hex characters")
    if type(assignments) not in (list, tuple) or len(assignments) != 2:
        raise ValueError("exactly two assignments are required")
    for item in assignments:
        if type(item) is not dict or set(item) != _ASSIGNMENT:
            raise ValueError("assignment fields are not the closed set")
        if not _hex(item["delivery_id"], _HEX32) or item["delivery_id"] == run_id:
            raise ValueError("delivery ID must be 32 lowercase hex characters and differ from the run ID")
        if not _hex(item["manifest_sha256"], _HEX64):
            raise ValueError("assignment needs a pinned manifest digest")
        _reviewer(item["reviewer_id"])
        _count(item["row_count"])
        _rubric(item["rubric_version"])
    first, second = sorted(assignments, key=lambda a: a["delivery_id"])
    if first["delivery_id"] == second["delivery_id"]:
        raise ValueError("the two assignments must be different deliveries")
    if first["reviewer_id"].casefold() == second["reviewer_id"].casefold():
        raise ValueError("the two assignments must name different reviewers")
    if (first["row_count"], first["rubric_version"]) != (second["row_count"], second["rubric_version"]):
        raise ValueError("the two assignments must share row count and rubric version")
    return {"format_version": VERSION, "kind": "open", "run_id": run_id, "assignments": [first, second]}


def open_history(*, run_id, assignments):
    """Canonical history bytes holding only the run and its two assignments."""
    return canonical_bytes(_genesis(run_id, assignments)) + b"\n"


def _replay(history, expected_head_sha256):
    """Return (assignments by delivery id, current lock line digest by delivery id, last line digest)."""
    if type(history) is not bytes or type(expected_head_sha256) is not str or _sha(history) != expected_head_sha256:
        raise ValueError("history does not match the pinned head")
    if not history.endswith(b"\n"):
        raise ValueError("history is truncated")
    lines = history[:-1].split(b"\n")
    records = []
    for raw in lines:
        try:
            record = strict_loads(raw)
            canonical = type(record) is dict and canonical_bytes(record) == raw
        except Exception:
            canonical = False
        if not canonical or type(record.get("format_version")) is not int or record["format_version"] != VERSION:
            raise ValueError("history line is not a canonical versioned record")
        records.append(record)
    head = records[0]
    if set(head) != _GENESIS or head["kind"] != "open" or head != _genesis(head["run_id"], head["assignments"]):
        raise ValueError("history does not start with a valid opening record")
    assigned = {a["delivery_id"]: a for a in head["assignments"]}
    current = {}
    for before, record in zip(lines, records[1:]):
        if set(record) != _LOCK or record["kind"] != "lock" or record["prev"] != _sha(before):
            raise ValueError("lock record is malformed or does not follow the previous line")
        delivery = record["delivery_id"]
        item = assigned.get(delivery) if type(delivery) is str else None
        if (item is None or record["run_id"] != head["run_id"] or record["reviewer_id"] != item["reviewer_id"]
                or record["manifest_sha256"] != item["manifest_sha256"]
                or not _hex(record["envelope_sha256"], _HEX64) or not _hex(record["submission_sha256"], _HEX64)):
            raise ValueError("lock record differs from its assignment")
        if len(current) == len(assigned):
            raise ValueError("both submissions were already locked")
        if record["supersedes"] != current.get(delivery):
            raise ValueError("a replacement lock must name the current lock of its delivery")
        current[delivery] = _sha(canonical_bytes(record))
    return head["run_id"], assigned, current, _sha(lines[-1])


def history_state(history, *, expected_head_sha256):
    _, assigned, current, _ = _replay(history, expected_head_sha256)
    if not current:
        return DELIVERED
    return SUBMISSIONS_LOCKED if len(current) == len(assigned) else SUBMISSION_INCOMPLETE


def lock_submission(history, *, expected_head_sha256, delivery_id, envelope_bytes, submission_bytes,
                    delivery_manifest_bytes, packet_files, supersedes=None):
    """Return the history with one more lock line, or raise. The input history is not changed."""
    run_id, assigned, current, last = _replay(history, expected_head_sha256)
    item = assigned.get(delivery_id) if type(delivery_id) is str else None
    if item is None:
        raise ValueError("delivery is not assigned in this history")
    if len(current) == len(assigned):
        raise ValueError("both submissions are already locked")
    if supersedes != current.get(delivery_id):
        raise ValueError("a replacement lock must name the current lock of its delivery, and a first lock names none")
    verify_submission(envelope_bytes, submission_bytes, delivery_manifest_bytes, packet_files,
                      run_id=run_id, delivery_id=delivery_id, reviewer_id=item["reviewer_id"],
                      row_count=item["row_count"], rubric_version=item["rubric_version"],
                      expected_manifest_sha256=item["manifest_sha256"])
    return history + canonical_bytes({
        "format_version": VERSION, "kind": "lock", "run_id": run_id, "delivery_id": delivery_id,
        "reviewer_id": item["reviewer_id"], "manifest_sha256": item["manifest_sha256"],
        "envelope_sha256": _sha(envelope_bytes), "submission_sha256": _sha(submission_bytes),
        "supersedes": supersedes, "prev": last}) + b"\n"
