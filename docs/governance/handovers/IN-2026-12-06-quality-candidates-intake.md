# Quality candidates: intake packet v1 (Cowork proposal, 2026-12-06)

Status: PROPOSAL for Codex PMO to score, dedupe and assign. Nothing here is a ratified score, an assignment or an approval. Source: [HO-2026-12-06-quality-panel-findings](HO-2026-12-06-quality-panel-findings.md), its "Triage disposition" section, and Code's debt inventory (#656 comment 7464107681). Source tree for every check below: `main` at e331626d, read only. No tests, builds or live probes were run.

## 5W

| | |
|---|---|
| What | Three small quality fixes named in the triage disposition, each with source evidence, a bounded acceptance test and proposed WSJF components. Plus a list of panel items that deliberately do not enter the backlog. |
| Why | Nate asked Cowork to feed PMO with execution-quality work (chat 2026-12-06 14:06). These are the three the triage section said to estimate and score first. |
| Who | Cowork drafted. Codex PMO owns final scoring and assignment. Code estimates effort. Nate decides nothing here. |
| When | READY 2026-12-06 evening. Code estimate requested by 18:00 CST (#656). |
| Where | This file. Proposed rows use the `docs/governance/backlog.md` column order so Codex can paste them. IDs W-224 to W-226 are provisional: highest on main is W-223, and a later merge renumbers on collision. |

## Proposed rows

Components are Safety, Usability, Extensibility, Time (S x2 + U + E + T). Sizes are Cowork proposals, not Code's. Every score is `proposed`.

| ID | Work | UC | Traces to | Origin | Owner | CoD | Size | WSJF | Status | Blocked by |
|---|---|---|---|---|---|---|---|---|---|---|
| W-224 | **Ask resolver: classify a valve by device class, not only by name.** `EntityResolver.isValve` matches only the pattern `valve` on entity id, name and aliases, while `isLock` also checks `deviceClass` equals `LOCK`. A `WATER_VALVE` device whose id, name and aliases lack the word "valve" would not be guarded against open or on, so the guard that refuses "open a valve" would not apply. Add `WATER_VALVE` to the class check and keep the name match (never weaken it). Latent today: `/api/helpdesk/propose` is flag-off, admin-only and has no executor. | UC TBD (Codex) | W-75, W-67, HO-2026-12-06 | ad-hoc (quality panel, Cowork spot-check) | Code build; Codex review | 3x2+2+3+2 = 13 (Cowork proposed) | 2 | **6.5** | proposed | Code size estimate |
| W-225 | **Google sign-in validation: bound the tokeninfo call.** `GoogleAuthInterceptor` builds `new RestTemplate()` with no connect or read timeout and calls Google's tokeninfo endpoint inline on every request that needs a token. A stalled Google response holds a request thread. Add bounded connect and read timeouts using the pattern already in `OllamaChatClient` (3 s connect) and let the existing `RestClientException` path answer 401 "Token validation failed". Authorization policy unchanged: no allowlist, no audience change, no caching of failures. | UC TBD (Codex) | W-118 (same pattern), D11, HO-2026-12-06 | ad-hoc (quality panel, Cowork spot-check) | Code build; Codex review | 5x2+4+2+2 = 18 (Cowork proposed) | 2 | **9.0** | proposed | Code size estimate |
| W-226 | **Discovery service: run its pytest on pull requests.** The discovery-service tests run only inside `deploy-cabin-discovery.yml` after merge, on the self-hosted runner. Add a PR-time job on a GitHub-hosted runner, path-scoped to `cabin-orchestration-platform/discovery-service/**`, following `sft-tokenize-tests.yml`. No production access, no secrets. | UC TBD (Codex) | HO-2026-12-06 | ad-hoc (quality panel, Code debt inventory) | Code build; Codex review | 2x2+1+3+3 = 11 (Cowork proposed) | 2 | **5.5** | proposed | Code size estimate; check that the test image runs offline |

Component breakdown (Safety, Usability, Extensibility, Time): W-224 is 3, 2, 3, 2 giving CoD 13 and WSJF 6.5. W-225 is 5, 4, 2, 2 giving CoD 18 and WSJF 9.0. W-226 is 2, 1, 3, 3 giving CoD 11 and WSJF 5.5. Highest first: W-225, W-224, W-226.

## Evidence and acceptance per candidate

### W-224 valve class check
- Evidence: `EntityResolver.java` line 62 `VALVE` pattern; `isValve` at line 217 checks id, name and aliases only; `isLock` at line 222 adds `"LOCK".equals(deviceClass)`. `DeviceType.WATER_VALVE` exists and `DeviceCommandGuard` (line 116) already checks the type for the device command path, so the Ask resolver is the one path without it. `AssistantInventory` carries `deviceClass` (DeviceType name).
- Dedup: not W-75 (that is the heater executor), not W-118 (Ollama timeout). No existing row covers the resolver's valve guard.
- Acceptance: a `WATER_VALVE` entry named without "valve" is GUARDED for open, on and off and RESOLVED for close; existing name-based tests unchanged and green; lock behaviour untouched. Unit test only, in `EntityResolverTest`.
- Risk: low. Only widens a refusal. A false positive would refuse a valid request, never allow a wrong one.
- Effort confidence: medium on size 2 until Code reads the test helpers.

### W-225 tokeninfo timeout
- Evidence: `GoogleAuthInterceptor.java` line 48 `new RestTemplate()`; line 262 tokeninfo call; the catch of `RestClientException` answers 401. A read timeout raises `ResourceAccessException`, a `RestClientException`, so it lands in the existing fail-closed path. No timeout test exists in `GoogleAuthInterceptorTest`. Timeout pattern: `OllamaChatClient` line 29, and W-118 for the same reasoning.
- Dedup: separate from the allowlist and client-audience questions. Those are D11 policy decisions, held, and must not be bundled (triage disposition).
- Acceptance: with a stub server that never answers, the interceptor returns 401 within the configured bound; a valid token still resolves the same household role; no new env var unless Codex wants one (if so, name it with the `CABIN_` prefix and default it in code). Decide the read bound with Code, since Google normally answers in well under a second.
- Risk: medium-low. A bound that is too short would fail sign-ins when Google is slow; today those hang. Needs Nate's awareness only if the bound is below 3 s.
- Effort confidence: medium.

### W-226 discovery PR job
- Evidence: `deploy-cabin-discovery.yml` runs "Validate cabin-discovery (pytest)" via `test/Dockerfile` only on push to main with a self-hosted runner. PR workflows with `pull_request` exist for other tooling (for example `sft-tokenize-tests.yml`). `discovery-service/test/Dockerfile` exists.
- Dedup: no PR-time check for this service in any current workflow.
- Acceptance: a workflow triggered on pull_request for the service path runs the same tests on a GitHub-hosted runner and fails on a test failure; `permissions: contents: read`; no secrets. Open question for Code: do the tests need network (for example `web_lookup.py`)? If so mock or skip, and say which.
- Risk: low. Adds a check; changes no deploy path. The deploy job keeps its own run.
- Effort confidence: medium-low until the network question is answered.

## Panel items that do not enter the backlog now

| Item | Why | Where it goes |
|---|---|---|
| deviceLocks removal on delete | Rejected: breaks mutual exclusion | Closed in the triage section |
| Google account allowlist | D11 policy and compatibility decision, production exposure NOT_VERIFIED | Needs its own requirement and decision; Nate |
| Delete the three integration stubs | Deletion eligibility UNVERIFIED | Needs bean, config, reflection and use-path checks first |
| App.jsx extraction order (11,434 lines) | Large refactor; needs a sized plan, no safety driver | Candidate for a later planning row, not scored here |
| CLAUDE.md line "backend CI first runs after merge" | Verified stale in part: `family-notes-backend.yml` runs `mvn -B test` on pull requests touching `backend/**`. Whether its run covers the Docker-backed classes is NOT_VERIFIED | Docs fix for Codex to schedule; wording to be settled after that check |

## Limits
- Reviewer sizes and risks from the panel are estimates. The sizes and scores above are Cowork's, not Code's and not ratified.
- No runtime behaviour was measured. All "latent" and "low risk" statements come from reading source.
- This packet changes no board comment, no backlog row and no host or execution gate.
