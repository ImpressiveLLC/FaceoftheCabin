# Opportunities as shared workflows: plan contract and executor audit (W-194)

Date: 2026-12-03. Status: **proposed; documentation only, nothing ratified.** Requested by Nate, 2026-12-03: articulate a plan, including an MVP, that lets an Opportunity become a shared workflow. Nate chose option (c): define one harmless notification recipe and prove the chain before building any detector, with synthetic evidence explicitly limited to testing and real eligibility disabled until an evidence source is reviewed. He also ordered a read-only audit of the workflow executor, held implementation, and listed six points to tighten, all of which are built in below. Base inspected: `origin/main` `86efb764`. Work: W-194 and UC-26 in the [platform backlog](../backlog.md) and [use cases](../use-cases.md), which own scores and statuses. Nothing here authorizes a build, a host query, a merge or a deployment.

Revised 2026-12-03 after Codex's exact-head HOLD on `a8ca715b` ([#676 comment 7402226061](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/676#issuecomment-7402226061)), return 1: one consolidated repair of five contract and audit gaps plus two audit corrections. Each claim was checked against source before it was accepted.

This follows the [card action affordance proposal](2026-12-02-card-action-affordance-and-next-best-action.md) (W-190, merged as a proposal), section 2.4, which set the gates for an "Automate?" cue and said an executor with exact principal, targets, values, schedule, plan hash, expiry, revalidation and run receipt had to exist before any create route is enabled. This document answers what that executor has today, and defines the contract that closes the gap. D27 governs: standing rules run in the platform `WorkflowRuleService` (Q-OC-5), every action is confirmed (R-OC-7), one interaction model (R-OC-11).

**Boundary, unchanged:** cabin freeze, leak and siren automations stay in Home Assistant (`CabinAutomations`). No recipe in this document may use a valve, lock, siren, leak or freeze trigger or action.

## 1. Direction given and decisions still open

| Given by Nate, 2026-12-03 | Effect here |
|---|---|
| Docs-only contract plus a read-only executor audit; hold implementation | Sections 2 and 3. No code, schema or route changes |
| Option (c): recipe first, synthetic evidence for testing only, real eligibility disabled until an evidence source is reviewed | Section 3.2 and 3.3 |
| Option (a), a repeated-manual-action detector, later | Not designed here. It brings telemetry and inference work and cannot separate intent from retries, corrections and shared-device use |
| Avoid option (b), a noisy-alert recipe | A recipe that adds notifications can worsen the problem it targets. The audit found a potential, human-mediated loop if a future recipe bridged noisy-alert opportunities (finding X5); there is no automatic loop today |

| Open for Nate (proposed answers in the text) | Where |
|---|---|
| MA-23: who may read rules and run receipts, and whether an owner's email is shown. **Open**; Codex's recommendation is in 3.8 | 3.8 |
| MA-24: who may create a workflow from an Opportunity. **Ruled** on the PR: administrator only for the MVP, aligned with MA-22 of W-190 | 3.8 |
| MA-25: unused-plan expiry. **Ruled** on the PR: 300 seconds as a configurable starting point, not an established requirement; distinct from committed-result retention (3.5) | 3.4 |
| MA-26: whether the MVP household notice has any phone push channel. **Ruled** on the PR: none | 3.2 |

MA-24, MA-25 and MA-26 were ruled on the PR (comment 7402211396) under Nate's delegation of 2026-12-03 23:16 CST and he can overrule them. Nothing built depends on them.

## 2. Executor audit (read-only)

**Method.** Source read on `main` `86efb764`. Nothing was run: no tests, no host query, no runtime check. Where a conclusion rests on a code comment rather than on code read here, it says so. Files read: `RulesController.java`, `WorkflowRuleService.java`, `WorkflowActionTargetValidator.java`, `JdbcWorkflowRuleStore.java`, `JdbcWorkflowExecutionStore.java`, `JdbcWorkflowVocabularyStore.java`, `CommandCatalogService.java`, `GoogleAuthInterceptor.java` (the `/api/rules` gate), `NtfyAlertPublisher.java`, `OptimizationOpportunity.java`, `OpportunityStatus.java`, and the opportunity and alert-history services that name `WORKFLOW_ACTION`. Creation and unattended execution are audited separately, because validation at confirm time cannot show that a later run rechecks anything.

