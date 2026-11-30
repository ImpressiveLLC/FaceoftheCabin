# Handovers

A handover is the list of tasks one role passes to another across a session boundary or agent boundary. It travels through GitHub, not through chat or a claude.ai project doc.

See [`docs/governance/README.md`](../README.md#handovers) for the full lifecycle rules (where, while open, closing).

## Naming

`HO-YYYY-MM-DD[-descriptor].md` -- one file per handover date. When two handovers land on the same day, the descriptor disambiguates.

## Active handovers

| File | From | To | Status |
|---|---|---|---|
| [HO-2026-11-11](HO-2026-11-11-code-box2-reader-script.md) | Code | Cowork | open |

## Reading a handover you received

1. Open the file; each task has a status and an owner.
2. Check the linked W- or DOC- id in `backlog.md` for current context.
3. Update the task in place with IDs and PR numbers as work lands.
4. When the last task closes, delete this file in the same PR that closes it; list the outcome PRs in the commit message.

## Why no claude.ai project copies

claude.ai project docs (`handover/*`, `ontology/*`) were retired after `docs/governance/README.md` was established as the single home. If you receive a handover as a paste, assume it also lives here and check before relying on the paste.
