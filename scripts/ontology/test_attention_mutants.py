"""W-235: verify the regenerated inputs independently of the JS evaluator."""
import copy
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import attention_mutants
import generate_attention_profiles as ga


class AttentionMutantsTest(unittest.TestCase):
    def test_missing_or_duplicate_boundary_target_is_rejected(self):
        source = ga.lf_text(ga.SOURCE)
        ontology = ga.lf_text(ga.ONTOLOGY)
        for changed in (source.replace("[30, 50]", "[30, 49]"), source + source):
            with self.assertRaisesRegex(ValueError, "Expected one mutation target"):
                list(attention_mutants.variants(changed, ontology))

    def test_independent_regenerations_with_exact_deltas(self):
        oracle = ga.ROOT / "docs/governance/verification/measurement-attention/oracle-cases.json"
        original = {p: p.read_bytes() for p in (ga.SOURCE, ga.ONTOLOGY, ga.OUTPUT, ga.CATALOG, oracle)}
        generate = ga.generate
        calls = {}

        def observe(source, ontology):
            self.assertNotIn(source.resolve(), original)
            self.assertNotIn(ontology.resolve(), original)
            self.assertNotIn(source.parent, calls)
            self.assertEqual(source.parent, ontology.parent)
            rendered = generate(source, ontology)
            self.assertEqual(json.loads(rendered)["sourceSha256"], hashlib.sha256(source.read_bytes()).hexdigest())
            calls[source.parent] = rendered
            return rendered

        with TemporaryDirectory() as tmp:
            out = Path(tmp) / "bundles"
            with patch.object(ga, "generate", side_effect=observe):
                attention_mutants.write_bundles(out)
            self.assertEqual({p.name for p in out.iterdir()},
                             {"control.json", "boundary.json", "unit.json", "binding.json"})
            self.assertEqual(len(calls), 4)
            self.assertTrue(all(not directory.exists() for directory in calls))
            files = {p.stem: p.read_bytes().decode("utf-8") for p in out.iterdir()}
            self.assertCountEqual(files.values(), calls.values())
            self.assertEqual(files["control"], ga.lf_text(ga.OUTPUT))

        for path, before in original.items():
            self.assertEqual(path.read_bytes(), before, path)

        bundles = {name: json.loads(text) for name, text in files.items()}
        hashes = {bundle.pop("sourceSha256") for bundle in bundles.values()}
        self.assertEqual(len(hashes), 4)
        control = bundles.pop("control")
        for name, actual in bundles.items():
            with self.subTest(mutant=name):
                expected = copy.deepcopy(control)
                rh = expected["profiles"]["indoor-rh"]
                if name == "boundary":
                    rh["bands"][1]["max"] = 51
                    rh["bands"][2]["min"] = 51
                elif name == "unit":
                    rh["unit"] = "g/m3"
                    expected["measurements"]["humidity_percent"]["unit"] = "g/m3"
                    index = json.dumps(expected["measurements"], sort_keys=True, separators=(",", ":"), ensure_ascii=False)
                    expected["measurementsSha256"] = hashlib.sha256(index.encode()).hexdigest()
                elif name == "binding":
                    rh["bindings"] = ["z2m-w235-other"]
                self.assertEqual(actual, expected)
