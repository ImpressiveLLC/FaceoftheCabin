# D11 — Family Hub / Cabin Orchestration Boundary

> Part of [ontology-decisions.md](ontology-decisions.md). See that file's header for edit rules, axioms and WSJF formula.


done

**Resolution: Bounded-context modular platform (Option D).** Not a full merge. Not a literal air gap — one already does not exist. Reviewed 2026-08-31 with two independent agents (Code + Codex) against the live checkout.

### Factual Baseline Corrections

- **The apps are already integrated.** Family Hub calls the cabin Spring Boot backend via `CABIN_API_URL` for profiles, schedule rules, chores, assignments, notes, and cabin activity.
- **Auth partially exists and works correctly for family features.** `GoogleAuthInterceptor.java` validates Google bearer tokens for family-data paths. `actorId` is a family-feature attribution field — a parent can log a chore or schedule entry *for* a child. Authentication (Google token) and attribution (actorId) are intentionally separate concerns. Code audit 2026-09-01 confirmed actorId does not grant elevated permissions and is not a security gap.
- **The API is intentionally internet-reachable** for the public core. `CABIN_API_URL` defaults to `https://api.unicornpingpong.com` per the execution plan decision: "public core app, Tailscale-only admin surfaces." Confirmed live 2026-08-31.
- **The apps have release and design coupling.** Shared themes, cross-app links, cross-app theme-drift tests.

### Domain Ownership

| Domain                                     | Owns                                                                                                                                                                       |
|--------------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| **Family Hub**                             | Schedules, chores, rewards, parental controls, raw child-device identifiers, precise location history, screen-time data                                                    |
| **Cabin Orchestration**                    | Devices, observations, alerts, rules, physical actions                                                                                                                     |
| **Permitted cross-domain (future, gated)** | Minimal aggregate presence assertion only: `{state, confidence, observed_at, expires_at, sources: [coarse classes], policy_version}`. No named child. No precise location. |

### Authorization Prerequisites

These are prerequisites for child device or new cross-domain data flows — not Sprint 3 enhancements:

**Cross-reference — D14 (Kiosk Auth Model, 2026-09-04):** CabinSession is the authentication mechanism this section was waiting on for gated-endpoint sign-in. It provides Google-identity-backed 30-day rolling auth without interactive OAuth popups, exactly matching "short-lived credentials" for browser clients. Review D14 before expanding the cross-domain prerequisites list — the session layer is now in place.

- Server-derived principals and per-route policy on *new* cross-domain endpoints (cabin sensor state → family scheduling; family presence → cabin security rules). Note: existing family-feature routes use `actorId` as an attribution field — a parent logging a chore for a child — intentionally separate from Google token authentication. Code audit 2026-09-01 confirmed this is correct design, not a gap.
- Explicit household roles: administrator, adult, child, kiosk/display, service
- Per-route policy enforcement and auditable reads/writes
- Short-lived credentials and denial tests for cross-domain access

### Kids' Device API Feasibility

| Capability                                 | Feasibility                                       |
|--------------------------------------------|---------------------------------------------------|
| Direct self-hosted Family Link API         | Low — no documented public backend API            |
| Screen-time without on-device component    | Low — Android UsageStatsManager is device-side    |
| Coarse phone presence via HA Companion App | High — supported, zone-only available             |
| Wi-Fi association as supplemental presence | Medium — useful corroboration, unreliable alone   |
| Generic smartwatch integration             | Low — no cross-vendor standard                    |
| Custom Wear OS presence publisher          | Medium — feasible but separate maintained app     |
| Aggregate presence into orchestration      | High — feasible after auth and policy gates exist |

### Allowed Initial Uses of Child-Derived Presence

Low-consequence, reversible only: occupancy display, comfort suggestions, or a notification asking an adult to confirm an arm-away change. **Not permitted initially:** automatic unlock, disarm, safety-valve operation, or suppression of critical alerts.

------------------------------------------------------------------------

