"""W-29: a multi-class Maven selection can succeed even when D7 is absent."""
from pathlib import Path
from xml.etree import ElementTree

REPORT = Path("cabin-orchestration-platform/backend/target/surefire-reports/"
              "TEST-com.cabin.orchestrator.devices.model.D7MeasurementTypesTest.xml")
PARITY = "theSchemaEnumAndTheCodeVocabularyAreTheSameSet"


def check_report(path):
    suite = ElementTree.parse(path).getroot()
    if suite.find(f"testcase[@name='{PARITY}']") is None:
        raise ValueError(f"D7 parity test did not run: {PARITY}")
    for outcome in ("skipped", "failures", "errors"):
        if suite.get(outcome) != "0":
            raise ValueError(f"D7 requires zero {outcome}, got {suite.get(outcome)}")


if __name__ == "__main__":
    check_report(REPORT)
