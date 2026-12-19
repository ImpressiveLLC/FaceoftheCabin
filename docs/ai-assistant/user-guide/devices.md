# Devices: add, review, change and remove

Audience: household members and administrators; each section names its own audience. Originally reviewed on 2026-10-31. Device filters, personal services and Home Assistant report times were checked against `293c9ef3` on 2026-12-18. Nothing below was run on the hub (`NOT_RUN`), so it describes what the code does, not what a particular hub shows today. Anything that depends on how the hub is set up is marked "host setting".

## Where devices are managed

Audience: household. Open the **Devices** tab. The panel is called Device Manager and has four views: **See** (browse and open a device), **Change** (edit a device), **Add** (bring in a new device) and **Remove** (take a device out of the app). **Refresh** reloads the list. **Advanced (Z2M)** opens the Zigbee2MQTT admin page, which works only from the cabin network or Tailscale.

Looking is open to anyone who can load the page. Changing a device (pairing, saving, enabling, removing, turning on or off) needs a signed-in account that may write: an administrator, any signed-in Google account, or a managed account set to "Household member (read/write)". Guest links, demo links and "Viewer (read-only)" accounts cannot change devices. Importing from SmartThings or Ring is administrator only.

[Fan](environmental-nodes.md) — Model and controller? On/off or speed? A supported plug or relay switches power only. Neither supplies speed control. First verify motor-load rating, passed restart test and commissioning.

Evidence: `PANELS` and `DM_VIEWS` in [App.jsx](../../../cabin-orchestration-platform/ui/src/App.jsx); [GoogleAuthInterceptor](../../../cabin-orchestration-platform/backend/src/main/java/com/cabin/orchestrator/security/GoogleAuthInterceptor.java) (device reads open, every other method needs a write credential); [PlatformImportController](../../../cabin-orchestration-platform/backend/src/main/java/com/cabin/orchestrator/api/PlatformImportController.java).

## What Candidates, Available, Assigned, Saved for later and Ignored mean

Audience: household. Every device is in one of five states. The State filter and the badge on each row use these words.

| State | What it means for you |
|---|---|
| Candidates | Found by an integration (pairing, a scan, Home Assistant, Zigbee2MQTT) and waiting for a person's decision. Looking at it, renaming it or closing the view leaves it a candidate. It is not monitored. |
| Available | Someone chose **Use this device**. It is accepted but not set up: it stays off and unmonitored until Enabled is turned on and saved (Change > Enabled > **Save changes**, or the switch on its row). Saving any other change, such as a new name, makes it Assigned but leaves it off. |
| Assigned | Set up for use. Assigned does not mean switched on: an Assigned device with Enabled off is not monitored and refuses the app's own command buttons (see [The Enabled switch](#the-enabled-switch)). |
| Saved for later | Someone chose **Not now**. Kept for a later decision, hidden from the normal list and from Monitoring, and not checked or commanded. Find it with **Review previously exposed**. |
| Ignored | Someone chose **Ignore**, or removed the device. Hidden the same way, with its data kept. |

**A new device showed up, what do I do?** Choose All in See and open it. The "New device candidate" card offers **Use this device** (moves it to Available), **Not now** (Saved for later), **Ignore**, and **Review details without deciding** (opens Change without making a decision). **Recognize this device** looks the device up and proposes a name; nothing changes until you confirm. Import keeps the device's type and capabilities. To change them, import first, then use **Re-check device info** in Change. Only supported changes to Type or Capabilities are selectable. A label alone cannot identify a product. Decisions survive restart. Undecided scan or pairing candidates reappear when reported again.

Evidence: `DeviceLifecycleState`, `DeviceLifecycleAction` (ACCEPT to AVAILABLE, DEFER to DEFERRED, IGNORE to IGNORED, REVIEW to CANDIDATE), `DeviceRegistry.applyLifecycleAction` (every decision leaves the device disabled) and `saveConfiguration` (a saved change moves Available to Assigned; enabling a candidate assigns it), `DeviceHealthMonitor.getCheckinDetails`; `LIFECYCLE_LABELS` and `DmDeviceDetail` in [App.jsx](../../../cabin-orchestration-platform/ui/src/App.jsx).

