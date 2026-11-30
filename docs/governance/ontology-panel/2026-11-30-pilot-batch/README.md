# Ontology reviewer panel, pilot batch (W-177), 2026-11-30

Process: [proposal section 5](../../proposals/2026-11-29-reading-precision-and-meaning-bands.md). Candidates: `candidates.md` (candidate 1 of each profile is the framework 10.5 profile; the rest were researched on 2026-11-30). Five independent fresh-context model reviewers, each a role persona and not a human expert, so 5 of 5 is agreement among model reviews of researched candidates, not expert consensus (safety, building science, HVAC and commercial, observer clarity, evidence quality) each saw only `candidates.md` and ranked every candidate. Ballots: `ballots/`. Count: instant-runoff, ties to the safety lens (`tally.py`, output `tally.json`). One truncated ballot (safety, CO2, omitted candidate 4) was completed by appending the missing candidate last.

## Result

| Profile | Winner | Round 1 | None acceptable |
|---|---|---|---|
| Indoor relative humidity | candidate 1 = framework `indoor-rh`: Normal [30,50], Watch [0,30) and (50,60), Alert [60,100] | 5 of 5 | 0 |
| Ambient temperature | candidate 1 = `ambient-local`: Normal [15.5,26.6] C, Watch [3.3,15.5) and (26.6,35], Alert below 3.3 and above 35 | 5 of 5 | 0 |
| CO2 ventilation | candidate 1 = `co2-ventilation`: Normal [0,1000), Watch [1000,1500], Alert above 1500 ppm | 5 of 5 | 0 |
| Freeze precaution | candidate 1 = `freeze-precaution`: Normal from 55 F (12.78 C), Watch [3.3 C, 55 F), Alert below 3.3 C | 5 of 5 | 0 |
| Battery | candidate 1 = `battery-local`: Normal [20,100], Watch [10,20), Alert [0,10) | 5 of 5 | 0 |

## Reading the result honestly

- Unanimous first-round wins for the five framework profiles. Two reasons beyond merit: candidate 1 is the only one shaped as Normal / Watch / Alert for four of five profiles (the others are single thresholds or optimal ranges), and it was listed first, so anchoring is possible. Nothing researched contradicted any of them: three insurers independently use 55 F for a vacant home, Health Canada and Aranet agree on 1000 ppm as the first line, OSHA's 20 to 60 percent humidity is a recommendation only.
- Runners-up worth keeping as documented alternatives: CO2 Aranet 1000/1400 (candidate 5), humidity OSHA 20 to 60 (candidate 2), battery candidate 3.
- Sources recorded as repo-quoted and not re-fetched this session (EPA biological contaminants, HSE CO2, Red Cross, MDH CO2, ASHRAE 55): re-verification is a follow-up and does not block implementation, per Nate's ruling of 2026-11-29.
- Wording rules the panel attached: Normal means only that profile's criterion (CO2 is a ventilation proxy, never "safe air"); the freeze tile says ambient air, not pipe temperature; battery is local, not chemistry-aware; the existing freeze alert below 3.3 C is unchanged.
