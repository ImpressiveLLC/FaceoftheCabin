# W-162: Home Assistant telemetry publication boundary

Status: proposed design only, not permission to implement or deploy. Owner: Codex; independent review and disposition: Cowork. Requested on [hub #656, 7449155969](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7449155969). Static baseline: `2569f539bc0ebb12d7dde288da09d921db4342de` (2026-12-05). No host read, credential use, device action or runtime experiment by Codex; attributed owner-run read-only evidence is recorded below.

## Problem and scope

The [static trace](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7446182738) establishes that an HA candidate's changed second poll can publish TELEMETRY, which the Kafka consumer persists and sends to workflow evaluation without a source-lifecycle gate. This conflicts with the recorded [D29 N2](../decisions/D29-ontology-drives-device-adds-and-check-in.md) boundary; D29's recorded/not-ratified qualification remains. Recent telemetry volume from currently candidate sources is now reported below; attribution to this HA path and lifecycle at event time remain unproven.

Proposed repair scope: the HA discovery-to-TELEMETRY publication edge only. Keep polling, raw observations, discovery metadata, stable IDs, candidate visibility and native-parent linking. Do not delete history, enable candidates, change assignments, regenerate the catalog, change match rules, add a registry, or change HA safety automations. This does not claim to gate other adapters or direct event publishers.

## Owner-run evidence, 2026-12-05

[Code's 20:11 CST report](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7449746464) attributes these results to Nate running a single read-only transaction on the host and pasting its output. Codex did not execute or independently reproduce that query. Rows are retained `cabin_event` TELEMETRY, grouped by the source's lifecycle **at query time**, not at event time.

| Current lifecycle | All retained rows | Last 24 hours | Distinct sources, all retained |
|---|---:|---:|---:|
| ASSIGNED | 1,042,857 | 14,729 | 108 |
| CANDIDATE | 655,771 | 5,883 | 64 |
| None (no device row or no lifecycleState) | 244,244 | 10,482 | 46 |
| IGNORED | 8,315 | 25 | 10 |
| Total | 1,951,187 | 31,119 | Not separately reported |

This confirms recent event volume associated with sources that are candidates now; it does not establish that all 5,883 events were emitted while candidate, were unmatched, or came from `HomeAssistantDiscoveryService`. It does not distinguish first/changed polls or explain the `none` cohort. The IGNORED count is another observation to trace, not permission to widen this repair. No row count is a deletion list or a grandfathering criterion. Preserve the proposed fixtures and compatibility gate; do not infer admission from historical event volume.

Separately, [Code's 20:13 CST report](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7449780776) attributes a signed-in, counts-only catalog read to Nate after #694: hash `bf55e5e52bb2`, source `mount`, 28 entries, 262 devices, 262 matched, no disagreements reported. That satisfies Cowork's requested W-161 262/262 follow-up as reported. The snippet omitted the rule-shadow section; it does not close W-170 parity check 7, prove runtime admission, or authorize code/deployment here.
## Existing evidence to reuse

Paths below are under `cabin-orchestration-platform/backend/src/main/java/com/cabin/orchestrator/` at the baseline above.

- `integrations/homeassistant/HomeAssistantDiscoveryService.java`: `discoverLocation` registers candidates and updates observed status; duplicate-native same-measurement suppression precedes `publishIfChanged`. `publishIfChanged` updates last-polled maps and emits only after a changed observation following a baseline.
- `devices/DeviceRegistry.java`: `registerCandidate` preserves existing lifecycle and human configuration; `registerDescriptor` establishes an absent descriptor as ASSIGNED but does not promote an existing candidate. A renamed or configuration-asserted candidate is still a candidate. `lifecycleState` defaults a missing record to ASSIGNED, so that method alone is not proof of admission.
- `devices/model/DeviceLifecycleState.java`: AVAILABLE means accepted into scope but not assigned/configured; ASSIGNED alone allows active use. Health, enabled configuration and lifecycle are separate axes.
- `devices/JdbcDeviceLifecycleStore.java`: restores explicit persisted lifecycle records; missing or invalid lifecycle must not be interpreted as a new grandfather exemption by this repair.
- `kafka/EventConsumer.java` and `events/CabinEventService.java`: persistence precedes downstream evaluation; filtering only in the UI or workflow evaluator would leave forbidden history behind.

## Proposed admission contract, requiring review

Make one publication decision from the current canonical registry record, at the HA publication edge. Reuse the existing registry's descriptor and lifecycle authority; if a small read API is necessary to obtain a consistent pair, add it there rather than deriving authority from mutable status attributes. Do not introduce an independent admission flag or copied device list.

| Registry evidence | Proposed publication disposition | Reason |
|---|---|---|
| Explicit ASSIGNED record, including an existing assigned device retained through rediscovery/restoration | Eligible, subject to ordinary diff and duplicate suppression | Preserves D29 grandfathered devices; no new catalog match requirement |
| CANDIDATE, including persisted, renamed, typed-by-heuristic, parent-linked or configuration-asserted candidates | Ineligible | None of those observations is assignment or authorized enrollment |
| AVAILABLE (accepted but not assigned) | Proposed ineligible; decision required before code | Acceptance into scope is distinct from active use; see decision below |
| DEFERRED or IGNORED | Proposed ineligible | Explicitly outside active scope |
| Missing, invalid or inconsistent registry evidence | Ineligible, observable reason | Never use the missing-record ASSIGNED fallback as authority |

`enabled` alone is neither admission nor revocation of telemetry in this proposal. In particular, do not reuse the command gate (`enabled && allowsActiveUse`) and silently stop observations from an existing assigned-but-disabled device. Preserve that existing telemetry behavior unless Cowork obtains a separate decision that disabled must also stop recording. A candidate with enabled=true still fails admission. Health ONLINE/ALARM, an inferred type, a catalog shadow match, age of a row or the existence of old history cannot grant admission.

Grandfathering means preserving an already established ASSIGNED record through existing registration/restoration paths. It does not mean promoting every record that once emitted telemetry, assuming every descriptor is assigned, or creating a new cutoff-time inventory. Legacy records whose assignment cannot be established are an explicit unresolved compatibility cohort: report them for adjudication before rollout, do not silently convert or discard them. A current CANDIDATE never becomes grandfathered solely because the host impact query finds its history.

## Publication sequence and transition behavior

1. Discover and normalize as today; retain registry observations and linking even when publication is refused.
2. At the publication edge, obtain the registry admission decision. Refused sources emit no TELEMETRY and invalidate their publication-diff baseline, including sources that would also qualify for duplicate suppression. Use the existing last-polled maps for this state; do not retain a second backlog of suppressed observations.
3. For eligible sources, preserve the existing native same-measurement suppression before diff/publication. Admission must never make a duplicate publish.
4. For an eligible source with no baseline, record the current observation and emit nothing. For later unchanged observations, emit nothing; for a changed observation, preserve the existing payload/severity/event behavior and emit once.
5. An ineligible-to-eligible transition therefore starts a fresh baseline; do not replay candidate-era changes or synthesize an event at acceptance. Eligible-to-ineligible invalidates the baseline, so later re-entry cannot replay an old active period. Restart also retains the current first-observation/no-event behavior.

The baseline is about publication eligibility, not whether the registry has observed a value. Tests must explicitly cover a transition with an unchanged value, then a changed value. Do not reset a continuously eligible device's baseline on every poll. When duplicate suppression ceases, preserve the current suppression/diff behavior unless a separate fixture demonstrates a necessary change.

Concurrency contract: adjudicate against one current registry snapshot at the publication decision, not a descriptor captured earlier in discovery. Define that decision as the linearization point: an event already admitted/in flight before a later lifecycle revocation is not retroactively canceled. If the requirement instead forbids all delivery after revocation, a source-local check cannot guarantee it; obtain that stronger requirement before introducing locking, consumer fencing or schema changes. Do not hold a registry lock across network I/O.

## Acceptance fixtures for the implementation PR (not run)

Use `HomeAssistantDiscoveryServiceTest` and its capturing publisher; explicitly establish each fixture's lifecycle. Existing tests that accidentally depend on candidate publication must be split into an intentional candidate-denial case and an eligible assigned-device preservation case, not merely have their assertions removed.

| Fixture | Required observation |
|---|---|
| New unmatched candidate: first poll, changed second poll, unchanged third poll | Registry observation refreshes; zero published events throughout |
| Persisted candidate after restart; renamed/configuration-asserted/parent-linked candidate | Still zero events; no lifecycle or enabled mutation |
| Candidate with inferred recognized type or catalog shadow match | Still zero; shadow evidence is not enrollment |
| Candidate with enabled=true | Still zero; enabled is not admission |
| Existing explicit ASSIGNED device, including restoration/rediscovery | First poll zero; unchanged zero; subsequent change exactly one event with unchanged payload fields |
| ASSIGNED device with enabled=false | Existing telemetry preserved under proposed independent-axis policy; command safeguards unchanged |
| AVAILABLE, DEFERRED and IGNORED | Proposed zero; AVAILABLE expectation must follow the recorded decision before implementation |
| Unknown/missing record and invalid lifecycle representation | Zero; no fallback-based ASSIGNED admission |
| Candidate -> authorized ASSIGNED with latest value unchanged, then changed | Transition baseline emits zero; next change emits once; no candidate backlog replay |
| ASSIGNED -> ineligible -> ASSIGNED | No events while ineligible; re-entry baseline zero; later change once |
| Eligible native parent + eligible HA sensor reporting the same measurement | Duplicate HA event remains suppressed |
| Eligible derived/different-measurement HA entity under that parent | Keeps its own changed event, preserving existing suppression exceptions |
| Ineligible derived entity or binary/switch entity | Cannot use a duplicate-suppression exception to bypass admission |
| Two locations or two stable IDs with similar names | Independent eligibility/baselines; no cross-device or cross-location contamination |
| Lifecycle changes between discovery and publication decision | Decision uses current registry snapshot, not stale discovery-time state |

Add a focused publisher-to-consumer seam assertion that a refused source produces no event for persistence/workflow consumption; no new consumer filter is needed merely to make that assertion pass. Preserve existing command, role, write-gate and demo tests. Run the whole backend suite including real PostgreSQL tests before the implementation merge; unavailable Docker is not a passing result.

## Decisions, evidence and release gates

1. **Cowork decision before implementation:** Does AVAILABLE permit telemetry without assignment? Recommendation: no for this bounded active-use boundary, but record the choice explicitly; do not conflate acceptance with matching or enablement. Also confirm preserving telemetry for explicit ASSIGNED/enabled=false devices and the publication-decision concurrency contract above.
2. **Compatibility evidence before rollout:** establish how current assigned HA devices are restored/registered, and identify legacy cases without affirmative assignment evidence. This must use authorized evidence; no host access is authorized by this note. Code's current-candidate history count describes current lifecycle, not lifecycle at event time, and cannot by itself prove historical violations or a deletion set.
3. **Separate implementation assignment:** named author, scope/fixtures agreed, frozen READY -> independent ACK -> CLEAN/HOLD -> named merge owner with applicable deployment go. This design PR authorizes none of those runtime changes.
4. **Post-deploy:** owner records health gate and passive evidence that admitted streams continue and candidate changes do not create new TELEMETRY. No live accept/disable/command or safety stimulus just to prove the fix. Historical rows remain untouched; demo-token and signed-in catalog checks remain their separate lanes.
5. **Rollback:** revert the future implementation under an explicit release decision; that restores the prior publication gap. This design itself changes no runtime behavior. Do not describe rollback as enforcing N2.
