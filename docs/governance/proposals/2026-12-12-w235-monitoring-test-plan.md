# W-235 | Can Monitoring trust the time of a reading?

[Testing sprint contract](2026-12-08-mobile-layout-acceptance.md#w-235-follow-up-testing-design-sprint-proposed) · Evidence baseline 537dbe42e552a059a4d8bc8a50f5ed072591937a · Proposed test plan

Start with the distinction between a device reporting and a particular measurement being observed. A fresh connectivity update can coexist with an old humidity reading. A green tile in that case would convey confidence that the evidence does not support. This is a test hypothesis. No incident on a live device has been established.

## First acceptance experiment

Use synthetic messages, the existing adapter harness, a fixed clock and the current pilot binding in an isolated fixture. Assert the binding and unit independently before using the generated profile. Use a declared freshness interval. Capture the actual published payload and timestamp, preserve the source ID through the event projection, then pass the newest-first rows through reportTime and bandCue. Keep expected outcomes separate from generated inputs. Compare the intermediate payload too, so a passing display test cannot hide a lost observation.

| Input sequence | Independent expectation |
| --- | --- |
| A 45% observation older than the interval, then link quality alone | No fresh Normal. Preserve the old observation time when known, otherwise indicate unknown freshness. |
| Same starting state, then a genuine new observation of 45% | With evidence of observation, accept the new time and Normal. Equal numbers alone establish neither case. |
| Retained replay, omitted field or explicit null | No new humidity observation. Separate retained replay from a new partial message. |
| Future timestamp, no declared or adapter interval, signed out, or unbound ID | No fresh Normal. An unbound ID receives no profile cue. |
| An old 65% observation followed by metadata only | Keep stale and last-known Alert distinct from a new observation. No alert or automation changes. |

Zigbee2MqttAdapter.java:599–642 merges the prior attributes, suppresses retained event publication and publishes a new timestamp with the merged payload for non-retained messages. EventConsumer.java:102–103 and CabinEventService.java:62–68 lead into storage. In ui/src/bandCues.js:16–20 the newest numeric match supplies the timestamp. A matching snapshot alone cannot prove when the field was observed. If the upstream publisher repeats cached fields, even field presence may be insufficient. Document the last boundary with trustworthy provenance before deciding on a repair. Do not infer a new observation from a value change alone.

## What already has evidence

Paths and line numbers refer to the baseline above. Java class names are under cabin-orchestration-platform/backend and UI files under cabin-orchestration-platform/ui/src.

| Contract | Existing guard or result | Unproven boundary |
| --- | --- | --- |
| W-160 catalog identity and parity | DeviceCatalogParityTest.java:105–233 and DeviceCatalogServiceTest.java:27–159. #764 adds publication coverage in scripts/ontology/test_deploy_validation_in_ci.py. | A matching catalog cannot establish which fields were observed. |
| W-105 independent meaning | docs/ontology.yaml:1649–1655, docs/ontology/attention-profiles.yaml:12–26 and attentionMapping.test.js tie the field to its profile. test_generate_attention_profiles.py exercises invalid inputs. | A coordinated edit can change both generated data and implementation. Retain an independent [oracle](../verification/measurement-attention/oracle-cases.json). |
| Registry and discovery | #767 checks name before acceptance. #768 covers delayed responses. #775 validates supplied runs. #779 covers actual AVAILABLE changes preserving disabled state. See DeviceRegistryTest.java:385–459 and DeviceDiscoveryControllerTest.java:180–235. | Tile visibility after assignment needs a cross-layer test. Replay and atomic marking are separate concerns. |
| Identity and values | SmartSwitchMetadataTest.java:13–31 and electricalMonitoring.test.js:13–65,108–139 check attribution. #777 characterizes VOC history. #785 Zigbee2MqttAdapterTest.java:341–413 records cached power under partial updates. | Cached power is a synthetic observation. Humidity through the cue evaluator and ambiguous aliases remain NOT_RUN. |
| W-111 presentation | bandCues.test.jsx covers constructed readings. AttentionTokens.test.jsx and AttentionCuesDrift.test.jsx check presentation conventions. | Rendered states and human comprehension need separate evidence. |

## Ranked work and ownership

Provisional active minutes for test design and implementation exclude CI, review, deployment and any behavioral repair. Preserve the current WSJF score. The first experiment has the strongest existing failure analogue. Remaining items are hypotheses, ordered by potential for incorrect attribution, unintended visibility, shared drift and presentation errors.

| Order | Owner and estimate | Exit evidence |
| --- | --- | --- |
| 1 | Code adapter, Codex UI and independent expectations, 70–100 min | Run the table above. Show whether both paths produce indistinguishable timestamps and where evidence is lost. |
| 2 | Codex UI, Code registry, 40–60 min | Reverse conflicting aliases under one parent. Require stable supported attribution or explicit uncertainty. Include a different location, absent energy and legitimate zero watts. |
| 3 | Code lifecycle, Codex UI, 45–65 min | Assigned but disabled stays absent from ordinary Monitoring until enabled. Include unchanged, deferred, ignored and disabled-parent with enabled-service cases. |
| 4 | Codex oracle, Code adapter, 45–75 min | Mutate a boundary, unit and binding separately. Reject each mismatch against frozen W-105 expectations even after regeneration. Restore and pass the control. |
| 5 | Codex rendered checks, Cowork UX challenge requested, 45–70 min | Capture applied styles at narrow widths for Normal, Watch, stale Alert and unavailable. Record human comprehension separately as NOT_RUN until observed. |

## Review and release evidence

1. Confirm feasibility and assign one slice at a time on #656. For each confirmed defect record a failing regression against a pinned baseline before implementing a repair. If the control passes, publish the observation and narrow the hypothesis. Keep synthetic tests isolated from live devices.
2. Check actual path filters under .github/workflows. ontology-catalog-gate.yml covers ontology sources, generators and named consumers. family-notes-backend.yml runs Maven for backend and contract changes. kiosk-cabin-ui.yml runs UI checks for UI, contract and ontology inputs. An ontology-only change does not guarantee a full backend run. Check the W-105 comparator explicitly before counting it. Extend trigger coverage if a future fixture edit can bypass its consumer test.
3. For each candidate record full SHA, run and job IDs, relevant tests executed, failures and skips. [#780](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/780) was a closed, unmerged D7 schema experiment ([negative](https://github.com/ImpressiveLLC/FaceoftheCabin/actions/runs/49025616576), [restored control](https://github.com/ImpressiveLLC/FaceoftheCabin/actions/runs/49026108582)). It provides no humidity result.
4. Require independent exact-head review. For releases check deploy-cabin-backend.yml and deploy-family-hub.yml as triggered, then verify-release.yml for matched W-228 publication identity and a named live receipt. Record any unperformed behavior check as NOT_RUN. Identity, service health and user comprehension answer different questions.

This plan changes no runtime behavior, thresholds, device bindings, commands or release policy. It does not release #712.
