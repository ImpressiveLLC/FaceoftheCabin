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

## 3. Decisions (Nate, 2026-11-29 23:2x CST, answered in chat)

1. **Three states.** Normal / Watch / Alert (plus Unclassified and stale). "High but still fine" is Watch with softer per-profile wording ("above normal, no action needed"). No fourth state.
2. **One default range per reading and context, with its source shown.** Alternatives selectable later, never silently.
3. **Pilot tiles:** humidity, temperature, CO2, freeze, battery.
4. **No source gate; research then vote (replaces the earlier "registered sources only" proposal).** Nate: no evaluation until there is a real product to evaluate, so the result is implemented, not held for review.
   - a) **Candidates from work already done.** Pull the deep-researched thresholds in framework section 10.5 and its source register (10.4) as the leading candidate for each profile.
   - b) **Unknowns.** For every profile with no adopted range, deep-dive user-driven implementations and commercial product or service thresholds (for example consumer air-quality monitors, building-automation and HVAC vendor defaults, code and guideline bodies) and record each as a dated, cited candidate.
   - c) **Selection by ranked-choice vote.** When a and b are both covered for a profile, the ontology reviewer panel ranks the candidates and instant-runoff picks the winner. No panel exists in the repository yet, so it is created (section 5). The winner is implemented as the versioned profile.

## 5. Ontology reviewer panel (new, for decision 4c)

- Panel: five independent fresh-context reviewers, each given only the candidate table, sources and the profile's context (never the proposer's conclusion), each with one lens: occupant safety, building science and moisture, HVAC and commercial practice, observer clarity (does the cue read right at a glance), evidence quality and licensing.
- Ballot: a full ranking of every candidate, plus one line of reason per rank and a "none acceptable" option, which leaves the profile Unclassified (never a green default).
- Count: instant-runoff voting; ties broken by the safety lens's ranking, then the earlier source date. Ballots, counts and the winning candidate are committed per profile under `docs/governance/ontology-panel/` with source links and the retrieval date.
- Limits that stay fixed regardless of the vote: a value that is a manufacturer relative index is never shown as a concentration or AQI; a proprietary index is never EPA AQI; "Normal" means only that profile's criterion, never "safe air"; no profile may lower an existing safety alert (leak, freeze below 3.3 C, CO alarm); a range with no usable source stays Unclassified.
- Cost tier: T2 per profile batch (several independent readers). Pilot batch is the five pilot tiles.

## 6. Aurora as a feeder-service source (Nate, 2026-11-29; evidence: Code, #244 comment 7272673511)

The aurora tiles come from the Home Assistant core `aurora` integration, configured for the cabin's own coordinates, polling NOAA every 5 minutes. Facts read from the cabin HA (read-only, no coordinates): the alert threshold option `forecast_threshold` is unset, so the component default of 75 applies; the percent entity carries only `friendly_name`, `state_class` and `unit_of_measurement`; `last_updated` moves only when the value changes, so it is not a source-freshness signal. Consequences for W-177: the alert band is a feeder-configured profile (source: HA config, "alert at 75%"), the tile shows that threshold, and freshness stays "NOAA estimate, freshness unknown" until a source timestamp is available. Site binding is shown as the cabin's. The comparison line in the integration's binary sensor was not read and is a verification item before the band is implemented. Update 2026-11-30: PR #648 verified it from the Home Assistant core `dev` branch (`data > threshold`, strictly greater, so 75 is not an alert and 76 is); the version installed on the cabin host was not read.

## 4. Not done here

No tile, token, profile value or ontology file is changed by this document. Range numbers in section 1 come from section 10.5 of the framework and are leading candidates for the vote, not adopted values; "Normal" means only that profile's criterion, never "safe air".
