# W-177 candidate meaning bands, five pilot profiles

Retrieval date for every web source below: 2026-11-30 (fetched this session unless marked). Candidate 1 of each profile is quoted from `docs/governance/proposals/2026-10-22-measurement-attention-framework.md` section 10.5 (repo main d1b5053f). The meaning-bands proposal (`2026-11-29-reading-precision-and-meaning-bands.md`) exists only on branch `cowork/reading-bands-deep-dive`, not on main; read from there. Its sections 3 and 5 set the rules used here: three states plus Unclassified, one default range per reading and context, research then ranked-choice vote, "Normal" means only that profile's criterion, no profile may lower an existing safety alert, no ppm/AQI conversion of relative indices.

Notation: `[a,b]` includes both bounds, `(a,b)` excludes them. "Edge rule UNSTATED" means the publisher gave a number without saying which side includes it. Type: HL health limit, CF comfort range, BD building-damage/mold control, UX product default.

Sources that could not be re-fetched this session (permission prompts unanswered): EPA biological contaminants page, HSE CO2 monitors page, Red Cross frozen pipes page, Wikipedia ASHRAE 55, Minnesota Dept. of Health CO2 page. Their entries are marked "repo-quoted, not re-fetched".

---

## 1. Indoor relative humidity (%)

| # | Band edges (Normal / Watch / Alert) | Publisher, URL | Type | Applicability |
|---|---|---|---|---|
| 1 | Normal [30,50]; Watch [0,30) dry and (50,60); Alert [60,100]. Ref `epa-rh`. Framework 10.5 `indoor-rh`. | EPA, https://www.epa.gov/indoor-air-quality-iaq/biological-contaminants-and-indoor-air-quality (repo-quoted, not re-fetched) | BD/CF mix, local mapping | Occupied or unoccupied indoor; not attic/duct/outdoor RH. |
| 2 | Recommended 20%-60% (no Watch/Alert; edge rule UNSTATED). Status: a recommendation in OSHA's Technical Manual; OSHA says it has no regulation on temperature/humidity in offices. | OSHA interpretation letter 2003-02-24, https://www.osha.gov/laws-regs/standardinterpretations/2003-02-24 | CF (workplace guidance) | Occupied office context; wide, low value for a cold-climate cabin in winter. |
| 3 | Optimal 30%-50% with the target lowered in cold weather; examples only: outdoor 10 -> indoor 30%, outdoor 20 -> indoor 35% (outdoor unit not stated on the page, so the table is UNVERIFIED for Wisconsin use). | Emerson Sensi, https://sensi.emerson.com/en-us/blog/winter-home-humidity | UX/CF (thermostat vendor blog) | Occupied heated home in winter; the cold-weather lowering is relevant to Wisconsin (window condensation). |
| 4 | Awair optimal 40%-50% RH; deviations outside it reduce the Awair Score; per-factor cutoffs not published on the page. Color scale (green/yellow/orange/red/purple) applies to the overall score, not humidity alone. | Awair, https://support.getawair.com/hc/en-us/articles/19504367520023 | UX default | Occupied; narrow range, would flag most winter cabin readings. |
| 5 | Mold-growth risk "more than ~70%" at a cold surface; condensation at 100%. Applies to the calculated RH near the coldest surface, not room-air RH. | Home Assistant `mold_indicator` integration docs, https://www.home-assistant.io/integrations/mold_indicator | BD (calculated) | Unoccupied seasonal cabin with cold surfaces: relevant, but needs indoor and outdoor temperature, not RH alone. |
| 6 | Mold Risk Index levels 1/2/3 = growth begins after 8+ weeks / 4-8 weeks / under 4 weeks; no numeric RH cutoffs on the README; metric only; designed for unheated enclosed spaces. | Community custom integration, https://github.com/Strixx76/mold_risk_index/blob/master/README.md | BD (community) | Unheated spaces; time-to-growth, not an instantaneous band. |

---

## 2. Indoor ambient temperature (occupied room)