### 2.1 Creation and edit path

| ID | Class | Finding | Evidence |
|---|---|---|---|
| C1 | Supported | A rule is always saved disabled; going live needs a separate `/activate` call. Create and activate both run the reopen guard and the target validator (device exists, has the required capability, lifecycle allows active use) | `RulesController.createWorkflow`, `activateWorkflow`, `WorkflowActionTargetValidator.validate` |
| C2 | Supported | `createdBy` is set server-side from the authenticated request, not taken from the body | `createWorkflow` (`actorEmail(request)`) |
| C3 | Gap | **No idempotency or replay control.** `workflowId` comes from the request body and `save` is an upsert on it. A resubmission with the same id silently overwrites the existing rule's fields, including its enabled flag (reset to disabled) and its whole action list, while keeping the original `created_by`; a resubmission with a new id creates a second rule. There is no plan id, idempotency key or "original result" to return | `createWorkflow`; `JdbcWorkflowRuleStore.save` (insert with update on conflict) |
| C4 | Gap | **No server-resolved plan, plan hash, expiry, single use or inventory version.** The body is the rule itself, so there is nothing to bind a confirmation to | `createWorkflow` takes a `WorkflowRule` |
| C5 | Gap | **No recipe, no source link.** `WorkflowRule` carries no opportunity id, recipe id or provenance, and the opportunity store is a separate store with its own admin-driven status route | `WorkflowRule` record; `OpportunityStatus` |
| C6 | Gap | **Principal check is only "signed in and not read-only".** Guest and demo tokens and managed Viewers are refused on writes; I found no per-route role check in `RulesController`, so "administrator only" or "may create workflows" (MA-22, MA-24) is not enforceable today | `GoogleAuthInterceptor` (writes under `/api/rules` need a verified identity; Viewer and guest read-only comments) |
| C7 | Gap | **Validation skips unknown actions.** The validator `continue`s for an action id missing from the supported vocabulary, so such a rule can be saved and activated; the run later records `success:false, Unknown actionDefinitionId` | `WorkflowActionTargetValidator.validate` (`vocab == null`), `WorkflowRuleService.executeAction` default branch |
| C8 | Gap | **Edit paths bypass confirmation.** `retarget` changes an action's target on a live rule with only the target validator and no new confirmation, so any plan hash would be stale the moment it runs | `RulesController.retargetAction` |
| C9 | Unverified | Delete is `DELETE FROM workflow_rule`; `workflow_execution.workflow_id` references `workflow_rule` with no cascade, so deleting a rule that has run receipts may be refused by the database. Not tested and not caught by the controller | `JdbcWorkflowRuleStore.delete`, `JdbcWorkflowExecutionStore` table |
| C10 | Gap | Location is stored but I found no creation-time check that the trigger device and action targets belong to the rule's location. The run-time counterpart is X10 | validator and controller read |

### 2.2 Unattended execution path

