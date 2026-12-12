# Draft guide section: adding a fan or other variable-control device (2026-12-12)

Status: **draft text, not in the Ask corpus.** It sits under proposals so no routing map, context budget or harness input changes. If Codex rules it in, moving it into `docs/ai-assistant/user-guide/devices.md` is a separate change that must rerun `AskDeliveryHarnessTest` (the C1 delivery evidence shows contexts already within 40 characters of the 6000 cap in one case). Closes doc gap 2 of `docs/ai-assistant/corpus/ask-device-add-and-variable-fan-cases-2026-12-12.md`. Every statement below cites a merged file at main 6aace168; nothing was run on a live system.

## Proposed section text

### Add a fan or another device whose speed can change

Audience: administrator.

**First decide which kind of control you have.** The app can only do what the control path allows.

| You have | What works today | What does not |
|---|---|---|
| A fan that is simply on or off, on a smart plug or relay | Add the plug as a device (see "Pair a Zigbee device" or "Register a device manually"), then use its On and Off buttons | Speed, schedules, or a workflow that switches it |
| A fan with a speed control you set by hand (the S6 dial is the example) | The plug that powers it can report current; the measured current identifies which of the 10 dial levels is set, as a bench result from 2026-11-23. This is a reported setting, not airflow | Setting the speed from the app. No speed control is built (W-78) |
| A fan with a Wi-Fi or app-based speed controller | Nothing is verified. The fallback path depends on the vendor's cloud and is not built | Anything beyond adding it as a candidate for review |

**Keep three things apart.** What was asked for (commanded setting), what the platform believes the fan is doing (reported setting) and what the room gets (airflow). No airflow sensor is installed, so airflow is not known.

**"Run the fan when it gets hot."** This is a rule, not a button. A workflow starts only from a catalog device event or Fire now, and it has four actions; there is no action for fans, plugs, heaters or lights, and no schedule or temperature-above trigger today. Planned work is W-71. Until then, press On or Off by hand, or ask for help building it.

**Do not connect anything to a fan's control port before the W-78 isolation check, and do not wire mains yourself.** The final mains details for the environmental nodes are not documented, and manual controls and safety limits stay in place.

**How you know it worked.** After adding a plug: it appears in See as a candidate or Assigned device, reports On or Off, and (for a metering plug) reports current. After any command: read the device's state back before pressing again, because a timed-out command may still have run.

Evidence to carry with the final text: `devices.md` (pair, register, turn on or off), `workflows.md` (actions, no schedule), `environmental-nodes.md` (S6 manual speed, relay A path), `docs/hardware/variable-speed-appliance-control.md` sections 1 to 4 and 8, `HaServiceController` timeout behaviour as already cited in `devices.md`.

## What this draft does not say, on purpose

- No claim the S6 dial position is readable live. Only the 2026-11-23 bench table exists; the installed ladder has not been taken (sections 6 and 10 of the hardware doc).
- No controller-port type or voltage statement (not in git).
- No threshold, speed or schedule.

## Open points for Codex

1. Is the corpus the right home, or should this stay a hardware-doc cross-reference?
2. Who wires it in and reruns the delivery harness (Code), and who independently checks the claims (not me)?
