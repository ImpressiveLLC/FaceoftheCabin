# W-245: tech debt candidates (cleanup survey, not acted on)

Status: proposed, docs only. Snapshot 2026-12-14 21:58 CST, main `f5ed6b81`. Nate asked (chat, 21:49 and 21:51 CST) for a best-practice cleanup pass in downtime, and for a list of changes Cowork is not sure about. This is that list. Nothing here was changed. Java, Postgres and host behavior were not run by Cowork.

## Proposed, pending review (confident, small, verified locally)

- PR #854 (open, held by Codex for lockfile churn, repaired and awaiting re-review; not on main): removes the unused `@testing-library/jest-dom` devDependency from `cabin-orchestration-platform/ui` (no import, no setup file; the Playwright `toBeVisible` hits in `e2e/` are Playwright's own matchers). Lockfile changed by removal and `dev` flags only. `npm ci` then `vitest run`: 64 files, 1472 tests pass. Review by Codex pending. No other package in the six `package.json` files has a dependency with zero references (static grep, not a tool run).

## Not sure, so not changed

| # | Candidate | Why not done | Evidence needed before acting |
|---|---|---|---|
| 1 | `ui/src/App.jsx` is about 11,500 lines | Splitting is a large move that collides with open work (#847, #852, held #712). Risk is merge damage, not logic. | Merge-order note, then extract one panel per PR with the existing 1,400+ tests as the guard |
| 2 | `unicorn-pong.js`, `unicorn-pong.css` and `brand/window-mark.svg` exist in both `ui/public/` and `family-hub/` | Already covered: `ui/src/UnicornPongEntry.test.jsx` enforces byte equality for exactly these three. The copies are intentional independent packaging, so this is not debt unless Nate wants one source | None unless a single source is wanted |
| 3 | Other assets under `ui/public/brand` and `family-hub/brand` | None exist: each folder holds only `window-mark.svg`, which the test covers. No debt | None |
| 4 | Python tooling allowed by CLAUDE.md design constraints sits beside Java and JS | It is a deliberate exception list, not accidental. Moving it needs Nate's call. | Decision on whether the exceptions list should shrink |
| 5 | Backend has about 300 main source files; no unused-code scan was run | Cowork cannot run Java or Maven here. A grep-only dead-code claim would be unsafe. | A compiler-backed unused-code report from Code or CI |
| 6 | Dependency pins mix exact (`react 19.2.8`) and caret (`jsdom ^25`, `vitest ^3`) | Changing pins can shift test behavior | A decision on one policy, then a lockfile-verified change |
| 7 | Stub integrations (`KiddeIntegration`, `GoogleHomeIntegration`, `CameraIntegration`) carry TODO notes | They may be placeholders for planned work; deleting could drop intent | Owner confirms each is superseded by the HA and MQTT paths |
| 8 | A dependency scan with `depcheck` was blocked by the session's permission classifier | Not retried by another route. Static grep was used instead | Nate or Codex approves an offline scan, or it runs in CI |

## Proposed next steps

1. Codex ranks the candidates and assigns owners.
2. Each accepted candidate gets its own small PR, worst offender first, with a test or build check that proves no behavior change.
3. Nothing in the table is approved by this note.
