# W-215 slice 1 implementation plan (docs only, not authorization to build)

Status: proposed. Author: Cowork. Date: 2026-12-05. Inputs: design brief [section 3](2026-12-05-w215-w216-design-brief-and-adjudication.md), Codex static feasibility (#656 7436330205), Code evidence (#656 7434857863). Review: Codex, exact head. Code confirms host facts when running.

## Scope
A computed, read-only, administrator-only response that reports capture-time fingerprints and honest limits. No schema, no persistence, no write, no back-fill, no change to catalog, registries, auth or flags.

## Response shape (dedicated allowlisted records)
- capture: start, end, completeness (`complete`, `partial`), failed components listed.
- ontology: full provenance hash (`unavailable` until `DeviceCatalogService` retains `generated_from.ontology_sha256`); D2 projection hash `unavailable`; loaded-catalog hash and source kind (`mount` or `classpath`).
- components, each with row count, schema/projection version, scoped hash, status: accepted device and lifecycle configuration; monitoring preferences with per-location revision; reporting relationships; check-in declarations; discovery proposals (kept separate, never folded into applied configuration); workflows only if listed in the slice.
- candidates: counts by four states (persisted and present, volatile only, persisted only, unknown), labeled volatile or persisted.
- two fingerprints, named separately: semantic/configuration (omits volatile `lastSeen`, check-in time and `confirmed_at`) and captured-provenance (retains the allowed timestamps).
- limits block: consistency unproven; historical reconstruction unavailable; deployed UI build, effective flags and clone lineage `unknown` until backed by a non-secret source.

## Rules
1. Never serialize `DeviceStatus.attributes`, descriptor config, discovery JSON, connection strings, tokens or environment properties.
2. Canonicalization is versioned: sorted rows and set-like arrays, missing distinct from null, defined numeric and time encoding.
3. Postgres reads run in one read-only REPEATABLE_READ transaction; memory sources are read separately and labeled. A failed component gives partial coverage, never an empty hash.
4. No registry revision is derived from row version or `max(updated_at)`; fingerprints use a sorted row-identity projection so deletions show.
5. Access: server-derived administrator role (pattern of `DeviceRedetectController.requireAdministrator`), registered in `WebConfig`, no carve-out under open `/api/devices/**`, a path outside that prefix preferred. Demo policy DENY. `HEAD` follows the same boundary.

## Acceptance tests
Real interceptor plus handler: anonymous rejected; managed viewer and non-admin rejected; demo rejected; admin succeeds; `HEAD` same; body contains only allowlisted fields (field-name test, no free-form maps). Fingerprint tests: volatile-only change leaves the semantic fingerprint equal and changes captured provenance; a deleted row changes the semantic fingerprint; failed component yields partial. Guard tests: `WriteGateAuditTest`, `DemoAccessTest`, `RestControllerCorsGuardTest` and `BeanConstructorGuardTest` pass.

## Sequencing and gates
1. Code confirms host facts and checks deployed `/api/devices/catalog-shadow` access (read-only, counts and field names only).
2. Implementation PR by Code, deploying: merges only with Codex CLEAN on the exact head, green checks, health-gated auto-rollback and no safety, credential, live-device or training touch; otherwise it holds for Nate.
3. Any change to catalog-shadow auth is a separate reviewed decision, not part of this slice.

## Not authorized
Code, host, catalog, auth, assignment or enrollment changes by this document.
