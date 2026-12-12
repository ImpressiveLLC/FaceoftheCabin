# W-117 G1 | Configuration and maintenance coverage, 2026-12-12

**G1 remains open.** The offline administrator probe delivered the expected guide section in full for all 20 development questions. Those questions cover 18 distinct sections in three guides. The [coverage register](coverage.md#completion-accounting) still calls for an agreed list of applicable normal and failure paths. Their total is unknown here.

## Reviewed material and remaining work

“Source-reviewed” records the guide authors’ stated repository review at their cited revisions. This audit checked the guide references and routing evidence. It did not independently revalidate each procedure or establish named domain approval. “Unreviewed” requires an explicit label. An unmapped heading or an untested procedure alone says nothing about its review status.

The [G1 assignment](../../governance/proposals/2026-12-12-backlog-reconcile-top5-and-ask-gates.md#3-ask-completion-gate-list) names Codex for the table and Code for fixes. The owner column follows the [dependency owners](../wsjf-backlog.md) and [gap register](coverage.md#gap-register). These are roles for follow-up, with individual reviewers unconfirmed.

| Scope and C2 IDs | Source-reviewed evidence | Whole sections delivered, Nov 18 → #781 | Review or verification still needed | Follow-up owner |
|---|---|---|---|---|
| Configuration C01–C07 | [Five settings sections](../user-guide/configuration.md#environment-variable-reference-first-extension-w-117-c2-slice-1) cover camera, vault, weather, addresses and instance settings. | 6/7 → 7/7 | G01/G09. The [historical inventory](source-inventory.md#configuration-references) lists 146 names. Review requiredness, binding, validation, reload and failure behavior per setting. [Semantic coverage](../user-guide/configuration.md#remaining-configuration-work) is unknown. | Documentation and implementation reviewers |
| Maintenance and recovery M01–M07 | [Seven recovery sections](../user-guide/operations-recovery-reference.md) cover restore, two login paths, monitoring, heartbeat, pruning and key access. [Offline test evidence](operations-recovery-evidence-2026-11-18.md) records the earlier checks. | 3/7 → 7/7 | K10/G04. Reconcile [store-specific recovery](../user-guide/operations-recovery-reference.md#restore-status-by-store) with the [operations manual](../../MAINTENANCE.md#database--storage). A consistent replacement-host restore and feature checks remain unverified. | Operations/data maintainer |
| Identity I01–I04 | [Four access sections](../user-guide/access-and-storage.md#how-someone-becomes-an-administrator) cover administrator assignment, sessions and two link flows. | 2/4 → 4/4 | K08/G07. Check each role’s allowed and denied paths, including fallback and sources. | Security reviewer |
| Credentials I05–I06 | [Credential inventory](../user-guide/configuration.md#where-each-credential-lives-and-how-it-changes) and [access boundaries](../user-guide/configuration.md#credentials-and-access). | 2/2 → 2/2 | K17/G07. Broader role filtering and safe recovery still need evidence. | Security reviewer |
| General maintenance beyond C2 | The [maintenance supplement](../user-guide/maintenance.md) cites the [primary runbook](../../MAINTENANCE.md). The [October topic map](ask-coverage-map-2026-10-30.md#e-maintenance) lists E1–E19. | Outside this sample | Reconcile historical labels against current guides. For example, E1 was marked missing and [disk warnings](../user-guide/access-and-storage.md#disk-space-warnings) now have a section. Verify wording, routing and failure paths before closing it. | Codex for inventory, Code for fixes |
| Adjacent device configuration | [16 device and fan cases](ask-device-add-and-variable-fan-cases-2026-12-12.md) are explicitly **unreviewed** development material. | Excluded | G11. Seven expectations are proposals. Resolve the guide gaps and review expectations separately. | Cowork and Code, Codex review |

## What reached the administrator

For the [same 20 IDs](ask-coverage-c2-check-2026-11-18.json), the [November 18 record](ask-coverage-c2-check-2026-11-18.md#per-question-backend) at `f7459bd6` and the December report give three separate counts.

| Measure | November 18 | December 12 |
|---|---:|---:|
| Expected category ranked first | 13/20 | 13/20 |
| Expected category selected, including ties | 14/20 | 13/20 |
| Expected section delivered whole | 13/20 | 20/20 |

C07, M02, M03, M04, M05, I02 and I04 reached the expected section through other categories. M04 previously tied without delivering the text. M03 now selects `user_auth_role` first and also selects `recovery_grafana_outside_panel`. The earlier probe checked section identity and looked for a truncation marker. The [#781 harness](../../../cabin-orchestration-platform/backend/src/test/java/com/cabin/orchestrator/helpdesk/AskDeliveryHarnessTest.java#L238) checks exact source text within 6,000 characters using an empty knowledge repository.

C01/C02 share one section and C06/C07 share another. Of 18 target sections, 17 are administrator-only. [M03’s Grafana section](../user-guide/operations-recovery-reference.md#grafana-login-outside-the-embedded-panel) is household-visible. All 20 calls used the administrator role. Household delivery, denials, generated answer quality and live behavior were not measured by this probe.

## Evidence trail

- [PR #781](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/781) merged as `6c545e92cddf8fd6d1d3e0370516dd53bed83aa1`. Its Git tree matches the head used for the independent reproduction `545eb8072a28441a830c114279bd2afe69b465bc`. The supplied local `target/c2-coverage-report.json` has SHA-256 `1071baa4f528128c279ab89f81c85fa663944b4cd11c42bc943e105220055df9`. The report is outside Git. This audit checked its rows and inputs without rerunning the probe.
- All five recorded SHA-256 hashes match after LF normalization. Inputs were the question file, [routing map](../rag/context-fixtures-r2.json) and the three guides above. The [backend map](../../../cabin-orchestration-platform/backend/src/main/resources/rag/context-fixtures-r2.json) matches the documentation copy. Each question’s expected category maps to its reported guide anchor. For every row, at least one selected category references that same anchor.
- The map references 12 of 16 second-level headings in configuration, 10 of 11 in maintenance, 10 of 10 in recovery and 11 of 11 in access and storage. These counts include headings outside C2. The maintenance supplement is not a C2 target. The [C1 development refresh](../rag/eval-results/2026-12-12-c1-delivery-refresh.md) and the 150-phrasing routing check have separate denominators.
