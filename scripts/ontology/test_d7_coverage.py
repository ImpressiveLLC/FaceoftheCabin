"""W-29: schema-only PRs must exercise the D7 vocabulary comparison."""
from io import StringIO
from pathlib import Path
import unittest

import yaml

from check_d7_report import PARITY, check_report


class D7Coverage(unittest.TestCase):
    def test_schema_pr_requires_d7(self):
        workflow = Path(__file__).resolve().parents[2] / ".github/workflows/ontology-catalog-gate.yml"
        gate = yaml.safe_load(workflow.read_text(encoding="utf-8"))
        self.assertIn("docs/ontology/**", gate[True]["pull_request"]["paths"])
        steps = gate["jobs"]["catalog"]["steps"]
        index = next(i for i, step in enumerate(steps) if "D7MeasurementTypesTest" in step.get("run", ""))
        schema, java, verify = steps[index - 1:index + 2]
        for step in (schema, java, verify):
            self.assertNotIn("if", step)
            self.assertNotIn("continue-on-error", step)
        self.assertEqual(schema["run"], "test -s docs/ontology/schema/device-reporting-relationship.schema.json")
        self.assertRegex(java["run"], r"mvn .*?-Dtest='[^']*\bD7MeasurementTypesTest\b[^']*' test")
        self.assertEqual(verify["run"], "python scripts/ontology/check_d7_report.py")

    def test_missing_report_fails(self):
        with self.assertRaises(FileNotFoundError):
            check_report(Path(__file__).with_suffix(".missing.xml"))

    def test_requires_parity_even_when_other_tests_pass(self):
        check_report(self.report(PARITY))
        with self.assertRaisesRegex(ValueError, "did not run"):
            check_report(self.report("exactSnakeCaseMatchesPassThrough"))

    def test_rejects_skipped_d7(self):
        with self.assertRaisesRegex(ValueError, "zero skipped"):
            check_report(self.report(PARITY, skipped=1))

    @staticmethod
    def report(name, skipped=0):
        return StringIO(f'<testsuite skipped="{skipped}" failures="0" errors="0">'
                        f'<testcase name="{name}"/></testsuite>')