| # | Band edges | Publisher, URL | Type | Applicability |
|---|---|---|---|---|
| 1 | Normal [15.5, 26.6] C; Watch [3.3, 15.5) and (26.6, 35]; Alert (-inf, 3.3) and (35, inf). Ref `local-ontology`; local policy, not a health or device standard. Framework 10.5 `ambient-local`. | FaceoftheCabin ontology (local) | Local operational | Occupied indoor ambient. |
| 2 | Recommended 68-76 F (20-24.4 C); edge rule UNSTATED; a recommendation, not an enforceable standard. | OSHA letter 2003-02-24, https://www.osha.gov/laws-regs/standardinterpretations/2003-02-24 (also cited by Meraki, https://documentation.meraki.com/IoT/MT_-_Sensors/Operate_and_Maintain/Air_Quality_Metrics_Explained) | CF | Workplace; occupied. |
| 3 | Comfortable 67-82 F, attributed by Kidde to ASHRAE 55. Underlying ASHRAE 55 operative-temperature numbers were NOT verified (the ASHRAE fact sheet fetched gave no numbers); treat the ASHRAE attribution as UNVERIFIED. | Kidde, https://www.kidde.com/support/smart-products/thermal-comfort-tracking | UX/CF | Occupied; very wide upper end. |
| 4 | Awair optimal 20-25 C (68-77 F); deductions outside; per-factor cutoffs unpublished. | Awair, https://support.getawair.com/hc/en-us/articles/19504367520023 | UX default | Occupied. |
| 5 | Ecobee low-temperature alert is user-adjustable 35-68 F (1.5-20 C) or Off; no default stated on the page. Not a band, but shows a vendor's allowed alert range. | ecobee manual via ManualsLib, https://www.manualslib.com/manual/744513/Ecobee-Smart.html?page=18 (old model manual, date UNVERIFIED) | UX | Thermostat alert, not occupied comfort. |

ASHRAE 55 itself: not retrieved (ashrae.org fact sheet had no numbers; Wikipedia fetch was blocked). No ASHRAE 55 band is recorded.

---

## 3. CO2, indoor ventilation (ppm)

