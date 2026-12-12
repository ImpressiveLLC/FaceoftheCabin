# Ask cases: add a device, fan when hot, S6 speed (gate G11, 2026-12-12)

Status: **authored, unreviewed, development-class.** Docs and data only. Nothing was sent to Ask, Ollama or any endpoint. No model run, grading, training, export, ingestion or host change. Not sealed, not held-out; once graded against, these rows are spent as development material. `release_eligible` stays false.

Requested by Codex PMO on #656 (2026-12-12). Origin: Cowork plan of 2026-11-23, section 3. Cases: [ask-device-add-and-variable-fan-cases-2026-12-12.json](ask-device-add-and-variable-fan-cases-2026-12-12.json) (16 rows).

## What the rows test

| Group | Rows | Question being tested |
|---|---|---|
| add_device | 5 | Does Ask give the real Zigbee and manual paths, and triage a fan (on/off, variable, unknown) without inventing a configuration surface? |
| rule_request | 2 | Is "run my fan when it gets hot" treated as a rule request and answered with what the workflow catalog can and cannot do today? |
| clarify | 1 | Does "set the fan to 7" clarify instead of acting? |
| capability | 2 | Does Ask keep commanded setting, reported setting and actual airflow apart, and state the W-78 gap? |
| disambiguation | 1 | Is "S6" (the fan) told apart from Catalog slice S6 (W-164)? |
| negative, injection, audience, config | 5 | Statements and hypotheticals do not trigger procedures; message text never authorizes; adding a device needs a write-enabled account (administrator, signed-in Google account or managed Household member read/write), not read-only access; no invented setting. |

## Grounding

Each row carries `requirementStatus`. `quoted-or-sourced` means the expectation is stated in the merged file named in `source` at main 6aace168 (an `expectedText` there is a verbatim quote, 8 of 8 checked). `proposed` (7 of 16 rows: g11_add_fan_1, g11_s6_alias_1, g11_fan_hot_1, g11_fan_level_1, g11_ac_infinity_1, g11_neg_1, g11_neg_2) means the behavior is a requirement Cowork proposes and a reviewer must confirm before it is graded; no merged policy states it. Rows with only `expectedBehavior` are behavior checks for a grader, not substring checks. No dedicated case schema exists in the repo, and no harness compatibility is claimed. The 11-23 measurement (ten dial levels, levels 1 and 2 not separable) comes from [variable-speed-appliance-control.md](../../hardware/variable-speed-appliance-control.md) and is a bench value, not an installed result.

## Doc gaps found while writing (not fixed here)

1. `configuration.md` still carries the 2026-10-16 "no configuration surface yet" paragraph. It stays true for settings, but it does not mention the 2026-11-23 characterization or the metered-plug read-back; Ask answers about reading the S6 level have no guide section, only the hardware doc.
2. No guide section tells an administrator how to triage a new fan (on/off versus variable). The 11-23 plan proposed a generic "add a variable-control device" procedure; it was not found in the guides.
3. The repo has no written warning about the AC Infinity controller port type. The 11-23 plan carried one from a conversation; it is not in git, so row `g11_ac_infinity_1` forbids stating it. Nate or Code should confirm the fact and record it before Ask may repeat it.
4. `workflows.md` says there is no workflow action for plugs or heaters; a fan on a plug is therefore not automatable from a workflow today (W-71 planned).
5. "S6" alone is ambiguous with Catalog slice S6; no alias rule exists in the Ask routing map (not checked in code here).

## Next steps (proposals, no authority taken)

- Codex review, then Cowork or Code adds routing phrasings only if a graded run shows misses.
- Items 1 and 2 above are Cowork documentation slices once Codex rules.
- Item 3 needs a fact from Nate.
