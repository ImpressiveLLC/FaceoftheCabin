# W-231 / UC-27 scoping packet: evidence gaps and synthetic interval table

Status: proposed, docs only, for Cowork's challenge and Codex's review. Date: 2026-12-15 CST. Source baseline: main `2b5460379dcd66d56adb0b11eab45577f7d42ac3`. Requested by Codex in #656 comment 7749942477 under the plan in 7747230248. Trace: UC-27, W-231, [report contract](2026-12-08-evidence-backed-operational-reports.md#w-231-one-metered-heater-runtime-pilot) acceptance 5.

This packet authorizes nothing. It states what is known, what is missing, and a synthetic input and expected-result table for review. It contains no live fact, no pilot, no production code, no host access and no release. Everything marked NOT_MEASURED stays unmeasured until someone with the authority runs the named step.

## 1. Evidence on hand (reused, not re-run)

| Source | What it establishes | Limits |
|---|---|---|
| #803 to #806 | Stored events carry `provenance.receivedKeys` and a version, so a stored row can say which keys were received in that message | Applies to the Zigbee2MQTT adapter path only. A retained replay is recognized by the adapter, which updates its cache and returns before writing any `cabin_event` row (`Zigbee2MqttAdapter.java` lines 633 to 637), so no replay row exists to find later |
| #817 (merged 2026-12-13) | The authenticated events read can return `power` as a reported field: only events whose `receivedKeys` contain it, with a numeric value | Qualifies the selected field only; other fields in the same event are still cached copies. Observations stamped with hub receipt time |
| #818 (merged 2026-12-13) | Telemetry archives keep provenance, so archived rows can still tell measured from cached | Rows archived before it landed have no provenance (not measured here) |
| #819 (merged 2026-12-13) | Stable paging for events of equal time | Ordering within the same millisecond is stable, not meaningful |
| Code evidence review, comment 7671607014 | Synthetic eight-message trace: zero is distinguishable from omitted and cached values; text values excluded; an explicit null cannot be told, after the fact, from never reported. In that trace a retained replay produced no stored event at all | Offline synthetic probe; no live device |
| Codex interval acceptance notes, comment 7672076427 | Binding resolved per observation; receipt separate from sampling; arithmetic tested on preclassified intervals; policy pinned separately | Planning notes; nothing implemented |

## 2. Missing evidence against acceptance 5

Acceptance 5 asks Code to supply seven things before the pilot can leave "scoping-ready only".

| # | Required item | Status today | What would close it | Who can close it |
|---|---|---|---|---|
| 1 | Actual signal schema | PARTIAL. The adapter stores the vendor `power` key, merged over cached attributes, with `receivedKeys`. No unit is stored; "watts" rests on the vendor definition. | A unit declared in the ontology definition and checked against the device's exposes at binding time | Codex (definition), Code (check) |
| 2 | Event timestamp semantics | KNOWN. Event time is hub receipt (`Instant.now()` in the adapter). Source time, device clock and clock skew are NOT_MEASURED. | Decide to label intervals "by hub receipt", or measure source time on one device | Codex decision; measuring needs a host read |
| 3 | Retained resolution | NOT_MEASURED. Reporting cadence of any heater plug is unknown; hot retention is configured at 36 months (`application.yml` lines 218 to 220, `TELEMETRY_ARCHIVAL_HOT_MONTHS`; `TelemetryArchivalService.java` line 81 falls back to 3 months only if the property is absent) and the API windows are bounded (60 days default history, 48 hours for `reportedField`), but the values actually deployed were not read. | Read-only host query of deployed settings and one device's sample spacing | Needs Nate's go for the host read |
| 4 | One eligible binding | ABSENT. `z2m-heater_mech_room` is an ontology entry, not a verified live binding. The uncommissioned heat relay is not a substitute. No stable binding with a location at measurement is recorded: `cabin_event` has no location or binding version. | A verified registry binding, effective-dated, with site and unit, for one metered heater | Nate (which device), Code (binding record) |
| 5 | Recommended threshold, debounce, freshness with evidence | ABSENT. No governed cut point, hysteresis, debounce or maximum age exists anywhere. No value may be inferred from daily summaries or the example plug. | A governed ontology definition: unit, threshold equality rule, hysteresis, debounce, transition-time policy, maximum evidence age | Codex and the ontology owner, with evidence from item 3 |
| 6 | Missing instrumentation | KNOWN gaps: (a) explicit null is dropped from `receivedKeys`, so it looks like never reported; (b) no per-observation binding or location; (c) pre-#818 archive rows lack provenance; (d) Home Assistant power publishes only on change with no acquisition time or provenance, so it cannot qualify | Decide whether null must end a span; if so record null keys (adapter and provenance change) | Codex decision; Code builds |
| 7 | Build, review and deploy effort | FORECAST ONLY. The 2026-12-08 forecast was 570 minutes (690 with new instrumentation) across at least three PRs, and 30 minutes for a read-only host audit. #817 to #819 are done; the remainder has not been re-measured. | Re-forecast after items 3 to 5 are answered | Code |