## Pair a Zigbee device

Audience: administrator. Devices > **Add** > **Pair a Zigbee device**. Put the device in pairing mode (usually hold its button until the light flashes), then press **Open pairing window**. A countdown of 4 minutes 14 seconds runs, new devices are listed as they appear, and **Stop early** closes the window. If something paired, choose **Add another** or **See all devices**; if not, **Try again**. A newly paired device arrives as a candidate; decide on it as described above.

If the window will not open, the screen says why: you are signed out (sign in under Config), the session is read-only (guest or demo), or the hub could not be reached. The countdown shows only that the hub accepted the request; if Zigbee2MQTT itself is down nothing pairs and the window ends with "No new devices were found". Pairing opens on every Zigbee network the hub is set up for (the cabin's by default, and Home's too if the hub is configured for it, a host setting), whichever location you have selected. It does not set the device up in Home Assistant.

Evidence: `ZigbeePairingFlow`, `pairingRefusedMessage` in [App.jsx](../../../cabin-orchestration-platform/ui/src/App.jsx); `DeviceController.permitJoin` (254 seconds); `Zigbee2MqttAdapter.permitJoin` (sends to every configured bridge, logs and returns if not connected); `CABIN_ZIGBEE_TOPIC_PREFIXES`/`CABIN_ZIGBEE_LOCATIONS` default to the cabin only.

## Scan for WiFi devices at Home

Audience: administrator. Devices > **Add** > **Scan for devices** > **Start scan**. Home's phone collector must run. It scans only Home WiFi for 4 minutes 14 seconds, even from Cabin. Connect printers, TVs, speakers, HomeKit or Matter devices to WiFi. No pairing needed.

Generic Home candidates only. No setup or control. Refusal is silent. If signed out, sign in and retry.

**After a restart my scanned printer lost its description. Why?** Newly accepted printers keep their description, service type and host after restart. Those already accepted before the update may lack details. Run the scan again. Verify the printer. If undecided, choose **Use this device** in Home under **See > All**.

**My undecided printer disappeared after a restart?** A restart clears unsaved scan results. Run the scan again.

For accepted devices, moves require matching service and host if present. No address editor.

Evidence: `NetworkScanFlow`, `DeviceController.networkScan`, `MqttBridgeService.handleNetworkScanResult`, `DeviceRegistry.registerCandidate`.

## Register a device manually

Audience: meant for administrators (the app lets any signed-in account that may write use it). Devices > **Add** > **Register manually** adds a device by its id: a Home Assistant entity, an RTSP camera or an MQTT device. Fill in Location, Device ID, Display Name, Type, Protocol Adapter and Connection String, then **Register Device**. Unlike pairing, the device is saved straight away as Assigned and enabled, so the app starts checking it. Registering does not create anything in Home Assistant, the camera or the MQTT broker; the thing named must already exist there. The form does not show an error if the hub refuses the save, so check that the device appears in See.

Evidence: `ManualAddForm` in [App.jsx](../../../cabin-orchestration-platform/ui/src/App.jsx); `DeviceController.registerDevice`; `DeviceRegistry.registerConfiguredDevice` (saves ASSIGNED).

## Import devices from SmartThings or Ring

Audience: administrator. Devices > **Add** > **Import from a connected platform**. An administrator must have connected the SmartThings or Ring account first. Pick the Platform, then **Fetch devices from SmartThings** (or Ring) to ask that service for its device list; **Refresh list** only re-reads what was already fetched. Open a pending device, check Entity ID, Display Name, Type and Location, and press **Confirm as Device**.

