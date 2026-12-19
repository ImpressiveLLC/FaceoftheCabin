# W-252 • Find devices and follow a service

**Status (2026-12-17).** [#953](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/953) shipped the device filters, grouping and personal service display. On 2026-12-18, [#954](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/954) merged internal backend evidence. See the PR for deployment checks. Measurement age remains open; the choices are in the [measurement-age decision packet](proposals/2026-12-19-w252-measurement-age-decisions.md).

## UC-17 acceptance

- Devices opens on **Active** for a fresh browser. Enabled, in-use hardware stays visible even when offline. Active alarm services stay visible. **All** includes services and candidates. **Not reporting** includes enabled devices and services with missed or late check-ins, offline or unavailable states or an outstanding first report. An unscheduled device alone is not evidence of failure. Search spans states and kinds, except in the explicit previous-exposure review. A saved custom filter takes precedence.
- **Equipment** groups by HA hardware or parent identity. **Measurement** uses registry device class. Both fall back to device type. Names are labels, never relationship keys. Changing views, expanding a long group and reordering a search result preserve hidden rows.
- Open **Devices → All**, choose an assigned, enabled HA sensor and select **Add to my Monitoring**. Alternatively use **Add a service to my Monitoring** below the Monitoring tiles. The available numeric service classes are battery percentage, voltage, current, atmospheric pressure, data rate and data size. A battery attribute on unrelated hardware does not create a phone sensor.
- **My services** is opt-in and local to this browser, signed-in account and location. Remove reverses the selection. It changes no shared preference, device state, alert, telemetry or history. A signed-out, demo or guest view shows no personal list. Local preferences are not access control. Anyone viewing an already signed-in display can see its selections.
- A check-in measures communication. It cannot date an HA source reading. Keep late readings visibly historical, preserve active alarms and show failed refreshes until recovery. Do not infer a new sample from an HA poll. A missing percentage is unavailable, never zero.

## Verification and boundary

The Cabin UI CI suite runs DeviceManagerFilters, MyServices, KpiFreshness and pollGate tests. The layout job runs device-services.spec.js against a synthetic registry at 390 and 1280 pixels. No live account or phone is required.

Browser keys are devices.activeScope and monitoring.services.<account and location digest>. Only device IDs are saved for service selections. Clearing site preferences resets the view. No server migration is required. Revert the UI release to roll back.

This is a display preference for already registered readings. Broader entity inventory and ontology-driven eligibility remain W-67 and W-167. Source-age classification still needs the actual measurement timestamp and a governed freshness policy. The hub polling timestamp cannot substitute for either.

## HA entity report evidence (W-252 follow-up)

Under [D27](decisions/D27-ontology-driven-context-metadata-human-c.md) R-OC-1 and R-OC-10, [ha_entity_report_time](../ontology.yaml) describes one optional fact about an HA entity at a location. The ontology describes its meaning. Only the backend holds the value in memory.

| Time | What it establishes |
|---|---|
| `DeviceStatus.lastSeen` | When the hub polled HA. Existing check-in behavior is unchanged. |
| `DeviceStatus.haLastReportedAt()` | When HA recorded a report for that entity, even if the value stayed the same. |
| Physical measurement time | Unknown from either clock. An integration can report a cached reading. |

Bulk discovery and individual reads accept only the state envelope's `last_reported` with seconds and a UTC offset. The entity and location must match. Missing, malformed, future, unavailable, unknown and explicitly restored results give no time. Neither `last_changed` nor `last_updated` substitutes. Original nested attributes retain their existing registry and event behavior, including similarly named keys. They cannot supply this evidence.

Request order is local to the running adapter. A delayed result can still update ordinary state under existing rules. When requests arrive out of order, the registry drops the timestamp to avoid dating potentially mixed state. A missing entity or failed request supplies no new observation and can leave the prior historical status in memory. Clock skew can reject a real report, and an unmarked restore cannot be detected from this field. Restart loses the evidence.

The timestamp is excluded from public status JSON, telemetry and change detection. It adds no workflow vocabulary, alert, capability, command, measurement enrollment or freshness policy. The ontology label and hashes change in both generated catalogs. The ontology change triggers both backend and UI/Family Hub deployment workflows under their existing path filters. Keep the generated catalogs and mounted ontology together on release or rollback. Synthetic tests cover the boundaries without establishing live HA support.
