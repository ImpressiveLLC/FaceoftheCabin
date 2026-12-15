"""Synthetic-only checks of the offline screening consistency check; no real records."""
import copy
import unittest
from grading import screening_check as sc

FAMILIES = ["fam-1", "fam-2", "fam-3"]
SAMPLE = ["fam-1", "fam-3"]
AUTHORS = {"fam-1": ["author-1"], "fam-2": ["author-2"], "fam-3": ["author-3"]}


def person(**kwargs):
    base = {"lineage": [], "labeled": [], "trained_on": [], "label_exposure": [], "unknown_exposure": []}
    base.update(kwargs)
    return base


def candidates():
    return {name: person() for name in ("lab-a", "lab-b", "aud-1", "aud-2", "author-1", "spare")}


def assignments():
    rows = []
    for family in FAMILIES:
        rows.append({"role": "labeler_a", "candidate": "lab-a", "family": family, "decision": "ELIGIBLE"})
        rows.append({"role": "labeler_b", "candidate": "lab-b", "family": family, "decision": "ELIGIBLE"})
    for family in SAMPLE:
        rows.append({"role": "auditor", "candidate": "aud-1", "family": family, "decision": "ELIGIBLE"})
    return rows


def codes(findings):
    return {code for code, _ in findings}


class ScreeningTests(unittest.TestCase):
    def setUp(self):
        self.kw = dict(families=list(FAMILIES), candidates=candidates(), authors=copy.deepcopy(AUTHORS),
                       audit_sample=list(SAMPLE))
        self.rows = assignments()

    def check(self, rows=None, **overrides):
        kw = {**self.kw, **overrides}
        return sc.check_screening(self.rows if rows is None else rows, **kw)

    def test_clean_synthetic_record_has_no_findings(self):
        self.assertEqual(self.check(), ())

    def test_unknown_or_missing_family_coverage(self):
        self.rows.append({"role": "labeler_a", "candidate": "spare", "family": "fam-9", "decision": "ELIGIBLE"})
        self.assertIn("UNKNOWN_FAMILY", codes(self.check()))
        self.setUp()
        self.rows = [r for r in self.rows if not (r["family"] == "fam-2" and r["role"] == "labeler_b")]
        self.assertIn(("MISSING_COVERAGE", "fam-2"), self.check())
        self.setUp()
        self.rows = [r for r in self.rows if r["family"] != "fam-2"]
        self.assertIn(("MISSING_COVERAGE", "fam-2"), self.check())

    def test_conflict_and_hold_decisions_do_not_count_as_coverage(self):
        for decision in ("CONFLICT", "UNKNOWN_HOLD"):
            self.setUp()
            self.rows[0]["decision"] = decision
            self.assertIn(("MISSING_COVERAGE", "fam-1"), self.check(), decision)

    def test_duplicate_reviewer_on_one_family(self):
        self.rows.append({"role": "labeler_b", "candidate": "lab-a", "family": "fam-2", "decision": "ELIGIBLE"})
        self.assertIn("DUPLICATE_REVIEWER", codes(self.check()))
        self.setUp()
        for row in self.rows:
            if row["role"] == "labeler_b":
                row["candidate"] = "lab-a"
        self.assertIn("DUPLICATE_REVIEWER", codes(self.check()))
        self.setUp()
        self.rows.append(copy.deepcopy(self.rows[0]))
        self.assertIn("DUPLICATE_REVIEWER", codes(self.check()))

    def test_labeler_lineage_overlap(self):
        self.kw["candidates"]["lab-b"]["lineage"] = ["lab-a"]
        self.assertIn("LINEAGE_OVERLAP", codes(self.check()))
        self.setUp()
        self.kw["candidates"]["lab-a"]["lineage"] = ["lab-b"]
        self.assertIn("LINEAGE_OVERLAP", codes(self.check()))
        self.setUp()
        self.kw["candidates"]["shared-parent"] = person()
        self.kw["candidates"]["lab-a"]["lineage"] = ["shared-parent"]   # common ancestor session
        self.kw["candidates"]["lab-b"]["lineage"] = ["shared-parent"]
        self.assertIn("LINEAGE_OVERLAP", codes(self.check()))

    def test_author_and_coauthor_conflicts(self):
        self.rows[0]["candidate"] = "author-1"
        self.assertIn(("AUTHOR_CONFLICT", "fam-1"), self.check())
        self.setUp()
        self.kw["candidates"]["lab-a"]["lineage"] = ["author-1"]       # coauthoring parent session
        self.assertIn(("AUTHOR_CONFLICT", "fam-1"), self.check())
        self.setUp()
        self.kw["authors"] = {**AUTHORS, "fam-3": ["lab-b"]}
        self.assertIn(("AUTHOR_CONFLICT", "fam-3"), self.check())
        self.setUp()
        self.kw["authors"] = {**AUTHORS, "fam-1": ["lab-a"]}
        for row in self.rows:
            if row["role"] == "auditor":
                row["candidate"] = "aud-1"
        self.kw["candidates"]["aud-1"]["lineage"] = ["lab-a"]          # auditor descends from the author
        self.assertTrue({"AUTHOR_CONFLICT"} <= codes(self.check()))

    def test_prior_label_exposure_and_unknown_exposure(self):
        self.kw["candidates"]["lab-a"]["label_exposure"] = ["fam-2"]
        self.assertIn(("PRIOR_EXPOSURE", "fam-2"), self.check())
        self.setUp()
        self.kw["candidates"]["lab-b"]["unknown_exposure"] = ["fam-3"]
        self.assertIn(("UNKNOWN_EXPOSURE_NOT_HELD", "fam-3"), self.check())
        self.setUp()
        # Recording the stricter decision is accepted but loses coverage.
        self.kw["candidates"]["lab-b"]["unknown_exposure"] = ["fam-3"]
        for row in self.rows:
            if row["candidate"] == "lab-b" and row["family"] == "fam-3":
                row["decision"] = "UNKNOWN_HOLD"
        found = self.check()
        self.assertNotIn("UNKNOWN_EXPOSURE_NOT_HELD", codes(found))
        self.assertIn(("MISSING_COVERAGE", "fam-3"), found)

    def test_auditor_own_labels_training_and_labeler_role(self):
        self.kw["candidates"]["aud-1"]["labeled"] = ["fam-1"]
        self.assertIn(("AUDITOR_OWN_WORK", "fam-1"), self.check())
        self.setUp()
        self.kw["candidates"]["aud-1"]["trained_on"] = ["fam-3"]
        self.assertIn(("AUDITOR_OWN_WORK", "fam-3"), self.check())
        self.setUp()
        for row in self.rows:
            if row["role"] == "auditor" and row["family"] == "fam-1":
                row["candidate"] = "lab-a"                              # the labeler audits itself
        self.kw["candidates"]["lab-a"]["labeled"] = []
        self.assertIn(("AUDITOR_OWN_WORK", "fam-1"), self.check())

    def test_missing_or_incomplete_evidence_fails_closed(self):
        del self.kw["candidates"]["lab-a"]
        self.assertIn("MISSING_EVIDENCE", codes(self.check()))
        self.setUp()
        del self.kw["candidates"]["lab-b"]["trained_on"]
        with self.assertRaises(ValueError):
            self.check()

    def test_audit_sample_is_fixed_covered_and_not_double_counted(self):
        self.rows = [r for r in self.rows if not (r["role"] == "auditor" and r["family"] == "fam-3")]
        self.assertIn(("SAMPLE_UNCOVERED", "fam-3"), self.check())
        self.setUp()
        self.rows.append({"role": "auditor", "candidate": "aud-2", "family": "fam-1", "decision": "ELIGIBLE"})
        self.assertIn(("DOUBLE_AUDIT", "fam-1"), self.check())
        self.setUp()
        self.rows.append({"role": "auditor", "candidate": "aud-2", "family": "fam-2", "decision": "ELIGIBLE"})
        self.assertIn(("AUDIT_OUTSIDE_SAMPLE", "fam-2"), self.check())
        self.setUp()
        self.assertIn("SAMPLE_NOT_IN_COHORT", codes(self.check(audit_sample=["fam-1", "fam-9"])))
        self.assertIn("EMPTY_SAMPLE", codes(self.check(audit_sample=[])))
        self.assertIn("EMPTY_COHORT", codes(self.check(families=[], audit_sample=[], authors={})))

    def test_partitioned_sample_across_two_auditors_is_clean(self):
        for row in self.rows:
            if row["role"] == "auditor" and row["family"] == "fam-3":
                row["candidate"] = "aud-2"
        self.assertEqual(self.check(), ())

    def test_reassignment_must_keep_coverage_and_sample(self):
        before = copy.deepcopy(self.rows)
        after = copy.deepcopy(before)
        for row in after:
            if row["candidate"] == "lab-a" and row["family"] == "fam-2":
                row["candidate"] = "spare"                              # clean replacement
        self.assertEqual(sc.check_reassignment(before, after, **self.kw), ())
        dropped = [r for r in after if not (r["role"] == "labeler_a" and r["family"] == "fam-2")]
        found = sc.check_reassignment(before, dropped, **self.kw)
        self.assertIn(("REASSIGNMENT_LOST_COVERAGE", "fam-2"), found)
        converted = copy.deepcopy(before)
        converted[0]["decision"] = "CONFLICT"                          # conflicted, not replaced
        self.assertIn(("REASSIGNMENT_LOST_COVERAGE", "fam-1"), sc.check_reassignment(before, converted, **self.kw))
        shrunk = [r for r in after if r["family"] != "fam-3"]
        found = sc.check_reassignment(before, shrunk, **self.kw)
        self.assertIn(("REASSIGNMENT_LOST_COVERAGE", "fam-3"), found)
        self.assertIn(("SAMPLE_UNCOVERED", "fam-3"), found)

    def test_reassignment_to_a_conflicted_replacement_is_still_flagged(self):
        before = copy.deepcopy(self.rows)
        after = copy.deepcopy(before)
        for row in after:
            if row["candidate"] == "lab-a" and row["family"] == "fam-1":
                row["candidate"] = "author-1"
        self.assertIn(("AUTHOR_CONFLICT", "fam-1"), sc.check_reassignment(before, after, **self.kw))

    def test_missing_or_empty_authorship_is_a_finding(self):
        del self.kw["authors"]["fam-2"]
        self.assertIn(("MISSING_AUTHORSHIP", "fam-2"), self.check())
        self.setUp()
        self.kw["authors"]["fam-3"] = []
        self.assertIn(("MISSING_AUTHORSHIP", "fam-3"), self.check())
        self.setUp()
        self.kw["authors"] = {}
        self.assertEqual({f for c, f in self.check() if c == "MISSING_AUTHORSHIP"}, set(FAMILIES))

    def test_prior_labeling_or_training_implies_exposure(self):
        self.kw["candidates"]["lab-a"]["labeled"] = ["fam-1"]          # label_exposure left empty
        self.assertIn(("PRIOR_EXPOSURE", "fam-1"), self.check())
        self.setUp()
        self.kw["candidates"]["lab-b"]["trained_on"] = ["fam-2"]
        self.assertIn(("PRIOR_EXPOSURE", "fam-2"), self.check())
        self.setUp()
        self.kw["candidates"]["aud-1"]["labeled"] = ["fam-1"]
        self.assertTrue({"PRIOR_EXPOSURE", "AUDITOR_OWN_WORK"} <= codes(self.check()))

    def test_exposure_is_inherited_from_lineage(self):
        self.kw["candidates"]["lab-a"]["label_exposure"] = ["fam-2"]
        self.kw["candidates"]["lab-b"]["lineage"] = ["lab-a"]
        self.assertIn(("PRIOR_EXPOSURE", "fam-2"), self.check())
        self.setUp()
        self.kw["candidates"]["parent"] = person(labeled=["fam-3"])
        self.kw["candidates"]["lab-b"]["lineage"] = ["parent"]
        self.assertIn(("PRIOR_EXPOSURE", "fam-3"), self.check())
        self.setUp()
        self.kw["candidates"]["parent"] = person(unknown_exposure=["fam-1"])
        self.kw["candidates"]["lab-a"]["lineage"] = ["parent"]
        self.assertIn(("UNKNOWN_EXPOSURE_NOT_HELD", "fam-1"), self.check())
        self.setUp()
        self.kw["candidates"]["lab-a"]["lineage"] = ["unrecorded-parent"]     # inherited context unknown
        self.assertIn(("MISSING_EVIDENCE", "unrecorded-parent"), self.check())

    def chain(self, name, *parents):
        self.kw["candidates"][name] = person(lineage=list(parents))
        return self.kw["candidates"][name]

    def test_two_hop_ancestry_is_resolved_once_for_every_check(self):
        c = self.kw["candidates"]
        self.chain("grand"), self.chain("spare", "grand")
        c["lab-a"]["lineage"] = ["spare"]
        self.assertEqual(self.check(), ())                       # valid two-hop chain, clean
        self.setUp(); c = self.kw["candidates"]
        c["grand"] = person(label_exposure=["fam-1"]); self.chain("spare", "grand")
        c["lab-a"]["lineage"] = ["spare"]
        self.assertIn(("PRIOR_EXPOSURE", "fam-1"), self.check())            # inherited two hops up
        self.setUp(); c = self.kw["candidates"]
        c["grand"] = person(unknown_exposure=["fam-2"]); self.chain("spare", "grand")
        c["lab-a"]["lineage"] = ["spare"]
        self.assertIn(("UNKNOWN_EXPOSURE_NOT_HELD", "fam-2"), self.check())
        self.setUp(); c = self.kw["candidates"]
        self.chain("spare", "grand")                                          # grand has no record
        c["lab-a"]["lineage"] = ["spare"]
        self.assertIn(("MISSING_EVIDENCE", "grand"), self.check())
        self.setUp(); c = self.kw["candidates"]
        self.chain("grand"), self.chain("spare", "grand"), self.chain("spare-b", "grand")
        c["lab-a"]["lineage"] = ["spare"]
        c["lab-b"]["lineage"] = ["spare-b"]                                   # both descend from grand
        self.assertIn(("LINEAGE_OVERLAP", "fam-1"), self.check())
        self.setUp(); c = self.kw["candidates"]
        self.chain("spare", "author-1")                                       # coauthor two hops up
        c["lab-a"]["lineage"] = ["spare"]
        self.assertIn(("AUTHOR_CONFLICT", "fam-1"), self.check())
        self.setUp(); c = self.kw["candidates"]
        self.chain("spare", "lab-a")                                          # spare points back to lab-a
        c["lab-a"]["lineage"] = ["spare"]
        self.assertIn(("LINEAGE_CYCLE", "lab-a"), self.check())

    def test_cycles_are_found_wherever_they_sit_and_diamonds_are_not_cycles(self):
        c = self.kw["candidates"]
        self.chain("x", "y"), self.chain("y", "x")                            # cycle not touching the candidate
        c["lab-a"]["lineage"] = ["x"]
        self.assertTrue(any(code == "LINEAGE_CYCLE" for code, _ in self.check()))
        self.setUp(); c = self.kw["candidates"]
        c["lab-a"]["lineage"] = ["lab-a"]                                     # self parent
        self.assertIn(("LINEAGE_CYCLE", "lab-a"), self.check())
        self.setUp(); c = self.kw["candidates"]
        self.chain("root"), self.chain("p1", "root"), self.chain("p2", "root")
        c["lab-a"]["lineage"] = ["p1", "p2"]                                  # diamond, shared ancestor only
        self.assertEqual(self.check(), ())
        self.setUp(); c = self.kw["candidates"]
        self.chain("root"), self.chain("p1", "root"), self.chain("p2", "root", "p1")
        c["lab-a"]["lineage"] = ["p1", "p2", "root"]
        self.assertEqual(self.check(), ())

    def test_exactly_one_eligible_candidate_per_labeler_slot(self):
        self.rows.append({"role": "labeler_a", "candidate": "spare", "family": "fam-2", "decision": "ELIGIBLE"})
        self.assertIn(("DUPLICATE_ELIGIBLE_SLOT", "fam-2"), self.check())
        self.setUp()
        self.rows.append({"role": "labeler_b", "candidate": "spare", "family": "fam-3", "decision": "ELIGIBLE"})
        self.assertIn(("DUPLICATE_ELIGIBLE_SLOT", "fam-3"), self.check())
        self.setUp()
        # Non-eligible history in the same slot is allowed.
        self.rows.append({"role": "labeler_a", "candidate": "spare", "family": "fam-2", "decision": "CONFLICT"})
        self.rows.append({"role": "labeler_b", "candidate": "spare", "family": "fam-2", "decision": "UNKNOWN_HOLD"})
        self.assertEqual(self.check(), ())

    def test_padded_identifiers_and_unknown_evidence_families_rejected(self):
        for key, value in (("families", ["fam-1", "fam-2 ", "fam-3"]), ("audit_sample", ["fam-1 ", "fam-3"]),
                           ("authors", {**AUTHORS, "fam-1 ": ["author-1"]}),
                           ("authors", {**AUTHORS, "fam-1": ["author-1 "]})):
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.check(**{key: value})
        for field in ("labeled", "trained_on", "label_exposure", "unknown_exposure"):
            for value in (["fam-2 "], ["fam-9"], [" fam-2"]):
                self.setUp()
                self.kw["candidates"]["lab-a"][field] = value
                with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                    self.check()
        self.setUp()
        self.kw["candidates"]["lab-a "] = person()
        with self.assertRaises(ValueError):
            self.check()
        self.setUp()
        self.kw["candidates"]["lab-a"]["lineage"] = ["author-1 "]
        with self.assertRaises(ValueError):
            self.check()
        for field in ("candidate", "family"):
            self.setUp()
            self.rows[0][field] = self.rows[0][field] + " "
            with self.subTest(row=field), self.assertRaises(ValueError):
                self.check()
        self.setUp()
        self.kw["authors"] = {**AUTHORS, "fam-9": ["author-9"]}
        with self.assertRaises(ValueError):
            self.check()

    def test_malformed_input_is_rejected(self):
        bad_rows = [{}, [{"role": "x", "candidate": "lab-a", "family": "fam-1", "decision": "ELIGIBLE"}],
                    [{"role": "auditor", "candidate": "", "family": "fam-1", "decision": "ELIGIBLE"}],
                    [{"role": "auditor", "candidate": "aud-1", "family": "fam-1", "decision": "APPROVED"}],
                    [{"role": "auditor", "candidate": "aud-1", "family": "fam-1", "decision": "ELIGIBLE", "x": 1}],
                    [{"role": "auditor", "candidate": "aud-1", "family": "fam-1"}], "text"]
        for rows in bad_rows:
            with self.subTest(rows=str(rows)[:40]), self.assertRaises(ValueError):
                self.check(rows)
        with self.assertRaises(ValueError):
            sc.check_screening(None, **self.kw)
        for key, value in (("families", ["fam-1", "fam-1"]), ("families", "fam-1"), ("families", [""]),
                           ("candidates", []), ("authors", []), ("authors", {"fam-1": "author-1"}),
                           ("audit_sample", ["fam-1", "fam-1"]), ("audit_sample", "fam-1")):
            with self.subTest(key=key, value=str(value)), self.assertRaises(ValueError):
                self.check(**{key: value})

    def test_inputs_are_not_mutated_and_result_is_sorted(self):
        before = (copy.deepcopy(self.rows), copy.deepcopy(self.kw))
        self.kw["candidates"]["lab-a"]["label_exposure"] = ["fam-3", "fam-2"]
        snapshot = copy.deepcopy(self.kw)
        found = self.check()
        self.assertEqual(list(found), sorted(found))
        self.assertEqual(self.kw, snapshot)
        self.assertEqual(self.rows, before[0])


if __name__ == "__main__":
    unittest.main()