Confirming creates a candidate, not a working device: accept it afterward in See. Fetching contacts the provider and saves what it returns, so it is not a harmless check. Provider details and what a confirmed import keeps across restarts are in [Operations: device onboarding](operations.md#device-onboarding).

Evidence: `PlatformImportFlow`, `PendingImportRow` in [App.jsx](../../../cabin-orchestration-platform/ui/src/App.jsx); [PlatformImportController](../../../cabin-orchestration-platform/backend/src/main/java/com/cabin/orchestrator/api/PlatformImportController.java).

## Remove a device and bring it back

Audience: administrator. **Remove** takes a device out of the app without deleting anything. Devices > **Remove**, select the device, press **Remove this device**, then **Confirm remove**.

What Remove does: the device disappears from Device Manager and Monitoring, is marked Ignored and switched off in the app, and the app stops checking or commanding it. It stays removed even when its integration reports it again. What it does not do: it deletes no history, and it does not unpair the device from Zigbee2MQTT or remove it from Home Assistant, so Home Assistant automations that use it keep running. The Remove screen shows no error if the hub refused (for example when you are signed out), so check that the device is gone.

**Bring it back:** in See, tick **Review previously exposed**. Removed and "Not now" devices are listed. Select the device and choose **Use this device** (it becomes Available and stays off until you turn Enabled on and **Save changes** in Change) or **Return to candidates**.

Evidence: `DmRemoveView` in [App.jsx](../../../cabin-orchestration-platform/ui/src/App.jsx); `DeviceController.removeDevice` (applies IGNORE, no delete); `DeviceRegistry.registerCandidate` (keeps a saved decision on rediscovery); `GET /api/devices/previously-exposed`.

## Find a device: filters, groups and layout

Audience: household. In **Devices > See** or **Change**, check the location. A fresh browser opens on **Active** (enabled hardware, even offline, plus services in alarm). **All** includes candidates and services. **Not reporting** lists enabled devices and services that are offline, unavailable, awaiting a first report or late for a check-in. An unknown state or missing schedule alone does not qualify.

**Can't find my phone battery?** Sign in, choose **See > All**, open the assigned, enabled Home Assistant battery percentage sensor and press **Add to my Monitoring**. A battery attribute on another device does not qualify. This follows an existing reading without enrolling or enabling the phone. Only device IDs are saved per signed-in account, location and browser. Guest, demo and signed-out views hide the list. Anyone using your signed-in screen can see it.

- Press **/** to search across states and kinds. Escape clears the search and returns to the previous filters. **Review previously exposed** restricts results to Saved for later and Ignored.
- **Parent devices only** hides linked services. **State** defaults to Candidates, Available and Assigned. **Kind** filters battery, wired or service rows. **Imported from** filters by platform.
- **Group** by Equipment (Home Assistant hardware or linked parent) or Measurement (sensor class). Both fall back to Type. Lifecycle ignores State and parent filters. Other options include None, Source, Room, Status and Workflow.
- In See, switch layouts or use **Reorder** then **Done**. **Collapse all** keeps alarms visible. Alarms stay first and ignored rows last.
- Custom filters persist in this browser across accounts. **Reset Filters** clears search and review and restores Active, Type and default filters. It keeps the layout and My services.

Evidence: [Device Manager](../../../cabin-orchestration-platform/ui/src/App.jsx), [device kinds](../../../cabin-orchestration-platform/ui/src/deviceKinds.js) and [My services](../../../cabin-orchestration-platform/ui/src/MyServices.jsx).

## Phone battery and reporting

Audience: household.

**How do I add my phone battery to Monitoring?** Sign in and select your location. In **Devices > See > All**, open the assigned, enabled Home Assistant phone battery percentage sensor and select **Add to my Monitoring**. A battery attribute on another device does not qualify.

**What does Not reporting mean?** This filter shows enabled devices and services that are offline, unavailable, waiting for a first report or late for a check-in. An unknown state or missing schedule alone does not qualify.

## Sensor History chart fields

Audience: household.

**What does “Could not load chart fields” mean?** Sensor History could not load the list of readings you can chart. In **Monitoring > Sensor History**, select **Try again** to reload the list without refreshing the page. You can switch tabs while it loads.

An empty list means no device at this location reports a field for the selected topic.

## Source freshness unknown

Audience: household.

**Why is Source freshness unknown?** The app cannot verify when the sensor took the reading. A successful Home Assistant poll tells you when the app checked, not when the sensor measured. Treat the value as last known.

## My services and Reset Filters

Audience: household.

**How do I remove a service from My services?** In **Monitoring > See > My services**, find the reading and select **Remove**. This hides it for your account and location in this browser. The device, shared tiles, alerts and history stay unchanged.

**How do I reset device filters?** In **Devices > See**, select **Reset Filters**. This clears search and review, restores **Active**, groups by **Type** and resets the other filters. Your layout and My services stay unchanged.

## Rename a device or set its room and area

Audience: administrator. Devices > **Change**, select the device.

- **Display Name**, then **Save changes**, renames it in this app. Workflows follow the device's id, not its name, so renaming does not break them, and the device id never changes. Once you save a name, a later report from Home Assistant or Zigbee2MQTT does not overwrite it. Renaming here does not rename the device in Home Assistant or Zigbee2MQTT. For a Zigbee device with Home Assistant services under it, rename the Zigbee (parent) device: its card and chart use that name.
- **Room**, then **Save changes**, is what Group > Room uses ("Room not assigned" when blank). Clearing it and saving removes it.
- **Area** has its own **Save** button. It is shown on the device's row and is the place Ask's device descriptions use. An area cannot be cleared once set, only changed.
- **Parent device** puts a device underneath another one at the same location.

Saving a change on an Available device assigns it but does not turn it on (only Enabled does); renaming a candidate leaves it a candidate.

Evidence: `DmEditForm`, `DmAreaEditor` in [App.jsx](../../../cabin-orchestration-platform/ui/src/App.jsx); `DeviceController.patchDeviceConfig` and `setArea` (blank area rejected); `DeviceRegistry.mergeDiscoveryDescriptor` (a saved name is kept); `KbGeneratorService.buildDescription` (uses the area).

## The Enabled switch

Audience: administrator. Enabled decides whether the app actively uses a device. It is the switch at the end of each row in See and Change, and the Enabled toggle in Change (save with **Save changes**).

- **On**: the app checks the device's check-ins, and the command buttons in its details (Turn on, Turn off, Lock, Unlock) work.
- **Off**: the app stops checking it and those detail buttons are refused, but it keeps the device, its settings and its history. This is the way to stop using a device without removing it. The row's On/Off button goes straight to Home Assistant and is not blocked by Enabled.
- On a candidate, turning Enabled on is a decision to use it: it accepts and assigns the device in one step.

Enabled does not reach Home Assistant or Zigbee2MQTT: the device keeps working there, and Home Assistant automations still use it.

Evidence: `DmRowEnableToggle` ("Enabling accepts and assigns this device") and `DmEditForm` in [App.jsx](../../../cabin-orchestration-platform/ui/src/App.jsx); `DeviceRegistry.saveConfiguration` and `sendCommand` (commands only to an enabled, Assigned device); `DeviceHealthMonitor.checkHealth` (disabled devices get no check-in schedule).

## Turn a device on or off from the app

Audience: administrator. **How do I turn the heater on?** Devices > See, find the heater's row and press its **On**/**Off** button. The button goes through Home Assistant and needs you signed in; signed out, a press fails and its tip says "Not changed: Sign in to control devices". It flips at once, then follows what the device reports.

Where on/off buttons appear:
- The row's On/Off button: only on cabin devices that report On or Off as a Home Assistant switch and are Available or Assigned. Valves and locks never get it.
- In a device's details in See, **Turn on** / **Turn off** (or **Open** / **Close** for a cover) appear for Assigned devices that accept commands, and work only while Enabled is on. Other command-capable devices show a note that their type has no one-tap buttons yet.
- Assigned locks show **Lock** and **Unlock** in their details. The screen does not confirm the result; check the lock's state.

**Why is there no on/off button?** The device is at Home, is not a Home Assistant switch, has not reported On or Off yet, is a candidate, Saved for later or Ignored, or is a valve or lock.

**"Timed out waiting for Home Assistant. The command may or may not have been carried out: check the device's state before trying again."** This is the row button's tip when the hub got no answer in time. The command may have run, so check the device before pressing again. "Not changed: Home Assistant didn't accept the command, so it is not known to have run" means it was refused.

The **Turn on** / **Turn off** buttons in See details cannot tell a timeout from a refusal: both show "Action was not accepted. ...". A command that timed out may still have run, so check the device's state before pressing again.

Freeze protection and leak shutoff are Home Assistant automations, not these buttons.

Evidence: `DmPowerToggle`, `powerToggleTarget`, `callHaService`, `DmCapabilityActions`, `DmLockActions` in [App.jsx](../../../cabin-orchestration-platform/ui/src/App.jsx); [HaServiceController](../../../cabin-orchestration-platform/backend/src/main/java/com/cabin/orchestrator/api/HaServiceController.java) (signed in; on/off for switches and on/off helpers only; any id naming a valve or lock refused; a timeout answers "outcome unknown", W-130); detail buttons go through `HomeAssistantAdapter.sendCommand`, which reports a timeout as not accepted.

## On the Way: warm up the cabin before you arrive

Audience: administrator. **On the Way** tells the cabin you are coming so Home Assistant can start its preheat. It is on My Places ("Heading to the cabin?"), and in the Devices and Monitoring toolbars. Press it once, signed in.

- "Preheat started. Mech room is ..." means Home Assistant accepted the request, and shows the last mech room temperature (or "not reporting").
- "Preheat: no answer from Home Assistant. It may or may not have started" means the outcome is unknown: check the mech room heater before trying again.
- "Couldn't start preheat: ..." means it did not start; signed out, the reason is "Sign in to control devices".

What it does not do: the app turns on only Home Assistant's "on the way" switch. What gets heated, and any phone notification, is decided by Home Assistant's own preheat automation, which is not part of this app; whether it is set up on the hub is not verified here. The app never turns the heater off afterward. To turn the heater on or off directly, use its On/Off button (see above).

Evidence: `OnTheWayButton`, `mechRoomTemperature` and the My Places "On the Way" card in [App.jsx](../../../cabin-orchestration-platform/ui/src/App.jsx); [HaServiceController](../../../cabin-orchestration-platform/backend/src/main/java/com/cabin/orchestrator/api/HaServiceController.java); W-28 in the [backlog](../../governance/backlog.md); DL-2026-10-02-04 in the [discrepancy log](../../governance/discrepancy-log.md) (the Home Assistant side is unconfirmed).

## Why a device says not responding, late or has a blank card

Audience: household. The badge on a device comes from its check-ins, not from a live test. Open the device in See: **Last seen** shows the last contact (for Home Assistant, the hub poll), and "Why is this status shown?" gives the reason and how long the app waits.

| Badge | Meaning |
|---|---|
| No check-in schedule | The app is not watching it: a candidate, Available, or Enabled is off. |
| Late checking in | Its expected report has not arrived yet. This does not prove it is offline. |
| Not responding | No report past three times its usual interval, subject to the health checks described below (for Home Assistant devices, also a direct check failed). Its state then reads OFFLINE. |

Saved for later and Ignored devices show no check-in badge at all, only their raw state.

**Why does a device say Waiting for report?** The hub restarted and has not heard from it since. Zigbee and other MQTT sensors get their last report back at startup, with the time it really arrived, so this is mostly cameras, network devices and sensors silent for over a week.

**A water valve says Not responding but its light is blue.** The badge counts the reports the app has received; it is not a confirmed fault and it does not say whether the valve is open or closed. Some valves report infrequently, so silence alone does not prove they are unreachable. Open **Last seen** and "Why is this status shown?", and ask the maintainer to check the Zigbee connection and recent reports. Do not open, close or toggle the valve just to clear the badge. For mains-powered Zigbee devices that support a state read, the app now asks the device to report after about five quiet minutes, at most once every five minutes per device. The request does not move the valve, and **Last seen** changes only when a fresh report arrives, not when the request is sent. If no report arrives the device can still become late or not responding, and a report is the device's reported state, not proof of water flow or physical position. On 2026-12-10 one valve refreshed about five minutes after it went stale, shortly after this was deployed; that is one observation, not a guarantee of recovery.

Usual intervals: mains-powered Zigbee devices 10 minutes, battery Zigbee sensors 26 hours (they sleep between reports), cameras 5 minutes; thermostats, locks, smoke and CO alarms, appliances (dishwasher, washer, dryer) and power meters 15 minutes; everything else 30 minutes. A device can also carry its own expected interval, which replaces these. A sensor that only reports when something changes (the CO sensor) is never marked late for being quiet.

**Where the interval comes from.** Zigbee2MQTT discovery gives a battery device its own 26-hour interval. Every other device gets the built-in default for its kind. Adding or editing a device does not look the interval up online. A signed-in person can set **Expected report interval** on the device's edit screen; it decides how long a reading may be called current, not when the device is called late, and for leak, valve, lock, CO and smoke devices it cannot be longer than their usual interval. A built-in default never counts as proof that a reading is current. **Recognize this device** is optional and proposes details such as a name and type; it does not return a check-in interval.

**Why is my Home Assistant reading frozen even with a recent Last seen?** The hub normally polls about once a minute. Home Assistant can report the same cached value. Home Assistant records when an entity reports, even if the value stays the same. The hub keeps that time internal when available. Neither time dates the measurement. Check the source integration in Home Assistant.

In **My services**, **Source freshness unknown** means the sample age is unverified. Treat **Last known** as historical when the device is not online or a check-in is late or missed. **Refresh failed** means readings and statuses may be out of date until the automatic retry succeeds. **Unavailable** is different from a valid 0%.

For a blank card, a card listed twice or power shown as unknown, see [A Zigbee plug or sensor is listed twice](maintenance.md#a-zigbee-plug-or-sensor-is-listed-twice-charts-twice-or-shows-power-as-unknown-w-88-2026-10-21).

Valve probe: [PR 753](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/753) merged as `9068e2c0` (reviewed head `6810b518`), deployed and checked read-only on the hub on 2026-12-10, see [#656 VERIFY 7584398834 and 7584567354](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7584567354). Evidence: `checkinStatusLabel`, `DmDeviceDetail` in [App.jsx](../../../cabin-orchestration-platform/ui/src/App.jsx); [DeviceHealthMonitor](../../../cabin-orchestration-platform/backend/src/main/java/com/cabin/orchestrator/devices/DeviceHealthMonitor.java) (`staleThresholdFor`: per-device `expectedCheckinMinutes`, then Zigbee mains/battery, then by type; MISSED_MULTIPLIER 3; event-driven exemption; only visible devices are checked, so Saved for later and Ignored get no check-in status); [Zigbee2MqttAdapter](../../../cabin-orchestration-platform/backend/src/main/java/com/cabin/orchestrator/integrations/zigbee/Zigbee2MqttAdapter.java) (sets the battery interval); [HomeAssistantDiscoveryService](../../../cabin-orchestration-platform/backend/src/main/java/com/cabin/orchestrator/integrations/homeassistant/HomeAssistantDiscoveryService.java) (`lastSeen` is the poll time); [DeviceDiscoveryController](../../../cabin-orchestration-platform/backend/src/main/java/com/cabin/orchestrator/api/DeviceDiscoveryController.java) (the lookup runs only on request). These last three were source-reviewed on 2026-11-30 and not run on the hub for this text.

## What the humidity line on a tile means

Audience: household. One tile, the kitchen temperature and humidity sensor, says what its humidity means: **normal** (30 to 50%), **watch** (below 30%, or above 50% and under 60%) or **alert** (60% or more), with how long ago the sensor reported. It describes indoor room humidity only and never turns an alert on or off.

**Why does it say not classified?** The app only says normal when it can show the reading is recent: sign in, and the sensor must have reported inside its check-in window (26 hours for a battery sensor). Watch and alert show even when that cannot be proven. A reading older than the window says stale.

Evidence: `bandCue` and `useBandCues` in [bandCues.js](../../../cabin-orchestration-platform/ui/src/bandCues.js); bands in [attention-profiles.yaml](../../ontology/attention-profiles.yaml). Source-reviewed on 2026-11-30, not run on the hub for this text.

## Reorder Monitoring tiles

Audience: everyone. Monitoring tiles do not move until you ask for it. Normally a tile behaves like the rest of the page: you can select and copy its text, and a tap or click opens the device in Devices.

1. On Monitoring > See, press **Reorder** at the top of the page. A line above the tiles reads **Reordering, drag tiles** and says who the change is for.
2. Drag a tile onto another to move it there. With a mouse, drag it. On a phone, tablet or pen screen, press and hold the tile until it fades, then drag; an ordinary swipe still scrolls the page. Dragging near the top or bottom edge scrolls the page. Escape cancels a drag.
3. Press **Done**. While Reorder is on, tapping a tile does not open the device.

Reorder also turns off by itself when you open another Monitoring view (Change, Add, Remove), pick another location tab, leave Monitoring, or when a save fails.

The line above the tiles says where your change is kept:

- Signed in with an account that can make changes: the new order is **saved for everyone** and shows on every screen.
- Signed out, guest, demo or viewer: the new order stays **only on this screen**. While Reorder is on, **Use everyone’s order** goes back to the shared order. Signing in shows the shared order again.
- If the saved order cannot be loaded, the page says so and your change stays on this screen.

Tiles move within their own location. A tile whose device is in alarm or critical stays at the top and cannot be moved, and no tile can be moved above it. If someone else changed the order while you were looking, nothing is saved, Reorder turns off and the page says so; press **Reorder** and drag again after it reloads. A tile for a device with no location cannot be moved in the shared order.

**Reorder with buttons** is the alternative for keyboard use or when dragging does not work: open **Monitoring visibility and order (reorder with buttons)** under a location's tiles, use **Up** and **Down**, then **Save order**. This changes the order for everyone, so it needs a signed-in account that can make changes.

Evidence: `useTileOrder` in [App.jsx](../../../cabin-orchestration-platform/ui/src/App.jsx); [monitoringDrag.js](../../../cabin-orchestration-platform/ui/src/monitoringDrag.js); [MonitoringPreferenceEditor.jsx](../../../cabin-orchestration-platform/ui/src/MonitoringPreferenceEditor.jsx).

## Change how a device shows on Monitoring

Audience: administrator. Monitoring > **Change**, select a device. You can set a **Custom display name**, a **Severity override** (Default, OK, Warn or Alert, which sets the tile's color) and **State label overrides** (show a raw status such as ONLINE as your own word), then **Save overrides**.

These settings apply to the current presence profile only (At Home, At Cabin, Away or Both Occupied, shown above the list), so set them again for each profile you want. Monitoring > **Remove** clears a device's overrides for that profile; it does not remove the device. The overrides change only how the tile looks: they do not change alerts, Status Checks or the device itself. The form says "Saved" even if the save failed (for example when signed out), so check the tile.

**Can I hide a tile?** Yes, when saved Monitoring preferences are on: signed in with an account that can make changes, open **Monitoring visibility and order (reorder with buttons)** under the location's tiles and press **Hide**; **Show** brings it back. It hides the tile for everyone and keeps the device monitored. A device in alarm cannot be hidden. To take a device out of the app altogether, see [Remove a device](#remove-a-device-and-bring-it-back).

Evidence: `MN_VIEWS`, `MnChangeView`, `MnRemoveView`, `DisplayConfigForm` (errors ignored), `PROFILE_LABELS` in [App.jsx](../../../cabin-orchestration-platform/ui/src/App.jsx); `DeviceController` display-config routes (the backend does not use the severity override for alerts).
