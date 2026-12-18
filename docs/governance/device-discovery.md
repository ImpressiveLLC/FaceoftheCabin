# W-252 • Find devices and follow a service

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
