# Family Hub & FaceOfTheCabin — User Guide

## Environmental monitoring project

See [environmental nodes and climate equipment](ai-assistant/user-guide/environmental-nodes.md)
for what is ordered, what it can measure, and which controls remain unavailable.

*Audience: family members and guests using the platform day to day —
on the wall-mounted kiosk, a phone, or a laptop. For technical
operation, see [`MAINTENANCE.md`](MAINTENANCE.md). For standing up your
own instance, see [`REPLICATION.md`](REPLICATION.md).*

---

## What this is

**Family Hub** (`hub.unicornpingpong.com`) is an always-on family
dashboard: calendar, parenting schedule, chores, rewards, photos, and a
shared notepad, designed to sit on a wall display the whole family walks
past every day. **FaceOfTheCabin** (`cabin.unicornpingpong.com`) is the
cabin-side companion — camera activity, device status, and (for signed-in
users) live and recorded video.

Both are part of one platform, sharing a common identity model, a common
event bus, and a single [living ontology](ontology.yaml) that defines
every piece of data the platform tracks and why.

---

## Signing in vs. "Who am I?" — two different things

This is the one concept worth understanding before anything else, because
it trips people up:

- **Google Sign-In** authorizes your *device* to sync data — post notes,
  mark chores done, see camera activity that only signed-in users can
  see. It does not say *which family member* is doing something.
- **"Who am I?"** (the actor picker, reached from Dashboard → Overview) is
  a separate, lightweight choice of which family member the *current
  device* is speaking as right now. It's not a login — anyone can pick
  anyone, the same way anyone in the house can write on a paper note on
  the fridge. It exists so a note, a completed chore, or a schedule
  change gets attributed to the right person, not to whoever's Google
  account happens to be signed in on the shared kiosk.

Your "Who am I?" choice is **local to this device and expires after 3
minutes of inactivity** (or immediately if you switch to someone else).
It never syncs to other devices — a phone picking "Sam" doesn't make the
kitchen kiosk start speaking as Sam too. What *does* sync across every
device is the underlying **family profile directory** (see below) — the
list of who exists, their name, avatar, and role.

---

## Family Profiles

Every family member, pet, and guest has a **profile**: display name,
role, avatar, and a few role-specific fields. Profiles are managed from
Dashboard → Family (add / edit / delete), and sync across every signed-in
device via `cabin-backend`'s `/api/profiles`.

| Role | Who | Notes |
|---|---|---|
| **Parent** | Adults in the household | Full access, can manage profiles |
| **Kid** | Children | Age-gated chores, reward eligibility |
| **Pet** | Family pets | Display-only — birthdays, no chores or acting identity |
| **Friends & Family** | Grandparents, aunts/uncles, cousins, regular guests | Full acting/note parity with kids and parents; has a "relationship" field (Grandma, Grandpa, Aunt, Uncle, Cousin, Friend, Other) |

Adding a Friends & Family profile on one device makes it available on
every other signed-in device within a normal sync cycle (about 20
seconds) — this used to be a real, one-way-only limitation before profile
sync was built; it isn't anymore.

**Avatars**: a searchable catalog of ~90 emoji (people, animals, fantasy
characters, dinosaurs, space, sports, and more) — search by keyword when
picking one.

---

## The Family Notepad

A shared, fridge-note-style message board, always one tap away from the
right edge of the screen.

- **Sending a note requires picking "Who am I?" first** — the composer
  is disabled with a "Who's leaving this note?" prompt until you do.
  This is deliberate: a note with no clear author isn't useful to
  anyone reading it later. If your 3-minute window expires mid-typing,
  your draft is preserved — you'll just be asked to confirm who's
  sending it before it actually goes out.
