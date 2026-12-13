"""W-235: regenerate four isolated RH inputs for the independent evaluator test.

Usage: python scripts/ontology/attention_mutants.py <output-directory>
"""
import argparse
from pathlib import Path
from tempfile import TemporaryDirectory

import generate_attention_profiles as ga


def replace_once(text, old, new):
    """Fail on source drift instead of producing a silent control or changing multiple rows."""
    if text.count(old) != 1:
        raise ValueError(f"Expected one mutation target: {old!r}")
    return text.replace(old, new)


def variants(source, ontology):
    # Start each variant from the same LF-normalized inputs. Preserve comments and unrelated YAML.
    yield "control", source, ontology

    edge = replace_once(source, '"[30, 50]"', '"[30, 51]"')
    yield "boundary", replace_once(edge, '"(50, 60)"', '"(51, 60)"'), ontology

    # Keep both unit declarations consistent so regeneration succeeds despite the wrong unit.
    profile = replace_once(source, 'element: humidity_percent\n    unit: "%"',
                           'element: humidity_percent\n    unit: "g/m3"')
    reported = replace_once(ontology, 'semantic_field: humidity\n      unit: "%"',
                            'semantic_field: humidity\n      unit: "g/m3"')
    yield "unit", profile, reported

    yield "binding", replace_once(source, "bindings: [z2m-temp_kitchen]",
                                  "bindings: [z2m-w235-other]"), ontology


def write_bundles(output):
    output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output) as tmp:
        stage = Path(tmp)
        for name, source, ontology in variants(ga.lf_text(ga.SOURCE), ga.lf_text(ga.ONTOLOGY)):
            work = stage / name
            work.mkdir()
            profile_path = work / "attention-profiles.yaml"
            ontology_path = work / "ontology.yaml"
            profile_path.write_bytes(source.encode("utf-8"))
            ontology_path.write_bytes(ontology.encode("utf-8"))
            rendered = ga.generate(profile_path, ontology_path)
            (stage / f"{name}.json").write_bytes(rendered.encode("utf-8"))

        # Publish only after all four inputs have passed the real generator.
        for bundle in stage.glob("*.json"):
            bundle.replace(output / bundle.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output_directory", type=Path)
    write_bundles(parser.parse_args().output_directory)
