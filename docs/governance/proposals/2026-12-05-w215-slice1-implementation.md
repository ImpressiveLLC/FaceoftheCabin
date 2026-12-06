# W-215 slice 1: computed system-state manifest

Implementation of the [reviewed plan](2026-12-05-w215-slice1-implementation-plan.md), under Nate's December 5 instruction to Codex, recorded on #656 comment 7441271286. Implementation owner: Codex. Cowork coordinates an independent reviewer and merge owner. This document does not authorize deployment or claim live verification.

`GET /api/system/state-manifest` computes a response for a server-authenticated administrator. HEAD uses the same checks. Anonymous callers receive 401; authenticated non-administrators, managed accounts and demo links cannot capture. The response is `Cache-Control: no-store`. No UI is added.

## What the fingerprints cover

All fingerprints are SHA-256 with projection version `w215-v2`, component name and sorted canonical rows in the hash input. Rows include identity **and** selected values. Object keys and rows are sorted; SQL explicitly sorts and deduplicates set-like capability and reported-field arrays using the fixed `C` collation. Discovery matches are sorted by their projected content. All numeric nodes normalize through exact BigDecimal, with trailing zeroes removed and plain notation: `100`, `100.0` and `1e2` hash identically, while distinct high-precision values stay distinct. Strings remain distinct from numbers. PostgreSQL timestamps are UTC epoch seconds; runtime Instants are UTC ISO-8601. Object-property absence is distinct from JSON null: selected JSON properties carry a separate sorted `presentKeys` list. SQL null capability arrays mean the empty capability set, matching their set interpretation.

| Component | Semantic fields (internal only) | Added to captured provenance |
|---|---|---|
| acceptedDevices | persisted non-candidate device ID, type, protocol, capabilities; selected lifecycleState, enabled, location, configurationAsserted and property presence | updated_at |
| persistedCandidates | same projection, for persisted CANDIDATE rows only | updated_at |
| monitoringPreferences | location, device ID, included, position, explicit_choice | none |
| monitoringRevisions | location membership | revision; also returned as a sorted location/revision list |
| reportingRelationships | device ID, semantic field, measurement type, confirmation source, display label | confirmed_at |
| checkinDeclarations | device ID, declared minutes | set_at |
| discoveryProposals | run/device IDs, applied boolean, match/property presence, projected suggested type, confidence, capability set, reported-field set and source kind | requested_at, applied_at |
| candidateOverlay | runtime candidate ID, type, location, boolean enabled when present | lastSeen |

`acceptedDevices` names the persisted non-candidate configuration cohort, including deferred/ignored rows; it does not assert enrollment, assignment, renderer eligibility or valid live measurements. Discovery is a separate component: an apply marker never substitutes for accepted configuration. Discovery names, summaries, install guides and source URLs/snippets are excluded. Device names, connection strings, credentials, actor identities and raw config/attributes/result documents are neither returned nor fetched wholesale. Per-row projections never appear in the response; only counts and hashes do. These scoped fingerprints are not full registry revisions or secret-redaction guarantees for a backup.

Candidate membership compares the database snapshot with a separate memory read. A persisted candidate also observed as a runtime candidate is `persistedAndPresent`; a runtime candidate absent from **all** persisted device rows is `volatileOnly`; a persisted candidate absent from memory is `persistedOnly`. Conflicting lifecycle observations and missing/invalid runtime lifecycle values enter `unknown`, without double counting. If either database membership component or the memory read fails, all four counts are unavailable, never guessed as zero. Persisted candidates may carry volatile observations.

Projection version `w215-v2` deliberately changes the hash domain from deployed `w215-v1`. Compare fingerprints only within the same projection version; a version-only hash change does not prove a device/configuration change. Numeric inputs currently come from PostgreSQL projections; the memory overlay has no numeric fields. Before adding a non-jsonb source, bound numeric precision and scale before plain serialization: short exponent notation can expand beyond its input size.

## Capture and limits

All database reads share one read-only REPEATABLE_READ transaction. A savepoint isolates each query failure; no table creation, write, commit, migration or back-fill occurs. The runtime registry is read separately and is not atomic with the database. Cross-source consistency remains `unproven` even when all participating reads succeed.

Each database query has a 5-second statement timeout and a 10,000-row cap. JDBC `Statement.setMaxRows(10_001)` limits rows delivered by the driver, retaining one extra row so the application can detect overflow instead of hashing a truncated result. This is not a SQL `LIMIT` or a bound on PostgreSQL projection work. Every projected JSON value is limited to 16,384 characters, and combined semantic/provenance JSON to 2,097,152 characters per component. Candidate projections have equivalent limits. **The row/projection checks are post-fetch:** PostgreSQL constructs the projection and the JDBC driver may buffer rows/values before these checks. They bound application capture/parse/hash/response work, not database or driver memory allocation. Limits or failures make a component unavailable with null count/hashes; rows are never silently truncated. Error messages and database details are not returned. These are per-query/projection bounds, not a guarantee on connection-pool wait time or total HTTP latency.

Server logs identify the failed component, exception class, validated SQLSTATE when available, and a fixed reason. Raw exception messages and stack traces are deliberately omitted because driver/parser messages can contain connection details or projected values. The response contains none of these diagnostics.

The response reports start/end instants, participating-component completeness and failure names. `complete` means the **implemented participating components** were captured, not that the entire system or ontology is represented. `limits.unavailableFields` is the field-path inventory of values this slice cannot establish, including both `unavailable` and `unknown` sentinels. D2 projection and historical reconstruction are `unavailable`; deployed UI build, effective flags and clone lineage are `unknown`. These fields remain listed even in a complete participating-component capture; runtime read failures are separately named by `capture.failedComponents`. Workflows and telemetry/history are excluded. Measurement-time binding remains unavailable.

The loaded catalog hash, source (`mount`, `classpath`, or `unavailable`) and full ontology provenance hash come from the **same startup-loaded catalog**. Editing a mounted file after startup cannot change only the manifest's provenance. Missing or malformed ontology provenance is unavailable and makes capture partial. D2 projection remains unavailable; this slice adds no second ontology authority, file split or publication path.

## Validation and release gate

Focused tests cover numeric equivalence without precision loss, insertion/edit/deletion, ordering, timestamps, failure isolation, unavailable candidates/fields, projection limits, strict response fields, missing catalog provenance, safe failure diagnostics, and real MVC/interceptor/demo access. PostgreSQL tests use the production repositories' schemas in an isolated Testcontainers database. The transaction test checks PostgreSQL's actual `transaction_isolation` and `transaction_read_only` settings and proves that a row committed by another connection remains absent from later component reads in the capture. The whole backend suite and its role/access/CORS/constructor guards are required before merge; a machine without Docker cannot provide the PostgreSQL proof.

After independent exact-head review and an authorized health-gated deployment, verify: anonymous/managed/demo GET and HEAD denied; administrator GET succeeds without caching; component counts/statuses and source kind are plausible; failed components remain explicit; no raw fields appear. Compare two captures with only telemetry/lastSeen movement and confirm configuration fingerprints remain stable. Do not change a live device merely to test a hash. Until these checks are recorded, this is implemented, not live-verified.