| ID | Class | Finding | Evidence |
|---|---|---|---|
| X1 | Supported | A rule that is disabled stops matching. `findByTrigger` filters on `enabled` and `DEVICE_EVENT` each time an event is consumed, so an event consumed after a disable is not matched | `JdbcWorkflowRuleStore.findByTrigger`, `WorkflowRuleService.evaluate` |
| X2 | Supported, qualified | **Recorded-event dedup only.** `handleTriggerMatch` checks for an existing execution for the rule and event and for an active execution, then calls `fire`, which runs the actions and only then saves the execution record. A unique index on workflow and source event protects against duplicate receipt rows. It does not prevent a repeated side effect after a crash or a failed save, or two competing executions that both pass the initial check. Edge detection while an execution is active and per-action cooldown also exist. This is not exactly-once delivery and does not guarantee a receipt for every attempted effect (see X11) | `handleTriggerMatch`, `fire` (actions, then `executionStore.save`), `JdbcWorkflowExecutionStore` |
| X3 | Supported | Command actions are recorded ACCEPTED, then CONFIRMED or UNCONFIRMED by a scheduled re-check, and UNCONFIRMED raises a CRITICAL alert. Reopening the main valve is kept off every event-triggered rule | `executeValveCommand`, `checkConfirmation`, `validateReopenGuard` |
| X4 | Gap | **No re-check at run time of the validator's conditions.** `fire` and `executeAction` do not call `WorkflowActionTargetValidator` or recheck the rule's own permissions. Command actions recheck only that the device is enabled and command-capable (`isCommandAllowed`); lifecycle is gated in `DeviceRegistry.sendCommand` according to the validator's own comment, which I did not read in `DeviceRegistry`. Notification and log actions recheck nothing | `fire`, `executeAction`, `CommandCatalogService.isCommandAllowed` |
| X5 | Gap | **The only notification action is not harmless.** `notify_critical` publishes a `WORKFLOW_ACTION` event at CRITICAL. A CRITICAL event is pushed to the phone at ntfy priority "urgent" when a topic is set, and `WORKFLOW_ACTION` is also in the automation-event lists used by `AlertHistoryService`, `CabinEventService` and `AlertFrequencyAnalyticsService`, so a workflow notice appears in alert history and counts toward the noisy-alert opportunity type. That is a **potential, human-mediated** feedback loop, not an existing automatic one: `evaluate` ignores any event type starting with `WORKFLOW_`, and no path from an Opportunity to a workflow exists today. It would become a loop only if a future recipe bridged noisy-alert opportunities to a notification. `log_event` writes nothing new and is not a notification | `publishNotification`; `NtfyAlertPublisher.publishIfCritical`; the three services above |
| X6 | Gap | **No execution identity.** A run records the rule and the triggering event but not who the run is attributed to. `createdBy` is a string that is never re-read at run time, so a deactivated or downgraded owner's rule keeps running | `WorkflowExecution` record; `fire` |
| X7 | Gap | **No safety-scope exclusion at run time.** The only exclusion is the reopen guard, enforced at create and activate. Nothing keeps a rule from acting while an alert is active at the site | `validateReopenGuard`; `fire` |
| X8 | Gap | **Disable does not stop in-flight work.** A disable prevents new matches only. A run already inside `fire` finishes all its actions; scheduled command-confirmation checks continue; an active state-trigger execution stays active until the condition clears or a person clears it | `fire`, `confirmationScheduler`, `handleTriggerCleared` |
| X10 | Gap | **Run-time trigger matching has no location or eligibility filter.** `findByTrigger` treats a null trigger device as any device, with no location filter, and `handleTriggerMatch` adds none. A rule scoped to "any device at one location" would match events from every location and from devices reassigned or added later, and nothing checks at run time that the event source is non-safety. The stated exclusions are therefore data and interface policy, not enforcement | `JdbcWorkflowRuleStore.findByTrigger`; `handleTriggerMatch` |
| X11 | Gap | **Action-before-receipt window.** Because `fire` runs the actions before `executionStore.save`, a crash or failed save leaves an effect with no receipt, and a retry could repeat it. No runtime failure experiment was run; this is read from the order of calls | `fire` |
| X9 | Gap | **Receipts and rules are readable without signing in.** `GET /api/rules/**` is an open read by design (D14), and the rule JSON includes `createdBy`, an email. Execution history is open the same way | `GoogleAuthInterceptor` rules-read carve-out; `WorkflowRule` |

### 2.3 What this means

Supported today: a disabled-by-default rule, structural target checks at create and activate, recorded-event duplicate protection (qualified, X2), run receipts, command confirmation, and an effective "turn off future runs" that applies to the next consumed event. Gaps for this feature: no plan binding, no idempotent create, no source link, no role check beyond signed-in, no run-time recheck of permission, availability, location or safety scope (X4, X7, X10), no execution identity, no delivery or recovery semantics for an action that runs before its receipt is saved (X11), no harmless notification action, and open visibility of rules and receipts. The gaps are findings, not defects ruled by this document; each becomes a follow-up in section 5 or a decision in section 1.

## 3. Contract (proposed)

### 3.1 Objects

