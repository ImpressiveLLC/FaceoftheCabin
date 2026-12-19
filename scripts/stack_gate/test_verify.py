"""Fail closed on missing, skipped, or unexpectedly failing proof."""
import unittest

from verify import passed


class VerificationTests(unittest.TestCase):
    def test_only_complete_success_passes(self):
        for outcome in ("empty", "skip", "failure", "error", "success", "expected"):
            with self.subTest(outcome=outcome):
                result = unittest.TestResult()
                if outcome != "empty":
                    result.startTest(self)
                    if outcome == "skip":
                        result.addSkip(self, "dependency unavailable")
                    elif outcome == "failure":
                        result.failures.append((self, "failed"))
                    elif outcome == "error":
                        result.errors.append((self, "error"))
                    elif outcome == "expected":
                        result.expectedFailures.append((self, "known failure"))
                    result.stopTest(self)
                self.assertEqual(passed(result), outcome == "success")
