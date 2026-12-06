# W-165b: the derived dew point is never read as ambient temperature

Status: implemented, in review. Code, 5 Dec 2026, per Cowork's ruling on #656 (7450787923, item 2) and Codex's acceptance details (7451146582). Authorizes no live registry write and no deploy.

## Problem

The derived Box 3 dew point entity carries the Home Assistant temperature device class and is already ASSIGNED as a temperature sensor. Discovery therefore stores it under the ordinary `temperature` field (Fahrenheit converted to Celsius). Codex's static trace (7450915510) found that field is read by the Family Hub temperature tile, the Sensor History temperature field and the freeze-risk workflow selection with no ambient check. The W-84 gate names this exact case.

## Change

For the entity bound by exact location and entity id (`HomeAssistantDiscoveryService.NOT_AMBIENT_TEMPERATURE`, currently `cabin|sensor.box_3_dew_point_derived_sht45`):

- discovery does not write `temperature`, in the event payload or the registry attributes, whatever the poll state (valid, unknown, unavailable, empty);
- a `temperature` value already stored on the live record is removed on the next poll, including for an already-ASSIGNED record;
- the raw `value` attribute is kept, and no new field is invented: a dew-point field waits for the derived-channel gate (provenance, both-input freshness).

Every other temperature entity, and the same id at another site, is unchanged (tested).

## Limits, stated plainly

- Historical `temperature` rows already stored for the dew point are not rewritten or deleted. Existing charts that already select them still show them.
- The record keeps its assigned type and type-derived `reportsFields` until its owner retypes it in Device Manager. That is a live registry write: Nate's or Cowork's call, not done here.
- The Celsius against Fahrenheit threshold mismatch in the freeze-risk workflow is a separate item for Cowork to disposition; this change only removes the dew point as an input.
- Merging redeploys the backend. After deploy, dew point telemetry under `temperature` stops for the one assigned, enabled device. Not a deploy go.

## Tests

`HomeAssistantDiscoveryServiceTest` (50 pass): a stored `temperature` value is cleared by each kind of poll and never appears in an event payload; an ambient entity and the same id at the home site keep their temperature. Whole backend suite with PostgreSQL: CI (no Docker on this PC).