| Object | State today | Proposed |
|---|---|---|
| Opportunity | Exists: id, type, device, evidence, status OPEN / ACKNOWLEDGED / RESOLVED, driven by a person | Unchanged. Gains a production eligibility flag per source (3.3) |
| Recipe | Does not exist | Versioned, code-seeded, never user-editable (same ownership as the workflow vocabulary). Names the opportunity type and device class it applies to, one trigger, one or more actions, bounded parameters, required evidence, and its exclusion list |
| Plan | Does not exist | A server-resolved preview of one recipe applied to exact targets and values for one principal. Single use. Confirmation binds to it |
| Workflow rule | Exists | Unchanged engine. Provenance recorded beside it, not inside it (3.6) |
| Run receipt | Exists as `workflow_execution` | Gains an execution-identity field and a skip reason (3.8) |

### 3.2 The MVP recipe: household notice

- **Purpose:** prove the whole chain with no device command and no safety effect.
- **Trigger:** one existing state trigger on a non-safety signal: `trigger_battery_low_detected`, bound to **one exact, named, non-safety test device**. "Any device at one location" is excluded from the MVP, because the engine treats a null trigger device as any device in any location (X10). The trigger is informational and does not duplicate any Home Assistant automation.
- **Action:** a new supported action, working name `notify_info`: an in-app household notice, event severity INFO, **no phone push**, not placed in the automation-event lists, not counted by the noisy-alert analytics, so it cannot enter the X5 loop. Any push channel is a separate ruling (MA-26, proposed answer none).
- **Reset mode and cooldown:** a cooldown is part of the recipe (proposed starting value to be fixed in design), because a state trigger re-reports.
- **Effect classes:** creating the rule is E4; each run's effect is a record only.
- **Not** `notify_critical`, and not any valve, lock or siren action.

### 3.3 Evidence, synthetic and real

- A test-only source type, working name `SYNTHETIC_TEST`, may create an Opportunity for the recipe, and only in an **isolated test environment with its own test inventory, its own test events and its own notice sink**. It is labeled synthetic everywhere it appears, and no job ever creates it.
- A synthetic Opportunity and any plan, rule or run that carries synthetic provenance are **rejected by the server at production confirmation, at activation and at execution**, by a provenance check and not by a flag alone, so a synthetic Opportunity can never enable a rule against live inventory or live events.
- A live synthetic trial, if ever wanted, is a separate decision for Nate alone and is not part of the authorized test-only MVP.
- In production every real evidence source is **disabled for this feature**: the Opportunities panel shows the recipe's gates and "no reviewed evidence source", and "Review options" is not offered.
- Enabling a real source needs a reviewed evidence-source note (what the evidence is, its false-positive paths, its privacy limits) and Nate's decision. A detector (option a) is out of scope.

### 3.4 Plan and confirmation binding

The plan is resolved by the server from a recipe and a request, and is not accepted from the client. The confirmed content is **all** of: plan format version; recipe id and **recipe version**; principal; **execution identity** (3.8); location; every target device id; every parameter value; trigger id and trigger scope; every action id with order and cooldown; reset mode; **sharing scope**; inventory version; the Opportunity id and the status it had when the plan was made. Confirmation sends the plan id, the plan hash (over a canonical serialization fixed in design) and the principal. The server rejects the confirmation if the plan expired, the principal differs, any field would now resolve differently, the recipe version is no longer current, or the Opportunity is no longer eligible, and it revalidates permissions, target availability and supported operations before saving. Expiry of an **unused** plan: **300 seconds, ruled as a configurable starting point (MA-25)**; it is the existing default of the separate Ask proposal route and is not an established requirement for this one. It is distinct from how long a committed result is kept for retries (3.5).

**Lifecycle of a confirmed plan.** Confirmation authorizes creation **and one activation of exactly that plan**, in one request and with no second popup: the server creates the rule disabled, then activates it only after revalidating permissions, targets, location, non-safety eligibility and the active safety scope (3.9). If activation fails revalidation, the rule stays a disabled draft and the person is told why. Later, the owner may disable a recipe-backed rule at any time and re-activate it without a new plan **only if** no bound field has changed and revalidation passes; activation never alters a bound field.

**Bypass paths.** For a rule that carries recipe provenance, any change to a bound field (targets, parameters, trigger, actions, cooldown, reset mode, location, owner, sharing scope) through the existing upsert, retarget, owner reassignment or a sharing change is rejected on those routes and needs a newly resolved and confirmed plan, which supersedes the old one and retires its hash. Disabling is always allowed. Rules without recipe provenance keep today's behavior unchanged.

