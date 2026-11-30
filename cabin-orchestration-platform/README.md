# Cabin Orchestration Platform

**ImpressiveLLC / FaceoftheCabin**

A unified smart-home control surface for two physical locations — the Smrekar family cabin and home — managed from a single React UI backed by a Spring Boot hub on each site.

![Spring Boot 3.3.5](https://img.shields.io/badge/Spring%20Boot-3.3.5-6db33f?style=flat-square)
![Java 21](https://img.shields.io/badge/Java-21-007396?style=flat-square)
![React + Vite](https://img.shields.io/badge/React%20%2B%20Vite-18-61dafb?style=flat-square)

---

## Purpose

Replace fragmented per-device apps (Home Assistant, Zigbee2MQTT, Grafana, Node-RED) with a single opinionated surface. The operator should be able to see every device at both locations, understand their state, apply presence-aware alert rules, and control or configure anything — from one tab.

---

## Locations

| Hub | Site | Hardware |
|-----|------|----------|
| `cabin-hub` | Cumberland Cabin | Lenovo ThinkCentre M920q · Ubuntu 24.04 · Aeotec Z-Stick 10 Pro |
| Home | Primary residence | A collector, not a second stack (D23): an Android phone running Termux with Zigbee2MQTT and a network-scan agent, reporting to `cabin-hub` over MQTT and Tailscale. No `home-hub` host exists |

`cabin-hub` is reachable from anywhere via **Tailscale MagicDNS**; it serves Home's data too.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                  React UI  (Vite, port 5175)                 │
│  Nav Rail · Toolbar · 5 Panels · Theme System · Drag-Order  │
└───────────────────┬─────────────────────────┬───────────────┘
                    │ REST /api/*              │ WebSocket
┌───────────────────▼─────────────────────────▼───────────────┐
│         Spring Boot 3.3.5 Backend  (port 8080)               │
│  DeviceRegistry · PresenceService · DeviceDisplayConfig      │
│  AutomationRuleService · DeviceHealthMonitor                 │
│  Zigbee2MqttAdapter  ·  HomeAssistantAdapter                 │
└──┬────────────┬─────────────┬────────────┬──────────────────┘
   │ MQTT       │ JDBC        │ Kafka      │ HA REST API
Mosquitto     TimescaleDB   KRaft        cabin-hub:8123
(port 1883)   (Postgres)    (port 9092)  (the only Home Assistant)
   │
Zigbee2MQTT ──▶ Aeotec Z-Stick 10 Pro ──▶ Zigbee devices

Also in Docker stack: Grafana (3000) · Node-RED (1880) · Frigate (5000)
One stack on cabin-hub; Home reports to it as a collector over Tailscale (D23)
```

**Why one head and a collector at Home (D23)?** The M920q at the cabin runs the whole stack and serves both locations; Home runs only a Zigbee2MQTT instance (its own `home_z2m` base topic) and a scan agent. Cabin-side logic survives internet outages. The UI routes API calls to the selected location; the backend's Home Assistant adapter still routes by `DeviceDescriptor.location()`, but there is no Home Assistant at Home to route to today.

---

## Features

### Device Registry & Protocol Adapters

Central `DeviceRegistry` holds `DeviceDescriptor` (static config) and `DeviceStatus` (runtime state) for all devices across both locations. Protocol adapters implement a `ProtocolAdapter` interface:

- **Zigbee2MqttAdapter** — subscribes to `zigbee2mqtt/#`, auto-discovers devices from `bridge/devices`, infers capabilities by recursively walking the `exposes[]` schema (handles composite features like THIRDREALITY Drip Detect). Any device registered by Z2M is auto-registered with a `z2m-` prefix.
- **HomeAssistantAdapter**: uses the HA REST API on `cabin-hub`; it can route by device location, but there is no Home Assistant at Home (D23).

21 devices are seeded as defaults.

### Device Health Monitor

`@Scheduled` task runs every 60 s. Stale thresholds are adapter-type-aware: Zigbee (10 min), cameras (5 min), HA devices (15 min), others (30 min). On stale detection, status flips to `OFFLINE` and `staleSince` is written to attributes. Reconnect logging uses exponential backoff. `GET /api/system/health` returns aggregate counts (online / offline / alarm / unknown), Zigbee bridge state, and a stale device list.

### Presence Profiles

System-wide occupancy status with four states: `AT_HOME`, `AT_CABIN`, `AWAY`, `BOTH_OCCUPIED`. Persisted to a single-row Postgres table via `PresenceService` (created on boot). Exposed via `GET/PUT /api/presence`. The UI toolbar shows a **MapPin dropdown** that reads and writes the active profile optimistically. All automation rules and display configs are evaluated against the active profile at runtime.

**Why profiles over schedules?** Rule context is "where is the family right now" rather than "what time is it". A single profile enum drives both alert severity overrides (display config) and automation rule behavior — this models actual household intent more directly than cron-style schedules.

### Device Display Config

Per-device overrides keyed by `(deviceId, location, presenceProfile)`:
- Custom display name
- `stateLabelMap` — e.g. `ONLINE → "Unlocked"`
- Severity override (`OK / WARN / ALERT`)

Stored in `device_display_config` Postgres table (JSON for label map, varchar for override). API: `GET/PATCH/DELETE /api/devices/{id}/display-config?profile=` and bulk `GET /api/devices/display-config?profile=` used by the UI at paint time. The same device renders differently depending on which profile is active.

### Presence-Aware Automation Rules

`AutomationRuleService` runs Java-side safety rules in parallel with Node-RED, so critical alerts survive a Node-RED outage. Built-in rules:

- Water pressure low/high (PSI thresholds configurable via `application.yml`)
- Freeze risk (< 38°F)
- Smoke alarm escalation
- **Presence-aware lock checks** — a lock unlocked while `AT_CABIN` or `AWAY` triggers `LOCK_UNLOCKED_WHILE_AWAY`; same event while `AT_HOME` is silently logged
- Motion events escalate to WARN when profile indicates the home should be empty

Complex automation logic stays in Node-RED flows; Java handles only safety-critical rules.

### Device Manager Panel (L1→L2→L3)

Four-view L1 nav:

- **See** — device list with health bar and detail pane
- **Change** — edit name and enabled state
- **Add** — Zigbee pairing flow with 254-second countdown + poll for new `z2m-` devices, or manual registration form
- **Remove** — confirmation flow with device preview

In **Reorder mode**, device rows become draggable (HTML5 DnD) with grip handles; ALARM/CRITICAL devices auto-pin to position 0 with a lock icon.

### Monitoring Panel (L1→L2→L3)

Same four-view structure. **See** renders KPI tiles in a CSS auto-fill grid with live MQTT WebSocket feed and embedded Grafana iframe; tiles apply the active profile's display config. **Change/Add** surfaces a `DisplayConfigForm` per device — custom name, severity override dropdown, and a state-label key→value editor. **Remove** lists all configs for the active profile with one-click delete.

In **Reorder mode** (the header button; off by default, and turned off by Done, another view or location tab, leaving the panel or a failed save) tiles are dragged directly in the grid with a mouse, finger or pen (`monitoringDrag.js`). With saved Monitoring preferences on, a drop by a signed-in account that can write saves the order for everyone; otherwise it stays in this browser (`order.monitoring.screen.{location}`, or `order.monitoring.{location}` when preferences are off or unavailable). ALARM/CRITICAL tiles stay first. The **Monitoring visibility and order** editor offers the same ordering with buttons.

### Nav Rail Alert System

Per-panel opt-in state machine persisted to localStorage (`cabin-alert-cfg`):

| State | Condition | Visual |
|-------|-----------|--------|
| `unconfigured` | Never enabled | No badge; Enable button shown inside panel |
| `watching` | Enabled, no issue | No badge |
| `warn` | Issue < 20 min | Orange dot on nav icon |
| `critical` | Issue ≥ 20 min | Pulsing red AlertTriangle; red left border on nav item |

Polling every 30 s via `/api/system/health`. Reset returns to `unconfigured` — nothing alerts until re-enabled.

**Why a 20-minute threshold?** Eliminates transient offline states (router reboots, Z2M restarts) from creating alert fatigue.

### Theme System

11 synchronized presets via `ThemeProvider` and Family Hub:

| Preset | Character |
|--------|-----------|
| **Modern** | GitHub-dark inspired |
| **LCARS** | Star Trek orange |
| **Monolith** | Near-black minimal |
| **Bluefin-mono** | Navy monochrome |
| **Mad Science** | Neon green / UV purple on near-black |
| **Deep Space** | HAL-inspired matte black / data cyan |
| **80s Neon** | Magenta / cyan / yellow |
| **Pac-Man** | Arcade black / yellow / blue / red |
| **Asteroid City** | Turquoise sky / bleached sand / terracotta signage |

Themes stamp CSS custom properties on `:root` and a `data-theme` attribute on `<html>`. Theme-aware control tokens carry every preset into dropdowns, banners, header actions, and buttons. Presets that need web fonts load them dynamically; Asteroid City uses the supplied system Impact/Georgia stacks.

### Drag-and-Drop Card Reorder

Monitoring tiles use pointer events instead (see the Monitoring panel above). The panels below use the `useDraggableOrder(storageKey, items, isAlarm)` hook:
- Merges unknown new devices to the tail of saved order
- Auto-pins ALARM/CRITICAL to position 0 (settles after drop, not mid-gesture)
- Reorder mode toggle in panel header; exits on L1 tab change
- HTML5 DnD with `onDragStart/Over/Drop/End` — no library dependency
- Folded-corner `::after` triangle (accent color, bottom-right) appears on every card in reorder mode
- Dashed outline marks the active drop target

**Why not native DnD on Monitoring?** HTML5 drag events do not fire from touch, so tiles could not be moved on a phone.

---

## Stack

| Layer | Technology | Rationale |
|-------|-----------|-----------|
| Backend runtime | Spring Boot 3.3.5 · Java 21 | Mature ecosystem, virtual threads available, strong MQTT + JDBC + scheduling support |
| Persistence | Spring Data JDBC · TimescaleDB (Postgres) | JDBC over JPA — simpler for a small schema with no lazy-loading needs. TimescaleDB for time-series without a separate TSDB |
| Messaging | Eclipse Paho MQTT · Kafka (KRaft) | MQTT for device state (low-latency, Z2M native). Kafka for event streaming; KRaft removes ZooKeeper dependency |
| UI runtime | React · Vite · No TypeScript | Fast HMR; no TS overhead for a single-developer project. lucide-react for icons |
| Automation | Node-RED (flows) + Java rules | Node-RED for complex visual rules. Java for safety-critical rules that must survive Node-RED downtime |
| Video | Frigate NVR · RTSP | Local ML object detection; no cloud dependency |
| Monitoring | Grafana | Embedded iframe in Monitoring panel; TimescaleDB as data source |
| Network | Tailscale MagicDNS | Zero-config mesh VPN; `cabin-hub` resolves from anywhere without port-forwarding, and Home reports to it over Tailscale |
| Deployment | Docker Compose (6 services on the cabin hub) | Single `docker compose up` to start the full stack |

**Why no TypeScript, no ORM?** One-developer project. Spring Data JDBC with `JdbcTemplate` keeps the persistence layer transparent. Tables are created with `CREATE TABLE IF NOT EXISTS` in `@PostConstruct` — no migration tooling required at current schema size.

---

## Current Status

Active local development. Full Docker stack runs on the cabin-hub dev machine; Spring Boot backend and Vite UI are started manually in dev mode.

| Component | State |
|-----------|-------|
| Backend `:8080` | Running |
| UI `:5175` (Vite) | Running |
| TimescaleDB `:5432` | Running |
| MQTT `:1883` | Running |
| Kafka | Not running in dev (producer warns, non-fatal) |
| Frigate | Config pending |
| Home collector | Termux Zigbee2MQTT and scan agent (see docs/MAINTENANCE.md, "Home Location") |

---

## Backlog (implied next steps)

- Notification service (email/SMS from `AutomationRuleService` alert events)
- `GET/PATCH /api/preferences/card-order` for multi-device order sync
- Node-RED rule CRUD API (unlocks Rules panel reorder)
- Home collector: more devices and its presence signal (no separate home-hub stack, D23)
- Production Docker Compose with env-var secrets management

---

*Smrekar family · ImpressiveLLC · July 2026*
