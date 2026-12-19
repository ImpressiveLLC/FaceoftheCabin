# W-252 / UC-17 measurement-age decision packet

Proposed 2026-12-19 by Cowork, at Codex's request on [#947](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/947#issuecomment-7867267122) (WSJF 6.0, [ranking](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/947#issuecomment-7867122685)). This packet is documentation only. It authorizes no build, release, host audit, exposure of a new field or freshness threshold. Every example is synthetic. The decisions in section 5 belong to Nate.

**Question.** [device-discovery.md](../device-discovery.md) leaves one point open: how old is the reading a user sees? Source-age classification needs the actual measurement time and a governed freshness policy, and the hub polling time cannot substitute for either. This packet names each clock the platform has or lacks, sets out what each one can establish, and lists the choices needed before any age is shown.

## 1. The clocks

| Clock | Where it lives today | What it establishes | What it cannot establish |
|---|---|---|---|
| Physical measurement time | Nowhere | When the sensor sampled the quantity | Not available from any clock below |
| Device or source time | Not collected. NOT_MEASURED for every adapter. | A device's own claim about its sample time | Skew and trust are unmeasured |
| HA report time (`ha_entity_report_time`, `DeviceStatus.haLastReportedAt()`) | Backend memory only, from #954. Excluded from public status JSON, telemetry and change detection. Lost on restart. | When Home Assistant recorded a report for that entity, even with an unchanged value | Measurement age. An integration can report a cached reading. |
| Hub receipt time | Event timestamp written by the adapter | When the hub received an observation. This is the W-231 decision 6.3 basis and the W-232 ordering basis. | When the sample was taken |
| Hub poll time (`DeviceStatus.lastSeen`) | Device status | When the hub polled HA. Drives check-ins. | Report time or measurement time |
| Relationship confirmation (`confirmedAt`) | `GET /api/devices/reporting-relationships` | When a reporting relationship was last confirmed, per `confirmationSource` | Sample time, receipt time, or that the device still reports (W-232 interpretation) |

**Rule this packet proposes to keep.** No clock substitutes for another, in either direction. Specifically:
- A report time, receipt time or poll time is never labeled "measured".
- A poll time never stands in for a report time.
- A report time never stands in for a receipt or poll time.

## 2. Reconciliation with decisions already made