Flags requested by Codex: there is **no verified binding** (item 4) and there are **no governed cut points** (item 5). No part of the arithmetic below depends on either, which is the point of testing it with preclassified intervals.

## 3. What the data can and cannot distinguish

| Situation | Distinguishable today | Note |
|---|---|---|
| Power is 0 with the key received | Yes | A zero is evidence; classification still needs the policy |
| Power omitted in a message | Yes | The cache keeps the old value; the stored row carries it but `receivedKeys` does not list `power`, so it cannot refresh a span |
| Retained replay | Not from stored rows | The adapter recognizes it and writes no `cabin_event` row (lines 633 to 637). Exclusion happens at the adapter; a historical reader cannot identify a replay row that was never written, and nothing in the stored history shows that one occurred |
| Non-numeric text | Yes | Excluded from the reported-field read |
| Explicit null | **No** | A null clears the cached power: the stored row has no `power` and `receivedKeys` omits it, so after the fact it looks like never reported. This differs from omission, which preserves the cached value. Neither qualifies as received power |
| Expired value | **No evidence** | No maximum age exists; the adapter cache persists while the process runs |
| Receipt time vs sample time | **No** | Only receipt time is stored |
| Binding change | **No** | Nothing records which device or site a reading belonged to at that moment |

## 4. Synthetic arithmetic table (preclassified intervals, no thresholds)

Rules used, from the report contract's shared interval contract: half-open intervals `[start, end)`, clipped to the window; anything not covered is unknown; two different known states over the same span conflict and become unknown with a reason; `running + idle + unknown` equals the window length; coverage = `(running + idle) / window`. Minutes are used so the numbers can be checked by hand. The totals below were computed by the reference function in the appendix.

| Case | Window (min) | Input intervals | Running | Idle | Unknown | Coverage | Check |
|---|---|---|---|---|---|---|---|
| A1 contract example | [0, 60) | unknown [0,5); running [5,25); idle [25,50); unknown [50,60) | 20 | 25 | 15 | 75% (45/60) | Acceptance 2 |
| A2 binding gap | [0, 60) | running [5,10) and [15,25); idle [25,50); nothing in [10,15) | 15 | 25 | 20 | 66.7% (40/60) | No carry across a binding change |
| A3 no history | [0, 60) | none | 0 | 0 | 60 | 0% | Missing history is 100% unknown |
| A4 shuffled and repeated | [0, 60) | A1's known intervals, shuffled, and running [5,25) twice | 20 | 25 | 15 | 75% | Order and duplicates change nothing |
| A5 conflict | [0, 60) | running [5,30); idle [25,50) | 20 | 20 | 20 | 66.7% | [25,30) is unknown with a conflict reason, not running or idle; 5 min of conflict is reported |
| A6 end exclusion | [0, 60) | running [0,60) | 60 | 0 | 0 | 100% | A change at exactly minute 60 belongs to the next window |
| A7 clipping | [0, 60) | idle [-20,40); running [40,90) | 20 | 40 | 0 | 100% | Spans are clipped to the window; nothing outside is counted |

### Daylight saving (America/Chicago, 2026)

Totals are actual elapsed seconds, never a fixed 24 hours. All rows use one running span across the whole local day.

| Window (local day) | Elapsed | Running seconds | Coverage |
|---|---|---|---|
| 2026-06-10 (normal) | 24 h | 86 400 | 100% |
| 2026-03-08 (spring forward, no 02:xx) | 23 h | 82 800 | 100% |
| 2026-11-01 (fall back, repeated 01:xx) | 25 h | 90 000 | 100% |

Two spot checks: local 01:00 to 03:00 on 2026-11-01 is **3 elapsed hours** (the first 01:00 is CDT, the second is CST), and local 01:00 to 04:00 on 2026-03-08 is **2 elapsed hours**.

## 5. Policy and evidence behaviours to test once a definition exists

These need governed parameters, so the table uses symbols. `T` threshold, `H` hysteresis band, `D` debounce, `A` maximum evidence age. None has a value.

