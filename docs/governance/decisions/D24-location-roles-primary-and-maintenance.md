# D24 — Location roles: primary and maintenance

> Part of [ontology-decisions.md](ontology-decisions.md). See that file's header for edit rules, axioms and WSJF formula.


**Status:** ratified 2026-10-13 (Cowork, [HO-2026-10-04](../handovers/HO-2026-10-04-cowork-to-code.md) section 3, whose ratification was conditional on Nate's answers to Q-LR-1 to Q-LR-3; Nate accepted Cowork's recommendations 2026-10-13). Proposed 2026-10-04 by Code from Nate's stated direction. **Use case:** [UC-10](../use-cases.md). **Work:** [W-23](../backlog.md) (the agnostic phone check, implemented), [W-35](../backlog.md) (arming warning), [W-38](../backlog.md) (enforcement, not built). **Builds on:** D6 (multi-location), D11 (household roles; presence is aggregate), D16 (presence and occupancy). **Is not:** `HouseholdRole` / `ManagedUserRole` (what a signed-in principal may do), and not `provisioning_role` (install-dependency scoping, [discussion artifact](../../ontology/PROPOSAL_2026-09-16_provisioning-role.md)).

**Problem.** Presence means "an authorized occupant is at this location", but nothing says whose presence counts. `personId` is whatever string a publisher's topic uses, and the ontology records the tracked-person registry as not built. The platform is meant to be cloned: one person sets a location up and maintains it, other people live there. That maintainer's phone arriving to fix something must not read as an occupant and must not suppress the siren, and a clone for another household must not inherit the maintainer as an occupant. The phone WiFi check was also named for one person (`check_nate_phone_wifi.sh`), which does not generalize.

**Direction (Nate, 2026-10-04).**

1. **Primary role:** the user role that aligns with the active users of a location. Their phones are checked and their presence counts.
2. **Maintenance role:** separate from primary but can be equal to it (one person can hold both). Same credentials as primary plus elevated ones. Does not need to be recognized as on-site and is reserved as a guest from the perspective of location presence. Does not own the location; establishes and maintains it.
3. The phone WiFi check is named for what it is, not for a person: `check_authorized_user_phone_wifi`, and applies to primary-role users.

### Requirements

| ID | Requirement |
|---|---|
| R-LR-1 | A **location role** is a relationship between a person and one location. Values: `primary`, `maintenance`. A person may hold both at one location. Roles at different locations are independent: maintenance at one place and primary at another is normal. |
| R-LR-2 | **Presence counts primary only.** A primary-role person's signals feed `PresenceSignalRegistry`, `active_presence_profile`, the siren gate's authorized-user check and the arming warning (W-35). A maintenance-only person produces no counted signal; for presence they are a guest. |
| R-LR-3 | **Credentials are a separate axis.** Maintenance is a superset of primary in credentials (the same, plus elevated administration). `HouseholdRole` and `ManagedUserRole` keep answering what a signed-in principal may do. A location role never grants or removes a permission. |
| R-LR-4 | **The phone check is agnostic.** `check_authorized_user_phone_wifi.sh <person_id>` holds no person or site data. The phone's WiFi MAC and the LAN to sweep come from a local, uncommitted `authorized_user_phones.conf`. One check instance exists per primary-role person at a location, and none for a maintenance-only person. A configuration error never reads as "away" (exit 2, no stdout). |
| R-LR-5 | **Instances carry the person id; types do not.** `binary_sensor.nate_phone_on_wifi` and `cabin/presence/nate` belong to one person. The ontology entity, the script, the docs and the Ask content name the generic check. |
| R-LR-6 | **Enforcement is staged.** Now (W-23): by configuration only, because nothing creates a check or publisher for a maintenance-only person. W-38: a tracked-person registry (person to location role per location, linked to a family profile), the backend counting primary-role persons only, per-person generation of the HA automations, an admin way to assign roles, and the maintenance-visit audit entry (R-LR-8) and a test that a maintenance-only signal is not counted. |
| R-LR-7 | **Setup for a new clone states the roles.** Per location, say who is primary and who, if anyone, is maintenance, and create phone-check configuration only for primary users ([REPLICATION.md](../../REPLICATION.md), [independent installation](../../ai-assistant/user-guide/independent-installation.md)). |
| R-LR-8 | **A maintenance visit is recorded, not counted.** When a maintenance-only person arrives at a location, record an audit event ("maintenance visit": who, which location, when). It is not a presence signal and changes neither the presence profile nor the siren gate. Built with W-38. Decided 2026-10-13 (Q-LR-1). |
| R-LR-9 | **Maintenance visitors disarm on arrival.** A maintenance-only person on site is a guest to the siren gate, so unless the system is disarmed first their door opening sounds the sirens, like any unrecognized person's. This is the ordinary alarm model, intended, not a defect; the maintenance role holds the credentials to disarm. Setup docs say so in one line. Decided 2026-10-13 (Q-LR-2). |
| R-LR-10 | **Children are primary-role for gating and aggregate-only for display, split by purpose.** For the siren gate a child is primary-role, so a child arriving with friends while the location is armed is recognized and does not trip the siren. For display the hub shows only "household member present": no name and no location history, consistent with D11's data minimization. W-44's use-case pass covers the friends. Decided 2026-10-13 (Q-LR-3). |

**Consequence to be aware of.** The siren gate recognizes primary-role users only. A maintenance-only person on site is a guest for presence, so to the gate they are anyone else: unless the system is disarmed first, their door opening sounds the sirens like any unrecognized person's. That follows directly from "reserved as a guest", and is Q-LR-2 below, decided 2026-10-13 as intended (R-LR-9).

### Implementation status (Code)

R-LR-4 and R-LR-5 are implemented in W-23 (PR #122): the renamed script with its config file and tests, the ontology entities `check_authorized_user_phone_wifi` and `location_role`. **Not yet applied to the live Home Assistant.** R-LR-7 is documented in the same set of PRs. R-LR-1, R-LR-2 and R-LR-3 are definitions, enforced only by configuration today; R-LR-6's registry and backend enforcement are W-38, not built, and now unblocked. R-LR-8 and R-LR-10 are decided and unbuilt (W-38). R-LR-9's one setup line is in [REPLICATION.md](../../REPLICATION.md) and the Ask installation guide.

### Decided questions (Nate, 2026-10-13: "accept Cowork's recommendations")

| ID | Question | Decision |
|---|---|---|
| Q-LR-1 | Should a maintenance-only person's arrival be recorded even though it does not count as presence? | **Yes.** An audit event, not a presence signal (R-LR-8). Folds into W-38. Cowork: contractor and service visits are the record the cabin claim keeps needing. |
| Q-LR-2 | A maintenance-only person on site sets the sirens off unless the system is disarmed first. Intended? | **Intended** (R-LR-9). The ordinary alarm model; the maintenance role holds the credentials to disarm. One line in the setup docs: maintenance visitors disarm on arrival. |
| Q-LR-3 | Are children primary-role for presence, or aggregate-only? | **Both, split by purpose** (R-LR-10): primary role for gating, aggregate-only for display. |

**What this is not.** Not a new permission or a change to any `HouseholdRole` check. Not a database table or a UI yet. Not a decision about how a phone is detected (W-36, W-37 hold those options).

