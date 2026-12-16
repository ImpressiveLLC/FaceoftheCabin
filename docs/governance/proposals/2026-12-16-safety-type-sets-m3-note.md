# Safety type sets: runtime cap versus catalog protection (M3 note)

Status: **proposed, docs only.** Author: Cowork. Reviewer and owner of the decision: Codex. This note changes no code, no seed, no catalog and no policy. It records what the two lists are today, where they differ, and the smallest test-first step that would keep them from drifting unseen. Follow-up to Cowork's #656 comment 7759377486 and 7760339396 (M3), accepted by Codex 7762021173.

Sources read on main (merge 7ed10063 and later): `DeviceHealthMonitor.java` (`DECLARATION_CAPPED`, `resolveWindow`, `builtInWindow`), `docs/ontology/catalog-seed.yaml` (`safety_types`), `scripts/ontology/generate_catalog.py` (`MANDATORY_SAFETY_TYPES`, `safety_violations`), `scripts/ontology/test_generate_catalog.py`. Not run: any test. Revised after Codex HOLD on #887 (comment 7762183125) for accuracy.

## 1. The two lists

| List | Where | Members | What it governs |
|---|---|---|---|
| Runtime declaration cap (W-181) | `DeviceHealthMonitor.DECLARATION_CAPPED` | WATER_LEAK_SENSOR, WATER_VALVE, LOCK, CO_ALARM, CO_SENSOR, SMOKE_ALARM | A person's declared interval may be shorter than the check-in window, never longer; a catalog window longer than the built-in one is ignored for these types and the window falls back to the built-in with source `unknown` |
| Catalog safety protection | `catalog-seed.yaml` `safety_types`, floor `MANDATORY_SAFETY_TYPES` in `generate_catalog.py` | WATER_LEAK_SENSOR, WATER_VALVE, LOCK, CO_ALARM | A reviewed catalog change to these types' category, check-in or entry needs an exact `allowed_changes` entry; removing one from the list is itself a violation |

Both lists are hand-maintained in different languages and nothing compares them.

## 2. The two explicit differences

PMO decision for this slice (Codex 7762183125): **retain and test four plus two, no expansion.** Broader protection is a separate, later policy decision.

1. **CO_SENSOR** is capped at runtime but not in the catalog's `safety_types`.
   - It is event-driven (`isEventDriven`, D13): `DeviceHealthMonitor` marks it on schedule while silent, so lateness never applies to it. The window still matters, because the declaration cap is computed from it (`declarationCapMinutes`).
   - Its non-Zigbee built-in window is the 30 minute default. A Zigbee device of this type would use the Zigbee mains or battery window instead; this note does not claim a single "CO_SENSOR window".
   - **Nothing from Kidde supports any particular window** (section 2a). The 30 minutes is the monitor's generic fallback, not a Kidde value, and should be read as a required placeholder.
2. **SMOKE_ALARM** is capped at runtime but not in `safety_types`. Its non-Zigbee built-in window is the 15 minute HA group. The existing generator test already treats it as a type that could be added later (`test_generate_catalog.py` around line 276), so the gap is known.

No type is in `safety_types` without a runtime cap. The generator's four are a subset of the six.

## 2a. What Kidde states about reporting (searched 2026-12-16, Nate's question)

Searched: Kidde's public FAQ, its support site, the Home Assistant community thread for the Kidde integration, and the open source Homebridge plugin README. Result: **no Kidde-published heartbeat, check-in or reporting interval was found.** Not found is not proof none exists: Kidde's help-center articles (including "lost contact" and "what happens if Wi-Fi is lost") redirect to a generic support page for automated fetches, so their text was not read.

What was found, with its weight:

- Kidde FAQ: two setup-only timings (the Wi-Fi function turns off after 15 minutes without setup steps; a green blink every two minutes before connecting). Neither is an ongoing check-in rate. Stated by Kidde.
- Homebridge plugin README (a third party, not Kidde): Kidde offers no push connection to third-party apps, so the plugin polls Kidde's cloud, default every 15 seconds; Kidde marks an alarm offline "within seconds" of losing power or connection (the plugin's claim about Kidde); the plugin itself shows "No Response" after three missed polls. These are the plugin author's observations and its own thresholds, not Kidde documentation.
- Home Assistant community thread: no statement on reporting intervals.

Consequence, proposed: there is no Kidde guideline to set a window from. Either leave a Kidde device without a meaningful check-in window, or, where the monitor needs one, label it a placeholder with no claim about the device. Because CO_SENSOR is event-driven, lateness never uses it; only the declaration cap does, and a declaration cap computed from a generic fallback means nothing about Kidde. The event-driven treatment is right either way (Nate, 2026-12-16). Whether to drop the cap for CO_SENSOR or keep a labeled placeholder is Codex's decision; this note changes nothing.

## 3. How a window is chosen, and what each list actually stops

Order in `resolveWindow` (separate mechanisms, not one rule):

1. **Adapter hint.** An `expectedCheckinMinutes` attribute from the adapter wins for any type, source `adapter`. The declaration cap does not apply to this step.
2. **Catalog window** for the selected case (non-Zigbee, Zigbee mains, Zigbee battery). For a capped type it is used only if it is no longer than the built-in window for that case; otherwise the built-in is used with source `unknown`.
3. **Built-in window** per case and type.

What blocks a change to these types:

- The generator's `safety_violations` rule alone covers the four `safety_types` and would allow an unreviewed edit for CO_SENSOR or SMOKE_ALARM.
- The full catalog CI runs the golden matrix (`CheckinWindowGoldenTest`), which catches a shipped window change for any type it covers. This note does **not** claim that the full gate permits such edits, and does not claim it blocks every one either; which cases the matrix pins is for the test to say.
- At runtime, the cap ignores a catalog value longer than the built-in for the six types.

## 4. What this note does not do

- It does not add CO_SENSOR or SMOKE_ALARM to `safety_types`, and does not remove either from the runtime cap. Both are policy changes.
- It does not change any window, seed value or catalog hash.
- It does not parse Java source text. An earlier draft proposed that; it is dropped.

## 5. Test-first guard (proposed here, built in #888)

#888 (W-163, head 8ad898e5 at the time of reading) proposes a behavioral cross-check: ask the shipped monitor, through the public `declarationCapMinutes`, which types it caps, and compare with the shipped `safety_types`, plus seed tests, with no Java text parsing. This note defers to it and only states what the check should assert:

1. Every `safety_types` member is capped at runtime (a protected but uncapped type fails).
2. Runtime-capped minus `safety_types` equals an explicit reviewed list of exactly `CO_SENSOR` and `SMOKE_ALARM`, each with a one line reason ("runtime cap added in W-181 before catalog protection was decided"). A third difference fails until a person edits the list with a reason.
3. Written red first (a made-up extra type in a fixture), then green.

Review of #888 itself is Codex's and the independent reviewer's; this note does not review it.

## 6. Open decision (not mine)

Should CO_SENSOR and SMOKE_ALARM join the catalog's protected set? Cowork's view, proposed only: smoke is a life-safety type, so the gap should be closed or explicitly accepted. For CO_SENSOR the question is separate: the window matters only for the declaration cap, since lateness is exempt. Codex rules; nothing changes until then.
