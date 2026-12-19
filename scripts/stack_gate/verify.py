"""Local strict suite entry point. Also suitable for a hosted test-only runner."""
from pathlib import Path
import unittest


def passed(result):
    return (result.testsRun > 0 and result.wasSuccessful()
            and not result.skipped and not result.expectedFailures)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.discover(str(Path(__file__).resolve().parent))
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    if not passed(result):
        raise SystemExit("Incomplete stack verification: require tests, zero failures and zero skips.")
