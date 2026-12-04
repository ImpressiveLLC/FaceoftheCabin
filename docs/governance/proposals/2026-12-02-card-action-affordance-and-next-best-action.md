# Card action affordance and next-best-action research (ontology-pattern UX, parts 1 and 2)

Date: 2026-12-02 (revised the same day after Codex's exact-head HOLD on `23542361`, [#675 comment 7343246352](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/675#issuecomment-7343246352)). Status: **proposed; documentation only, nothing ratified.** Requested by Nate, 2026-12-02: iterate the card color taxonomy and ontology UX with Codex, in two parts: (1) progress in ontology-pattern-driven UX, including how colors, visual patterns, icons and cues work with or indicate actions such as workflow and automation opportunities; (2) behavioral research that makes a "next best action" intuitive. Base inspected: `origin/main` `abde111d`. Work: W-190 to W-193 and UC-25 in the [platform backlog](../backlog.md) and [use cases](../use-cases.md), which own scores and statuses. Scores and decisions here confer no authorization to build, query a host, merge or deploy.

This builds on, and does not reopen, the [measurement attention framework](2026-10-22-measurement-attention-framework.md) section 15 and the [W-109 matrix](2026-10-26-w109-attention-presentation-matrix.md) (status channel), the [meaning bands proposal](2026-11-29-reading-precision-and-meaning-bands.md) (W-177), the [context opportunities proposal](2026-10-16-context-opportunities.md), and [D27](../decisions/D27-ontology-driven-context-metadata-human-c.md) (R-OC-6 options, R-OC-7 every action confirmed, R-OC-11 one option card confirms one plan).

## 1. What exists on main now (read, not assumed)

| Area | Fact | Where |
|---|---|---|
| Status channel | `--attn-normal/watch/alert` plus `-ink`, border patterns, corner asterisks, icon silhouettes, always-on cues; no pulsing | W-109 matrix; `styles.css` from line 2714; Signal only after #324 |
| See / Think / Act on alerts | Three-step rows. ACT text is the rule's own action, "Open device to review" or "Review manually" | `automationAlertSteps`, `deviceConditionSteps` in `App.jsx` |
| Opportunities | Each card offers Worth exploring, Not for us with a reason, and three act steps. Explicit clicks are logged as action types (`see_expand` is "opened see more", `act_do_it_now` is "used the finding's own detail or url") | `OpportunityCard`; `TechIdFindingAction.java` |
| Acknowledge and snooze | Server-owned. INFO and WARN may be ignored or snoozed. **CRITICAL can only be snoozed, for at most one hour** (`CRITICAL_MAX_SNOOZE` is a maximum). An acknowledgment recorded below CRITICAL never hides a later CRITICAL (`effective()` requires the recorded severity to be CRITICAL). The `alert_acknowledgment` row is current state: upserted, deleted on Restore and when a snooze expires; separate history rows exist | `AlertAcknowledgmentPolicy.java`; `JdbcAlertAcknowledgmentStore.java`; `JdbcAlertHistoryStore.java` |
| Band cue on a tile | A one-line Normal / Watch / Alert state with age wording, only for devices a profile binds; changes nothing about alerts | `bandCues.js`, W-177 P3 (#651) |
| Act reference dictionary | W-98: Act explains (definition, range, source), implies no device action | W-98 row |
| Workflow vocabulary | Trigger and action catalog, with some cleared pairs such as `trigger_door_contact_opened` and `trigger_door_contact_closed`, and event-only triggers with no opposite | `docs/ontology.yaml`, `WorkflowRuleService` |
| Governed actions | Server-owned concept mapping, never model output; every action confirmed (R-OC-7); option cards confirm one plan (R-OC-11); W-75 is proposal only, no executor | D27, CLAUDE.md POC2 section |
| Role hues in Signal | lime = on/confirm/add, cyan = select/focus, orange = change, amber = "pending, needs you, the next step", red = remove/danger. Monitoring tiles are untouched by these | `styles.css` near lines 3010 to 3030 |

Gap: nothing defines how a card says what a person can do next. Status has a settled language. Action has several unrelated ones (a link, a button row, a role hue).

## 2. Part 1: ontology-pattern-driven action affordance

### 2.1 Principles

A card answers three questions, each in its own channel, so no channel has to carry two meanings.

| Question | Channel | Where it sits | Uses | May never use |
|---|---|---|---|---|
| How is it? | Status (W-109, ruled) | Border, corner cue, top-left icon, label chip | `--attn-*`, dotted or solid border, asterisks | Anything from the action channel |
| What is it? | Kind (existing layers) | Left accent and layer tint | `--layer-N-*` | A status hue or a role hue |
| What can I do next? | **Action (new)** | A fixed **action rail** on the card's bottom edge | A verb in words, a glyph, a pill shape | A border pattern, a corner cue, a status hue as the only difference |

Two invariants:

1. **Status is an input to action selection. Action selection never reclassifies, hides or restyles status.** A card keeps its W-109 treatment whatever the rail shows.
2. **No UI category grants permission.** Visual weight, a class name or a glyph never authorize anything. Every action is allowed or refused by the server's own guard for that operation, and the rail only shows what the viewer's principal may do.

The rail is identified by position, shape and words, never by hue alone. A role hue may color a button's own fill or text inside the rail. It never reaches the card edge, and it is absent on any card that carries `data-attn`.

### 2.2 Action classes are ontology facts, classified by actual operation

Candidate ontology class `ActionDefinition` (reviewed in Git like the framework's `ThresholdProfile`; runtime stores observations only): id, label, glyph, **operation**, effect class, guard reference, permitted principals, confirmation rule, undo rule, evidence required. The model never chooses a class and CSS never invents one (D27: server-owned mapping). The effect class follows what the operation really does and which guard owns it, not its verb and not whether an undo exists.

| Effect | Meaning | Examples | Guard |
|---|---|---|---|
| E0 | Reads only | See why (W-98), Open device, history, camera clip | existing read gates |
| E1 | Local display or record, **no effect on safety visibility** | Dismiss an opportunity with a reason (`think_dismiss`), collapse, sort | signed-in |
| E2 | **Changes what a later safety decision sees or does** | Acknowledge, snooze or ignore an alert; a binding, check-in interval or threshold change | server policy per operation (below); administrator or adult per route |
| E3 | Device command | Turn on a heater, close a valve | D27 and W-69 guards, exact plan confirmation |
| E4 | Creates or changes a standing rule | Create a workflow | gated on deployed engine support (2.4) |

Server-owned rules the contract must state and never restate differently in the UI:

- **Alerts (E2).** INFO and WARN may be ignored or snoozed. A CRITICAL alert can only be snoozed, for at most one hour; that figure is a ceiling, not a floor, and Ignore is not offered. An acknowledgment recorded below CRITICAL does not hide a later CRITICAL, so escalation while snoozed shows the alert at once. A snooze expires on its own, and Restore removes the acknowledgment. The card and the rail show the real state (snoozed until, escalated) and never present a hidden CRITICAL as quiet.
- **Configuration (E2).** A binding, interval or threshold change can change later safety decisions, so it is E2 with its own guard and review, whether or not it can be reverted. A pure display preference is E1.
- **Repair is not one class.** Physical maintenance (swap a battery) is a human act with no UI effect; a configuration or software change (the W-93 re-detect apply, which has its own rollback object and operator lane) is E2; a device command is E3.
- **Opportunity dismissal (E1)** does not touch alert acknowledgment and does not need the CRITICAL rule.

### 2.3 Next-step precedence (deterministic, no model)

The primary step is chosen from the card's status, freshness and the **safety scope**, first match wins. A primary may be nothing. Up to two secondary steps, never an opportunity unless 2.4 allows it.

**Safety scope.** For a card on device D at site S, the scope is the card itself, its parent device, and every active or latched alarm, CRITICAL alert or Alert-state card at site S. This is the conservative v1 default; a narrower scope needs evidence from the baseline and Nate's ruling. A status check that looks only at the local band is not enough.

| Rank | Card situation | Primary step | Notes |
|---|---|---|---|
| P0 | Active critical alert or latched alarm in scope | The existing alarm treatment and its own response, unchanged | Ahead of any dictionary navigation |
| P1 | Alert | See why with its age, then the owner's response step | W-98 dictionary |
| P2a | **Last known Alert** (stale after an Alert) | See the last Alert and how old it is, stated as uncertain | Keep the W-109 outline, clock and uncertainty; never turn it into generic reporting help and never imply it is current |
| P2b | Unclassified, stale with no Alert, partial coverage | What is missing (the reporting reason) | W-103 support state and W-181 interval source; never "device failed" |
| P3 | Watch | See why; Remind me | No opportunity cue (2.4) |
| P4 | Fresh, sufficiently covered Normal **and** nothing higher in scope | Automate? (quiet), only if 2.4 allows | |
| P5 | Normal with nothing to do | none | |

Rules: a dismissed opportunity stays suppressed until its review date or materially new evidence. Every primary step offers a one-tap line that states the evidence and the age of the observation.

**Cases the guard test and W-192 must cover**

| Case | Expected |
|---|---|
| Normal humidity while a leak is active elsewhere at the site | No opportunity cue; the leak keeps P0 |
| Last known Alert, now stale | P2a with age and uncertainty, no cue |
| Partial coverage | P2b with the missing source named, no cue |
| Watch with an eligible opportunity | P3, no cue, primary or secondary |
| Severity escalates from WARN to CRITICAL while snoozed | The alert shows at once; the WARN snooze does not hide it |
| Viewer without permission | Only E0 steps; no Adjust, Automate or command, and no hint of them |

### 2.4 The opportunity cue

An "Automate?" cue may appear only when **all** of these hold:

1. **Eligible card.** Fresh, sufficiently covered Normal, no higher-priority condition in its safety scope (2.3), for a primary or a secondary cue alike.
2. **Deployed capability, not just vocabulary.** A vocabulary entry or a governed-command definition is not evidence that a standing-rule executor exists or supports it. The running engine must support the trigger and action, with its server guard and permissions, **exact principal, targets, values, schedule, plan hash and expiry**, revalidation at run time and a run receipt, before any E4 create route is enabled. Until then the idea appears only as an inspect-only proposal in the Opportunities panel, labeled as not available yet.
3. **Evidence.** An Opportunities record exists (repeated manual action or a reviewed gap), so the cue is evidence, not a guess.
4. **Principal.** The viewer may create workflows (MA-22).

When several authorized options satisfy the same need, the single primary affordance **opens all of them** (R-OC-6) and never chooses a target silently. The sheet hosts the same exact-plan confirmation as the option card (R-OC-11); a second mandatory confirmation after an already resolved option-card confirmation is not added. The preview must:

- state the trigger as an **event** ("when the door opens") or a **state** ("while the door is open") in different words;
- show the cleared side and whether the action undoes itself, and for an **event-only trigger with no opposite, say "no cleared transition: not applicable"**, never invent an opposite event;
- name the exact target, the principal it runs as and the receipt it will write;
- offer Cancel as the default focus.

### 2.5 Conflicts to resolve in W-190

Read from the repository, each with its evidence.

1. **Signal's role hues sit on the status hues.** CIEDE2000 on the declared swatches, Codex's re-measurement with the repository's `attentionTokens.js` (Machado severity 1.0 in linear sRGB, gamut-clipped), rows normal / protan / deutan / tritan:

   | Pair | Normal | Protan | Deutan | Tritan |
   |---|---|---|---|---|
   | Watch `#fed51b` vs amber role `#ffc222` ("pending, needs you, the next step") | 6.85 | 3.82 | 2.78 | 5.59 |
   | Alert `#cf1a05` vs `--danger` `#ff2a36` | 12.81 | 9.54 | 10.99 | 6.75 |
   | Alert vs orange change role `#ff5b30` | 16.31 | 16.38 | 14.74 | 12.35 |
   | Normal `#84a21b` vs lime `--accent` `#39ff14` | 24.20 | 20.91 | 18.15 | 28.13 |

   The Watch and amber pair collides under every simulation. Alert and danger fall under 10 for protan and tritan. The 10 rule in the W-109 matrix was ruled for status against status, so this cross-role comparison is a **diagnostic analogy, not a conformance verdict**. The swatches say nothing about rendered contrast, lightness gaps, forced colors or human comprehension; W-111 and W-105 own those. Remedy in 2.1: the action channel does not use hue for meaning, and role hues stay off status cards.
2. **"Act" already means something.** It is the third step of See / Think / Act in alert rows and the `act_*` log types in Opportunities. The card rail needs its own name (MA-19), and the three-step ACT keeps its meaning.
3. **Monitoring is protected.** Its tiles take no role rule, and whether a rail may sit on a tile is **unruled** (MA-20). The pilot in W-193 is therefore built in the tile's detail view only; tile placement waits for Nate's ruling.
4. **Two surfaces.** Cabin UI and Family Hub both need the rail and any new tokens, with the existing drift tests extended.
5. **Forced colors and the kiosk.** The rail must stay distinguishable by border, text and shape alone, and be reachable by touch (the W-111 guard extends to it).
6. **Prompt volume.** Opportunity cues compete with alerts for attention. Section 3 explains why an exposure cap cannot be derived from existing data, so v1 uses the structural rules (one cue per card, none inside a safety scope).

### 2.6 Decisions for Nate (MA-19 to MA-22 ruled 2026-12-04, design direction only)

Nate accepted the four defaults in chat on 2026-12-04. This settles design direction. It authorizes no rollout and no build ahead of W-190, W-191 and W-192, and server permissions still govern every action.

| Ref | Ruled |
|---|---|
| MA-19 | A bottom rail named "Next step" |
| MA-20 | The pilot is in the detail view only; nothing is placed on Monitoring tiles |
| MA-21 | The "Automate?" cue stays in the Opportunities panel for now |
| MA-22 | Only an administrator sees Automate |

The questions as they were put:

| Ref | Question | Needed for |
|---|---|---|
| MA-19 | Name and placement of the card-level rail: bottom rail named "Next step" (proposed), or something else | W-190 |
| MA-20 | May a rail or E3 and E4 starts appear on a Monitoring tile itself, or only in its detail view (the pilot assumes detail view, tile placement held) | W-190, W-193 |
| MA-21 | Is the "Automate?" cue shown on cards in the pilot, or kept in the Opportunities panel until the comprehension study reports (proposed: panel only first) | W-193 |
| MA-22 | Who sees Automate: administrator only (proposed), or adults too | W-190 |

## 3. Part 2: behavioral research for an intuitive next best action

### 3.1 Questions

- **RQ1 Recognition.** From the card alone, can a household member name the right next step, with and without color, and read the state and its age?
- **RQ2 Choice.** Does one primary step plus a "why" lead to fewer wrong or skipped actions than several equal buttons? (Our hypothesis; no source tests it.)
- **RQ3 Proactivity.** How much unprompted suggestion is welcome, from whom, and when does it feel like intrusion?
- **RQ4 Automation comprehension.** Do people predict correctly when a suggested workflow fires, what exactly it targets and what undoes it?
- **RQ5 Load.** Do opportunity cues erode attention to real alerts? This needs exposure data that does not exist yet (3.3).

### 3.2 What the desk research supports, and what it does not

Checked by this session and independently by Codex (2026-12-02).

| Source | Supports | We take | Does not support |
|---|---|---|---|
| [Huang and Cakmak, UbiComp 2015](https://hcrlab.cs.washington.edu/assets/pdfs/2015/huang2015ubicomp.pdf) | Event vs state confusion in trigger-action rules; missing reversal (33 of 42 forgot to undo a thermostat change). The 36.7% figure is a share of responses across two single-state rules, not a participant percentage | Event/state wording and the cleared side in the preview (2.4) | Any claim about this household or this wording |
| [Zargham et al., CUI 2022](https://discovery.ucl.ac.uk/id/eprint/10157949/1/Proactivity-Dilemma-CUI-2022-Accepted-Author-Version.pdf) | Contextual permission and cue preferences in 15 interviews; the cue, topic, action sequence carries user approval gates, which we preserve | Significance gating and per-person control as design hypotheses | A validated household ranking; "no unprompted voice" is **this project's proposed policy**, not a research finding |
| [Nilsson et al., Breaching the Future](https://arxiv.org/pdf/1903.01831) | 32 participants in two workshops wanted accountability and control, including why a system acts | A "why" line and role-based visibility | That one primary step works: that is **our hypothesis**, untested |
| [W3C WCAG 2.2, SC 1.4.1](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html) | Color is not the only means of indicating an action or distinguishing an element | The rail never relies on hue | The best location or wording for a rail |
| ISA-18.2 material ([Control Engineering article](https://www.yokogawa.com/us/library/resources/media-publications/implementing-alarm-management-per-the-ansi-isa-182-standard-control-engineering/); [ISA InTech](https://www.isa.org/intech-home/2020/march-april/features/alarm-management-questions-that-everyone-asks)) | Industrial alarms are things that require a response | **Project inference, labeled as such:** a prompt with no response is a log entry, not a cue | Alarm rates are **not** carried over, not even as a household bound; informational suggestions are not alarms |
| [Ur et al., CHI 2014](https://www.blaseur.com/papers/TriggerActionCHI14.pdf) (optional background) | Trigger-action expressiveness and a 226-participant usability study | Feasibility only | Safe autonomous behavior or any next-step ranking |

Dropped: the Fogg Behavior Model prompt definitions. The official page names the three prompt types but does not give all three operational definitions, and the safeguards here do not need the model.

### 3.3 Methods, in order, each with what it cannot show

| ID | Method | Output | Cannot show |
|---|---|---|---|
| M1 | **Bounded action-count and coverage baseline** from data that exists | Counts of explicit Opportunity actions by type, alert event counts by recorded severity, and acknowledgment action counts by kind and action within a date window, without severity attribution, and a written **availability and limitations report** for each field | Impressions, ignored-by-inaction, Open device use, workflow creation or regret: none of these is recorded |
| M2 | **Mockup comprehension, think-aloud**, as an action-comprehension module of the W-105 human protocol | Wrong or slow reads, whether words or shape carried the step | Statistics; any claim beyond this household |
| M3 | **Expert-lens ranked-choice vote** on action ordering and wording, reusing the [ontology panel](../ontology-panel/2026-11-30-pilot-batch/README.md) mechanism | A defensible default order | User evidence: it is a reviewer lens and must be labeled so |
| M4 | **Bounded pilot** on one card type, in its detail view, before and after on the same household, measures fixed in advance | Whether one primary step plus a why changes behavior in practice | Generalization or effect sizes |

What existing data **cannot** establish, so M1 does not claim it: `see_expand` is an explicit expansion, not an impression; `act_do_it_now` is a click attempt, not a successful execution, and client logging misses failures; `alert_acknowledgment` is current state that is overwritten or deleted, not a longitudinal history; the acknowledgment history rows carry a null severity, which is never reconstructed by joining to current alert severity or to the mutable acknowledgment table; dismiss detail can contain free text or URLs. Never infer zero exposure or intent from missing rows. **Exposure and outcome instrumentation** (cues shown, steps taken, workflows created and later disabled) is a separately approved scope, not allocated here. A numeric cue cap cannot be measured from nonexistent exposure data, so none is proposed.

Gates: M2 and M4 findings are advisory to Nate's UX review. They do not replace the W-105 human gate, and an unrun human case stays `NOT_RUN`. Color-vision simulation is engineering evidence, never a participant.

### 3.4 Measures fixed before any build

| Measure | Source | Concern if |
|---|---|---|
| Wrong or skipped next step per card state and case in 2.3 | M2 | any state read wrong without color |
| State and age recognition; exact target, effect and undo prediction; event vs state distinction | M2 | any wrong prediction |
| Keyboard, touch, forced-colors and light-sensitivity cases | M2 | any case fails; a color-vision participant case is `NOT_RUN` if none is available |
| Counts of explicit Opportunity actions by type; alert event counts by recorded severity; acknowledgment action counts by kind and action, without severity attribution | M1 | used as context only, with the limits above |
| Behavior change after the rail on one card type | M4, **only with exposure instrumentation Nate approves** | not measurable before then |

### 3.5 Privacy and ethics

Household only, informed participation. Anything committed to Git is **counts, a date window and the query text only**: no actor, device, finding or event ids and no free text, in line with the backlog's no-identifiers rule. No raw presence or location history, and no new telemetry without a separately approved scope.

## 4. Work, proposed scores, sequence

Scores use 2xSafety + Usability + Extensibility + Time over Fibonacci size and are **proposed by a Claude session**; Codex checked the arithmetic and Cowork confirms. A score is not an authorization.

| Work | What | Owner | CoD | Size | WSJF | Depends on |
|---|---|---|---|---|---|---|
| W-190 | Action affordance contract: `ActionDefinition`, effect classes by operation, rail anatomy, safety scope, precedence P0 to P5 with the case table, opportunity cue gates and preview rules; resolves 2.5 and MA-19 to MA-22. No code | Cowork drafts; Nate decides; Code feasibility; Codex independent review | 27 | 5 | 5.4 | W-109 matrix (merged), Nate's mockup review |
| W-191 | M1 bounded action-count and coverage baseline, with an availability and limitations report. Offline plan drafting may start now; **any host query needs a reviewed plan and authorization** | Codex designs the plan; Code runs it read-only only after review | 22 | 3 | 7.3 | none for the plan |
| W-192 | Action-comprehension module extending the W-105 protocol (shared fixtures and evidence, separately identified): state and age recognition, target, effect and undo prediction, event vs state, keyboard, touch, forced-colors and light-sensitivity cases | Cowork protocol; Nate; Codex reviews | 23 | 5 | 4.6 | W-190 reviewed draft, W-109 mockups |
| W-193 | M4 pilot on one card type **in its detail view**, one primary step and a why line, Automate cue only as MA-21 allows. No device execution, no alert change | Code builds; Codex reviews; Nate rollout | 24 | 8 | 3.0 | W-190, W-191 reviewed availability report, W-192, W-177 P3, W-111 |

Order: W-190 and the W-191 plan start now in parallel. W-192 starts when W-190 has a reviewed draft. W-193 is gated on all of them and does not start on this document's say-so.

## 5. Not done here

No token, CSS, tile, ontology file or runtime behavior is changed, and no host query, build, merge or deployment is authorized. The `ActionDefinition` class, the effect classes, the safety scope, the P0 to P5 order and every MA-19 to MA-22 proposal are starting points for review and Nate's decision. Color-difference figures are swatch-level diagnostics, not rendered contrast or human comprehension.