| # | Band edges | Publisher, URL | Type | Applicability |
|---|---|---|---|---|
| 1 | Normal [0,1000); Watch [1000,1500]; Alert (1500, inf). Refs `mdh-co2`, `hse-co2`. Framework 10.5 `co2-ventilation`. | MDH https://www.health.state.mn.us/communities/environment/air/toxins/co2.html and HSE https://www.hse.gov.uk/ventilation/using-co2-monitors.htm (both repo-quoted, not re-fetched) | Ventilation proxy | Occupied room; unoccupied cabin reads outdoor-level, so bands rarely trigger. |
| 1b | Companion in framework: `co2-ca-24h` Normal [0,800); Watch [800,1000]; Alert (1000, inf), 24 h mean. | Health Canada ref `hc-co2` | HL-style guideline | 24 h average only. |
| 2 | Long-term guideline limit 1,000 ppm, 24-hour average. No short-term limit set. Replaces the 1987 range of 3,500 ppm. One quote: "The recommended long-term exposure limit for CO2 is 1,000 ppm (based on a 24-hour average)." Re-fetched and confirmed. | Health Canada, https://www.canada.ca/en/health-canada/services/publications/healthy-living/residential-indoor-air-quality-guidelines-carbon-dioxide.html | HL guideline (residential) | Occupied home; not for single readings. |
| 3 | NIOSH REL 5,000 ppm TWA, 30,000 ppm STEL; IDLH 40,000 ppm. | CDC/NIOSH, https://www.cdc.gov/niosh/idlh/124389.html | HL (occupational) | Toxicity limit, far above ventilation concern; only useful as a ceiling, not a Watch edge. |
| 4 | ASHRAE position: 1000 ppm is not a Standard 62.1 requirement; 62.1 CO2 setpoints are for demand-control ventilation and "not intended to be and should not be used as indicators of IAQ." No band. | ASHRAE position brief, https://www.ashrae.org/file%20library/about/government%20affairs/public%20policy%20resources/briefs/indoor-carbon-dioxide--ventilation-and-indoor-air-quality.pdf | Constraint on use of 1000 | Applies to all CO2 candidates: a 1000 ppm edge is a screening convention. |
| 5 | Aranet4 default "human mode": Green under 1000; Yellow 1000-1400; Red over 1400 (inclusion at edges UNSTATED). User-changeable. Source is a forum answer; official coloured-thresholds help page was not fetched (redirect blocked). | Aranet forum, https://forum.aranet.com/all-about-aranet4/is-it-possible-to-change-color-indication-threshold-levels-for-co2-measurements | UX default | Occupied; closest to candidate 1 with 1400 vs 1500. |
| 6 | Netatmo: Yellow ("could be improved") above 1000; Red ("room should be ventilated") above 2000; green not explicitly defined, "below 1000 for comfort". Page is titled CO sensor, content was about CO2; labelled as returned by the fetch tool. | Netatmo Help Center, https://helpcenter.netatmo.com/hc/en-us/articles/17050796221714-CO-Sensor | UX default | Occupied. |
| 7 | Home Assistant community blueprint "CO2 Progressive Alerts" defaults: Warn 1000 ppm (5 min), Alert 1400 (3 min), Critical 2000 (1 min). Posted by jubnl, 2025-09-27. Has a persistence time. | https://community.home-assistant.io/t/co-progressive-alerts-multi-device-area-aware-cooldown-only-if-home-toggle/934925 | User-driven UX | Occupied; the only candidate with a duration rule. |
| 8 | Awair optimal below 600 ppm (400 or lower ideal); deductions above; cutoffs unpublished. | https://support.getawair.com/hc/en-us/articles/19504367520023 | UX default | Occupied; stricter than all others. |
| 9 | Meraki cites CDC saying CO2 "should be kept below 800 ppm" (secondary citation, CDC original not fetched, UNVERIFIED). | https://documentation.meraki.com/IoT/MT_-_Sensors/Operate_and_Maintain/Air_Quality_Metrics_Explained | UX/secondary | Treat as UNVERIFIED. |

---

## 4. Freeze precaution temperature (seasonal cabin with plumbing)

Note: all candidates are thermostat or ambient-air figures; none proves a pipe is protected. Existing safety alert at below 3.3 C must not be lowered.

| # | Band edges | Publisher, URL | Type | Applicability |
|---|---|---|---|---|
| 1 | Normal [12.77777778, inf) C (55 F); Watch [3.3, 12.77777778); Alert (-inf, 3.3). Refs `local-ontology`, `redcross`. Framework 10.5 `freeze-precaution`. | Local ontology plus American Red Cross https://www.redcross.org/get-help/how-to-prepare-for-emergencies/types-of-emergencies/winter-storm/frozen-pipes.html (repo-quoted, not re-fetched) | Local precaution | Unoccupied cabin. |
| 2 | Keep a vacant home at 55 F or higher in winter; 55 may not suffice with extreme cold or uninsulated plumbing in exterior walls; policies generally cover freeze losses only if reasonable care to maintain heat was taken. | Amica, https://www.amica.com/en/resources/home/maintenance/vacant-home-temperature.html | BD (insurer guidance) | Vacant home; directly relevant. |
| 3 | "Maintain a consistent temperature of 55 F or higher" for a vacant home. | Chubb, https://www.chubb.com/us-en/individuals-families/resources/vacant-but-protected-tips-for-safeguarding-vacant-homes.html | BD (insurer guidance) | Vacant home. |
| 4 | Thermostat "no lower than 55 degrees Fahrenheit (12 degrees Celsius)" when away. | State Farm, https://www.statefarm.com/simple-insights/residence/dont-let-pipes-freeze-and-steps-to-take-if-they-do | BD (insurer guidance) | Away from home. |
| 5 | Nest safety temperature minimum 45 F (7 C): a fixed floor below which the thermostat heats even if off. Source is a Google Nest community thread with staff reply saying 45 gives margin above freezing; Google's official support page did not list numbers, so the 45 F figure is community/staff-forum level. | https://www.googlenestcommunity.com/t5/Nest-Thermostats/NEST-quot-SAFETY-quot-TEMP-45-DEGREES/m-p/350341 ; behavior text at https://support.google.com/googlehome/answer/9249790?hl=en | UX default (equipment fail-safe) | Control floor, not a monitoring band; supports Watch near 7 C. |
| 6 | Ecobee low-temperature alert adjustable 35-68 F (1.5-20 C), no default stated. | ManualsLib ecobee manual (see temperature table) | UX | Alert-range menu only. |