| # | Input (qualified power observations, receipt time) | Expected result |
|---|---|---|
| P1 | One observation at exactly `T`, then nothing | The definition must say whether equality counts as running. Test both sides of `T` and `T` itself; the table cannot be completed until the rule is decided |
| P2 | Observation then a gap longer than `A` | The span ends at observation + `A`; the rest is unknown with reason "expired". No carry |
| P3 | Observation exactly `A` old at window start | Boundary: the definition must say whether age `A` is still fresh |
| P4 | Switch state ON with power missing or stale | Unknown. Switch state is context, never proof of heating |
| P5 | First sample after a gap | Starts a span at its own time; it never fills the gap behind it |
| P6 | Daily rollup or bucket mean says the device ran | Ignored; rollups cannot create runtime |
| P7 | Missing provenance (a pre-#803 or pre-#818 row) | Cannot start or extend a span. A retained replay needs no test here: it is stopped in the adapter and never stored, which the adapter tests already cover |
| P8 | Explicit null | Today indistinguishable from omitted; either the pilot states "null is treated as no observation" or null is recorded. Needs a decision |
| P9 | Two observations at the same receipt time with different values | Conflict: unknown with reason; ordering by event id is stable (#819) but not meaningful |
| P10 | Observation received late (receipt time after a later sample's receipt) | Labeled by receipt time; device time is NOT_MEASURED, so a late sample is not reordered |
| P11 | Binding or definition version changes mid-window | Two segments, each classified under its own version; the change instant is unknown for any gap; a present-day rename leaves old classifications unchanged |
| P12 | Unit differs from the definition's unit | Unknown with reason; no conversion unless the definition names one |

## 6. Decisions needed before any build

1. Equality, hysteresis, debounce and maximum evidence age (Codex and the ontology owner), with spacing evidence from item 3.
2. Whether explicit null must end a span (changes the adapter and provenance).
3. Label intervals "by hub receipt", or measure source time on one device.
4. Which single metered heater, and Nate's go for one read-only host audit (about 30 minutes forecast): deployed retention, API ceilings, sample spacing, binding and unit.
5. Whether pre-#818 archive rows are excluded or labeled "no provenance".

### 2026-12-19 decision record for the pilot design

Codex, acting as PMO for Nate, following [Cowork's review](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/947#issuecomment-7864622301). These choices narrow the [report contract](2026-12-08-evidence-backed-operational-reports.md) for UC-27. They do not authorize implementation or a live audit.

| Decision | Rule | Acceptance example |
|---|---|---|
| 6.2 Explicit null | A proven power clear ends the prior span at hub receipt. Keep the gap unknown until new qualifying evidence. Omission cannot refresh a reading. A reported numeric zero remains evidence. | A proven clear at minute 10 and the next qualifying reading at minute 16 leave at least [10,16) unknown. A cached value at minute 12 cannot fill the gap. |
| 6.3 Time basis | Label the report **Inferred runtime by hub receipt time**. Use the hub's recorded receipt for interval boundaries. Keep source time separate if later available. | A sample taken at 09:58 and received at 10:02 cannot establish the state at 10:00. Use a valid predecessor or mark that time unknown. |
| 6.5 Historical provenance | Label unsupported history **No provenance**. Keep the affected time in the requested duration and exclude it from known runtime and idle time. Check the evidence in each record regardless of export date. | In a 60-minute window with 20 minutes covered only by unsupported archives and 40 independently classified minutes, coverage is 40/60. The other 20 minutes are unknown. |

Section 3 describes a blocker. Existing rows cannot reliably identify explicit clears. Never reconstruct a clear from a missing key. Where continuity cannot be proven, leave the affected interval unknown. Before counting held spans, demonstrate that a clear survives ingestion, storage, retrieval and archive round-trip, or restrict the report to evidence that proves continuity independently. No historical backfill is assumed.

Decisions 6.1 and 6.4 remain open. Nate chooses the heater and authorizes any host audit. Verify effective binding, unit, retention and spacing before proposing cut points, expiry, debounce or transition rules. No measured runtime or marketing claim follows from these examples.

## 7. Not in scope and not claimed

No production code, interval service or UI. No live pilot, runtime figure, energy figure, savings or marketing claim. No host access was used to write this. No change to heater control or safety automation.

## Appendix: reference function

```python
def totals(window, intervals):
    """window (start, end); intervals (start, end, state), half-open; state running, idle or unknown."""
    ws, we = window
    cuts = sorted({ws, we, *[min(max(t, ws), we) for s, e, _ in intervals for t in (s, e)]})
    run = idle = unk = conflict = 0
    for a, b in zip(cuts, cuts[1:]):
        if a >= b:
            continue
        states = {st for s, e, st in intervals if s <= a and b <= e and st != "unknown"}
        if len(states) > 1:
            unk += b - a; conflict += b - a
        elif states == {"running"}:
            run += b - a
        elif states == {"idle"}:
            idle += b - a
        else:
            unk += b - a
    assert run + idle + unk == we - ws
    return run, idle, unk, (run + idle) / (we - ws), conflict
```

Daylight-saving windows were built with `zoneinfo.ZoneInfo("America/Chicago")`: local midnight to the next local midnight, converted to UTC, then differenced.
