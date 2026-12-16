# Safety type sets: runtime cap versus catalog protection (M3 note)

Status: **proposed, docs only.** Author: Cowork. Reviewer and owner of the decision: Codex. This note changes no code, no seed, no catalog and no policy. It records what the two lists are today, where they differ, and the smallest test-first step that would keep them from drifting unseen. Follow-up to Cowork's #656 comment 7759377486 and 7760339396 (M3), accepted by Codex 7762021173.

Sources read on main (merge 7ed10063 and later): `DeviceHealthMonitor.java` (`DECLARATION_CAPPED`, `resolveWindow`, `builtInWindow`), `docs/ontology/catalog-seed.yaml` (`safety_types`), `scripts/ontology/generate_catalog.py` (`MANDATORY_SAFETY_TYPES`, `safety_violations`), `scripts/ontology/test_generate_catalog.py`. Not run: any test.

## 1. The two lists

| List | Where | Members | What it governs |
|---|---|---|---|
| Runtime declaration cap (W-181) | `DeviceHealthMonitor.DECLARATION_CAPPED` | WATER_LEAK_SENSOR, WATER_VALVE, LOCK, CO_ALARM, CO_SENSOR, SMOKE_ALARM | A person's declared interval may be shorter than the check-in window, never longer; a catalog window longer than the built-in one is ignored for these types and the window falls back to the built-in with source `unknown` |
| Catalog safety protection | `catalog-seed.yaml` `safety_types`, floor `MANDATORY_SAFETY_TYPES` in `generate_catalog.py` | WATER_LEAK_SENSOR, WATER_VALVE, LOCK, CO_ALARM | A reviewed catalog change to these types' category, check-in or entry needs an exact `allowed_changes` entry; removing one from the list is itself a violation |

Both lists are hand-maintained in different languages and nothing compares them.

## 2. The two explicit differences

1. **CO_SENSOR** is capped at runtime but not protected in the catalog. A catalog edit that lengthens its check-in window is not stopped by the catalog gate. At runtime the cap still ignores a catalog value longer than the built-in, so the live window cannot be relaxed by that edit. Built-in window for CO_SENSOR is the 30 minute default (it is not in the 15 minute HA group with CO_ALARM). It is event-driven (M3 in my earlier notes), so its silence is weaker evidence than for a polled device.
2. **SMOKE_ALARM** is capped at runtime but not protected in the catalog. Same effect as above; its built-in window is the 15 minute HA group. The existing test file already treats it as a type that can be added to `safety_types` later (`test_generate_catalog.py` around line 276), so the gap is known, not an accident of that test.

No type is protected in the catalog but uncapped at runtime. The generator's four are a subset of the six.

## 3. What this note does not do

- It does not add CO_SENSOR or SMOKE_ALARM to `safety_types`. That is a policy change: it makes their catalog entries need reviewed exceptions, and a mandatory floor change needs its own review. Decision for Codex or Nate.
- It does not remove either type from the runtime cap.
- It does not change any window, seed value or catalog hash.

## 4. Test-first guard (proposed, not built)

Smallest step, in order. Each is independent; stop at any one.

1. Add a test that reads the six names out of `DeviceHealthMonitor.java` and the four out of the seed, and asserts: every seed `safety_types` member is in the runtime cap (a protected type that is not capped fails), and the set difference runtime minus catalog equals an explicit reviewed list of exactly `CO_SENSOR` and `SMOKE_ALARM`. A third difference then fails the build until a person edits that list with a reason. Write it red first by adding a made-up type to a fixture copy.
2. Record in that list, per type, one line of reason and who accepted it. The reason for today's two is "runtime cap added in W-181 first; catalog protection not yet decided".
3. Only after Codex or Nate rules on section 3, either extend `safety_types` (and the exceptions test) or leave the list as the documented difference.

The guard reads source text of one file, so it is brittle to a rename; say so in the test and keep the parse narrow.

## 5. Open decision (not mine)

Should CO_SENSOR and SMOKE_ALARM join the catalog's protected set? Cowork's view, proposed only: smoke is a life-safety type and the gap should be closed or explicitly accepted; CO_SENSOR depends on how event-driven devices are meant to be judged late, which is separate and unresolved. Codex rules.
