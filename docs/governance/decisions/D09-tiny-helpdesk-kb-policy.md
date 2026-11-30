# D9 — Tiny Helpdesk KB Policy

> Part of [ontology-decisions.md](ontology-decisions.md). See that file's header for edit rules, axioms and WSJF formula.


done

### Response Behavior

- **Operational questions** (valve reset, leak response, sensor states): KB required + citation required. Refusal if not in KB — no fabrication or generalization.
- **General background questions** (what is Zigbee, what does MQTT mean): model general knowledge acceptable, clearly framed as general knowledge. Never blend KB and general knowledge in a single answer without explicit distinction.

### KB Content — First Build Priority

1.  Safety-critical runbooks (leak response, valve reset, freeze protection, intrusion deterrent reset) — `manually_curated` only
2.  Device troubleshooting (sensor offline, pairing failure, state issues)
3.  Architecture and ontology reference (admin context)

### Audience & Authorization

**Current:** admin (Nate) only. **Target:** household users (family members). KB must be role-aware from the start — household-facing content must omit network topology, IP addresses, credential hints, and admin-only detail. Redaction policy must be designed before household access is enabled, not retrofitted.

### Sprint Milestone Split

- **Sprint 0 DoD (accepted):** Ollama + Open WebUI deployed, isolated, benchmarked. Infrastructure-only.
- **Sprint 2 DoD:** One grounded-answer test passing with citation. One correct refusal test passing. These gate "Tiny Helpdesk complete."

------------------------------------------------------------------------