The sheet shows the whole plan, and the person chooses an option, inspects it, and confirms in the same sheet with Cancel as the default focus. Opening the sheet is never confirmation. Options shown are those authorized for this need, not every rule the person could create.

### 3.5 Replay and retry

- The plan id is a single-use idempotency key. The first successful confirmation creates the rule and its provenance together and stores the committed result against the plan id.
- **Order of checks.** Authenticate and authorize the caller first. Then look up a committed result for that plan id **before** applying unused-plan expiry or Opportunity-eligibility checks (the Opportunity is ACKNOWLEDGED by the confirmation itself, so eligibility would otherwise reject a legitimate retry). A **retry** with the same plan id, same hash and same principal returns the original result and creates nothing (marked as a replay). It never creates a second rule.
- A different hash or a different principal never receives another caller's result and is rejected. An **unused** expired or unknown plan is rejected and a new plan is needed.
- How long committed results are kept for retries is bounded and is a design decision for F1 (distinct from the unused-plan expiry).
- A confirmation that failed before anything was saved may be retried until expiry, because nothing was created.
- Two simultaneous submissions are decided by a uniqueness constraint on the plan id; the loser reads the winner's result.
- The existing create route's overwrite behavior (finding C3) is not reused for this path.

### 3.6 Provenance, acknowledgment and resolution

- The rule and its provenance (plan id, recipe id and version, Opportunity id, plan hash, owner) are created in **one transaction**, with the Opportunity's move to ACKNOWLEDGED recorded in the same unit. Both are JDBC stores; whether they share a transactional datasource is **to be confirmed in design**, and if not, the design must give an equivalent that never leaves a created rule without its source link.
- **ACKNOWLEDGED means a person accepted a response**, not that the condition went away. RESOLVED stays a separate, person-driven step, never set by creating, running or disabling a rule.
- Disabling a rule does not change the Opportunity. Deleting a rule keeps its provenance as history. A recurrence creates a new Opportunity only after no OPEN or ACKNOWLEDGED row remains for that device and type; otherwise the analytics update that row, as the current analytics services do through `findOpenOrAcknowledged`.

### 3.7 Undo means turning off future runs

- "Undo" **disables the rule**. It stops new matches from the next event consumed after the change (finding X1).
- It does **not** recall notices already delivered, does not cancel a run already inside the action loop, and does not clear an active state-trigger execution (X8). For the MVP recipe there is one action, no command and no confirmation check, so the in-flight window is the single run in progress.
- The household wording is "Turn off this rule. Notices already sent stay sent." Undo is recorded with actor and time. Deleting a rule is not undo.

### 3.8 Ownership, execution identity, sharing and receipts

Four separate things, none implying another:

| Thing | Meaning | Proposed |
|---|---|---|
| Owner | The accountable person; may edit and disable | The creator by default; an administrator may reassign |
| Execution identity | Who a run is attributed to | "Workflow service on behalf of the owner"; the receipt records the owner id. At run time the engine checks the owner is still active and permitted, and if not, skips with a receipt reason (follow-up F3) |
| Sharing scope | Who can see the rule | Draft (owner only); household at its location (MVP); offered as a recipe at another location, re-planned there against that location's own devices and never copied by device id (later) |
| Receipt visibility | Who sees run records | See below |

Household visibility confers **no** edit or execution permission: a viewer sees the rule's name, what it does, who owns it by display name and its last run result, and may not change or disable it unless owner or administrator. Run receipts need their own rule. Today rules and receipts are open reads and carry the owner's email (X9), so **MA-23** asks Nate whether that stays. Codex's recommendation, adopted here as the proposal and not a ruling: an authenticated, location-authorized household summary with a sanitized last-run result; detailed receipts restricted by an explicit field and access policy; no owner email in household summaries; guest access decided explicitly; and the existing API preserved until a separately reviewed change. **MA-24 (ruled):** administrator only for the MVP, aligned with MA-22 of W-190. Household visibility confers no edit or execute permission.

### 3.9 Safety and boundary

