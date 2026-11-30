# Proposal: reading precision alignment and meaning bands on the tiles

Status: **proposal for Nate, 2026-11-29 (Cowork).** Trigger: Nate, 2026-11-29 23:18 CST, after the Starlink energy tile read "83.23942919205 96 kWh" and humidity had been rounded while temperature and power had not: align the digits, and show what a reading means (good, alright, normal but high, normal but low, outside normal but still fine), driven by the ontology. Ownership: Code implements, Codex reviews, Cowork sequences and merges. No ontology YAML, schema or device change is made by this document.

## 1. Finding

1. **Precision.** `ui/src/readingFormat.js` (W-174) already defines humidity 0, temperature 1 (fixed), power 2, energy 3, current 3, voltage 2 decimals. The Monitoring electrical tiles never call it: `electricalValue` in `ui/src/electricalMonitoring.js` concatenates `attributes[field] + ' ' + unit`, so a raw float prints in full. The Starlink "83.23942919205 96 kWh" is this path, not a missing rule. Temperature tiles in `kpiTileFor` are already rounded through `fmtTemp`; the device detail view leaves electrical keys "as reported" on purpose (`DETAIL_ATTRIBUTE_FIELDS`), which is now the wrong call for a person reading it.
2. **Meaning.** The design exists and is large: [measurement attention framework](2026-10-22-measurement-attention-framework.md) section 10 (vocabulary Normal / Watch / Alert plus an independent reporting status, about 50 range profiles in 10.5), the W-109 presentation matrix, the W-111 token checks, and the CSS cues keyed on `data-attn` (`styles.css` around line 2703). What does not exist is the join: no tile computes a band from a profile, so `data-attn` is only set by the older device-state classes (ALARM, warn) and only in the Signal theme. W-98 (the build) is still "proposed". The bands Nate described map onto the spec as follows.

| Nate's wording | Spec state | Today |
|---|---|---|
| good, normal | Normal | not shown |
| alright, normal but high or low | Watch, with a direction word (High, Low) | not shown |
| bad | Alert | only for device alarms and the older warn/critical classes |
| outside normal but still good | not in the spec: needs a decision (section 3) | none |
| no opinion yet | Unclassified (never green) | shown as a plain number |

## 2. Slices

| Slice | Content | Needs |
|---|---|---|
| P1 precision, one PR | `electricalValue` and every tile or detail path that prints power, energy, current, voltage through `formatReading`; add `energy` unit-aware rounding (kWh); device detail rounds electrical keys; Family Hub and guest views included; tests pin "83.23942919205 96" style inputs, trailing zeros, "unavailable" strings, negative and tiny values. Stored values, API payloads, CSV export and rule evaluation unchanged. | nothing: a repair, can start |
| P2 band engine (UI, pure function) | `bandFor(profileId, value, observedAt, now)` returns `{state: normal|watch|alert|unclassified|stale, direction: low|high|null, label, profileId, version}` per framework 4 and 10.5: boundary inclusion as written, evaluated before display rounding, missing or non-finite never normal, a stale reading never green, last known alert kept with its time. Profiles come from a versioned data file generated from the ontology, not hard-coded in App.jsx. | P1 not required; B2 profile format (ratified 27 Nov) |
| P3 first tiles | Indoor humidity (`indoor-rh`), temperature (`ambient-local`), freeze (`freeze-precaution`), CO2 (`co2-ventilation`), battery and LQI (local rules already in use). Tile shows the band as label plus the existing W-109 cue (border pattern, icon, corner cue), never hue alone, and a one-line "why": "Watch, high: above 50% (EPA preferred range 30 to 50%)". Tap shows source, profile version, review date. Signal theme first, other themes only after W-111 passes. | P2; Nate review of mockups (W-109 open) |
| P4 air quality | PM2.5 and VOC/NOx once the SEN66 slices land (lane 2 and 3): PM2.5 stays Unclassified until a valid 24 h aggregate exists, VOC and NOx use the Sensirion relative-index bands, never ppm or AQI. | SEN66 PM2.5 and VOC/NOx merged |
| P5 derived and standards | Dew point, absolute humidity and AQI named-method profiles through the B3 derived-service path; the "row and column" standards model (W-168). | B2 build; W-104 source verification |
| P6 history | Sensor History draws the profile bands as shaded ranges behind the line (same data as the tile, so a spike like the spray-foam event reads as "left Normal at 14:20"). | P3 |

## 3. Decisions for Nate (one word each)

1. **"Outside normal but still good."** The spec has three states. Proposal: keep three, and express "high but fine" as Watch with the word "Normal range exceeded, no action needed" only where a profile says the Watch band is informational (for example CO2 800 to 1000 ppm in the Canadian 24 h reference). Alternative: add a fourth state "Acceptable". A fourth state costs a hue, a pattern and an icon in W-109 and W-111, and weakens "Watch means look at it". Recommendation: three states plus a per-profile Watch wording.
2. **Which profile is the default where two disagree** (for example RH 60% mold line versus a comfort range). Recommendation: the spec's single local profile per measurement and context, shown with its source; alternatives selectable later, never silently.
3. **First pilot set** for P3. Recommendation: humidity, temperature, CO2, freeze, battery, since all five profiles are already fully specified and the foam work makes humidity and CO2 the live interest.
4. **Source gate.** The spec records no OSHA, ASHRAE or building-code source yet (W-168). Recommendation: P3 ships only profiles whose source is already registered (EPA RH, MDH and HSE CO2, local freeze, local battery and LQI); OSHA and HVAC-code profiles wait for W-104 verification rather than being typed from memory.

## 4. Not done here

No tile, token, profile value or ontology file is changed by this document. Range numbers above come from section 10.5 of the framework and are proposals pending its ratification; "Normal" means only that profile's criterion, never "safe air".
