"""Track B audit-sample precommit, version 1. In memory only.

Fixes which rows of a locked agreed cohort will be audited, before anyone sees or scores them. It reads and writes no
files, delivers nothing, assigns no auditor and authorizes nothing. It is separate from the legacy importer in
review_packets.py, whose 10 percent draw is unchanged.

Scope of v1: cohort size, ceil(M/5) sample size, and an unstratified keyed selection over opaque row ids. Intent and
family stratification, mandatory coverage constraints and auditor assignment are not decided here.

"No redraw" is enforced against the record the caller supplies as `prior` and against the digest the caller pins at
verification. Keeping that record and that pin in custody is the caller's duty; this module cannot detect a record
that was discarded.
"""
import hashlib
import hmac
import re

from .blind_packet import canonical_bytes, strict_loads

SELECTION_RULE = "hmac-sha256-unstratified-v1"


def _check_inputs(ids, track, run_id, seed):
    if track != "B":
        raise ValueError("this precommit is for track B and the track must be stated")
    if type(run_id) is not str or not re.fullmatch(r"[0-9a-f]{32}", run_id):
        raise ValueError("run_id must be 32 lowercase hex characters")
    if type(seed) is not bytes or len(seed) < 32:
        raise ValueError("seed must be at least 32 bytes")
    if type(ids) not in (list, tuple):
        raise ValueError("cohort ids must be a list or tuple")
    if not ids:
        raise ValueError("an empty cohort cannot pass an audit")
    for item in ids:
        if type(item) is not str or not item or item != item.strip() or "\0" in item:
            raise ValueError("every cohort id must be a non-empty string without padding or NUL")
    if len(set(ids)) != len(ids):
        raise ValueError("cohort ids must be unique")


def _record(ids, run_id, seed):
    ordered = sorted(ids)
    size = (len(ordered) + 4) // 5

    def rank(row_id):
        message = run_id.encode("ascii") + b"\0" + row_id.encode("utf-8")
        return hmac.new(seed, message, hashlib.sha256).digest(), row_id

    return canonical_bytes({
        "format_version": 1,
        "track": "B",
        "run_id": run_id,
        "selection_rule": SELECTION_RULE,
        "cohort_size": len(ordered),
        "cohort_sha256": hashlib.sha256(canonical_bytes(ordered)).hexdigest(),
        "seed_sha256": hashlib.sha256(seed).hexdigest(),
        "sample_size": size,
        "sample_ids": sorted(sorted(ordered, key=rank)[:size]),
    })


def precommit_audit_sample(cohort_ids, *, track, run_id, seed, prior=None):
    """Return the canonical precommit record. With `prior`, return it only if these inputs reproduce it exactly."""
    _check_inputs(cohort_ids, track, run_id, seed)
    raw = _record(cohort_ids, run_id, seed)
    if prior is not None and (type(prior) is not bytes or prior != raw):
        raise ValueError("a precommit already exists and these inputs do not reproduce it; a redraw is refused")
    return raw


def verify_audit_precommit(raw, cohort_ids, *, track, run_id, seed, expected_sha256):
    """Return the committed sample ids, or raise. `expected_sha256` is the digest pinned when the record was made."""
    _check_inputs(cohort_ids, track, run_id, seed)
    if type(raw) is not bytes or type(expected_sha256) is not str:
        raise ValueError("a precommit record and its pinned digest are both required")
    if hashlib.sha256(raw).hexdigest() != expected_sha256:
        raise ValueError("the precommit record does not match its pinned digest")
    if raw != _record(cohort_ids, run_id, seed):
        raise ValueError("the precommit record is not the sample these inputs select")
    return tuple(strict_loads(raw)["sample_ids"])