Recipes carry an exclusion list as data: no valve, lock or siren action; no leak, freeze, smoke or CO trigger; nothing in the active safety scope of W-190 section 2.3. Data alone is not enforcement (X7, X10), so the server must enforce it **at confirmation, at activation and at every run**: the event source is the bound device, it belongs to the rule's location, it is a non-safety class (including after reassignment or a newly added device), and no active safety-scope item exists at that site. A run that fails any check is skipped with a receipt reason. The "Automate?" cue stays off while any alert is active at the site, as W-190 section 2.4 says. Card-level placement still waits on MA-21; the panel is the proposed starting point.

## 4. Acceptance criteria for any later implementation

1. A confirmation changes nothing unless plan id, hash, principal, recipe version and expiry all match, and permissions, targets and the Opportunity's eligibility are rechecked at confirm.
2. A repeated confirmation never produces a second rule; a retry after success returns the original even after the plan's unused expiry and after the Opportunity became ACKNOWLEDGED; a changed hash or another principal never gets the original and is rejected; an unused expired plan is rejected; two concurrent submissions create one rule.
3. A created rule always has its provenance and the Opportunity moves to ACKNOWLEDGED with it, or neither happens. Creating, running or disabling a rule never sets RESOLVED.
4. Disabling stops matching on the next consumed event, and the household wording says delivered notices stay delivered.
5. A run of the MVP recipe produces an INFO household notice only: no phone push, no entry in alert history, no count in the noisy-alert analytics.
6. At run time the engine skips, with a receipt reason, when the owner is not permitted, a target is unavailable, the recipe version is withdrawn, the event source is not the bound device or not in the rule's location, the device is not a non-safety class, or an active safety-scope item exists at the site.
7. Household visibility never confers edit, disable or execute rights, and receipt fields follow MA-23.
8. No production source can create an eligible Opportunity for this recipe; the synthetic source exists only in the isolated test environment, and synthetic provenance is rejected at production confirmation, activation and execution.
9. No valve, lock, siren, leak, freeze, smoke or CO trigger or action is accepted by any recipe.
10. Confirmation creates a disabled rule and activates exactly that plan in one request; if activation revalidation fails the draft stays disabled. For a recipe-backed rule, a change to any bound field through upsert, retarget, owner reassignment or a sharing change is rejected without a newly confirmed plan; legacy rules are unchanged.
11. No claim of exactly-once delivery or of a receipt for every attempted effect is made, and delivery and recovery semantics are an explicit follow-up (F7).

## 5. Work and follow-ups

| Item | What | Status |
|---|---|---|
| W-194 | This contract and the read-only audit. Proposed score and status are in the backlog | proposed |

Follow-ups, **candidates only, not reserved and not authorized**:

| Candidate | What | Why separate |
|---|---|---|
| F1 | Design note: recipe, plan and provenance data shapes, canonical hash serialization, the transaction question in 3.6, the plan lifecycle and bypass-path rules in 3.4, committed-result retention in 3.5, and the isolated synthetic test environment in 3.3 | Needs review before any schema |
| F2 | `notify_info` action: vocabulary entry, executor case, describe text, exclusion from the automation-event lists | **Smallest follow-up.** Independent of the rest and testable alone |
| F3 | Run-time rechecks: owner still permitted, target availability, withdrawn recipe, event-source location and non-safety device eligibility, active safety-scope exclusion, all with receipt skip reasons; a role check for rule writes (MA-24) | Closes X4, X6, X7, X10, C6 |
| F4 | Idempotent confirm route, activation step, bypass-path rejection for recipe-backed rules, and their tests (3.4, 3.5) | Closes C3 to C5, C8 |
| F5 | Evidence-source review before any real eligibility | Gate for production |
| F6 | Visibility ruling for rules and receipts (MA-23) | Closes X9 |
| F7 | Delivery and recovery semantics for an action that runs before its receipt is saved, and for competing executions that pass the initial check | Closes X11; no exactly-once claim until designed and tested |

Order: F2 and F1 can start in parallel once Nate lifts the hold; F3, F4 and F7 follow F1; F5 gates anything real.

## 6. Not done here

No code, schema, route, vocabulary entry or test was changed. No detector, telemetry, host query or production source is introduced. The mockup's freeze-risk example is retired by this document: that automation stays in Home Assistant, and the MVP recipe is the household notice in 3.2. Unrun gates stay `NOT_RUN`. Findings marked Unverified or resting on a comment (C9, part of X4) and X11 (read from call order, not run) need a runtime or further read before anyone relies on them.
