"""Comparison of two locked submissions for one run. In memory, synthetic.

Refuses unless the pinned history is SUBMISSIONS_LOCKED, both supplied submissions reproduce the digests of the current
(not superseded) locks, and a separately pinned crosswalk maps every row of the pinned cohort to exactly one opaque id
in each delivery. Targets are compared under key-order canonicalization only.

The result holds cohort row keys and MATCH or DIFFERS, never targets or opaque ids. It takes no author target, decides
no agreement or admission, precommits no audit sample and authorizes no disclosure. The crosswalk and cohort digests
must come from the coordinator by a path independent of the crosswalk bytes; a caller that hashes what it was handed
defeats the pin.
"""
import hashlib

from .blind_packet import VERSION, canonical_bytes, strict_loads
from .delivery_manifest import _HEX32
from .submission_lock import _replay

_FIELDS = {"format_version", "run_id", "opening_sha256", "cohort_sha256", "rows"}


def _sha(raw):
    return hashlib.sha256(raw).hexdigest()


def _same(left, right):
    return canonical_bytes(left) == canonical_bytes(right)


def _crosswalk(raw, expected_sha256, expected_cohort_sha256, run_id, opening, targets):
    if type(raw) is not bytes or type(expected_sha256) is not str or _sha(raw) != expected_sha256:
        raise ValueError("crosswalk does not match its pinned digest")
    try:
        value = strict_loads(raw)
        canonical = type(value) is dict and canonical_bytes(value) == raw
    except Exception:
        canonical = False
    if not canonical or set(value) != _FIELDS:
        raise ValueError("crosswalk is not the closed canonical record")
    if type(value["format_version"]) is not int or value["format_version"] != VERSION:
        raise ValueError("unsupported crosswalk format")
    if value["run_id"] != run_id or value["opening_sha256"] != opening:
        raise ValueError("crosswalk is bound to a different run or assignment")
    rows = value["rows"]
    if type(rows) is not list:
        raise ValueError("crosswalk rows must be a list")
    keys, mapped = [], {delivery: [] for delivery in targets}
    for row in rows:
        if type(row) is not dict or set(row) != {"row", "ids"} or type(row["ids"]) is not dict:
            raise ValueError("crosswalk row is not the closed shape")
        if type(row["row"]) is not str or not _HEX32.fullmatch(row["row"]) or set(row["ids"]) != set(targets):
            raise ValueError("crosswalk row must name one opaque id in each assigned delivery")
        keys.append(row["row"])
        for delivery, opaque in row["ids"].items():
            if type(opaque) is not str:
                raise ValueError("crosswalk opaque id must be a string")
            mapped[delivery].append(opaque)
    if keys != sorted(set(keys)):
        raise ValueError("crosswalk rows must be unique and sorted")
    cohort = _sha(canonical_bytes(keys))
    if cohort != value["cohort_sha256"] or cohort != expected_cohort_sha256:
        raise ValueError("crosswalk rows are not the pinned cohort")
    for delivery, ids in mapped.items():
        if len(set(ids)) != len(ids) or set(ids) != set(targets[delivery]):
            raise ValueError("crosswalk is not one-to-one over the locked submission")
    return rows


def compare_locked(history, crosswalk_bytes, submissions, *, expected_head_sha256, expected_crosswalk_sha256,
                   expected_cohort_sha256):
    """Return canonical comparison bytes, or raise. `submissions` maps each assigned delivery id to its raw bytes."""
    run_id, assigned, current, _ = _replay(history, expected_head_sha256)
    if len(current) != len(assigned):
        raise ValueError("comparison is refused until both submissions are locked")
    lines = history[:-1].split(b"\n")
    locks = {_sha(line): strict_loads(line) for line in lines[1:]}
    if type(submissions) is not dict or set(submissions) != set(assigned):
        raise ValueError("exactly one submission per assigned delivery is required")
    targets = {}
    for delivery, raw in submissions.items():
        if type(raw) is not bytes or _sha(raw) != locks[current[delivery]]["submission_sha256"]:
            raise ValueError("a submission does not reproduce its current locked digest")
        # These exact bytes passed verify_submission when they were locked, and the pinned head covers that digest.
        parsed = [strict_loads(line) for line in raw[:-1].split(b"\n")]
        targets[delivery] = {row["id"]: row["target"] for row in parsed}
    rows = _crosswalk(crosswalk_bytes, expected_crosswalk_sha256, expected_cohort_sha256,
                      run_id, _sha(lines[0]), targets)
    first, second = sorted(assigned)
    return canonical_bytes({
        "format_version": VERSION, "run_id": run_id, "history_head_sha256": expected_head_sha256,
        "crosswalk_sha256": expected_crosswalk_sha256, "cohort_sha256": expected_cohort_sha256,
        "rows": [{"row": r["row"],
                  "result": "MATCH" if _same(targets[first][r["ids"][first]], targets[second][r["ids"][second]])
                  else "DIFFERS"} for r in rows],
    })
