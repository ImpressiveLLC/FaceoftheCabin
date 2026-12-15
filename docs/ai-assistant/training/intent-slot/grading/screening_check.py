"""Offline S4 screening consistency check over supplied synthetic decisions.

Returns findings only. It elects nobody, grants no access and holds no roster or
real record; Codex retains screening and election. Anything missing, unknown or
contradictory is a finding or a ValueError, never a pass. Rules follow
docs/ai-assistant/proposals/s4-reviewer-election-mechanics.md.
"""

ROLES = ("labeler_a", "labeler_b", "auditor")
DECISIONS = ("ELIGIBLE", "CONFLICT", "UNKNOWN_HOLD")
_ROW = {"role", "candidate", "family", "decision"}
_EVIDENCE = {"lineage", "labeled", "trained_on", "label_exposure", "unknown_exposure"}
_FAMILY_EVIDENCE = ("labeled", "trained_on", "label_exposure", "unknown_exposure")


def _name(value, label):
    if type(value) is not str or not value or value != value.strip():
        raise ValueError(f"{label} must be a canonical nonblank string without padding")
    return value


def _names(value, label, unique=True):
    if type(value) is not list:
        raise ValueError(f"{label} must be a list")
    for item in value:
        _name(item, label)
    if unique and len(set(value)) != len(value):
        raise ValueError(f"{label} must not repeat")
    return list(value)


def _rows(rows):
    if type(rows) is not list:
        raise ValueError("assignments must be a list")
    for row in rows:
        if type(row) is not dict or set(row) != _ROW:
            raise ValueError("assignment fields are not the closed set")
        if row["role"] not in ROLES or row["decision"] not in DECISIONS:
            raise ValueError("unknown role or decision")
        _name(row["candidate"], "candidate")
        _name(row["family"], "family")
    return rows


def _inputs(families, candidates, authors, audit_sample):
    families = _names(families, "families")
    audit_sample = _names(audit_sample, "audit sample")
    if type(candidates) is not dict or type(authors) is not dict:
        raise ValueError("candidates and authors must be objects")
    for name, record in candidates.items():
        _name(name, "candidate")
        if type(record) is not dict or set(record) != _EVIDENCE:
            raise ValueError("candidate evidence fields are not the closed set")
        for key in _EVIDENCE:
            _names(record[key], key)
        for key in _FAMILY_EVIDENCE:
            if not set(record[key]) <= set(families):
                raise ValueError("evidence names a family outside the supplied cohort")
    for family, ids in authors.items():
        _name(family, "family")
        _names(ids, "authors")
        if family not in families:
            raise ValueError("authors name a family outside the supplied cohort")
    return families, audit_sample


def _closure(name, candidates):
    """Full ancestor closure of one candidate: (ids, missing ids, cyclic).

    Depth-first with an on-path set, so a shared ancestor reached twice (a diamond)
    is not a cycle, while a path back to a node already on the current path is.
    """
    ids, missing, state = set(), set(), {}
    cyclic = False

    def visit(node):
        nonlocal cyclic
        for parent in candidates[node]["lineage"]:
            ids.add(parent)
            if state.get(parent) == "path" or parent == name:
                cyclic = True
            elif parent not in candidates:
                missing.add(parent)
            elif parent not in state:
                state[parent] = "path"
                visit(parent)
                state[parent] = "done"

    state[name] = "path"
    visit(name)
    return ids, missing, cyclic


