# Card action affordance and next-best-action research (ontology-pattern UX, parts 1 and 2)

Date: 2026-12-02. Status: **proposed; documentation only, nothing ratified.** Requested by Nate, 2026-12-02: iterate the card color taxonomy and ontology UX with Codex, in two parts: (1) progress in ontology-pattern-driven UX, including how colors, visual patterns, icons and cues work with or indicate actions such as workflow and automation opportunities; (2) behavioral research that makes a "next best action" intuitive. Base inspected: `origin/main` `abde111d`, no open PRs. Work: W-190 to W-193 and UC-25 in the [platform backlog](../backlog.md) and [use cases](../use-cases.md), which own scores and statuses. Codex review requested on [#244](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/244).

This builds on, and does not reopen, the [measurement attention framework](2026-10-22-measurement-attention-framework.md) section 15 and the [W-109 matrix](2026-10-26-w109-attention-presentation-matrix.md) (status channel), the [meaning bands proposal](2026-11-29-reading-precision-and-meaning-bands.md) (W-177), the [context opportunities proposal](2026-10-16-context-opportunities.md), and D27 (governed actions, option cards R-OC-6 and R-OC-11).

## 1. What exists on main now (read, not assumed)

| Area | Fact | Where |
|---|---|---|
| Status channel | `--attn-normal/watch/alert` plus `-ink`, border patterns, corner asterisks, icon silhouettes, always-on cues; no pulsing | W-109 matrix; `styles.css` from line 2714; Signal only after #324 |
| See / Think / Act on alerts | Three-step rows. ACT text is the rule's own action, or "Open device to review", or "Review manually" | `automationAlertSteps`, `deviceConditionSteps` in `App.jsx` |
| Opportunities | Each card offers Worth exploring, Not for us with a reason, and three act steps. Every step is logged as an action type (`see_expand`, `think_include`, `think_dismiss`, `act_purchase_elsewhere`, `act_request_core`, `act_do_it_now`) | `OpportunityCard` in `App.jsx`; `docs/ontology.yaml` near line 7930 |
| Acknowledge and snooze | A CRITICAL check offers only a 1 hour snooze; Restore exists | Status Checks flow, 2026-10-12 |
| Band cue on a tile | A one-line Normal / Watch / Alert state with age wording, only for devices a profile binds; changes nothing about alerts | `bandCues.js`, W-177 P3 (#651) |
| Act reference dictionary | W-98: Act explains (definition, range, source), implies no device action | W-98 row |
| Workflow vocabulary | Trigger and action catalog, with cleared pairs such as `trigger_door_contact_opened` and `trigger_door_contact_closed` | `docs/ontology.yaml`, `WorkflowRuleService` |
| Governed actions | Server-owned concept mapping, never model output; option cards confirm one plan; W-75 proposal only, no executor | D27, CLAUDE.md POC2 section |
| Role hues in Signal | lime = on/confirm/add, cyan = select/focus, orange = change, amber = "pending, needs you, the next step", red = remove/danger. Monitoring tiles are untouched by these | `styles.css` near lines 3010 to 3030 |

Gap: nothing defines how a card says what a person can do next. Status has a settled language. Action has several unrelated ones (a link, a button row, a role hue).

## 2. Part 1: ontology-pattern-driven action affordance

### 2.1 Principle

A card answers three questions, each in its own channel, so no channel has to carry two meanings.

| Question | Channel | Where it sits | Uses | May never use |
|---|---|---|---|---|
| How is it? | Status (W-109, ruled) | Border, corner cue, top-left icon, label chip | `--attn-*`, dotted or solid border, asterisks | Anything from the action channel |
| What is it? | Kind (existing layers) | Left accent and layer tint | `--layer-N-*` | A status hue or a role hue |
| What can I do next? | **Action (new)** | A fixed **action rail** on the card's bottom edge | A verb in words, a glyph, a pill shape, effect weight | A border pattern, a corner cue, a status hue as the only difference |

The rail is identified by position, shape and words, never by hue alone. A role hue (lime, orange, red in Signal) may color a button's own fill or text inside the rail. It never reaches the card edge, and it is absent on any card that carries `data-attn`.

### 2.2 Action classes are ontology facts

Candidate ontology class `ActionDefinition` (reviewed in Git like the framework's `ThresholdProfile`; runtime stores observations only): id, label, glyph, effect class, permitted principals, confirmation rule, reversibility, evidence required, source reference. The model never chooses a class and CSS never invents one (D27: server-owned mapping).

| Class | Example | Effect class | Principal | Confirmation | Visual weight in the rail |
|---|---|---|---|---|---|
| Understand | See why: definition, range, source (W-98) | E0 read only | any viewer | none | text link with glyph |
| Inspect | Open device, history, camera clip | E0 read only | per existing gates | none | text link with glyph |
| Defer | Remind me, Ignore for now, Not for us (with reason) | E1 changes what is shown | signed-in | none, undo offered; CRITICAL keeps the 1 hour floor | small chip |
| Adjust | Change check-in interval, binding, display | E2 configuration | administrator or adult per route | in place, reversible | chip with outline |
| Command | Turn on a heater, close a valve | E3 device command | per guard (W-69) | exact plan sheet (R-OC-11), revalidated | sheet, never one tap from a card |
| Automate | Create or change a workflow from an opportunity | E4 standing rule | administrator | preview sheet (2.4), receipt | sheet, never one tap from a card |
| Repair | Re-detect, converter update, battery swap | E3 or operator-only | operator | per W-93 and W-108 gates | sheet, operator lane |

Weight rises with effect: E0 and E1 are one tap, E2 is one tap plus an undo, E3 and E4 always open a sheet that shows exact target, operation, values, who and what undoes it.

### 2.3 Next-best-action precedence (deterministic, no model)

One primary step at most, up to two secondary, and the primary may be nothing. Order, first match wins:

| Rank | Card situation | Primary step | Source of the words |
|---|---|---|---|
| P0 | Active critical alert or latched alarm | Existing treatment, unchanged (red bar, label, its own action) | existing alert path |
| P1 | Alert | See why, then the owner's response step | W-98 dictionary entry for the profile |
| P2 | Unclassified, stale, partial coverage | What is missing (the reporting reason), never "device failed" | W-103 support state, W-181 interval source |
| P3 | Watch | See why; Remind me | W-98 dictionary |
| P4 | Normal and an opportunity qualifies (2.4) | Automate? (quiet) | Opportunities record |
| P5 | Normal, nothing to do | none | none |

Rules: an opportunity never outranks an attention state or an alarm. A dismissed opportunity stays suppressed until its review date or materially new evidence (the existing dedupe rule). Every primary step has a one-tap "why this step" line that names the evidence and the age of the observation (people wanted systems to say what they do and why, not explain afterward: see section 3.2).

### 2.4 The opportunity cue

An "Automate?" cue may appear only when all three preconditions are ontology-checkable:

1. The class has a workflow action in the vocabulary, or a governed command (D27).
2. A trigger vocabulary entry matches the pattern **with its cleared side** (open and closed, on and off).
3. An Opportunities record exists (repeated manual action or a reviewed gap), so the cue is evidence, not a guess.

The cue is a glyph and a word in the rail, at most one per card, hidden for roles that cannot create workflows, hidden on any Alert or alarm card. It starts nothing. Its preview sheet must:

- state the trigger as an **event** ("when the door opens") or a **state** ("while the door is open") in different words, never interchangeably;
- show the cleared side and whether the action undoes itself;
- name the exact target, who it runs as, and the receipt it will write;
- offer Cancel as the default focus.

The preview is required because end users misread exactly these points (section 3.2, Huang and Cakmak).

### 2.5 Conflicts to resolve in W-190

Read from the repository, each with its evidence.

1. **Signal's role hues sit on the status hues.** CIEDE2000 between Signal's own values (normal vision only, no color-vision simulation run yet): `--attn-watch` #fed51b vs the amber "pending, needs you, the next step" role (`--signal-amber`, #ffc222) is **6.9**, under the 10 rule in the [W-109 matrix section 5](2026-10-26-w109-attention-presentation-matrix.md); `--attn-alert` #cf1a05 vs `--danger` #ff2a36 is **12.8** and vs the orange change role (`--signal-heat`, #ff5b30) is 16.3; `--attn-normal` #84a21b vs lime `--accent` #39ff14 is 24.2. The amber role is literally the next-step meaning, so Watch and "next step" read as one signal. Remedy in 2.1: the action channel does not use hue for meaning, and role hues stay off status cards.
2. **"Act" already means something.** It is the third step of See / Think / Act in alert rows and the `act_*` log types in Opportunities. The card rail needs its own name (MA-19), and the three-step ACT keeps its meaning.
3. **Monitoring is protected.** Its tiles take no role rule. The rail is therefore absent from Monitoring tiles in v1; actions live in the tile's detail view (MA-20).
4. **Two surfaces.** Cabin UI and Family Hub both need the rail and any new tokens, with the existing drift tests extended.
5. **Forced colors and the kiosk.** The rail must stay distinguishable by border, text and shape alone, and be reachable by touch (W-111 guard extends to it).
6. **Prompt volume.** Opportunity cues compete with alerts for attention. The cap per screen is set from the M1 baseline in 3.3, not guessed here.

### 2.6 Decisions for Nate (new, none ruled)

| Ref | Question | Needed for |
|---|---|---|
| MA-19 | Name and placement of the card-level rail: bottom rail named "Next step" (proposed), or something else | W-190 |
| MA-20 | May E3 and E4 start from a Monitoring tile, or only from its detail view (proposed: detail view only) | W-190, W-193 |
| MA-21 | Is the "Automate?" cue shown on cards in the pilot, or kept in the Opportunities panel until M2 and M4 report (proposed: panel only first) | W-193 |
| MA-22 | Who sees Automate: administrator only (proposed), or adults too | W-190 |

## 3. Part 2: behavioral research for an intuitive next best action

### 3.1 Questions

- **RQ1 Recognition.** From the card alone, can a household member name the right next step, with and without color?
- **RQ2 Choice.** Does one primary step plus a "why" lead to fewer wrong or skipped actions than several equal buttons?
- **RQ3 Proactivity.** How much unprompted suggestion is welcome, from whom, and when does it feel like intrusion?
- **RQ4 Automation comprehension.** Do people predict correctly when a suggested workflow fires, and what undoes it?
- **RQ5 Load.** Do opportunity cues erode attention to real alerts?

### 3.2 What the desk research supports (fetched and read 2026-12-02)

| Source | What it shows | What we take | Limit |
|---|---|---|---|
| [ISA-18.2 article (Control Engineering, via Yokogawa)](https://www.yokogawa.com/us/library/resources/media-publications/implementing-alarm-management-per-the-ansi-isa-182-standard-control-engineering/) | An alarm is something "requiring a response"; ideally it carries priority, probable cause and recommended response; nuisance alarms are fixed or reclassified as events. Practical rates cited: about 6 per hour very likely acceptable, about 12 maximum | Every card prompt must name a response; a prompt with no response is a log entry, not a cue. Treat the rate figures as an upper-bound analogy | Industrial control rooms, not households; the figures are not household evidence |
| [Huang and Cakmak, UbiComp 2015](https://hcrlab.cs.washington.edu/assets/pdfs/2015/huang2015ubicomp.pdf) | 60 and 42 online participants misread trigger-action rules: only 36.7% read a state trigger as starting when it becomes true; 79% (33 of 42) forgot to undo a thermostat change | Event vs state wording and the cleared side in the Automate preview (2.4) | Online workers, an IFTTT-like tool, wording-sensitive |
| [Zargham et al., CUI 2022](https://discovery.ucl.ac.uk/10157949/1/Proactivity-Dilemma-CUI-2022-Accepted-Author-Version.pdf) | 15 interviews: proactive help is welcome for urgent items and reminders, but often invasive; users want control over when and on what topics; cue, then topic, then action | Significance gating (urgent first, suggestions quiet); per-person control; no unprompted voice | Small, young, hypothetical scenarios, voice assistants |
| [Nilsson et al., Breaching the Future](https://arxiv.org/pdf/1903.01831) | 32 people in two workshops wanted systems to say what they do, why and on whose behalf, before or as they act, plus an emergency override | "Why this step" shown with the step; household roles decide who sees Automate | Workshops, hypothetical; the venue was not stated in the text read |
| [W3C WCAG 2.2, SC 1.4.1](https://w3.org/WAI/WCAG22/Understanding/use-of-color.html) | Color is not the only visual means of "indicating an action, prompting a response, or distinguishing a visual element" | The rail never relies on hue; this is the same rule the status channel already follows | A minimum, not a design |

Not verified in this session and so not relied on: the Fogg Behavior Model prompt definitions (the source read named Facilitator, Signal and Spark but did not define them), Ur et al. on trigger-action rules, and any Nielsen Norman or Norman signifier claim. Codex is asked to verify or drop these (request 3 on #244).

### 3.3 Methods, in order, each with what it cannot show

| ID | Method | Output | Cannot show |
|---|---|---|---|
| M1 | **Baseline from existing logs, read-only.** Alert history (W-64), acknowledgment and snooze rows, Opportunity action logs. Counts only, no private text | What people already do with alerts and opportunities: ignore, snooze, dismiss reasons, time to acknowledge, Open device use | Why; and nothing about cards that have no action yet |
| M2 | **Mockup comprehension, think-aloud.** Static mockups per state and per theme (the W-109 mockups still owed, plus the rail). Household members, plus a participant with color-vision deficiency if one is available, otherwise `NOT_RUN` | Wrong or slow reads; whether the words or the shape carried the step | Statistics; any claim beyond this household |
| M3 | **Expert-lens ranked-choice vote** on action ordering and wording, reusing the [ontology panel](../ontology-panel/2026-11-30-pilot-batch/README.md) mechanism | A defensible default order | User evidence: it is a reviewer lens and must be labeled so |
| M4 | **Bounded pilot** on one card type (the humidity tile with a W-177 band), before and after on the same household, measures fixed in advance | Whether one primary step plus why changes behavior in practice | Generalization; effect sizes |

Gates: M2 and M4 findings are advisory to Nate's UX review. They do not replace the W-105 human gate, and an unrun human case stays `NOT_RUN`.

### 3.4 Measures fixed before any build

| Measure | Source | Concern if |
|---|---|---|
| Wrong or skipped next step per card state | M2 | any state read wrong without color |
| Time to the right step | M2 | worse than the current three-row alert |
| Ignore, snooze and dismiss mix; time to acknowledge | M1, then M4 | rises after the rail |
| Opportunity cue: shown, previewed, created, disabled within 7 days (a regret proxy) | M4 | many created then disabled |
| Cues visible per screen per day | M1, M4 | competes with alerts (cap set from M1, not guessed) |
| Preview comprehension: event vs state, what undoes it | M2 | any wrong prediction |

### 3.5 Privacy and ethics

Household only, informed participation, counts and ids in Git, no raw presence or location history, no new telemetry beyond audit tables that already exist, and nothing identifying a person beyond what a signed-in action log already holds.

## 4. Work, proposed scores, sequence

Scores use 2xSafety + Usability + Extensibility + Time over Fibonacci size and are **proposed by a Claude session**, Cowork to confirm.

| Work | What | Owner | CoD | Size | WSJF | Depends on |
|---|---|---|---|---|---|---|
| W-190 | Action affordance contract: `ActionDefinition`, effect classes, rail anatomy, precedence P0 to P5, opportunity cue and preview rules; resolves 2.5 and MA-19 to MA-22. No code | Cowork drafts; Nate decides; Code feasibility; Codex independent review | 27 | 5 | 5.4 | W-109 matrix (merged), Nate's mockup review |
| W-191 | M1 baseline from existing logs, read-only, counts only | Codex designs the analysis; Code runs on the M920q read-only | 22 | 3 | 7.3 | none |
| W-192 | M2 comprehension protocol and mockups (extends the W-105 human protocol); includes color-vision and light-sensitivity cases | Cowork protocol; Nate; Codex reviews | 23 | 5 | 4.6 | W-190 draft, W-109 mockups |
| W-193 | M4 pilot: one-card-type rail with one primary step and "why", Automate cue per MA-21; build after the above | Code builds; Codex reviews; Nate rollout | 24 | 8 | 3.0 | W-190, W-192, W-177 P3, W-111 |

Order: W-190 and W-191 start now in parallel (W-191 needs nothing). W-192 starts when W-190 has a reviewed draft. W-193 is gated on all of them and does not start on this document's say-so.

## 5. Not done here

No token, CSS, tile, ontology file or runtime behavior is changed. No threshold or action ordering is ratified. The `ActionDefinition` class, the P0 to P5 order and every MA-19 to MA-22 proposal are starting points for Codex review and Nate's decision. Contrast and color-difference figures in 2.5 are normal-vision CIEDE2000 on Signal's declared values, not a color-vision simulation, and W-111 owns the real measurement.