- Notes sync across every signed-in device (Postgres-backed,
  `cabin-backend`'s `/api/notes`). If you're signed out, or offline, your
  note is still saved locally and will show up for you — it just won't
  reach anyone else's device until you're back in sync.
- The panel auto-opens when a new note arrives, and force-collapses again
  24 hours later so it doesn't sit open indefinitely.
- History keeps the most recent 50 notes; the panel itself shows the most
  recent 12 at a glance.

---

## Chores & Rewards

- Each kid's available chores are filtered by age (`minAge` per chore) —
  younger kids see a shorter list, older kids see the full list.
- Completion is tracked per day, per kid, and syncs across every
  signed-in device.
- **Reward eligibility**: a kid qualifies for the week's reward once
  they've completed **3 or more chores on at least 4 of their home
  days** in the current 2-week cycle. This threshold is intentionally
  forgiving — it doesn't require a perfect streak, just consistent
  effort across most of the days they're actually at the cabin.

---

## Parenting Schedule & Calendar

The parenting schedule is **versioned** — custody rules can change over
time (e.g. moving from one anchor pattern to a different split), and the
platform always computes historical dates using whichever rule was
actually in effect on that date, not today's rule applied retroactively.
Holidays and special observations can override the default pattern for
specific dates. See `docs/ontology.yaml`'s `parenting_schedule_rule_version`
entity for the exact, current rule set in force.

---

## Alerts & Notifications

Not every sensor reading deserves a phone notification, and not every one
that gets logged is worth interrupting you for. The platform sorts what
happens at the cabin into three levels:

| Level | Examples | What happens |
|---|---|---|
| **Critical** | Water leak detected, smoke/CO alarm | Pushes a notification straight to your phone |
| **Warning** | A door left open, a sensor's battery running low, tamper detected | Logged, visible in the system's event history — but doesn't page you |
| **Informational** | Motion, a door opening and closing normally, routine device activity | Logged only — this is the platform quietly keeping a record, not something that needs your attention |

**Why routine activity doesn't page you:** if every door open or motion
blip sent a push notification, you'd tune the notifications out within a
day and miss the ones that actually matter. Only things that genuinely
need a response — an active leak, smoke or CO — interrupt you. Everything
else is still recorded (see "Who to ask" below for how to review it), just
not pushed at you in the moment.

**Getting the phone notifications**: critical alerts arrive via
[ntfy](https://ntfy.sh) — a free notification app, not a platform account.
Install it (Android/iOS), and whoever manages your platform gives you a
private subscription topic to add in the app. There's no sign-up and
nothing to configure beyond that one topic.

**What's still evolving**: as of this writing, warning- and info-level
activity is recorded but doesn't yet have its own dashboard view inside
Family Hub or FaceOfTheCabin — today it lives in the raw event history
your platform operator can query. A proper in-app view for this is on the
roadmap; this guide will be updated when it ships rather than describing
something that isn't there yet.

---

## Camera Activity — what you see, and what it means for privacy

Family Hub's Overview page shows a **live, public, no-sign-in-required**
camera-activity widget — at a glance, "is anyone at the cabin right now."
This is genuinely useful, but it's unavoidably also a presence/absence
indicator: the same information that tells you someone's home also tells
anyone glancing at the screen that no one's home right now.

**You control how much it reveals** — Settings → Cabin Camera Activity:

| Level | What's shown |
|---|---|
| **Full detail** (default) | Camera name, what was detected, and when |
| **Activity only** | Just "recent activity: yes/no" — no camera name, no object, no precise time |
| **Off** | Widget hidden entirely |

If this display sits somewhere more people can casually glance at than
just your own family, turn it down. The same warning is shown right next
to the widget, linking straight to this setting.

**This widget is metadata only** — camera name, detected object type,
timestamp. It never shows an image or video frame. Actual video is a
separate, more sensitive surface — see below.

### Real video — cabin-ui's Camera Events panel (signed in required)

For actual snapshots, event clips, and live camera viewing,
`cabin.unicornpingpong.com`'s Camera Events panel is where that lives —
**Google sign-in required**, gated server-side (not just hidden in the
UI). This is intentionally a bigger step up in access than the public
metadata widget above: an image or video frame is categorically more
sensitive than "motion detected at 3:14pm."

What's there:
- **Live view** — a "watch live" button per camera currently known to the
  system.
- **Event clips** — 15 seconds before to 60 seconds after each detected
  event, retained 10 days.
- **Continuous recording** — the full camera feed, retained on a rolling
  basis (currently 5 days, deliberately conservative — see
  `MAINTENANCE.md` for the storage reasoning).

If you ever add another signed-in user to `cabin.unicornpingpong.com`,
they get this same video access — there's currently no separate,
finer-grained permission tier for video versus the rest of the app.

---

## Themes

Family Hub ships with 7 visual themes (Settings → Theme): Modern, LCARS,
Monolith, Mad Science, 80s Neon, Pac-Man, and Deep Space.
Purely cosmetic — pick whatever the household likes best; every feature
works identically regardless of theme. `cabin-ui` has its own, separate
7-theme set, since it's a different application with its own visual
identity.

---

## Optional Unicorn Pong screensaver

Select **Unicorn Pong screensaver** below the Cabin panel content, or in
Family Hub's **Settings → Display**. Two unicorns play automatically once
you open it; it never starts because you leave the screen idle. The entry
is not shown in Cabin demo-link views.

Use **Pause / Resume** to control motion, and **Close** or **Escape** to
return to your screen. Closing restores focus to the entry and preserves
kiosk mode and Family Hub Settings. With reduced motion enabled on your
device, Pong opens paused; choose **Resume** if you want it to move.

The sky follows fixed hours on your device's local clock: dawn 05:00–08:00,
day 08:00–17:00, sunset 17:00–20:00, and night 20:00–05:00. These are visual
themes, not calculated sunrise or sunset times; no location is requested.
Pong does not operate devices or change monitoring or safety controls.

## Troubleshooting

**"I made a change but it's not showing up on another device."** Sync
runs on a roughly-20-second interval while a device is signed in and
online. If it's been longer than that and still hasn't appeared, check
that the other device is actually signed in — signed-out devices fall
back to local-only storage and won't receive or send updates.

**"The camera panel shows nothing / a broken image."** Camera media
requires Google sign-in on `cabin.unicornpingpong.com` specifically (a
separate sign-in from Family Hub). If you're signed in and it's still
empty, there may not have been a recent qualifying event to display —
check with whoever manages the platform.

**"A family member I added isn't showing up on my phone."** Confirm both
devices are signed in. New profiles push to the shared directory
immediately on save, but a device that's signed out or offline won't see
it until it's back online and re-syncs.

**"The presence pin (At Home / At Cabin / Away) is showing the wrong
location, or 'Away' when someone is clearly home."** This isn't guessed
from the app itself — it only knows what a real signal has told it (a
phone's Wi-Fi being seen on a location's network, or a GPS zone crossing).
A location with no signal source configured for it will always read as
not-present, correctly reflecting that it has no way to know otherwise —
this is a setup-time requirement (each location's real coordinates and a
matching Home Assistant automation), not something fixable from inside
the app. See `REPLICATION.md`'s Presence detection notes, or check with
whoever manages the platform for this household.

**"My browser asked to find devices on my local network / see devices on
this network."** You'll only see this if you open **Rules & Alerts** —
it embeds the automation-flow editor (Node-RED), which lives on the
same local network as the rest of the hardware. It's expected there,
not a sign anything's wrong, and it only asks when you actually open
that panel — not just from signing in. If you don't work with
automation flows directly, there's no need to open Rules & Alerts at
all; everything else in the app works the same either way. If you do
open it and it then asks you to log in, that's expected too as of
2026-08-24 — see `MAINTENANCE.md` for what that login is and who has it.

---

## Re-check a discovered device

As an administrator, open **Devices > See > All** and select the device. **Use this device** saves it as Available. If you import after a lookup, leave the enable option off to keep the device inactive. You can keep the existing name even if the lookup service is unavailable.

For a new Home WiFi scan, confirm before restarting or run the scan again afterward. After acceptance, the hub keeps the reported description, host and service type when available. A matching name alone cannot prove a replacement is the same device.

Open **Change > Re-check device info** to review suggestions. Select only the settings you want to change. A disabled choice may be unsupported or already match. If a saved Zigbee product cannot be identified, wait for the bridge to report it again. A label alone stays local and does not trigger a web search.

## Find a device and follow a phone battery

Open **Devices > See** and check the location. A fresh browser starts on **Active**, which keeps enabled equipment visible even when offline, along with services in alarm.

- **Missing a device?** Choose **All** to include services, disabled devices and candidates. Expand a long group with **Show all** or search by name. Search pauses ordinary filters. For a device you put aside or removed, turn on **Review previously exposed**.
- **Missing updates?** Choose **Not reporting** for enabled devices and services that are offline, unavailable, waiting for a first report or late for a check-in. An unknown state or no schedule alone does not mean failure. Reloading returns this view to **Active**.
- **Too many rows?** Group by **Equipment** to see related services together or **Measurement** to compare similar readings. This browser remembers custom filters across sign-ins. **Reset Filters** clears search and review and restores Active and Type grouping. It leaves your layout and personal services alone.

### Follow a reading on this browser

1. Sign in and choose the location. In **Devices > See > All**, open the phone's battery percentage sensor and choose **Add to my Monitoring**. Or open **Add a service to my Monitoring** below that location's Monitoring tiles, search for the sensor and choose **Add**.
2. Look under **Monitoring > See > My services**. To undo the choice, use **Remove** there or **Remove from my Monitoring** in the device details. This leaves the device, shared tiles, alerts and history alone.

Ask can answer setup, removal, reporting, filter reset and freshness questions directly from the device guide. **From the reviewed guide** means you are reading the published instructions. For example, ask "How do I reset device filters?" Your layout and My services stay unchanged.

**No Add button?** Look for an assigned, enabled Home Assistant sensor with a unit. Supported readings include battery percentage, voltage, current, atmospheric pressure, data size and data rate. A battery field on another device does not qualify. If the phone sensor is missing, check whether Home Assistant exposes it and whether it has been set up in Devices. Following a reading cannot enroll a phone or enable a sensor.

**Who can see it?** This browser saves only the selected device IDs, separately for each signed-in account and location. The list does not sync. Signing out hides it until you return. Guest and demo links hide it too. Anyone using your open session can see it. Removing a selection does not restrict access to the underlying reading.

**How do I start over?** Remove selections individually. Clearing site data also erases other local preferences and can sign you out. If saving fails, check that the browser allows site storage. If the option is missing even for an eligible sensor, use a secure connection in a current browser.

**Is the number current?** A check-in tells you the hub heard from Home Assistant. Even a recent **Last seen** can accompany a cached value. **Source freshness unknown** means the app cannot date the measurement. Treat **Last known** or a reading shown during **Refresh failed** as historical. The app retries automatically. **Unavailable** means no usable reading. A real **0%** still displays as zero.

## When chart fields fail to load

In Monitoring > Sensor History, select **Try again** to reload the field list without
refreshing the page. You can switch tabs while it loads. An empty list means no
devices at that location report a field for the selected topic.

## Sensor History: seeing a spike inside one day

Monitoring > Sensor History has a **Resolution** control: 1 day (the default), 1 hour,
15 minutes or 5 minutes. The finer ones need you to be signed in. Below 1 day the panel
shows today's highest reading for each selected sensor with its time, and each row shows
the average, the highest reading and the number of readings. Times are the property's
timezone. **Download CSV** saves what is shown, with the unit in its own column. The table
lists the newest 500 times; the chart and the CSV have all of them. The panel loads when
you change a selection, so reload the page to pick up newer readings. The outdoor weather
baseline is daily and appears only at 1 day.

## Sensor History: which date a day row is

At the 1 day resolution each row is a UTC day, so it starts at 6 PM Central (7 PM during daylight
saving time) on the evening before the date shown, and an evening reading counts toward the next
date. The table says **Date (UTC)**, the CSV column is `date_utc` (written year-month-day), and the
guest page marks its latest daily reading "(UTC day)". The finer resolutions are in the property's
timezone, as above.

## Who to ask

For anything below the day-to-day feature level — adding a new camera,
rotating a password, changing who has admin access, standing up a new
instance for another family — that's covered in
[`MAINTENANCE.md`](MAINTENANCE.md) and [`REPLICATION.md`](REPLICATION.md),
not this guide.

### Smart switches in Monitoring
Each enrolled physical switch has one electrical card. Watts and kWh share the same layout;
click or keyboard-activate the tile to open its parent in Devices for volts, amps and other details. Unavailable is different from zero.
The card can represent enabled services even when the parent itself is disabled; enrollment remains visible in Devices.
This display does not turn the load on, enable devices, or alter history. Ambiguous source
matches stay separate until reviewed. The SONOFF experimental converter currently has no kWh channel.

Smart-switch tiles retain the reported ON/OFF relay state alongside watts and energy. ON with 0 W means the relay is closed but the load is drawing nothing (for example the appliance's own switch is off, it is idle, or it is faulty); zero consumption never implies OFF. Relay state is shown only when the source reports an unambiguous state.

## How many digits a reading shows

Air quality tiles keep their device names. VOC concentrations show the sensor's reported unit
(for example, ppb); air quality indices stay unitless. A missing source unit is not guessed.
Tile values use up to one decimal, retaining small nonzero readings instead of showing zero.

Readings are rounded for reading. Humidity and CO2 are whole numbers, temperature and water
pressure show up to one decimal, CO up to two, and electrical readings on tiles are shown as the
device reports them. A small CO or air quality reading that is not zero is never shown as zero.
The system still stores, checks and alerts on the full value; hover a reading in a device's
detail view to see it. Sensor History and its Download CSV round the same way, except that
electrical averages there show up to two or three decimals.

## Kidde source-report cue (W-171 bounded follow-up)

The upstairs Kidde unit's Monitoring tiles always show when the unit's source last reported, as
`Source reported <age> ago (<UTC time>)`, for example `Source reported 5 min ago (2026-11-28 04:23 UTC)`.
The age rounds down, refreshes every minute and is relative; the UTC time, to the minute, stays beside it. A source time up to 5 minutes ahead of the browser clock counts as just reported (clock skew). It is
not a device reporting SLA or an alarm threshold. A missing, ambiguous, invalid or more-than-5-minutes-future source
timestamp shows `Source freshness unknown`. The cue says when the source reported, not that an
individual measurement is current.

The cue comes from the unit's separate Last Seen sensor, linked by the recorded
parent ID. It never uses the registry's poll timestamp. Readings, ONLINE/OFFLINE
badges, alarm severity, pinning, enrollment and alerts are unchanged. An old source
report does not prove the device is offline or identify why it stopped reporting.
This bounded binding covers only the verified upstairs Kidde parent and siblings;
W-171's broader package definition, mapping repairs and backend status remain open.

### Camera Events: review a selected clip

Camera Events keeps Recorded clips beside Selected event on wide screens and stacks them on mobile. Choose Review clip to play an available recording using the existing player. Camera names are human-readable; event stage, confidence when reported, and local time remain visible. Existing Watch live, Notify me, time range, motion-only history and Download selected controls retain their behavior. Failed refreshes show an error and mark prior results potentially stale; changing place or range clears previous results.

Preview design opens clearly labeled sample events using a generated driveway still. It is not footage or a live feed. Planned enhancements links lead to WSJF design nodes for measured duration, timeline browsing and arrival context; those features are not enabled by the preview. Real video remains behind the existing camera sign-in gate and hidden from Demo viewers.

## Mobile Monitoring workspace (W-234)

On screens up to600px, main navigation sits below the workspace. Config, Devices, Monitoring, Camera Events and Ask remain visible; More opens My Places, Rules & Alerts and Opportunities. More carries warning/critical attention from those destinations. Selecting a destination closes the disclosure; Escape closes it and returns focus. Desktop retains all destinations. Kiosk hides navigation and retains its exit switch in the toolbar.

Monitoring cards fit the available width rather than forcing two phone columns; the tested375/390/430px layouts fit three. Sensor History uses the panel width, with the existing observed scale labels. Values, thresholds, permissions and device controls are unchanged. Physical-phone comfort/comprehension remains subject to operator acceptance; automated layout evidence is in the W-234 contract.
