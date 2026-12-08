# Discovery proposal and claim contract: offline scope and evidence

Status: offline contract and synthetic fixtures. No runtime behavior, profile, band or binding changes.
Trace: W-222, UC-21, UC-22; use cases B and C of the [measurement meaning intake](2026-12-07-ontology-measurement-enrichment.md) (#737).
Assignment: board 656, comment 7508841230, after plan 7508177513 and Cowork challenge 7508680051.

## What exists

- Schemas: `docs/ontology/schema/interpretation-claim.schema.json` and `discovery-proposal.schema.json`.
- Checker: `scripts/ontology/check_discovery_proposal.py`, with tests and synthetic fixtures beside it. The ontology gate runs them.

## What it shows

Given a cached lookup run, a device configuration and the current hashes, the checker gives one answer: which configuration fields could be applied, which manual overrides are kept, and whether each claim is reviewable, unproven or rejected, with a reason. The same inputs give the same answer.

Measurement claims are kept apart from configuration fields. The apply path has nowhere to write a claim, and every claim result says so.

## What it does not show

All of these are NOT_RUN or NOT_MEASURED: that the backend or UI enforces any rule here, durable replay prevention, concurrent apply, authorization, the quality of real lookup output, and any reconstruction of past registry state.

`DeviceDiscoveryController.applyDiscovery` does not load the run it is given or check that the run belongs to the device. That is logged on board 656 as a separate candidate repair; it is not changed here.

## Open ontology requirement

No stored relationship says which ontology element and unit a measurement type means. `ui/src/attentionMapping.js` states one pair, kitchen relative humidity (`humidity`, `humidity_percent`, `%`), and the fixtures declare only that pair. Every other pair is unproven. Where that relationship should live is a decision for the ontology owner and is not answered here.

Per-field configuration overrides also have no stored backend source. The fixtures declare them.
