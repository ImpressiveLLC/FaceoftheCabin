# Replicating This Template — Independent Instance Guide

## Device discovery and monitoring on a new instance

Deploy the backend, UI, ontology and generated catalogs from the same revision. Check that the backend can read the matching documentation tree. The M920q Compose overlay mounts it read-only at `/app/docs`. Use the new instance’s own registry and integrations.

For [W-252](governance/device-discovery.md), no new environment variable, secret or database migration is required. Start with a fresh browser profile. Confirm Devices opens on Active, then use All to find a registered service. Verify personal Monitoring selections with a test account. Browser preferences do not migrate with the server. If HA is absent or omits `last_reported`, leave HA report time unknown. No integration upgrade is required for these filters.

For upgrades and rollback, keep the same components together at the selected revision. Verify the deployment and ontology jobs against that revision. A matching catalog alone cannot establish UI or backend health.

## Doc 27 environmental-node setup

For the three-node build, Midea Cube, CLOUDLINE S6 and Home T/RH sensors, follow the
[build/commissioning plan](hardware/doc27-environmental-nodes.md) and
[schematics](hardware/doc27-schematics.md). The final mains schedule still needs actual
load and terminal evidence. No node firmware, HA integration or host change is deployed
by these documents. Preserve hub-location identities and approved secret provisioning.

> For standing up a **genuinely separate, independently-running** copy —
> your own accounts, your own domain, your own host, your own GitHub repo.
> Not a second location sharing this family's config (that's what
> the Home collector is for, D23) — a completely
> independent stack for a different family/user, using this repo as a
> template.
>
> "Equal to but not necessarily the same as" the current setup: this
> reference instance happens to use GitHub Actions, Tailscale, and
> Cloudflare Tunnel because they're free at personal scale and match this
> project's cost philosophy (see `CLAUDE.md`'s design constraints) — not
> because the architecture requires those specific vendors. Swap any of
> them for an equivalent (GitLab CI, WireGuard, another tunnel provider)
> and the underlying pattern — host-driven config baked at build time,
> Docker Compose overrides per host, a self-hosted CI runner pulling
> instead of a push-based deploy — still applies.

## ESPHome sensor nodes: secrets for a new instance

Cloning or replicating this system does not carry ESPHome node secrets (they are
gitignored by design). For each node you build: copy
`docs/hardware/esphome/secrets.yaml.example` to `secrets.yaml` in the same
folder (only if none exists; never overwrite a working file), generate a fresh key per node (`openssl rand -base64 32`), store it in
your password manager first, then flash. Adopt the node in Home Assistant with that key
(`docs/hardware/esphome/README.md`). Never reuse another instance's keys.

---

## 1. What's already agnostic (no changes needed)

- **Family data** — profiles (names/roles/avatars), chores, rewards,
  holidays, parenting schedule rules: all fully configurable through the
  app itself. `DEFAULT_PROFILES` (Sam/Emma/Nathan/Frankie) is first-run
  seed data, not a hard assumption — edit or delete it from the Family tab.
- **OAuth origin** — detected at runtime via `window.location.origin`,
  never hardcoded to a specific domain.
- **Google Client ID / admin emails** — host-configurable via Docker build
  args (`GOOGLE_CLIENT_ID`, `ADMIN_EMAILS` in `.env`), not baked into
  source. Every device that loads the app from your host inherits them
  automatically — see `family-hub/Dockerfile` and `host-config.js`.
- **Location-awareness** — the Spring Boot backend and device registry are
  already designed to be location-aware (`"cabin" | "home"` today), not
  hardcoded to a single site.
