# Ask expected answers: why does my water valve say not responding (2026-12-10)

Status: documentation and expected-answer wording only. Nothing here is ingested into the knowledge base, trained, or run against Ask. Follow [ask-and-helpdesk.md](../user-guide/ask-and-helpdesk.md): the canonical source is the reviewed section in [devices.md](../user-guide/devices.md#why-a-device-says-not-responding-late-or-has-a-blank-card) and the operator entry in [MAINTENANCE.md](../../MAINTENANCE.md); wire these into the reviewed corpus mapping and source-grounded evaluations through the normal PR path, not by regenerating the device KB.

Source: [PR 753](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/753), reviewed head `6810b518`, merged `9068e2c0`, read-only live check [#656 7584567354](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7584567354).

**Q: Why does my water valve say not responding?**
A: The dashboard has not received the check-ins it expects. A quiet valve may still be reachable, so the badge does not prove a hardware fault and does not tell you whether the valve is open or closed. Check Last seen and the status explanation, then have the maintainer check the Zigbee connection and recent reports. Do not open, close or toggle the valve just to clear the badge. For supported mains-powered Zigbee devices the app asks for a state report after about five quiet minutes; Last seen changes only when a fresh report arrives. On 2026-12-10 one valve refreshed about five minutes after going stale, which is one observation and not a guarantee.

**Q: Does the dashboard shut off the valve when it checks whether it responds?**
A: No. The check asks the device to report its state; it does not ask it to open, close or toggle. That describes this health check only, not any separately configured automation that may operate the valve.

**Q: The valve light is blue, but the dashboard says offline. Which is right?**
A: They show different evidence. The badge reflects reports the dashboard has received; what the light means depends on the device model. Neither alone confirms current reporting, water flow or the physical position. Check Last seen and the model guide before resetting, power-cycling or moving the valve.

**Q: Will the badge fix itself?**
A: Not guaranteed. A fresh report from the valve is what updates Last seen. If none arrives the device can still become late (after about ten minutes on the default window) and not responding (after about thirty), on scheduled checks rather than exact deadlines.

Expected-answer checks: separate the request from the response and the reported state from the physical position; separate this health check from separate automations; do not promise recovery or an exact transition time; never suggest a movement command to prove liveness; do not say Last seen moves when a request is sent.