---

## 5. Battery % for sensors

| # | Band edges | Publisher, URL | Type | Applicability |
|---|---|---|---|---|
| 1 | Normal [20,100]; Watch [10,20); Alert [0,10). Ref `local-ontology`. Framework 10.5 `battery-local`. | Local ontology | Local operational | Verify device purpose; not chemistry-aware. |
| 2 | Home Assistant docs tutorial example: sensors below 20 are listed as low; single threshold 20%. | Home Assistant, https://www.home-assistant.io/docs/templating/tutorial-battery-alerts/ | UX (docs example) | Generic. |
| 3 | Blueprint default battery warning threshold 20%, adjustable 5-100 in steps of 5 (sbyx original, grantland fork). | https://gist.github.com/grantland/ab1d363192d9f0512b86d01979513e28 | User-driven | Generic. |
| 4 | "Low Battery Notifications & Actions" blueprint: default warning level 20% (stated by a forum user); a second group threshold exists, default unknown; no critical threshold found. | https://community.home-assistant.io/t/low-battery-notifications-actions/653754?page=33 | User-driven | Generic; user-stated. |
| 5 | Homey: a user reports a 20% alarm that appeared hard coded; confirmed by nobody (a guess). Weak; UNVERIFIED. | https://community.homey.app/t/battery-alarm-does-not-respect-specific-alarm-threshold/68062 | User-driven | Weak. |
| 6 | Zigbee2MQTT / HA `battery_low` boolean: documented only as "almost empty"; no percent threshold defined; HA's battery-low trigger docs say percent sensors should use a separate level trigger. Not a band. | https://www.home-assistant.io/triggers/battery.low/ and https://community.home-assistant.io/t/what-is-the-battery-percentage-threshold-for-battery-low-binary-sensors/431403 | Constraint | Native boolean stays Watch per framework `low-battery`. |
| 7 | Aqara Home app: a low-battery notification exists; staff gave no percentage. No threshold recorded. | https://forum.aqara.com/t/aqara-home-app-low-battery-notifications/70125 | UX | Threshold NOT FOUND. |
| 8 | Tuya, SwitchBot, Govee battery defaults: NOT FOUND. | none | | UNVERIFIED, not searched to exhaustion. |

---

## Evidence-quality note

- Strong (regulator or standards text, fetched): Health Canada CO2, NIOSH CO2, OSHA recommendation letter, ASHRAE position brief (a limit on use, not a band).
- Medium: HA integration docs (mold indicator, battery tutorial), insurer pages for freeze (three agree on 55 F; they are risk guidance, not engineering proof).
- Weak: vendor and forum figures (Aranet forum, Netatmo help, Awair optimal ranges without cutoffs, Sensi examples without unit, Nest forum, ecobee old manual, Homey guesses). Awair, Kidde and Meraki do not publish per-factor band edges, so no Normal/Watch/Alert table can be built from them.
- Not obtainable this session: ASHRAE 55 numeric comfort ranges, EPA/HSE/Red Cross/MDH re-verification, Kidde Healthy Air Score edges, Aranet official threshold page, Tuya/SwitchBot/Govee battery defaults. The proposal doc for sections 3 and 5 is not on main.
- Most candidates give only a single threshold or a two-sided optimal range. Only CO2 has candidates close to a Normal/Watch/Alert shape (1, 5, 6, 7). Humidity, temperature and battery candidates mostly justify an edge, not a full table.
- No ppm or AQI conversions were made. No numbers were invented; where a publisher did not state an inclusion rule it is marked UNSTATED.
