# Draft guide section: adding a fan or other variable-control device (2026-12-12)

Status: **draft text, not in the Ask corpus.** It sits under proposals so no routing map, context budget or harness input changes. If Codex rules it in, moving it into `docs/ai-assistant/user-guide/devices.md` is a separate change that must rerun `AskDeliveryHarnessTest` (the C1 delivery evidence shows contexts already within 40 characters of the 6000 cap in one case). Closes doc gap 2 of `docs/ai-assistant/corpus/ask-device-add-and-variable-fan-cases-2026-12-12.md`. Every statement below cites a merged file at main 6aace168; nothing was run on a live system.

## Proposed section text

### Add a fan or another device whose speed can change

Audience: administrators; the app lets any signed-in account that may write pair, save and enable devices (`devices.md`, opening section), and Register manually is meant for administrators but open to such accounts. SmartThings and Ring import is administrator only.

**First decide which kind of control you have.** The app can only do what the control path allows.

| You have | What works today | What does not |
|---|---|---|
| A fan that is simply on or off, on a smart plug or relay | Add the plug as a device (see "Pair a Zigbee device" or "Register a device manually"). Pairing only makes it a candidate; it must still be commissioned (see below) before its On and Off buttons work | Speed, schedules, or a workflow that switches it |
| A fan with a speed control you set by hand (the S6 dial is the example) | The plug that powers it can report current. On the Home bench on 2026-11-23, measured current rose with each of the 10 dial levels (0.03 A at level 1 to 0.86 A at level 10). Levels 1 and 2 cannot be told apart (they differ by one count of the plug's 0.01 A resolution). Duct, filter and mounting state were not recorded, the installed ladder at the cabin has not been taken, and a different result with a ducted fan is expected. This is a reported setting at best, not airflow | Setting the speed from the app. No speed control is built (W-78) |
| A fan with some other Wi-Fi or app-based speed controller | Nothing is verified for that model. Check what it exposes (speed, reading, local or cloud control) before relying on it | Anything beyond adding it as a candidate for review. For the S6 specifically, the proposed Wi-Fi UIS controller fallback depends on AC Infinity's cloud, was not ordered, and is not built |

**Commissioning, in order.** (1) Pairing or registering gives a candidate or an Assigned entry; seeing it in the list is not a working device. (2) A candidate becomes Available with Use this device, and stays off and unmonitored until Enabled is turned on and saved. While Enabled is off, the command buttons in the device's details (Turn on, Turn off, Lock, Unlock) are refused; the row's On/Off button goes straight to Home Assistant and is not blocked by Enabled (`devices.md`, The Enabled switch). (3) Commands also need a control path the platform supports for that device. (4) Before recommending that a fan's own supply be switched by a plug or the mechanical-room relay A, the motor-load rating and a restart test must pass (`environmental-nodes.md`, `doc27-environmental-nodes.md`); a smart outlet is an alternative to the relay, not an extra switch in series.

**Keep three things apart.** What was asked for (commanded setting), what the platform believes the fan is doing (reported setting) and what the room gets (airflow). No airflow sensor is installed, so airflow is not known.

**"Run the fan when it gets hot."** This is a rule, not a button. A workflow starts only from a catalog device event or Fire now, and it has four actions; there is no action for fans, plugs, heaters or lights, and no schedule or temperature-above trigger today. Planned work is W-71. Until then, press On or Off by hand, or ask for help building it. The existing leak, freeze and siren automations stay in Home Assistant and Node-RED; do not rebuild them as workflows.

**Do not connect anything to a fan's control port before the W-78 isolation check, and do not wire mains yourself.** The final mains details for the environmental nodes are not documented, and manual controls and safety limits stay in place.

**How you know it worked.** After adding a plug: it appears in See, you have accepted and enabled it, it reports On or Off, and (for a metering plug) reports current. After any command: read the device's state back before pressing again, because a timed-out command may still have run.

Evidence to carry with the final text: `devices.md` (candidate, Available, Enabled, write access),  `devices.md` (pair, register, turn on or off), `workflows.md` (actions, no schedule), `environmental-nodes.md` (S6 manual speed, relay A path), `docs/hardware/variable-speed-appliance-control.md` sections 1 to 4 and 8, `HaServiceController` timeout behaviour as already cited in `devices.md`.

## What this draft does not say, on purpose

- No claim the S6 dial position is readable live, and no claim that levels 1 and 2 can be distinguished (hardware doc section 4). Only the Home bench table of 2026-11-23 exists; the installed ladder has not been taken (sections 6 and 10).
- No claim that every Wi-Fi fan depends on a cloud or is unbuilt; that applies to the proposed S6 UIS fallback only.
- No claim that a candidate is a working device, and no motor-load or restart result (none recorded).
- No controller-port type or voltage statement (not in git).
- No threshold, speed or schedule.

## Open points for Codex

1. Is the corpus the right home, or should this stay a hardware-doc cross-reference?
2. Who wires it in and reruns the delivery harness (Code), and who independently checks the claims (not me)?