def check_screening(assignments, *, families, candidates, authors, audit_sample):
    """Return a sorted tuple of (code, reference) findings; empty means consistent."""
    rows = _rows(assignments)
    families, audit_sample = _inputs(families, candidates, authors, audit_sample)
    cohort, sample = set(families), set(audit_sample)
    found = set()
    if not cohort:
        found.add(("EMPTY_COHORT", ""))
    if not sample:
        found.add(("EMPTY_SAMPLE", ""))
    for family in sample - cohort:
        found.add(("SAMPLE_NOT_IN_COHORT", family))
    closures = {name: _closure(name, candidates) for name in candidates}
    slots = {}
    seen = set()
    for row in rows:
        key = (row["role"], row["candidate"], row["family"])
        if key in seen:
            found.add(("DUPLICATE_REVIEWER", row["family"]))
        seen.add(key)
        if row["decision"] == "ELIGIBLE":
            slots.setdefault((row["family"], row["role"]), set()).add(row["candidate"])
    labelers = {}
    for row in rows:
        if row["role"] != "auditor":
            labelers.setdefault(row["family"], set()).add(row["candidate"])
    for row in rows:
        family, candidate = row["family"], row["candidate"]
        if family not in cohort:
            found.add(("UNKNOWN_FAMILY", family))
            continue
        evidence = candidates.get(candidate)
        if evidence is None:
            found.add(("MISSING_EVIDENCE", candidate))
            continue
        if row["decision"] != "ELIGIBLE":
            continue
        # Exposure is inherited: evidence is unioned over the candidate and its lineage,
        # and a lineage member with no record leaves inherited context unknown.
        ancestors, missing, cyclic = closures[candidate]
        members = [evidence] + [candidates[parent] for parent in sorted(ancestors) if parent in candidates]
        for parent in missing:
            found.add(("MISSING_EVIDENCE", parent))
        if cyclic:
            found.add(("LINEAGE_CYCLE", candidate))
        exposed = {f for m in members for key in ("label_exposure", "labeled", "trained_on") for f in m[key]}
        unknown = {f for m in members for f in m["unknown_exposure"]}
        own_work = {f for m in members for key in ("labeled", "trained_on") for f in m[key]}
        if ({candidate, *ancestors} & set(authors.get(family, []))):
            found.add(("AUTHOR_CONFLICT", family))
        if family in exposed:
            found.add(("PRIOR_EXPOSURE", family))
        if family in unknown:
            found.add(("UNKNOWN_EXPOSURE_NOT_HELD", family))
        if row["role"] == "auditor":
            if family in own_work or candidate in labelers.get(family, set()):
                found.add(("AUDITOR_OWN_WORK", family))
            if family not in sample:
                found.add(("AUDIT_OUTSIDE_SAMPLE", family))
    for family in sorted(cohort):
        if not authors.get(family):
            found.add(("MISSING_AUTHORSHIP", family))
        for role in ("labeler_a", "labeler_b"):
            if len(slots.get((family, role), set())) > 1:
                found.add(("DUPLICATE_ELIGIBLE_SLOT", family))
        first, second = slots.get((family, "labeler_a"), set()), slots.get((family, "labeler_b"), set())
        if first & second:
            found.add(("DUPLICATE_REVIEWER", family))
        if not first or not second or (first == second and len(first) == 1):
            found.add(("MISSING_COVERAGE", family))
        for a in first:
            for b in second:
                if a != b and a in candidates and b in candidates and (
                        a in closures[b][0] or b in closures[a][0] or closures[a][0] & closures[b][0]):
                    found.add(("LINEAGE_OVERLAP", family))
    for family in sample & cohort:
        auditors = slots.get((family, "auditor"), set())
        if not auditors:
            found.add(("SAMPLE_UNCOVERED", family))
        elif len(auditors) > 1:
            found.add(("DOUBLE_AUDIT", family))
    return tuple(sorted(found))


def check_reassignment(before, after, *, families, candidates, authors, audit_sample):
    """Check the post-reassignment record, plus coverage lost against the earlier one."""
    before, after = _rows(before), _rows(after)
    found = set(check_screening(after, families=families, candidates=candidates,
                                authors=authors, audit_sample=audit_sample))
    covered = lambda rows: {(r["family"], r["role"]) for r in rows if r["decision"] == "ELIGIBLE"}
    for family, _role in covered(before) - covered(after):
        found.add(("REASSIGNMENT_LOST_COVERAGE", family))
    return tuple(sorted(found))