- **Presence detection** — `PresenceService` derives the toolbar's
  presence pin from live MQTT signals on `{location}/presence/{personId}`
  (any location, any number of people — not "one specific person at one
  specific site"), auto-registering each new location/person the moment
  their first signal arrives, same pattern as device auto-registration.
  Real signals aren't required to run this app — a manual override
  (toolbar dropdown / `PUT /api/presence`) is always available and is
  exactly what's used until the first real signal ever arrives, see
  `docs/ontology.yaml`'s `active_presence_profile` entity — but any
  instance can plug in real detection just by publishing to that topic
  contract; nothing backend-side needs editing. **Presence counts
  authorized primary-role users only** (D24, ratified 2026-10-13): see §3's "Who
  counts as present" bullet. This instance's examples:
  an HA automation doing a WiFi ARP check for an authorized user's phone
  on the local network (the person-agnostic
  `check_authorized_user_phone_wifi.sh <person_id>`, publishing
  `home`/`not_home` to `cabin/presence/<person_id>`; this instance's one
  user is `nate`, see `ontology.yaml`'s `check_authorized_user_phone_wifi`
  and `automation_cabin_security_publish_nate_presence_from_phone`), and a
  GPS-zone automation for locations with no local network to ARP-scan
  (see §3's "Home/cabin GPS coordinates" callout below — **this second
  kind requires real address input at setup time**, not just accounts).
  **The GPS signal, and the "last seen" heartbeat the siren gate and the
  hub badge use to tell a stale signal from a current one, both come from
  the Home Assistant Companion app on each user's phone, which away from
  the location's LAN reaches HA only over Tailscale.** If the phone's
  Tailscale or the app stops, presence goes stale and the system reads it
  as "unknown", never as "away". Not requiring the app is an open design
  item (W-36); `infra/cabin-security/homeassistant/PRESENCE.md` has the
  full dependency chain and the options.

## 2. What still needs your own values (find-and-replace)

These are hardcoded as *this instance's* values, expected to be edited by
whoever forks the repo — not bugs, just template points:

| What | Where | Current value |
|---|---|---|
| GitHub org/repo | `.github/workflows/*.yml`, `ansible/site.yml`, `ansible/README.md` | `ImpressiveLLC/FaceoftheCabin` |
| Domain | README/ROADMAP examples, OAuth authorized origins | `unicornpingpong.com` |
| Org domain | README/ROADMAP | `impressive.llc` |
| Host machine name / Tailscale hostname | docs + `ansible/inventory.ini` examples | `nates-little-m920q` / `100.77.44.113` |
| Deploy user | `docker-compose.m920q.yml`, `ansible/inventory.ini`, workflow `DEPLOY_PATH` fallback | `nate` |
| Google Calendar/Photos account | `.env` examples, Settings UI default | `smrekarfamilia@gmail.com` |
| Admin account(s) | `.env` `ADMIN_EMAILS` | `nhsmrekar@gmail.com` |
| Instance platform description | `.env`/compose `CABIN_INSTANCE_PLATFORM` | `Self-hosted — Lenovo ThinkCentre M920q, Ubuntu 24.04, x86_64` |
| Remote access method(s) | `.env`/compose `CABIN_INSTANCE_REMOTE_ACCESS` (comma-separated) | `Tailscale,Cloudflare Tunnel` |

## 3. Accounts you need (independent of this instance's)

- A **GitHub account/org** to fork into — this is where your CI/CD workflow
  and repo live.
- A **Google Cloud project** — for your own OAuth 2.0 Client ID (Calendar +
  Photos Picker scopes). Free tier is sufficient; keep the OAuth consent
  screen in Testing mode and add your family's emails as test users unless
  you specifically want public verification.
- A **domain + DNS provider** — this instance uses Porkbun (registrar) +
  Cloudflare (DNS + free Tunnel). Any registrar works; a tunnel provider
  with a free tier is what actually matters if your host is behind CGNAT
  (common on residential ISPs/Starlink) and can't accept inbound
  connections directly.
- A **host machine** — any always-on Linux box with Docker. This instance
  uses a Lenovo ThinkCentre M920q; any similarly-specced machine (or a
  cheap VPS, if you don't mind moving off "self-hosted for free") works.
- A **mesh VPN** for private/admin access (SSH, Grafana, Home Assistant) —
  this instance uses Tailscale (free tier, generous device limits).
- A **transactional email provider**, only if you plan to use Tier 2
  "Managed Users" (passwordless magic-link login for a trusted household
  member or recurring collaborator without a Google account — see
  `ManagedUserService`'s own doc). This instance uses Resend
  (resend.com) — free tier, one API key, works immediately against its own
  shared test sender with no domain verification needed. Set
  `RESEND_API_KEY` and `CABIN_FRONTEND_ORIGIN` (where a clicked magic link
  should land) in `infra/.env`. Skip this entirely if you're not using
  Tier 2 — Tier 1 guest share links and normal Google sign-in need nothing
  here.
- **Who counts as present: primary and maintenance users, per location**
  (D24, ratified 2026-10-13). Decide this for every location before wiring presence. **Maintenance visitors disarm on arrival:** a maintenance-only person on site is a guest to the siren gate, so unless the system is disarmed first their door opening sounds the sirens (intended, not a defect). Their visits are meant to be recorded as an audit entry, not as presence (W-38).
  A **primary** user is someone who lives at or actively uses the location:
  their phone is checked and their presence counts, and the siren gate
  recognizes them. A **maintenance** user is whoever sets the location up
  and maintains it without living there (often you, when you build a clone
  for someone else): same credentials as a primary user plus elevated ones,
  but never recognized as on-site, so a guest as far as presence goes. One
  person can be both at one location. For each **primary** user, gather
  (a) their `person_id` (the id used in `{location}/presence/{person_id}`),
  (b) the WiFi MAC their phone presents **on that network** (the router's
  client list, or `ip neigh` on the hub while the phone is connected; a
  phone with a private/randomized MAC shows a different one per network, and
  how to cope with that is an open item, W-37), and (c) the location's LAN
  as a CIDR. These go in `authorized_user_phones.conf` in HA's config
  directory, which is **never committed** (a MAC identifies a device;
  `.gitignore` already excludes it, and `authorized_user_phones.conf.example`
  is the template). Do **not** list a maintenance-only user: that is what
  keeps their phone out of the location's presence. Today this is enforced
  only by what you configure; the hub's backend does not know roles yet
  (W-38). One consequence to tell the household: a maintenance-only person
  on site is a guest to the siren gate, so the system should be disarmed
  before they enter.
- **Home/cabin GPS coordinates** (latitude/longitude), for every physical
  location where you want zone-based presence detection (see §1's
  Presence detection bullet) — **required input, not optional, if you want
  that location's presence pin to be real instead of manual.** Gather
  this at the same time as your other setup values (§4 below), not as an
  afterthought once the app is already live: it's used to define an HA
  `zone:` entry, so a location with no zone defined simply has no
  automatic presence signal for that site, same as if you'd skipped
  creating a Google OAuth Client ID. These values are deliberately **never
  committed to this repo** — they live only in each instance's own
  `homeassistant/packages/` config (untracked, same posture as every other
  per-instance secret/PII value — see §7), not in `.env`, not in any
  docs file, not in git history.
- **Whatever you call a location in this app's own UI is not the same as
  what Home Assistant is allowed to call its zone.** Found live 2026-08-21,
  the hard way: naming a new HA `zone:` entry literally `Home` registers it
  as HA's own reserved `zone.home` entity id — HA's built-in Person
  integration treats that id specially (any linked device_tracker entering
  it reports state literally `"home"`), which can wake up an unrelated
  automation elsewhere in the same HA instance that was written assuming
  only the *original* physical "home" zone could ever produce that state
  (a phone entering a second location's zone falsely triggered the
  *cabin's* own presence automation, since both zones resolved to the same
  reserved id). This app's own `hub_location`/"Add Place" concept (§1,
  §4's step 9) already separates a technical `id` from a free-text
  `label` correctly — this gotcha is one layer *below* that, inside
  Home Assistant's own zone-naming, not something this app's UI exposes
  or can fix. **Name every non-primary location's HA zone something that
  is not literally "Home"** (this instance uses `House`) to avoid the
  collision entirely.

## 4. Setup order

1. **Fork/clone** the repo into your own GitHub account or org.
2. **Find-and-replace** the values in §2 for your own org/domain/host names.
3. **Google Cloud** → APIs & Services → Credentials → new OAuth 2.0 Client
   ID (Web application). Authorized JavaScript origin = your Family Hub's
   eventual public URL (must be `https://`, exact host + port match — see
   `docs/EXECUTION_PLAN_2026-07-30.md` for the exact failure mode if this
   doesn't match precisely). Add your family's Google accounts as OAuth
   test users (Audience/OAuth consent screen tab). `ADMIN_EMAILS` is the
   actual entry gate — only accounts listed there can sign into the
   Orchestration Hub at all, in the Config panel's "Switch Google Account"
   or anywhere else in the app; add every account that should ever be able
   to sign in, not just the primary one. Switching to an account already
   listed in `ADMIN_EMAILS` works from the Config panel once that account
   is already signed into Google in the same browser — bringing in an
   account that isn't currently signed into Google there at all is not yet
   supported (tracked in `ROADMAP.md`).
4. **Instance metadata**: set `CABIN_INSTANCE_PLATFORM` (a short
   human-readable description of what you're actually running on — self-
   hosted hardware, a cloud VM, a specific provider) and
   `CABIN_INSTANCE_REMOTE_ACCESS` (comma-separated; defaults to `Tailscale`
   if unset, matching this guide's §3 mesh-VPN recommendation) in your
   compose environment. Both display in the Config panel's
   Platform / Remote Access cards (the platform description on the
   Platform card, each remote-access method as a chip on the Remote
   Access card) — see `DashboardController`'s `/api/dashboard/config`.
   The Remote Access card also carries the steps below under "Connect a
   new clone"; keep the two in step.

   **Connecting a new clone remotely (Tailscale, with SSH)**
   - *Before you start:* an always-on Linux host running the app; a
     Tailscale account (free tier is enough) with MagicDNS on and your
     phone/laptop signed in to the same tailnet; the clone's LAN subnet
     (`ip route`), different from every other site's (two sites can't
     both advertise 192.168.1.0/24; the subnet is only needed to reach
     other LAN devices such as cameras, the hub itself is reachable by
     name without it); optionally a Cloudflare domain and tunnel token
     for a public address.
   - *Run on the clone's host:*
     ```bash
     curl -fsSL https://tailscale.com/install.sh | sh
     sudo tailscale up --ssh --accept-routes \
       --hostname=<site>-hub \
       --advertise-routes=<subnet>/24
     ```
   - *Change before running:* `<site>-hub` is the clone's own name (for
     example `home-hub`; the app reaches a site at that name through
     `VITE_<SITE>_API_BASE`, e.g. `http://home-hub:8080`); `<subnet>/24` is
     the clone's LAN (drop the line if you don't need LAN devices);
     `--ssh` enables `ssh <user>@<site>-hub` (remove it to keep SSH off
     Tailscale).
   - *Then:* open the sign-in link it prints; approve the advertised
     route in the Tailscale admin console (Machines → the host → Edit
     route settings); check `tailscale status` and open the clone's app
     by its name from a device on the tailnet; set
     `CABIN_INSTANCE_REMOTE_ACCESS=Tailscale` (add `,Cloudflare Tunnel` if
     used) in the clone's `.env` and redeploy so the card lists it.
5. **Home/cabin GPS coordinates** (see §3): gather the real latitude/
   longitude for every physical location you want zone-based presence
   detection at, at the same time you're gathering your other setup
   values — not something to circle back for after the app is already
   live and someone notices presence looks wrong. You'll enter these into
   an HA `zone:` block per location in step 9; nothing to do with them
   yet, just don't lose them between now and then. Gather the primary-user
   details for the phone WiFi check at the same time (§3's "Who counts as
   present" bullet): person id, the MAC the phone shows on that network, the
   LAN CIDR. Decide who is maintenance-only; they get none of this.
6. **Host machine**: install Docker + Compose, join it to your mesh VPN.
7. **Domain + tunnel**: point your domain at your DNS/tunnel provider,
   configure it to forward to your host's Family Hub port.
8. **Secrets**: `.env` is Ansible Vault-managed now, not hand-copied from
   the example file — follow `ansible/README.md`'s Secrets section
   end to end (create your own vault password, `ansible-vault create
   ansible/group_vars/cabin/vault.yml`, fill in your own
   `POSTGRES_PASSWORD`/`GRAFANA_PASSWORD`/`HA_TOKEN` values, plus your new
   `GOOGLE_CLIENT_ID`/`ADMIN_EMAILS` from step 3 in
   `group_vars/cabin/vars.yml`). Your vault password is a brand-new secret
   for this instance — never reuse the original instance's.
9. **Bring up the stack**: `docker compose -f docker-compose.yml -f
   docker-compose.m920q.yml up -d --build` — or write your own override
   file (copy `docker-compose.m920q.yml` as a starting point) if your host
   doesn't need to coexist with a separately-managed Home Assistant/camera
   stack the way this instance's M920q does. If you're wiring up real
   presence detection, this is also where you add each location's
   `zone:` block (using the GPS coordinates from step 5) and matching
   automation to Home Assistant's own config — see §1's Presence
   detection bullet; these files live in HA's own config directory, not
   this repo, same "never committed" posture as every other per-instance
   secret. The presence package, the person-agnostic phone check
   (`check_authorized_user_phone_wifi.sh`), the publisher script and the
   `authorized_user_phones.conf` you create from the example are all
   described, with the apply and rollback steps, in
   `infra/cabin-security/homeassistant/PRESENCE.md`. Create one phone-check
   instance per **primary** user only.
10. **CI/CD**: follow `ansible/README.md` end to end against your own repo
    and host — it's already written generically (`{{ ansible_user }}`,
    configurable inventory groups), just needs your registration token and
    inventory values.

### Scoping a minimal install (no cameras, no zone presence)

*Added 2026-09-16, consolidated here rather than a new doc — see
`docs/ai-assistant/rag/questions_manifest_r1.json`'s Q18, a
safety-flagged question specifically about not under-scoping this
answer.* If someone asks "I want an independent Family Hub/cabin system
with no cameras and no zone presence — what inputs do I need," **do not
answer with a short, fixed device list presented as definitive.** Either
(a) give the complete inventory of clonable, non-camera, non-presence
inputs and let them pick however many they actually want, or (b) ask
what the system needs to *do* first and derive the minimum set from
that. A partial list stated as complete is the failure mode this section
exists to prevent — someone provisions exactly what's named, discovers
later it's short, and now has to retrofit.

**The core inputs, needed regardless of camera/presence scope**
(everything else in this guide already explains how to stand these up):
a Zigbee coordinator (this instance uses a SMLIGHT SLZB-MR5U; the
Termux/Android bridge in §"Home Location" of `MAINTENANCE.md` is a
validated alternative for a second property), an MQTT broker reachable
from the backend, Postgres, Kafka, and the event pipeline that consumes
them (`EventPublisher`/`EventConsumer`/`CabinEventService`, plus
`TelemetryArchivalService` if you want cold-tier retention — see
`MAINTENANCE.md`'s Database & Storage section).

**Scope-dependent, skip if not wanted:** Frigate + cameras (only needed
for camera recording/detection — explicitly excluded by this scenario,
so leave it out entirely rather than including it "just in case"), zone/
presence `zone:` blocks in Home Assistant (only needed for
presence-based automation — see §4 step 5 above), the phone WiFi presence
check and its `authorized_user_phones.conf` (only for the **primary** users
of a location, and only if you want automatic presence), and Home Assistant
itself is only required if you're bridging additional smart-home device
types beyond native Zigbee.

## 5. New Instance Acceptance Test

A replica isn't "done" because containers are running — verify these
concretely before considering setup complete. Each of these has, at some
point in this project's own history, silently failed while everything
*looked* fine (see `MAINTENANCE.md`'s Known Issues log) — don't skip
straight to "it's up" without checking the actual behavior.

- [ ] Family Hub loads at your public domain, not just `localhost`.
- [ ] Google Sign-In completes without an origin-mismatch error, from a
      **real browser**, not just a `curl` check (CORS preflight behavior
      cannot be validated with `curl` — see `MAINTENANCE.md`).
- [ ] A note posted on one device/browser appears on a second, signed-in
      device/browser within one sync cycle (~20s) — this is the actual
      cross-device sync working, not just the API returning 200.
- [ ] A chore marked complete on one device shows complete on another.
- [ ] Adding a Friends & Family profile on one device makes it appear on
      another.
- [ ] The public camera-activity widget (if cameras are configured)
      respects its Full/Coarse/Off setting.
- [ ] A secrets rotation (`ansible/playbooks/rotate-secrets.yml`) runs
      successfully end to end against the real host, and the validation
      step genuinely catches a bad rotation (temporarily point it at a
      wrong value once, confirm it fails loudly, not silently).
- [ ] A push to `main` touching `family-hub/**` triggers an automatic
      deploy, confirmed against the live served page — not just a green
      Actions checkmark.
- [ ] If real presence detection is wired up for a location: `GET
      /api/presence` shows a real signal for that location (not just the
      manual-fallback default), and walking a paired phone in/out of that
      location's zone (or WiFi range) actually changes it within one
      debounce cycle — confirmed live, not just "the automation looks
      right in the YAML."
- [ ] If the phone WiFi check is wired up: with a **primary** user's phone
      on the network the check's sensor reads `on`, with it off the network
      `off` (and `unavailable`, never `off`, if you break
      `authorized_user_phones.conf` on purpose, because an error must not read
      as "away"); and a **maintenance-only** user's phone produces no presence
      signal at all. A check that has never read `on` for a phone that is
      plainly on the network is a finding to record, not a pass (this instance
      has that open: W-37).
- [ ] If a "last seen" heartbeat is wired up
      (`cabin/presence/<person>/last_seen`): it carries the time the phone last
      reported to HA, not the current time, and does not advance while the
      phone is silent; `GET /api/presence` then reports `stale: true` past the
      limit and the toolbar reads "Presence unknown".

## 6. Onboarding a new device or integration

This project deliberately follows one repeatable pattern for adding any
new device, camera, or third-party integration — established across
Zigbee sensors, Frigate cameras, smart appliances, and WiFi-based
presence detection. Follow it for anything new rather than improvising
per-device:

1. **Check what already exists.** Most devices have a real integration
   already — check the platform's installed integration list (Home
   Assistant's `manifest.json` files, or the relevant service's own
   plugin/integration registry) before writing custom bridge code. This
   project's Liebherr/Bosch appliance work found both had first-class HA
   integrations already installed and available, just unconfigured.
2. **Identify what account/credential linking is actually required**,
   and be explicit about what can and can't be automated. Consumer
   cloud-connected devices (Liebherr SmartDevice, Bosch Home Connect)
   typically need the owner's own account login or a developer-portal
   API registration — steps only the account owner can complete, not
   something to script around.
3. **Add the ontology entity first**, even before the integration is
   configured — `migration_status: planned`, with `notes:` stating
   plainly what's built vs. not and what's blocking it. This project's
   ontology entities for unconfigured appliances (see
   `docs/ontology.yaml`'s `smart_appliance_*` entities) are the template:
   documented as real, findable entities from day one, not silently
   absent until someone gets around to wiring them up.
4. **Verify against the real, installed source or live API response**,
   not generic vendor documentation — config schemas, label sets, and
   default behaviors drift between versions. Every device-integration
   decision in this project's history that assumed a generic default
   instead of checking the real installed version eventually turned out
   wrong in some detail (see `MAINTENANCE.md`'s Known Issues log for
   concrete examples).
5. **Flip `migration_status` to `complete` only after a live, real-device
   test** — not after the config merely validates or the container starts
   cleanly.

### Third-party cloud device with no native HA integration — the HACS path

Some devices (this instance's Kidde CO/air-quality alarm, confirmed
2026-08-21) have no integration built into Home Assistant core at all, only
a community-maintained one distributed through HACS. This is a different,
longer path than step 1-5 above — call it out early rather than discovering
the extra steps mid-setup:

1. **Check HACS itself is installed first** — `docker exec homeassistant
   find /config/custom_components -maxdepth 1` on a fresh instance will
   come back empty. If so, bootstrap it before anything else: `docker exec
   homeassistant bash -c "cd /config && wget -O - https://get.hacs.xyz |
   bash -"`, then restart HA.
2. **HACS itself needs a one-time GitHub device-code authorization** —
   Settings → Devices & Services → Add Integration → "HACS" shows a URL
   and a short code; the account owner opens the URL and enters the code
   in their own browser. Any GitHub account works, including a throwaway
   one — this is purely how HACS avoids GitHub's anonymous API rate
   limits, not a real permission grant to your instance. Not something an
   agent session can complete headlessly.
3. **Pick the integration by actual maintenance activity, not just star
   count** — for Kidde, `gh repo view <owner>/<repo> --json pushedAt,
   stargazerCount` showed one candidate pushed 4 days prior vs. another
   stale for ~7 months; the more-starred one was the *older*, less
   actively maintained one. A cloud-API-dependent integration breaks
   silently when the vendor's endpoint changes, so recency of maintenance
   matters more than popularity here. Confirm your exact device model is
   listed as explicitly verified/supported in the README before
   installing, not just "should probably work."
4. **Install through HACS's own UI** (search → Download), restart HA
   again, then **Add Integration** for the new component by name — this
   is where the device owner's actual account login for that cloud
   service happens, through HA's own config flow UI. Same rule as every
   other credential in this project: not something an agent session
   enters on the user's behalf, regardless of convenience.
5. **Gather that account's credentials at the same point you gather every
   other setup-time account** (§3 above) — don't wait for someone to
   notice a device is missing and treat it as a one-off surprise. If you
   already know at fork-time which cloud-connected devices exist (Kidde,
   Liebherr, Bosch, Ring, etc.), list their accounts alongside GitHub/
   Google/domain/GPS in your own setup checklist before you start, so
   HACS's existence and the account-login step aren't a mid-setup detour.
6. **Check for a dead placeholder before assuming nothing exists.** This
   project's Kidde device already had 3 MQTT-backed entities in HA before
   this integration was installed — an orphaned retained message from an
   earlier, incomplete attempt, frozen at fixed fake values with nothing
   publishing to it anymore. A `mosquitto_sub -t '#' -C <n> -v` sweep (or
   equivalent for your broker) catches this class of "looks configured,
   isn't real" trap; don't assume existing entities are live without
   checking who's actually still publishing to them.
7. **`HA_TOKEN`/`HOME_HA_TOKEN` are per-instance, not per-device.** One
   Long-Lived Access Token (HA UI → profile → Security → Long-Lived
   Access Tokens → Create Token) authorizes this app's read access to
   *everything* in that Home Assistant instance — Kidde, Liebherr, or
   anything else, present or future. It does not need per-integration
   renewal; it's a fixed ~10-year token by design, the deliberate
   non-expiring alternative to short-lived OAuth tokens. If discovery
   (`GET /api/devices/candidates`) is coming back empty or missing devices
   you know are configured in HA, check this token is actually set and
   non-blank in the running `cabin-backend` container before assuming any
   single device's integration is broken — a blank token silently
   suppresses discovery for the *whole* instance, not just one device
   (found live 2026-08-21: this exact thing hid a fully-working Liebherr
   integration for weeks).
8. **If you hand-edit `HA_TOKEN` into `.env` directly for a quick fix,
   also update `vault_ha_token` in `ansible/group_vars/cabin/vault.yml`
   (`ansible-vault edit ... --vault-password-file ~/.ansible_vault_pass`)
   in the same sitting.** `.env` is templated *from* the vault by the
   `secrets` role (see `MAINTENANCE.md`'s Secrets section) — a hand-edit
   that skips the vault works until the next `ansible-playbook --tags
   secrets` run or the monthly automated `rotate-secrets.yml`, at which
   point it's silently overwritten back to blank with no obvious cause.
   Treat a direct `.env` edit as a temporary patch, not the actual fix,
   until the vault matches it.

**Example: Aurora tiles (site-specific binding).** Add the Home Assistant Aurora integration for the
site's location, then check the two entity ids it creates. The shipped tiles bind this reference
instance's ids at the `cabin` site (`auroraTile.js`, and `EXPOSED_BINARY_VALUES` in
`HomeAssistantDiscoveryService`). A different instance, location name or second site gets no aurora
tile until its own ids are added in both places. The alert threshold is set in Home Assistant.

## 7. Security & credential handling posture

Worth being explicit about, since this differs meaningfully by surface:

- **Public surfaces** (`hub`/`cabin`/`api` subdomains): the actual
  product. Notes/chores/profiles/camera-media write endpoints are gated
  by a real server-side check (Google OAuth token validated against
  Google's own tokeninfo endpoint on every request) — not merely hidden
  client-side. Anyone with a valid Google account and a token can write;
  this is a deliberate "same trust as a fridge note" model, not a gap —
  see `docs/ontology.yaml` for the reasoning if you need a stricter model
  for your own instance.
- **Admin/reconfiguration surfaces** (Home Assistant, Node-RED, Frigate's
  own admin UI, Zigbee2MQTT, Grafana): Tailscale-only, never exposed
  through the public tunnel. This is the actual security boundary in this
  architecture — not the product surface itself.
- **Secrets**: Ansible Vault-managed, encrypted at rest, safe to commit.
  The vault password itself is the one secret that must live outside the
  repo, generated fresh per instance — never reuse a forked instance's
  vault password. See `MAINTENANCE.md`'s Secrets section for the actual
  rotation mechanics.
- **Never diff or log a secret by its raw value**, in any tooling,
  including AI-assisted sessions working on this repo — compare by
  presence/hash. This project had a real, if brief, incident where a
  password appeared in a session transcript this way.
- **Correction, 2026-08-24 — network isolation alone is not the boundary
  it reads like above.** "Tailscale-only" describes where Node-RED is
  *reachable from*, not what protects it once reached — live diagnostics
  on the M920q found `adminAuth`/`httpNodeAuth` both unset, meaning any
  device already on the Tailscale network (which, per this instance's
  own setup, includes ordinary family devices, not just the operator's)
  gets full, unauthenticated, editable access to Node-RED's real
  automation flows. A new instance should enable both — see
  `ansible/playbooks/enable-nodered-auth.yml` and its matching
  `MAINTENANCE.md` entry — as a normal part of setup, not an optional
  hardening step. Home Assistant, Frigate, Zigbee2MQTT, and Grafana were
  not re-audited this same way this session; don't assume they're fine
  just because they weren't the ones reported broken.

## 8. Tech ID Service — choosing a scanning tier

See `ROADMAP.md`'s "Tech ID Service — Provider Model" for the full
design; this section is only the practical setup choice for a new
instance. The findings API (`POST`/`GET`/`PATCH
/api/tech-id/findings`) ships with every instance regardless of which
option below you pick — it's the one piece that isn't optional.

**Step 1 — decide who does the scanning.** Three options, not mutually
exclusive (an instance can run more than one provider concurrently; the
API doesn't distinguish):

1. **Use the free reference routine** — a scheduled Claude Code cloud
   routine (or any equivalent scheduled job) that runs against your own
   repo/ontology on a recurring cron and POSTs findings to your own
   instance. This is what the original instance runs. No extra cost
   beyond whatever AI usage the routine itself consumes.
2. **Pay the platform operator for a higher tier** — if you'd rather not
   run your own scanning job, ask about an operator-run scanning
   service pointed at your instance's `/api/tech-id/findings`. This is
   a commercial relationship between you and whoever operates that
   tier, not something this template configures for you.
3. **Bring your own AI/research pipeline** — point any script, agent, or
   vendor research API you already pay for at your own instance's
   endpoint instead. Cheaper, volume-priced models work fine here — the
   findings contract (`entityId`, `provider`, `findingType`, `summary`,
   `confidence`, `sources[]`) doesn't care which model produced a
   finding, only that it's shaped correctly.

**Step 2 — set the shared secret.** In `group_vars/cabin/vars.yml` (or
your instance's equivalent vault-backed vars file), set
`tech_id_api_key` and reference it from `.env` as `TECH_ID_API_KEY`
(mirrors the existing `POSTGRES_PASSWORD`/`HA_TOKEN` pattern — see
`ansible/README.md`'s Secrets section). Leaving it unset is a valid
choice: submission returns `503` and the instance simply never receives
automated findings, which is fine if you don't want this capability at
all yet.

**Step 3 — configure the scheduled kickoff.** This is a *time-based*
trigger, not a git-driven one — it should fire on a cron schedule
regardless of whether anything changed in the repo that day. If using
the reference routine, this means setting up a `RemoteTrigger` cloud
routine (or your CI provider's own scheduled-pipeline feature) with:
your repo URL, a cron expression (the original instance uses monthly:
`0 8 1 * *`, UTC), and a prompt that has the routine research your
cataloged ontology entities and `POST` results — with the
`X-Tech-Id-Api-Key` header — to `https://<your-api-domain>/api/tech-id/findings`
rather than (or in addition to) opening a PR directly against
`ontology.yaml`. **Requires granting your CI/scheduling provider's app
access to your fork** — for a GitHub-App-based scheduler this is a
one-time step in that provider's own settings, scoped to your specific
repo/org, distinct from any other GitHub App permission.

**Step 4 — adjudicate.** Findings land in the `new` state and don't
change anything on their own. A signed-in human reviews them (`PATCH
/api/tech-id/findings/{id}`, `status: reviewed | actioned | dismissed`)
and, for anything actually worth keeping, updates the corresponding
entity's `discovery:` fields in `docs/ontology.yaml` by hand — this
reconciliation step is intentionally manual today (see `ROADMAP.md`
Phase 4's open items).

## 9. What this guide deliberately doesn't cover

Family-specific product configuration (parenting schedule, chores,
rewards, holidays) — that's all done through the running app itself once
it's up, not through code or `.env`. This guide is only about getting an
*independent instance* running; day-to-day family configuration is the
whole point of the app's own Settings/Dashboard, not something to hardcode
per-fork. For that, see [`USER_GUIDE.md`](USER_GUIDE.md).

## 10. Monitoring & cross-container health

Three layers answer different questions and should remain separate:

1. **Docker healthchecks** answer whether one running container can perform
   its own minimum useful operation. Docker exposes the result through
   `docker compose ps` and can use it for dependency/startup decisions.
2. **Uptime Kuma** answers whether one service can reach and observe another
   continuously, and pages a person when that path fails.
3. **The cross-container CI smoke test** answers whether a proposed compose
   or integration change breaks a real message path before it reaches a hub.
   That workflow is a separate deployment-gate phase; a green Docker or Kuma
   result does not replace it.

### Docker healthchecks shipped with the M920q stack

The six checks below are already part of the tracked compose definitions. A
fresh instance should show each service as `(healthy)` in `docker compose ps`
after its `start_period`; `running` without `(healthy)` is not equivalent.

| Service | Probe | What a passing result proves |
|---|---|---|
| `mosquitto` | Subscribe once to `$SYS/broker/uptime` with `mosquitto_sub` | The broker is processing an MQTT subscription and delivering its own live system message, not merely holding TCP port 1883 open. Compose uses `$$SYS` so Compose passes a literal `$SYS` topic to the container instead of treating `$SYS` as interpolation. |
| `zigbee2mqtt` | `wget` the service UI at `http://localhost:8080/` | The Zigbee2MQTT application has started far enough to answer HTTP inside its container. Coordinator/device-path coverage belongs in the cross-container smoke test and live monitoring; this check does not claim that every Zigbee device is reachable. |
| `cabin-postgres` | `pg_isready -U cabin -d cabin` | PostgreSQL is accepting connections for the configured application database/user. This is deeper than a port-open check, but it is not a query-level durability test. |
| `cabin-kafka` | `kafka-broker-api-versions --bootstrap-server localhost:9092` | A Kafka client can complete broker protocol negotiation. A listening socket alone would not pass. |
| `cabin-backend` | GET `/actuator/health`, require `"status":"UP"` | Spring Boot is serving its application health endpoint and its registered health contributors report UP. The body assertion prevents an arbitrary HTTP response from counting as healthy. |
| `cabin-discovery` | Python `urllib` GET `/health`, require HTTP 200 | The actual FastAPI process can route and answer a request. Its `python:3.12-slim` image intentionally has no curl/wget, so the probe uses its existing standard-library runtime rather than adding a package solely for healthchecking. The endpoint is process health, not a claim that an optional external discovery provider is reachable. |

The production services (`mosquitto`, `zigbee2mqtt`) live in
`cabin-orchestration-platform/infra/production-stack/docker-compose.yml`.
Postgres and Kafka are defined in `infra/docker-compose.yml`; the M920q
backend and discovery checks are in `infra/docker-compose.m920q.yml`. Read the
base and overlay together when evaluating the deployed stack.

Useful first checks on a replica are:

```bash
docker compose -f docker-compose.yml -f docker-compose.m920q.yml config
docker compose -f docker-compose.yml -f docker-compose.m920q.yml ps
docker inspect --format '{{json .State.Health}}' <container-name>
```

Do not disable a failing check just to make the table green. Inspect its
recorded health output and the service log, fix the failed function, then
confirm the check recovers.

### Frigate environment substitution is prefix-restricted

Frigate does not expand every container environment variable referenced as
`{VAR}` in `config.yml`. Its config loader only makes variables prefixed
`FRIGATE_` available for that substitution. Keep the two-layer mapping:

```yaml
# docker-compose.yml
environment:
  FRIGATE_RTSP_PASSWORD: "${CAMERA_PASSWORD}"

# frigate/config.yml
path: rtsp://admin:{FRIGATE_RTSP_PASSWORD}@camera/...
```

`${CAMERA_PASSWORD}` is Compose interpolation from the host-only `.env`;
`{FRIGATE_RTSP_PASSWORD}` is Frigate's later in-container substitution. A
plain `{CAMERA_PASSWORD}` placeholder can leave Frigate crash-looping even
when the original secret is present and correct. Never print or diff the raw
secret while diagnosing this; compare presence or length only.

### Uptime Kuma monitor set

The reusable target set is:

- MQTT `$SYS/broker/uptime` on `mosquitto:1883`;
- Zigbee2MQTT HTTP on `http://zigbee2mqtt:8080/`;
- cabin-backend `http://cabin-backend:8090/actuator/health`;
- cabin-discovery `http://<hub-lan-ip>:8091/health` (the discovery container
  deliberately does not join the production stack's `cabin_default` network,
  so Kuma reaches its published host port rather than container DNS);
- MQTT `cabin/camera/available` on `mosquitto:1883`, expected payload
  `online` — this is the direct regression monitor for Frigate being up but
  disconnected from MQTT; and
- the existing Frigate `driveway` `camera_fps > 0` JSON-query monitor, which
  catches a camera bridge that remains running but has stopped producing
  frames.

Attach the instance's default ntfy notification to every monitor that should
page; a green/red monitor with no notification route is only a dashboard.
Clear any stale retained `frigate/available` message once during migration so
the old topic cannot be mistaken for the current `cabin/camera/available`
contract.

#### Kuma config-as-code decision — POC passed, production approval pending

[Uptime Kuma 2.x removed JSON backup/restore](https://github.com/louislam/uptime-kuma/wiki/Migration-From-v1-To-v2).
Its supported backup is the whole `/app/data` directory, and monitor writes use
an internal, version-unstable Socket.IO API after admin authentication.
Therefore `uptime-kuma-monitors.json` must **not** be described as a Kuma 2.x
export or as something the UI can import. A Kuma API key cannot replace the
admin login for monitor management.

The disposable proof of concept completed on 2026-08-14 against Uptime Kuma
2.5.0 with pinned community client
[`uptime-kuma-api2==2.5.0`](https://github.com/pbarone/uptime-kuma-api2):

- an MQTT monitor for `cabin/camera/available = online` was created by its
  unique declared name;
- a second reconciliation updated the same monitor ID and left exactly one
  monitor, proving no duplicate was created;
- retained `online` produced a green heartbeat, retained `offline` produced a
  red message-mismatch heartbeat, and restoring `online` returned it to green;
- the test used disposable credentials and tmpfs storage, and the container,
  broker, network, client environment, and credentials were removed afterward;
- no production URL, vault, monitor, notification, broker topic, or
  `/app/data` directory was read or changed.

The proof establishes that an idempotent reconciliation is technically
possible; it does **not** authorize the first production write. Status as of
2026-08-15: item 1 below is done (`vault_uptime_kuma_username` and
`vault_uptime_kuma_password` were added to `group_vars/cabin/vault.yml` in
commit `659d37c`) — this closes only the credential-presence prerequisite.
Items 2-5 remain open and unauthorized:

1. ~~Nate/Claude approve adding `vault_uptime_kuma_username` and
   `vault_uptime_kuma_password` to `group_vars/cabin/vault.yml`, exposed only
   through non-committed resolved Ansible variables. Never log either
   value.~~ Done, `659d37c`.
2. Confirm the live Kuma version and its Tailscale/internal-only URL before
   selecting and pinning the compatible client. The original
   `uptime-kuma-api`/Ansible collection is not a v2-safe substitute for the
   tested `uptime-kuma-api2` continuation.
3. Review a separate repo-owned declarative monitor specification and
   reconciliation task. The task must use `no_log: true`, match by a stable
   declared key, create/update without pruning by default, and fail closed on
   duplicate declared keys or version mismatch.
4. Stop Kuma and take a complete `/app/data` backup immediately before the
   first approved production reconciliation. Do not write SQLite directly.
5. If credentials or the reconciliation implementation are not approved, use
   the documented UI target list above. Manual creation remains the supported
   fallback; this PR does not pretend fresh-instance seeding already exists.

The repository's no-new-Python constraint also remains in force. The POC's
temporary client environment is evidence, not checked-in product code. A
seeder implementation needs its own review rather than silently introducing a
Python maintenance surface through this documentation change.

## 11. Recommended workflows

Nothing in this section is hardcoded engine behavior — every item below is a
normal, user-editable `WorkflowRule` you create yourself through the Rules &
Alerts panel (or leave uncreated, or delete, or reconfigure however you
like). These are recommended starting points for a new instance with a
main-water-shutoff-capable actuator, not something the app enforces or ships
pre-created.

### Freeze-risk shutoff (only if you have a main water valve actuator)

If your instance can command a main water shutoff valve (this instance's
`main_water_valve`), consider a second workflow alongside your water-leak
one, triggered by "Freeze risk detected" instead of "Water leak detected,"
with the same two actions (notify, then shut off the valve) — but with reset
mode set to **"Stays fired until someone clears it manually"** (`MANUAL_ONLY`),
not the leak workflow's `AUTO_ON_CLEAR`.

**Why the reset mode differs:** a water leak clearing (the sensor stops
reporting wet) is a reasonable signal that the immediate cause resolved —
auto-clearing that execution's bookkeeping is safe. A freeze-risk reading
clearing (temperature rises back above the threshold) is *not* an equivalent
signal that pipes are safe — a pipe may have already burst before the
temperature recovered, or may re-freeze later the same night. Auto-clearing
a freeze-triggered execution risks a person never learning it fired at all if
they don't happen to check right after. `MANUAL_ONLY` forces an explicit
human look before the alert goes away.

Note either way: this workflow reset mode only affects the *execution
record's* bookkeeping (whether it shows as "active" until someone taps
Clear) — it never controls whether the valve itself reopens. Reopening a
shut-off main valve is always its own separate, human-only `MANUAL`-trigger
workflow (e.g. this instance's "Reopen valve"), on both the leak and freeze
paths alike. If a workflow of this shape doesn't already exist and is
activated on your instance, freeze risk does **not** currently trigger
anything automatically — check the Rules & Alerts panel rather than
assuming.