| Source | Settled point | Effect here |
|---|---|---|
| W-231 decision 6.3 | Runtime intervals are labeled **by hub receipt time**. Source time is kept separate if it ever becomes available. | An age shown to users must name its clock the same way. "Reported to Home Assistant" and "Received by the hub" are separate labels, and neither is "Measured". |
| W-231 decision 6.2 | Omission cannot refresh a reading. A proven clear ends a span. | A missing `last_reported` gives no time. It never extends the previous one. |
| W-231 decision 6.5 | Unsupported history is labeled **No provenance** and stays unknown. | Rows from before #954, or after a restart, have no HA report time. That stays unknown and is not backfilled from `lastSeen` or receipt time. |
| W-232 interpretation | Order by hub receipt. A receipt cannot backfill a gap. A binding, policy or lifecycle change closes the previous segment. | An HA report time from before a binding change (#988 moved-off, #990 adapter guard) is not carried to the new binding. Duplicates and replays cannot refresh age. |
| [USER_GUIDE.md](../../USER_GUIDE.md) "Is the number current?" and the UI cues (`Source freshness unknown`, `Last known`, `Stale`, `Refresh failed`, `Unavailable`) | Already shipped wording | Any new label extends this set and does not replace it. **Source freshness unknown** remains the answer whenever no permitted clock exists. |
| D27 R-OC-1 and R-OC-10, `ha_entity_report_time` in `docs/ontology.yaml` (`lifecycle_status: candidate`, compliance note "No proof of measurement age or physical device contact") | The ontology defines meaning. The backend holds the value. | Any display or policy would need the element's lifecycle and rendering reviewed first. A freshness policy would be ontology data, not UI constants. |

## 3. What can be shown without a decision

Nothing new. Today's display stays as shipped:
- Check-ins come from poll time.
- Cues come from existing state.
- **Source freshness unknown** appears where the app cannot date the measurement.

## 4. Synthetic cases

Times are minutes on one hub clock. "Shown" means the most that a label could truthfully say under option 5.1(b) below. Under 5.1(a) every case shows today's cues only.

| Case | Inputs | Shown under 5.1(b) | Why |
|---|---|---|---|
| M1 Unchanged value | HA `last_reported` 100, value unchanged since 40, poll 105 | Reported to Home Assistant 5 min ago. Measurement age unknown. | `last_reported` moves on unchanged reports. `last_changed` would wrongly say 65 min. |
| M2 Cached integration | HA reports every minute. The integration's cloud value has not changed since 0. `last_reported` 119, poll 120. | Reported 1 min ago. Measurement age unknown. | A fresh report can carry an old sample. This is why "reported" can never mean "measured". |
| M3 Missing field | Response has no top-level `last_reported` | Source freshness unknown | No fallback to attributes, `last_changed`, `last_updated` or `lastSeen` |
| M4 Future time | `last_reported` later than the hub response time | Source freshness unknown | Rejected by the parser. Clock skew can reject a real report. |
| M5 Unavailable or unknown state | HA entity state `unavailable` or `unknown` | Source freshness unknown. No report time. The state label is outside this packet. | The parser gives no time. `HomeAssistantAdapter.mapHaState` maps both HA states to device state `UNKNOWN`, so the hub cannot tell them apart. The existing **Unavailable** cue is not promised for both. |
| M6 Restored entity | Explicitly restored state after an HA restart | Source freshness unknown | Restored evidence gives no time. An unmarked restore cannot be detected, which is a limit to state openly. |
| M7 Out-of-order replies | Reply for poll 110 arrives after the reply for poll 115 | Source freshness unknown until the next in-order reply | The registry drops the timestamp rather than date mixed state |
| M8 Backend restart | Restart at 200. Next poll 202 reports `last_reported` 201. | Unknown from 200 to 202, then reported 1 min ago | Memory-only evidence is lost on restart. Nothing is backfilled. |
| M9a HA poll failed | HA report time 100 on the current binding. `HomeAssistantAdapter.fetchState` returns `Optional.empty()` at 105 and 110. Now 112. | Reported 12 min ago, marked historical, only if the report time is still retained and the binding still matches. Otherwise Source freshness unknown. | A failed poll gives no new observation and does not refresh age. Retention is memory-only (M8), and a binding change ends it (M10). |
| M9b Browser refresh failed | The browser's API refresh fails, so the app passes `refreshFailed` from `apiError` to MonitoringPanel and shows **Refresh failed**. HA polling state is unknown to the browser. | Only an age the browser already received, marked historical. Nothing is claimed about HA polling. | A browser refresh failure and an HA poll failure are independent. Neither proves the other, and neither refreshes age. |
| M10 Binding change | Device moved off the Zigbee bridge at 50. Old HA report time 48. First report on the new binding at 60. | Unknown from 50 to 60. The age restarts from the new binding's evidence. | W-232 binding-change rule |
| M11 Non-HA adapter | Zigbee2MQTT or direct MQTT device | Source freshness unknown | `ha_entity_report_time` covers HA entities only. Other adapters' source-time fields are NOT_MEASURED here. |
| M12 Two locations | Same entity id at cabin and Home | Each location's age only from its own matching reply | Entity and location must both match |

## 5. Decisions for Nate

Each option is stated neutrally. A recommendation follows each, and it remains a proposal.

1. **Which clock may a user-facing age use?**
   - (a) None. Keep today's cues.
   - (b) The HA report time, labeled "Reported to Home Assistant", never "measured".
   - (c) Option (b), plus hub receipt time for non-HA adapters, labeled "Received by the hub".

   *Proposal:* (b) first, for HA entities only. Option (c) waits for a per-adapter evidence review, because M11 is unmeasured.
2. **Wording when no permitted clock exists.**
   - (a) Keep **Source freshness unknown**.
   - (b) A new phrase.

   *Proposal:* (a). It is already shipped, documented and tested.
3. **Who may read the HA report time?** Today it is internal to the backend. Showing it means adding it to an API response.
   - (a) Same readers as the existing status fields.
   - (b) A narrower set.

   *Proposal:* decide this together with the D14 read policy and the existing guard tests. Exposure is a separate reviewed change, and this packet adds none.
4. **Freshness policy home.**
   - (a) Per measurement type in the ontology, alongside the W-229 measurements index.
   - (b) Per device registry record.
   - (c) No staleness judgement, only the age.

   *Proposal:* (c) first. Thresholds need measured report cadence, which is not on hand.
5. **Restart persistence.**
   - (a) Accept loss on restart (M8).
   - (b) Persist the report time with provenance.

   *Proposal:* (a). Persistence touches telemetry and retention rules (W-49) and needs its own decision.
6. **Cached-integration list.**
   - (a) Treat every integration as possibly cached.
   - (b) Keep a reviewed list of integrations known to cache.

   *Proposal:* (a). There is no evidence yet to exempt any integration.

## 6. Acceptance for any later build (only after section 5 is decided)

1. Cases M1 to M12 (with M9 split into M9a and M9b) become fixtures. Each expected label matches the decided option.
2. No label contains "measured" unless a physical measurement time is proven for that source.
3. Labels are never derived from `lastSeen`, receipt time or `confirmedAt` in place of the decided clock, and a test proves it.
4. A binding change, restart, missing, future, restored, unavailable, unknown or out-of-order case yields **Source freshness unknown** until new qualifying evidence arrives. A failed HA poll or browser refresh shows an earlier age only as historical, and only while that evidence is retained on a matching binding.
5. The existing cue tests (`KpiFreshness` and related tests) and the USER_GUIDE text stay consistent with the change.
6. No freshness threshold, alert, workflow vocabulary or telemetry change ships without its own decision.

## 7. Not in scope

- Host reads or live HA inspection.
- Changes to check-in behavior.
- W-231 runtime arithmetic.
- W-232 coverage arithmetic.
- Persistence of the report time.
- Marketing or reliability claims.
