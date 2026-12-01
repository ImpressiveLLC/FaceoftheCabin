# Spec: where a check-in interval comes from (and the online lookup as a fallback)

- Date: 2026-11-30. Status: **built for rows 1 and 2 (declared, adapter) in #665, 2026-11-30**; the online lookup (section 4) stays proposed and unbuilt, and nothing here authorizes building it.
- Ruling: board 2 (#656) comment 7292424353, item 1 (Cowork as Nate's proxy). Owner: Code. One Cowork review, then ratify.
- Related: W-163 (check-in from the catalog), W-171 (source time for the Kidde unit), W-177 (meaning bands), D8
  (enrichment privacy), D29. Facts: `docs/MAINTENANCE.md`, "Check-in windows and reading freshness".
- Backlog id: **W-181** (allocated by Cowork, 2026-11-30).
- Review: Cowork proxy ratification 2026-11-30 (comment 7293575958): Q1 (a) and Q3 (a); Q2 (a) ratified in the PR that merges this line (reading age always visible). Status stays proposed until the build merges.

## 1. Why

A meaning band may call a reading Normal only when the reading is demonstrably current (`bandFor`, `maxAgeMs`). That
needs an interval someone declared, with its source visible. Nate described a required online lookup that supplies
check-in intervals at add or edit. It was not found in git records or in the code, so this spec treats it as new work and
not as existing behaviour.

## 2. Two different questions

| | Check-in window (exists) | Reading freshness limit (needed) |
|---|---|---|
| Question | Is the device late? | May this value still be called current? |
| Attached to | A device or service row | A reading: device, service and measurement type |
| Clock | `lastSeen` (for Home Assistant rows, the poll time) | The time the source measured or reported that value |
| When unknown | A built-in default applies | Unknown. Never Normal |

An interval alone is not enough: without a source time there is nothing to measure it against. A Home Assistant reading
with no source time stays unclassified whatever interval is declared.

## 3. Source order (first match wins)

| # | Source | `source` value | Exists today | Counts for freshness |
|---|---|---|---|---|
| 1 | Interval declared for this device row (set or accepted by a signed-in person; Cowork 7294313442: one per row) | `declared` | W-181 | Yes |
| 2 | Interval the protocol adapter reports for the device (`expectedCheckinMinutes`; today Zigbee2MQTT battery devices, 1560) | `adapter` | Yes | Yes |
| 3 | Device catalog default for the assigned type or protocol (`checkin_minutes`, W-163 makes the monitor read it) | `catalog_default` | Recorded, not read | Open question Q1 |
| 4 | Nothing | `unknown` | The monitor falls back to 30 minutes | No |

The **online lookup is not a row in this table.** It never supplies an interval directly: it can only propose a value
that a person accepts, after which it is row 1.

`GET /api/devices/checkin-details` would add `source` beside `expectedMinutes`. Lateness behaviour does not change: the
monitor keeps its current defaults, including the 30 minute one. Only the freshness answer depends on `source`.

## 4. Online lookup (fallback proposal only)

- **Trigger:** a person asks for it (add, edit or "Recognize this device"). Offered only when rows 1 and 2 give nothing.
  Never run by a poll, a page render, startup or the health monitor.
- **Never required:** adding, editing, saving and rendering a device work with the lookup off, slow, failing or empty.
- **Result:** a proposal: minutes, the page it came from, the time looked up, and a confidence label. Minutes are
  accepted only as a whole number from 1 to 10080 (seven days, the restore lookback). Text that does not state an
  interval yields no proposal; nothing is estimated or generated.
- **Acceptance:** an explicit click by a signed-in person who may edit the device. The stored record keeps value,
  source URL, who accepted it and when. A later lookup never overwrites an accepted value.
- **Safety types** (water leak, water valve, lock, CO and smoke alarms): a looked-up value may not lengthen the window
  those types have today. A longer value is shown as information and cannot be accepted.
- **Existing mechanism:** `cabin-discovery` performs a keyless HTML search that is unofficial and can change without
  notice. It returns links and snippets, not intervals. Using it here needs a parser that returns "none found" by
  default.

## 5. Failure behaviour

| Case | Result |
|---|---|
| Lookup service down, timeout (8 s, as today), error, changed markup | No proposal, a plain message, nothing saved, device add or edit unaffected |
| No interval found | "No published interval found"; freshness stays unknown |
| Conflicting values | Shown with their sources; none preselected |
| No source and no acceptance | `source: unknown`; a band is never Normal; Watch and Alert still show with "freshness unknown" |
| Accepted value later looks wrong | A person edits or clears it; clearing returns to the next row |

## 6. Cache and privacy

- Cache key: normalized `vendor` and `model`. Positive and negative results are cached (proposed: 30 days and 1 day), so
  repeated clicks do not repeat the query.
- The query contains vendor and model only, the D8 rule. For a device with neither, **no interval lookup runs**; this is
  narrower than the identification lookup, which may send the description.
- Never sent or cached: device ids, friendly names, areas, addresses, readings, account names.
- No API key, token or account. If a keyed or paid source is ever proposed, that is a new decision.

## 7. Acceptance criteria for a later build

1. Every device row reports `expectedMinutes` and `source`; the values equal today's windows (golden test, W-163).
2. A reading whose interval is `unknown`, or that has no source time, is never Normal (UI and unit tests).
3. With the lookup service stopped, add, edit, save and every tile work unchanged.
4. No lookup request is made without a click; the request body holds vendor and model only (test on the payload).
5. Nothing is stored without acceptance; an accepted value shows its source URL and who accepted it.
6. A safety type cannot be given a longer window by lookup.

## 8. Not in this spec

Source time for Home Assistant entities (W-171), unknown-device gating (W-162), per-measurement scientific limits,
automatic or scheduled lookups, and any change to alerts, workflows or safety automations.

## 9. Open questions for the review

| | Question | Options | Recommendation |
|---|---|---|---|
| Q1 | May a catalog or built-in default count as a freshness limit? | (a) no, only `declared` and `adapter`; (b) yes for all; (c) yes only where the default is no longer than 15 minutes | (a). A default is the hub's lateness assumption, not the source's promise. The W-177 P3 pilot tile (PR #651, open at drafting) reads `expectedMinutes` whatever its source; under (a) that is correct only if its sensor's window comes from the adapter, which needs checking on the live row |
| Q2 | Is the 26 hour battery window acceptable for Normal? (also asked in the P3 plan) | (a) yes, show the reading's age; (b) require a declared shorter interval | (a), with the age always visible |
| Q3 | Build the lookup at all? | (a) build rows 1 to 3 first and defer the lookup; (b) build together | (a). The lookup adds the least and has the weakest source |
