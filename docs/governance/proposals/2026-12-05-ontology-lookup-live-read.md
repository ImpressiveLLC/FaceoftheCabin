# Gap note: ontology names and candidate vocabulary change outside the bundle

Code, Sat 5 Dec 2026, at Nate's direction in chat ("Yes, gap only"). Status: **proposal, docs only; authorizes nothing.** One addition to the [ontology system of record](2026-12-04-ontology-system-of-record.md) sections 3 and 6. It reopens no ruling (D1, D6, D2 to D5 stand as recorded) and allocates no ID.

## The gap

Section 6 of that record describes activation for the catalog (read once at backend start) and the profiles (shipped with the UI). A third runtime consumer is not covered. A text search for `OntologyLookupService`, "display name" and "candidate trigger" found it in neither that record, the W-215/W-216 records dated 4 and 5 December, nor `backlog.md`.

## What the code does (read on `main` at `3b3fa737`)

- `OntologyLookupService` opens the mounted `docs/ontology.yaml` on **every call**. There is no cache, hash or bundle check.
- It serves `/api/ontology` display names, and `RulesController` merges its candidate triggers and candidate actions into `GET /api/rules/vocabulary/triggers` and `/actions`.
- `docker-compose.m920q.yml` mounts the checkout's `docs/` read-only at `/app/docs`.
- If the file is missing or does not parse, the lookup returns an empty list: names fall back to humanized ids and candidate entries disappear, with no error from this method.

## When the content changes (read from the workflows, not observed live)

The deploy checkout is moved by `git reset --hard origin/main` in the backend, discovery, family-hub, production-stack and secrets-rotation workflows. A merge that touches only `docs/` triggers none of the four path-filtered deploys. So an ontology edit reaches this service at the next run of any of those workflows, for whatever reason it ran, including a UI-only deploy or the monthly rotation, and without a backend restart.

Consequences:

1. The active catalog hash and the names and candidate vocabulary served beside it can come from different commits.
2. A bundle restore that does not also move the checkout leaves these in place.
3. A broken ontology file degrades silently here.

Not affected, as far as read: supported triggers and actions come from the code-seeded vocabulary store. Candidate entries are returned with `supported: false`.

## Proposed (to fold into W-160 bundle scope; not built)

| # | Acceptance |
|---|---|
| 1 | The ontology projection this service reads is part of the bundle, or the active-hash report names its content hash separately and flags a mismatch with the active bundle |
| 2 | Activation follows the bundle's boundary: a checkout move alone does not change served names or candidates. The mount stays only as a labelled development override |
| 3 | A missing or unparsable file is logged and shown on the status read, and the last good content is kept |
| 4 | Fixture: checkout newer than the active bundle gives the bundle's names and a reported difference |

## Not claimed

No host was read, so the live checkout revision, mount and timing are unverified. The `/api/ontology` UI consumers were not traced. Nothing was run.
