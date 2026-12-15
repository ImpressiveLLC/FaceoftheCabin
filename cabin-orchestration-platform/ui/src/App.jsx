import CameraEventWorkspace from "./CameraEventWorkspace.jsx";
import UnicornPongEntry from "./UnicornPongEntry.jsx";
import { CameraEventsDesignPreview } from "./CameraEventsDesignPreview.jsx";
import { cameraDisplayName, cameraEventLabel } from "./cameraEventPresentation";
import { electricalMonitoringDevices, electricalValue, monitoringDeviceTarget, valueSegments } from "./electricalMonitoring";
import { HaProductLookup } from "./HaProductLookup";
import CheckinIntervalField from "./CheckinIntervalField.jsx";
import { useBandCues } from "./bandCues";
import { readingVerdicts } from "./readingScale";
import ReadingVerdict from "./ReadingVerdict.jsx";
import "./releaseIdentity";
import { collapseDuplicateZigbeeServices, duplicateOfZigbeeParent } from "./zigbeeServices";
import { applyMonitoringPreferences, isMonitoringAlarm, useMonitoringPreferences } from "./monitoringPreferences";
import { moveId, orderByIds, useTileDrag } from "./monitoringDrag";
import { MonitoringPreferenceEditor, monitoringBaseCards, monitoringWriteReason, reorderedMonitoringCards,
  writeMonitoringPreferences } from "./MonitoringPreferenceEditor";
import { ExpandableList, COLLAPSED_LIMIT } from "./ExpandableList";
import { DEVICE_KIND_OPTIONS, batteryLevel, makeKindOf } from "./deviceKinds";
import { BatteryMaintenanceCard } from "./BatteryMaintenanceCard";
import { kiddeSourceCues } from "./kiddeSourceReport";
import { isAuroraPercentDevice, auroraPercentText, AURORA_FRESHNESS_NOTE,
  isAuroraAlertDevice, auroraAlertText } from "./auroraTile";
import { buildDeviceIndex, matchesDeviceQuery, parseDeviceQuery } from "./deviceSearch";
/**
 * Cabin Orchestration Platform — Shell UI
 *
 * Docked/expandable panels:
 *   FAMILY_HUB     — "My Places" location-card grid (Cabin/Home at a glance)
 *   FAMILY_CONFIG  — Instance config: Google account, notification preferences, platform/remote access
 *   DEVICE_MANAGER — Add / edit / remove / activate devices (drag-reorder)
 *   MONITORING     — Live WebSocket telemetry tiles + Grafana embed
 *   RULES_ENGINE   — Node-RED embed + rule CRUD + Kafka topic browser
 *   CAMERA_EVENTS  — Authenticated camera snapshots/clips/live view
 *   OPPORTUNITY_MAP — Tech ID Service findings as actionable, ontology-
 *                     linked "Opportunities" (See/Think/Act)
 *
 * Location switcher: Cabin | Home | Both
 * Both hubs are reachable via Tailscale (cabin-hub / home-hub).
 * Env vars VITE_CABIN_* and VITE_HOME_* override defaults for local dev.
 */

import React, { useEffect, useLayoutEffect, useState, useRef, useCallback, useMemo, createContext, useContext, forwardRef } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider, ThemeSwitcher, useTheme } from "./ThemeProvider.jsx";
import {
  Home, Settings, Cpu, Activity, Zap,
  ChevronDown, ChevronUp, ChevronRight, Wifi, WifiOff,
  Droplets, Thermometer, Camera, ShieldAlert, Lock, Unlock,
  RefreshCw, Plus, Trash2, ToggleLeft, ToggleRight,
  AlertTriangle, CheckCircle, Circle, ArrowLeft,
  Eye, Edit2, UserPlus, Minus, ExternalLink,
  Radio, Clock, Battery, MapPin, GripVertical, BarChart2,
  Lightbulb, ThumbsUp, ThumbsDown, ShoppingCart, Wrench, Send, Search, Bell, Pencil,
  Wind, MessageCircle, Link2, Info, Cloud, CloudSun, DoorOpen, DoorClosed, Download, Power, Car
} from "lucide-react";
import "./styles.css";
import KioskControls from "./KioskControls.jsx";
import { RoofSpecPage } from "./RoofSpecPage.jsx";
import { formatAttribute, formatReading, readingNumber, readingText, READING_PRECISION } from "./readingFormat";

// ─── Temperature unit ──────────────────────────────────────────────────────
function useTempUnit() {
  const [unit, setUnit] = useState(() => localStorage.getItem("tempUnit") || "F");
  const toggle = () => setUnit(u => { const n = u === "F" ? "C" : "F"; localStorage.setItem("tempUnit", n); return n; });
  return [unit, toggle];
}
function fmtTemp(celsius, unit) {
  const c = readingNumber(celsius);
  if (c === null) return "—";
  return readingText("temperature", unit === "F" ? c * 9/5 + 32 : c, `°${unit}`);
}

// ─── Location config ───────────────────────────────────────────────────────
// Both hubs exposed via Tailscale MagicDNS. Override per-hub with env vars
// (e.g. VITE_CABIN_API_BASE=http://localhost:8080 for local dev on cabin-hub).
// Capture credential destinations before server location records can mutate LOCATIONS.
const BUILD_API_BASES = Object.freeze({
  cabin: import.meta.env.VITE_CABIN_API_BASE || "http://cabin-hub:8090",
  home: import.meta.env.VITE_HOME_API_BASE || "http://home-hub:8080",
});
const PAGE_ORIGIN = window.location.origin;
const TRUSTED_API_ORIGINS = Object.freeze([...new Set([PAGE_ORIGIN,
  ...Object.values(BUILD_API_BASES).flatMap(base => {
    try { return [new URL(base, PAGE_ORIGIN).origin]; } catch { return []; }
  }),
])]);

export function isTrustedApiUrl(value) {
  try {
    const raw = typeof value === "string" || value instanceof URL ? String(value) : value?.url;
    if (typeof raw !== "string" || !raw.trim()) return false;
    const url = new URL(raw, PAGE_ORIGIN);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
      && TRUSTED_API_ORIGINS.includes(url.origin);
  } catch { return false; }
}

function trustedApiFetch(url, options) {
  if (!isTrustedApiUrl(url)) return Promise.reject(new Error("Untrusted API origin"));
  // Do not let a trusted endpoint redirect a credential-bearing request elsewhere.
  return fetch(url, { ...options, redirect: "error" });
}

const LOCATIONS = {
  cabin: {
    id: "cabin",
    label: "Cabin",
    apiBase:       BUILD_API_BASES.cabin,
    wsBase:        import.meta.env.VITE_CABIN_WS_BASE        || "ws://cabin-hub:9001",
    grafanaUrl:    import.meta.env.VITE_CABIN_GRAFANA_URL    || "http://cabin-hub:3002",
    noderedUrl:    import.meta.env.VITE_CABIN_NODERED_URL    || "http://cabin-hub:1880",
    haUrl:         import.meta.env.VITE_CABIN_HA_URL         || "http://cabin-hub:8123",
    frigateUrl:    import.meta.env.VITE_CABIN_FRIGATE_URL    || "http://cabin-hub:5000",
    z2mUrl:        import.meta.env.VITE_CABIN_Z2M_URL        || "http://cabin-hub:8080",
    familyHubUrl:  import.meta.env.VITE_CABIN_FAMILY_HUB_URL || null,
  },
  home: {
    id: "home",
    label: "Home",
    apiBase:       BUILD_API_BASES.home,
    wsBase:        import.meta.env.VITE_HOME_WS_BASE        || "ws://home-hub:9001",
    grafanaUrl:    import.meta.env.VITE_HOME_GRAFANA_URL    || "http://home-hub:3000",
    noderedUrl:    import.meta.env.VITE_HOME_NODERED_URL    || "http://home-hub:1880",
    haUrl:         import.meta.env.VITE_HOME_HA_URL         || "http://home-hub:8123",
    frigateUrl:    import.meta.env.VITE_HOME_FRIGATE_URL    || "http://home-hub:5000",
    familyHubUrl:  import.meta.env.VITE_HOME_FAMILY_HUB_URL || null,
  },
};

// A location whose apiBase is still the undeployed-placeholder value
// (`{id}-hub:<port>`, a Docker-internal hostname no real browser can
// resolve) has never had its VITE_*_API_BASE build arg set -- i.e. it
// isn't live yet, same signal docker-compose.m920q.yml's build args
// encode. Used so an undeployed location's always-failing fetch doesn't
// drag down the "API offline" badge for a location that IS actually up
// (found 2026-08-07: viewing "Home" or "Both" before home-hub existed
// permanently flipped the badge red regardless of cabin's real health).
export function isLocationDeployed(loc) {
  return !!loc?.apiBase && !new RegExp(`^https?://${loc.id}-hub:`).test(loc.apiBase);
}

// Real Grafana dashboard UIDs that actually exist, by location -- see the
// MonitoringPanel Grafana embed's own comment for why this replaced a
// hardcoded `${location}-overview` UID that was never real. Only "cabin"
// has one today (the Frigate monitoring dashboard, Phase 7 §1a); a
// per-location, ontology-driven dashboard is still open work.
const GRAFANA_DASHBOARD_UID = {
  cabin: "aezbolgn22qdce",
};
// ─── Panel definitions ─────────────────────────────────────────────────────
// ─── Google Sign-In — cabin-ui's OWN standalone flow ───────────────────────
// Deliberately separate from Family Hub's sign-in (a different app, a
// different session) even though it reuses the same Web-application OAuth
// client (VITE_CABIN_GOOGLE_CLIENT_ID, same underlying Google Cloud client
// as family-hub's GOOGLE_CLIENT_ID — needs cabin.unicornpingpong.com added
// as an authorized JS origin on that client). Gates UI visibility only —
// /api/events itself stays unauthenticated server-side, same precedent as
// /api/devices; this is a client-side "who's looking" gate, not a second
// auth layer on the API.
//
// Found 2026-08-03 (external review): a stored token was reused across
// page loads with no expiry tracking, so a genuinely expired token still
// rendered as "signed in" (email shown, "Sign out" button present) while
// every authenticated request silently 401'd and callers converted that
// into an empty array/list — camera controls just vanished with no
// explanation. Fixed by tracking `expires_in`, refusing to resurrect an
// already-expired stored token on load, and centralizing every
// authenticated request through `authedFetch`, which clears the session
// and flips `sessionExpired` the moment any call comes back 401.
function loadStoredGoogleSession() {
  const token = sessionStorage.getItem("cabinAccessToken");
  const email = sessionStorage.getItem("cabinUserEmail");
  const expiresAtRaw = sessionStorage.getItem("cabinTokenExpiresAt");
  const expiresAt = expiresAtRaw ? Number(expiresAtRaw) : null;
  // No tracked expiry (a session stored before this fix shipped) is
  // treated the same as an expired one -- fail closed, not open.
  if (token && (!expiresAt || Date.now() >= expiresAt)) {
    sessionStorage.removeItem("cabinAccessToken");
    sessionStorage.removeItem("cabinUserEmail");
    sessionStorage.removeItem("cabinTokenExpiresAt");
    return { token: null, email: null };
  }
  return { token, email };
}

// 2026-09-04 -- 30-day rolling recognition on top of Google's own ~1-hour
// access token (see backend CabinSession's own doc for the full reasoning:
// this app's kiosk/glanceable use case can't tolerate an interactive
// re-auth popup every hour). Deliberately localStorage, not sessionStorage
// -- the whole point is surviving a tab close/reload, which is exactly
// where the raw Google token (sessionStorage-backed, below) doesn't.
const CABIN_SESSION_TOKEN_KEY = "cabinSessionToken";
const CABIN_SESSION_EXPIRES_KEY = "cabinSessionExpiresAt";
const CABIN_SESSION_EMAIL_KEY = "cabinSessionEmail";

function loadStoredCabinSession() {
  const token = localStorage.getItem(CABIN_SESSION_TOKEN_KEY);
  const expiresAtRaw = localStorage.getItem(CABIN_SESSION_EXPIRES_KEY);
  const email = localStorage.getItem(CABIN_SESSION_EMAIL_KEY);
  const expiresAt = expiresAtRaw ? Number(expiresAtRaw) : null;
  if (token && (!expiresAt || Date.now() >= expiresAt)) {
    localStorage.removeItem(CABIN_SESSION_TOKEN_KEY);
    localStorage.removeItem(CABIN_SESSION_EXPIRES_KEY);
    localStorage.removeItem(CABIN_SESSION_EMAIL_KEY);
    return { token: null, email: null };
  }
  return { token, email };
}

// Tier 2 managed users (WSJF #3, D12) -- a household member/collaborator
// without a Google account, signed in via a one-time emailed magic link
// (see MagicLinkLanding below) rather than Google OAuth. Deliberately a
// SEPARATE credential from CabinSession, never upgraded into one --
// AuthController.issueSession() refuses a ManagedSession-authenticated
// caller specifically because a CabinSession has no concept of
// ManagedUserRole (VIEWER's read-only rule would be lost) or of the managed
// user being deactivated later (CabinSession's own validity check never
// looks up the managed user record again). This app must always send a
// managed user's real token as `Authorization: ManagedSession {token}` so
// every request re-checks both of those server-side, every time.
// Same localStorage-not-sessionStorage reasoning as CabinSession above --
// this should survive a tab close.
const MANAGED_SESSION_TOKEN_KEY = "managedSessionToken";
const MANAGED_SESSION_EXPIRES_KEY = "managedSessionExpiresAt";
const MANAGED_SESSION_EMAIL_KEY = "managedSessionEmail";
const MANAGED_SESSION_ROLE_KEY = "managedSessionRole";

function loadStoredManagedSession() {
  const token = localStorage.getItem(MANAGED_SESSION_TOKEN_KEY);
  const expiresAtRaw = localStorage.getItem(MANAGED_SESSION_EXPIRES_KEY);
  const email = localStorage.getItem(MANAGED_SESSION_EMAIL_KEY);
  const role = localStorage.getItem(MANAGED_SESSION_ROLE_KEY);
  const expiresAt = expiresAtRaw ? Number(expiresAtRaw) : null;
  if (token && (!expiresAt || Date.now() >= expiresAt)) {
    localStorage.removeItem(MANAGED_SESSION_TOKEN_KEY);
    localStorage.removeItem(MANAGED_SESSION_EXPIRES_KEY);
    localStorage.removeItem(MANAGED_SESSION_EMAIL_KEY);
    localStorage.removeItem(MANAGED_SESSION_ROLE_KEY);
    return { token: null, email: null, role: null };
  }
  return { token, email, role };
}

export function useGoogleAuth() {
  const clientId = import.meta.env.VITE_CABIN_GOOGLE_CLIENT_ID || "";
  const [accessToken, setAccessToken] = useState(() => loadStoredGoogleSession().token);
  const [userEmail, setUserEmail] = useState(() =>
    loadStoredGoogleSession().email || loadStoredCabinSession().email || loadStoredManagedSession().email);
  const [cabinSessionToken, setCabinSessionToken] = useState(() => loadStoredCabinSession().token);
  const [managedSession, setManagedSession] = useState(() => loadStoredManagedSession());
  const [sessionExpired, setSessionExpired] = useState(false);
  const tokenClientRef = useRef(null);

  const clearManagedSession = useCallback(() => {
    setManagedSession({ token: null, email: null, role: null });
    localStorage.removeItem(MANAGED_SESSION_TOKEN_KEY);
    localStorage.removeItem(MANAGED_SESSION_EXPIRES_KEY);
    localStorage.removeItem(MANAGED_SESSION_EMAIL_KEY);
    localStorage.removeItem(MANAGED_SESSION_ROLE_KEY);
  }, []);

  const clearCabinSession = useCallback(() => {
    setCabinSessionToken(null);
    localStorage.removeItem(CABIN_SESSION_TOKEN_KEY);
    localStorage.removeItem(CABIN_SESSION_EXPIRES_KEY);
    localStorage.removeItem(CABIN_SESSION_EMAIL_KEY);
  }, []);

  const clearSession = useCallback(() => {
    setAccessToken(null);
    setUserEmail(null);
    sessionStorage.removeItem("cabinAccessToken");
    sessionStorage.removeItem("cabinUserEmail");
    sessionStorage.removeItem("cabinTokenExpiresAt");
    clearCabinSession();
    // No server-side revoke call for a managed session -- there is no
    // self-revoke endpoint (handleManagedSession() in GoogleAuthInterceptor
    // deliberately 403s a ManagedSession token on every /api/managed-users
    // path, including one hypothetically added for this, to keep account
    // management strictly admin-only), same "just abandon it locally"
    // behavior the raw ~1-hour Google access token already has. An admin
    // deactivating the managed user is the real, immediate revoke lever --
    // see ManagedUserService.validateSession()'s own doc.
    clearManagedSession();
  }, [clearCabinSession, clearManagedSession]);

  // Exchanges a just-obtained Google access token for a 30-day CabinSession
  // (AuthController) -- best-effort: if this fails (backend briefly down,
  // etc.) the raw Google token still works fine for the rest of THIS
  // session, it just won't survive a tab close until the next successful
  // sign-in retries the exchange.
  const exchangeForCabinSession = useCallback(async (googleAccessToken, email) => {
    try {
      const res = await trustedApiFetch(`${LOCATIONS.cabin.apiBase}/api/auth/session`, {
        method: "POST",
        headers: { Authorization: `Bearer ${googleAccessToken}` },
      });
      if (!res.ok) return;
      const body = await res.json();
      setCabinSessionToken(body.token);
      localStorage.setItem(CABIN_SESSION_TOKEN_KEY, body.token);
      localStorage.setItem(CABIN_SESSION_EXPIRES_KEY, String(new Date(body.expiresAt).getTime()));
      if (email) localStorage.setItem(CABIN_SESSION_EMAIL_KEY, email);
    } catch { /* best-effort, see comment above */ }
  }, []);

  const ensureTokenClient = useCallback(() => {
    if (tokenClientRef.current || !window.google?.accounts?.oauth2 || !clientId) return tokenClientRef.current;
    tokenClientRef.current = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: "openid email",
      callback: async (resp) => {
        if (resp.error) return;
        setSessionExpired(false);
        setAccessToken(resp.access_token);
        sessionStorage.setItem("cabinAccessToken", resp.access_token);
        // expires_in is seconds-from-now per Google's token response; a
        // small safety margin (30s) means we treat it as expired slightly
        // before Google actually would, so a request never races the
        // exact expiry instant.
        const expiresAt = Date.now() + (Math.max(Number(resp.expires_in) || 3600, 60) - 30) * 1000;
        sessionStorage.setItem("cabinTokenExpiresAt", String(expiresAt));
        let resolvedEmail = null;
        try {
          const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
            headers: { Authorization: `Bearer ${resp.access_token}` },
          });
          const info = await res.json();
          if (info.email) {
            resolvedEmail = info.email;
            setUserEmail(info.email);
            sessionStorage.setItem("cabinUserEmail", info.email);
          }
        } catch { /* email display is cosmetic — sign-in already succeeded */ }
        exchangeForCabinSession(resp.access_token, resolvedEmail);
      },
    });
    return tokenClientRef.current;
  }, [clientId, exchangeForCabinSession]);

  const signIn = useCallback(() => {
    const client = ensureTokenClient();
    client?.requestAccessToken({ prompt: "select_account" });
  }, [ensureTokenClient]);

  const signOut = useCallback(() => {
    setSessionExpired(false);
    if (cabinSessionToken) {
      // Best-effort -- an unreachable backend shouldn't block clearing the
      // local session; the token is just abandoned server-side until it
      // naturally expires instead of being explicitly revoked.
      trustedApiFetch(`${LOCATIONS.cabin.apiBase}/api/auth/session/revoke`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: cabinSessionToken }),
      }).catch(() => {});
    }
    clearSession();
  }, [clearSession, cabinSessionToken]);

  // Called by authedFetch on a 401 -- the credential looked valid
  // client-side (present, not past its tracked expiry) but the server
  // rejected it anyway (revoked, clock skew, etc.). Clearing accessToken
  // here also stops any in-flight media: CameraLiveView's <img src> and
  // useAuthedMediaUrl's effect both key off accessToken being present.
  const handleUnauthorized = useCallback(() => {
    clearSession();
    setSessionExpired(true);
  }, [clearSession]);

  // Every call that MIGHT need auth should go through this instead of a
  // raw fetch() + manual Authorization header, so a 401 is handled once,
  // consistently, instead of each caller independently swallowing it into
  // an empty array with no visible explanation.
  //
  // Prefers the 30-day CabinSession over the raw ~1-hour Google token when
  // both are present -- it's the one that actually survives a tab close,
  // and every successful use slides its window forward another 30 days
  // server-side (CabinSessionService), so routing traffic through it here
  // is what keeps "signed in within the last 30 days" actually true.
  //
  // Found 2026-09-04 (direct user report): this used to hard-reject with
  // "Not signed in" the instant accessToken was missing, before even
  // attempting the request -- which made sense back when every call
  // through here genuinely required a token, but /api/devices and
  // /api/alerts are public again (see WebConfig's own comment on why),
  // and this app's whole point is glanceable, zero-login status. A caller
  // with no credential now just omits the Authorization header and lets
  // the server decide -- a still-gated endpoint (e.g. /api/rules writes)
  // correctly 401s and that's handled below same as ever, but a public
  // endpoint succeeds instead of being refused client-side for no reason.
  // handleUnauthorized (which shows "session expired") only fires when a
  // credential that looked valid got rejected server-side -- never for a
  // caller that was never signed in to begin with, which isn't an expired session.
  // managedSession.token comes third -- a managed user has no Google
  // account at all, so cabinSessionToken/accessToken are never both present
  // for the same browser in normal use, but the order matters defensively.
  // Sent as its own distinct scheme (never folded into or exchanged for
  // CabinSession -- see loadStoredManagedSession's own comment) so every
  // request re-checks VIEWER's read-only rule and the managed user's
  // active flag server-side, every time.
  const authedFetch = useCallback((url, options = {}) => {
    const authHeader = cabinSessionToken
      ? `CabinSession ${cabinSessionToken}`
      : accessToken
        ? `Bearer ${accessToken}`
        : managedSession.token
          ? `ManagedSession ${managedSession.token}`
          : null;
    const headers = authHeader
      ? { ...(options.headers || {}), Authorization: authHeader }
      : (options.headers || {});
    return trustedApiFetch(url, { ...options, headers }).then(res => {
      if (res.status === 401 && authHeader) handleUnauthorized();
      return res;
    });
  }, [accessToken, cabinSessionToken, managedSession.token, handleUnauthorized]);

  // Found 2026-08-03: this hook's return value was a fresh object literal
  // on every render, which is invisible for consumers that only read
  // primitive fields off it -- but the new liveview useEffect below
  // depends on the whole `auth` object, and React's effect-dependency
  // comparison is reference-based. Without this memo, `auth` "changed"
  // (a new object, same values) on every App() re-render -- and App()
  // re-renders constantly from its own 15s device-refresh interval and
  // friends -- so the liveview effect's cleanup+rerun (stop, then start)
  // fired every few seconds instead of only on a real sign-in/out. Real
  // symptom in production: /liveview/start and /stop calls looping every
  // 5-15s, so the live relay never got more than a few seconds to
  // stabilize before being torn down and restarted -- the camera view
  // never had a chance to show anything but the last frame from before
  // the loop started. `refreshCameraList` in CameraEventsPanel had the
  // same latent bug (excessive re-fetching), just less visible since
  // repeating a GET is cheaper than repeatedly restarting a live session.
  return useMemo(() => ({
    accessToken, cabinSessionToken, userEmail,
    signedIn: !!accessToken || !!cabinSessionToken || !!managedSession.token,
    managedUserRole: managedSession.role, sessionExpired,
    signIn, signOut, authedFetch, configured: !!clientId,
  }), [accessToken, cabinSessionToken, userEmail, managedSession, sessionExpired, signIn, signOut, authedFetch, clientId]);
}

// ─── Camera media: authenticated snapshot/clip fetch ──────────────────────
// /api/camera/** requires a Google bearer token (see WebConfig.java) — a
// plain <img src="..."> or <video src="..."> can't set that header, so we
// fetch as a blob with fetch() (which can) and hand the component an
// object URL instead. Revokes the previous URL on cleanup/change so this
// doesn't leak memory as someone scrolls through a long event list.
// 2026-08-15: a media 404 (Frigate genuinely has no clip/snapshot for this
// event -- expired past retention, or the event never got footage in the
// first place) is an expected, everyday outcome now that
// FrigateEventReconciliationService backfills up to 10 days of event
// history while Frigate itself only retains clips for a much shorter
// window -- not a sign anything is broken. Distinguishing it from a real
// fetch failure (network/auth/5xx) is what lets the two render different,
// honest messages instead of one generic "something went wrong" that
// trains a user to distrust every clip button. Exported so
// src/App.test.jsx can test the classification without mocking fetch.
export function classifyMediaFetchStatus(status) {
  return status === 404 ? "missing" : "error";
}

function useAuthedMediaUrl(url, authedFetch) {
  const [objectUrl, setObjectUrl] = useState(null);
  const [status, setStatus] = useState(null); // null | "missing" | "error"

  useEffect(() => {
    if (!url) { setObjectUrl(null); setStatus(null); return; }
    let cancelled = false;
    let currentUrl = null;
    setStatus(null);
    authedFetch(url)
      .then(res => {
        if (!res.ok) return Promise.reject(Object.assign(new Error(String(res.status)), { status: res.status }));
        return res.blob();
      })
      .then(blob => {
        if (cancelled) return;
        currentUrl = URL.createObjectURL(blob);
        setObjectUrl(currentUrl);
      })
      .catch(err => { if (!cancelled) setStatus(classifyMediaFetchStatus(err?.status)); });
    return () => {
      cancelled = true;
      if (currentUrl) URL.revokeObjectURL(currentUrl);
    };
  }, [url, authedFetch]);

  return { objectUrl, status };
}

// DTM (date/time) stamp overlay, rendered directly on the thumbnail image
// itself -- not just as adjacent list text -- so the image still carries
// its own timestamp if viewed or shared out of that list context. Uses
// CabinEvent.timestamp, already returned by /api/events; no new data or
// backend change needed. If Frigate's own snapshot already burns in a
// timestamp (unverified against the live M920q as of this session -- see
// docs/EXECUTION_PLAN_2026-08-07_template-theme-camera.md §4b), this
// overlay would be redundant with that and worth dropping once confirmed.
function CameraEventThumbnail({ apiBase, authedFetch, frigateEventId, timestamp }) {
  const { objectUrl, status } = useAuthedMediaUrl(
    frigateEventId ? `${apiBase}/api/camera/events/${frigateEventId}/snapshot` : null,
    authedFetch
  );
  if (!frigateEventId || status) {
    return <div className="camera-event-thumb camera-event-thumb-empty"><Camera size={18} /></div>;
  }
  if (!objectUrl) {
    return <div className="camera-event-thumb camera-event-thumb-loading" />;
  }
  return (
    <div className="camera-event-thumb-wrap">
      <img className="camera-event-thumb" src={objectUrl} alt="" />
      {timestamp && <span className="camera-event-thumb-dtm">{new Date(timestamp).toLocaleString()}</span>}
    </div>
  );
}

// Temporary, hardcoded by camera key -- confirmed empirically 2026-08-24
// (live M920q diagnostics): front_door and driveway both feed Frigate a
// persistent stream (native RTSP for front_door when reachable; driveway's
// blinkbridge relay loops a continuously-refreshed local clip via a
// long-running ffmpeg process, confirmed via `docker exec blinkbridge ps
// aux`), so a missing clip from either is genuinely unusual. AldrichFront's
// blinkbridge relay only opens a transient liveview session per motion
// event (see frigate.yml's own comment on home_aldrich_front), so a
// missing clip from it is the expected common case, not a surprise.
// Explicitly NOT ontology-driven yet and NOT health-aware (front_door
// being physically offline right now doesn't flip this to false) -- see
// this session's plan file, Item 1's amendment, for the tracked follow-up
// to migrate this into real device metadata once Item 4's device graph
// exists. Keyed by the same cameraId CameraEventClip already receives as
// cameraName (== CabinEvent.sourceDeviceId == the Frigate camera key).
const CAMERA_FEED_CONTINUOUS = { front_door: true, driveway: true, home_aldrich_front: false };

// Takes a ready-made clipUrl rather than building one internally -- reused
// by both the detection flow (keyed off Frigate's own frigateEventId) and
// the motion-only flow below (keyed off cabin-backend's eventId, via
// clipByTime -- see CameraMediaController.clipByTime's javadoc). frigateUrl
// is only used to build the "Open in Frigate" fallback link on a genuine
// miss, never fetched from directly.
export function CameraEventClip({ authedFetch, clipUrl, frigateUrl, cameraName }) { // exported for src/App.test.jsx's clip-confidence wording test
  const { objectUrl, status } = useAuthedMediaUrl(clipUrl, authedFetch);
  // "missing" (404) is Frigate simply no longer having this clip. For a
  // camera with a genuinely intermittent feed (see CAMERA_FEED_CONTINUOUS
  // above) that's an everyday, expected outcome -- not something to word
  // like a bug. For a continuously-fed camera it's unusual enough to say
  // so plainly, since Frigate's own recording is unconditional and a real
  // miss there is more likely to be worth a person's attention. Any other
  // failure is worded differently on purpose, since that one IS worth a
  // user reporting regardless of feed type.
  if (status === "missing") {
    const continuous = CAMERA_FEED_CONTINUOUS[cameraName] === true;
    return (
      <p className="config-desc">
        {continuous
          ? "Clip not found — this camera usually has continuous footage, so this may be worth checking Frigate directly."
          : "Clip expired or unavailable — Frigate only keeps recordings for a limited time."}
        {frigateUrl && (
          <> <a href={frigateUrl} target="_blank" rel="noreferrer">Open {cameraName ? `${cameraName} in` : ""} Frigate ↗</a> to check its own history directly.</>
        )}
      </p>
    );
  }
  if (status === "error") {
    return <p className="config-desc camera-live-error">Couldn't load this clip — try again shortly.</p>;
  }
  if (!objectUrl) return <p className="config-desc">Loading clip…</p>;
  return <video className="camera-clip-player" src={objectUrl} controls autoPlay muted />;
}

// Live view uses a plain <img> against Frigate's MJPEG multipart stream —
// that's the standard way browsers render multipart/x-mixed-replace, but
// it means the token has to travel as a query param (see
// GoogleAuthInterceptor's extractToken()) since <img> can't set headers
// and this stream is unbounded, unlike snapshot/clip above which can be
// blob-fetched in full.
//
// Found 2026-08-03 (external review): a camera whose Frigate stream is
// down still produces a "completed" <img> load event with
// naturalWidth/naturalHeight of 0 — no error event fires, so the old
// version rendered an empty box with no explanation and the "Stop
// {camera}" button stayed up as if it were working. Fixed with an
// explicit status state: onLoad checks natural dimensions (zero-size
// "success" is treated as a failure, not a success), onError catches a
// hard failure, and a bounded timeout catches a request that never
// resolves either way.
function CameraLiveView({ apiBase, accessToken, cabinSessionToken, cameraName }) {
  const [status, setStatus] = useState("loading"); // loading | ok | error
  const timeoutRef = useRef(null);
  // Found 2026-09-04 (direct user report): this was hardcoded to the raw
  // ~1-hour Google token, so once that expired -- while a CabinSession
  // kept everything else in the app signed in fine -- the stream broke
  // silently (stale/empty access_token renders as a blank/green frame).
  // Prefer CabinSession the same way authedFetch does; <img src> can't set
  // a custom Authorization header, so it has to travel as a query param
  // (?cabin_session=), same technique access_token already used.
  const src = cabinSessionToken
    ? `${apiBase}/api/camera/${cameraName}/live?cabin_session=${encodeURIComponent(cabinSessionToken)}`
    : `${apiBase}/api/camera/${cameraName}/live?access_token=${encodeURIComponent(accessToken)}`;

  useEffect(() => {
    setStatus("loading");
    timeoutRef.current = setTimeout(() => {
      setStatus(prev => (prev === "loading" ? "error" : prev));
    }, 8000);
    return () => clearTimeout(timeoutRef.current);
  }, [src]);

  const handleLoad = (e) => {
    clearTimeout(timeoutRef.current);
    const ok = e.target.naturalWidth > 0 && e.target.naturalHeight > 0;
    setStatus(ok ? "ok" : "error");
  };
  const handleError = () => {
    clearTimeout(timeoutRef.current);
    setStatus("error");
  };

  return (
    <div className="camera-live-view">
      <img
        key={src}
        src={src}
        alt={`Live: ${cameraName}`}
        onLoad={handleLoad}
        onError={handleError}
        style={status === "error" ? { display: "none" } : undefined}
      />
      {status === "loading" && <p className="config-desc camera-live-status">Connecting to {cameraName}…</p>}
      {status === "error" && (
        <p className="config-desc camera-live-status camera-live-error">
          Camera unavailable — {cameraName}'s stream didn't load. It may be offline or misconfigured.
        </p>
      )}
    </div>
  );
}

// ─── Panel: Camera Events ───────────────────────────────────────────────────
// /api/events returns every device's events, not just cameras' -- Found
// 2026-08-07: CameraEventsPanel fetched that unfiltered stream directly, so
// leak/temp/motion-sensor state changes showed up mixed in with real
// camera activity. EventController's `camera` query param only scopes to
// one named camera at a time, not "any camera" -- filtering by the
// eventType values cabin_camera_event actually produces
// (DETECTION_*/MOTION_*, per docs/ontology.yaml) is the correct scope
// here client-side. A server-side eventType filter (avoiding fetching
// non-camera events at all) is tracked as the fuller fix in
// docs/EXECUTION_PLAN_2026-08-07_template-theme-camera.md §4a/§4c.
// Module-level (not redefined per render) and exported so it's directly
// unit-testable -- see src/App.test.jsx.
export const isCameraEvent = (e) => /^(DETECTION_|MOTION_)/.test(e?.eventType || "");

// Page size for both the initial load and each "Load older" click.
const CAMERA_EVENTS_PAGE_SIZE = 30;

// Found 2026-08-12 (user report): window=24h was hardcoded here, so "Load
// older" could only page further into the SAME 24-hour window (increasing
// offset) -- it could never actually reach anything older than 24h, no
// matter how many times clicked, even though Postgres (cabin_event) keeps
// every event indefinitely and EventController's own `window` query param
// already accepted anything. 240h (10 days) is the practical ceiling, not
// an arbitrary round number: Frigate's own config retains motion/alert
// clips for exactly 10 days (infra/frigate.yml's record.detections/
// alerts.retain.days) -- events older than that still exist as bare
// Postgres rows, but the clip a card would try to play is already gone.
export const CAMERA_EVENTS_WINDOWS = [
  { value: "24h", label: "Last 24 hours" },
  { value: "72h", label: "Last 3 days" },
  { value: "168h", label: "Last 7 days" },
  { value: "240h", label: "Last 10 days" },
];

export function cameraEventsWindowLabel(window) {
  return CAMERA_EVENTS_WINDOWS.find(w => w.value === window)?.label || "the selected range";
}

// MOTION_ON/OFF is real operational telemetry (it's how touchCamera()
// keeps a camera's liveness state fresh -- see MqttBridgeService) but it
// fires far more often than actual replayable detections and has no
// clip/snapshot of its own to show. Rendering it inline at the same
// weight as DETECTION_* rows buried real activity under a wall of "motion
// on/off" -- this splits the two so detections stay the primary,
// always-visible list and motion becomes a separate, collapsed-by-default
// summary instead of disappearing outright. Exported so
// src/App.test.jsx can test the split without rendering the panel.
// 2026-09-22 (user request): a filesystem-safe "location_camera_dtm" name
// so a downloaded clip is identifiable without opening it. Uses the
// viewer's own local time/timezone, matching every on-screen timestamp in
// this panel (all rendered via toLocaleString()) rather than UTC -- the
// point is "what I'd search my downloads folder for," not a machine-
// comparable format. home_ is this codebase's own existing location-tag
// convention (MqttBridgeService.deriveCameraLocation(), DeviceRegistry's
// touchCameraDevice()) -- stripped from the camera-name portion so a Home
// camera doesn't end up "home_home_aldrich_front".
// C-BC-1 (SO-2026-09-23-r1 §2.3): the offset is required, not cosmetic --
// a clip downloaded on the viewer's own device (a browser far from either
// cabin) is meaningless to reconcile against Frigate's own timeline
// without knowing which UTC offset its local-time components are in.
// Local Date components are kept (not toISOString(), always UTC) so the
// filename still matches what this panel shows on screen everywhere else,
// with the offset appended to make that local time unambiguous.
export function cameraClipFilename(sourceDeviceId, timestampIso) {
  const isHome = (sourceDeviceId || "").startsWith("home_");
  const location = isHome ? "home" : "cabin";
  const cameraName = isHome ? sourceDeviceId.slice(5) : (sourceDeviceId || "camera");
  const d = new Date(timestampIso);
  const pad = (n) => String(n).padStart(2, "0");
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const time = `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  // getTimezoneOffset() is UTC-minus-local in minutes (positive when local
  // is behind UTC) -- the opposite sign convention from a displayed
  // local-relative-to-UTC offset like "-0500", hence the negation.
  const offsetMinutes = -d.getTimezoneOffset();
  const offsetSign = offsetMinutes < 0 ? "-" : "+";
  const offsetAbs = Math.abs(offsetMinutes);
  const offset = `${offsetSign}${pad(Math.floor(offsetAbs / 60))}${pad(offsetAbs % 60)}`;
  const raw = `${location}_${cameraName}_${date}T${time}${offset}.mp4`;
  return raw.replace(/[^A-Za-z0-9_.+-]/g, "_");
}

// Which endpoint (if any) actually has a clip for this event, and what to
// name it once downloaded. A detection with no frigateEventId/hasClip has
// nothing to fetch -- same "canExpand" gate the inline preview already
// uses, so "selectable for bulk download" and "clickable to preview" never
// disagree about the same row. A motion-only event always gets a target:
// clip-by-time (CameraMediaController.clipByTime) exports straight from
// Frigate's continuous recording keyed to the event's own timestamp, and
// whether footage still exists there isn't knowable without fetching --
// the same risk the existing "tap to try the recording" flow already
// accepts, so bulk download just reports it per-file rather than
// pre-filtering optimistically.
export function cameraClipDownloadTarget(apiBase, event) {
  const isDetection = (event?.eventType || "").startsWith("DETECTION_");
  const frigateEventId = event?.payload?.frigateEventId;
  const url = isDetection
    ? (frigateEventId && event.payload?.hasClip ? `${apiBase}/api/camera/events/${frigateEventId}/clip` : null)
    : `${apiBase}/api/camera/events/${event.eventId}/clip-by-time`;
  if (!url) return null;
  return { url, filename: cameraClipFilename(event.sourceDeviceId, event.timestamp) };
}

export function groupCameraEvents(events) {
  const detections = [];
  const motionEvents = [];
  for (const e of events) {
    if ((e?.eventType || "").startsWith("MOTION_")) motionEvents.push(e);
    else detections.push(e);
  }
  return { detections, motionEvents };
}

// Pure URL-builder, no fetch inside -- extracted specifically so the
// offset/eventTypePrefix query-param wiring is directly unit-testable
// without mocking fetch. See src/App.test.jsx.
export function buildCameraEventsUrl(apiBase, offset, window = "24h", location = null) {
  const base = `${apiBase}/api/events?limit=${CAMERA_EVENTS_PAGE_SIZE}&offset=${offset}&window=${window}&eventTypePrefix=DETECTION_,MOTION_`;
  return location ? `${base}&location=${location}` : base;
}

// "Assign a workflow directly from Camera Events" -- creates/removes a
// real WorkflowRule (trigger_camera_detection, scoped to this one camera
// via triggerDeviceId, existing notify_critical action -- see
// WorkflowRuleService/docs/ontology.yaml, nothing new needed action-side)
// via the real /api/rules/workflows API rather than the hardcoded
// WORKFLOW_BY_TYPE groupBy bucket Device Manager already has. Toggle
// semantics, matching DmRowEnableToggle's own pattern elsewhere in this
// file: off->on creates (workflows are always created disabled, see
// RulesController's own doc comment) then activates in one user action;
// on->off deletes outright rather than leaving a disabled row behind,
// since a simple per-camera notify toggle has no reason to keep history.
export function CameraNotifyToggle({ cameraName, apiBase, authedFetch, workflows, onChanged }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const existing = (workflows || []).find(w =>
    w.triggerDefinitionId === "trigger_camera_detection" && w.triggerDeviceId === cameraName);

  const toggle = async () => {
    setSaving(true);
    setError(null);
    try {
      if (existing) {
        const response = await authedFetch(`${apiBase}/api/rules/workflows/${existing.workflowId}`, { method: "DELETE" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
      } else {
        const createResponse = await authedFetch(`${apiBase}/api/rules/workflows`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            workflowId: `notify-${cameraName}-${Date.now()}`, name: `Notify: ${cameraName}`,
            location: "cabin", triggerKind: "DEVICE_EVENT", triggerDefinitionId: "trigger_camera_detection",
            triggerDeviceId: cameraName, enabled: false, resetMode: "MANUAL_ONLY", parentWorkflowId: null,
            actions: [{ actionId: `notify-${cameraName}-${Date.now()}-a1`, stepOrder: 0, actionDefinitionId: "notify_critical" }],
          }),
        });
        const created = await createResponse.json().catch(() => ({}));
        if (!createResponse.ok || created.error) throw new Error(created.error || `HTTP ${createResponse.status}`);
        const activated = await authedFetch(`${apiBase}/api/rules/workflows/${created.workflowId}/activate`, { method: "POST" });
        if (!activated.ok) throw new Error(`HTTP ${activated.status}`);
      }
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <button
      className={`btn-ghost camera-notify-toggle${existing ? " active" : ""}`}
      onClick={toggle}
      disabled={saving}
      title={error ? `Not saved: ${error}` : (existing
        ? `Notifying on ${cameraName} activity -- click to stop`
        : `Notify me when ${cameraName} detects something`)}
    >
      <Bell size={14} /> {existing ? "Notifying" : "Notify me"}
    </button>
  );
}

// 2026-09-04 -- extracted from CameraEventsPanel's own pre-existing inline
// gate (the one place this pattern already existed) so every panel behind
// a still-gated endpoint can show the same clear "sign in to continue"
// prompt instead of a raw error/broken state. Direct user report: Tiny
// Helpdesk showed a raw 401 JSON body as its error message because nothing
// gated it at all; a not-yet-signed-in camera live view silently rendered
// a blank/green frame instead of explaining why. Once signed in here,
// CabinSession keeps that recognition for a rolling 30 days on this
// device (see CabinSession's own doc) -- this prompt should be rare after
// the first sign-in, not something asked for repeatedly.
function SignInGate({ auth, title, message }) {
  return (
    <div className="panel-content">
      {title && <div className="panel-header-bar"><h2>{title}</h2></div>}
      {auth?.sessionExpired ? (
        <p className="config-desc camera-live-error">Session expired — sign in again.</p>
      ) : (
        <p className="config-desc">{message}</p>
      )}
      <button className="btn-primary" onClick={auth?.signIn}>Sign in with Google</button>
      <p className="auth-gate-hint">You'll stay signed in on this device for 30 days.</p>
    </div>
  );
}

export function CameraEventsPanel({ auth }) { // exported for src/App.test.jsx's time-range window test
  const { locationCfg, workflows, refreshWorkflows } = useApp();
  // 2026-08-15: a location can have real devices (e.g. Home's AldrichFront,
  // a Blink camera relayed through the cabin M920q's own blinkbridge/
  // Frigate) before that location has its own deployed backend -- same
  // "borrow cabin's until this location is real" fallback RulesPanel's
  // hasOwnNodeRed already uses for Node-RED embeds. When the active
  // location isn't actually deployed, query cabin's backend instead and
  // filter to just that location's devices server-side; a genuinely
  // deployed location's own backend never needs the filter, since it only
  // ever has its own data to begin with.
  const locationDeployed = isLocationDeployed(locationCfg);
  const apiBase = locationDeployed ? (locationCfg?.apiBase || LOCATIONS.cabin.apiBase) : LOCATIONS.cabin.apiBase;
  // 2026-08-16 (user report): the comment above only accounted for an
  // undeployed location borrowing cabin's backend -- it missed that
  // cabin's OWN backend is the same shared instance, so it can contain
  // another location's events too (Home's AldrichFront, reconciled from
  // the same Frigate). Filtering only kicked in for a non-cabin location,
  // so viewing "Cabin" specifically returned every location's events
  // unfiltered. The real distinguishing question isn't "is this cabin?"
  // but "are we hitting the shared backend at all?" -- apply the filter
  // any time apiBase resolves to cabin's, regardless of which location
  // that is. Skipped only once a location has a genuinely separate,
  // independently deployed backend of its own (apiBase !== cabin's),
  // since that backend can only ever hold its own location's data.
  const eventsLocationFilter = (apiBase === LOCATIONS.cabin.apiBase && locationCfg?.id)
    ? locationCfg.id : null;
  // Same fallback reasoning as apiBase just above -- used only to build the
  // "Open in Frigate" escape hatch below, never for a real API call.
  const frigateUrl = locationDeployed ? (locationCfg?.frigateUrl || LOCATIONS.cabin.frigateUrl) : LOCATIONS.cabin.frigateUrl;
  const [window_, setWindow] = useState(() => localStorage.getItem("cameraEvents.window") || "24h");
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [expandedEventId, setExpandedEventId] = useState(null);
  const [showDesignPreview, setShowDesignPreview] = useState(false);
  const [expandedMotionId, setExpandedMotionId] = useState(null);
  const [liveCamera, setLiveCamera] = useState(null);
  const [cameras, setCameras] = useState([]);
  const [cameraListError, setCameraListError] = useState(null);
  const [eventsError, setEventsError] = useState(null);
  const [eventsCheckedAt, setEventsCheckedAt] = useState(null);
  const [showMotion, setShowMotion] = useState(false);
  const [selectedEventIds, setSelectedEventIds] = useState(() => new Set());
  const [downloadProgress, setDownloadProgress] = useState(null); // null | { done, total }
  const [downloadResult, setDownloadResult] = useState(null);
  const { detections, motionEvents } = useMemo(() => groupCameraEvents(events), [events]);
  const selectedDetection = detections.find(e => e.eventId === expandedEventId);
  const eventsScope = `${apiBase}|${eventsLocationFilter}|${window_}`;
  const currentEventsScope = useRef(eventsScope);
  currentEventsScope.current = eventsScope;
  useEffect(() => {
    setEvents([]); setExpandedEventId(null); setExpandedMotionId(null);
    setSelectedEventIds(new Set()); setEventsCheckedAt(null); setEventsError(null);
    setHasMore(false); setLoadingMore(false); setLiveCamera(null);
  }, [eventsScope]);
  // Only rows a download target actually exists for -- keeps "select all"
  // and the selected count from ever counting a row with nothing to fetch.
  // Selection is by eventId against the live event list, not a separate
  // id set to reconcile, so a stale id from a prior window/poll simply
  // stops matching anything rather than needing explicit invalidation.
  const downloadableEvents = useMemo(
    () => [...detections, ...motionEvents].filter(e => cameraClipDownloadTarget(apiBase, e)),
    [detections, motionEvents, apiBase]
  );
  const allDownloadableSelected = downloadableEvents.length > 0
    && downloadableEvents.every(e => selectedEventIds.has(e.eventId));

  const toggleSelected = useCallback((eventId) => {
    setSelectedEventIds(prev => {
      const next = new Set(prev);
      if (next.has(eventId)) next.delete(eventId); else next.add(eventId);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    setSelectedEventIds(allDownloadableSelected ? new Set() : new Set(downloadableEvents.map(e => e.eventId)));
  }, [allDownloadableSelected, downloadableEvents]);

  // Sequential, not Promise.all: clips can run tens of MB each, and firing
  // a browser's file-save dialog/download for several files at once is
  // exactly the pattern Chrome's own "site wants to download multiple
  // files" guard exists to interrupt. One at a time also means a real
  // per-file progress count is honest, not a fake spinner.
  const downloadSelected = useCallback(async () => {
    const targets = [...detections, ...motionEvents]
      .filter(e => selectedEventIds.has(e.eventId))
      .map(e => ({ event: e, target: cameraClipDownloadTarget(apiBase, e) }))
      .filter(t => t.target);
    if (targets.length === 0) return;
    setDownloadResult(null);
    setDownloadProgress({ done: 0, total: targets.length });
    let succeeded = 0;
    // C-BC-2 (SO-2026-09-23-r1 §2.3): named per file, not just tallied --
    // both /clip (a detection's clip aged out of Frigate) and
    // /clip-by-time (the requested moment fell outside continuous
    // recording, 5 days on front_door) fail the same way, a plain fetch
    // miss, and from here they're indistinguishable from each other or
    // from a camera that was briefly down. Retention expiry is the
    // realistic cause in every one of those cases for this flow
    // specifically, so it's named rather than left as a generic error.
    const unavailable = [];
    for (let i = 0; i < targets.length; i++) {
      const { url, filename } = targets[i].target;
      try {
        const res = await auth.authedFetch(url);
        if (!res.ok) throw new Error(String(res.status));
        const blob = await res.blob();
        const objectUrl = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = objectUrl;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(objectUrl);
        succeeded++;
      } catch {
        // Per-file miss -- continue the batch and report it by name rather
        // than aborting everyone else's downloads over one clip.
        unavailable.push(filename);
      }
      setDownloadProgress({ done: i + 1, total: targets.length });
    }
    setDownloadProgress(null);
    setDownloadResult({ succeeded, total: targets.length, unavailable });
    setSelectedEventIds(new Set());
  }, [detections, motionEvents, selectedEventIds, apiBase, auth]);

  // Triggers/ends a real on-demand liveview session for Blink-backed
  // cameras (a no-op server-side for the Reolink, which is already
  // continuously live) whenever liveCamera changes -- see
  // CameraMediaController's startLiveview/stopLiveview and blinkbridge's
  // own liveview control API (added 2026-08-03). The effect's own
  // cleanup naturally covers every way this needs to stop: switching to
  // a different camera, clicking "Stop", or leaving this panel entirely.
  useEffect(() => {
    if (!liveCamera || !auth.signedIn) return;
    auth.authedFetch(`${apiBase}/api/camera/${liveCamera}/liveview/start`, { method: "POST" }).catch(() => {});
    return () => {
      auth.authedFetch(`${apiBase}/api/camera/${liveCamera}/liveview/stop`, { method: "POST" }).catch(() => {});
    };
  }, [liveCamera, apiBase, auth]);

  // Real server-side filtering (eventTypePrefix) as of 2026-08-07 -- see
  // EventController's own comment. This replaced the original client-side
  // isCameraEvent filter (still exported/tested for reuse elsewhere, but
  // no longer needed here since the server now only returns camera
  // events to begin with).
  const refresh = useCallback(() => {
    const requestScope = eventsScope;
    setLoading(true);
    auth.authedFetch(buildCameraEventsUrl(apiBase, 0, window_, eventsLocationFilter))
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(list => {
        if (currentEventsScope.current !== requestScope) return;
        if (!Array.isArray(list)) throw new Error("Invalid event response");
        setEventsError(null);
        setEventsCheckedAt(new Date());
        setEvents(list);
        setHasMore(list.length === CAMERA_EVENTS_PAGE_SIZE);
      })
      .catch(err => { if (currentEventsScope.current === requestScope) { setEventsError(err.message); setHasMore(false); } })
      .finally(() => { if (currentEventsScope.current === requestScope) setLoading(false); });
  }, [apiBase, window_, eventsLocationFilter, auth, eventsScope]);

  useEffect(() => localStorage.setItem("cameraEvents.window", window_), [window_]);

  // "Load older" -- pages back further than the initial 30 instead of the
  // old hard cap. Appends rather than replacing (refresh() above still
  // owns the "get the current newest state" full-replace behavior, used
  // for the initial load and the periodic poll).
  const loadMore = useCallback(() => {
    const requestScope = eventsScope;
    setLoadingMore(true);
    auth.authedFetch(buildCameraEventsUrl(apiBase, events.length, window_, eventsLocationFilter))
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(list => {
        if (currentEventsScope.current !== requestScope) return;
        if (!Array.isArray(list)) throw new Error("Invalid event response");
        setEventsError(null);
        setEvents(prev => [...prev, ...list]);
        setHasMore(list.length === CAMERA_EVENTS_PAGE_SIZE);
      })
      .catch(err => { if (currentEventsScope.current === requestScope) { setEventsError(err.message); setHasMore(false); } })
      .finally(() => { if (currentEventsScope.current === requestScope) setLoadingMore(false); });
  }, [apiBase, events.length, window_, eventsLocationFilter, auth, eventsScope]);

  // Real, current camera names from Frigate's own config — NOT derived
  // from event history. That was the original approach and broke the
  // moment cameras got renamed 2026-08-02: historical events keep their
  // old sourceDeviceId forever by design, but Frigate itself only
  // recognizes the new names, so "watch live" against an old name 404'd
  // (a real bug, found via live testing after the rename, not caught by
  // review beforehand).
  //
  // Found 2026-08-03 (external review): a failed/401 fetch here used to
  // just fall back to an empty camera list with zero explanation, which
  // is indistinguishable in the UI from "this host has no cameras
  // configured." Now surfaces a real error message, and goes through
  // auth.authedFetch so an expired token clears the session instead of
  // this request silently 401ing forever.
  const refreshCameraList = useCallback(() => {
    if (!auth.signedIn) return;
    setCameraListError(null);
    const listUrl = eventsLocationFilter
      ? `${apiBase}/api/camera/list?location=${eventsLocationFilter}`
      : `${apiBase}/api/camera/list`;
    auth.authedFetch(listUrl)
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then(list => setCameras(list.filter(c => c.enabled).map(c => c.name)))
      .catch(err => {
        setCameras([]);
        // A 401 already triggers the "session expired" banner via
        // auth.sessionExpired — no need to duplicate that message here.
        if (!auth.sessionExpired) setCameraListError(err.message);
      });
  }, [apiBase, auth, eventsLocationFilter]);

  useEffect(() => {
    if (!auth.signedIn) return;
    refresh();
    refreshCameraList();
    const t = setInterval(refresh, 20000);
    return () => clearInterval(t);
  }, [auth.signedIn, refresh, refreshCameraList]);

  if (!auth.configured) {
    return (
      <div data-panel="camera" className="panel-content">
        <div className="panel-header-bar"><h2>Camera Events</h2></div>
        <p className="config-desc">Google Sign-In isn't configured on this host yet (VITE_CABIN_GOOGLE_CLIENT_ID unset at build time).</p>
      </div>
    );
  }

  if (!auth.signedIn) {
    return <SignInGate auth={auth} title="Camera Events" message="Sign in to view camera activity." />;
  }

  return (
    <div data-panel="camera" className="panel-content">
      <div className="panel-header-bar">
        <h2>Camera Events</h2>
        <div className="toolbar-right">
          <button className="btn-secondary" aria-pressed={showDesignPreview} onClick={() => setShowDesignPreview(v => !v)}>{showDesignPreview ? "Close design preview" : "Preview design"}</button>
          <label className="dm-toolbar-select">Show
            <select value={window_} onChange={e => setWindow(e.target.value)} aria-label="Camera events time range">
              {CAMERA_EVENTS_WINDOWS.map(w => <option key={w.value} value={w.value}>{w.label}</option>)}
            </select>
          </label>
          {auth.userEmail && <span className="config-desc">{auth.userEmail}</span>}
          <button className="btn-secondary" onClick={auth.signOut}>Sign out</button>
        </div>
      </div>

      {showDesignPreview && <CameraEventsDesignPreview />}

      {cameraListError && (
        <p className="config-desc camera-live-error">Couldn't load the camera list ({cameraListError}).</p>
      )}
      {cameras.length > 0 && (
        <div className="camera-live-section">
          <div className="camera-live-buttons">
            {cameras.map(cam => (
              <div key={cam} className="camera-live-row">
                <button
                  className={`btn-secondary${liveCamera === cam ? " active" : ""}`}
                  onClick={() => setLiveCamera(liveCamera === cam ? null : cam)}
                >
                  <Radio size={14} /> {liveCamera === cam ? `Stop ${cameraDisplayName(cam)}` : `Watch ${cameraDisplayName(cam)} live`}
                </button>
                <CameraNotifyToggle
                  cameraName={cam} apiBase={apiBase} authedFetch={auth.authedFetch}
                  workflows={workflows} onChanged={refreshWorkflows}
                />
              </div>
            ))}
          </div>
          {liveCamera && (
            <CameraLiveView apiBase={apiBase} accessToken={auth.accessToken} cabinSessionToken={auth.cabinSessionToken} cameraName={liveCamera} />
          )}
        </div>
      )}

      {downloadableEvents.length > 0 && (
        <div className="camera-events-bulk-actions">
          <label className="dm-toolbar-checkbox">
            <input type="checkbox" checked={allDownloadableSelected} onChange={toggleSelectAll} />
            Select all with a clip
          </label>
          <button
            className="btn-secondary"
            disabled={selectedEventIds.size === 0 || !!downloadProgress}
            onClick={downloadSelected}
          >
            <Download size={14} />
            {downloadProgress
              ? `Downloading ${downloadProgress.done}/${downloadProgress.total}…`
              : `Download selected${selectedEventIds.size > 0 ? ` (${selectedEventIds.size})` : ""}`}
          </button>
          {downloadResult && (
            <span className="config-hint">
              {downloadResult.succeeded === downloadResult.total
                ? `Downloaded ${downloadResult.total} clip${downloadResult.total === 1 ? "" : "s"}.`
                : `Downloaded ${downloadResult.succeeded} of ${downloadResult.total}.`}
              {downloadResult.unavailable?.length > 0 && (
                <ul className="camera-events-unavailable-list">
                  {downloadResult.unavailable.map(filename => (
                    <li key={filename}>{filename}: not available — outside recording retention.</li>
                  ))}
                </ul>
              )}
            </span>
          )}
        </div>
      )}

      {loading && events.length === 0 && <p className="config-desc">Loading…</p>}
      {eventsError && <p role="alert" className="camera-live-error">Couldn’t refresh camera activity ({eventsError}). Previously loaded events may be stale.</p>}
      {eventsCheckedAt && <p className="config-desc">Events last checked {eventsCheckedAt.toLocaleString()}{eventsError ? " · Refresh failed" : ""}</p>}
      {!loading && !eventsError && events.length === 0 && <p className="config-desc">No camera activity in {cameraEventsWindowLabel(window_).toLowerCase()}.</p>}
      <CameraEventWorkspace detail={selectedDetection ? (<>
        <h3>Selected event / {cameraDisplayName(selectedDetection.sourceDeviceId)}</h3>
        <p>{cameraEventLabel(selectedDetection)} · {new Date(selectedDetection.timestamp).toLocaleString()}</p>
        <CameraEventClip key={selectedDetection.eventId} authedFetch={auth.authedFetch}
          clipUrl={`${apiBase}/api/camera/events/${selectedDetection.payload.frigateEventId}/clip`}
          frigateUrl={frigateUrl} cameraName={selectedDetection.sourceDeviceId} />
      </>) : (<><h3>Selected event</h3><p>Select a recorded clip to review the activity in detail.</p></>)}>
      <h3>Recorded clips</h3>
      <div className="camera-events-list">
        {detections.map(e => {
          const frigateEventId = e.payload?.frigateEventId;
          const isExpanded = expandedEventId === e.eventId;
          const canExpand = !!frigateEventId && e.payload?.hasClip;
          return (
            <div key={e.eventId} className="camera-event-item">
              <div
                className={`camera-event-row${canExpand ? " clickable" : ""}${isExpanded ? " selected" : ""}`}
                onClick={() => canExpand && setExpandedEventId(isExpanded ? null : e.eventId)}
              >
                {canExpand && (
                  <input
                    type="checkbox"
                    className="camera-event-select"
                    checked={selectedEventIds.has(e.eventId)}
                    onClick={(evt) => evt.stopPropagation()}
                    onChange={() => toggleSelected(e.eventId)}
                    aria-label={`Select ${e.sourceDeviceId} clip for download`}
                  />
                )}
                <CameraEventThumbnail apiBase={apiBase} authedFetch={auth.authedFetch} frigateEventId={e.payload?.hasSnapshot ? frigateEventId : null} timestamp={e.timestamp} />
                <div>
                  <div className="camera-event-title">
                    {cameraEventLabel(e)}
                  </div>
                  <div className="camera-event-time">{cameraDisplayName(e.sourceDeviceId)} · {e.eventType.replace("DETECTION_", "").toLowerCase()} · {new Date(e.timestamp).toLocaleString()}{Number.isFinite(e.payload?.score) ? ` · ${Math.round(e.payload.score * 100)}% confidence` : ""}</div>
                  <button className="btn-ghost" disabled={!canExpand} aria-pressed={isExpanded} onClick={evt => { evt.stopPropagation(); setExpandedEventId(isExpanded ? null : e.eventId); }}>{canExpand ? (isExpanded ? "Close clip" : "Review clip") : "Clip unavailable"}</button>
                </div>
              </div>

            </div>
          );
        })}
        {!loading && detections.length === 0 && motionEvents.length > 0 && (
          <p className="config-desc">No detections in {cameraEventsWindowLabel(window_).toLowerCase()} — {motionEvents.length} motion-only event{motionEvents.length === 1 ? "" : "s"} below.</p>
        )}
      </div>

      </CameraEventWorkspace>

      {motionEvents.length > 0 && (
        <div className="camera-motion-section">
          <button className="btn-ghost camera-motion-toggle" onClick={() => setShowMotion(s => !s)}>
            {showMotion ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            {motionEvents.length} motion event{motionEvents.length === 1 ? "" : "s"} (no Frigate detection — tap to try the recording)
          </button>
          {showMotion && (
            <div className="camera-motion-list">
              {motionEvents.map(e => {
                const isMotionExpanded = expandedMotionId === e.eventId;
                return (
                  <div key={e.eventId} className="camera-motion-item">
                    <div
                      className="camera-motion-row clickable"
                      onClick={() => setExpandedMotionId(isMotionExpanded ? null : e.eventId)}
                    >
                      <input
                        type="checkbox"
                        className="camera-event-select"
                        checked={selectedEventIds.has(e.eventId)}
                        onClick={(evt) => evt.stopPropagation()}
                        onChange={() => toggleSelected(e.eventId)}
                        aria-label={`Select ${e.sourceDeviceId} clip for download`}
                      />
                      <span className="camera-motion-camera">{e.sourceDeviceId}</span>
                      <span className="camera-motion-state">{e.eventType === "MOTION_ON" ? "motion started" : "motion ended"}</span>
                      <span className="camera-event-time">{new Date(e.timestamp).toLocaleString()}</span>
                    </div>
                    {isMotionExpanded && (
                      <div className="camera-clip-expanded">
                        {/* No native Frigate event behind a motion-only row -- this asks
                            Frigate for whatever it continuously recorded around this
                            timestamp instead (record.enabled is true regardless of
                            detection, confirmed live 2026-08-18). Falls back to the
                            same "Open in Frigate" link CameraEventClip already renders
                            on a genuine miss (retention expired, camera was down). */}
                        <CameraEventClip
                          authedFetch={auth.authedFetch}
                          clipUrl={`${apiBase}/api/camera/events/${e.eventId}/clip-by-time`}
                          frigateUrl={frigateUrl}
                          cameraName={e.sourceDeviceId}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {hasMore && (
        <button className="btn-secondary camera-events-load-more" onClick={loadMore} disabled={loadingMore}>
          {loadingMore ? "Loading…" : "Load older events"}
        </button>
      )}
    </div>
  );
}

// ─── Panel: Opportunity Map ─────────────────────────────────────────────────
// See docs/PRODUCT_NOTES.md's 2026-08-03 "Opportunity Map: UX & Architecture
// Review" for the full design this implements. Findings (backend name:
// TechIdFinding) surface here as "Opportunities" — every user-facing label
// in this panel says Opportunity, never the technical name.
const FINDING_TYPE_LABELS = {
  new_api: "New API",
  deprecation: "Deprecation",
  better_integration: "Better Integration",
  competitive_product: "Competitive Product",
  complementary_device: "Complementary Device",
};
const DISMISS_REASONS = [
  { key: "not_interested", label: "Not interested" },
  { key: "already_have_it", label: "Already have it" },
  { key: "not_applicable", label: "Not applicable" },
];

// Resolves raw ontology entity ids (lineage on a finding) to display-safe
// labels via GET /api/ontology/entities — never render a snake_case id
// directly, per docs/PRODUCT_NOTES.md's Name Management Decision.
function useOntologyLabels(apiBase, ids) {
  const [labels, setLabels] = useState({});
  const key = ids.join(",");
  useEffect(() => {
    if (!key) return;
    fetch(`${apiBase}/api/ontology/entities?ids=${encodeURIComponent(key)}`)
      .then(r => r.ok ? r.json() : [])
      .then(list => {
        setLabels(prev => {
          const next = { ...prev };
          for (const e of list) next[e.id] = e.uiDisplayName || e.id;
          return next;
        });
      })
      .catch(() => {});
  }, [apiBase, key]);
  return labels;
}

export function OpportunityCard({ apiBase, auth, opportunity, entityLabels, onChanged }) { // exported for src/App.test.jsx's CabinSession-only regression test
  const [expanded, setExpanded] = useState(false);
  const [choosingReason, setChoosingReason] = useState(false);
  const lineageIds = [opportunity.entityId, ...(opportunity.relatedEntityIds || [])].filter(Boolean);

  // Routed through auth.authedFetch (not a raw fetch + manual header) so
  // an expired token is handled the same way everywhere in the app: the
  // session clears and auth.sessionExpired flips, instead of this POST
  // just silently 401ing with no visible effect.
  const logAction = (actionType, detail) => {
    if (!auth.signedIn) return Promise.resolve();
    return auth.authedFetch(`${apiBase}/api/tech-id/findings/${opportunity.id}/actions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actionType, detail: detail || null }),
    }).catch(() => {});
  };

  const setStatus = (status) => {
    if (!auth.signedIn) return Promise.resolve();
    return auth.authedFetch(`${apiBase}/api/tech-id/findings/${opportunity.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    }).catch(() => {});
  };

  const toggleExpand = () => {
    const next = !expanded;
    setExpanded(next);
    if (next) logAction("see_expand", null);
  };

  const include = () => { setStatus("reviewed").then(onChanged); logAction("think_include", null); };
  const dismissWithReason = (reason) => {
    setChoosingReason(false);
    setStatus("dismissed").then(onChanged);
    logAction("think_dismiss", reason);
  };

  const buyElsewhere = () => {
    const url = opportunity.actionable?.url || opportunity.sources?.[0];
    logAction("act_purchase_elsewhere", url || null);
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  };
  const requestCore = () => logAction("act_request_core", opportunity.summary);
  const doItNow = () => {
    logAction("act_do_it_now", opportunity.actionable?.detail || null);
    if (opportunity.actionable?.url) window.open(opportunity.actionable.url, "_blank", "noopener,noreferrer");
  };

  const canSelfServe = opportunity.actionable?.mode === "self_serve";
  const dimmed = opportunity.status === "dismissed";

  return (
    <div className={`opportunity-card${dimmed ? " opportunity-dismissed" : ""}`}>
      <div className="opportunity-header">
        <span className="opportunity-type-badge">{FINDING_TYPE_LABELS[opportunity.findingType] || opportunity.findingType}</span>
        <span className={`opportunity-confidence opportunity-confidence-${opportunity.confidence}`}>{opportunity.confidence} confidence</span>
        {opportunity.status !== "new" && <span className="opportunity-status">{opportunity.status}</span>}
      </div>
      <p className="opportunity-summary">{opportunity.summary}</p>
      {lineageIds.length > 0 && (
        <div className="opportunity-lineage">
          {lineageIds.map(id => (
            <span key={id} className="opportunity-lineage-chip">because you have: {entityLabels[id] || id}</span>
          ))}
        </div>
      )}

      <button className="opportunity-see-more" onClick={toggleExpand}>
        {expanded ? "See less" : "See more"}
      </button>
      {expanded && (
        <div className="opportunity-detail">
          {opportunity.sources?.length > 0 && (
            <ul className="opportunity-sources">
              {opportunity.sources.map((s, i) => (
                <li key={i}><a href={s} target="_blank" rel="noopener noreferrer">{s}</a></li>
              ))}
            </ul>
          )}
          <div className="config-desc">Checked {new Date(opportunity.checkedAt).toLocaleDateString()} · via {opportunity.provider}</div>
        </div>
      )}

      {!auth.signedIn ? (
        <p className="config-desc">
          {auth.sessionExpired ? "Session expired — sign in again to " : "Sign in to "}
          think through or act on this opportunity.
        </p>
      ) : (
        <>
          <div className="opportunity-think-row">
            {!choosingReason ? (
              <>
                <button className="btn-secondary" onClick={include}><ThumbsUp size={14} /> Worth exploring</button>
                <button className="btn-secondary" onClick={() => setChoosingReason(true)}><ThumbsDown size={14} /> Not for us</button>
              </>
            ) : (
              DISMISS_REASONS.map(r => (
                <button key={r.key} className="btn-secondary" onClick={() => dismissWithReason(r.key)}>{r.label}</button>
              ))
            )}
          </div>
          <div className="opportunity-act-row">
            <button className="btn-secondary" onClick={buyElsewhere}><ShoppingCart size={14} /> Buy it elsewhere ↗</button>
            <button className="btn-secondary" onClick={requestCore}><Send size={14} /> Request this for the platform</button>
            {canSelfServe && (
              <button className="btn-primary" onClick={doItNow}><Wrench size={14} /> Do it now</button>
            )}
          </div>
          {canSelfServe && <p className="config-desc opportunity-self-serve-detail">{opportunity.actionable.detail}</p>}
        </>
      )}
    </div>
  );
}

function OpportunityMapPanel({ auth }) {
  const { locationCfg } = useApp();
  const apiBase = locationCfg?.apiBase || LOCATIONS.cabin.apiBase;
  const [opportunities, setOpportunities] = useState([]);
  const [loading, setLoading] = useState(false);
  const [showDismissed, setShowDismissed] = useState(false);

  const refresh = useCallback(() => {
    setLoading(true);
    fetch(`${apiBase}/api/tech-id/findings?limit=50`)
      .then(r => r.json()).then(setOpportunities).catch(() => setOpportunities([]))
      .finally(() => setLoading(false));
  }, [apiBase]);

  useEffect(() => { refresh(); }, [refresh]);

  const allEntityIds = useMemo(() => {
    const ids = new Set();
    for (const o of opportunities) {
      if (o.entityId) ids.add(o.entityId);
      for (const id of (o.relatedEntityIds || [])) ids.add(id);
    }
    return [...ids];
  }, [opportunities]);
  const entityLabels = useOntologyLabels(apiBase, allEntityIds);

  const visible = showDismissed ? opportunities : opportunities.filter(o => o.status !== "dismissed");

  return (
    <div data-panel="opportunities" className="panel-content">
      <div className="panel-header-bar">
        <h2>Opportunities</h2>
        <div className="toolbar-right">
          {!auth.signedIn && auth.configured && (
            <button className="btn-secondary" onClick={auth.signIn}>Sign in to think/act</button>
          )}
          <label className="config-desc opportunity-show-dismissed">
            <input type="checkbox" checked={showDismissed} onChange={e => setShowDismissed(e.target.checked)} /> Show dismissed
          </label>
        </div>
      </div>
      <p className="config-desc">
        Findings from the platform's monthly Tech ID Service scan — new capabilities,
        deprecations, or better ways to use devices and services you already have.
      </p>
      {loading && visible.length === 0 && <p className="config-desc">Loading…</p>}
      {!loading && visible.length === 0 && <p className="config-desc">No opportunities yet — the next monthly scan will surface anything it finds here.</p>}
      <div className="opportunity-list">
        {visible.map(o => (
          <OpportunityCard key={o.id} apiBase={apiBase} auth={auth} opportunity={o} entityLabels={entityLabels} onChanged={refresh} />
        ))}
      </div>
    </div>
  );
}

// ─── Tiny Helpdesk panel (Sprint 2) ─────────────────────────────────────────
// Native replacement for the Open WebUI interim UI (Sprint 0) -- this is
// the actual family-facing surface the roadmap's "production-ready for
// family use" gate names. Talks to POST /api/helpdesk/ask, which does its
// own retrieval + Ollama generation server-side; this panel is display
// only. D5 (docs/ontology/DECISIONS.md) requires each answer's source
// provenance be visible, not just used internally -- the badge under each
// answer shows "Verified" (manually_curated) vs "Auto-generated" per
// source, exactly the distinction that decision exists to preserve. A
// REVIEWED_DOCUMENT source (an allowlisted repo Markdown section supplied as
// context, C1a r2) is its own third label -- neither person-curated nor
// machine-generated, so it must not borrow either of the other two.
// Found 2026-09-04 (direct user report -- 401 on every question): this
// panel has used a plain fetch() with no Authorization header at all since
// /api/helpdesk/** was gated for WSJF #8 (2026-09-03) -- not something
// today's CabinSession work introduced, just never actually wired to send
// auth in the first place. Every question through this UI has 401'd since
// that gate shipped, for anyone.
export function HelpdeskPanel({ auth }) { // exported for src/App.test.jsx
  const { locationCfg } = useApp();
  // auth is only ever omitted by a test exercising the plain-fetch fallback
  // directly -- the real call site always provides it, so an absent auth
  // means "no gating configured here," not "definitely signed out."
  if (auth && !auth.signedIn) {
    return <SignInGate auth={auth} title="Ask" message="Sign in to ask Tiny Helpdesk a question." />;
  }
  const [messages, setMessages] = useState([]);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState(null);
  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  // Puts an earlier question back in the composer to be reworded. Sends nothing, and a draft already there stays.
  const editQuestion = (earlier) => {
    setQuestion(draft => (draft.trim() ? draft : earlier));
    inputRef.current?.focus();
  };
  const editButton = (earlier) => (
    <button type="button" className="btn-ghost helpdesk-edit" disabled={asking} onClick={() => editQuestion(earlier)}>
      <Pencil size={13}/> Edit question
    </button>
  );

  useEffect(() => {
    // Optional chaining on the call itself, not just bottomRef.current --
    // jsdom (this repo's test environment) doesn't implement
    // scrollIntoView at all, so the element existing isn't enough.
    bottomRef.current?.scrollIntoView?.({ behavior: "smooth", block: "end" });
  }, [messages, asking]);

  const submit = async (e) => {
    e.preventDefault();
    const typed = question;
    const q = typed.trim();
    if (!q || asking) return;
    setMessages(m => [...m, { role: "user", text: q }]);
    setQuestion("");
    setAsking(true);
    setError(null);
    try {
      const doFetch = auth?.authedFetch || fetch;
      const res = await doFetch(`${locationCfg.apiBase}/api/helpdesk/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `HTTP ${res.status}`);
      }
      const data = await res.json();
      setMessages(m => [...m, {
        role: "assistant",
        text: data.answer,
        sources: data.sources || [],
        answeredByModel: data.answeredByModel,
        asked: typed,
      }]);
    } catch (err) {
      setError({ message: err.message || "Couldn't reach the Tiny Helpdesk.", asked: typed });
    } finally {
      setAsking(false);
    }
  };

  return (
    <div data-panel="helpdesk" className="panel-content helpdesk-panel">
      <div className="panel-header-bar">
        <h2><MessageCircle size={18}/> Tiny Helpdesk</h2>
      </div>
      <p className="helpdesk-intro">
        Ask about any device in the cabin — where it is, what it reports, or what happens
        during an alert.
      </p>

      <div className="helpdesk-log">
        {messages.length === 0 && (
          <div className="helpdesk-empty">
            No questions yet — try "What does the kitchen temperature sensor report?"
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`helpdesk-message helpdesk-${m.role}`}>
            <div className="helpdesk-bubble">
              {m.text}
              {m.role === "assistant" && m.answeredByModel === false && (
                <div className="helpdesk-fallback-note">
                  The assistant wasn't reachable — showing the raw facts found instead.
                </div>
              )}
              {m.role === "assistant" && m.sources?.length > 0 && (
                <div className="helpdesk-sources">
                  {m.sources.map((s, si) => (
                    <span
                      key={si}
                      className={`helpdesk-source-badge helpdesk-source-${(s.source || "").toLowerCase()}`}
                      title={s.content}
                    >
                      {s.source === "MANUALLY_CURATED" ? "✓ Verified"
                        : s.source === "REVIEWED_DOCUMENT" ? "Reviewed doc"
                        : "Auto-generated"} · {s.entityRef}
                    </span>
                  ))}
                </div>
              )}
            </div>
            {m.role === "assistant" && !m.sources?.length && editButton(m.asked)}
          </div>
        ))}
        {asking && (
          <div className="helpdesk-message helpdesk-assistant">
            <div className="helpdesk-bubble helpdesk-thinking">Thinking…</div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {error && <p className="add-place-error">{error.message}</p>}
      {error && editButton(error.asked)}

      <form className="helpdesk-input-row" onSubmit={submit}>
        <input
          ref={inputRef}
          className="helpdesk-input"
          value={question}
          onChange={e => setQuestion(e.target.value)}
          placeholder="Ask a question…"
          disabled={asking}
        />
        <button type="submit" className="btn-primary" disabled={asking || !question.trim()}>
          <Send size={14}/> {asking ? "Asking…" : "Ask"}
        </button>
      </form>
    </div>
  );
}

const PANELS = [
  { id: "FAMILY_HUB",     label: "My Places",       icon: Home },
  { id: "FAMILY_CONFIG",  label: "Config",   icon: Settings },
  { id: "DEVICE_MANAGER", label: "Devices",         icon: Cpu },
  { id: "MONITORING",     label: "Monitoring",      icon: Activity },
  { id: "RULES_ENGINE",   label: "Rules & Alerts",  icon: Zap },
  { id: "CAMERA_EVENTS",  label: "Camera Events",   icon: Camera },
  { id: "OPPORTUNITY_MAP", label: "Opportunities",  icon: Lightbulb },
  { id: "HELPDESK",       label: "Ask",              icon: MessageCircle },
];

// ─── Context ───────────────────────────────────────────────────────────────
export const AppContext = createContext(null); // exported for src/App.test.jsx's FamilyHubPanel render test
function useApp() { return useContext(AppContext); }

// ─── Location switcher component ───────────────────────────────────────────
// Exported for src/App.test.jsx. "Both" only reads correctly for exactly
// two locations -- found 2026-08-08 (user, ahead of adding a third
// location): the internal value driving the "show every location"
// toggle stays "both" everywhere (existing localStorage order keys,
// refreshDevices' branching, etc. all key off that literal string, and
// changing it would orphan them for no benefit) but the LABEL shown to
// the user must read correctly regardless of count.
export function allLocationsLabel(locationCount) {
  return locationCount <= 2 ? "Both" : "All";
}

// Which location the toolbar switcher shows survives a reload (2026-10-10).
// It used to start on "cabin" every time, so someone who mostly looks at Home
// (the AldrichFront camera lives there) re-picked it on every visit. Presence
// is deliberately not used to choose it: presence can be stale or unknown, and
// the view someone last chose is the one they expect back. A stored value that
// is no longer a known location falls back to "cabin".
export const ACTIVE_LOCATION_KEY = "ui.activeLocation";
export function readStoredLocation(storage = globalThis.localStorage, ids = Object.keys(LOCATIONS)) {
  try {
    const value = storage.getItem(ACTIVE_LOCATION_KEY);
    return value === "both" || ids.includes(value) ? value : "cabin";
  } catch {
    return "cabin";
  }
}

function LocationSwitcher({ active, onChange }) {
  // Object.keys(LOCATIONS) instead of a hardcoded ["cabin","home"] so a
  // location added via POST /api/locations (see useHubLocations below)
  // shows up here without a source change.
  const locationIds = Object.keys(LOCATIONS);
  const options = [...locationIds, "both"];
  return (
    <div className="location-switcher">
      {options.map(loc => (
        <button
          key={loc}
          className={`loc-btn ${active === loc ? "loc-active" : ""}`}
          onClick={() => onChange(loc)}
        >
          {loc === "both" ? allLocationsLabel(locationIds.length) : (LOCATIONS[loc]?.label || loc)}
        </button>
      ))}
    </div>
  );
}

// ─── Helpers ───────────────────────────────────────────────────────────────
function stateColor(state) {
  if (!state) return "state-unknown";
  const s = state.toUpperCase();
  if (s === "ONLINE" || s === "LOCKED" || s === "ON") return "state-ok";
  if (s === "ALARM" || s === "CRITICAL") return "state-alarm";
  if (s === "OFFLINE" || s === "DOWN") return "state-offline";
  return "state-unknown";
}

// "OFFLINE" the instant a device misses one poll interval was misleading
// users (2026-08-08 report) — it doesn't distinguish "hasn't checked in
// yet" from "confirmed unreachable." checkinStatus (from
// GET /api/devices/checkin-status, backed by DeviceHealthMonitor's
// ON_SCHEDULE/LATE/MISSED/NOT_CONFIGURED tiering) is the more honest
// label; this only overrides the badge for the ambiguous cases and never
// touches an ALARM/CRITICAL device, which must always read as itself.
export function checkinStatusLabel(state, checkinStatus) {
  const s = (state || "").toUpperCase();
  if (s === "ALARM" || s === "CRITICAL") return null;
  switch (checkinStatus) {
    case "NOT_CONFIGURED": return { text: "No check-in schedule", cls: "state-not-configured" };
    case "LATE":            return { text: "Late checking in", cls: "state-late" };
    case "MISSED":           return { text: "Not responding", cls: "state-offline" };
    default: return null; // ON_SCHEDULE, or no data yet — show the raw state
  }
}

// A row the hub has not heard from since it started reads as waiting, not as an unknown fault.
const awaitingFirstReport = device => device?.attributes?.awaitingFirstReport === true;
export function deviceStateText(device, state = device?.state) {
  return state === "UNKNOWN" && awaitingFirstReport(device) ? "Waiting for report" : state;
}

// Refreshed with the device list's period: a kiosk left open must notice a missed check-in.
export function useCheckinStatuses(apiBase, authedFetch = fetch) {
  const [statuses, setStatuses] = useState({});
  useEffect(() => {
    let cancelled = false;
    setStatuses({}); // never carry another location's statuses over
    // A failed or late answer must not undo a newer one: a known MISSED stays until a later request says otherwise.
    let sent = 0, applied = 0;
    const load = () => {
      const turn = ++sent;
      authedFetch(`${apiBase}/api/devices/checkin-status`)
        .then(r => r.ok ? r.json() : null)
        .then(data => { if (!cancelled && data && turn > applied) { applied = turn; setStatuses(data); } })
        .catch(() => {});
    };
    load();
    const t = setInterval(load, 15000);
    return () => { cancelled = true; clearInterval(t); };
  }, [apiBase, authedFetch]);
  return statuses;
}

function useCheckinDetails(apiBase, authedFetch = fetch) {
  const [details, setDetails] = useState({});
  useEffect(() => {
    let cancelled = false;
    authedFetch(`${apiBase}/api/devices/checkin-details`)
      .then(r => r.json())
      .then(data => { if (!cancelled) setDetails(data || {}); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [apiBase, authedFetch]);
  return details;
}

function deviceIcon(type) {
  const map = {
    CAMERA: Camera, WATER_PRESSURE_SENSOR: Droplets, WATER_VALVE: Droplets, TEMPERATURE_SENSOR: Thermometer,
    THERMOSTAT: Thermometer, SMOKE_ALARM: ShieldAlert, CO_ALARM: ShieldAlert,
    LOCK: Lock, MOTION_SENSOR: Activity, HOME_ASSISTANT_ENTITY: Wifi,
    DISHWASHER: Cpu, WASHING_MACHINE: Cpu, DRYER: Cpu, POWER_METER: Zap,
    DASHBOARD: Home, CO2_SENSOR: Wind, AIR_QUALITY_SENSOR: Wind, CO_SENSOR: Wind, PM2_5_SENSOR: Wind,
    VOC_INDEX_SENSOR: Wind, NOX_INDEX_SENSOR: Wind,
  };
  return map[type] || Circle;
}

// ─── Live event stream hook (D20) ──────────────────────────────────────────
// Replaces a raw WebSocket straight to mosquitto (unauthenticated MQTT
// pub/sub -- a de facto device-control channel, not a scoped telemetry
// feed; see the Cabin Platform Decisions artifact's D20 and this file's own
// prior wsBase-based useMqttTelemetry) with a real, read-only,
// backend-mediated relay: GET /api/events/live (Server-Sent Events),
// pushing already-persisted, already-classified CabinEvents only. One-
// directional by construction -- there is no way for a browser to publish
// anything back through this, unlike the broker connection it replaces.
//
// apiBase: the target hub's cabin-backend URL, or null to disconnect.
// authToken: { cabinSession, accessToken } -- EventSource can't set a
// custom Authorization header, so whichever token is live travels as a
// query param instead, same technique CameraLiveView already uses for the
// identical reason (cabin_session preferred, falling back to access_token).
// This endpoint is gated exactly like the bare GET /api/events collection
// it mirrors, so an anonymous visitor simply never connects -- expected,
// not a bug.
function useLiveEventStream(active, apiBase, authToken) {
  const [messages, setMessages] = useState([]);
  const source = useRef(null);
  const { cabinSession, accessToken } = authToken || {};
  const token = cabinSession || accessToken;
  const tokenParam = cabinSession ? "cabin_session" : "access_token";

  useEffect(() => {
    if (!active || !apiBase || !token) { source.current?.close(); return; }
    const url = `${apiBase}/api/events/live?${tokenParam}=${encodeURIComponent(token)}`;
    try {
      source.current = new EventSource(url);
      source.current.addEventListener("cabin-event", (e) => {
        try {
          const data = JSON.parse(e.data);
          // seq is a per-message id so the log can key rows by message, not by position: a new message mounts one row
          // and leaves the others alone instead of renumbering every row below it.
          setMessages(prev => [{ ts: Date.now(), ...data, seq: (prev[0]?.seq ?? 0) + 1 }, ...prev].slice(0, 50));
        } catch {}
      });
      source.current.onerror = () => {};
    } catch {}
    return () => source.current?.close();
  }, [active, apiBase, token, tokenParam]);

  return messages;
}

// ─── Panel: Family Hub ─────────────────────────────────────────────────────
function FamilyHubLocationCard({ locId, locCfg, devices }) {
  const locDevices = devices.filter(d => !d.location || d.location === locId);
  const online  = locDevices.filter(d => d.state === "ONLINE").length;
  const alarm   = locDevices.filter(d => d.state === "ALARM").length;
  const offline = locDevices.filter(d => d.state === "OFFLINE").length;
  const total   = locDevices.length;
  const [tempUnit, toggleTempUnit] = useTempUnit();
  const tempSensors = locDevices.filter(d => d.type === "TEMPERATURE_SENSOR");

  const deployed = !!locCfg.apiBase;
  const stateColor = alarm > 0 ? "var(--state-alarm)" : online === total && total > 0 ? "var(--state-online)" : "var(--state-warning)";

  const quickLinks = [
    { label: "Home Assistant", url: locCfg.haUrl,      icon: Home },
    { label: "Zigbee2MQTT",   url: locCfg.z2mUrl,     icon: Radio },
    { label: "Grafana",       url: locCfg.grafanaUrl,  icon: BarChart2 },
    { label: "Node-RED",      url: locCfg.noderedUrl,  icon: Cpu },
  ];
  // Carry this app's active theme into Family Hub on link-out (same
  // ?theme= handoff ThemeProvider reads on load) -- the two apps live on
  // different subdomains so localStorage can't do this by itself.
  const { themeId } = useTheme();
  const familyHubUrl = locCfg.familyHubUrl
    ? `${locCfg.familyHubUrl}${locCfg.familyHubUrl.includes("?") ? "&" : "?"}theme=${themeId}`
    : locCfg.familyHubUrl;

  return (
    <div className="family-hub-card">
      <div className="family-hub-card-header">
        <span className="family-hub-location-label">{locCfg.label}</span>
        {deployed && (
          <span className="family-hub-state-dot" style={{ background: stateColor }} />
        )}
      </div>

      {!deployed ? (
        <div className="family-hub-placeholder">
          <Home size={28} opacity={0.25} />
          <p>Hub not yet deployed</p>
        </div>
      ) : (
        <>
          <div className="family-hub-device-summary">
            <span className="fh-stat fh-online">{online} online</span>
            {alarm   > 0 && <span className="fh-stat fh-alarm">{alarm} alarm</span>}
            {offline > 0 && <span className="fh-stat fh-offline">{offline} offline</span>}
            <span className="fh-stat fh-total">{total} total</span>
          </div>

          {tempSensors.length > 0 && (
            <div className="family-hub-temps">
              {tempSensors.map(s => (
                <div key={s.deviceId} className="fh-temp-row">
                  <Thermometer size={13} />
                  <span className="fh-temp-name">{s.name}</span>
                  <span className="fh-temp-val">
                    {fmtTemp(s.attributes?.temperature, tempUnit)}
                    {formatReading("humidity", s.attributes?.humidity) !== null && ` · ${readingText("humidity", s.attributes.humidity, "%")}`}
                  </span>
                </div>
              ))}
              <button className="btn-ghost btn-ghost-xs" onClick={toggleTempUnit}>°{tempUnit}</button>
            </div>
          )}

          {familyHubUrl && (
            <a href={familyHubUrl} target="_blank" rel="noreferrer" className="fh-launch-btn">
              Open Family Hub ↗
            </a>
          )}

          <div className="family-hub-links">
            {quickLinks.map(({ label, url, icon: Icon }) => (
              <a key={label} href={url} target="_blank" rel="noreferrer" className="fh-quick-link">
                <Icon size={12} /> {label} ↗
              </a>
            ))}
          </div>
          <div className="tailscale-hint">
            <Lock size={11} /> These are cabin-network admin tools — link only opens if you're on Tailscale.
          </div>
        </>
      )}
    </div>
  );
}

// Exported for src/App.test.jsx. Only id/label are required -- the
// connection URLs (apiBase/wsBase/grafanaUrl/noderedUrl/haUrl/
// frigateUrl/z2mUrl/familyHubUrl) are genuinely optional at creation
// time, since a brand-new physical location's stack usually doesn't
// exist yet when the place is first added (see PATCH /api/locations/
// {id} for filling them in later, same endpoint the live hub_locations
// URL fix used 2026-08-08).
const ADD_PLACE_FIELDS = [
  { key: "id",           label: "ID (slug)",       placeholder: "lakehouse", required: true },
  { key: "label",        label: "Display Name",    placeholder: "Lake House", required: true },
  { key: "apiBase",      label: "API Base URL",      placeholder: "https://api.example.com (fill in later if unknown)" },
  { key: "wsBase",       label: "WebSocket Base",    placeholder: "ws://... (fill in later if unknown)" },
  { key: "grafanaUrl",   label: "Grafana URL",       placeholder: "(fill in later if unknown)" },
  { key: "noderedUrl",   label: "Node-RED URL",      placeholder: "(fill in later if unknown)" },
  { key: "haUrl",        label: "Home Assistant URL", placeholder: "(fill in later if unknown)" },
  { key: "frigateUrl",   label: "Frigate URL",       placeholder: "(fill in later if unknown)" },
  { key: "z2mUrl",       label: "Zigbee2MQTT URL",   placeholder: "(fill in later if unknown)" },
  { key: "familyHubUrl", label: "Family Hub URL",    placeholder: "(fill in later if unknown)" },
];

function AddPlaceForm({ onCreated, onCancel, auth }) {
  const [form, setForm] = useState(() => Object.fromEntries(ADD_PLACE_FIELDS.map(f => [f.key, ""])));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  // W-32 (2026-10-04): POST /api/locations now needs a signed-in session. The
  // plain fetch this used to make carries no credential, so it would 401 for
  // everyone. `auth` is only ever omitted by a test exercising the fallback,
  // same convention as every other panel here.
  const doFetch = auth?.authedFetch || fetch;

  const update = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (!form.id.trim() || !form.label.trim()) {
      setError("ID and Display Name are required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const body = {};
      for (const [k, v] of Object.entries(form)) {
        if (v.trim()) body[k] = v.trim();
      }
      const res = await doFetch(`${LOCATIONS.cabin.apiBase}/api/locations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.status === 401 || res.status === 403) {
        throw new Error("Adding a place needs a signed-in household session. Sign in, then try again.");
      }
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `HTTP ${res.status}`);
      }
      onCreated();
    } catch (err) {
      setError(err.message || "Failed to create location.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="add-place-form" onSubmit={submit}>
      <div className="add-place-grid">
        {ADD_PLACE_FIELDS.map(f => (
          <label key={f.key} className="add-place-field">
            {f.label}{f.required && " *"}
            <input value={form[f.key]} onChange={update(f.key)} placeholder={f.placeholder} />
          </label>
        ))}
      </div>
      {error && <p className="add-place-error">{error}</p>}
      <div className="add-place-actions">
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving ? "Creating…" : "Create Place"}
        </button>
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

// Place-card order (Phase 7 §3): same client-side, per-browser
// localStorage pattern as Device Manager/Monitoring's own drag-reorder
// (useDraggableOrder, reused as-is) -- matches the user's own request
// ("the same way we allow re-ordering of devices"), not the
// server-persisted /api/locations/reorder endpoint hub_location's backend
// also exposes (built in §1b, still unused by any UI -- a server-synced
// order is a deliberate, separate future option, not what this
// implements).
export function FamilyHubPanel({ auth }) { // exported for src/App.test.jsx's reorder test
  const { devices } = useApp();
  const [tempUnit] = useTempUnit();
  const [reorderMode, setReorderMode] = useState(false);
  const [adding, setAdding] = useState(false);
  const [dragIdx, setDragIdx] = useState(null);
  const [overIdx, setOverIdx] = useState(null);
  const { ordered, reorder } = useDraggableOrder("order.places", Object.values(LOCATIONS));

  const onDragStart = (idx) => (e) => { setDragIdx(idx); e.dataTransfer.effectAllowed = "move"; };
  const onDragOver  = (idx) => (e) => { e.preventDefault(); setOverIdx(idx); };
  const onDrop      = (idx) => (e) => {
    e.preventDefault();
    if (dragIdx !== null) reorder(dragIdx, idx);
    setDragIdx(null); setOverIdx(null);
  };
  const onDragEnd   = () => { setDragIdx(null); setOverIdx(null); };

  return (
    <div data-panel="places" className="panel-content">
      <div className="panel-header-bar">
        <div className="panel-header-title">
          <h2>My Places</h2>
          <span className="panel-subtitle">Both locations at a glance</span>
        </div>
        <div className="header-actions">
          <button
            className={`btn-ghost ${adding ? "btn-ghost-active" : ""}`}
            onClick={() => { setAdding(a => !a); setReorderMode(false); }}>
            <UserPlus size={14}/> {adding ? "Cancel" : "Add Place"}
          </button>
          <button
            className={`btn-ghost ${reorderMode ? "btn-ghost-active" : ""}`}
            onClick={() => { setReorderMode(r => !r); setAdding(false); }}>
            <GripVertical size={14}/> {reorderMode ? "Done" : "Reorder"}
          </button>
        </div>
      </div>
      {/* 2026-10-13 (Nate): "On the Way" was only a small button on Devices. It is the
          thing you do before every trip, so it leads My Places. */}
      <section className="on-the-way-card" aria-label="On the Way">
        <div className="on-the-way-card-text">
          <strong>Heading to the cabin?</strong>
          <span>Tell it you are on the way. It starts the preheat and confirms the mech room temperature
            {mechRoomTemperature(devices) != null ? ` (now ${fmtTemp(mechRoomTemperature(devices), tempUnit)})` : ""}.</span>
        </div>
        <OnTheWayButton auth={auth} devices={devices} prominent />
      </section>
      {/* Found 2026-08-08 (user report, ahead of adding a real second
          location): the backend's full create/update/reorder/archive
          CRUD for hub_location (Phase 7 §1b) has existed since that
          work landed, but nothing in the frontend ever called
          POST /api/locations -- there was no way to add a place through
          the UI at all. AddPlaceForm below is that missing piece. */}
      {adding && (
        <AddPlaceForm
          auth={auth}
          onCreated={() => { setAdding(false); window.location.reload(); }}
          onCancel={() => setAdding(false)}
        />
      )}
      <div className={`family-hub-grid ${reorderMode ? "reorder-mode" : ""}`}>
        {ordered.map((cfg, idx) => {
          const isOver = reorderMode && overIdx === idx && dragIdx !== idx;
          return (
            <div key={cfg.id}
              className={`family-hub-card-wrap reorder-card ${isOver ? "drag-over-card" : ""}`}
              draggable={reorderMode}
              onDragStart={reorderMode ? onDragStart(idx) : undefined}
              onDragOver={reorderMode ? onDragOver(idx) : undefined}
              onDrop={reorderMode ? onDrop(idx) : undefined}
              onDragEnd={reorderMode ? onDragEnd : undefined}
            >
              {reorderMode && <GripVertical size={14} className="drag-handle family-hub-drag-handle" />}
              <FamilyHubLocationCard locId={cfg.id} locCfg={cfg} devices={devices} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

// What each way in is for, in one line. Anything configured that isn't listed
// (WireGuard, ZeroTier ...) still shows as a chip, just without a note. The SSH
// test runs first so "SSH via Tailscale" gets the SSH note, not Tailscale's.
const REMOTE_ACCESS_NOTES = [
  { test: /ssh/i, note: "Shell access over the private network: ssh <user>@<tailscale-name>. No SSH port is opened to the internet." },
  { test: /tailscale/i, note: "Private network for the app, SSH and admin tools. Nothing is exposed to the internet." },
  { test: /cloudflare/i, note: "Public HTTPS address for chosen pages (sign-in, share links) through an outbound tunnel. No open ports." },
];

// The ways into this instance, and what a new clone needs before it can be
// reached the same way. The same steps live in docs/REPLICATION.md (section 4).
export function RemoteAccessCard({ methods }) {
  return (
    <>
      <MetaChips items={methods} />
      <ul className="remote-access-notes">
        {methods.map(m => {
          const found = REMOTE_ACCESS_NOTES.find(n => n.test.test(m));
          return found ? <li key={m}><strong>{m}</strong> — {found.note}</li> : null;
        })}
      </ul>
      <details className="remote-access-clone">
        <summary>Connect a new clone</summary>
        <h4 className="platform-section-title">Before you start</h4>
        <ul className="remote-access-steps">
          <li>An always-on Linux host with Docker, running the app (docs/REPLICATION.md).</li>
          <li>A Tailscale account (the free tier is enough) with MagicDNS on, and your phone or laptop signed in to the same tailnet.</li>
          <li>The clone's LAN subnet (<code>ip route</code>), different from every other site's: two sites can't both advertise 192.168.1.0/24. Only needed to reach other LAN devices such as cameras; the hub itself is reachable by name without it.</li>
          <li>Optional, for a public address: a domain on Cloudflare and a tunnel token.</li>
        </ul>
        <h4 className="platform-section-title">Run on the clone's host</h4>
        <code className="code-block code-block-scroll">{`curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up --ssh --accept-routes \\
  --hostname=<site>-hub \\
  --advertise-routes=<subnet>/24`}</code>
        <h4 className="platform-section-title">Change before running</h4>
        <ul className="remote-access-steps">
          <li><code>{"<site>-hub"}</code>: the clone's own name, for example <code>home-hub</code>. The app reaches a site at that name (<code>VITE_&lt;SITE&gt;_API_BASE</code>, for example <code>http://home-hub:8080</code>).</li>
          <li><code>{"<subnet>/24"}</code>: the clone's LAN, for example <code>192.168.4.0/24</code>. Delete that line if you don't need LAN devices.</li>
          <li><code>--ssh</code> turns on <code>{"ssh <user>@<site>-hub"}</code>. Remove it to keep SSH off Tailscale.</li>
        </ul>
        <h4 className="platform-section-title">Then</h4>
        <ol className="remote-access-steps">
          <li>Open the sign-in link the command prints.</li>
          <li>In the Tailscale admin console, approve the advertised route (Machines → the host → Edit route settings).</li>
          <li>Run <code>tailscale status</code>, then open the clone's app by its name from a device on the tailnet.</li>
          <li>Set <code>CABIN_INSTANCE_REMOTE_ACCESS=Tailscale</code> (add <code>,Cloudflare Tunnel</code> if you use one) in the clone's <code>.env</code> and redeploy, so this card lists it.</li>
        </ol>
      </details>
    </>
  );
}

// ─── Panel: Config ──────────────────────────────────────────────────────
// Exported for src/App.test.jsx's rename/dynamic-config-fields test.
export function FamilyConfigPanel({ auth }) {
  const { config, locationCfg } = useApp();
  const haUrl = locationCfg?.haUrl || LOCATIONS.cabin.haUrl;
  const remoteAccessMethods = (config?.remoteAccess || "Tailscale")
    .split(",").map(s => s.trim()).filter(Boolean);
  const configHeights = useConfigHeights();
  return (
    <div data-panel="config" className="panel-content">
      <div className="panel-header-bar"><h2>Configuration</h2></div>
      <ConfigHeights.Provider value={configHeights}>
      <div className="config-grid">
        {!auth?.demo && <ConfigCard title="Google Account" icon={Home}>
          {auth?.userEmail ? (
            <>
              <p className="config-desc">Signed in as {auth.userEmail}.</p>
              <button className="btn-secondary" onClick={auth.signIn}>Switch Google Account</button>
            </>
          ) : (
            <>
              <p className="config-desc">Not signed in — Camera Events and Opportunities require Google sign-in.</p>
              <button className="btn-secondary" onClick={auth?.signIn}>Sign in with Google</button>
            </>
          )}
          <p className="config-hint">
            Switching only grants entry if the account is already in this instance's OAuth
            allowlist (ADMIN_EMAILS) — see ROADMAP.md's "Template Configuration Fields" for how
            to add accounts when cloning this app. Signing in as an account that isn't currently
            signed into Google in this browser is tracked as a roadmap item, not yet supported here.
          </p>
          <a href={`${haUrl}/config/integrations`} target="_blank" rel="noreferrer" className="btn-secondary">
            Manage Home Assistant's Google integration&nbsp;↗
          </a>
          <div className="tailscale-hint">
            <Lock size={11} /> Won't load off Tailscale — Home Assistant admin is cabin-network-only.
          </div>
        </ConfigCard>}
        <ConfigCard title="Notification Preferences" icon={AlertTriangle}>
          <p className="config-desc">Backend CRITICAL events use the configured notification channel.</p>
          <p className="config-hint">
            The backend channel is deploy-time configuration. Home Assistant and Node-RED own their
            own automation delivery paths; review each source in Rules &amp; Alerts rather than assuming
            one switch configures all three.
          </p>
        </ConfigCard>
        <ConfigCard title="Remote Access" icon={Wifi}>
          <RemoteAccessCard methods={remoteAccessMethods} />
        </ConfigCard>
        {!auth?.demo && <ConfigCard title="Guest Access" icon={Link2} entry={{ summary: "Links for sharing a read-only look at the cabin.", action: "Review or add links" }}>
          <GuestAccessCard auth={auth} />
        </ConfigCard>}
        {!auth?.demo && <ConfigCard title="AcmeOptix by ImpressiveLLC" icon={Link2} wide>
          <RoofSpecOwnerCard auth={auth} />
        </ConfigCard>}
        {!auth?.demo && <ConfigCard title="Managed Users" icon={UserPlus} entry={{ summary: "People who sign in without a Google account.", action: "Review or add people" }}>
          <ManagedUsersCard auth={auth} />
        </ConfigCard>}
        {!auth?.demo && <ConfigCard title="Location Roles" icon={UserPlus} entry={{ summary: "Who counts as present at each location.", action: "Review roles" }}>
          <LocationRolesCard auth={auth} />
        </ConfigCard>}
        <ConfigCard title="Platform" icon={Cpu} wide>
          <p className="config-desc">{config?.platformName || "Orchestration Platform"}</p>
          <p className="config-hint">{config?.platform || "Not configured — set CABIN_INSTANCE_PLATFORM"}</p>
          <PlatformInfoCard auth={auth} />
        </ConfigCard>
      </div>
      </ConfigHeights.Provider>
    </div>
  );
}

// W-38 slice 2 (D24): who is primary and who is maintenance at each location. ADMINISTRATOR-only on the server
// (GET/PUT /api/presence/roles); a non-admin sees a plain message, like PlatformInfoCard. Primary counts as presence;
// maintenance is a guest (arrival recorded, not counted). A person who is publishing presence but is not listed yet is
// still counted and shows under "Counted but not assigned" until given a role. The siren gate is Node-RED/HA, not this.
export function LocationRolesCard({ auth }) {
  const [data, setData] = useState(null);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(null); // the row whose Remove is awaiting confirmation
  const [personId, setPersonId] = useState("");
  const [location, setLocation] = useState(Object.keys(LOCATIONS)[0] || "cabin");
  const [newRoles, setNewRoles] = useState({ primary: true, maintenance: false });
  const doFetch = auth?.authedFetch || fetch;
  const apiBase = LOCATIONS.cabin.apiBase;
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  // Focus follows the action so a keyboard or screen-reader user is never left on a control that has gone: after Remove it
  // moves to Confirm, after Cancel back to that row's Remove, after a confirmed removal to the next row's Remove (or the card top).
  const [focusId, setFocusId] = useState(null);
  useEffect(() => {
    if (focusId) { document.getElementById(focusId)?.focus(); setFocusId(null); }
  }, [focusId, data, removing]);

  const load = useCallback(() => doFetch(`${apiBase}/api/presence/roles`)
    .then(async r => {
      if (!alive.current) return;
      if (r.status === 403) { setForbidden(true); return; }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const body = await r.json();
      // A response without the expected lists (an older backend mid-deploy) reads as empty, never a crash.
      if (!alive.current) return;
      setData({
        assignments: Array.isArray(body?.assignments) ? body.assignments : [],
        unregisteredCounted: Array.isArray(body?.unregisteredCounted) ? body.unregisteredCounted : [],
      });
      setError(null);
    })
    .catch(err => { if (alive.current) setError(err.message); }), [doFetch, apiBase]);

  useEffect(() => { load(); }, [load]);

  // Resolves true when the server accepted the change, so a caller can keep what the admin typed after a refusal.
  const save = async (person, loc, roles, saidAfter) => {
    setSaving(true);
    setNotice("");
    try {
      const r = await doFetch(`${apiBase}/api/presence/roles`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personId: person, location: loc, roles }),
      });
      if (!r.ok) {
        const body = await r.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${r.status}`);
      }
      await load();
      if (alive.current) { setError(null); setNotice(saidAfter); }
      return true;
    } catch (err) {
      if (alive.current) setError(err.message);
      return false;
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  if (forbidden) return <p className="config-desc">Admin access required to assign location roles.</p>;
  if (!data) return <p className="config-desc">{error ? `Couldn't load location roles: ${error}` : "Loading..."}</p>;

  const sentence = (person, loc, roles) => roles.length === 0
    ? `${person} at ${loc} has no role.`
    : `${person} at ${loc} is now ${roles.join(" and ")}.`;
  // The last ticked box is disabled: emptying the list is a removal, which has its own confirmed Remove button.
  const toggle = (a, role) => {
    const has = a.roles.includes(role);
    if (has && a.roles.length === 1) return;
    const roles = has ? a.roles.filter(r => r !== role) : [...a.roles, role];
    save(a.personId, a.location, roles, sentence(a.personId, a.location, roles));
  };
  const chosen = Object.entries(newRoles).filter(([, on]) => on).map(([role]) => role);
  const existing = data.assignments.find(a => a.personId === personId.trim() && a.location === location);
  // The backend counts and flags a person with no role, whichever role they had: removal never stops anyone counting.
  const removeConsequence = (a) =>
    `Removing leaves ${a.personId} with no role at ${a.location}: their signals are still counted as presence, and they are listed as counted but not assigned until a role is set again.`;
  const rowKey = (a) => `${a.location}:${a.personId}`;
  const idOf = (prefix, a) => `${prefix}-${rowKey(a).replace(/[^a-zA-Z0-9_-]/g, "_")}`;

  return (
    <>
      <p className="config-desc" id="location-roles-top" tabIndex={-1}>
        Primary people are the active users of a location: their phone counts as presence. Maintenance people establish and
        look after a location: they are a guest for presence, so an arrival is recorded as a visit and not counted.
      </p>
      <p role="status" aria-live="polite" className={notice ? "action-result" : "config-hint"}>{notice}</p>
      {error && <p className="action-result action-error" role="alert">{error}</p>}
      {data.unregisteredCounted.length > 0 && (
        <section aria-label="Counted but not assigned">
          <h4 className="platform-section-title">Counted but not assigned</h4>
          <p className="config-hint">Still counted as present, so nothing stops being recognized, until you give them a role.</p>
          <div className="guest-access-list">
            {data.unregisteredCounted.map(p => (
              <div className="guest-access-row" key={`${p.location}:${p.personId}`}>
                <span><strong>{p.personId}</strong> at {p.location}</span>
                <span className="managed-users-row-actions">
                  <button className="btn-secondary" disabled={saving} aria-label={`Make ${p.personId} primary at ${p.location}`}
                    onClick={() => save(p.personId, p.location, ["primary"], sentence(p.personId, p.location, ["primary"]))}>Make primary</button>
                  <button className="btn-secondary" disabled={saving} aria-label={`Make ${p.personId} maintenance at ${p.location}`}
                    onClick={() => save(p.personId, p.location, ["maintenance"], sentence(p.personId, p.location, ["maintenance"]))}>Make maintenance</button>
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
      <section aria-label="Assigned roles">
        <h4 className="platform-section-title">Assigned</h4>
        {data.assignments.length === 0 ? (
          <p className="config-hint">No one is assigned yet. People publishing presence are still counted, and listed above as not assigned.</p>
        ) : (
          <table className="platform-info-table">
            <thead><tr><th>Person</th><th>Location</th><th>Primary</th><th>Maintenance</th><th></th></tr></thead>
            <tbody>
              {data.assignments.map(a => (
                <React.Fragment key={`${a.location}:${a.personId}`}>
                <tr>
                  <td>{a.personId}</td>
                  <td>{a.location}</td>
                  {["primary", "maintenance"].map(role => {
                    const last = a.roles.includes(role) && a.roles.length === 1;
                    return (
                      <td key={role}>
                        <input type="checkbox" disabled={saving || last} checked={a.roles.includes(role)}
                          title={last ? "A person needs at least one role. Use Remove to take them out." : undefined}
                          aria-describedby={last ? "location-roles-last-hint" : undefined}
                          aria-label={`${a.personId} ${role} at ${a.location}`} onChange={() => toggle(a, role)} />
                      </td>
                    );
                  })}
                  <td>
                    <button className="btn-ghost" id={idOf("remove", a)} disabled={saving || removing === rowKey(a)}
                      aria-label={`Remove ${a.personId} at ${a.location}`}
                      onClick={() => { setRemoving(rowKey(a)); setFocusId(idOf("confirm", a)); }}>Remove</button>
                  </td>
                </tr>
                {removing === rowKey(a) && (
                  <tr key={`${rowKey(a)}:confirm`}>
                    <td colSpan={5}>
                      <div role="group" aria-label={`Confirm removing ${a.personId} at ${a.location}`}>
                        <p className="config-hint">{removeConsequence(a)}</p>
                        <button className="btn-danger" id={idOf("confirm", a)} disabled={saving}
                          onClick={async () => {
                            const i = data.assignments.findIndex(x => rowKey(x) === rowKey(a));
                            const next = data.assignments[i + 1] || data.assignments[i - 1];
                            if (await save(a.personId, a.location, [], `${a.personId} at ${a.location} was removed.`)) {
                              setRemoving(null);
                              setFocusId(next ? idOf("remove", next) : "location-roles-top");
                            }
                          }}>
                          Confirm remove
                        </button>{" "}
                        <button className="btn-ghost" onClick={() => { setRemoving(null); setFocusId(idOf("remove", a)); }}>Cancel</button>
                      </div>
                    </td>
                  </tr>
                )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        )}
        {data.assignments.length > 0 && (
          <p className="config-hint" id="location-roles-last-hint">
            A person always keeps at least one role here, so the last ticked box is locked. To take someone out, use Remove.
          </p>
        )}
      </section>
      <section aria-label="Assign a role">
        <h4 className="platform-section-title">Assign a person</h4>
        <div className="guest-access-form">
          <input aria-label="Person id" placeholder="person id, e.g. nate" value={personId} onChange={e => setPersonId(e.target.value)} />
          <select aria-label="Location" value={location} onChange={e => setLocation(e.target.value)}>
            {Object.keys(LOCATIONS).map(id => <option key={id} value={id}>{id}</option>)}
          </select>
          {["primary", "maintenance"].map(role => (
            <label key={role}>
              <input type="checkbox" checked={newRoles[role]} onChange={e => setNewRoles({ ...newRoles, [role]: e.target.checked })} /> {role}
            </label>
          ))}
          <button className="btn-secondary" disabled={saving || !personId.trim() || chosen.length === 0}
            onClick={async () => {
              // Adds to what the person already holds there; it never takes a role away.
              const roles = [...new Set([...(existing ? existing.roles : []), ...chosen])];
              if (await save(personId.trim(), location, roles, sentence(personId.trim(), location, roles))) setPersonId("");
            }}>Assign</button>
        </div>
        <p className="config-hint">
          {existing
            ? `${existing.personId} already holds ${existing.roles.join(" and ")} at ${location}; the ticked roles are added to those.`
            : "The ticked roles are added to any the person already holds at that location."}
          {" "}Locations are the fixed cabin and home pair for now.
        </p>
      </section>
    </>
  );
}

// Bug #5 (2026-09 bug sprint): admin-only versions + hardware catalog + AI
// disclosure. GET /api/system/platform-info is ADMINISTRATOR-gated server
// side (see SystemController) -- a non-admin viewer sees a plain "admin
// access required" message rather than a raw 403/error, same graceful
// degradation style as GuestAccessCard's own error handling.
function PlatformInfoCard({ auth }) {
  const [info, setInfo] = useState(null);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState(null);
  const doFetch = auth?.authedFetch || fetch;
  const apiBase = LOCATIONS.cabin.apiBase;

  useEffect(() => {
    let cancelled = false;
    doFetch(`${apiBase}/api/system/platform-info`)
      .then(async r => {
        if (cancelled) return;
        if (r.status === 403) { setForbidden(true); return; }
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        setInfo(await r.json());
      })
      .catch(err => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [doFetch, apiBase]);

  if (forbidden) {
    return <p className="config-desc">Admin access required to view versions and hardware.</p>;
  }
  if (error) {
    return <p className="config-desc">Couldn't load platform info: {error}</p>;
  }
  if (!info) {
    return <p className="config-desc">Loading…</p>;
  }

  return (
    <>
      {info.specs && <PlatformSpecsSummary specs={info.specs} />}
      <div className="platform-sections">
      {info.specs ? info.specs.groups.map(group => <PlatformSpecGroup key={group.id} group={group} />) : (
        // A backend that predates the full specs (mid-deploy) still sends the five live versions.
        <section aria-label="Software">
          <h4 className="platform-section-title">Software</h4>
          <table className="platform-info-table">
            <tbody>
              {Object.entries(info.versions || {}).map(([key, value]) => (
                <tr key={key}><td>{VERSION_LABELS[key] || key}</td><td>{value}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <section aria-label="Hardware">
        <h4 className="platform-section-title">Hardware</h4>
        <table className="platform-info-table">
          <tbody>
            {(info.hardware || []).map(row => (
              <tr key={row.category}><td>{row.category}</td><td>{row.description}</td></tr>
            ))}
          </tbody>
        </table>
      </section>
      {info.aiDisclosure && (
        <section className="platform-section-wide" aria-label="AI inference">
          <div className="tailscale-hint">
            <Info size={11} /> AI inference: {info.aiDisclosure.model} — {info.aiDisclosure.hostedWhere}, {info.aiDisclosure.networkExposure}. {info.aiDisclosure.dataHandling}
          </div>
        </section>
      )}
      </div>
    </>
  );
}

// How firmly each version is fixed. Pinned needs no flag; the rest are what may need
// maintenance, so they are the ones that say so.
const SPEC_TRACKS = {
  series: { label: "patches float", title: "Only the major or minor version is fixed; patch releases arrive on their own." },
  floating: { label: "floats", title: "Follows latest, stable or main: what runs depends on when it was last pulled." },
  unmanaged: { label: "not in Git", title: "Installed on the host by hand and not pinned anywhere in the repo." },
};

// Everything versioned that the platform is built from or runs on: platform-specs.yaml in the
// backend, kept in step with the repo by PlatformSpecsGuardTest. Server-side data, so this only
// lays it out.
function PlatformSpecsSummary({ specs }) {
  const c = specs.counts || {};
  return (
    <div className="spec-summary meta-chips" aria-label="Version summary">
      <span className="meta-chip">{specs.total} components</span>
      <span className="meta-chip">{c.pinned || 0} pinned</span>
      <span className="meta-chip">{c.series || 0} patches float</span>
      <span className={`meta-chip${c.floating ? " spec-chip-warn" : ""}`}>{c.floating || 0} float on latest</span>
      <span className="meta-chip">{c.unmanaged || 0} not pinned in Git</span>
    </div>
  );
}

function PlatformSpecGroup({ group }) {
  return (
    <details className="spec-group" open>
      <summary className="platform-section-title">{group.label} <span className="spec-count">{group.items.length}</span></summary>
      <table className="platform-info-table spec-table">
        <tbody>
          {group.items.map(item => {
            const track = SPEC_TRACKS[item.track];
            const shown = item.running || item.declared;
            return (
              <tr key={item.id} className={`spec-row spec-${item.track}`}>
                <td>
                  <div className="spec-name">{item.name}</div>
                  {item.note && <div className="spec-note">{item.note}</div>}
                </td>
                <td className="spec-version">
                  <div className="spec-shown">{shown}</div>
                  {item.running && item.running !== item.declared && <div className="spec-sub">declared {item.declared}</div>}
                  {!item.running && item.liveProbe && <div className="spec-sub">not reachable now</div>}
                  {item.locked && <div className="spec-sub">locked at {item.locked}</div>}
                </td>
                <td className="spec-track">
                  {track && <span className={`meta-chip spec-chip-${item.track}`} title={track.title}>{track.label}</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </details>
  );
}

const VERSION_LABELS = {
  cabinBackend: "Cabin Backend",
  homeAssistant: "Home Assistant",
  zigbee2mqtt: "Zigbee2MQTT",
  ollama: "Ollama",
  mqttBroker: "MQTT Broker",
};

// Tier 1 guest share links -- see the plan's "Guest Access Model" section
// and CabinAccessTokenService's own doc. Built for the concrete case of an
// insurance adjuster and their remediation team (no Google account)
// needing read-only current-conditions visibility for an active claim.
// The full link (with its bearer secret) is shown here exactly once, right
// after creation -- GET /api/access-tokens deliberately never returns the
// secret back out, matching how a real invite link should behave.
const GUEST_SCOPE_OPTIONS = [
  ["dashboard", "Dashboard"],
  ["device_states", "Device states"],
  ["alerts_read", "Alerts"],
  ["observations_read", "Historical readings"],
];

// Owner side of the Roof Monitoring page: make a comment-only link for the
// roofer (scope "roof_spec" -- it can read the thread and post a comment, and
// nothing else), and read/reply to the thread in place.
export function RoofSpecOwnerCard({ auth }) { // exported for src/RoofSpecPage.test.jsx
  const doFetch = auth?.authedFetch || fetch;
  const apiBase = LOCATIONS.cabin.apiBase;
  const [label, setLabel] = useState("");
  const [days, setDays] = useState("60");
  const [link, setLink] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(false); // mount (and fetch) the thread only once opened
  const create = async () => {
    setError(null); setLink(null);
    try {
      const r = await doFetch(`${apiBase}/api/access-tokens`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: label.trim(), scope: ["roof_spec"], expiresInDays: days.trim() ? Number(days) : null }),
      });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.message || b.error || `HTTP ${r.status}`);
      setLink(`${window.location.origin}/roof/${b.token}`);
      setLabel("");
    } catch (err) { setError(err.message); }
  };
  return (
    <>
      <p className="config-desc">Roof Monitoring page for the Collins roof. A link made here can read the page and post comments or answers, and nothing else in the app.</p>
      <div className="guest-access-form">
        <input value={label} placeholder="Name shown on their comments, e.g. Aaron Ogdahl, Collins" onChange={e => setLabel(e.target.value)} />
        <label className="guest-access-expiry">Expires in <input type="number" min="1" value={days} onChange={e => setDays(e.target.value)} /> days (blank = never)</label>
        <button className="btn-primary" onClick={create} disabled={!label.trim()}>Create roof page link</button>
        {error && <p className="action-result action-error">Not created: {error}</p>}
      </div>
      {link && (
        <div className="guest-access-new-link">
          <strong>Link created. Copy it now, it won't be shown again:</strong>
          <code>{link}</code>
          <button className="btn-ghost" onClick={() => navigator.clipboard?.writeText(link)}>Copy</button>
        </div>
      )}
      <p className="config-hint">Revoke it from the Guest Access list above.</p>
      <details onToggle={e => setOpen(e.currentTarget.open)}>
        <summary>Open the page and its comments</summary>
        {open && <RoofSpecPage owner authedFetch={doFetch} apiBase={apiBase} />}
      </details>
    </>
  );
}

// Access link usage tracking (HO-2026-10-29): which panel a recorded request belongs to.
const ACCESS_PANELS = [
  ["/api/events/telemetry-history", "Sensor History"],
  ["/api/events/reported-fields", "Sensor History"],
  ["/api/alerts", "Alerts"],
  ["/api/rules", "Rules"],
  ["/api/devices", "Devices"],
  ["/api/dashboard", "Dashboard"],
  ["/api/roof-spec", "Roof Monitoring"],
  ["/api/presence", "Presence"],
  ["/api/security", "Presence"],
];

export function accessRoutePanel(route) { // exported for src/DemoAccess.test.jsx
  if (route === "page_open") return "Opened the link";
  const hit = ACCESS_PANELS.find(([prefix]) => route === prefix || route.startsWith(prefix + "/"));
  return hit ? hit[1] : "Other";
}

export function describeLinkUsage(token) { // exported for src/DemoAccess.test.jsx
  if (!token.lastUsedAt) return "Never opened";
  const opens = Number(token.useCount) || 0;
  return `Last opened ${formatStopTime(token.lastUsedAt)} · ${opens} ${opens === 1 ? "open" : "opens"}`;
}

export function AccessActivity({ id, doFetch, apiBase }) { // exported for src/DemoAccess.test.jsx
  const [events, setEvents] = useState(null);
  const [failed, setFailed] = useState(false);
  const load = () => {
    if (events || failed) return;
    doFetch(`${apiBase}/api/access-tokens/${id}/activity?days=30`)
      .then(r => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))
      .then(body => setEvents(Array.isArray(body) ? body : []))
      .catch(() => setFailed(true));
  };
  return (
    <details className="guest-access-activity" onToggle={e => { if (e.target.open) load(); }}>
      <summary>View activity</summary>
      {failed && <p className="config-hint">Could not load activity.</p>}
      {!failed && events === null && <p className="config-hint">Loading…</p>}
      {events && events.length === 0 && <p className="config-hint">No activity recorded in the last 30 days.</p>}
      {events && events.length > 0 && (
        <table className="guest-access-activity-table">
          <thead><tr><th>Time</th><th>Panel</th><th>Status</th><th>Times</th></tr></thead>
          <tbody>
            {events.map(ev => (
              <tr key={ev.id}>
                <td>{formatStopTime(ev.occurredAt)}</td>
                <td>{accessRoutePanel(ev.route)}</td>
                <td>{ev.status}</td>
                <td>{ev.hits}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  );
}

export function GuestAccessCard({ auth }) { // exported for src/DemoAccess.test.jsx
  const [tokens, setTokens] = useState([]);
  const [label, setLabel] = useState("");
  const [scope, setScope] = useState({ dashboard: true, device_states: true, alerts_read: true, observations_read: true });
  const [expiresInDays, setExpiresInDays] = useState("30");
  const [creating, setCreating] = useState(false);
  const [newLink, setNewLink] = useState(null);
  const [error, setError] = useState(null);
  const [forbidden, setForbidden] = useState(false);
  const doFetch = auth?.authedFetch || fetch;
  const apiBase = LOCATIONS.cabin.apiBase;

  const refresh = useCallback(() => {
    doFetch(`${apiBase}/api/access-tokens`)
      .then(r => { if (r.status === 403) setForbidden(true); return r.ok ? r.json() : []; })
      .then(body => setTokens(Array.isArray(body) ? body : []))
      .catch(() => {});
  }, [doFetch, apiBase]);

  useEffect(() => { refresh(); }, [refresh]);

  const create = async () => {
    if (!label.trim()) return;
    setCreating(true);
    setError(null);
    setNewLink(null);
    const selectedScope = Object.entries(scope).filter(([, v]) => v).map(([k]) => k);
    try {
      const response = await doFetch(`${apiBase}/api/access-tokens`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: label.trim(),
          scope: selectedScope,
          expiresInDays: expiresInDays.trim() ? Number(expiresInDays) : null,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || body.error || `HTTP ${response.status}`);
      setNewLink(`${window.location.origin}/view/${body.token}`);
      setLabel("");
      refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setCreating(false);
    }
  };

  const revoke = async (id) => {
    await doFetch(`${apiBase}/api/access-tokens/${id}`, { method: "DELETE" });
    refresh();
  };

  const rows = tokens.map(t => ({ t, status: shareLinkStatus(t) }));
  const activeTokens = rows.filter(r => r.status.active);
  const pastTokens = rows.filter(r => !r.status.active);
  const renderRow = ({ t, status }) => (
    <div key={t.id} className={`guest-access-row ${status.active ? "" : "guest-access-revoked"}`}>
      <div>
        <strong>{t.label}</strong>
        {t.scope?.includes("demo") && <span className="state-badge demo-badge">Demo</span>}
        <span className="config-hint">
          {t.scope?.includes("demo") ? "Full app, read-only" : t.scope.join(", ")} · {status.text}
        </span>
        {t.scope?.includes("demo") && <span className="config-hint guest-access-usage">{describeLinkUsage(t)}</span>}
        {t.scope?.includes("demo") && <AccessActivity id={t.id} doFetch={doFetch} apiBase={apiBase} />}
      </div>
      {status.active
        ? <button className="btn-danger" onClick={() => revoke(t.id)}>Revoke</button>
        : <span className="config-hint">{status.badge}</span>}
    </div>
  );

  if (forbidden) return <p className="config-hint">Only an administrator can create and manage access links.</p>;

  return (
    <>
      <DemoLinkSection doFetch={doFetch} apiBase={apiBase} onCreated={refresh} />

      <h4 className="guest-access-subhead">Other share links</h4>
      <p className="config-desc">A convenience view of what is open without signing in (D14), for sharing a look with someone who has no Google account: an insurance adjuster, a tradesperson. Read-only.</p>
      <div className="guest-access-form">
        <input value={label} placeholder="Label, e.g. Insurance Claim Sep 2026"
          onChange={e => setLabel(e.target.value)} />
        <div className="guest-access-scope">
          {GUEST_SCOPE_OPTIONS.map(([key, text]) => (
            <label key={key}>
              <input type="checkbox" checked={scope[key]}
                onChange={() => setScope(s => ({ ...s, [key]: !s[key] }))} /> {text}
            </label>
          ))}
        </div>
        <label className="guest-access-expiry">
          Expires in <input type="number" min="1" value={expiresInDays} onChange={e => setExpiresInDays(e.target.value)} /> days (blank = never)
        </label>
        <button className="btn-primary" onClick={create} disabled={creating || !label.trim()}>
          {creating ? "Creating…" : "Create link"}
        </button>
        {error && <p className="action-result action-error">Not created: {error}</p>}
      </div>

      {newLink && (
        <div className="guest-access-new-link">
          <strong>Link created — copy it now, it won't be shown again:</strong>
          <code>{newLink}</code>
          <button className="btn-ghost" onClick={() => navigator.clipboard?.writeText(newLink)}>Copy</button>
        </div>
      )}

      <div className="guest-access-list">
        {tokens.length === 0 && <p className="config-hint">No share links yet.</p>}
        {tokens.length > 0 && activeTokens.length === 0 && <p className="config-hint">No active share links.</p>}
        {activeTokens.map(renderRow)}
      </div>
      {pastTokens.length > 0 && (
        <details className="guest-access-history">
          <summary>History: {pastTokens.length} revoked or expired</summary>
          <div className="guest-access-list">{pastTokens.map(renderRow)}</div>
        </details>
      )}
    </>
  );
}

// Exact local date and time, with the time zone, so whoever creates a link
// knows the precise moment it stops working rather than just a day.
export function formatStopTime(value) { // exported for src/DemoAccess.test.jsx
  return new Date(value).toLocaleString(undefined, {
    weekday: "short", year: "numeric", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });
}

export function shareLinkStatus(token, now = Date.now()) { // exported for src/DemoAccess.test.jsx
  if (token.revokedAt) {
    return { active: false, badge: "Revoked", text: `revoked ${formatStopTime(token.revokedAt)}` };
  }
  if (!token.expiresAt) return { active: true, text: "no expiry" };
  const at = new Date(token.expiresAt).getTime();
  return at <= now
    ? { active: false, badge: "Expired", text: `stopped working ${formatStopTime(at)}` }
    : { active: true, text: `stops working ${formatStopTime(at)}` };
}

export const DEMO_LINK_DEFAULT_DAYS = 30;

// D22 / UC-9: the one place an admin creates a link for someone evaluating
// the product. A demo link holds the "demo" scope only (the backend rejects
// a mix) and always has an end time: the lifetime field is required here,
// and the exact moment the link stops working is shown before creating,
// right after creating (from the server's own expiresAt), and in the list.
export function DemoLinkSection({ doFetch, apiBase, onCreated }) { // exported for src/DemoAccess.test.jsx
  const [label, setLabel] = useState("");
  const [days, setDays] = useState(String(DEMO_LINK_DEFAULT_DAYS));
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(null); // { link, expiresAt }
  const [error, setError] = useState(null);

  const dayCount = Number(days);
  const daysValid = Number.isInteger(dayCount) && dayCount >= 1;
  const previewStop = daysValid ? formatStopTime(Date.now() + dayCount * 24 * 60 * 60 * 1000) : null;

  const create = async () => {
    if (!label.trim() || !daysValid) return;
    setCreating(true);
    setError(null);
    setCreated(null);
    try {
      const response = await doFetch(`${apiBase}/api/access-tokens`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: label.trim(), scope: ["demo"], expiresInDays: dayCount }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || body.error || `HTTP ${response.status}`);
      setCreated({ link: `${window.location.origin}/demo/${body.token}`, expiresAt: body.expiresAt });
      setLabel("");
      onCreated?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="demo-link-section">
      <h4 className="guest-access-subhead">Demo link for product evaluation</h4>
      <p className="config-desc">
        Give someone who is evaluating the product (a prospective user, an insurance agent, a contractor)
        the real app, read-only, with no account or sign-in. Cameras, locks, motion and door sensors, and
        phones show as "{HIDDEN_FOR_DEMO}". Monitoring, alerts, automations and today's history show as they do for you.
        Any signed-in admin can create and revoke these links.
      </p>
      <ol className="demo-link-steps">
        <li>Name the link after the person and why they're looking, for example "Agent evaluation – Jane Doe".</li>
        <li>Choose how many days it lives. It stops working automatically at the time shown below; nobody has to remember to turn it off.</li>
        <li>Create it and copy the link straight away. It's shown only once.</li>
        <li>Send it. To end it before the scheduled time, press Revoke in the list below.</li>
      </ol>
      <div className="guest-access-form">
        <input value={label} placeholder="Who and why, e.g. Agent evaluation – Jane Doe"
          aria-label="Demo link label" onChange={e => setLabel(e.target.value)} />
        <label className="guest-access-expiry">
          Lives for <input type="number" min="1" step="1" required aria-label="Demo link lifetime in days"
            value={days} onChange={e => setDays(e.target.value)} /> days
        </label>
        <p className="config-hint demo-link-stop" data-testid="demo-stop-preview">
          {daysValid
            ? <>If created now, it stops working on <strong>{previewStop}</strong>.</>
            : "Enter a whole number of days, 1 or more. A demo link always has an end date."}
        </p>
        <button className="btn-primary" onClick={create} disabled={creating || !label.trim() || !daysValid}>
          {creating ? "Creating…" : "Create demo link"}
        </button>
        {error && <p className="action-result action-error">Not created: {error}</p>}
      </div>

      {created && (
        <div className="guest-access-new-link">
          <strong>Demo link created — copy it now, it won't be shown again:</strong>
          <code>{created.link}</code>
          <button className="btn-ghost" onClick={() => navigator.clipboard?.writeText(created.link)}>Copy</button>
          {created.expiresAt && (
            <p className="config-hint" data-testid="demo-created-stop">
              It stops working on <strong>{formatStopTime(created.expiresAt)}</strong>. After that, anyone opening
              it sees "This link is no longer active." It stays in the list below, marked Expired, as a record.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// Tier 2 managed users (WSJF #3, D12) -- admin CRUD for a household
// member/collaborator without a Google account, who signs in via a
// one-time emailed magic link (see MagicLinkLanding) instead. Structurally
// mirrors GuestAccessCard just above (list + create form + per-row action),
// but the lifecycle here is standing enrollment rather than a share link:
// deactivate/reactivate instead of revoke (matching this project's
// non-destructive-by-default convention -- ManagedUser's own doc), and an
// explicit "Invite" action that (re-)sends the magic link on demand rather
// than showing a one-time secret at creation time -- creating a managed
// user and inviting them are deliberately separate steps here, since an
// admin may want to fix a typo'd email before the first email ever sends.
const MANAGED_USER_ROLE_OPTIONS = [
  ["VIEWER", "Viewer (read-only)"],
  ["HOUSEHOLD_MEMBER", "Household member (read/write)"],
];

function ManagedUsersCard({ auth }) {
  const [users, setUsers] = useState([]);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("VIEWER");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState(null);
  const [actionResult, setActionResult] = useState(null);
  const [forbidden, setForbidden] = useState(false);
  const doFetch = auth?.authedFetch || fetch;
  const apiBase = LOCATIONS.cabin.apiBase;

  const refresh = useCallback(() => {
    doFetch(`${apiBase}/api/managed-users`)
      .then(r => { if (r.status === 403) setForbidden(true); return r.ok ? r.json() : []; })
      .then(body => setUsers(Array.isArray(body) ? body : []))
      .catch(() => {});
  }, [doFetch, apiBase]);

  useEffect(() => { refresh(); }, [refresh]);

  const create = async () => {
    if (!email.trim() || !name.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const response = await doFetch(`${apiBase}/api/managed-users`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), name: name.trim(), role }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || body.error || `HTTP ${response.status}`);
      setEmail("");
      setName("");
      setRole("VIEWER");
      refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setCreating(false);
    }
  };

  const setActive = async (id, active) => {
    await doFetch(`${apiBase}/api/managed-users/${id}/${active ? "reactivate" : "deactivate"}`, { method: "POST" });
    refresh();
  };

  // A sign-in link to copy and hand over, like a guest link: no email, so it works without the email service.
  const [signInLink, setSignInLink] = useState(null);
  const [copied, setCopied] = useState(null); // "ok" | "blocked" after pressing Copy on the link above
  // A plain http address has no clipboard (navigator.clipboard is undefined there), so a failure says how to copy by hand.
  const copyToClipboard = async (text) => {
    try { await navigator.clipboard.writeText(text); setCopied("ok"); } catch { setCopied("blocked"); }
  };
  const copyLink = async (id) => {
    setActionResult(null);
    setSignInLink(null);
    setCopied(null);
    try {
      const response = await doFetch(`${apiBase}/api/managed-users/${id}/sign-in-link`, { method: "POST" });
      const body = await response.json().catch(() => ({}));
      if (body.url) setSignInLink({ id, url: body.url, minutes: body.expiresInMinutes || 30 });
      else setActionResult({ id, ok: false, message: body.error || "Could not create a link." });
    } catch {
      setActionResult({ id, ok: false, message: "Could not create a link." });
    }
  };

  const invite = async (id) => {
    setActionResult(null);
    const response = await doFetch(`${apiBase}/api/managed-users/${id}/invite`, { method: "POST" });
    const body = await response.json().catch(() => ({}));
    setActionResult(body.error ? { id, ok: false, message: body.error } : { id, ok: true, message: "Invite sent." });
  };

  if (forbidden) return <p className="config-hint">Only an administrator can manage these accounts.</p>;

  return (
    <>
      <p className="config-desc">Standing access for a household member or collaborator without a Google account — passwordless, via a sign-in link you can copy and hand over, or have emailed.</p>
      <div className="guest-access-form">
        <input value={email} placeholder="Email address"
          onChange={e => setEmail(e.target.value)} />
        <input value={name} placeholder="Name"
          onChange={e => setName(e.target.value)} />
        <select value={role} onChange={e => setRole(e.target.value)}>
          {MANAGED_USER_ROLE_OPTIONS.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </select>
        <button className="btn-primary" onClick={create} disabled={creating || !email.trim() || !name.trim()}>
          {creating ? "Adding…" : "Add managed user"}
        </button>
        {error && <p className="action-result action-error">Not added: {error}</p>}
      </div>

      <div className="guest-access-list">
        {users.length === 0 && <p className="config-hint">No managed users yet.</p>}
        {users.map(u => (
          <div key={u.id} className={`guest-access-row ${!u.active ? "guest-access-revoked" : ""}`}>
            <div>
              <strong>{u.name}</strong>
              <span className="config-hint">
                {u.email} · {MANAGED_USER_ROLE_OPTIONS.find(([k]) => k === u.role)?.[1] || u.role}
                {!u.active && " · deactivated"}
              </span>
              {actionResult?.id === u.id && (
                <p className={`action-result ${actionResult.ok ? "" : "action-error"}`}>{actionResult.message}</p>
              )}
              {signInLink?.id === u.id && (
                <div className="guest-access-new-link">
                  <strong>Sign-in link for {u.name}: copy it now. Anyone who holds it can sign in as {u.name} until it is used once or expires in {signInLink.minutes} minutes. It will not be shown again:</strong>
                  <code style={{ userSelect: "all" }}>{signInLink.url}</code>
                  <button className="btn-ghost" onClick={() => copyToClipboard(signInLink.url)}>Copy</button>
                  {copied === "ok" && <span role="status" className="action-result">Copied.</span>}
                  {copied === "blocked" && <span role="status" className="action-result action-error">Copy was blocked by the browser (a plain http address does this). Select the link above and copy it by hand.</span>}
                </div>
              )}
            </div>
            <div className="managed-users-row-actions">
              {u.active && <button className="btn-secondary" onClick={() => copyLink(u.id)}>Copy sign-in link</button>}
              {u.active && <button className="btn-ghost" onClick={() => invite(u.id)}>Invite</button>}
              {u.active
                ? <button className="btn-danger" onClick={() => setActive(u.id, false)}>Deactivate</button>
                : <button className="btn-secondary" onClick={() => setActive(u.id, true)}>Reactivate</button>}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

// Nate, 2026-11-01: no single-column card in Config may be taller than 133% of the average of the cards next to it.
// A card over that budget is shortened to it, with a plainly marked Expand / Minimize; expanded, it scrolls inside its own box.
// The panel collects every card's natural height (header, padding and body: ConfigHeights); a card's budget is 1.33 times the
// mean of the OTHER single-column cards, never below 200 px. The Expand button takes room too, so the body is shortened by
// CONFIG_CARD_TOGGLE_ALLOWANCE: the card plus its button stays inside the budget, and a card is only shortened when it is
// over the budget (so what is hidden is always at least the button's height). A full-row card is its own row and sits outside the
// budget. W-141 (Nate, 2026-11-01): the cards that list people and access (Guest Access, Managed Users, Location Roles) start
// collapsed to a short summary and one entry action; the list and its revoke, deactivate and remove controls appear only after the
// person opens the card, so who has access is not on screen unless it is being reviewed. An opened card is never clipped (its
// controls must stay in view) and, once open, it reports its height like any other card.
export const CONFIG_CARD_HEIGHT_RATIO = 1.33;
export const CONFIG_CARD_MIN_BUDGET = 200;
export const CONFIG_CARD_TOGGLE_ALLOWANCE = 64;
export const ConfigHeights = createContext(null); // exported for src/ConfigCardCap.test.jsx

// The cards that start collapsed with an entry action (W-141). Pinned by src/ConfigCardCap.test.jsx: adding or removing one is a decision.
export const COLLAPSED_BY_DEFAULT_CARDS = ["Guest Access", "Managed Users", "Location Roles"];

export function useConfigHeights() {
  const [measured, setMeasured] = useState({});
  const report = useCallback((title, height) => setMeasured(prev => {
    if (height == null) {
      if (!(title in prev)) return prev;
      const { [title]: _gone, ...rest } = prev;
      return rest;
    }
    return prev[title] === height ? prev : { ...prev, [title]: height };
  }), []);
  return useMemo(() => ({ report, measured }), [report, measured]);
}

// Whether the last thing the person did was press a key. A text field that is clicked with a mouse counts as keyboard-focused to the
// browser (:focus-visible), so that cannot tell a click from a Tab; the input that came just before the focus can.
let lastInputWasKeyboard = false;
if (typeof document !== "undefined") {
  document.addEventListener("keydown", () => { lastInputWasKeyboard = true; }, true);
  document.addEventListener("pointerdown", () => { lastInputWasKeyboard = false; }, true);
  document.addEventListener("mousedown", () => { lastInputWasKeyboard = false; }, true);
}

const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function ConfigCard({ title, icon: Icon, wide = false, entry = null, children }) {
  const heights = useContext(ConfigHeights);
  const report = heights?.report;
  const measuring = !wide;
  const cardRef = useRef(null);
  const bodyRef = useRef(null);
  const innerRef = useRef(null);
  const entryRef = useRef(null);
  const [natural, setNatural] = useState(0); // the card's height with nothing shortened and no button
  const [chrome, setChrome] = useState(0);   // header, padding and border: the card minus its body
  const [open, setOpen] = useState(false);
  const [entered, setEntered] = useState(false); // a collapsed-by-default card (entry) has been opened
  const collapsed = Boolean(entry) && !entered;
  const moved = useRef(false);
  // Focus follows the press: into the card on entering, back to the entry action on closing.
  useEffect(() => {
    if (!moved.current) return;
    if (entered) cardRef.current?.focus(); else entryRef.current?.focus();
  }, [entered]);
  useEffect(() => {
    const card = cardRef.current;
    const inner = innerRef.current;
    if (!card || !inner || !measuring || collapsed || typeof ResizeObserver === "undefined") return undefined;
    const measure = () => {
      // The card is a grid item stretched to its row, so its own height says nothing: add up header, padding and border instead.
      const px = (value) => parseFloat(value) || 0;
      const header = card.firstElementChild;
      const style = getComputedStyle(card);
      const rest = header.offsetHeight + px(getComputedStyle(header).marginBottom)
        + px(style.paddingTop) + px(style.paddingBottom) + px(style.borderTopWidth) + px(style.borderBottomWidth);
      const total = rest + inner.offsetHeight;
      setChrome(rest);
      setNatural(total);
      report?.(title, total);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(inner);
    observer.observe(card);
    return () => { observer.disconnect(); report?.(title, null); };
  }, [measuring, title, report, collapsed]);
  const others = Object.entries(heights?.measured || {}).filter(([name]) => name !== title).map(([, h]) => h);
  const budget = others.length === 0 ? 0
    : Math.max(CONFIG_CARD_MIN_BUDGET, Math.round(CONFIG_CARD_HEIGHT_RATIO * others.reduce((a, b) => a + b, 0) / others.length));
  const capped = measuring && !entry && !collapsed && budget > 0 && natural > budget;
  // An open card keeps its button even if its content later shrinks under the budget, so focus is never left on a control that went.
  const showToggle = capped || open;
  const shortened = capped && !open;
  const bodyId = `config-card-body-${slug(title)}`;
  const classes = ["config-card", wide && "config-card-wide", collapsed && "config-card-collapsed", shortened && "config-card-capped", open && "config-card-open"]
    .filter(Boolean).join(" ");
  // Focus moving into a shortened card by keyboard opens it, so a keyboard user is never left on a control that cannot be seen.
  // A pointer click on something already visible does not.
  const onFocusCapture = shortened ? () => { if (lastInputWasKeyboard) setOpen(true); } : undefined;
  // Minimize on a card that now fits takes its button away: focus goes to the card, not to the page.
  const toggle = () => {
    if (open && !capped) cardRef.current?.focus();
    setOpen(o => !o);
  };
  const enter = (value) => { moved.current = true; setEntered(value); };
  if (collapsed) {
    return (
      <div className={classes} ref={cardRef} tabIndex={-1}>
        <div className="config-card-header"><Icon size={18} /><strong>{title}</strong></div>
        <p className="config-desc">{entry.summary}</p>
        <button type="button" ref={entryRef} className="btn-secondary config-card-entry" aria-expanded="false"
          aria-label={`${entry.action}: ${title}`} onClick={() => enter(true)}>{entry.action}</button>
      </div>
    );
  }
  return (
    <div className={classes} ref={cardRef} tabIndex={-1}>
      <div className="config-card-header"><Icon size={18} /><strong>{title}</strong></div>
      <div id={bodyId} ref={bodyRef} className="config-card-body"
        style={shortened ? { maxHeight: Math.max(0, budget - chrome - CONFIG_CARD_TOGGLE_ALLOWANCE) } : undefined}
        onFocusCapture={onFocusCapture}>
        <div ref={innerRef}>{children}</div>
      </div>
      {showToggle && (
        <button type="button" className="expandable-list-toggle config-card-toggle" aria-expanded={open}
          aria-controls={bodyId} aria-label={`${open ? "Minimize" : "Expand"} ${title}`}
          onClick={toggle}>
          {open ? "Minimize" : "Expand"}
          <span aria-hidden="true" className="expandable-list-chevron">{open ? "▲" : "▼"}</span>
        </button>
      )}
      {entry && (
        <button type="button" className="btn-ghost config-card-close" aria-expanded="true" aria-controls={bodyId}
          aria-label={`Close ${title}`} onClick={() => enter(false)}>Close</button>
      )}
    </div>
  );
}

// ─── Alert controls (rendered at top of each alertable panel) ─────────────
// 2026-09-18 (user report, annotated screenshot): this banner showed a
// count with no way to act on it -- the See/Think/Act "Act" step needs a
// real path to the mitigating screen, same rule already applied to
// individual alert rows (Open device). It also used to count only
// activeAlerts (device health) while the merged Status Checks box below
// counts device+automation -- two different numbers for what looked like
// the same thing was the user's own next report. Now shares
// mergeStatusCheckItems with StatusChecksCard (one total, can't drift
// again) and is a real button that navigates to Rules & Alerts, where
// that same merged list is what's waiting.
export function AlertControls({ panelId }) { // exported for src/App.test.jsx -- tested directly, its click-to-navigate behavior isn't exercised through any other component's tests
  const {
    activeAlerts = [], activeAlertLocations = [], activeAlertUnavailableLocations = [],
    activeLocation = "cabin", automationAlerts = [], automationAlertsLoading = false, automationAlertsUnavailable = false,
    alertAcknowledgments = [], setActivePanel,
  } = useApp();
  const locationAvailable = activeLocation === "both"
    ? activeAlertLocations.length > 0
    : activeAlertLocations.includes(activeLocation);
  const goReview = () => setActivePanel?.("RULES_ENGINE");

  const visibleDeviceAlerts = activeLocation === "both"
    ? activeAlerts
    : activeAlerts.filter(alert => alert.location === activeLocation);
  // Same "don't claim a confident zero before both sources have settled"
  // rule StatusChecksCard already applies (see its own comment) -- only
  // show "unavailable" when there's nothing to report from EITHER source
  // AND at least one hasn't resolved yet; a real alert from either source
  // is shown immediately regardless of the other's state.
  const nothingYet = visibleDeviceAlerts.length === 0 && automationAlerts.length === 0;
  if ((nothingYet && (!locationAvailable || automationAlertsLoading)) ||
      (automationAlertsUnavailable && mergeStatusCheckItems(activeAlerts, activeLocation, automationAlerts, alertAcknowledgments).length === 0)) {
    return (
      <div className="alert-ctrl alert-ctrl-unconfigured">
        <Circle size={12} className="alert-ctrl-dot"/>
        <span>Current alert status unavailable — no badge is inferred for this location.</span>
      </div>
    );
  }

  const items = mergeStatusCheckItems(activeAlerts, activeLocation, automationAlerts, alertAcknowledgments);
  const level = alertLevelFor(items);
  const isCritical = level === "critical";
  const isWarn = level === "warn";
  const label = items.length === 1 ? "condition" : "conditions";
  const partialLocations = activeLocation === "both" ? activeAlertUnavailableLocations : [];
  const partialSuffix = (partialLocations.length > 0
    ? ` Status unavailable for ${partialLocations.map(id => LOCATIONS[id]?.label || id).join(", ")}.`
    : "") + (automationAlertsUnavailable ? " Automation alert updates unavailable; showing last known conditions." : "");

  return (
    <button type="button"
      className={`alert-ctrl alert-ctrl-button ${isCritical ? "alert-ctrl-critical" : isWarn ? "alert-ctrl-warn" : "alert-ctrl-ok"}`}
      onClick={goReview}
      title="Open Rules & Alerts to review">
      {isCritical && <AlertTriangle size={12} className="alert-ctrl-dot"/>}
      {isWarn     && <AlertTriangle size={12} className="alert-ctrl-dot"/>}
      {!isCritical && !isWarn && <CheckCircle size={12} className="alert-ctrl-dot"/>}
      <span>
        {isCritical && `Critical — ${items.length} current ${label}. Review in Rules & Alerts.${partialSuffix}`}
        {isWarn && `Attention — ${items.length} current ${label}. Review in Rules & Alerts.${partialSuffix}`}
        {!isCritical && !isWarn && `Watching assigned, enabled devices — no current alert conditions from reporting locations.${partialSuffix}`}
      </span>
      <ChevronRight size={12} className="alert-ctrl-chevron"/>
    </button>
  );
}

// ─── Panel: Device Manager ─────────────────────────────────────────────────
// L1 nav: See | Change | Add | Remove
// L2: device list filtered by action
// L3: device detail / edit / pairing flow / confirm remove

const DM_VIEWS = [
  { id: "see",    label: "See",    icon: Eye },
  { id: "change", label: "Change", icon: Edit2 },
  { id: "add",    label: "Add",    icon: UserPlus },
  { id: "remove", label: "Remove", icon: Minus },
];

// A composable checklist behind one toolbar button, rather than a native
// <select multiple> (no modifier-click required, shows a live "N selected"
// summary) or a row of always-visible chips (would cost toolbar width for
// every value whether or not it's relevant right now).
function LifecycleMultiSelect({ value, onChange, disabled, title }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDocPointer = (e) => { if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false); };
    const onKeyDown = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDocPointer);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocPointer);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const toggleValue = (v) => {
    onChange(value.includes(v) ? value.filter(x => x !== v) : [...value, v]);
  };

  const summary = value.length === LIFECYCLE_FILTER_OPTIONS.length ? "All"
    : value.length === 0 ? "None"
    : value.length === 1 ? LIFECYCLE_FILTER_OPTIONS.find(o => o.value === value[0])?.label
    : `${value.length} selected`;

  return (
    <div className={`dm-multiselect ${open ? "dm-multiselect-open" : ""}`} ref={rootRef}>
      <button type="button" className="dm-toolbar-select-btn" disabled={disabled} title={title}
        aria-haspopup="listbox" aria-expanded={open}
        onClick={() => setOpen(o => !o)}>
        <span className="dm-toolbar-select-btn-label">State</span> {summary} <ChevronDown size={12}/>
      </button>
      {open && (
        <div className="dm-multiselect-menu" role="listbox" aria-label="State">
          {LIFECYCLE_FILTER_OPTIONS.map(opt => (
            <label key={opt.value} className="dm-multiselect-option">
              <input type="checkbox" checked={value.includes(opt.value)} onChange={() => toggleValue(opt.value)} />
              {opt.label}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export function DeviceManagerPanel({ auth }) {
  const { devices, refreshDevices, activeLocation, workflows, setActivePanel,
    pendingDeviceFocus, setPendingDeviceFocus } = useApp();
  const doFetch = auth?.authedFetch || fetch;
  const [view, setView]             = useState("see");
  const [selected, setSelected]     = useState(null);
  const [reorderMode, setReorderMode] = useState(false);
  // Free-text search over every data element of a device or service (see deviceSearch.js). Deliberately
  // not persisted: a stale query silently hiding most of the list on the next visit is worse than retyping.
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef(null);

  const [groupBy, setGroupBy] = useState(() => localStorage.getItem("devices.groupBy") || "type");
  const [groupFlow, setGroupFlow] = useState(() => localStorage.getItem("devices.groupFlow") || "horizontal");
  // Replaces the old single "devices.filter" enum (2026-09-16) -- parent/
  // service scope and lifecycle state are independent facets, so they're
  // two independent, composable pieces of state now instead of one string.
  // Not migrated from the old key: the old value can't be losslessly split
  // back into the two facets it used to conflate, and both new keys have
  // sensible defaults that match the old default view -- simplest correct
  // answer per this project's own "wipe and reseed over compatibility
  // shims" rule.
  const [parentOnly, setParentOnly] = useState(() => localStorage.getItem("devices.parentOnly") === "true");
  const [lifecycleFilter, setLifecycleFilter] = useState(() =>
    readStoredJson("devices.lifecycleFilter", DEFAULT_LIFECYCLE_FILTER));
  const [importedFromFilter, setImportedFromFilter] = useState(() => localStorage.getItem("devices.importedFrom") || "");
  const [kindFilter, setKindFilter] = useState(() => localStorage.getItem("devices.kind") || "");
  const [candidateDevices, setCandidateDevices] = useState([]);
  const [previouslyExposed, setPreviouslyExposed] = useState([]);
  const [reviewingPrevious, setReviewingPrevious] = useState(false);
  // { device, mode: "new"|"replace" } while the self-discovery overlay is
  // open, null otherwise. Held here (not in DmSeeView/DmChangeView) so the
  // overlay renders once, above whichever L2 view is active.
  const [discoveryTarget, setDiscoveryTarget] = useState(null);

  useEffect(() => localStorage.setItem("devices.groupBy", groupBy), [groupBy]);
  useEffect(() => localStorage.setItem("devices.groupFlow", groupFlow), [groupFlow]);
  useEffect(() => localStorage.setItem("devices.parentOnly", String(parentOnly)), [parentOnly]);
  useEffect(() => localStorage.setItem("devices.lifecycleFilter", JSON.stringify(lifecycleFilter)), [lifecycleFilter]);
  useEffect(() => localStorage.setItem("devices.importedFrom", importedFromFilter), [importedFromFilter]);
  useEffect(() => localStorage.setItem("devices.kind", kindFilter), [kindFilter]);

  const reviewLocations = useMemo(() => activeLocation === "both"
    ? [LOCATIONS.cabin, LOCATIONS.home]
    : [LOCATIONS[activeLocation] || LOCATIONS.cabin], [activeLocation]);

  const fetchDeviceReviewList = useCallback(async (path) => {
    const results = await Promise.allSettled(reviewLocations.map(location =>
      doFetch(`${location.apiBase}/api/devices/${path}`)
        .then(response => { if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.json(); })
    ));
    return results.filter(result => result.status === "fulfilled").flatMap(result => result.value);
  }, [reviewLocations, doFetch]);

  const refreshReviewDevices = useCallback(async () => {
    setCandidateDevices(await fetchDeviceReviewList("candidates"));
    if (reviewingPrevious) {
      setPreviouslyExposed(await fetchDeviceReviewList("previously-exposed"));
    }
  }, [fetchDeviceReviewList, reviewingPrevious]);

  useEffect(() => {
    refreshReviewDevices();
    const timer = setInterval(refreshReviewDevices, 15000);
    return () => clearInterval(timer);
  }, [refreshReviewDevices]);

  const managerDevices = useMemo(() => {
    const byId = new Map();
    [...devices, ...candidateDevices, ...(reviewingPrevious ? previouslyExposed : [])]
      .forEach(device => byId.set(device.deviceId, device));
    return [...byId.values()];
  }, [devices, candidateDevices, previouslyExposed, reviewingPrevious]);

  // Found 2026-08-08 (user report): every DmXView below was rendering the
  // FULL, unfiltered devices array regardless of which location tab was
  // active -- LocationSwitcher changed activeLocation, but nothing here
  // ever consumed it to actually filter the list. Selecting "Home" still
  // showed Cabin's devices. Filtered once, here, so all three sub-views
  // (See/Change/Remove) share one correct source instead of each needing
  // its own filter (Add doesn't need one -- it creates, not lists).
  const locDevices = activeLocation === "both"
    ? managerDevices
    : managerDevices.filter(d => !d.location || d.location === activeLocation);
  // "Review previously exposed" is its own mode, not one more lifecycle
  // value to check -- it opts into fetching a different data source
  // (previously-exposed devices, merged into managerDevices above) and,
  // like the old exclusive "previous" filter value, overrides Parent-only/
  // State while active rather than combining with them.
  // A saved platform no device carries any more (all its devices removed or
  // ignored out of the list) must not silently hide everything behind a
  // control that is no longer shown -- it falls back to "All".
  const importOptions = useMemo(() => importedFromOptions(managerDevices), [managerDevices]);
  const activeImportedFrom = importOptions.includes(importedFromFilter) ? importedFromFilter : "";
  const kindOf = useMemo(() => makeKindOf(managerDevices), [managerDevices]);

  // Search reduces the list to the devices whose data matches, across ALL lifecycle states, kinds and
  // scopes: a search is for finding one thing, and a saved State/Kind filter hiding it would defeat that.
  const parsedQuery = useMemo(() => parseDeviceQuery(searchQuery), [searchQuery]);
  const searchActive = !parsedQuery.empty;
  const searchIndex = useMemo(() => searchActive
    ? buildDeviceIndex(locDevices, { workflows, kindOf, lifecycleOf: deviceLifecycleState })
    : null, [searchActive, locDevices, workflows, kindOf]);
  const searchedDevices = useMemo(() => searchIndex
    ? locDevices.filter(d => matchesDeviceQuery(parsedQuery, searchIndex.get(d.deviceId)))
    : locDevices, [searchIndex, parsedQuery, locDevices]);
  // "/" jumps to the search box from anywhere on the panel that is not itself a text field.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = e.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.target?.isContentEditable) return;
      if (!searchInputRef.current) return;
      e.preventDefault();
      searchInputRef.current.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const effectiveDeviceFilter = reviewingPrevious
    ? { parentOnly: false, lifecycle: ["DEFERRED", "IGNORED"], importedFrom: "" }
    : searchActive
      ? { parentOnly: false, lifecycle: LIFECYCLE_FILTER_OPTIONS.map(o => o.value), importedFrom: "", kind: "", kindOf }
      : resolveDeviceManagerFilter(groupBy, { parentOnly, lifecycle: lifecycleFilter, importedFrom: activeImportedFrom, kind: kindFilter, kindOf });

  // Hoisted up from DmSeeView (was local there) so See and Change render
  // the exact same saved grouping/order -- Change is a read-only consumer
  // (no reorderGroup/reorderDevice passed to it), See keeps the only
  // drag UI. One computed source instead of two independently-ordered
  // lists that could drift apart.
  const isAlarm = useCallback((d) => d.state === "ALARM" || d.state === "CRITICAL", []);
  // Ignored devices sort below every other status, full stop -- the north
  // star from the original device-lifecycle investigation ("ignore must
  // mean... bump it below all other statuses of devices on sorted lists of
  // all devices"). See buildOrderedDeviceGroups's own comment for why this
  // pass runs after the alarm pin, not before.
  const isIgnored = useCallback((d) => deviceLifecycleState(d) === "IGNORED", []);
  const { groups, reorderGroup, reorderDevice } = useGroupedDraggableOrder(
    `order.deviceGroups.${activeLocation}.${groupBy}`,
    `order.devices.${activeLocation}.${groupBy}`,
    `order.devices.${activeLocation}`,
    searchedDevices, groupBy, isAlarm, isIgnored
  );
  // Collapse state is keyed per grouping dimension -- "collapsed by Room" and
  // "collapsed by Type" are independent, since the group names themselves
  // don't correspond between dimensions. Shared across See/Change so
  // collapsing a group in one view keeps it collapsed in the other.
  const { isCollapsed: isGroupCollapsed, toggle: toggleGroup, setAllCollapsed: setAllGroupsCollapsed } =
    useCollapsedSections(`collapsed.deviceGroups.${activeLocation}.${groupBy}`);
  const groupNames = useMemo(() => groups.map(([name]) => name), [groups]);
  const allGroupsCollapsed = groupNames.length > 0 && groupNames.every(isGroupCollapsed);

  // "Open device" from a Status Check (pendingDeviceFocus). Consume+clear
  // immediately (not left for the next mount) so switching away and back
  // later doesn't re-select a stale target. Declared after `groups` so it
  // can also make the target *visible*: a saved Parent-only / State /
  // Imported-from filter or a collapsed group would otherwise leave the
  // person on a panel that doesn't show the device they were just sent to
  // act on -- a dead end in the See -> Think -> Act chain. Only the facets
  // that actually hide this device are reset, so a focus that was already
  // visible leaves the person's saved filters alone.
  const [focusNotice, setFocusNotice] = useState(null);
  useEffect(() => {
    if (!pendingDeviceFocus) return;
    const target = managerDevices.find(d => d.deviceId === pendingDeviceFocus);
    setSelected(pendingDeviceFocus);
    setView("see");
    setSearchQuery(""); // being sent to a device is an explicit choice; a leftover query must not hide it
    setPendingDeviceFocus(null);
    if (!target) {
      setFocusNotice(`Device "${pendingDeviceFocus}" isn't in the device list for this location.`);
      return;
    }
    setFocusNotice(null);
    if (filterDeviceManagerDevices([target], effectiveDeviceFilter).length === 0) {
      setReviewingPrevious(false);
      setParentOnly(false);
      setLifecycleFilter(LIFECYCLE_FILTER_OPTIONS.map(o => o.value));
      setImportedFromFilter("");
      setKindFilter("");
    }
    const group = groups.find(([, items]) => items.some(d => d.deviceId === target.deviceId));
    if (group && isGroupCollapsed(group[0])) setAllGroupsCollapsed([group[0]], false);
  }, [pendingDeviceFocus, setPendingDeviceFocus, managerDevices, effectiveDeviceFilter, groups, isGroupCollapsed, setAllGroupsCollapsed]);

  const refreshManagerDevices = useCallback(() => {
    refreshDevices();
    refreshReviewDevices();
  }, [refreshDevices, refreshReviewDevices]);

  const applyLifecycleAction = useCallback(async (device, action) => {
    const apiBase = device.location === "home" ? LOCATIONS.home.apiBase : LOCATIONS.cabin.apiBase;
    const response = await doFetch(`${apiBase}/api/devices/${device.deviceId}/lifecycle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.error) throw new Error(body.message || body.error || `HTTP ${response.status}`);
    refreshManagerDevices();
    return body;
  }, [refreshManagerDevices, doFetch]);

  // 2026-08-25 (user report): switching L1 tabs used to always drop the
  // selected device -- a person looking at a device in See had to
  // remember it, find it again in Change, and only then could edit it.
  // Only "Add" genuinely has no device context to carry; See/Change/
  // Remove now keep whatever was selected (each view's own `devices.find`
  // already degrades gracefully to "nothing selected" if that device
  // isn't in the target view's filtered list).
  const handleViewChange = (v) => {
    setView(v);
    if (v === "add") setSelected(null);
    setReorderMode(false);
  };

  return (
    <div data-panel="devices" className="panel-content">
      <div className="panel-header-bar">
        <h2>Device Manager</h2>
        <div className="header-actions">
          {(view === "see" || view === "change") && (
            <>
              <label className="dm-toolbar-select">Group
                <select value={groupBy} onChange={e => setGroupBy(e.target.value)}>
                  <option value="none">None</option><option value="type">Type</option>
                  <option value="source">Source</option><option value="room">Room</option>
                  <option value="state">Status</option><option value="candidate">Lifecycle</option>
                  <option value="workflow">Workflow</option>
                </select>
              </label>
              <span className="dm-toolbar-filter">
                <button type="button" className={`btn-ghost ${parentOnly ? "btn-ghost-active" : ""}`}
                  disabled={groupBy === "candidate" || reviewingPrevious}
                  onClick={() => setParentOnly(p => !p)}
                  title={groupBy === "candidate" ? "Candidate grouping always shows every device, parent or service"
                    : reviewingPrevious ? "Reviewing previously exposed devices ignores this"
                    : "Show only top-level devices, not their subordinate services"}>
                  Parent devices only
                </button>
                <LifecycleMultiSelect
                  value={effectiveDeviceFilter.lifecycle}
                  onChange={setLifecycleFilter}
                  disabled={groupBy === "candidate" || reviewingPrevious}
                  title={groupBy === "candidate" ? "Candidate grouping always shows every state"
                    : reviewingPrevious ? "Reviewing previously exposed devices ignores this"
                    : undefined}
                />
                <label className="dm-toolbar-select">Kind
                  <select value={kindFilter} disabled={reviewingPrevious}
                    onChange={e => setKindFilter(e.target.value)}
                    title="Battery devices, wired devices, or the services and data elements that have no hardware of their own">
                    <option value="">All</option>
                    {DEVICE_KIND_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </label>
                {importOptions.length > 0 && (
                  <label className="dm-toolbar-select">Imported from
                    <select value={activeImportedFrom} disabled={reviewingPrevious}
                      onChange={e => setImportedFromFilter(e.target.value)}
                      title={reviewingPrevious ? "Reviewing previously exposed devices ignores this"
                        : "Show only devices imported from one platform"}>
                      <option value="">All</option>
                      {importOptions.map(p => <option key={p} value={p}>{importedFromLabel(p)}</option>)}
                    </select>
                  </label>
                )}
                <label className="dm-toolbar-checkbox" title="Fetches devices no longer registered, for review">
                  <input type="checkbox" checked={reviewingPrevious}
                    onChange={e => setReviewingPrevious(e.target.checked)} />
                  Review previously exposed
                </label>
              </span>
              <button className="btn-ghost" onClick={() => {
                setGroupBy("type"); setParentOnly(false);
                setLifecycleFilter(DEFAULT_LIFECYCLE_FILTER); setImportedFromFilter(""); setKindFilter(""); setReviewingPrevious(false);
              }} title="Return Group, Parent scope, State, and Kind to their defaults">
                Reset Filters
              </button>
              {groupNames.length > 1 && (
                <button className="btn-ghost" onClick={() => setAllGroupsCollapsed(groupNames, !allGroupsCollapsed)}
                  title={allGroupsCollapsed ? "Expand every group" : "Collapse every group"}>
                  {allGroupsCollapsed ? <ChevronDown size={14}/> : <ChevronUp size={14}/>} {allGroupsCollapsed ? "Expand all" : "Collapse all"}
                </button>
              )}
              {view === "see" && (
                <>
                  <button className="btn-ghost" onClick={() => setGroupFlow(f => f === "horizontal" ? "vertical" : "horizontal")}
                    title={groupFlow === "horizontal" ? "Switch to a single stacked column" : "Switch to side-by-side columns"}>
                    {groupFlow === "horizontal" ? "Layout: Side-by-side" : "Layout: Stacked"}
                  </button>
                  <button
                    className={`btn-ghost ${reorderMode ? "btn-ghost-active" : ""}`}
                    onClick={() => setReorderMode(r => !r)}>
                    <GripVertical size={14}/> {reorderMode ? "Done" : "Reorder"}
                  </button>
                </>
              )}
            </>
          )}
          <OnTheWayButton auth={auth} devices={devices} />
          <button className="btn-ghost" onClick={refreshManagerDevices}><RefreshCw size={14}/> Refresh</button>
        </div>
      </div>
      {(view === "see" || view === "change") && (
        <div className="dm-search" role="search">
          <label className="dm-search-box">
            <Search size={14} aria-hidden="true"/>
            <input ref={searchInputRef} type="search" value={searchQuery}
              aria-label="Search devices and services"
              title="Shortcut: /. Try room:kitchen, battery:<20, state:offline -zigbee, leak OR flood"
              placeholder="Search, e.g. room:kitchen battery:<20"
              onChange={e => setSearchQuery(e.target.value)}
              onKeyDown={e => { if (e.key === "Escape") { setSearchQuery(""); e.currentTarget.blur(); } }} />
            {searchQuery && (
              <button type="button" className="dm-search-clear" aria-label="Clear search"
                onClick={() => { setSearchQuery(""); searchInputRef.current?.focus(); }}>×</button>
            )}
          </label>
          {searchActive && (
            <span className="dm-search-status" role="status">
              {searchedDevices.length} of {locDevices.length} match
              {reviewingPrevious
                ? " (Review is on: only Saved for later and Ignored devices are shown)"
                : " (all states and kinds; filters are paused while searching)"}
            </span>
          )}
        </div>
      )}

      <AlertControls panelId="DEVICE_MANAGER" />

      <div className="dm-l1-nav">
        {DM_VIEWS.map(v => {
          const Icon = v.icon;
          return (
            <button key={v.id}
              className={`dm-l1-btn ${view === v.id ? "dm-l1-active" : ""}`}
              onClick={() => handleViewChange(v.id)}>
              <Icon size={15}/> {v.label}
            </button>
          );
        })}
        <a href={LOCATIONS.cabin.z2mUrl}
           className="dm-advanced-link" target="_blank" rel="noreferrer"
           title="Requires Tailscale — Zigbee2MQTT admin is cabin-network-only">
          Advanced (Z2M) <ExternalLink size={11}/>
        </a>
      </div>

      {focusNotice && (
        <p className="action-result action-error" role="status">
          {focusNotice} <button type="button" className="active-condition-link" onClick={() => setFocusNotice(null)}>Dismiss</button>
        </p>
      )}
      {kindFilter === "battery" && !reviewingPrevious && (
        <BatteryMaintenanceCard devices={managerDevices} kindOf={kindOf} onSelect={setSelected} />
      )}
      {view === "see"    && <DmSeeView key={`${activeLocation}:${groupBy}`} searchActive={searchActive} groups={groups} reorderGroup={reorderGroup} reorderDevice={reorderDevice}
        selected={selected} onSelect={setSelected}
        reorderMode={reorderMode} groupFlow={groupFlow}
        deviceFilter={effectiveDeviceFilter}
        isGroupCollapsed={isGroupCollapsed} onToggleGroup={toggleGroup}
        onLifecycleAction={applyLifecycleAction}
        onOpenDiscovery={(device, mode) => setDiscoveryTarget({ device, mode })}
        onConfigure={(id) => { setSelected(id); setView("change"); setReorderMode(false); }}
        onManageWorkflows={() => setActivePanel("RULES_ENGINE")}
        onRefresh={refreshManagerDevices} workflows={workflows} auth={auth} />}
      {view === "change" && <DmChangeView searchActive={searchActive} groups={groups} deviceFilter={effectiveDeviceFilter} selected={selected} onSelect={setSelected} onRefresh={refreshManagerDevices}
        isGroupCollapsed={isGroupCollapsed} onToggleGroup={toggleGroup}
        onOpenDiscovery={(device, mode) => setDiscoveryTarget({ device, mode })}
        onManageWorkflows={() => setActivePanel("RULES_ENGINE")}
        workflows={workflows} auth={auth} />}
      {view === "add"    && <DmAddView    onDone={() => { refreshDevices(); setView("see"); }} auth={auth} />}
      {view === "remove" && <DmRemoveView devices={locDevices} selected={selected} onSelect={setSelected} onRefresh={refreshManagerDevices} auth={auth} />}
      {discoveryTarget && (
        <DeviceDiscoveryOverlay
          device={discoveryTarget.device}
          mode={discoveryTarget.mode}
          onClose={() => setDiscoveryTarget(null)}
          onApplied={() => { refreshManagerDevices(); setDiscoveryTarget(null); }}
          onRefresh={refreshManagerDevices}
          auth={auth}
        />
      )}
    </div>
  );
}

// Workflow affiliation -- coarser than device type, groups by "what this
// device is FOR" rather than what it physically is, matching the safety/
// security/climate categories DeviceType.java's own comments already use
// backend-side. Not sourced from DeviceCapability (ALARM/CLIMATE/etc.) --
// that set lives on DeviceDescriptor, never serialized into DeviceStatus,
// so (like every other groupBy dimension here) this stays a pure,
// client-side derivation from the type string alone. A first pass, not a
// final taxonomy -- deliberately only the three workflows named when this
// was requested (alerting, automations, hvac) plus a catch-all, rather
// than inventing categories nobody asked for yet.
export const WORKFLOW_BY_TYPE = {
  SMOKE_ALARM: "Alerting", CO_ALARM: "Alerting", WATER_LEAK_SENSOR: "Alerting",
  MOTION_SENSOR: "Alerting", CONTACT_SENSOR: "Alerting", CAMERA: "Alerting",
  THERMOSTAT: "HVAC", TEMPERATURE_SENSOR: "HVAC", HUMIDITY_SENSOR: "HVAC",
  CO2_SENSOR: "HVAC", AIR_QUALITY_SENSOR: "HVAC", CO_SENSOR: "HVAC", PM2_5_SENSOR: "HVAC",
  VOC_INDEX_SENSOR: "HVAC", NOX_INDEX_SENSOR: "HVAC",
  LOCK: "Automations", HOME_ASSISTANT_ENTITY: "Automations", GOOGLE_HOME_DEVICE: "Automations",
};

export function deviceLifecycleState(device) {
  const explicit = device?.attributes?.deviceLifecycle;
  if (explicit) return String(explicit).toUpperCase();
  return device?.attributes?.candidate === true ? "CANDIDATE" : "ASSIGNED";
}

// ─── Home Assistant service calls (W-27/W-28, 2026-10-02) ────────────────
// Both go through POST /api/ha/services: signed-in only, and the backend
// allowlists switch/input_boolean on/off and refuses valves and locks
// (HaServiceController). The M920q is the head for both locations and runs
// the one HA, so these always target the cabin backend.

/**
 * W-27: the HA switch entity a Device Manager row can power on/off, or null.
 * Needs a real reported on/off ("state": "ON"/"OFF" -- Zigbee2MQTT's own
 * payload, or HA discovery's for switch.* entities). Zigbee devices map to
 * switch.<friendly_name>, Zigbee2MQTT's default HA discovery entity id.
 * Cabin only: Home's collector devices aren't in the cabin HA. Valves and
 * locks never get a toggle (same rule the backend enforces).
 */
export function powerToggleTarget(device) {
  const attrs = device?.attributes || {};
  const state = String(attrs.state ?? "").toUpperCase();
  if (state !== "ON" && state !== "OFF") return null;
  if (device.location && device.location !== "cabin") return null;
  if (!["ASSIGNED", "AVAILABLE"].includes(deviceLifecycleState(device))) return null;
  let entityId = null;
  if (typeof attrs.entityId === "string" && attrs.entityId.startsWith("switch.")) {
    entityId = attrs.entityId;
  } else if (device.deviceId?.startsWith("z2m-")) {
    entityId = `switch.${device.deviceId.slice(4)}`;
  }
  if (!entityId || !/^switch\.[a-z0-9_]+$/.test(entityId) || /valve|lock/.test(entityId)) return null;
  return { entityId, isOn: state === "ON" };
}

export async function callHaService(doFetch, domain, service, entityId) {
  const response = await doFetch(`${LOCATIONS.cabin.apiBase}/api/ha/services`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ domain, service, entity_id: entityId }),
  });
  if (response.status === 401) throw new Error("Sign in to control devices");
  const body = await response.json().catch(() => ({}));
  // W-130: a read timeout (504, outcome "unknown") is NOT "did not happen": Home Assistant may have carried the command
  // out. The error says so, with the backend's check-the-device message, and carries outcomeUnknown for the callers.
  if (response.status === 504 || body.outcome === "unknown") {
    const err = new Error(body.message
      || "Timed out waiting for Home Assistant. The command may or may not have been carried out: check the device's state before trying again.");
    err.outcomeUnknown = true;
    throw err;
  }
  if (!response.ok || body.accepted === false) {
    throw new Error(body.error || (response.status === 502 ? "Home Assistant didn't accept the command, so it is not known to have run" : `HTTP ${response.status}`));
  }
  return body;
}

/** W-28: the mech room temperature (°C, as reported) for the "On the Way" confirmation, or null. */
export function mechRoomTemperature(devices) {
  const d = (devices || []).find(x => /temp_mech_room/.test(x.deviceId || "")
    && typeof x.attributes?.temperature === "number");
  return d ? d.attributes.temperature : null;
}

const LIFECYCLE_LABELS = {
  CANDIDATE: "Candidates",
  AVAILABLE: "Available",
  ASSIGNED: "Assigned",
  DEFERRED: "Saved for later",
  IGNORED: "Ignored",
};

// ── L2/L3: See ──
export function groupDevices(devices, groupBy) {
  if (groupBy === "none") return [["All devices", devices]];
  const keyFor = (d) => {
    if (groupBy === "source") return d.attributes?.discoveredFrom || d.attributes?.source || (d.deviceId.startsWith("z2m-") ? "Zigbee2MQTT" : "Other");
    if (groupBy === "room") return d.attributes?.room || d.attributes?.area_name || "Room not assigned";
    if (groupBy === "state") return d.state || "UNKNOWN";
    if (groupBy === "candidate") return LIFECYCLE_LABELS[deviceLifecycleState(d)] || "Assigned";
    if (groupBy === "workflow") return WORKFLOW_BY_TYPE[d.type] || "Other";
    return d.type || "Other";
  };
  const groups = new Map();
  devices.forEach(d => { const key = keyFor(d); groups.set(key, [...(groups.get(key) || []), d]); });
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

// Real workflow membership -- deliberately separate from WORKFLOW_BY_TYPE
// above, which is a cosmetic, single-valued, client-only groupBy bucket
// derived from device TYPE and never persisted anywhere. This instead asks
// "which real, persisted WorkflowRule objects (GET /api/rules/workflows)
// actually reference this device" -- as either the trigger device or the
// target of any of its ordered actions -- which is the thing a device can
// genuinely belong to more than one of. A device with zero matches here is
// in zero workflows, full stop; there's no fallback "Other" bucket the way
// groupDevices has one, because "not in any workflow" is a real, accurate
// answer rather than a missing categorization.
export function workflowsForDevice(workflows, deviceId) {
  if (!deviceId) return [];
  return (workflows || []).filter(w =>
    w.triggerDeviceId === deviceId || (w.actions || []).some(a => a.targetDeviceId === deviceId));
}

// 2026-08-25: "in_scope" (the default) used to mean AVAILABLE/ASSIGNED
// only, excluding undecided candidates -- but every OTHER option here
// narrows the view, so a default that silently hides candidates isn't
// actually "what you should see by default." Merged the old separate
// "all" filter (in-scope + candidates, excluding only deferred/ignored)
// into this same default fallthrough -- "all" is no longer a distinct
// code path, any unrecognized/legacy filter value (including a
// localStorage value saved as "all" before this change) now resolves
// here too, so resolveDeviceManagerFilter's own forced "all" override
// for Lifecycle grouping still works unchanged.
// 2026-09-16: replaced the four mutually-exclusive presets (in_scope/
// parents_only/candidates/previous -- previous excluded) with two
// independent, composable facets, per direct user request: "Parent
// devices only" was a structural question (is this a top-level device or
// one of its services?) bolted onto the same control as "Candidates,"
// a lifecycle/setup-status question -- so "parent devices only AND not
// Candidate AND not Assigned" (a real, reasonable thing to want) simply
// couldn't be expressed. Both facets are already plain per-device data
// (`attributes.parentDeviceId`, `deviceLifecycleState()`), so this needed
// no backend/ontology change -- just a UI/filter-predicate split.
export const LIFECYCLE_FILTER_OPTIONS = [
  { value: "CANDIDATE", label: "Candidates" },
  { value: "AVAILABLE", label: "Available" },
  { value: "ASSIGNED", label: "Assigned" },
  { value: "DEFERRED", label: "Saved for later" },
  { value: "IGNORED", label: "Ignored" },
];
// Matches the old default ("in_scope"): everything except Deferred/Ignored.
export const DEFAULT_LIFECYCLE_FILTER = ["CANDIDATE", "AVAILABLE", "ASSIGNED"];

// 2026-09-20 (WSJF Code Sprint 6 #1, r8 checklist): a platform-imported
// device carries durable provenance in its lifecycle record's
// extraAttributes -- importedFrom (the platform), originalId (that
// platform's own id for it) and registeredAt (when a person confirmed it) --
// so it survives a restart (PR #46 added importedFrom; registeredAt and
// originalId came with this change). A third composable facet next to
// Parent-only and State: "which platform did this come from," a plain
// per-device attribute, so no backend/ontology change was needed for it.
const IMPORT_PLATFORM_LABELS = { smartthings: "SmartThings", ring: "Ring" };
export function importedFromLabel(platform) {
  return IMPORT_PLATFORM_LABELS[platform] || platform;
}
// Only platforms that actually have a device in the list -- a filter value
// nothing can match would just hide everything.
export function importedFromOptions(devices) {
  return [...new Set(devices.map(d => d.attributes?.importedFrom).filter(Boolean))].sort();
}

export function filterDeviceManagerDevices(devices, { parentOnly = false, lifecycle = DEFAULT_LIFECYCLE_FILTER, importedFrom = "", kind = "", kindOf = null } = {}) {
  const kindFor = kindOf || makeKindOf(devices);
  return devices.filter(d =>
    lifecycle.includes(deviceLifecycleState(d)) &&
    (!parentOnly || !d.attributes?.parentDeviceId) &&
    (!importedFrom || d.attributes?.importedFrom === importedFrom) &&
    (!kind || kindFor(d) === kind));
}

// The device the person has selected stays in the list while they work on it,
// even when what they just did to it (disable, ignore) makes it fall outside
// the saved State/Kind/Parent filters: it must not vanish from under them,
// taking its detail pane with it. It leaves the list once they select
// something else.
export function filterKeepingSelected(items, filter, selectedId) {
  const passing = new Set(filterDeviceManagerDevices(items, filter).map(d => d.deviceId));
  return items.filter(d => passing.has(d.deviceId) || d.deviceId === selectedId);
}

// 2026-08-25: the toolbar's device count used raw devices.length -- every
// HA sub-entity/service counted as its own "device" (Kidde's ~9-18
// entities, Liebherr's 9, each a separate row), producing a number like
// 157 with no way to tell how many *physical* things that actually
// represents. "Parent" here means "not itself a child of another device"
// (parentDeviceId unset) -- a standalone device with no children counted
// under it still counts as one. Devices with no parent relationships set
// at all (the common case until someone uses the Parent device picker)
// will show the same count either way -- that's correct, not a bug in
// this function; the count only shrinks once real relationships exist.
export function countParentDevices(devices) {
  return devices.filter(d => !d.attributes?.parentDeviceId).length;
}

export function resolveDeviceManagerFilter(groupBy, saved) {
  // Lifecycle grouping needs every device sorted into its real bucket
  // (including Saved-for-later/Ignored, which the parent-only/lifecycle
  // facets would otherwise hide) -- same reasoning the old single-enum
  // version's "all" override had, just correct now that "all" actually
  // means all five lifecycle states instead of silently still excluding
  // Deferred/Ignored the way the old string-based "all" fallthrough did.
  // The source-platform facet is kept here on purpose: Lifecycle grouping is where
  // candidates are reviewed, and "just the SmartThings ones" is the point of it.
  if (groupBy === "candidate") {
    return { parentOnly: false, lifecycle: LIFECYCLE_FILTER_OPTIONS.map(o => o.value), importedFrom: saved.importedFrom, kind: saved.kind, kindOf: saved.kindOf };
  }
  return saved;
}

function readStoredJson(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value == null ? fallback : value;
  } catch {
    return fallback;
  }
}

// Generic, localStorage-persisted collapse/expand state for any section or
// group header keyed by an id (a group name, or "main" for a single-section
// card). Nothing collapses by default -- a saved key only ever narrows the
// view, matching the same "safe default" convention as the Show filter above.
function useCollapsedSections(storageKey) {
  const [collapsed, setCollapsed] = useState(() => readStoredJson(storageKey, {}));
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(collapsed)); } catch {}
  }, [storageKey, collapsed]);
  const isCollapsed = useCallback(id => !!collapsed[id], [collapsed]);
  const toggle = useCallback(id => setCollapsed(prev => ({ ...prev, [id]: !prev[id] })), []);
  const setAllCollapsed = useCallback((ids, value) => setCollapsed(prev => {
    const next = { ...prev };
    ids.forEach(id => { next[id] = value; });
    return next;
  }), []);
  return { isCollapsed, toggle, setAllCollapsed };
}

export function reorderIds(ids, fromId, toId) {
  if (fromId === toId) return ids;
  const fromIdx = ids.indexOf(fromId);
  const toIdx = ids.indexOf(toId);
  if (fromIdx < 0 || toIdx < 0) return ids;
  const next = [...ids];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

export function buildOrderedDeviceGroups(devices, groupBy, savedGroupOrder = [], savedDeviceOrders = {}, isAlarm, isIgnored) {
  const rawGroups = groupDevices(devices, groupBy);
  const groupMap = new Map(rawGroups);
  const rawNames = rawGroups.map(([name]) => name);
  const orderedNames = [
    ...savedGroupOrder.filter(name => groupMap.has(name)),
    ...rawNames.filter(name => !savedGroupOrder.includes(name)),
  ];

  return orderedNames.map(name => {
    const items = groupMap.get(name) || [];
    const byId = new Map(items.map(item => [item.deviceId, item]));
    const savedIds = Array.isArray(savedDeviceOrders[name]) ? savedDeviceOrders[name] : [];
    let ordered = [
      ...savedIds.filter(id => byId.has(id)).map(id => byId.get(id)),
      ...items.filter(item => !savedIds.includes(item.deviceId)),
    ];
    if (isAlarm) ordered = [...ordered.filter(isAlarm), ...ordered.filter(item => !isAlarm(item))];
    // Runs AFTER the alarm pin, deliberately -- this pass is the final,
    // authoritative one, so an ignored device sorts to the bottom even in
    // the edge case where it also matches isAlarm (a stale ALARM-state
    // reading cached before it was ignored). Ignored-below-everything is
    // an absolute floor, not something alarm state should ever override.
    if (isIgnored) ordered = [...ordered.filter(item => !isIgnored(item)), ...ordered.filter(isIgnored)];
    return [name, ordered];
  });
}

export function migrateLegacyDeviceOrder(devices, groupBy, legacyOrder) {
  if (!Array.isArray(legacyOrder) || legacyOrder.length === 0) return {};
  // Device data arrives asynchronously. null means "migration pending" and
  // prevents the persistence effect from overwriting the legacy order with an
  // empty object before the first real /api/devices response arrives.
  if (devices.length === 0) return null;
  return Object.fromEntries(groupDevices(devices, groupBy).map(([name, items]) => {
    const ids = new Set(items.map(item => item.deviceId));
    return [name, legacyOrder.filter(id => ids.has(id))];
  }));
}

function useGroupedDraggableOrder(groupStorageKey, deviceStorageKey, legacyStorageKey, devices, groupBy, isAlarm, isIgnored) {
  const [savedGroupOrder, setSavedGroupOrder] = useState(() => {
    const saved = readStoredJson(groupStorageKey, []);
    return Array.isArray(saved) ? saved : [];
  });
  const [savedDeviceOrders, setSavedDeviceOrders] = useState(() => {
    const saved = readStoredJson(deviceStorageKey, null);
    const legacy = readStoredJson(legacyStorageKey, []);
    if (saved && !Array.isArray(saved) && typeof saved === "object"
        && (Object.keys(saved).length > 0 || !Array.isArray(legacy) || legacy.length === 0)) {
      return saved;
    }
    return migrateLegacyDeviceOrder(devices, groupBy, legacy);
  });

  useEffect(() => {
    localStorage.setItem(groupStorageKey, JSON.stringify(savedGroupOrder));
  }, [groupStorageKey, savedGroupOrder]);
  useEffect(() => {
    if (savedDeviceOrders !== null) {
      localStorage.setItem(deviceStorageKey, JSON.stringify(savedDeviceOrders));
    }
  }, [deviceStorageKey, savedDeviceOrders]);

  useEffect(() => {
    if (savedDeviceOrders !== null || devices.length === 0) return;
    const legacy = readStoredJson(legacyStorageKey, []);
    setSavedDeviceOrders(migrateLegacyDeviceOrder(devices, groupBy, legacy));
  }, [savedDeviceOrders, devices, groupBy, legacyStorageKey]);

  const groups = useMemo(() => buildOrderedDeviceGroups(
    devices, groupBy, savedGroupOrder, savedDeviceOrders || {}, isAlarm, isIgnored
  ), [devices, groupBy, savedGroupOrder, savedDeviceOrders, isAlarm, isIgnored]);

  const reorderGroup = useCallback((fromName, toName) => {
    setSavedGroupOrder(reorderIds(groups.map(([name]) => name), fromName, toName));
  }, [groups]);

  const reorderDevice = useCallback((groupName, fromId, toId) => {
    const items = groups.find(([name]) => name === groupName)?.[1] || [];
    const from = items.find(item => item.deviceId === fromId);
    const to = items.find(item => item.deviceId === toId);
    if (!from || !to || (isAlarm && (isAlarm(from) || isAlarm(to))) || (isIgnored && (isIgnored(from) || isIgnored(to)))) return;
    setSavedDeviceOrders(current => ({
      ...(current || {}),
      [groupName]: reorderIds(items.map(item => item.deviceId), fromId, toId),
    }));
  }, [groups, isAlarm, isIgnored]);

  return { groups, reorderGroup, reorderDevice };
}

// 2026-11-05 (user report): a device the person is sent to (from Monitoring,
// or carried across See -> Change) landed on the very bottom edge of the list
// (block: "nearest" stops at the first edge that makes it visible), and the
// first refresh after a toggle then moved it again. Two rules now:
//   1. A selection that arrives by navigation (not by clicking a row that is
//      already under the pointer) is centred, including when its row only
//      mounts a render later (a collapsed group expanding, a filter reset).
//   2. Whatever a re-render does to the layout (list re-sorted, detail pane
//      opening, a poll replacing the data), the selected row keeps the
//      viewport position it had: the scroll position is corrected by however
//      far the row moved, in every scrollable ancestor.
// Returns [rowRef, markClickPick]; call markClickPick() right before onSelect
// from a row click so that pick is not re-centred under the pointer.
function shiftScrollBy(node, delta) {
  let remaining = delta;
  for (let el = node.parentElement; el && remaining !== 0; el = el.parentElement) {
    if (el === document.body || el === document.documentElement) break;
    const overflowY = window.getComputedStyle(el).overflowY;
    if ((overflowY === "auto" || overflowY === "scroll") && el.scrollHeight > el.clientHeight) {
      const before = el.scrollTop;
      el.scrollTop = before + remaining;
      remaining -= el.scrollTop - before;
    }
  }
  if (remaining !== 0) window.scrollBy?.(0, remaining);
}

function useCenteredSelection(selected) {
  const rowNode = useRef(null);
  const wantCenter = useRef(false);
  const clickPick = useRef(false);
  const anchorTop = useRef(null); // viewport offset of the selected row to hold steady

  const center = useCallback(() => {
    const node = rowNode.current;
    if (!node) return false;
    // jsdom (this project's test environment) doesn't implement scrollIntoView -- optional-call.
    node.scrollIntoView?.({ block: "center", inline: "nearest", behavior: "auto" });
    anchorTop.current = node.getBoundingClientRect().top;
    return true;
  }, []);

  const rowRef = useCallback((node) => {
    rowNode.current = node;
    if (node && wantCenter.current && center()) wantCenter.current = false;
  }, [center]);

  useEffect(() => {
    if (!selected) { wantCenter.current = false; clickPick.current = false; anchorTop.current = null; return; }
    if (clickPick.current) {
      clickPick.current = false;
      anchorTop.current = rowNode.current ? rowNode.current.getBoundingClientRect().top : null;
      return;
    }
    wantCenter.current = !center();
  }, [selected, center]);

  // The person scrolling is the only thing allowed to change where the row sits.
  useEffect(() => {
    const onScroll = () => {
      if (rowNode.current && !wantCenter.current) anchorTop.current = rowNode.current.getBoundingClientRect().top;
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", onScroll, { capture: true });
  }, []);

  // After every render of the view: if the row drifted, scroll it back to where it was.
  useLayoutEffect(() => {
    const node = rowNode.current;
    if (!node || anchorTop.current == null || wantCenter.current) return;
    const delta = node.getBoundingClientRect().top - anchorTop.current;
    if (Math.abs(delta) > 1) shiftScrollBy(node, delta);
  });

  const markClickPick = useCallback(() => { clickPick.current = true; }, []);
  return [rowRef, markClickPick];
}

function DmSeeView({ groups, reorderGroup, reorderDevice, selected, onSelect, reorderMode, groupFlow, deviceFilter, searchActive, isGroupCollapsed, onToggleGroup, onConfigure, onLifecycleAction, onOpenDiscovery, onRefresh, workflows, onManageWorkflows, auth }) {
  const [health, setHealth] = useState(null);
  const [dragItem, setDragItem] = useState(null);
  const [overItem, setOverItem] = useState(null);
  const checkinStatuses = useCheckinStatuses(LOCATIONS.cabin.apiBase, auth?.authedFetch);
  const checkinDetails = useCheckinDetails(LOCATIONS.cabin.apiBase, auth?.authedFetch);

  useEffect(() => {
    fetch(`${LOCATIONS.cabin.apiBase}/api/system/health`)
      .then(r => r.json()).then(setHealth).catch(() => {});
  }, []);

  // Same predicate DeviceManagerPanel uses to drive the hoisted ordering
  // hook -- only needed here for the drag UI's "alarm devices can't be
  // dragged" guard, cheap enough to duplicate rather than thread as a prop.
  const isAlarm = useCallback((d) => d.state === "ALARM" || d.state === "CRITICAL", []);

  const visibleGroups = groups
    .map(([name, items]) => [name, filterKeepingSelected(items, deviceFilter, selected)])
    .filter(([, items]) => items.length > 0);
  const visibleDevices = visibleGroups.flatMap(([, items]) => items);
  const totalDevices = groups.reduce((n, [, items]) => n + items.length, 0);
  const sel = selected ? visibleDevices.find(d => d.deviceId === selected) : null;
  const [selectedRowRef, markClickPick] = useCenteredSelection(selected);
  const pick = (id) => { markClickPick(); onSelect(id); };

  const clearDrag = () => { setDragItem(null); setOverItem(null); };
  const onGroupDragStart = (groupName) => (e) => {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", `group:${groupName}`);
    setDragItem({ kind: "group", groupName });
  };
  const onGroupDragOver = (groupName) => (e) => {
    if (dragItem?.kind !== "group") return;
    e.preventDefault();
    setOverItem({ kind: "group", groupName });
  };
  const onGroupDrop = (groupName) => (e) => {
    if (dragItem?.kind !== "group") return;
    e.preventDefault();
    reorderGroup(dragItem.groupName, groupName);
    clearDrag();
  };
  const onDeviceDragStart = (groupName, deviceId) => (e) => {
    e.stopPropagation();
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", `device:${deviceId}`);
    setDragItem({ kind: "device", groupName, deviceId });
  };
  const onDeviceDragOver = (groupName, deviceId) => (e) => {
    if (dragItem?.kind !== "device" || dragItem.groupName !== groupName) return;
    e.preventDefault();
    e.stopPropagation();
    setOverItem({ kind: "device", groupName, deviceId });
  };
  const onDeviceDrop = (groupName, deviceId) => (e) => {
    if (dragItem?.kind !== "device" || dragItem.groupName !== groupName) return;
    e.preventDefault();
    e.stopPropagation();
    reorderDevice(groupName, dragItem.deviceId, deviceId);
    clearDrag();
  };

  return (
    <div className="dm-layout">
      <div className={`dm-list ${reorderMode ? "reorder-mode" : ""}`}>
        {health && (
          <div className="dm-health-bar">
            <span className="health-chip health-ok"><CheckCircle size={11}/> {health.online} online</span>
            <span className="health-chip health-offline"><WifiOff size={11}/> {health.offline} offline</span>
            {health.alarm > 0 && <span className="health-chip health-alarm"><ShieldAlert size={11}/> {health.alarm} alarm</span>}
            <span className="health-chip health-z2m">Z2M: {health.zigbeeBridge || "—"}</span>
          </div>
        )}
        <div className={`dm-groups dm-groups-${groupFlow}`}>
        {visibleGroups.map(([groupName, groupItems]) => {
          const groupHasAlarm = groupItems.some(isAlarm);
          const groupOpen = reorderMode || searchActive || groupHasAlarm || !isGroupCollapsed(groupName);
          return (
          <section className={`dm-device-group ${reorderMode && overItem?.kind === "group" && overItem.groupName === groupName && dragItem?.groupName !== groupName ? "drag-over-group" : ""}`}
            key={groupName}
            onDragOver={reorderMode ? onGroupDragOver(groupName) : undefined}
            onDrop={reorderMode ? onGroupDrop(groupName) : undefined}>
            <header className="dm-device-group-header"
              draggable={reorderMode}
              onDragStart={reorderMode ? onGroupDragStart(groupName) : undefined}
              onDragEnd={reorderMode ? clearDrag : undefined}
              title={reorderMode ? "Drag to reorder this group" : undefined}>
              <span>{reorderMode && <GripVertical size={12} className="drag-handle"/>}{groupName}</span>
              <span>
                {groupItems.length}
                {!reorderMode && (
                  <button type="button" className="section-caret"
                    disabled={groupHasAlarm}
                    onClick={(e) => { e.stopPropagation(); onToggleGroup(groupName); }}
                    aria-expanded={groupOpen}
                    aria-label={groupHasAlarm ? `${groupName} has an active alarm and can't be collapsed`
                      : (isGroupCollapsed(groupName) ? `Expand ${groupName}` : `Collapse ${groupName}`)}
                    title={groupHasAlarm ? "Can't collapse — an active alarm needs attention here" : undefined}>
                    {groupOpen ? <ChevronUp size={14}/> : <ChevronDown size={14}/>}
                  </button>
                )}
              </span>
            </header>
            {groupOpen && <ExpandableList items={groupItems} noun="devices" limit={COLLAPSED_LIMIT} forceOpen={reorderMode || searchActive}
              isPinned={d => isAlarm(d) || d.deviceId === selected}
              renderItem={(d) => {
          const ignored = deviceLifecycleState(d) === "IGNORED";
          const isPinned = isAlarm(d) || ignored;
          const isOver = reorderMode && overItem?.kind === "device"
            && overItem.groupName === groupName && overItem.deviceId === d.deviceId
            && dragItem?.deviceId !== d.deviceId;
          return (
            <div key={d.deviceId}
              className={`reorder-card ${isOver ? "drag-over-card" : ""}`}
              draggable={reorderMode && !isPinned}
              onDragStart={reorderMode && !isPinned ? onDeviceDragStart(groupName, d.deviceId) : undefined}
              onDragOver={reorderMode ? onDeviceDragOver(groupName, d.deviceId) : undefined}
              onDrop={reorderMode ? onDeviceDrop(groupName, d.deviceId) : undefined}
              onDragEnd={reorderMode ? clearDrag : undefined}
            >
              <DmDeviceRow device={d}
                selected={selected === d.deviceId}
                ref={selected === d.deviceId ? selectedRowRef : undefined}
                checkinStatus={checkinDetails[d.deviceId]?.status || checkinStatuses[d.deviceId]}
                onClick={() => pick(selected === d.deviceId ? null : d.deviceId)}
                onToggled={onRefresh}
                auth={auth}
                workflows={workflows}
                dragHandle={reorderMode
                  ? (isPinned
                    ? <Lock size={12} className="auto-pin-icon" title={ignored ? "Auto-pinned: ignored devices always sort last" : "Auto-pinned: alarm active"}/>
                    : <GripVertical size={12} className="drag-handle"/>)
                  : null}
              />
            </div>
          );
        }} />}
          </section>
          );
        })}
        </div>
        {visibleDevices.length === 0 && <div className="empty-state"><Cpu size={36} opacity={0.3}/>
          <p>{totalDevices === 0 ? "No devices registered." : "No devices match this view."}</p></div>}
      </div>
      {sel && (
        <div className="dm-detail">
          <DmDeviceDetail device={sel} checkinStatus={checkinDetails[sel.deviceId]?.status || checkinStatuses[sel.deviceId]}
            checkinDetail={checkinDetails[sel.deviceId]} onConfigure={() => onConfigure(sel.deviceId)}
            onLifecycleAction={onLifecycleAction} onOpenDiscovery={onOpenDiscovery}
            workflows={workflows} onManageWorkflows={onManageWorkflows} auth={auth} />
        </div>
      )}
    </div>
  );
}

// ── L2/L3: Change ──
// Deliberately reads the same `groups` (computed once in DeviceManagerPanel
// via useGroupedDraggableOrder) that See renders -- no independent ordering,
// no drag props passed here, so there's no way for a Reorder control to
// appear in Change even by accident. A saved See-mode order/grouping just
// shows up identically, with no separate state to keep in sync.
function DmChangeView({ groups, deviceFilter, searchActive, selected, onSelect, onRefresh, isGroupCollapsed, onToggleGroup, onOpenDiscovery, workflows, onManageWorkflows, auth }) {
  const isAlarm = useCallback((d) => d.state === "ALARM" || d.state === "CRITICAL", []);
  const visibleGroups = groups
    .map(([name, items]) => [name, filterKeepingSelected(items, deviceFilter, selected)])
    .filter(([, items]) => items.length > 0);
  const visibleDevices = visibleGroups.flatMap(([, items]) => items);
  const totalDevices = groups.reduce((n, [, items]) => n + items.length, 0);
  const sel = selected ? visibleDevices.find(d => d.deviceId === selected) : null;
  const [selectedRowRef, markClickPick] = useCenteredSelection(selected);
  const pick = (id) => { markClickPick(); onSelect(id); };
  return (
    <div className="dm-layout">
      <div className="dm-list">
        <p className="dm-hint">Select a device to review its details or save an actual configuration change.</p>
        {visibleGroups.map(([groupName, groupItems]) => {
          const groupHasAlarm = groupItems.some(isAlarm);
          const groupOpen = searchActive || groupHasAlarm || !isGroupCollapsed(groupName);
          return (
          <section className="dm-device-group" key={groupName}>
            <header className="dm-device-group-header">
              <span>{groupName}</span>
              <span>
                {groupItems.length}
                <button type="button" className="section-caret"
                  disabled={groupHasAlarm}
                  onClick={() => onToggleGroup(groupName)}
                  aria-expanded={groupOpen}
                  aria-label={groupHasAlarm ? `${groupName} has an active alarm and can't be collapsed`
                    : (isGroupCollapsed(groupName) ? `Expand ${groupName}` : `Collapse ${groupName}`)}
                  title={groupHasAlarm ? "Can't collapse — an active alarm needs attention here" : undefined}>
                  {groupOpen ? <ChevronUp size={14}/> : <ChevronDown size={14}/>}
                </button>
              </span>
            </header>
            {groupOpen && <ExpandableList items={groupItems} noun="devices" limit={COLLAPSED_LIMIT} forceOpen={searchActive}
              isPinned={d => isAlarm(d) || d.deviceId === selected}
              renderItem={d => <DmDeviceRow key={d.deviceId} device={d} selected={selected === d.deviceId}
                ref={selected === d.deviceId ? selectedRowRef : undefined}
                onClick={() => pick(selected === d.deviceId ? null : d.deviceId)} onToggled={onRefresh} auth={auth} workflows={workflows} />} />}
          </section>
          );
        })}
        {visibleDevices.length === 0 && <div className="empty-state"><Cpu size={36} opacity={0.3}/>
          <p>{totalDevices === 0 ? "No devices registered." : "No devices match this view."}</p></div>}
      </div>
      {sel && (
        <div className="dm-detail">
          <DmEditForm key={sel.deviceId} device={sel} onSaved={onRefresh} onOpenDiscovery={onOpenDiscovery}
            workflows={workflows} onManageWorkflows={onManageWorkflows} auth={auth} />
        </div>
      )}
    </div>
  );
}

// ── L2/L3: Add ──
export function DmAddView({ onDone, auth }) {
  const [mode, setMode] = useState(null); // null | "zigbee" | "netscan" | "manual" | "platform"
  return (
    <div className="dm-add-root">
      {!mode && (
        <div className="dm-add-choice">
          <p className="dm-hint">How do you want to add a device?</p>
          <div className="dm-add-options">
            <button className="dm-add-option" onClick={() => setMode("zigbee")}>
              <Radio size={28}/>
              <strong>Pair a Zigbee device</strong>
              <span>Opens a 4-minute pairing window on this location's Zigbee coordinator</span>
            </button>
            <button className="dm-add-option" onClick={() => setMode("netscan")}>
              <Wifi size={28}/>
              <strong>Scan for devices</strong>
              <span>Actively discovers devices already on this network for ~4 minutes — smart speakers, TVs, printers, HomeKit/Matter accessories, and similar</span>
            </button>
            <button className="dm-add-option" onClick={() => setMode("manual")}>
              <Cpu size={28}/>
              <strong>Register manually</strong>
              <span>Add a Home Assistant entity, RTSP camera, or MQTT device by ID</span>
            </button>
            <button className="dm-add-option" onClick={() => setMode("platform")}>
              <Cloud size={28}/>
              <strong>Import from a connected platform</strong>
              <span>SmartThings or Ring, once an administrator has connected the account — see docs/MAINTENANCE.md</span>
            </button>
          </div>
        </div>
      )}
      {mode === "zigbee" && <ZigbeePairingFlow onBack={() => setMode(null)} onDone={onDone} auth={auth} />}
      {mode === "netscan" && <NetworkScanFlow onBack={() => setMode(null)} onDone={onDone} auth={auth} />}
      {mode === "manual" && <ManualAddForm onBack={() => setMode(null)} onDone={onDone} auth={auth} />}
      {mode === "platform" && <PlatformImportFlow onBack={() => setMode(null)} onDone={onDone} auth={auth} />}
    </div>
  );
}

// ── Zigbee pairing flow ──
// A refused permit-join used to be ignored: the card counted down 4:14 for a window that was never opened (2026-10-16, a Home Sonoff that could not pair).
export function pairingRefusedMessage(status) {
  if (status === 401) return "You are signed out, so the hub did not open the pairing window. Sign in under Config, then try again.";
  if (status === 403) return "This session is read-only (guest or demo), so the hub did not open the pairing window. Sign in as an administrator, then try again.";
  return `The hub refused to open the pairing window (HTTP ${status}). Nothing is pairing.`;
}

// Keep each lookup mounted across discovery polls and the transition to the results screen.
function OnboardingResults({ devices, auth, done, countdown, pairing, onStop, onAgain, onDone }) {
  const count = devices.length;
  const noun = count === 1 ? "device" : "devices";
  return (
    <div className="pairing-container">
      <div className={done ? "pairing-card" : "pairing-card pairing-active"}>
        {done ? <>
          <CheckCircle size={36} className="pairing-icon pairing-success"/>
          <h3>{pairing ? "Paired" : "Found"} {count} {noun}!</h3>
        </> : <>
          <div className="pairing-countdown">{countdown}</div>
          <p className="pairing-status">{pairing ? "Pairing window open \u2014 put device into pairing mode now" : "Scanning this network for devices\u2026"}</p>
        </>}
        {count > 0 && (
          <div className={done ? "ha-found-list" : "pairing-found"}>
            {!done && <strong>New {noun} found:</strong>}
            {devices.map(d => (
              <div className="ha-found-device" key={JSON.stringify([d.location, d.deviceId])}>
                <div className="pairing-found-row">
                  <CheckCircle size={done ? 13 : 14} className="found-check"/> {d.name}{!done && " (" + d.deviceId + ")"}
                </div>
                <HaProductLookup auth={auth} deviceId={d.deviceId} location={d.location} compact
                  apiBase={d.location === "home" ? LOCATIONS.home.apiBase : LOCATIONS.cabin.apiBase} />
              </div>
            ))}
          </div>
        )}
        {done ? (
          <div className="pairing-choices">
            <button className="btn-secondary" onClick={onAgain}>{pairing ? "Add another" : "Scan again"}</button>
            <button className="btn-primary" onClick={onDone}>See all devices</button>
          </div>
        ) : <button className="btn-ghost" onClick={onStop}>Stop early</button>}
      </div>
    </div>
  );
}

// An unavailable baseline must never make every existing device appear newly added.
async function onboardingInventory(send) {
  try {
    const response = await send(`${LOCATIONS.cabin.apiBase}/api/devices`);
    if (!response.ok) return null;
    const devices = await response.json();
    return Array.isArray(devices) && devices.every(d => typeof d?.deviceId === "string" && d.deviceId.trim())
      ? devices : null;
  } catch {
    return null;
  }
}

// A delayed response belongs only to the window that requested it.
function useOnboardingPoll(send, setDevices) {
  const generation = useRef(0);
  const interval = useRef(null);
  function stop() {
    generation.current++;
    clearInterval(interval.current);
  }
  useEffect(() => stop, []);
  function begin() {
    stop();
    const id = generation.current;
    return () => generation.current === id;
  }
  function watch(current, baseline) {
    let busy = false;
    interval.current = setInterval(async () => {
      if (busy) return;
      busy = true;
      const all = await onboardingInventory(send);
      busy = false;
      if (!current() || !all) return;
      const found = all.filter(d => !baseline.has(d.deviceId));
      if (found.length) setDevices(found);
    }, 3000);
  }
  return { begin, watch, stop };
}

export function ZigbeePairingFlow({ onBack, onDone, auth }) { // exported for src/App.test.jsx
  const doFetch = auth?.authedFetch || fetch;
  const PAIR_DURATION = 254; // seconds (~4m14s)
  const [phase, setPhase]         = useState("idle"); // idle | pairing | found | done
  const [secondsLeft, setSeconds] = useState(PAIR_DURATION);
  const [newDevices, setNewDevices] = useState([]);
  const [afterChoice, setAfterChoice] = useState(null); // "another" | "configure" | "seeall"
  const [startError, setStartError] = useState(null);
  const timerRef = useRef(null);
  const poll = useOnboardingPoll(doFetch, setNewDevices);

  const startPairing = async () => {
    setStartError(null);
    const current = poll.begin();
    const snap = await onboardingInventory(doFetch);
    if (!current()) return;
    if (!snap) {
      setStartError("Could not read the device list. Check the connection and try again.");
      return;
    }
    const prevIds = new Set(snap.map(d => d.deviceId));

    let opened;
    try {
      opened = await doFetch(`${LOCATIONS.cabin.apiBase}/api/devices/permit-join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enable: true, duration: PAIR_DURATION })
      });
    } catch {
      setStartError("The hub could not be reached, so no pairing window was opened. Check the connection, then try again.");
      return;
    }
    if (!current()) return;
    if (!opened.ok) { setStartError(pairingRefusedMessage(opened.status)); return; }
    setPhase("pairing");
    setSeconds(PAIR_DURATION);

    // Countdown
    timerRef.current = setInterval(() => {
      setSeconds(s => {
        if (s <= 1) { clearInterval(timerRef.current); poll.stop(); setPhase("done"); return 0; }
        return s - 1;
      });
    }, 1000);

    // Poll for new devices every 3s
    poll.watch(current, prevIds);
  };

  const stopPairing = async () => {
    clearInterval(timerRef.current);
    poll.stop();
    await doFetch(`${LOCATIONS.cabin.apiBase}/api/devices/permit-join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enable: false, duration: 0 })
    });
    setPhase("done");
  };

  useEffect(() => () => { clearInterval(timerRef.current); }, []);

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const secs = String(secondsLeft % 60).padStart(2, "0");

  if (phase === "idle") return (
    <div className="pairing-container">
      <button className="btn-ghost dm-back" onClick={onBack}><ArrowLeft size={14}/> Back</button>
      <div className="pairing-card">
        <Radio size={36} className="pairing-icon"/>
        <h3>Pair a Zigbee Device</h3>
        <p>Put your device into pairing mode (hold the button until the LED flashes), then open the pairing window.</p>
        <p className="config-hint">This location's Zigbee coordinator will accept new devices for 4 minutes 14 seconds.</p>
        {startError && <p className="config-hint pairing-error" role="alert">{startError}</p>}
        <button className="btn-primary pairing-start-btn" onClick={startPairing}>
          Open pairing window
        </button>
      </div>
    </div>
  );

  if (phase === "pairing" || newDevices.length > 0) return (
    <OnboardingResults pairing devices={newDevices} auth={auth} done={phase === "done"}
      countdown={mins + ":" + secs} onStop={stopPairing} onDone={onDone}
      onAgain={() => { setPhase("idle"); setNewDevices([]); }} />
  );

  return (
    <div className="pairing-container">
      <div className="pairing-card">
        <Clock size={36} className="pairing-icon"/>
        <h3>Pairing window closed</h3>
        <p className="config-hint">No new devices were found. Make sure the device is in pairing mode before opening the window.</p>
        <div className="pairing-choices">
          <button className="btn-secondary" onClick={() => setPhase("idle")}>Try again</button>
          <button className="btn-ghost" onClick={onBack}>Back</button>
        </div>
      </div>
    </div>
  );
}

// ── Home network scan flow ──
// Mirrors ZigbeePairingFlow above almost exactly (same countdown/poll
// shape) but for Home's mDNS scan agent instead of a Zigbee pairing
// window. Posts to the same single shared backend ZigbeePairingFlow
// already does (LOCATIONS.cabin.apiBase) -- there is only one real
// cabin-backend instance; Home never got its own deployment (see
// docs/MAINTENANCE.md's Home Location section). The actual scanning
// happens on the Home Termux phone, relayed back over MQTT -- this
// component only ever talks to cabin-backend's REST API, same as every
// other Add flow.
function NetworkScanFlow({ onBack, onDone, auth }) {
  const doFetch = auth?.authedFetch || fetch;
  const SCAN_DURATION = 254; // seconds -- same window length as Zigbee pairing
  const [phase, setPhase]         = useState("idle"); // idle | scanning | done
  const [secondsLeft, setSeconds] = useState(SCAN_DURATION);
  const [newDevices, setNewDevices] = useState([]);
  const timerRef = useRef(null);
  const poll = useOnboardingPoll(doFetch, setNewDevices);

  const [startError, setStartError] = useState(null);
  const startScan = async () => {
    setStartError(null);
    const current = poll.begin();
    const snap = await onboardingInventory(doFetch);
    if (!current()) return;
    if (!snap) {
      setStartError("Could not read the device list. Check the connection and try again.");
      return;
    }
    const prevIds = new Set(snap.map(d => d.deviceId));

    await doFetch(`${LOCATIONS.cabin.apiBase}/api/devices/network-scan`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enable: true, duration: SCAN_DURATION })
    });
    if (!current()) return;
    setPhase("scanning");
    setSeconds(SCAN_DURATION);

    timerRef.current = setInterval(() => {
      setSeconds(s => {
        if (s <= 1) { clearInterval(timerRef.current); poll.stop(); setPhase("done"); return 0; }
        return s - 1;
      });
    }, 1000);

    poll.watch(current, prevIds);
  };

  const stopScan = async () => {
    clearInterval(timerRef.current);
    poll.stop();
    await doFetch(`${LOCATIONS.cabin.apiBase}/api/devices/network-scan`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enable: false, duration: 0 })
    });
    setPhase("done");
  };

  useEffect(() => () => { clearInterval(timerRef.current); }, []);

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const secs = String(secondsLeft % 60).padStart(2, "0");

  if (phase === "idle") return (
    <div className="pairing-container">
      <button className="btn-ghost dm-back" onClick={onBack}><ArrowLeft size={14}/> Back</button>
      <div className="pairing-card">
        <Wifi size={36} className="pairing-icon"/>
        <h3>Scan for Devices</h3>
        <p>Actively looks for devices already on this network (smart speakers, TVs, printers, HomeKit/Matter accessories, and similar) — no pairing mode needed, just power the device on and make sure it's joined the WiFi.</p>
        <p className="config-hint">Scans for 4 minutes 14 seconds.</p>
        {startError && <p className="config-hint pairing-error" role="alert">{startError}</p>}
        <button className="btn-primary pairing-start-btn" onClick={startScan}>
          Start scan
        </button>
      </div>
    </div>
  );

  if (phase === "scanning" || newDevices.length > 0) return (
    <OnboardingResults devices={newDevices} auth={auth} done={phase === "done"}
      countdown={mins + ":" + secs} onStop={stopScan} onDone={onDone}
      onAgain={() => { setPhase("idle"); setNewDevices([]); }} />
  );

  return (
    <div className="pairing-container">
      <div className="pairing-card">
        <Clock size={36} className="pairing-icon"/>
        <h3>Scan finished</h3>
        <p className="config-hint">No new devices were found. Make sure the device is powered on and already connected to this WiFi network.</p>
        <div className="pairing-choices">
          <button className="btn-secondary" onClick={() => setPhase("idle")}>Try again</button>
          <button className="btn-ghost" onClick={onBack}>Back</button>
        </div>
      </div>
    </div>
  );
}

// ── Manual add form ──
function ManualAddForm({ onBack, onDone, auth }) {
  const { locationCfg } = useApp();
  const doFetch = auth?.authedFetch || fetch;
  const [form, setForm] = useState({
    deviceId: "", name: "", type: "HOME_ASSISTANT_ENTITY",
    protocolAdapter: "ha_rest", connectionString: "", enabled: true,
    location: locationCfg?.id || "cabin"
  });
  const [saving, setSaving] = useState(false);
  const apiBase = form.location === "home" ? LOCATIONS.home.apiBase : LOCATIONS.cabin.apiBase;

  const submit = async () => {
    if (!form.deviceId || !form.name) return;
    setSaving(true);
    await doFetch(`${apiBase}/api/devices`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, capabilities: [] })
    });
    setSaving(false);
    onDone();
  };

  return (
    <div className="pairing-container">
      <button className="btn-ghost dm-back" onClick={onBack}><ArrowLeft size={14}/> Back</button>
      <div className="dm-edit-form">
        <h3>Register Device Manually</h3>
        <label>Location
          <select value={form.location} onChange={e=>setForm({...form,location:e.target.value})}>
            <option value="cabin">Cabin</option>
            <option value="home">Home</option>
          </select>
        </label>
        <label>Device ID <input value={form.deviceId} placeholder="e.g. home-lock-garage" onChange={e=>setForm({...form,deviceId:e.target.value})}/></label>
        <label>Display Name <input value={form.name} placeholder="e.g. Home Garage Lock" onChange={e=>setForm({...form,name:e.target.value})}/></label>
        <label>Type
          <select value={form.type} onChange={e=>setForm({...form,type:e.target.value})}>
            {["LOCK","THERMOSTAT","SMOKE_ALARM","CAMERA","WATER_PRESSURE_SENSOR","WATER_LEAK_SENSOR","WATER_VALVE",
              "MOTION_SENSOR","CONTACT_SENSOR","DISHWASHER","WASHING_MACHINE","DRYER","POWER_METER",
              "HOME_ASSISTANT_ENTITY"].map(t=><option key={t}>{t}</option>)}
          </select>
        </label>
        <label>Protocol Adapter
          <select value={form.protocolAdapter} onChange={e=>setForm({...form,protocolAdapter:e.target.value})}>
            {["ha_rest","mqtt","rtsp","http_poll","google_sdm"].map(a=><option key={a}>{a}</option>)}
          </select>
        </label>
        <label>Connection String
          <input value={form.connectionString}
            placeholder="HA entity_id, MQTT topic, or RTSP URL"
            onChange={e=>setForm({...form,connectionString:e.target.value})}/>
        </label>
        <HaProductLookup auth={auth} apiBase={apiBase} location={form.location} />
        <div className="modal-actions">
          <button className="btn-ghost" onClick={onBack}>Cancel</button>
          <button className="btn-primary" onClick={submit} disabled={saving || !form.deviceId || !form.name}>
            {saving ? "Saving…" : "Register Device"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Platform import (Sprint 5 WSJF #3, r7 handover) ──
// Two-step by design, not a shortcut: this confirms a raw platform-sourced
// device into a real DeviceRegistry entry at DeviceLifecycleState.CANDIDATE
// (there is no "ACTIVE" state -- see PlatformImportController.confirm()'s
// own javadoc for why the handover's original wording didn't match this
// enum). It does not accept the candidate into active use; that's the
// existing Accept action already available from Device Manager's own
// See -> Candidates view, unchanged by this feature.
export function PlatformImportFlow({ onBack, auth }) {
  const doFetch = auth?.authedFetch || fetch;
  const apiBase = LOCATIONS.cabin.apiBase;
  const [platform, setPlatform] = useState("smartthings");
  const [records, setRecords] = useState([]);
  const [deviceTypes, setDeviceTypes] = useState([]);
  const [loading, setLoading] = useState(false);
  const [fetchingLive, setFetchingLive] = useState(false);
  const [error, setError] = useState(null);
  const [expandedId, setExpandedId] = useState(null);

  const loadRecords = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const res = await doFetch(`${apiBase}/api/platform-import/records`);
      if (!res.ok) throw new Error(res.status === 403 ? "Administrator access required" : `HTTP ${res.status}`);
      const all = await res.json();
      setRecords(all.filter(r => r.platform === platform && !r.confirmedEntityId));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [doFetch, apiBase, platform]);

  useEffect(() => { loadRecords(); }, [loadRecords]);
  useEffect(() => {
    doFetch(`${apiBase}/api/devices/meta/types`)
      .then(r => r.ok ? r.json() : { types: [] })
      .then(d => setDeviceTypes(d.types || []))
      .catch(() => setDeviceTypes([]));
  }, [doFetch, apiBase]);

  const fetchLive = async () => {
    setFetchingLive(true); setError(null);
    try {
      const res = await doFetch(`${apiBase}/api/platform-import/${platform}/proposals`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      await loadRecords();
    } catch (e) {
      setError(e.message);
    } finally {
      setFetchingLive(false);
    }
  };

  const platformLabel = platform === "smartthings" ? "SmartThings" : "Ring";

  return (
    <div className="pairing-container">
      <button className="btn-ghost dm-back" onClick={onBack}><ArrowLeft size={14}/> Back</button>
      <div className="dm-edit-form">
        <h3>Import from a Connected Platform</h3>
        <p className="dm-hint">
          Requires an administrator to have already connected this platform's account in Vaultwarden
          (see docs/MAINTENANCE.md). Confirming an import here creates a candidate device — it does not
          activate it. Accept the resulting candidate from Device Manager's "See → Candidates" view afterward.
        </p>
        <label>Platform
          <select value={platform} onChange={e => { setExpandedId(null); setPlatform(e.target.value); }}>
            <option value="smartthings">SmartThings</option>
            <option value="ring">Ring</option>
          </select>
        </label>
        <div className="modal-actions">
          <button className="btn-ghost" onClick={fetchLive} disabled={fetchingLive}>
            {fetchingLive ? "Fetching…" : `Fetch devices from ${platformLabel}`}
          </button>
          <button className="btn-ghost" onClick={loadRecords} disabled={loading}>
            <RefreshCw size={14}/> Refresh list
          </button>
        </div>
        {error && <p className="dm-hint dm-error-text">{error}</p>}
        {loading ? (
          <p className="dm-hint">Loading…</p>
        ) : records.length === 0 ? (
          <p className="dm-hint">No pending {platformLabel} imports. Fetch devices above to check for new ones.</p>
        ) : (
          <div className="dm-list">
            {records.map(record => (
              <PendingImportRow key={record.originalId} record={record} platform={platform}
                deviceTypes={deviceTypes}
                expanded={expandedId === record.originalId}
                onToggle={() => setExpandedId(expandedId === record.originalId ? null : record.originalId)}
                onConfirmed={() => { setExpandedId(null); loadRecords(); }}
                doFetch={doFetch} apiBase={apiBase} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function PendingImportRow({ record, platform, deviceTypes, expanded, onToggle, onConfirmed, doFetch, apiBase }) {
  const suggestedEntityId = `${platform}-${(record.originalName || "unnamed")
    .toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "unnamed"}`;
  const [form, setForm] = useState({ entityId: suggestedEntityId, name: record.originalName || "", type: "", location: "cabin" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const submit = async () => {
    if (!form.entityId || !form.name || !form.type || !form.location) return;
    setSaving(true); setError(null);
    try {
      const res = await doFetch(`${apiBase}/api/platform-import/${platform}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ originalId: record.originalId, ...form }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      onConfirmed();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="dm-candidate-card">
      <div className="dm-pending-import-header" onClick={onToggle}>
        <strong>{record.originalName || record.originalId}</strong>
        <span className="dm-hint">{record.originalLocation || "no location reported"}</span>
      </div>
      {expanded && (
        <div className="dm-edit-form">
          <label>Entity ID <input value={form.entityId} onChange={e => setForm({ ...form, entityId: e.target.value })}/></label>
          <label>Display Name <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}/></label>
          <label>Type
            <select value={form.type} onChange={e => setForm({ ...form, type: e.target.value })}>
              <option value="">Choose a type…</option>
              {deviceTypes.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <label>Location
            <select value={form.location} onChange={e => setForm({ ...form, location: e.target.value })}>
              <option value="cabin">Cabin</option>
              <option value="home">Home</option>
            </select>
          </label>
          {error && <p className="dm-hint dm-error-text">{error}</p>}
          <div className="modal-actions">
            <button className="btn-primary" onClick={submit} disabled={saving || !form.entityId || !form.name || !form.type}>
              {saving ? "Confirming…" : "Confirm as Device"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── L2/L3: Remove ──
// Confirmed 2026-09-02: "Remove" is deliberately non-destructive, matching
// the user's own original intent (mute the device, keep its data, just get
// it out of the way) -- it calls the same IGNORE lifecycle action the
// previously-exposed review screen already uses, not a real delete. Copy
// below was corrected to stop claiming an irreversible action; the old
// "cannot be undone" wording described a real DELETE FROM device this
// endpoint used to do (see DeviceController.removeDevice()'s own comment).
export function DmRemoveView({ devices, selected, onSelect, onRefresh, auth }) {
  const [confirming, setConfirming] = useState(false);
  const sel = selected ? devices.find(d => d.deviceId === selected) : null;
  const doFetch = auth?.authedFetch || fetch;

  const doRemove = async () => {
    if (!sel) return;
    const apiBase = LOCATIONS[sel.location]?.apiBase || LOCATIONS.cabin.apiBase;
    await doFetch(`${apiBase}/api/devices/${sel.deviceId}`, { method: "DELETE" });
    onSelect(null);
    setConfirming(false);
    onRefresh();
  };

  return (
    <div className="dm-layout">
      <div className="dm-list">
        <p className="dm-hint">Select a device to remove it from the registry.</p>
        {devices.map(d => <DmDeviceRow key={d.deviceId} device={d} selected={selected === d.deviceId} onClick={() => { onSelect(selected === d.deviceId ? null : d.deviceId); setConfirming(false); }} />)}
      </div>
      {sel && (
        <div className="dm-detail">
          {!confirming ? (
            <div className="dm-remove-panel">
              <div className="dm-remove-device-name">{sel.name}</div>
              <div className="dm-remove-device-id">{sel.deviceId} · {sel.location}</div>
              <p className="dm-hint">This takes the device out of Device Manager and Monitoring, but keeps its data — find it again under Device Manager's "Previously exposed" review to bring it back. It does not affect Home Assistant or Zigbee2MQTT pairing.</p>
              <button className="btn-danger dm-remove-confirm-btn" onClick={() => setConfirming(true)}>
                <Trash2 size={14}/> Remove this device
              </button>
            </div>
          ) : (
            <div className="dm-remove-panel">
              <AlertTriangle size={32} className="remove-warn-icon"/>
              <strong>Remove "{sel.name}"?</strong>
              <p className="dm-hint">It disappears from every panel, but nothing is deleted — you can find and restore it later from Device Manager's "Previously exposed" review.</p>
              <div className="pairing-choices">
                <button className="btn-ghost" onClick={() => setConfirming(false)}>Cancel</button>
                <button className="btn-danger" onClick={doRemove}><Trash2 size={13}/> Confirm remove</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Shared sub-components ──

// Found (user report): enabling a device required clicking into its name,
// switching to the "Change" tab, re-selecting it there, THEN toggling --
// two-plus clicks and a tab switch for something that should be one click
// from the row itself. onToggled is only passed by callers that make sense
// for it (DmSeeView/DmChangeView's browsing lists) -- DmRemoveView and
// MnChangeView (display-config overrides, an unrelated "Change" concept)
// don't pass it, so the toggle simply doesn't render there, matching their
// existing behavior unchanged.
function DmRowEnableToggle({ device, onToggled, auth }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const enabled = device.attributes?.enabled ?? (device.enabled !== false);
  const lifecycle = deviceLifecycleState(device);
  const apiBase = device.location === "home" ? LOCATIONS.home.apiBase : LOCATIONS.cabin.apiBase;
  const doFetch = auth?.authedFetch || fetch;

  const toggle = async (e) => {
    e.stopPropagation(); // don't also trigger the row's own onClick (select)
    setSaving(true);
    setError(null);
    try {
      const response = await doFetch(`${apiBase}/api/devices/${device.deviceId}/config`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !enabled })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.error) throw new Error(body.message || body.error || `HTTP ${response.status}`);
      onToggled();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <button
      className="btn-ghost dm-row-enable-toggle"
      onClick={toggle}
      disabled={saving}
      title={error ? `Not saved: ${error}` : (lifecycle === "CANDIDATE"
        ? "Enabling accepts and assigns this device"
        : (enabled ? "Disable" : "Enable"))}
    >
      {enabled ? <ToggleRight size={18} className="toggle-on"/> : <ToggleLeft size={18} className="toggle-off"/>}
      {error && <span className="action-result action-error dm-row-enable-error">Not saved: {error}</span>}
    </button>
  );
}

// W-27: on/off for switch-like devices. Optimistic: flips immediately, then
// the next poll's real reported state wins (or the guess is dropped after
// 60s if the device never reports back). On failure it snaps back and the
// reason is in the tooltip.
function DmPowerToggle({ device, auth }) {
  const target = powerToggleTarget(device);
  const [optimistic, setOptimistic] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const reported = device.attributes?.state;
  useEffect(() => { setOptimistic(null); }, [reported]);
  useEffect(() => {
    if (optimistic === null) return undefined;
    const t = setTimeout(() => setOptimistic(null), 60000);
    return () => clearTimeout(t);
  }, [optimistic]);
  if (!target) return null;
  const isOn = optimistic ?? target.isOn;

  const toggle = async (e) => {
    e.stopPropagation(); // don't also select the row
    const next = !isOn;
    setOptimistic(next);
    setBusy(true);
    setError(null);
    try {
      await callHaService(auth?.authedFetch || fetch, "switch", next ? "turn_on" : "turn_off", target.entityId);
    } catch (err) {
      setOptimistic(null);
      setError({ text: err.message, unknown: !!err.outcomeUnknown });
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      className={`btn-ghost dm-power-toggle ${isOn ? "dm-power-on" : "dm-power-off"}`}
      onClick={toggle}
      disabled={busy}
      aria-pressed={isOn}
      aria-label={`${device.name}: turn ${isOn ? "off" : "on"}`}
      title={error ? (error.unknown ? error.text : `Not changed: ${error.text}`) : `Turn ${isOn ? "off" : "on"} (${target.entityId})`}
    >
      <Power size={14}/> {isOn ? "On" : "Off"}
    </button>
  );
}

// W-28: one tap tells HA we're heading up; HA's own preheat automation
// (input_boolean.on_the_way_to_cabin) decides what to turn on and sends the
// push notification -- no heater logic lives here (CLAUDE.md: don't
// duplicate HA automations).
export function OnTheWayButton({ auth, devices, prominent = false }) {
  const [tempUnit] = useTempUnit();
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(t);
  }, [toast]);

  const go = async () => {
    setBusy(true);
    try {
      await callHaService(auth?.authedFetch || fetch, "input_boolean", "turn_on", "input_boolean.on_the_way_to_cabin");
      const temp = mechRoomTemperature(devices);
      // Accepted is not started: HA turns the helper on, then its own automation decides and publishes
      // HEATER_PREHEAT_STARTED, _SKIPPED or _FAILED later. The toast must not claim an outcome it has not seen.
      setToast({ ok: true, text: `Sent. Home Assistant decides whether the heater starts. Mech room is ${temp == null ? "not reporting" : fmtTemp(temp, tempUnit)}.` });
    } catch (err) {
      setToast({ ok: false, text: err.outcomeUnknown
        ? "Preheat: no answer from Home Assistant. It may or may not have started: check the mech room heater before trying again."
        : `Couldn't start preheat: ${err.message}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="on-the-way">
      <button className={prominent ? "on-the-way-btn-prominent" : "btn-ghost"} onClick={go} disabled={busy} title="Tell the cabin you're on the way (starts preheat)">
        <Car size={prominent ? 18 : 14}/> {busy ? "Sending…" : "On the Way"}
      </button>
      {toast && (
        <span role="status" className={`on-the-way-toast ${toast.ok ? "toast-ok" : "toast-err"}`}>{toast.text}</span>
      )}
    </span>
  );
}

// forwardRef (2026-08-27, user report): switching L1 tabs (See<->Change)
// unmounts and remounts whichever view isn't active, so a selection that
// correctly carries over via the shared `selected` state (2026-08-25 fix)
// still requires scrolling to physically find the row again in a list of
// any real length -- "sticky" only in the sense of "the right device is
// still selected," not "you can see that it is." The ref lets the parent
// view scroll the actually-selected row into view on mount/selection
// change instead of leaving that entirely to the user each time.
export const DmDeviceRow = forwardRef(function DmDeviceRow(
    { device, selected, onClick, dragHandle, checkinStatus, onToggled, workflows, auth }, ref) {
  const Icon = deviceIcon(device.type);
  const isZ2m = device.deviceId.startsWith("z2m-");
  const override = checkinStatusLabel(device.state, checkinStatus);
  const lifecycle = deviceLifecycleState(device);
  const lifecycleLabels = useApp()?.lifecycleLabels || LIFECYCLE_LABELS;
  // workflows is undefined for callers that don't fetch it (DmRemoveView,
  // MnChangeView) -- same opt-in shape as onToggled/DmRowEnableToggle above.
  const deviceWorkflows = workflows ? workflowsForDevice(workflows, device.deviceId) : [];
  return (
    <div ref={ref} className={`dm-device-row ${selected ? "dm-row-selected" : ""}`} onClick={onClick}>
      {dragHandle}
      <Icon size={16} className="dm-row-icon"/>
      <div className="dm-row-info">
        <span className="dm-row-name">{device.name}</span>
        <span className="dm-row-meta" title={`${device.attributes?.area ? device.attributes.area + " · " : ""}${device.type} · ${device.location}`}>
          {device.attributes?.area && <span className="dm-row-area">{device.attributes.area}</span>}
          {device.type} · {device.location}{isZ2m ? " · zigbee" : ""}
        </span>
      </div>
      {lifecycle !== "ASSIGNED" && (
        <span className={`candidate-badge lifecycle-${lifecycle.toLowerCase()}`}>
          {lifecycleLabels[lifecycle] || lifecycle}
        </span>
      )}
      {batteryLevel(device) !== null && (
        <span className={`health-chip ${batteryLevel(device) <= 20 ? "health-alarm" : "health-ok"}`}
          title="Last reported battery level">{Math.round(batteryLevel(device))}%</span>
      )}
      {deviceWorkflows.length > 0 && (
        <span className="workflow-badge" title={deviceWorkflows.map(w => w.name).join(", ")}>
          {deviceWorkflows.length} workflow{deviceWorkflows.length === 1 ? "" : "s"}
        </span>
      )}
      <span className={`state-badge ${override ? override.cls : stateColor(device.state)}`}>
        {override ? override.text : deviceStateText(device)}
      </span>
      {auth && <DmPowerToggle device={device} auth={auth} />}
      {onToggled && <DmRowEnableToggle device={device} onToggled={onToggled} auth={auth} />}
    </div>
  );
});

export function DmDeviceDetail({ device, checkinStatus, checkinDetail, onConfigure, onLifecycleAction, onOpenDiscovery, workflows, onManageWorkflows, auth }) {
  const override = checkinStatusLabel(device.state, checkinStatus);
  const lifecycle = deviceLifecycleState(device);
  // Resolved parent name, not just the raw id -- same "show it, don't
  // make a human cross-reference an id by hand" reasoning as Category/
  // Capabilities below. useApp() may return null in a standalone render
  // (e.g. a test rendering this component with no provider) -- called
  // unconditionally either way, per the Rules of Hooks; a missing
  // devices list just means no name resolves, not a crash.
  const parentDeviceId = device.attributes?.parentDeviceId;
  const appDevices = useApp()?.devices || [];
  const parentDevice = parentDeviceId ? appDevices.find(d => d.deviceId === parentDeviceId) : null;
  const duplicateOf = duplicateOfZigbeeParent(device, new Map(appDevices.map(d => [d.deviceId, d])));
  const [lifecycleResult, setLifecycleResult] = useState(null);
  const [pendingAction, setPendingAction] = useState(null);
  const decide = async (action) => {
    setPendingAction(action);
    setLifecycleResult(null);
    try {
      await onLifecycleAction(device, action);
      setLifecycleResult({ ok: true, text: "Decision saved." });
    } catch (error) {
      setLifecycleResult({ ok: false, text: `Decision was not saved: ${error.message}` });
    } finally {
      setPendingAction(null);
    }
  };
  return (
    <div className="dm-detail-inner">
      <div className="dm-detail-name">{device.name}</div>
      <div className="dm-detail-id">{device.deviceId}</div>
      {duplicateOf && (
        <p className="config-desc dm-duplicate-note">
          This {SENSOR_FIELD_LABELS[duplicateOf.measurement] || duplicateOf.measurement} reading is already reported by
          {" "}{duplicateOf.parent.name}, so Monitoring shows it once, on that device's tile. You can still enable this
          service; it is not shown as a second tile, and its history is included in the parent's chart.
        </p>
      )}
      <div className="dm-detail-rows">
        <div className="dm-detail-row"><span>Type</span><span>{device.type}</span></div>
        {device.attributes?.area && (
          <div className="dm-detail-row"><span>Area</span><span>{device.attributes.area}</span></div>
        )}
        {device.attributes?.category && (
          <div className="dm-detail-row"><span>Category</span>
            <span className="category-badge">{device.attributes.category}</span>
          </div>
        )}
        {device.attributes?.capabilities?.length > 0 && (
          <div className="dm-detail-row"><span>Capabilities</span>
            <span className="capability-chips">
              {device.attributes.capabilities.map(c => <span key={c} className="capability-chip">{c}</span>)}
            </span>
          </div>
        )}
        {device.attributes?.reportsFields?.length > 0 && (
          <div className="dm-detail-row"><span>Reports</span>
            <span className="capability-chips">
              {device.attributes.reportsFields.map(f => <span key={f} className="capability-chip">{SENSOR_FIELD_LABELS[f] || f}</span>)}
            </span>
          </div>
        )}
        {parentDeviceId && (
          <div className="dm-detail-row"><span>Belongs to</span>
            <span>{parentDevice ? parentDevice.name : parentDeviceId}</span>
          </div>
        )}
        {device.attributes?.importedFrom && (
          <div className="dm-detail-row"><span>Imported from</span>
            <span>
              {importedFromLabel(device.attributes.importedFrom)}
              {device.attributes.originalId && <> · id {device.attributes.originalId}</>}
              {device.attributes.registeredAt && <> · confirmed {new Date(device.attributes.registeredAt).toLocaleString()}</>}
            </span>
          </div>
        )}
        <div className="dm-detail-row"><span>Location</span><span>{device.location}</span></div>
        <div className="dm-detail-row"><span>State</span>
          <span className={`state-badge ${override ? override.cls : stateColor(device.state)}`}>
            {override ? override.text : deviceStateText(device)}
          </span>
        </div>
        <div className="dm-detail-row"><span>Last seen</span>
          <span>{awaitingFirstReport(device) ? "No report since the hub restarted"
            : device.lastSeen ? new Date(device.lastSeen).toLocaleString() : "—"}</span>
        </div>
      </div>
      {checkinDetail?.reason && (
        <div className="dm-why-card"><strong>Why is this status shown?</strong><span>{checkinDetail.reason}</span>
          <small>Expected within {checkinDetail.expectedMinutes} min; not responding after {checkinDetail.missedAfterMinutes} min.</small></div>
      )}
      {lifecycle === "CANDIDATE" && (
        <div className="dm-candidate-card"><strong>New device candidate</strong>
          <span>Discovered from {device.attributes.discoveredFrom
            || (device.attributes.importedFrom && importedFromLabel(device.attributes.importedFrom))
            || device.attributes.source || "an integration"}. Looking at it or closing this view leaves it a candidate.</span>
          {device.attributes.discoverySuggested && (
            <div className="discovery-suggested-banner">
              <Search size={13}/> New device — want to look it up before deciding?
            </div>
          )}
          {onOpenDiscovery && (
            <button
              className={device.attributes.discoverySuggested ? "btn-primary" : "btn-secondary"}
              onClick={() => onOpenDiscovery(device, "new")}>
              <Search size={13}/> Recognize this device
            </button>
          )}
          <div className="device-actions">
            <button className="btn-primary" onClick={() => decide("ACCEPT")} disabled={pendingAction}>Use this device</button>
            <button className="btn-secondary" onClick={() => decide("DEFER")} disabled={pendingAction}>Not now</button>
            <button className="btn-ghost" onClick={() => decide("IGNORE")} disabled={pendingAction}>Ignore</button>
          </div>
          <button className="btn-ghost" onClick={onConfigure}>Review details without deciding</button>
        </div>
      )}
      {lifecycle === "AVAILABLE" && (
        <div className="dm-candidate-card"><strong>Available</strong>
          <span>This device is in scope but not assigned. It stays disabled until an actual configuration change is saved.</span>
          <button className="btn-primary" onClick={onConfigure}>Assign / configure</button>
        </div>
      )}
      {["DEFERRED", "IGNORED"].includes(lifecycle) && (
        <div className="dm-candidate-card"><strong>Previously exposed device</strong>
          <span>Only cached identification is shown here. The app does not actively poll or command this device.</span>
          {device.attributes?.lifecycleUpdatedAt && (
            <span className="config-hint">
              {lifecycle === "IGNORED" ? "Ignored" : "Deferred"} since {new Date(device.attributes.lifecycleUpdatedAt).toLocaleString()}
            </span>
          )}
          <div className="device-actions">
            <button className="btn-primary" onClick={() => decide("ACCEPT")} disabled={pendingAction}>Use this device</button>
            <button className="btn-secondary" onClick={() => decide("REVIEW")} disabled={pendingAction}>Return to candidates</button>
          </div>
        </div>
      )}
      {lifecycleResult && <p className={lifecycleResult.ok ? "action-result action-ok" : "action-result action-error"}>{lifecycleResult.text}</p>}
      {Object.keys(device.attributes || {}).length > 0 && (
        <>
          <div className="dm-detail-section">Attributes</div>
          {/* category/capabilities/parentDeviceId have their own structured
              rows above (real ontology data / resolved names, not
              free-form) -- shown there only, not duplicated here as raw
              key/value text. lifecycleUpdatedAt is shown, formatted, in the
              "Previously exposed device" card above instead. The three import
              provenance keys have the "Imported from" row above -- only when
              importedFrom is set, so an unrelated originalId is never hidden. */}
          {Object.entries(device.attributes).filter(([key]) => key !== "awaitingFirstReport")
            .filter(([k]) => !["category", "capabilities", "parentDeviceId", "lifecycleUpdatedAt"].includes(k))
            .filter(([k]) => !(device.attributes.importedFrom && ["importedFrom", "originalId", "registeredAt"].includes(k)))
            .map(([k, v]) => v != null && (
              <div key={k} className="attr-row">
                <span className="attr-key">{k}</span>
                {/* Readings are rounded for reading; the tooltip keeps the stored value. */}
                <span className="attr-val" title={String(v)}>{formatAttribute(k, v)}</span>
              </div>
            ))}
        </>
      )}
      <DmDeviceWorkflows device={device} workflows={workflows} onManage={onManageWorkflows} />
      {lifecycle === "ASSIGNED" && device.type === "LOCK" && <DmLockActions device={device} auth={auth}/>}
      {lifecycle === "ASSIGNED" && <DmCapabilityActions device={device} onConfigure={onConfigure} auth={auth}/>}
    </div>
  );
}

// Real per-device workflow membership -- read-only here on purpose.
// Fire/Activate/Deactivate/Delete/History already exist, tested and
// auth-gated, on WorkflowRow in RulesPanel; duplicating mutation controls
// into Device Manager would mean two places that can change a workflow's
// state, one of them untested here. "Manage in Rules & Alerts" is an
// honest jump to where those actions already work, not a scrolled/focused
// deep link -- building real cross-panel focus state wasn't in scope here.
function DmDeviceWorkflows({ device, workflows, onManage }) {
  const deviceWorkflows = workflowsForDevice(workflows, device.deviceId);
  return (
    <div className="dm-workflows-section">
      <div className="dm-detail-section">Workflows ({deviceWorkflows.length})</div>
      {deviceWorkflows.length === 0
        ? <p className="config-hint">Not used by any workflow yet.</p>
        : deviceWorkflows.map(w => (
          <div key={w.workflowId} className="rule-row">
            <span className={`rule-dot ${w.enabled ? "rule-defined" : "rule-inactive"}`}>●</span>
            <div>
              <div className="rule-name">{w.name}</div>
              <div className="rule-detail">
                {w.triggerDeviceId || w.triggerDefinitionId || "any trigger"} {" → "}
                {(w.actions || []).length > 0 ? w.actions.map(a => a.targetDeviceId || a.actionDefinitionId).join(", ") : "no actions"}
              </div>
            </div>
          </div>
        ))}
      {deviceWorkflows.length > 0 && onManage && (
        <button className="btn-ghost" style={{ marginTop: 4 }} onClick={onManage}>Manage in Rules & Alerts</button>
      )}
    </div>
  );
}

/**
 * Mirrors the backend's DeviceCommandGuard (safety order 2026-10-31): the dashboard never commands a valve, a lock only gets
 * lock.lock (never an unlock), and anything else named "lock" gets nothing. Returns "none" (no command buttons at all),
 * "lock-only" (the secure Lock button, no Unlock) or null (not restricted). The backend refuses regardless; this hides the buttons.
 */
export function dashboardCommandLimit(device) {
  const text = `${device?.deviceId || ""} ${device?.name || ""} ${device?.attributes?.entityId || ""}`.toLowerCase();
  if (text.includes("valve") || device?.type === "WATER_VALVE") return "none";
  if (device?.type === "LOCK" || (device?.attributes?.capabilities || []).includes("ACCESS_CONTROL")) return "lock-only";
  if (/valve|lock/.test(text)) return "none";
  return null;
}

function DmCapabilityActions({ device, onConfigure, auth }) {
  const [result, setResult] = useState(null);
  const doFetch = auth?.authedFetch || fetch;
  const capabilities = device.attributes?.capabilities || [];
  if (!capabilities.includes("COMMAND") || device.type === "LOCK") return null;
  if (dashboardCommandLimit(device) === "none") {
    return <p className="config-hint">The dashboard does not send commands to a valve or a lock.</p>;
  }
  const entityId = device.attributes?.entityId || "";
  const domain = entityId.split(".")[0];
  const commands = ["switch", "light"].includes(domain)
    ? [[`${domain}.turn_on`, "Turn on"], [`${domain}.turn_off`, "Turn off"]]
    : domain === "cover"
      ? [["cover.open_cover", "Open"], ["cover.close_cover", "Close"]]
      : [];
  if (!commands.length) return (
    <>
      <p className="config-hint">This device can receive commands, but this app only offers safe one-tap buttons for a small preset of actions (turn on/off, open/close) — this device's type isn't in that preset yet.</p>
      {onConfigure && <button className="btn-ghost" onClick={onConfigure}>Review its configuration in Change</button>}
    </>
  );
  const apiBase = device.location === "home" ? LOCATIONS.home.apiBase : LOCATIONS.cabin.apiBase;
  const send = async (command) => {
    setResult({ pending: true, text: "Sending…" });
    try {
      const response = await doFetch(`${apiBase}/api/devices/${device.deviceId}/command`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ command })
      });
      const body = await response.json();
      setResult(body.accepted
        ? { ok: true, text: "Action accepted. The device may take a moment to report its new state." }
        : { ok: false, text: "Action was not accepted. Check that the device is enabled and its Home Assistant integration is available." });
    } catch {
      setResult({ ok: false, text: "Action could not reach the cabin service. Check the connection and try again." });
    }
  };
  return <><div className="device-actions">{commands.map(([command, label]) =>
    <button key={command} className="btn-secondary" onClick={() => send(command)} disabled={result?.pending}>{label}</button>)}</div>
    {result && <p className={result.ok ? "action-result action-ok" : "action-result action-error"}>{result.text}</p>}</>;
}

function DmLockActions({ device, auth }) {
  const { refreshDevices } = useApp();
  if (dashboardCommandLimit(device) === "none") {
    return <p className="config-hint">The dashboard does not send commands to a valve or a lock.</p>;
  }
  const apiBase = device.location === "home" ? LOCATIONS.home.apiBase : LOCATIONS.cabin.apiBase;
  const doFetch = auth?.authedFetch || fetch;
  const cmd = async (command) => {
    await doFetch(`${apiBase}/api/devices/${device.deviceId}/command`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command })
    });
    refreshDevices();
  };
  return (
    <div className="device-actions" style={{marginTop: 12}}>
      <button className="btn-secondary" onClick={() => cmd("lock.lock")}><Lock size={12}/> Lock</button>
      {/* No Unlock: the backend refuses any lock command but lock.lock (DeviceCommandGuard). */}
    </div>
  );
}

// D15/Sprint 5 Area pipe (ratified 2026-09-05): its own small, atomic
// save -- a separate backend write path (DeviceMetadata.area, a real
// column) from Room's PATCH .../config (DeviceLifecycleRecord.extraAttributes),
// so it can't ride the main form's single "Save changes" button without
// either splitting that button's one request into two or teaching
// .../config about a field it has nothing to do with. Mirrors the same
// label/input/feedback shape as the fields around it. No way to clear an
// already-set area yet -- PATCH /api/devices/{id}/area rejects a blank
// value (DeviceRepository.upsert()'s COALESCE-based write can't null a
// column, only leave it unchanged, same constraint manufacturer/model
// already live with) -- Save stays disabled on a blank value instead of
// letting a person submit a request that will only ever 400.
function DmAreaEditor({ device, apiBase, auth, onSaved }) {
  const originalArea = device.attributes?.area || "";
  const [area, setArea] = useState(originalArea);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);
  const doFetch = auth?.authedFetch || fetch;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const response = await doFetch(`${apiBase}/api/devices/${device.deviceId}/area`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ area: area.trim() })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.error) throw new Error(body.error || `HTTP ${response.status}`);
      setSaved(true);
      onSaved();
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <label>Area
      <div className="dm-area-editor">
        <input value={area} placeholder="e.g. Entryway, Driveway — where this device physically is"
          onChange={e => { setArea(e.target.value); setSaved(false); setError(null); }}/>
        <button className="btn-ghost" onClick={save}
          disabled={saving || !area.trim() || area.trim() === originalArea}>
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
      {saved && <span className="save-ok"><CheckCircle size={13}/> Saved</span>}
      {error && <span className="action-result action-error">Not saved: {error}</span>}
    </label>
  );
}

export function DmEditForm({ device, onSaved, onOpenDiscovery, workflows, onManageWorkflows, auth }) {
  const [name, setName]       = useState(device.name);
  const [enabled, setEnabled] = useState(device.attributes?.enabled ?? (device.enabled !== false));
  // Room (added 2026-08-18): the grouping dimension wired up on request --
  // was always readable in groupDevices()'s "room" option, but nothing in
  // the backend ever set it, so every device showed "Room not assigned"
  // with no way to change that. Persists durably via PATCH .../config's
  // new 'room' field (DeviceLifecycleRecord.extraAttributes), not just in
  // memory -- see DeviceController's own comment.
  const [room, setRoom]       = useState(device.attributes?.room || "");
  // Parent device (added 2026-08-25, Item 4a): the device-to-services
  // hierarchy's MVP link -- e.g. tying a Kidde unit's separate HA-entity
  // "devices" (CO alarm, air quality, ...) back to the one physical unit
  // they actually belong to. Same extraAttributes mechanism as room, but
  // real referential validation lives server-side (DeviceRegistry.
  // validateParentDeviceId) since a dangling/cyclic reference is a real
  // bug, not free text. useApp() gives the full device list to pick a
  // parent from -- same context DmLockActions already reads from.
  const allDevices = useApp()?.devices || [];
  const [parentDeviceId, setParentDeviceId] = useState(device.attributes?.parentDeviceId || "");
  const [saving, setSaving]   = useState(false);
  const [saved, setSaved]     = useState(false);
  const [saveError, setSaveError] = useState(null);
  const apiBase = device.location === "home" ? LOCATIONS.home.apiBase : LOCATIONS.cabin.apiBase;
  const lifecycle = deviceLifecycleState(device);
  const originalEnabled = device.attributes?.enabled ?? (device.enabled !== false);
  const originalRoom = device.attributes?.room || "";
  const originalParentDeviceId = device.attributes?.parentDeviceId || "";
  const changed = name.trim() !== device.name || enabled !== originalEnabled || room.trim() !== originalRoom
    || parentDeviceId !== originalParentDeviceId;
  // Same location, not itself -- matches validateParentDeviceId's own
  // rules; filtering candidates here is a UX nicety, the real guard is
  // still server-side.
  const parentCandidates = (allDevices || [])
    .filter(d => d.deviceId !== device.deviceId && d.location === device.location)
    .sort((a, b) => a.name.localeCompare(b.name));

  const doFetch = auth?.authedFetch || fetch;
  const save = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const response = await doFetch(`${apiBase}/api/devices/${device.deviceId}/config`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, enabled, room: room.trim(), parentDeviceId })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.error) throw new Error(body.message || body.error || `HTTP ${response.status}`);
      setSaved(true);
      onSaved();
      setTimeout(() => setSaved(false), 2000);
    } catch (error) {
      setSaveError(error.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="dm-edit-form">
      <div className="dm-detail-name">{device.deviceId}</div>
      {lifecycle === "CANDIDATE" && <p className="config-desc">Reviewing or saving a corrected name leaves this device a candidate. Turning Enabled on and saving is an explicit decision to use it, and accepts and assigns it in one step.</p>}
      {lifecycle === "AVAILABLE" && <p className="config-desc">This accepted device is available but unassigned. Saving an actual change assigns it.</p>}
      {/* 2026-08-25: this used to be hidden entirely for CANDIDATE devices
          -- fine as long as a candidate was always reached via DmSeeView's
          DmDeviceDetail (which has its own "Recognize this device" button),
          but DmChangeView renders this form directly for a candidate too,
          with no fallback -- a candidate opened that way had no lookup
          option at all. mode="new" is the backend-correct path for a
          candidate (DeviceRegistry.replaceConfiguration() itself rejects
          CANDIDATE state; applyNew()'s ACCEPT+saveConfiguration is what
          DmDeviceDetail's own button already uses for the same case). */}
      {onOpenDiscovery && (
        <button className="btn-secondary"
          onClick={() => onOpenDiscovery(device, lifecycle === "CANDIDATE" ? "new" : "replace")}>
          <Search size={13}/> {lifecycle === "CANDIDATE" ? "Recognize this device" : "Re-check device info"}
        </button>
      )}
      <label>Display Name
        <input value={name} onChange={e => { setName(e.target.value); setSaved(false); setSaveError(null); }}/>
      </label>
      <label>Room
        <input value={room} placeholder="e.g. Kitchen, Mechanical Room"
          onChange={e => { setRoom(e.target.value); setSaved(false); setSaveError(null); }}/>
      </label>
      <DmAreaEditor device={device} apiBase={apiBase} auth={auth} onSaved={onSaved} />
      <CheckinIntervalField device={device} apiBase={apiBase} authedFetch={auth?.authedFetch}
        canEdit={!monitoringWriteReason(auth)} />
      <label>Parent device
        <select value={parentDeviceId}
          onChange={e => { setParentDeviceId(e.target.value); setSaved(false); setSaveError(null); }}>
          <option value="">None — this is a standalone device</option>
          {parentCandidates.map(d => <option key={d.deviceId} value={d.deviceId}>{d.name}</option>)}
        </select>
      </label>
      <label className="dm-toggle-row">
        <span>Enabled</span>
        <button className="btn-ghost" onClick={() => setEnabled(e => !e)}
          title={lifecycle === "CANDIDATE" ? "Saving Enabled on accepts and assigns this candidate" : undefined}>
          {enabled ? <ToggleRight size={22} className="toggle-on"/> : <ToggleLeft size={22} className="toggle-off"/>}
        </button>
      </label>
      <DmDeviceWorkflows device={device} workflows={workflows} onManage={onManageWorkflows} />
      <div className="modal-actions">
        {saved && <span className="save-ok"><CheckCircle size={13}/> Saved</span>}
        {saveError && <span className="action-result action-error">Not saved: {saveError}</span>}
        <button className="btn-primary" onClick={save} disabled={saving || !changed || !name.trim()}>
          {saving ? "Saving…" : "Save changes"}
        </button>
      </div>
    </div>
  );
}

// ── Self-discovery / assisted-onboarding overlay ──
// mode="new": a CANDIDATE being reviewed -- "Import" accepts + configures
//   it in one step (backend: applyLifecycleAction(ACCEPT) + saveConfiguration()).
//   Takes name and enabled only; a suggested type or capabilities is shown as
//   text, to be changed afterwards through mode="replace" (W-178).
// mode="replace": an already-configured device's re-sync -- "Replace" merges
//   only the checked fields into the live descriptor (backend:
//   replaceConfiguration()), never touches enabled state.

// Marks an error as carrying a real, server-supplied reason (e.g. the
// rate-limit guard's "try again in Ns") worth showing verbatim. Any other
// failure -- a bad HTTP status with no JSON body, a raw network rejection --
// stays generic; a raw fetch/TypeError message isn't fit to show a person.
class DiscoveryRunError extends Error {}
// Never mutates anything itself -- every field application happens through
// POST .../discovery/apply, which a person triggers explicitly by clicking
// Import/Replace after reviewing sources. First real full-screen overlay in
// this file; repurposes the .modal-overlay/.modal CSS that existed but had
// no consumer.
export function DeviceDiscoveryOverlay(props) {
  const { device, mode } = props;
  return <DiscoverySession key={JSON.stringify([device.location, device.deviceId, mode])} {...props} />;
}

function DiscoverySession({ device, mode, onClose, onApplied, onRefresh, auth }) {
  const apiBase = device.location === "home" ? LOCATIONS.home.apiBase : LOCATIONS.cabin.apiBase;
  const doFetch = auth?.authedFetch || fetch;
  const [status, setStatus] = useState("loading"); // loading | ok | error
  const [errorMessage, setErrorMessage] = useState(null);
  const [result, setResult] = useState(null);
  const [matchIdx, setMatchIdx] = useState(0);
  const [selectedFields, setSelectedFields] = useState({});
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState(null);
  const [applyOk, setApplyOk] = useState(false);
  // Saved, but the hub could not record that this lookup was used: the dialog stays, and does not send it again.
  const [unrecorded, setUnrecorded] = useState(null);
  const receipt = useRef(null);

  useEffect(() => {
    let finished = false;
    let interval, timeout;
    // Clearing timers alone cannot stop an already outstanding poll.
    const finish = () => {
      finished = true;
      clearInterval(interval);
      clearTimeout(timeout);
    };
    const fail = message => {
      finish();
      setErrorMessage(message);
      setStatus("error");
    };
    const retry = "Could not verify this result. Close and start a new lookup.";

    const poll = () => {
      doFetch(`${apiBase}/api/devices/${device.deviceId}/discovery/latest`)
        .then(r => r.ok ? r.json() : Promise.reject())
        .then(body => {
          if (finished) return;
          if (body?.runId !== receipt.current || body.deviceId !== device.deviceId) return fail(retry);
          if (body.pending) return;
          finish();
          setResult(body);
          setStatus("ok");
          const top = body.matches?.[0];
          setSelectedFields({
            name: !!top?.suggestedName,
            type: false,
            capabilities: false,
            enabled: false,
          });
        })
        .catch(() => { /* transient error while polling -- keep retrying until the bounded timeout below */ });
    };

    doFetch(`${apiBase}/api/devices/${device.deviceId}/discovery/run`, { method: "POST" })
      .then(async response => {
        const body = await response.json().catch(() => ({}));
        if (body.error) throw new DiscoveryRunError(body.error);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (finished) return;
        if (typeof body.runId !== "string" || !body.runId.trim() || body.deviceId !== device.deviceId) {
          return fail(retry);
        }
        receipt.current = body.runId;
        poll();
        interval = setInterval(poll, 2000);
        timeout = setTimeout(() => fail(null), 25000);
      })
      // A rejected run (e.g. the rate-limit guard) must surface its own
      // message, not the generic timeout copy -- otherwise re-opening the
      // overlay within the cooldown window would silently show whatever
      // stale result /discovery/latest still has on file, with the person
      // never told why nothing new ran. Any other failure (bad HTTP status,
      // a raw network rejection) stays generic -- see DiscoveryRunError.
      .catch(error => {
        if (!finished) fail(error instanceof DiscoveryRunError ? error.message : null);
      });

    return finish;
  }, [device.deviceId, apiBase, mode]);

  const match = result?.matches?.[matchIdx];
  const toggleField = (field) => setSelectedFields(f => ({ ...f, [field]: !f[field] }));
  const nothingSelected = !Object.values(selectedFields).some(Boolean);

  const apply = async () => {
    if (!match || result.runId !== receipt.current || result.deviceId !== device.deviceId) return;
    setApplying(true);
    setApplyError(null);
    try {
      const fields = {};
      if (selectedFields.name && match.suggestedName) fields.name = match.suggestedName;
      if (selectedFields.type && match.suggestedType) fields.type = match.suggestedType;
      if (selectedFields.capabilities && (match.suggestedCapabilities || []).length) fields.capabilities = match.suggestedCapabilities;
      if (mode === "new") fields.enabled = !!selectedFields.enabled;

      const response = await doFetch(`${apiBase}/api/devices/${device.deviceId}/discovery/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId: result.runId, mode, fields }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.error) throw new Error(body.error || `HTTP ${response.status}`);
      if (body.receiptUnconfirmed) {
        const lead = body.changed ? "Changes saved." : "Nothing needed to change.";
        setUnrecorded(`${lead} We couldn\u2019t confirm the lookup history. Run a new lookup before applying again.`);
        onRefresh?.();
        return;
      }
      setApplyOk(true);
      onApplied();
    } catch (error) {
      setApplyError(error.message);
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal discovery-modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{mode === "replace" ? "Re-check device info" : "Recognize this device"}</h3>
          <button className="btn-ghost" onClick={onClose} aria-label="Close">✕</button>
        </div>

        {status === "loading" && (
          <div className="discovery-status-pane">
            <p>Looking up {device.name}…</p>
            <p className="config-hint">
              Checking local discovery data{mode === "replace" ? " and comparing against the current configuration" : ""},
              plus an external lookup if one is configured on this deployment.
            </p>
          </div>
        )}

        {status === "error" && (
          <div className="discovery-status-pane">
            <p>{errorMessage || "The discovery service didn't respond in time."}</p>
            <button className="btn-secondary" onClick={onClose}>Close</button>
          </div>
        )}

        <HaProductLookup auth={auth} apiBase={apiBase} location={device.location} deviceId={device.deviceId} />

        {status === "ok" && match && (
          <div className="discovery-result">
            {result.matches.length > 1 && (
              <div className="discovery-match-tabs">
                {result.matches.map((m, i) => (
                  <button key={i} className={`btn-ghost ${i === matchIdx ? "btn-ghost-active" : ""}`} onClick={() => setMatchIdx(i)}>
                    Match {i + 1} ({m.confidence})
                  </button>
                ))}
              </div>
            )}

            <span className={`candidate-badge lifecycle-${match.confidence}`}>{match.confidence} confidence</span>
            <p className="discovery-summary">{match.summary}</p>

            {mode === "replace" && <p className="config-hint">Check a field to replace its current value with what was found below. Nothing changes until you click Replace.</p>}

            <div className="discovery-fields">
              {match.suggestedName && (
                <label className="discovery-field-row">
                  <input type="checkbox" checked={!!selectedFields.name} onChange={() => toggleField("name")} />
                  <span className="discovery-field-label">Name</span>
                  {mode === "replace" && <span className="discovery-field-current">{device.name} →</span>}
                  <span className="discovery-field-value">{match.suggestedName}</span>
                </label>
              )}
              {mode === "replace" && match.suggestedType && (
                <label className="discovery-field-row">
                  <input type="checkbox" checked={!!selectedFields.type} onChange={() => toggleField("type")} />
                  <span className="discovery-field-label">Type</span>
                  <span className="discovery-field-current">{device.type} →</span>
                  <span className="discovery-field-value">{match.suggestedType}</span>
                </label>
              )}
              {mode === "replace" && (match.suggestedCapabilities || []).length > 0 && (
                <label className="discovery-field-row">
                  <input type="checkbox" checked={!!selectedFields.capabilities} onChange={() => toggleField("capabilities")} />
                  <span className="discovery-field-label">Capabilities</span>
                  <span className="discovery-field-value">{match.suggestedCapabilities.join(", ")}</span>
                </label>
              )}
              {mode === "new" && (
                <label className="discovery-field-row">
                  <input type="checkbox" checked={!!selectedFields.enabled} onChange={() => toggleField("enabled")} />
                  <span className="discovery-field-label">Enable immediately</span>
                </label>
              )}
            </div>

            {mode === "new" && (match.suggestedType || (match.suggestedCapabilities || []).length > 0) && (
              <p className="config-hint">
                Import keeps this device's current type and capabilities. Suggested:{" "}
                {[match.suggestedType, (match.suggestedCapabilities || []).join(", ")].filter(Boolean).join("; ")}.
                {" "}To change them, import first, then use Re-check device info under Change.
              </p>
            )}

            <div className="dm-why-card">
              <strong>Setup / install info{match.installGuide.mode !== "linkonly" ? ` (${match.installGuide.mode})` : ""}</strong>
              <span>{match.installGuide.content}</span>
            </div>

            {match.sources.length > 0 ? (
              <div className="discovery-sources">
                <strong>Sources</strong>
                {match.sources.map((s, i) => (
                  <a key={i} href={s.url} target="_blank" rel="noreferrer" className="discovery-source-link">
                    {s.title || s.url} <ExternalLink size={11}/>
                  </a>
                ))}
              </div>
            ) : (
              <p className="config-hint">No external sources were found for this match — treat the summary above as unverified.</p>
            )}

            {applyError && <p className="action-result action-error">Not applied: {applyError}</p>}
            {applyOk && <p className="action-result action-ok"><CheckCircle size={13}/> Applied.</p>}
            {unrecorded && <p className="action-result action-error" role="alert">{unrecorded}</p>}

            <div className="modal-actions">
              <button className="btn-ghost" onClick={onClose}>Close</button>
              <button className="btn-primary" onClick={apply} disabled={applying || applyOk || !!unrecorded || nothingSelected}>
                {applying ? "Applying…" : mode === "replace" ? "Replace device settings with new definitions" : "Import this device"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Panel: Monitoring ─────────────────────────────────────────────────────

// Replaced the embedded Grafana iframe, 2026-08-08 -- three separate fix
// attempts (URL/subpath, SameSite cookie, a theory that was then
// disproven live) all failed. Root cause landed on either browser-level
// third-party cookie blocking or the iframe request never reaching the
// server at all -- see docs/ontology.yaml's cabin_grafana_public_access
// notes. User's own call: stop fighting the iframe, query Prometheus
// directly (via cabin-backend's new /api/frigate-metrics -- Prometheus
// itself stays Tailscale/internal-only, never exposed publicly) for the
// one metric that actually matters, and link out to the full Grafana
// dashboard for anyone who wants more detail.

// Exported for src/App.test.jsx. Pure function, no fetch/state -- kept
// separate from "no data yet" (fps === undefined/null) so an unreachable
// Prometheus never reads as "camera confirmed down," same reasoning as
// SecurityBadge's Unknown state.
//
// motionGated (2026-10-21, from /api/frigate-metrics): Blink-relayed cameras
// have no continuous stream -- they only run while Blink's cloud sees motion
// -- so exactly 0 fps is their normal idle state, not a lost signal. A
// continuous camera at 0 fps is still "No signal".
export function cameraHealthLabel(fps, motionGated = false) {
  if (fps == null) return { label: "Unknown", className: "camera-health-unknown" };
  if (fps > 0) return { label: `${fps.toFixed(1)} fps`, className: "camera-health-ok" };
  return motionGated
    ? { label: "Idle · waits for motion", className: "camera-health-idle" }
    : { label: "No signal", className: "camera-health-down" };
}

// Camera ids carry their location as a "home_" prefix (the same convention
// MqttBridgeService.deriveCameraLocation uses); /api/frigate-metrics returns
// every Frigate camera regardless of site. Only the two known sites filter --
// any other configured location keeps showing everything.
export function cameraBelongsToLocation(cameraId, locationId) {
  if (locationId !== "cabin" && locationId !== "home") return true;
  return (cameraId.startsWith("home_") ? "home" : "cabin") === locationId;
}

function useFrigateMetrics(apiBase) {
  const [metrics, setMetrics] = useState({});
  useEffect(() => {
    const fetchMetrics = () =>
      fetch(`${apiBase}/api/frigate-metrics`).then(r => r.json()).then(setMetrics).catch(() => {});
    fetchMetrics();
    const t = setInterval(fetchMetrics, 15000);
    return () => clearInterval(t);
  }, [apiBase]);
  return metrics;
}

export function CameraHealthPanel({ locCfg }) {
  const metrics = useFrigateMetrics(locCfg.apiBase);
  const cameraIds = Object.keys(metrics).filter(id => cameraBelongsToLocation(id, locCfg.id));
  const dashboardUid = GRAFANA_DASHBOARD_UID[locCfg.id];

  return (
    <div className="embed-section">
      <div className="embed-label">Camera Health — {locCfg.label}</div>
      <div className="camera-health-grid">
        {cameraIds.length === 0 && (
          <p className="config-desc">No camera metrics available yet.</p>
        )}
        {cameraIds.map(id => {
          const { label, className } = cameraHealthLabel(metrics[id]?.cameraFps, metrics[id]?.motionGated === true);
          return (
            <div key={id} className={`camera-health-tile ${className}`}>
              <Camera size={16} />
              <span className="camera-health-name">{id}</span>
              <span className="camera-health-value">{label}</span>
            </div>
          );
        })}
      </div>
      {dashboardUid ? (
        <a className="btn-secondary" href={`${locCfg.grafanaUrl}/grafana/d/${dashboardUid}`}
          target="_blank" rel="noreferrer">
          Open Full Dashboard in Grafana ↗
        </a>
      ) : (
        <p className="config-hint">No Grafana dashboard configured for {locCfg.label} yet.</p>
      )}
    </div>
  );
}

// Renders KPI tiles + Grafana + event log for a single location.
// Which device types get a KPI tile at all, and how each one's tile is
// built -- pulled out of LocationMonitoringSection as a pure function
// (2026-08-25) so the grid can iterate devices in the user's saved order
// instead of a fixed per-type sequence, while every type's existing
// icon/label/value logic stays byte-for-byte the same. Returns null for
// any device type that never got a tile before (unchanged).
// reportingRelationships (D13/bug #4, default {} so every existing direct
// call -- App.test.jsx's reorder tests included -- keeps working unchanged)
// is the same shape SensorHistoryPanel fetches from
// GET /api/devices/reporting-relationships: { deviceId: [{semanticField,
// displayLabel, ...}] }. Only consulted for single-service device types
// (HUMIDITY_SENSOR, CO_SENSOR) where exactly one measurement backs the
// whole tile -- TEMPERATURE_SENSOR's combined temp+humidity tile is
// legitimately device-level, not a single Service Entity, so it's
// deliberately left on device.name.
export function kpiTileFor(device, tempUnit, reportingRelationships = {}, { signedIn = false } = {}) { // exported for src/App.test.jsx's Monitoring reorder tests
  const curatedLabel = (semanticField) =>
    (reportingRelationships[device.deviceId] || []).find(r => r.semanticField === semanticField)?.displayLabel;
  switch (device.type) {
    case "WATER_PRESSURE_SENSOR":
      return { icon: Droplets, label: "Water Pressure", deviceId: device.deviceId,
        value: readingText("psi", device.attributes?.psi, " PSI"), state: device.state };
    case "THERMOSTAT":
      return { icon: Thermometer, label: device.name, deviceId: device.deviceId,
        value: fmtTemp(device.attributes?.current_temperature, tempUnit), state: device.state };
    case "TEMPERATURE_SENSOR": {
      const temp = device.attributes?.temperature;
      const hum  = device.attributes?.humidity;
      const val  = [fmtTemp(temp, tempUnit), formatReading("humidity", hum) !== null && readingText("humidity", hum, "%")]
        .filter(Boolean).join(" · ") || "—";
      const outdoor = isOutdoorDevice(device);
      return { icon: outdoor ? CloudSun : Thermometer, label: device.name, deviceId: device.deviceId, value: val, state: device.state, outdoor };
    }
    // 2026-08-27: these four types didn't exist yet when this switch was
    // written, and fell through to the default (no tile at all) once
    // added for charting -- found live via a real user report: Kidde's
    // humidity/CO2/air-quality readings appeared correctly in Sensor
    // History but never got a Monitoring tile, and its CO alarm (a real
    // safety device) had no tile either. HUMIDITY_SENSOR is its own case
    // (not folded into TEMPERATURE_SENSOR's combined tile) because,
    // unlike the native Zigbee combo sensor, a 3rd-party integration's
    // humidity is usually its own separate device/entity with no
    // sibling `temperature` attribute to pair it with.
    case "HUMIDITY_SENSOR":
      return { icon: Droplets, label: curatedLabel("humidity") || device.name, deviceId: device.deviceId,
        value: readingText("humidity", device.attributes?.humidity, "%"), state: device.state,
        outdoor: isOutdoorDevice(device) };
    case "CO2_SENSOR":
      return { icon: Wind, label: curatedLabel("co2") || device.name, deviceId: device.deviceId,
        value: readingText("co2", device.attributes?.co2, " ppm"), state: device.state };
    case "AIR_QUALITY_SENSOR": {
      const unit = airQualitySourceUnit(device);
      return { icon: Wind, label: device.name, deviceId: device.deviceId,
        value: readingText("airQualityIndex", device.attributes?.airQualityIndex, unit ? ` ${unit}` : ""), state: device.state };
    }
    case "CO_SENSOR":
      return { icon: Wind, label: curatedLabel("co") || device.name, deviceId: device.deviceId,
        value: readingText("co", device.attributes?.co, " ppm"), state: device.state };
    // PM2.5 mass concentration, never an air quality index. The bridge gives no source reading time.
    case "PM2_5_SENSOR":
      return { icon: Wind, label: curatedLabel("pm2_5") || device.name, deviceId: device.deviceId,
        value: readingText("pm2_5", device.attributes?.pm2_5, " µg/m³"), state: device.state,
        footnote: "PM2.5, freshness unknown" };
    // Sensirion relative indexes: no unit, never a concentration or an air quality index.
    case "VOC_INDEX_SENSOR":
      return { icon: Wind, label: curatedLabel("voc_index") || device.name, deviceId: device.deviceId,
        value: readingText("voc_index", device.attributes?.voc_index), state: device.state,
        footnote: "VOC index (relative), freshness unknown" };
    case "NOX_INDEX_SENSOR":
      return { icon: Wind, label: curatedLabel("nox_index") || device.name, deviceId: device.deviceId,
        value: readingText("nox_index", device.attributes?.nox_index), state: device.state,
        footnote: "NOx index (relative), freshness unknown" };
    case "SMOKE_ALARM":
    case "CO_ALARM":
      return { icon: ShieldAlert, label: device.name || "Smoke/CO Alarm", deviceId: device.deviceId,
        value: device.state || "UNKNOWN", state: device.state === "ALARM" ? "ALARM" : device.state };
    // D15 (Energy Device Ontology, 2026-09-05): this hardcoded "Energy"
    // label (and a device.attributes.state_w field that doesn't exist on
    // either real smart plug -- confirmed live, the real keys are power/
    // energy/current/voltage) is exactly the bug behind the user complaint
    // that drove this decision: a device with no name, no location, and no
    // indication of what the number means. Power (W) is the primary metric
    // per D15's sensor-card layout rule, energy (kWh) secondary in the same
    // line (matching TEMPERATURE_SENSOR's own temp+humidity combo above);
    // voltage/current are tertiary/collapsed -- available in the device
    // detail view's full attributes list and Sensor History, not this tile.
    case "POWER_METER": {
      const val = electricalValue(device.attributes);
      return { icon: Zap, label: curatedLabel("power") || device.name, deviceId: device.deviceId,
        value: val, state: device.state };
    }
    case "LOCK":
      return { icon: Lock, label: device.name, deviceId: device.deviceId, value: device.state, state: device.state };
    case "CAMERA":
      return { icon: Camera, label: device.name, deviceId: device.deviceId, value: device.state, state: device.state };
    // 2026-09-19 (user: "I want this on the monitoring dashboard live"): the
    // three safety-sensor types never had a tile, so a motion, door-contact or
    // water-leak sensor could be paired, reporting and alerting yet never appear
    // on this view. Only devices in active use get one (the same rule the alert
    // service applies) -- candidates/ignored/deferred stay off the dashboard.
    //
    // Motion and door contact are occupancy signals ("is anyone at the cabin"),
    // the one thing D14 protects (/api/presence, /api/events are gated for that
    // reason), and this dashboard is public. A signed-out viewer therefore sees
    // only that the sensor is online and its battery; the reading itself needs
    // sign-in. A leak reading is a hazard, not an occupancy signal, so it is
    // shown to everyone.
    case "MOTION_SENSOR":
    case "CONTACT_SENSOR": {
      const isMotion = device.type === "MOTION_SENSOR";
      if (!deviceIsInActiveUse(device) || !reportsField(device, isMotion ? "occupancy" : "contact")) return null;
      // 2026-11-05 (user report): a signed-out tile headlined "100% battery", which says nothing about what
      // the sensor is for. Battery is maintenance, not monitoring: it lives in the battery grouping, the
      // maintenance card and low-battery alerts. A signed-out viewer now gets a plain prompt instead, and a
      // neutral icon: the open/closed door icon would itself reveal the reading this branch withholds.
      if (!signedIn) {
        return { icon: isMotion ? Activity : DoorClosed, label: device.name, deviceId: device.deviceId,
          value: "Sign in for status", state: device.state };
      }
      const icon = isMotion ? Activity : (device.attributes?.contact === false ? DoorOpen : DoorClosed);
      const raw = isMotion ? device.attributes.occupancy : device.attributes.contact;
      const value = raw !== true && raw !== false ? "—"
        : isMotion ? (raw ? "Motion" : "Clear")
        : (raw ? "Closed" : "Open");
      return { icon, label: device.name, deviceId: device.deviceId, value, state: device.state };
    }
    case "WATER_LEAK_SENSOR": {
      if (!deviceIsInActiveUse(device) || !reportsField(device, "water_leak")) return null;
      const leak = device.attributes.water_leak;
      // Zigbee2MQTT publishes null (stored as the string "null") until a sensor
      // has ever reported -- unknown, not dry.
      const known = leak === true || leak === false;
      return { icon: Droplets, label: device.name, deviceId: device.deviceId,
        value: !known ? "—" : (leak ? "Wet" : "Dry"),
        state: leak === true ? "ALARM" : device.state };
    }
    case "HOME_ASSISTANT_ENTITY": {
      // C2 aurora (bounded): only the verified Cabin percentage and alert entities; every other HA entity has no tile.
      if (isAuroraAlertDevice(device)) {
        return { icon: CloudSun, label: "Aurora alert", deviceId: device.deviceId,
          value: auroraAlertText(device.attributes?.value), state: device.state, footnote: AURORA_FRESHNESS_NOTE };
      }
      if (!isAuroraPercentDevice(device)) return null;
      return { icon: CloudSun, label: "Aurora visibility", deviceId: device.deviceId,
        value: auroraPercentText(device.attributes?.value), state: device.state, footnote: AURORA_FRESHNESS_NOTE };
    }
    default:
      return null;
  }
}

// 2026-11-11 (user report): the outside probe (temp_outside_lowest) was drawn and tiled exactly like
// an indoor sensor, so a reading near freezing outside looked like the building was near freezing
// ("scary" while the house was fine). A temperature or humidity device placed outside is now marked
// as such everywhere it is shown: dashed line and "(outdoor)" label in Sensor History, an "Outdoor"
// tag and its own icon on the Monitoring tile.
//
// How a device is known to be outside: an explicit `attributes.placement` ("outdoor" or "indoor")
// always wins; until that attribute is set anywhere, the word outside/outdoor/exterior in its room
// (`area`), name or id decides (z2m-temp_outside_lowest). The wording rule is the interim half: a
// device whose name does not say so must be given `placement: "outdoor"`. Only used for temperature
// and humidity readings, where the distinction changes how a number is read.
const OUTDOOR_WORDS = /\b(outside|outdoors?|exterior)\b/i;
export function isOutdoorDevice(device) {
  const placement = device?.attributes?.placement;
  if (typeof placement === "string" && placement) return placement.toLowerCase() === "outdoor";
  return [device?.attributes?.area, device?.name, device?.deviceId]
    .some(v => typeof v === "string" && OUTDOOR_WORDS.test(v.replace(/[_-]+/g, " ")));
}

// Same rule ActiveAlertService applies (lifecycleState().allowsActiveUse()):
// a candidate, ignored or deferred device is not something to watch.
function deviceIsInActiveUse(device) {
  return !["CANDIDATE", "IGNORED", "DEFERRED"].includes(deviceLifecycleState(device));
}

// A device only gets a safety-sensor tile if it actually carries the reading.
// Home Assistant re-discovers the same physical Zigbee sensors as separate
// enabled records (e.g. ha-cabin-binary-sensor-motion-entry-occu) with none of
// the Zigbee fields; without this check each one would add a second, empty tile.
function reportsField(device, field) {
  return Object.prototype.hasOwnProperty.call(device.attributes || {}, field);
}

// 2026-08-25: real in-app historical trend view, replacing the Grafana
// link-out entirely -- Grafana proved unreliable/unfit for this specific
// need (see docs/MAINTENANCE.md Known Issues: a datasource-uid crash-
// loop, then a stale-panel-uid "no data" bug, then a login wall) for
// what turned out to actually be evidence for an active insurance claim
// -- a timestamped humidity/temperature trend a person can read and
// export without logging into a separate tool, not a live dashboard.
// Backed by GET /api/events/telemetry-history (day-bucketed min/avg/max,
// CabinEventService.dailyAggregates()) -- not raw event replay, which
// caps at 200 rows and can't cover weeks at this sensor network's
// ~10-15min sample interval.
// Reusable "3rd-party/non-native sensor onboarding" pattern, frontend half
// (see HomeAssistantDiscoveryService.semanticFieldFor()'s javadoc for the
// backend half, and the cabin-3rd-party-device-onboarding skill for the
// full pattern write-up). Each option's `types` list (REMOVED 2026-11-14, slice S1 of the
// ontology-drives-device-adds roadmap: nothing read it, the picker gates on observed fields from
// GET /api/events/reported-fields, and the backend's DeviceType.telemetryFields() is the one list of what a
// type reports, already served as attributes.reportsFields) was which DeviceType(s)
// can actually produce that payload field -- added 2026-08-27 when Kidde's
// CO2/air-quality/CO entities turned out to be excluded by this panel's old
// `d.type === "TEMPERATURE_SENSOR"`-only filter (docs/MAINTENANCE.md's own
// note: "same underlying endpoint would serve them, just needs the picker
// widened"). Onboarding a future non-native sensor type (a new HACS
// integration, a different vendor) should mean adding one entry here plus
// one DeviceType/semanticFieldFor() case backend-side -- nothing else in
// this component should need to change.
// Order matters: it's also the default-selection order for whichever
// device is selected (fieldOptions[0]) -- "humidity" stays before
// "temperature" specifically to preserve this panel's pre-existing default
// (a Zigbee TEMPERATURE_SENSOR device defaulted to showing humidity first).
// power/energy/current/voltage added 2026-09-05 (D15, Energy Device
// Ontology) -- POWER_METER devices already report all four live (see
// DeviceType.telemetryFields()'s own D15 case); this is the onboarding
// this component's own comment above describes ("adding one entry here
// plus one DeviceType case -- nothing else in this component should need
// to change").
const SENSOR_FIELD_OPTIONS = [
  { value: "humidity", label: "Humidity" },
  { value: "temperature", label: "Temperature" },
  { value: "co2", label: "CO₂" },
  { value: "airQualityIndex", label: "Air Quality Index" },
  { value: "pm2_5", label: "PM2.5" },
  { value: "voc_index", label: "VOC index" },
  { value: "nox_index", label: "NOx index" },
  { value: "co", label: "CO" },
  { value: "power", label: "Power" },
  { value: "energy", label: "Energy" },
  { value: "current", label: "Current" },
  { value: "voltage", label: "Voltage" },
];
const SENSOR_FIELD_UNITS = {
  temperature: "°", humidity: "%", co2: " ppm", co: " ppm", airQualityIndex: "", pm2_5: " µg/m³",
  voc_index: "", nox_index: "",
  power: " W", energy: " kWh", current: " A", voltage: " V",
};
// "airQualityIndex" holds two different quantities: a volatile organic compound concentration (HA
// device_class volatile_organic_compounds*, with a unit such as ppb) and a unitless air quality index (aqi).
// The unit therefore comes from the sensor's own reported metadata, and is never guessed.
export function airQualitySourceUnit(device) {
  const attributes = device?.attributes || {};
  if (!String(attributes.device_class || "").startsWith("volatile_organic_compounds")) return "";
  return String(attributes.unit_of_measurement || "").trim();
}
// Human labels for DeviceStatus.attributes.reportsFields (DeviceType.telemetryFields()
// backend-side) -- reuses this same picker's own labels so "Reports: Humidity" in
// Device Manager's device detail and "Humidity" in the Sensor History field picker
// never say the same field two different ways.
const SENSOR_FIELD_LABELS = Object.fromEntries(SENSOR_FIELD_OPTIONS.map(o => [o.value, o.label]));
// W-173: the resolutions GET /api/events/telemetry-history answers in. "1d" is the default and is never
// sent, so the day request is the same one as before. The finer ones need a signed-in session.
const SENSOR_HISTORY_RESOLUTIONS = [
  { value: "1d", label: "1 day" },
  { value: "1h", label: "1 hour" },
  { value: "15m", label: "15 minutes" },
  { value: "5m", label: "5 minutes" },
];
// 60 days at 5 minutes is over 17,000 times: the table draws the newest ones, the chart and CSV all of them.
export const SENSOR_HISTORY_TABLE_LIMIT = 500;
const zonedFormatters = new Map();
// An instant on the wall clock of a named zone (the one the server aligned its buckets to), never the
// viewer's: { date: "2026-11-27", time: "14:35:00", offset: "-06:00", label: "Nov 27, 2:35 PM CST" }.
export function zonedTime(instant, timeZone) {
  let f = zonedFormatters.get(timeZone);
  if (!f) {
    f = {
      parts: new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit",
        day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "longOffset" }),
      label: new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", hour: "numeric",
        minute: "2-digit", timeZoneName: "short" }),
    };
    zonedFormatters.set(timeZone, f);
  }
  const date = new Date(instant);
  const p = Object.fromEntries(f.parts.formatToParts(date).map(x => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    time: `${p.hour}:${p.minute}:${p.second}`,
    offset: p.timeZoneName.replace("GMT", "") || "+00:00",
    label: f.label.format(date),
  };
}
// W-175: a day point's `day` is the instant its bucket starts. Production cuts day buckets in UTC
// (date_trunc in the database session zone; the day answer names no zone, backlog W-30), so a day is dated
// in UTC, never on the viewer's clock, which west of UTC is still on the day before at that instant.
export const DAY_BUCKET_ZONE = "UTC";
// "2026-11-27", for export.
export const dayBucketDate = (day) => zonedTime(day, DAY_BUCKET_ZONE).date;
// The same date written the viewer's usual way, for the screen.
export const dayBucketLabel = (day) => new Date(day).toLocaleDateString(undefined, { timeZone: DAY_BUCKET_ZONE });
// Today's highest reading in the property's zone, the earliest one if the same value came twice.
export function todaysPeak(points, timeZone, now = new Date()) {
  const today = zonedTime(now, timeZone).date;
  return points.reduce((best, p) =>
    p.max != null && p.maxAt && (!best || p.max > best.max) && zonedTime(p.maxAt, timeZone).date === today ? p : best, null);
}
// Cycled by selection order for the multi-device chart/legend below --
// picked for contrast against this panel's dark background, not tied to
// any device's own identity (a device can move between colors across
// re-selections; the legend is what ties color back to name each render).
const SENSOR_HISTORY_COLORS = ["var(--chart-1, #58a6ff)", "var(--chart-2, #3fb950)", "var(--chart-3, #f0883e)", "var(--chart-4, #f85149)", "var(--chart-5, #a371f7)", "var(--chart-6, #39c5cf)", "var(--chart-7, #d29922)", "var(--chart-8, #ec6cb9)"];

// Outdoor baseline: the fields a nearby airport station can be compared against. Dew point is the
// measure that tells "the weather got wetter" apart from "the building still holds moisture," so a
// temperature chart also gets it. Daily values come from GET /api/weather/outdoor-history (Celsius
// and percent, UTC days keyed by the first 10 characters of `day`, same as the indoor points).
export const OUTDOOR_BASELINE_FIELDS = new Set(["humidity", "temperature"]);
// 2026-11-11 (user): a value pulled from a weather service is not a continuous record the way a
// sensor in the building is, so it is drawn as single points, never joined into a line: three per
// day, the daily high (up triangle), mean (circle) and low (down triangle). A line stays reserved
// for readings this system measured itself. Each series carries min/max beside the mean
// (`OutdoorDailyPoint` low/high); a day from an older backend without them shows the mean alone.
const OUTDOOR_BASELINE_STYLE = {
  rhPct: { color: "var(--chart-base, #8b949e)" },
  tempC: { color: "var(--chart-base, #8b949e)" },
  dewpointC: { color: "var(--chart-base-2, #b1bac4)" },
};
const OUTDOOR_EXTREME_KEYS = {
  rhPct: ["rhMinPct", "rhMaxPct"],
  tempC: ["tempMinC", "tempMaxC"],
  dewpointC: ["dewpointMinC", "dewpointMaxC"],
};
export function outdoorBaselineSeries(field, outdoor) {
  const pts = Array.isArray(outdoor?.points) ? outdoor.points : [];
  if (pts.length === 0) return [];
  const specs = field === "humidity" ? [{ key: "rhPct", label: "Outdoor humidity" }]
    : field === "temperature" ? [{ key: "tempC", label: "Outdoor temperature" }, { key: "dewpointC", label: "Outdoor dew point" }]
    : [];
  const stations = [...new Set(pts.map(p => p.station).filter(Boolean))];
  const suffix = stations.length ? ` (${stations.join("/")})` : "";
  return specs.map(sp => {
    const [minKey, maxKey] = OUTDOOR_EXTREME_KEYS[sp.key];
    return {
      key: sp.key,
      label: `${sp.label}${suffix}`,
      ...OUTDOOR_BASELINE_STYLE[sp.key],
      byDay: Object.fromEntries(pts.filter(p => p[sp.key] != null)
        .map(p => [String(p.day).slice(0, 10), {
          value: p[sp.key], min: p[minKey] ?? null, max: p[maxKey] ?? null, n: p.sampleCount, partial: !!p.partial,
        }])),
    };
  });
}
// "mean (low–high)" for a table cell; just the mean when the day has no extremes.
export function outdoorCellText(o, toDisplay, unit, field = "temperature") {
  const f = v => `${formatReading(field, toDisplay(v))}${unit}`;
  const spread = o.min != null && o.max != null ? ` (low ${f(o.min)}, high ${f(o.max)})` : "";
  return `${f(o.value)}${spread} (n=${o.n})${o.partial ? " (partial)" : ""}`;
}

const SENSOR_HISTORY_KNOWN_FIELDS = new Set(SENSOR_FIELD_OPTIONS.map(o => o.value));

// D16 (Reporting Topics IA, ratified 2026-09-05): the Topic picker is the
// only navigation layer -- no dropdown of raw measurement_types. This is a
// direct mirror of the backend's own ReportingTopics.UNAMBIGUOUS_BY_MEASUREMENT_TYPE
// (topicFor()'s non-gated branch), same pattern already used for
// SENSOR_FIELD_UNITS above -- safe to hardcode because these seven fields are
// topic-unconditional and ratified, not a guess. voltage/current are
// deliberately absent here: they're the one pair D16 gates on the reporting
// device's own DeviceType (POWER_METER only), which only the backend can
// resolve (see topicForDeviceField below, which asks
// /api/devices/reporting-relationships's own computed reportsTo for exactly
// these two). security_presence's own fields (occupancy/contact/water_leak)
// have no entry in SENSOR_FIELD_OPTIONS at all -- they're binary state
// changes, not day-bucketed numeric history this panel's chart can render.
const TOPIC_BY_FIELD = {
  temperature: "comfort_air", humidity: "comfort_air", co: "comfort_air",
  co2: "comfort_air", airQualityIndex: "comfort_air", pm2_5: "comfort_air",
  voc_index: "comfort_air", nox_index: "comfort_air",
  power: "energy", energy: "energy",
};
const DEVICE_TYPE_GATED_FIELDS = new Set(["voltage", "current"]);

// Five Topics, same order and reports_to[] values as the ratified D16
// section -- alert_history and occupancy are deliberately not per-service
// assignments (pure computed views, Cowork-ratified 2026-09-05), so they
// never appear in TOPIC_BY_FIELD; they get their own render branch below
// instead of the field/chart UI the other three share.
const REPORTING_TOPICS = [
  { id: "comfort_air", label: "Comfort & Air" },
  { id: "security_presence", label: "Security & Presence" },
  { id: "energy", label: "Energy" },
  { id: "alert_history", label: "Alert History" },
  { id: "occupancy", label: "Occupancy", comingSoon: true },
];

// "12 min", "2 h 5 min". Active time is a sum of short sensor-on periods, so
// whole minutes are honest precision; sub-minute days read "<1 min", not "0".
export function formatActiveTime(minutes) {
  if (!minutes || minutes <= 0) return "0 min";
  if (minutes < 1) return "<1 min";
  const total = Math.round(minutes);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
}

export function formatDaysSince(n) {
  if (n === 0) return "today";
  if (n === 1) return "yesterday";
  return `${n} days ago`;
}

// "2026-09-14" -> "Mon Sep 14". Formatted in UTC from a noon timestamp so the
// server's calendar date is what's shown regardless of the browser's zone.
export function formatPresenceDay(isoDate) {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-US",
    { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

const PRESENCE_METRICS = [
  { id: "visits", label: "Visits", unit: "visit", hint: "Separate times someone was there -- activations closer together than the visit gap count as one." },
  { id: "activations", label: "Activations", unit: "activation", hint: "Every time the sensor went from clear to motion." },
  { id: "activeMinutes", label: "Active time", unit: "min", hint: "How long the sensor reported motion." },
];

// Security & Presence topic: when each motion sensor was active, by day. Built
// from GET /api/presence/activity, which reads the OCCUPANCY_SENSOR_ACTIVATED/
// CLEARED events the Zigbee adapter records at ingest (OccupancyEdges.java) --
// transitions, not the occupancy field repeated on every battery report.
// Occupancy history is D14-protected, so the endpoint requires a signed-in
// adult/administrator; anyone else sees an explanation instead of an empty chart.
export function PresenceActivityView({ apiBase, location, authedFetch = fetch }) {
  const [days, setDays] = useState(30);
  const [metric, setMetric] = useState("visits");
  const [state, setState] = useState({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    // One backend can serve more than one location's sensors, so a
    // location's Monitoring view asks for just its own.
    const scope = location ? `&location=${encodeURIComponent(location)}` : "";
    authedFetch(`${apiBase}/api/presence/activity?days=${days}${scope}`)
      .then(async r => {
        if (r.status === 401 || r.status === 403) return { status: "denied" };
        if (!r.ok) return { status: "error" };
        const data = await r.json();
        return Array.isArray(data?.sensors) ? { status: "ok", data } : { status: "error" };
      })
      .catch(() => ({ status: "error" }))
      .then(next => { if (!cancelled) setState(next); });
    return () => { cancelled = true; };
  }, [apiBase, location, days, authedFetch]);

  if (state.status === "loading") return <p className="config-hint">Loading…</p>;
  if (state.status === "denied") {
    return <p className="config-hint">Motion history shows when rooms were in use, so it is limited to signed-in adult household members.</p>;
  }
  if (state.status === "error") return <p className="config-hint">Could not load motion history right now.</p>;

  const { sensors, timezone, visitGapMinutes } = state.data;
  const activeMetric = PRESENCE_METRICS.find(m => m.id === metric);
  const timeIn = (iso) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: timezone });

  return (
    <div className="presence-activity">
      <div className="sensor-history-controls">
        <label className="dm-toolbar-select">Range
          <select value={days} onChange={e => setDays(Number(e.target.value))}>
            <option value={7}>7 days</option>
            <option value={14}>14 days</option>
            <option value={30}>30 days</option>
            <option value={60}>60 days</option>
            <option value={90}>90 days</option>
          </select>
        </label>
        <div className="presence-metric-toggle" role="group" aria-label="Chart metric">
          {PRESENCE_METRICS.map(m => (
            <button key={m.id} type="button" title={m.hint}
              className={`sensor-history-device-chip${metric === m.id ? " selected" : ""}`}
              aria-pressed={metric === m.id} onClick={() => setMetric(m.id)}>
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {sensors.length === 0 && (
        <p className="config-hint">No motion history recorded yet.</p>
      )}

      {sensors.map(s => {
        const values = s.byDay.map(d => d[metric]);
        const max = Math.max(...values, 0);
        const maxHour = Math.max(...s.byHour, 0);
        return (
          <section key={s.deviceId} className="presence-sensor" aria-label={s.name}>
            <header className="presence-sensor-head">
              <span className="presence-sensor-name">{s.name}</span>
              <span className="config-hint">
                Last activity {formatDaysSince(s.daysSinceLastActivity)}, {timeIn(s.lastActivation)}
                {s.battery != null && ` · ${s.battery}% battery`}
              </span>
            </header>

            <dl className="presence-stats">
              <div><dt>Visits</dt><dd>{s.totals.visits}</dd></div>
              <div><dt>Activations</dt><dd>{s.totals.activations}</dd></div>
              <div><dt>Active time</dt><dd>{formatActiveTime(s.totals.activeMinutes)}</dd></div>
              <div><dt>Days with activity</dt><dd>{s.totals.activeDays} of {s.totals.days}</dd></div>
            </dl>

            <div className="presence-chart" role="img"
              aria-label={`${activeMetric.label} per day for ${s.name}, last ${s.totals.days} days`}>
              {s.byDay.map(d => {
                const v = d[metric];
                const detail = d.activations === 0
                  ? "no activity"
                  : `${d.visits} visit${d.visits === 1 ? "" : "s"} · ${d.activations} activation${d.activations === 1 ? "" : "s"} · ${formatActiveTime(d.activeMinutes)} · ${timeIn(d.firstAt)}–${timeIn(d.lastAt)}`;
                return (
                  <div key={d.date} className="presence-bar-slot" title={`${formatPresenceDay(d.date)}: ${detail}`}>
                    <div className={`presence-bar${v > 0 ? "" : " zero"}`}
                      style={{ height: v > 0 && max > 0 ? `${Math.max(6, (v / max) * 100)}%` : undefined }} />
                  </div>
                );
              })}
            </div>
            <div className="presence-chart-axis">
              <span>{formatPresenceDay(s.byDay[0].date)}</span>
              <span>{activeMetric.label} per day · tallest {activeMetric.id === "activeMinutes" ? formatActiveTime(max) : max}</span>
              <span>{formatPresenceDay(s.byDay[s.byDay.length - 1].date)}</span>
            </div>

            <div className="presence-hours" role="img" aria-label={`Activations by hour of day for ${s.name}`}>
              {s.byHour.map((count, hour) => (
                <div key={hour} className="presence-hour"
                  title={`${hour % 12 === 0 ? 12 : hour % 12}${hour < 12 ? " AM" : " PM"}: ${count} activation${count === 1 ? "" : "s"}`}
                  style={{ opacity: count > 0 && maxHour > 0 ? 0.2 + 0.8 * (count / maxHour) : 0.06 }} />
              ))}
            </div>
            <div className="presence-chart-axis presence-hours-axis">
              <span>12a</span><span>6a</span><span>12p</span><span>6p</span><span>11p</span>
            </div>

            <details className="presence-day-table">
              <summary>Day by day</summary>
              <div className="sensor-history-table-wrap">
                <table className="sensor-history-table">
                  <thead><tr><th>Day</th><th>Visits</th><th>Activations</th><th>Active time</th><th>First</th><th>Last</th></tr></thead>
                  <tbody>
                    {[...s.byDay].reverse().map(d => (
                      <tr key={d.date}>
                        <td>{formatPresenceDay(d.date)}</td>
                        <td>{d.visits}</td>
                        <td>{d.activations}</td>
                        <td>{d.activations === 0 ? "—" : formatActiveTime(d.activeMinutes)}</td>
                        <td>{d.firstAt ? timeIn(d.firstAt) : "—"}</td>
                        <td>{d.lastAt ? timeIn(d.lastAt) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </section>
        );
      })}

      <p className="config-hint">
        A visit is a run of activations less than {visitGapMinutes} minutes apart. Days and hours are {timezone} time.
        Activity from before this view existed was reconstructed from the sensors' stored readings; these daily totals are kept permanently.
      </p>
    </div>
  );
}

// 2026-08-27: redesigned from a single-device/single-field picker into a
// field-first, multi-device chart -- the user's own two-step request: (1)
// pick a field (e.g. Humidity) and see every device that actually reports
// it; (2) a real multi-select toggle (click a device to include/exclude
// it, "Select all"/"Clear" for the group action) so several devices'
// history charts and downloads together -- this is what makes "show me
// every humidity reading in one place" (the insurance-inspection use case
// this panel exists for) a single view instead of switching one device
// at a time.
//
// Found the same day: gating step (1) on DeviceType.telemetryFields()'s
// static per-type reportsFields (docs/ontology.yaml's device_reports_fields)
// was too blunt -- it assumes every TEMPERATURE_SENSOR reports humidity
// too (true for the Sonoff SNZB-02WD combo units this rule was written
// around), but z2m-temp_outside_lowest (model SNZB-02LD, also typed
// TEMPERATURE_SENSOR) has never once logged a humidity reading, confirmed
// against its real 90-day history. A type-level guess can't tell those
// apart; only observed data can. This panel now gates on
// GET /api/events/reported-fields (CabinEventService.reportedFieldsByDevice(),
// literally "which fields has this specific device ever actually logged")
// instead, intersected with SENSOR_HISTORY_KNOWN_FIELDS so an incidental
// numeric key this app doesn't chart (battery, linkquality, a calibration
// offset) never becomes a bogus Field option. Also now excludes disabled
// devices -- previously missing here unlike the Monitoring grid's own
// `enabled` filter, which is why every disabled native/HA-duplicate pair
// (temp_kitchen vs. its disabled "temp_kitchen Humidity"/"temp_kitchen
// Temperature" HA duplicates, the disabled Loonie Mc Frigerton fridge
// zone/setpoint entities, a disabled dead Kidde entity) cluttered the
// picker with extra columns that could never have real data.
// ─── Alert History log (W-64, D16 "Alert History") ─────────────────────────
// A reviewable record of what happened to alerts, not just what is active:
// device conditions raised/cleared, every ignore/snooze/bring-back/snooze-
// expiry, and the automation alerts already in the event log. GET
// /api/alerts/history needs a signed-in session (it lists door/motion times
// and who silenced what), so the log degrades to a sign-in note rather than
// an empty list. Reads and writes use the cabin API base, the same one
// ignore/snooze writes already go to.
const ALERT_HISTORY_WINDOWS = [
  { id: "24h", label: "Last 24 hours" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
];

export const ALERT_ACTION_LABELS = {
  RAISED: "Raised",
  RESOLVED: "Cleared on its own",
  IGNORED: "Ignored",
  SNOOZED: "Snoozed",
  UN_IGNORED: "Brought back",
  SNOOZE_EXPIRED: "Snooze ended",
};

function alertHistorySubject(entry, deviceName) {
  const where = deviceName || entry.deviceId;
  if (entry.title) return entry.kind === "device" ? entry.title : `${entry.title}${where ? ` — ${where}` : ""}`;
  if (entry.kind === "device") return `${where || "A device"}: ${(entry.condition || "alert").replaceAll("_", " ").toLowerCase()}`;
  if (entry.kind === "automation") return `${humanizeRuleId(entry.ruleId)}${where ? ` — ${where}` : ""}`;
  return entry.alertKey;
}

// Client-side twin of backend AlertKeys.parse(), only for labelling a
// silenced alert from its key alone.
function parseAlertKey(alertKey) {
  const device = alertKey.startsWith("device:");
  const automation = alertKey.startsWith("automation:");
  if (!device && !automation) return { kind: "unknown" };
  const rest = alertKey.slice(device ? "device:".length : "automation:".length);
  const split = rest.lastIndexOf(":");
  if (split < 0) return { kind: device ? "device" : "automation" };
  const head = rest.slice(0, split);
  const tail = rest.slice(split + 1);
  if (device) return { kind: "device", deviceId: head, condition: tail === "alarm" ? "DEVICE_ALARM" : tail === "missed-checkin" ? "MISSED_CHECKIN" : tail };
  return { kind: "automation", ruleId: head, deviceId: tail === "none" ? null : tail };
}

export function AlertHistoryLog({ devices = [], location, authedFetch = fetch, signedIn = false }) {
  const app = useApp();
  const setActivePanel = app?.setActivePanel;
  const setPendingDeviceFocus = app?.setPendingDeviceFocus;
  const setPendingRulesFocus = app?.setPendingRulesFocus;
  const allDevices = app?.devices || devices;
  const base = LOCATIONS.cabin.apiBase;
  const [windowId, setWindowId] = useState("7d");
  const [entries, setEntries] = useState(null);       // null = loading
  const [denied, setDenied] = useState(false);
  const [silenced, setSilenced] = useState([]);
  const [error, setError] = useState(null);

  const loadSilenced = useCallback(() => {
    authedFetch(`${base}/api/alerts/acknowledgments`)
      .then(r => r.ok ? r.json() : [])
      .then(list => setSilenced(Array.isArray(list) ? list : []))
      .catch(() => setSilenced([]));
  }, [authedFetch, base]);

  const loadHistory = useCallback(() => {
    return authedFetch(`${base}/api/alerts/history?window=${windowId}&limit=200`)
      .then(r => {
        if (r.status === 401 || r.status === 403) { setDenied(true); return []; }
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        setDenied(false);
        return r.json();
      })
      .then(list => { setEntries(Array.isArray(list) ? list : []); setError(null); })
      .catch(e => { setEntries([]); setError(e.message); });
  }, [authedFetch, base, windowId]);

  useEffect(() => { setEntries(null); loadHistory(); }, [loadHistory]);
  useEffect(() => { loadSilenced(); }, [loadSilenced]);

  const nameOf = (deviceId) => allDevices.find(d => d.deviceId === deviceId)?.name;
  const inThisLocation = (entry) => {
    const device = allDevices.find(d => d.deviceId === entry.deviceId);
    return !(device?.location && location && device.location !== location);
  };

  const bringBack = async (alertKey) => {
    setError(null);
    try {
      await clearAlertAcknowledgment(authedFetch, alertKey);
      loadSilenced();
      loadHistory();
    } catch (e) { setError(e.message); }
  };

  const openDevice = (deviceId) => { setPendingDeviceFocus?.(deviceId); setActivePanel?.("DEVICE_MANAGER"); };
  const openRules = (target) => { setPendingRulesFocus?.(target); setActivePanel?.("RULES_ENGINE"); };

  const visible = (entries || []).filter(inThisLocation);

  return (
    <div className="alert-history-log">
      {silenced.length > 0 && (
        <div>
          <h4>Silenced right now ({silenced.length})</h4>
          <ul className="alert-history-list">
            {silenced.map(a => {
              const parsed = parseAlertKey(a.alertKey);
              return (
                <li key={a.alertKey} className="alert-history-item">
                  <span className="alert-history-action">
                    {a.mode === "SNOOZED" ? `Snoozed until ${formatAlertTimestamp(a.snoozedUntil)}` : "Ignored"}
                  </span>
                  <span>{alertHistorySubject({ ...parsed, alertKey: a.alertKey }, nameOf(parsed.deviceId))}</span>
                  {a.acknowledgedBy && <span className="alert-history-who">by {a.acknowledgedBy}</span>}
                  {signedIn && (
                    <span className="alert-history-links">
                      <button type="button" className="active-condition-link" onClick={() => bringBack(a.alertKey)}>
                        {a.mode === "SNOOZED" ? "Bring back now" : "Un-ignore"}
                      </button>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="alert-history-controls">
        <h4>History</h4>
        <select aria-label="Alert history range" value={windowId} onChange={e => setWindowId(e.target.value)}>
          {ALERT_HISTORY_WINDOWS.map(w => <option key={w.id} value={w.id}>{w.label}</option>)}
        </select>
      </div>
      {error && <p className="action-result action-error">{error}</p>}
      {denied && <p className="config-hint">Sign in to see the alert history. It lists when doors opened and who silenced what, so it is not shown to anonymous viewers.</p>}
      {!denied && entries === null && <p className="config-hint">Loading…</p>}
      {!denied && entries !== null && visible.length === 0 && !error && (
        <p className="config-hint">Nothing recorded in this range. Device conditions are recorded from the moment this log was turned on; automation alerts go back as far as the event log does.</p>
      )}
      {visible.length > 0 && (
        <ul className="alert-history-list">
          {visible.map(entry => {
            const target = entry.kind === "automation" ? alertRulesTarget(entry.ruleId) : null;
            return (
              <li key={entry.entryId} className="alert-history-item">
                <span className="alert-history-time">{formatAlertTimestamp(entry.occurredAt, true)}</span>
                <span className={`alert-history-action action-${(entry.action || "").toLowerCase()}`}>{ALERT_ACTION_LABELS[entry.action] || entry.action}</span>
                <span>{alertHistorySubject(entry, nameOf(entry.deviceId))}</span>
                {entry.action === "SNOOZED" && entry.snoozedUntil && <span className="alert-history-who">until {formatAlertTimestamp(entry.snoozedUntil)}</span>}
                {entry.actor && <span className="alert-history-who">by {entry.actor}</span>}
                <span className="alert-history-links">
                  {entry.deviceId && <button type="button" className="active-condition-link" onClick={() => openDevice(entry.deviceId)}>Open device</button>}
                  {target && <button type="button" className="active-condition-link" onClick={() => openRules(target)}>{target.kind === "workflow" ? "Open workflow" : "Open rule"}</button>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// authedFetch defaults to plain fetch so every existing direct-render test
// (none of which pass one) keeps working unchanged -- production callers
// (MonitoringPanel) pass the real auth.authedFetch, required since
// /api/events/** now requires a Google token (WebConfig.java, 2026-09-01).
// Memoized (Nate's delta-only rule, 2026-11-17): it re-renders only when one of its own props changes, not when a
// sibling in the Monitoring section does. Callers must pass a stable `devices` array (see LocationMonitoringSection).
// Test seam: lets a render-count test see how often the memoized body really renders (set only in tests).
export const renderProbes = {};
const SensorHistoryPanelBody = React.memo(function SensorHistoryPanelBody({ devices, apiBase, location, tempUnit, authedFetch = fetch, signedIn = false, setActivePanel }) {
  renderProbes.sensorHistory?.();
  const [reportedFields, setReportedFields] = useState({});
  useEffect(() => {
    if (devices.length === 0) return; // nothing to look up yet
    let cancelled = false;
    authedFetch(`${apiBase}/api/events/reported-fields`)
      .then(r => r.json())
      .then(data => { if (!cancelled) setReportedFields(data && typeof data === "object" ? data : {}); })
      .catch(() => { if (!cancelled) setReportedFields({}); });
    return () => { cancelled = true; };
  }, [apiBase, devices.length, authedFetch]);

  // D13 (Service-Level Data Lineage), WSJF bug #4: a chart series or table
  // column showing one device's one field must use that (device, field)
  // Service Entity's curated display_label when one exists -- e.g. two
  // Zigbee combo sensors both named by their device_id ("temp_kitchen",
  // "temp_mech_room") were indistinguishable from their own device names in
  // a humidity chart, when "Kitchen Humidity"/"Mech Room Humidity" is what
  // a person actually wants to read. Falls back to device.name (the
  // pre-D13 behavior) whenever no label has been curated yet -- most
  // devices won't have one, and that's a valid, unbroken state, not an error.
  const [reportingRelationships, setReportingRelationships] = useState({});
  useEffect(() => {
    if (devices.length === 0) return;
    let cancelled = false;
    authedFetch(`${apiBase}/api/devices/reporting-relationships`)
      .then(r => r.json())
      .then(data => { if (!cancelled) setReportingRelationships(data && typeof data === "object" ? data : {}); })
      .catch(() => { if (!cancelled) setReportingRelationships({}); });
    return () => { cancelled = true; };
  }, [apiBase, devices.length, authedFetch]);
  const realFieldsFor = (device) =>
    (reportedFields[device.deviceId] || []).filter(f => SENSOR_HISTORY_KNOWN_FIELDS.has(f));

  // Resolves which of the five D16 Topics a given (device, field) pair
  // belongs to. Unconditional fields resolve from the static, ratified
  // TOPIC_BY_FIELD mirror above with no network dependency; voltage/current
  // are the one pair that genuinely needs the reporting device's own
  // DeviceType, which only the backend's ReportingTopics.topicFor() can
  // resolve -- ask reporting-relationships' own computed reportsTo for
  // those two specifically rather than guessing here.
  const topicForDeviceField = (deviceId, fieldValue) => {
    if (TOPIC_BY_FIELD[fieldValue]) return TOPIC_BY_FIELD[fieldValue];
    if (DEVICE_TYPE_GATED_FIELDS.has(fieldValue)) {
      return (reportingRelationships[deviceId] || []).find(r => r.semanticField === fieldValue)?.reportsTo ?? null;
    }
    return null;
  };

  const sensors = devices.filter(d => d.attributes?.enabled !== false && realFieldsFor(d).length > 0);
  const fieldsForTopic = (t) => SENSOR_FIELD_OPTIONS.filter(o =>
    sensors.some(d => realFieldsFor(d).includes(o.value) && topicForDeviceField(d.deviceId, o.value) === t));

  const [topic, setTopic] = useState("comfort_air");
  const availableFields = fieldsForTopic(topic);
  const [field, setField] = useState(availableFields[0]?.value || "temperature");
  const [selectedIds, setSelectedIds] = useState([]);
  const readyRef = useRef(false);
  const lastAppliedField = useRef(null);
  const lastAppliedTopic = useRef(topic);

  // One-time correction, done directly during render (not in a useEffect)
  // the moment real data first becomes available -- committing the true
  // first-choice field (Humidity) and its full device selection together,
  // atomically, instead of leaving `field` stuck on the plain "temperature"
  // fallback its lazy useState default above locks in before any real
  // field list exists to pick a better one from (`devices` arrives from a
  // parent fetch that starts empty and populates moments later, same as
  // everywhere else in this app).
  //
  // A useEffect-based version of this correction raced a user's own
  // immediate field change: testing-library's findByLabelText resolves
  // the instant the <select> first appears in the DOM, and a test doing
  // fireEvent.change right after that can run before React gets around to
  // flushing the still-pending effect from that same commit -- so the
  // user's manual choice would land first, and the (only-then-run) effect
  // would overwrite it right back to the default. Confirmed as a real,
  // reproducible (not just occasionally flaky) failure, not a hypothetical.
  // Setting state directly in the render body like this is React's own
  // documented pattern for "adjust state the instant a computed value
  // first becomes available" (see "You Might Not Need an Effect") --
  // safe here because readyRef guards it to fire exactly once: React
  // discards this in-between render and immediately re-renders with the
  // corrected state before anything commits/paints, so there is no
  // intermediate frame where the wrong field's device set is visible,
  // and no window for a real effect-flush race to land in at all.
  if (!readyRef.current && availableFields.length > 0) {
    readyRef.current = true;
    const firstField = availableFields[0].value;
    lastAppliedField.current = firstField;
    if (field !== firstField) setField(firstField);
    setSelectedIds(sensors.filter(d => realFieldsFor(d).includes(firstField)
      && topicForDeviceField(d.deviceId, firstField) === topic).map(d => d.deviceId));
  }
  const fieldDevices = sensors.filter(d => realFieldsFor(d).includes(field)
    && topicForDeviceField(d.deviceId, field) === topic);

  // Switching Topic tabs re-scopes straight to that Topic's own first field
  // (or none, for Security & Presence/Alert History/Occupancy -- see the
  // render branch below, none of which use the field/chart UI at all) --
  // same "select every device that reports it" default as the field-change
  // effect right after it, just one layer up. Plain effect (not the
  // render-body hack above) is correct here: that hack exists only for the
  // very first paint racing a test's immediate action, and a topic switch
  // is always a later, user-initiated action, exactly like a manual field
  // change already was before this Topic layer existed.
  useEffect(() => {
    if (lastAppliedTopic.current === topic) return;
    lastAppliedTopic.current = topic;
    const fields = fieldsForTopic(topic);
    const nextField = fields[0]?.value ?? null;
    lastAppliedField.current = nextField;
    setField(nextField);
    setSelectedIds(nextField
      ? sensors.filter(d => realFieldsFor(d).includes(nextField) && topicForDeviceField(d.deviceId, nextField) === topic).map(d => d.deviceId)
      : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topic]);

  // Keeps `selectedIds` in sync whenever `field` actually changes after
  // the initial correction above -- i.e. a manual switch via the
  // dropdown -- resetting to every device that reports the new field
  // ("select all" as the default, same reasoning as the initial
  // correction). lastAppliedField's guard means this never redundantly
  // re-fires for a field the render-phase block, the topic-switch effect,
  // or a previous run of this same effect already applied, so a routine
  // devices poll or an unrelated new device/field appearing never wipes a
  // manually customized selection out from under the person using it.
  useEffect(() => {
    if (lastAppliedField.current === field) return;
    lastAppliedField.current = field;
    setSelectedIds(field
      ? sensors.filter(d => realFieldsFor(d).includes(field) && topicForDeviceField(d.deviceId, field) === topic).map(d => d.deviceId)
      : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field]);

  const [days, setDays] = useState(30);
  const [bucket, setBucket] = useState("1d");
  const [seriesByDevice, setSeriesByDevice] = useState({});
  const [loading, setLoading] = useState(false);
  // W-173: what the series on screen actually are, from the server's own answer: null for day points,
  // else the bucket and the zone it was aligned to. Never inferred from the Resolution selection, so a
  // day answer (a demo link) is never labeled as finer.
  const [intraday, setIntraday] = useState(null);
  const [intradayDenied, setIntradayDenied] = useState(false);
  // W-21: the server's own answer to "how much of what you asked for did
  // you actually get" (TelemetryHistoryResponse), not derived from `days`
  // itself -- a demo token's own ceiling (or a future divergence from the
  // normal view's cabin.history.max-days) can clamp below what the Range
  // dropdown shows as selected, and that must never render silently as if
  // the full requested window came back.
  const [rangeInfo, setRangeInfo] = useState(null);

  // Outdoor baseline overlay (humidity and temperature charts). On by default: an indoor reading is
  // only meaningful next to what the air outside was doing. A location with no configured station
  // simply gets an empty answer and no overlay.
  const [showOutdoor, setShowOutdoor] = useState(true);
  // The response is stored with the query it answered, and used only while that is still the query on
  // screen: switching from Cabin to Home (or another range) must not keep drawing the previous
  // location's line and station label while the next response loads.
  const [outdoorState, setOutdoorState] = useState({ key: null, data: null });
  const outdoorApplies = topic === "comfort_air" && OUTDOOR_BASELINE_FIELDS.has(field) && !!location;
  // The baseline is one value per day, so it is only drawn over day points.
  const outdoorEligible = outdoorApplies && !intraday;
  const outdoorWanted = outdoorEligible && showOutdoor;
  const outdoorKey = outdoorWanted ? `${apiBase}|${location}|${days}` : null;
  const outdoor = outdoorKey !== null && outdoorState.key === outdoorKey ? outdoorState.data : null;
  useEffect(() => {
    if (outdoorKey === null) { setOutdoorState({ key: null, data: null }); return; }
    let cancelled = false;
    authedFetch(`${apiBase}/api/weather/outdoor-history?location=${encodeURIComponent(location)}&days=${days}`)
      .then(r => r.json())
      .then(data => { if (!cancelled) setOutdoorState({ key: outdoorKey, data: data && Array.isArray(data.points) ? data : null }); })
      .catch(() => { if (!cancelled) setOutdoorState({ key: outdoorKey, data: null }); });
    return () => { cancelled = true; };
  }, [outdoorKey, apiBase, location, days, authedFetch]);

  // Alert History (D16): "a view over the alert event log (all types)" --
  // Cowork-ratified 2026-09-05 as a pure computed view, not a per-service
  // reports_to[] assignment, so it doesn't share any of the field/chart
  // machinery above. No dedicated alert-history endpoint exists yet
  // (docs/ontology.yaml's event_severity notes this as future work), so this
  // tab surfaces the real, already-shipped GET /api/alerts/active snapshot --
  // current active alerts, not a full historical log -- rather than
  // fabricating a page this app doesn't have. Fetched lazily, only while
  // this tab is actually open, since the nav rail already polls the same
  // endpoint for its own badges.
  const [activeAlerts, setActiveAlerts] = useState(null);
  useEffect(() => {
    if (topic !== "alert_history") return;
    let cancelled = false;
    authedFetch(`${apiBase}/api/alerts/active`)
      .then(r => r.json())
      .then(data => { if (!cancelled) setActiveAlerts(Array.isArray(data?.alerts) ? data.alerts : []); })
      .catch(() => { if (!cancelled) setActiveAlerts([]); });
    return () => { cancelled = true; };
  }, [topic, apiBase, authedFetch]);

  useEffect(() => {
    // Found via test 2026-08-27: clicking Clear while a previous fetch is
    // still in-flight left `loading` stuck true forever -- that in-flight
    // run's own cleanup correctly marks itself cancelled (so it can't
    // clobber seriesByDevice with a stale response), but its `.finally()`
    // then also skips setLoading(false) because of that same flag, and
    // this early-return branch never touched loading at all. Must reset
    // it explicitly here, not just the series.
    if (selectedIds.length === 0) {
      setSeriesByDevice({}); setLoading(false); setRangeInfo(null); setIntraday(null); setIntradayDenied(false); return;
    }
    let cancelled = false;
    setLoading(true);
    Promise.all(selectedIds.map(id =>
      authedFetch(`${apiBase}/api/events/telemetry-history?deviceId=${encodeURIComponent(id)}&field=${field}&days=${days}${bucket === "1d" ? "" : `&bucket=${bucket}`}`)
        .then(r => r.status === 401 || r.status === 403 ? { denied: true } : r.json())
        .then(data => [id, data])
        .catch(() => [id, null])
    )).then(entries => {
      if (cancelled) return;
      setSeriesByDevice(Object.fromEntries(entries.map(([id, data]) =>
        [id, Array.isArray(data?.points) ? data.points : []])));
      // Every selected device was asked for the same `days` against the same
      // viewer's ceiling, so any response that actually came back describes
      // the same effective range -- take the first one rather than reconciling
      // disagreement that architecturally can't happen.
      const withRange = entries.map(([, data]) => data).find(d => d && typeof d.effectiveDays === "number");
      setRangeInfo(withRange
        ? { requestedDays: withRange.requestedDays, effectiveDays: withRange.effectiveDays, clamped: withRange.clamped }
        : null);
      const finer = entries.map(([, data]) => data).find(d => d?.bucket && d?.timezone);
      setIntraday(finer ? { bucket: finer.bucket, timezone: finer.timezone } : null);
      setIntradayDenied(entries.some(([, data]) => data?.denied));
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // `field` deliberately omitted -- a field change always cascades through
    // the reset effect above into a `selectedIds` update in the very next
    // render, and this effect's own closure already sees the new `field` by
    // then. Listing `field` here too would fire this effect an extra time
    // on the render where `field` has already changed but `selectedIds`
    // hasn't caught up yet, fetching the new field for the OLD (wrong)
    // set of devices before the correct fetch right behind it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiBase, days, bucket, selectedIds, authedFetch]);

  if (sensors.length === 0) return null;

  const toggleDevice = (deviceId) => setSelectedIds(ids =>
    ids.includes(deviceId) ? ids.filter(id => id !== deviceId) : [...ids, deviceId]);
  const selectAll = () => setSelectedIds(fieldDevices.map(d => d.deviceId));
  const selectNone = () => setSelectedIds([]);
  // A temperature/humidity sensor placed outside the building is dashed and labeled "(outdoor)"
  // wherever it is shown (legend, table, CSV), so a cold outside reading is never mistaken for the
  // inside. See isOutdoorDevice for how a device is known to be outside.
  const isOutdoorId = (deviceId) => OUTDOOR_BASELINE_FIELDS.has(field)
    && isOutdoorDevice(devices.find(d => d.deviceId === deviceId));
  const nameFor = (deviceId) => {
    const curated = (reportingRelationships[deviceId] || [])
      .find(r => r.semanticField === field)?.displayLabel;
    const base = curated || devices.find(d => d.deviceId === deviceId)?.name || deviceId;
    return isOutdoorId(deviceId) ? `${base} (outdoor)` : base;
  };

  const unit = field === "temperature" ? `°${tempUnit}` : (SENSOR_FIELD_UNITS[field] ?? "");
  // The unit after one device's value: the field's own, except where it depends on the sensor.
  const unitFor = (deviceId) => {
    if (field !== "airQualityIndex") return unit;
    const reported = airQualitySourceUnit(devices.find(d => d.deviceId === deviceId));
    return reported ? ` ${reported}` : "";
  };
  // Backend always stores/returns Celsius -- convert for display only,
  // same on-the-fly conversion fmtTemp() already does for current values.
  const toDisplay = (v) => v == null ? null : (field === "temperature" && tempUnit === "F" ? v * 9 / 5 + 32 : v);
  // W-174: table, peaks and CSV round each field the same way; the series and the chart line keep full precision.
  const shown = (v) => formatReading(field, toDisplay(v)) ?? "";

  // Shared date axis and value scale across every selected device, so
  // multiple lines/columns line up and compare on one chart/table instead
  // of each device silently keeping its own independent scale.
  const allDates = [...new Set(selectedIds.flatMap(id => (seriesByDevice[id] || []).map(p => p.day)))].sort();
  // W-21: every selected device queries the same window, so a day the
  // backend flags partial for one device is partial for all of them --
  // this is just which of allDates that ever was, not a per-device fact.
  const partialDates = new Set(selectedIds.flatMap(id => (seriesByDevice[id] || []).filter(p => p.partial).map(p => p.day)));
  const dateKeys = allDates.map(d => String(d).slice(0, 10));
  // Looked up per cell and per CSV row, so indexed once: an intraday range runs to thousands of times.
  const dateIndex = new Map(allDates.map((d, i) => [d, i]));
  const pointsByTime = Object.fromEntries(selectedIds.map(id =>
    [id, new Map((seriesByDevice[id] || []).map(p => [p.day, p]))]));
  const peaks = intraday
    ? selectedIds.map(id => ({ deviceId: id, peak: todaysPeak(seriesByDevice[id] || [], intraday.timezone) }))
    : [];
  const outdoorSeries = outdoorWanted ? outdoorBaselineSeries(field, outdoor) : [];
  const allDisplayValues = [
    ...selectedIds.flatMap(id =>
      (seriesByDevice[id] || []).filter(p => p.avg != null).map(p => toDisplay(p.avg))),
    ...outdoorSeries.flatMap(sr => dateKeys.map(k => sr.byDay[k]).filter(Boolean)
      .flatMap(o => [o.value, o.min, o.max]).filter(v => v != null).map(toDisplay)),
    ...peaks.filter(p => p.peak).map(p => toDisplay(p.peak.max)),
  ];
  // reduce, not Math.min(...values): spreading tens of thousands of values overflows the call stack.
  const chartMin = allDisplayValues.length ? allDisplayValues.reduce((a, b) => Math.min(a, b)) : 0;
  const chartMax = allDisplayValues.length ? allDisplayValues.reduce((a, b) => Math.max(a, b)) : 1;
  let axisValue = (v) => formatReading(field, v);
  if (chartMin !== chartMax && axisValue(chartMin) === axisValue(chartMax)) {
    // Keep the actual plot domain and use only enough extra digits to distinguish its endpoints.
    for (let decimals = (READING_PRECISION[field]?.decimals ?? 0) + 1; decimals <= 8; decimals++) {
      axisValue = value => value.toFixed(decimals);
      if (axisValue(chartMin) !== axisValue(chartMax)) break;
    }
    if (axisValue(chartMin) === axisValue(chartMax)) {
      axisValue = value => value.toExponential(8);
    }
  }
  const range = chartMax - chartMin || 1;
  const chartW = 560, chartH = 120, pad = 10;
  // A shared scale can name a unit only when all plotted device series agree.
  const plottedUnits = new Set(selectedIds.filter(id => (seriesByDevice[id] || [])
    .some(p => p.avg != null)).map(unitFor));
  const axisUnit = field === "airQualityIndex" && plottedUnits.size === 1
    ? plottedUnits.values().next().value
    : unit;
  const axisValues = chartMin === chartMax ? [chartMin] : [chartMax, chartMin];
  const axisLabel = (v) => `${axisValue(v)}${axisUnit}`;
  const toX = (i) => allDates.length > 1 ? pad + (i / (allDates.length - 1)) * (chartW - pad * 2) : chartW / 2;
  const toY = (v) => chartMin === chartMax ? chartH / 2 : chartH - pad - ((v - chartMin) / range) * (chartH - pad * 2);
  // Intraday points sit at their time, so a stretch with no readings shows as a stretch.
  const firstMs = Date.parse(allDates[0]);
  const spanMs = Date.parse(allDates[allDates.length - 1]) - firstMs || 1;
  const xOf = (day) => intraday && allDates.length > 1
    ? pad + ((Date.parse(day) - firstMs) / spanMs) * (chartW - pad * 2)
    : toX(dateIndex.get(day));
  const devicePaths = selectedIds.map((deviceId, idx) => {
    const pts = (seriesByDevice[deviceId] || []).filter(p => p.avg != null);
    const d = pts.map((p, i) => {
      const x = xOf(p.day);
      const y = toY(toDisplay(p.avg));
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ");
    return { deviceId, name: nameFor(deviceId), color: SENSOR_HISTORY_COLORS[idx % SENSOR_HISTORY_COLORS.length], d, hasPoints: pts.length > 0, outdoor: isOutdoorId(deviceId) };
  });
  // Service values are single points, never a line: one high, mean and low marker per day, so
  // the chart never implies a continuous record, or a value between two days, that nobody measured.
  const outdoorPoints = outdoorSeries.map(sr => {
    const marks = [];
    dateKeys.forEach((k, i) => {
      const o = sr.byDay[k];
      if (!o) return;
      const x = toX(i);
      marks.push({ kind: "mean", x, y: toY(toDisplay(o.value)) });
      if (o.max != null) marks.push({ kind: "high", x, y: toY(toDisplay(o.max)) });
      if (o.min != null) marks.push({ kind: "low", x, y: toY(toDisplay(o.min)) });
    });
    return { ...sr, marks, hasPoints: marks.length > 0 };
  });

  // 2026-08-27: long/tidy format (one row per date+device), not the wide
  // one-column-per-device layout the on-screen table uses -- the user
  // specifically asked for the reading count to be its own real column
  // "for pivot type reporting," and a wide table with a repeated avg
  // column per device isn't actually pivotable in Excel/Sheets without
  // unpivoting it by hand first. This is the shape a PivotTable expects
  // as-is: drag "device" to rows/columns, "avg"/"count" to values. Only
  // emits a row for a date+device pair that actually has data, same
  // "don't fabricate a value that isn't real" reasoning as the on-screen
  // table's "—" cells -- a pivot built on this can trust every row.
  // The unit as plain ASCII with no separators, so a spreadsheet never mangles it. Empty where there is none.
  const csvUnitFor = (deviceId) => field === "temperature" ? `deg${tempUnit}`
    : unitFor(deviceId).trim().replace(/[µμ]/g, "u").replace(/³/g, "3").replace(/[",\r\n]/g, "");
  const downloadCsv = () => {
    const header = intraday
      ? "time,utc_offset,timezone,resolution,device,avg,min,max,max_time,count,partial,unit\n"
      : "date_utc,device,avg,count,partial,unit\n";
    const rows = [];
    for (const day of allDates) {
      const at = intraday ? zonedTime(day, intraday.timezone) : null;
      for (const id of selectedIds) {
        const p = pointsByTime[id].get(day);
        if (p?.avg == null) continue;
        if (intraday) {
          const peakAt = zonedTime(p.maxAt, intraday.timezone);
          rows.push([`${at.date} ${at.time}`, at.offset, intraday.timezone, intraday.bucket, `"${nameFor(id)}"`,
            shown(p.avg), shown(p.min), shown(p.max),
            `${peakAt.date} ${peakAt.time}`, p.sampleCount, p.partial ? "yes" : "no", csvUnitFor(id)].join(","));
        } else {
          rows.push([dayBucketDate(day), `"${nameFor(id)}"`, shown(p.avg), p.sampleCount, p.partial ? "yes" : "no", csvUnitFor(id)].join(","));
        }
      }
      for (const sr of outdoorSeries) {
        const o = sr.byDay[String(day).slice(0, 10)];
        if (!o) continue;
        rows.push([dayBucketDate(day), `"${sr.label}"`, shown(o.value), o.n, o.partial ? "yes" : "no", csvUnitFor(null)].join(","));
      }
    }
    const blob = new Blob([header + rows.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${field}-${days}d${intraday ? `-${intraday.bucket}` : ""}-${selectedIds.length}-devices.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="sensor-history-panel">
      <div className="sensor-history-header">Sensor History</div>
      <div className="sensor-history-topic-tabs" role="tablist" aria-label="Reporting topic">
        {REPORTING_TOPICS.map(t => (
          <button key={t.id} type="button" role="tab" aria-selected={topic === t.id}
            className={`sensor-history-topic-tab${topic === t.id ? " active" : ""}`}
            disabled={t.comingSoon}
            title={t.comingSoon ? "Coming soon — Sprint 5 presence/occupancy design" : undefined}
            onClick={() => setTopic(t.id)}>
            {t.label}{t.comingSoon && <span className="chip info sensor-history-topic-soon">Soon</span>}
          </button>
        ))}
      </div>

      {topic === "occupancy" && (
        <p className="config-hint">Occupancy inference (aggregate motion + contact patterns) is Sprint 5 design work, not yet built — see the shared ontology doc's D16 section.</p>
      )}

      {topic === "alert_history" && (
        <>
          {activeAlerts === null && <p className="config-hint">Loading…</p>}
          {activeAlerts?.length === 0 && <p className="config-hint">No active alerts right now.</p>}
          {activeAlerts != null && activeAlerts.length > 0 && (
            <ul className="sensor-history-alert-list">
              {activeAlerts.map(a => (
                <li key={a.alertId} className={`sensor-history-alert-item severity-${(a.severity || "info").toLowerCase()}`}>
                  <span className="sensor-history-alert-severity">{a.severity}</span>
                  <div>
                    <div className="sensor-history-alert-title">{a.title || a.condition} — {a.sourceName || a.sourceDeviceId}</div>
                    {a.detail && <div className="sensor-history-alert-detail">{a.detail}</div>}
                    {a.evidenceAt && <div className="config-hint">{new Date(a.evidenceAt).toLocaleString()}</div>}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="config-hint">The list above is only what is active right now. Everything that has happened is in the log below.</p>
          <AlertHistoryLog devices={devices} location={location} authedFetch={authedFetch} signedIn={signedIn} />
          {setActivePanel && (
            <button type="button" className="btn-ghost" onClick={() => setActivePanel("RULES_ENGINE")}>
              Open Status Checks
            </button>
          )}
        </>
      )}

      {topic === "security_presence" && <PresenceActivityView apiBase={apiBase} location={location} authedFetch={authedFetch} />}

      {(topic === "comfort_air" || topic === "energy") && (
        availableFields.length === 0 ? (
          <p className="config-hint">No devices at this location report a field under this Topic yet.</p>
        ) : (
          <>
            <div className="sensor-history-controls">
              <label className="dm-toolbar-select">Field
                <select value={field ?? ""} onChange={e => setField(e.target.value)}>
                  {availableFields.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </label>
              <label className="dm-toolbar-select">Range
                {/* W-21: capped at the shared 60-day platform ceiling
                    (cabin.history.max-days / cabin.demo.max-history-days,
                    D22 Q-DM-2) -- offering 90 here when nothing ever honors
                    it past that ceiling is exactly the "chart defect" this
                    fixes. */}
                <select value={days} onChange={e => setDays(Number(e.target.value))}>
                  <option value={7}>7 days</option>
                  <option value={30}>30 days</option>
                  <option value={60}>60 days</option>
                </select>
              </label>
              <label className="dm-toolbar-select">Resolution
                <select value={bucket} onChange={e => setBucket(e.target.value)}>
                  {SENSOR_HISTORY_RESOLUTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </label>
              <button className="btn-ghost" onClick={downloadCsv} disabled={loading || selectedIds.length === 0 || allDates.length === 0}>Download CSV</button>
              {outdoorEligible && (
                <label className="dm-toolbar-select sensor-history-outdoor-toggle">
                  <input type="checkbox" checked={showOutdoor} onChange={e => setShowOutdoor(e.target.checked)} /> Outdoor baseline
                </label>
              )}
            </div>
            {outdoorWanted && outdoor && outdoor.stations?.length === 0 && (
              <p className="config-hint sensor-history-outdoor-note">No outdoor weather station is set up for this location, so there is no baseline to show.</p>
            )}
            {outdoorWanted && outdoorSeries.length > 0 && (
              <p className="config-hint sensor-history-outdoor-note">
                Single gray points (▲ high, ● mean, ▼ low per day): nearest airport weather station ({outdoor.stations.join(", ")}), summarized from its hourly reports. Days are UTC days, so a day can differ slightly from the local calendar day.
              </p>
            )}
            {outdoorApplies && intraday && (
              <p className="config-hint sensor-history-outdoor-note">The outdoor weather baseline is one value per day, so it is shown at the 1 day resolution only.</p>
            )}
            {!loading && intradayDenied && (
              <p className="config-hint">Readings finer than 1 day can show when rooms were in use. Sign in to see them, or choose the 1 day resolution.</p>
            )}
            {!loading && bucket !== "1d" && !intraday && !intradayDenied && allDates.length > 0 && (
              <p className="config-hint">This view shows 1 day values only.</p>
            )}
            {devicePaths.some(p => p.outdoor) && (
              <p className="config-hint sensor-history-outdoor-note">
                Dashed line, labeled (outdoor): a sensor of ours placed outside the building. It shows the outside air, not the inside.
              </p>
            )}
            {rangeInfo?.clamped && (
              <p className="config-hint sensor-history-clamp-note">
                Showing last {rangeInfo.effectiveDays} days — this view's history is limited to {rangeInfo.effectiveDays} days, less than the {rangeInfo.requestedDays} requested.
              </p>
            )}
            <div className="sensor-history-device-picker">
              <button className="btn-ghost" onClick={selectAll} disabled={selectedIds.length === fieldDevices.length}>Select all</button>
              <button className="btn-ghost" onClick={selectNone} disabled={selectedIds.length === 0}>Clear</button>
              {fieldDevices.map(d => (
                <button key={d.deviceId} type="button"
                  className={`sensor-history-device-chip${selectedIds.includes(d.deviceId) ? " selected" : ""}`}
                  onClick={() => toggleDevice(d.deviceId)}>
                  {d.attributes?.area && <span className="sensor-history-chip-area">{d.attributes.area} – </span>}
                  {d.name}
                  {OUTDOOR_BASELINE_FIELDS.has(field) && isOutdoorDevice(d) && <span className="sensor-history-chip-outdoor"> · outdoor</span>}
                </button>
              ))}
            </div>
            {loading && <p className="config-hint">Loading…</p>}
            {!loading && selectedIds.length === 0 && (
              <p className="config-hint">Select at least one device above to chart {SENSOR_FIELD_LABELS[field] || field}.</p>
            )}
            {!loading && !intradayDenied && selectedIds.length > 0 && allDates.length === 0 && (
              <p className="config-hint">No {field} history for the selected devices in the last {rangeInfo?.effectiveDays ?? days} days.</p>
            )}
            {!loading && allDates.length > 0 && (
              <>
                {peaks.length > 0 && (
                  <ul className="sensor-history-peaks" aria-label="Today's peak">
                    {peaks.map(({ deviceId, peak }) => (
                      <li key={deviceId} className="config-hint">
                        {peak
                          ? `${nameFor(deviceId)}: today's peak ${shown(peak.max)}${unitFor(deviceId)} at ${zonedTime(peak.maxAt, intraday.timezone).label}`
                          : `${nameFor(deviceId)}: no reading today`}
                      </li>
                    ))}
                  </ul>
                )}
                {allDates.length > 1 && (
                  // The scale values are ordinary text, not SVG text, so they stay readable when the plot is narrow.
                  // They are the observed bounds of this plot, not safety limits or current values.
                  <div className="sensor-history-plot">
                    {allDisplayValues.length > 0 && (
                      <div className="sensor-history-axis-label" data-bound={axisValues.length > 1 ? "top" : "only"}>
                        <span>{axisValues.length > 1 ? "Scale top" : "Scale"}</span> <strong>{axisLabel(axisValues[0])}</strong>
                      </div>
                    )}
                  <svg viewBox={`0 0 ${chartW} ${chartH}`} className="sensor-history-chart" role="img" aria-label="Sensor history chart">
                    {devicePaths.filter(p => p.hasPoints).map(p => (
                      <path key={p.deviceId} d={p.d} fill="none" stroke={p.color} strokeWidth="2"
                        strokeDasharray={p.outdoor ? "6 3" : undefined}
                        data-testid={p.outdoor ? `outdoor-device-line-${p.deviceId}` : undefined}/>
                    ))}
                    {peaks.filter(p => p.peak).map(({ deviceId, peak }) => (
                      <circle key={deviceId} data-testid={`peak-marker-${deviceId}`} r="3.5"
                        cx={xOf(peak.day)} cy={toY(toDisplay(peak.max))}
                        fill={devicePaths.find(p => p.deviceId === deviceId)?.color}>
                        <title>{`${nameFor(deviceId)}: ${shown(peak.max)}${unitFor(deviceId)} at ${zonedTime(peak.maxAt, intraday.timezone).label}`}</title>
                      </circle>
                    ))}
                    {outdoorPoints.filter(p => p.hasPoints).map(p => (
                      <g key={p.key} fill={p.color} data-testid={`outdoor-points-${p.key}`}>
                        {p.marks.map((m, i) => m.kind === "high"
                          ? <polygon key={i} data-kind="high" points={`${m.x},${m.y - 3.5} ${m.x - 3.5},${m.y + 3} ${m.x + 3.5},${m.y + 3}`}/>
                          : m.kind === "low"
                            ? <polygon key={i} data-kind="low" points={`${m.x},${m.y + 3.5} ${m.x - 3.5},${m.y - 3} ${m.x + 3.5},${m.y - 3}`}/>
                            : <circle key={i} data-kind="mean" cx={m.x} cy={m.y} r="3"/>)}
                      </g>
                    ))}
                  </svg>
                    {allDisplayValues.length > 0 && axisValues.length > 1 && (
                      <div className="sensor-history-axis-label" data-bound="bottom">
                        <span>Scale bottom</span> <strong>{axisLabel(axisValues[1])}</strong>
                      </div>
                    )}
                  </div>
                )}
                {(selectedIds.length > 1 || outdoorPoints.length > 0 || devicePaths.some(p => p.outdoor)) && (
                  <div className="sensor-history-legend">
                    {(selectedIds.length > 1 || devicePaths.some(p => p.outdoor)) && devicePaths.map(p => (
                      <span key={p.deviceId} className="sensor-history-legend-item">
                        <span className={`sensor-history-legend-swatch${p.outdoor ? " sensor-history-legend-swatch-dashed" : ""}`}
                          style={p.outdoor ? { borderTopColor: p.color } : { background: p.color }} />
                        {p.name}
                      </span>
                    ))}
                    {outdoorPoints.map(p => (
                      <span key={p.key} className="sensor-history-legend-item">
                        <span className="sensor-history-legend-points" style={{ color: p.color }} aria-hidden="true">▲●▼</span>
                        {p.label}
                      </span>
                    ))}
                  </div>
                )}
                <p className="config-hint sensor-history-count-note">
                  {intraday ? (<>
                    Each value is the average over that time bucket, with its highest reading (max); (n=…) is how many individual readings it holds. Times are {intraday.timezone} time. The CSV export has the average, low, high, time of the high, count and unit as their own columns.
                    {partialDates.size > 0 && " A time marked (partial) is the first bucket of the range, cut off by the range start."}
                    {allDates.length > SENSOR_HISTORY_TABLE_LIMIT && ` The table lists the newest ${SENSOR_HISTORY_TABLE_LIMIT} of ${allDates.length} times; the chart and the CSV export have all of them.`}
                  </>) : (<>
                    Each value is that day's average; (n=…) is how many individual readings were averaged into it — the CSV export has the count as its own column. Days are {DAY_BUCKET_ZONE} days, here and in the CSV export: in a US time zone, an evening reading counts toward the next date.
                    {partialDates.size > 0 && " A day marked (partial) covers less than a full 24 hours -- its average is over fewer hours than the other rows, not a stronger or weaker reading."}
                  </>)}
                </p>
                <div className="sensor-history-table-wrap">
                  <table className={`sensor-history-table sensor-history-table--fixed${intraday ? " sensor-history-table--intraday" : ""}`}
                    style={{ minWidth: `calc(13em + ${selectedIds.length} * 11em + ${outdoorSeries.length} * 30em)` }}>
                    <colgroup>
                      <col className="sh-col-date" />
                      {selectedIds.map(id => <col key={id} className="sh-col-device" />)}
                      {outdoorSeries.map(sr => <col key={sr.key} className="sh-col-outdoor" />)}
                    </colgroup>
                    <thead><tr><th>{intraday ? "Time" : `Date (${DAY_BUCKET_ZONE})`}</th>{selectedIds.map(id => <th key={id}>{nameFor(id)}</th>)}{outdoorSeries.map(sr => <th key={sr.key}>{sr.label}</th>)}</tr></thead>
                    <tbody>
                      {(intraday ? allDates.slice(-SENSOR_HISTORY_TABLE_LIMIT) : [...allDates]).reverse().map(day => (
                        <tr key={day}>
                          <td>{intraday ? zonedTime(day, intraday.timezone).label : dayBucketLabel(day)}{partialDates.has(day) ? " (partial)" : ""}</td>
                          {selectedIds.map(id => {
                            const p = pointsByTime[id].get(day);
                            // Sample count matters for credibility, not just decoration --
                            // the user flagged that a wide multi-device table with only an
                            // average per cell hides whether a reading came from dozens of
                            // samples or one stray point, which is exactly the kind of
                            // question an insurance inspector would ask.
                            const high = intraday && p?.max != null ? `max ${shown(p.max)}${unitFor(id)}, ` : "";
                            const text = p?.avg != null ? `${shown(p.avg)}${unitFor(id)} (${high}n=${p.sampleCount})` : "—";
                            return <td key={id} title={text}>{text}</td>;
                          })}
                          {outdoorSeries.map(sr => {
                            const o = sr.byDay[String(day).slice(0, 10)];
                            const text = o ? outdoorCellText(o, toDisplay, unit, field) : "—";
                            return <td key={sr.key} className="sh-cell-outdoor" title={text}>{text}</td>;
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )
      )}
    </div>
  );
});

// The app context is rebuilt as a new object on every App render, so a panel that reads it directly re-renders each time
// whatever its props are. This thin wrapper is the only part that reads it; it passes the one value the body needs
// (a stable useState setter, null outside the app shell so the Alert History link is omitted) and the memoized body
// skips unless its own props changed.
export function SensorHistoryPanel(props) {
  const setActivePanel = useApp()?.setActivePanel;
  return <SensorHistoryPanelBody {...props} setActivePanel={setActivePanel} />;
}

// The live event log owns the SSE stream, so a message re-renders only this component and its one new row, never the
// KPI tiles or Sensor History above it (Cowork trace 2026-11-17: the stream state used to live in
// LocationMonitoringSection, so every message re-rendered the whole section). Nothing is throttled, batched or
// debounced: every message is applied the moment it arrives and keeps the 50-message cap.
const EventRow = React.memo(function EventRow({ m }) {
  return (
    <div className="event-row">
      <span className="event-ts">{new Date(m.ts).toLocaleTimeString()}</span>
      <span className="event-body">{JSON.stringify(m)}</span>
    </div>
  );
});

export function LiveEventLog({ locCfg, active, cabinSession, accessToken }) {
  const liveMessages = useLiveEventStream(active, locCfg.apiBase, { cabinSession, accessToken });
  const { isCollapsed: isLogCollapsed, toggle: toggleLog } = useCollapsedSections(`collapsed.eventLog.${locCfg.id}`);
  const logCollapsed = isLogCollapsed("main");
  return (
    <div className="event-log">
      <div className="event-log-header">
        <span>Live Events — {locCfg.label}</span>
        <button type="button" className="section-caret" onClick={() => toggleLog("main")}
          aria-expanded={!logCollapsed}
          aria-label={logCollapsed ? "Expand live events" : "Collapse live events"}>
          {logCollapsed ? <ChevronDown size={14}/> : <ChevronUp size={14}/>}
        </button>
      </div>
      {!logCollapsed && (
        <div className="event-log-body">
          {liveMessages.length === 0 && (
            <div className="event-log-empty">No live events yet from {locCfg.label}</div>
          )}
          <ExpandableList items={liveMessages} keyOf={m => m.seq} noun="events"
            renderItem={m => <EventRow key={m.seq} m={m} />} />
        </div>
      )}
    </div>
  );
}

// 2026-08-25: devices is now the full, user-ordered list (from
// useDraggableOrder in MnSeeView), not raw API order -- filtering it here
// preserves that order within this location's subset, which is what
// makes "reorder" actually affect the real grid instead of only a
// separate list nothing else reads. Dragging is always on; useTileOrder below
// decides where a dropped tile's place is kept.
const screenOrderKey = location => `order.monitoring.screen.${location}`;

// Where a dropped tile's new place is kept, and the order the section shows (W-167, #656 7293493406 and
// 7294263398): tiles move only while Reorder is on. A drop is saved for everyone when the saved view has
// loaded and this session may write; otherwise it stays on this screen. A failed save turns Reorder off.
// Active alarms stay first and cannot be moved.
function useMatchMedia(query) {
  const [matches, setMatches] = useState(() => Boolean(window.matchMedia?.(query)?.matches));
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list?.addEventListener) return undefined;
    const onChange = event => setMatches(event.matches);
    setMatches(list.matches);
    list.addEventListener("change", onChange);
    return () => list.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

function useTileOrder({ on, onSaveError, locCfg, entries, allEntries, pinned, preferences, auth, onReorder }) {
  const shared = preferences?.data;
  const forEveryone = !!shared && !monitoringWriteReason(auth);
  const [screen, setScreen] = useState(() => readStoredJson(screenOrderKey(locCfg.id), []));
  const [pending, setPending] = useState(null);
  const [outcome, setOutcome] = useState(null);
  useEffect(() => { setScreen(readStoredJson(screenOrderKey(locCfg.id), [])); setPending(null); setOutcome(null); },
    [locCfg.id]);
  // Pressing Reorder starts clean. Turning it off keeps only a failed save on screen.
  useEffect(() => { setOutcome(last => (!on && last?.failed ? last : null)); }, [on]);

  const idOf = entry => entry.tile.deviceId;
  const screenOnly = !!shared && !forEveryone && Array.isArray(screen) && screen.length > 0;
  const shown = pending ? orderByIds(entries, pending, idOf, pinned)
    : screenOnly ? orderByIds(entries, screen, idOf, pinned) : entries;
  const byId = new Map(shown.map(entry => [idOf(entry), entry]));
  // A tile with no location has no saved place, so it cannot be moved in the order everyone sees.
  const movable = id => !!byId.get(id) && !pinned(byId.get(id))
    && (!forEveryone || byId.get(id).d.location === locCfg.id);

  async function drop(fromId, toId) {
    const ids = moveId(shown.map(idOf), fromId, toId);
    if (!forEveryone) {
      if (shared) {
        setScreen(ids);
        try { localStorage.setItem(screenOrderKey(locCfg.id), JSON.stringify(ids)); } catch { /* kept for this visit */ }
      } else onReorder(byId.get(fromId).globalIdx, byId.get(toId).globalIdx);
      setOutcome({ text: "Only on this screen." });
      return;
    }
    const base = monitoringBaseCards(allEntries.filter(e => e.d.location === locCfg.id), shared);
    const alarms = new Set(allEntries.filter(e => isMonitoringAlarm(e.tile)).map(idOf));
    const movableIds = base.filter(card => card.included && !alarms.has(card.deviceId)).map(card => card.deviceId);
    setPending(ids);
    setOutcome({ text: "Saving…" });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const cards = reorderedMonitoringCards(base, movableIds, ids.filter(id => movableIds.includes(id)));
      const saved = await writeMonitoringPreferences({ apiBase: locCfg.apiBase, location: locCfg.id, auth,
        preferences, cards, signal: controller.signal });
      preferences.accept(saved);
      setOutcome({ text: "Saved for everyone." });
    } catch (error) {
      setOutcome({ failed: true, text: error.name === "AbortError"
        ? "Save could not be confirmed. Refresh the view before retrying." : error.message });
      onSaveError?.();
    } finally {
      clearTimeout(timeout);
      setPending(null);
    }
  }

  const drag = useTileDrag({
    enabled: on,
    canDrag: id => !pending && movable(id),
    canDropOn: movable,
    onDrop: drop,
  });
  const where = forEveryone ? "Changes are saved for everyone." : "Changes stay only on this screen.";
  return {
    entries: shown,
    drag,
    message: on ? `Reordering, drag tiles (press and hold on a touch screen). ${outcome?.text || where}`
      : outcome?.text,
    canReset: on && screenOnly,
    reset: () => {
      setScreen([]); setOutcome(null);
      try { localStorage.removeItem(screenOrderKey(locCfg.id)); } catch { /* nothing stored */ }
    },
  };
}

function LocationMonitoringSection({ locCfg, devices, active, pinnedCount, onReorder, auth,
    reorderMode = false, onReorderEnd, sharedPreferencesEnabled = false, projectedDevices, sourceCues }) {
  const preferences = useMonitoringPreferences(sharedPreferencesEnabled, locCfg.id, locCfg.apiBase,
    auth?.authedFetch || trustedApiFetch);
  const shared = preferences?.data;
  const [tempUnit, toggleTempUnit] = useTempUnit();
  // One array per (devices, location) so the memoized SensorHistoryPanel below sees an unchanged prop on every render
  // that did not change this location's devices. A bare `devices.filter(...)` in the JSX was a new array every render.
  const locDevices = useMemo(
    () => devices.filter(d => !d.location || d.location === locCfg.id), [devices, locCfg.id]);

  // D13/bug #4: curated Service Entity display_labels for single-service
  // tile types (CO_SENSOR, HUMIDITY_SENSOR) -- see kpiTileFor's own comment.
  // Same endpoint/shape SensorHistoryPanel already fetches.
  const [reportingRelationships, setReportingRelationships] = useState({});
  useEffect(() => {
    if (devices.length === 0) return;
    let cancelled = false;
    const doFetch = auth?.authedFetch || fetch;
    doFetch(`${locCfg.apiBase}/api/devices/reporting-relationships`)
      .then(r => r.json())
      .then(data => { if (!cancelled) setReportingRelationships(data && typeof data === "object" ? data : {}); })
      .catch(() => { if (!cancelled) setReportingRelationships({}); });
    return () => { cancelled = true; };
  }, [locCfg.apiBase, devices.length, auth]);

  // 2026-08-27 (user report, insurance-inspection-critical): this filter
  // never checked enabled/lifecycle, so a device that's disabled -- or an
  // unreviewed candidate that just happens to match a monitored type --
  // got a live-looking tile the same as anything actually in use. Found
  // via a real, dead orphaned Kidde entity (a 6-day-stale retained MQTT
  // reading frozen at 72.5F, see docs/MAINTENANCE.md's own incident
  // note) rendering as a normal Monitoring tile indistinguishable from
  // the real, live one right next to it -- exactly the kind of thing
  // that undermines credibility if someone unfamiliar with which
  // entities are real is looking at this dashboard. `enabled` defaults
  // to true when absent (native Zigbee devices don't always set it
  // explicitly) so this only ever narrows the view, never hides
  // something that isn't actually disabled.
  const kpiEntries = (shared ? projectedDevices : devices)
    .map((d, globalIdx) => ({ d, globalIdx }))
    .filter(({ d }) => !d.location || d.location === locCfg.id)
    .filter(({ d }) => d.attributes?.enabled !== false || d.attributes?.monitoringGroup)
    .map(({ d, globalIdx }) => ({ d, globalIdx, tile: kpiTileFor(d, tempUnit, reportingRelationships, { signedIn: !!auth?.signedIn }) }))
    .filter(({ tile }) => tile !== null);
  const locatedIds = new Set(kpiEntries.filter(entry => entry.d.location === locCfg.id).map(entry => entry.tile.deviceId));
  const scopedPreferences = shared && { ...shared, cards: shared.cards.filter(card => locatedIds.has(card.deviceId)) };
  const checkinStatuses = useCheckinStatuses(locCfg.apiBase, auth?.authedFetch);
  // One detail region for the whole grid: a card opening its own would stretch its row.
  const [openReading, setOpenReading] = useState(null);
  // Set only by an explicit tap or key press on a verdict, never by a refresh, so the page moves once and a later
  // poll cannot move it. Holds the control that was used.
  const revealRef = useRef(null);
  const detailId = `reading-detail-${locCfg.id}`;
  // W-177 P3: a band line for the devices a meaning profile binds; none otherwise.
  const bandCues = useBandCues(locDevices, locCfg.apiBase, auth?.authedFetch, !!auth?.signedIn && !auth?.demo);
  const visibleEntries = shared ? applyMonitoringPreferences(kpiEntries, scopedPreferences,
    entry => entry.tile.deviceId, entry => isMonitoringAlarm(entry.tile)) : kpiEntries;
  const entryPinned = entry => shared ? isMonitoringAlarm(entry.tile)
    : pinnedCount != null && entry.globalIdx < pinnedCount;
  const order = useTileOrder({ on: reorderMode, onSaveError: onReorderEnd, locCfg, entries: visibleEntries,
    allEntries: kpiEntries, pinned: entryPinned, preferences, auth, onReorder });

  const verdictsFor = d => isOutdoorDevice(d) ? [] : readingVerdicts(d, locDevices, tempUnit, checkinStatuses[d.deviceId]);
  const openEntry = openReading && kpiEntries.find(e => e.tile.deviceId === openReading.deviceId);
  const openVerdict = openEntry && verdictsFor(openEntry.d).find(v => v.field === openReading.field);
  const shown = openVerdict && { verdict: openVerdict, label: openEntry.tile.label, footnote: openEntry.tile.footnote };
  // On a phone the one detail panel sits directly after the row of the active card, across every column, so the control and
  // its ranges are read together. Elsewhere it stays under the grid.
  const phone = useMatchMedia("(max-width: 600px)");
  const gridNode = useRef(null);
  const setGridNode = useCallback(node => { gridNode.current = node; order.drag.gridRef(node); }, [order.drag.gridRef]);
  const [columns, setColumns] = useState(1);
  useEffect(() => {
    const node = gridNode.current;
    if (!phone || !node) return undefined;
    const read = () => setColumns(Math.max(1, getComputedStyle(node).gridTemplateColumns.split(" ").filter(Boolean).length));
    read();
    if (typeof ResizeObserver === "undefined") return undefined;
    const watcher = new ResizeObserver(read);
    watcher.observe(node);
    return () => watcher.disconnect();
  }, [phone]);
  const openIndex = openReading ? order.entries.findIndex(e => e.tile.deviceId === openReading.deviceId) : -1;
  const panelAfter = phone && shown && openIndex >= 0
    ? order.entries[Math.min(order.entries.length - 1, (Math.floor(openIndex / columns) + 1) * columns - 1)].tile.deviceId : null;
  const detailPanel = shown && (
    <div id={detailId} className="reading-detail" role="region" aria-label="Reading ranges">
      <strong>{shown.label}: {shown.verdict.name}{shown.verdict.severity && shown.verdict.severity !== shown.verdict.name ? ` (${shown.verdict.severity})` : ""}.</strong> {shown.verdict.title}{shown.verdict.context ? ` ${shown.verdict.context}` : ""}{shown.footnote ? ` ${shown.footnote}.` : ""}
    </div>
  );
  // One adjustment, once, only after a tap or key press that opens a reading (never on a refresh or a close): move the page
  // by the least amount that brings the whole panel into the visible area, and never so far that the control that was used
  // leaves it. The visible area is the scrolling region itself, which already excludes the header and the bottom navigation.
  useEffect(() => {
    const reveal = revealRef.current;
    if (!reveal) return;
    revealRef.current = null;
    const panel = document.getElementById(detailId);
    if (!reveal.opening || !panel || !reveal.trigger?.isConnected) return;
    let scroller = panel.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const area = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    const margin = 8;
    const needed = panel.getBoundingClientRect().bottom - (area.bottom - margin);
    if (needed <= 0) return;
    const room = reveal.trigger.getBoundingClientRect().top - (area.top + margin);
    const by = Math.min(needed, Math.max(room, 0));
    if (by > 0) (scroller || window).scrollBy({ top: by, behavior: "auto" });
  }, [openReading, detailId]);

  return (
    <div className="location-section">
      <div className="location-section-header">
        {locCfg.label}
        <button className="btn-ghost btn-ghost-sm" onClick={toggleTempUnit} title="Toggle °F / °C">
          °{tempUnit}
        </button>
      </div>

      {sharedPreferencesEnabled && <MonitoringPreferenceEditor
        entries={kpiEntries.filter(entry => entry.d.location === locCfg.id)}
        location={locCfg.id} apiBase={locCfg.apiBase} auth={auth} preferences={preferences} />}
      {order.message && (
        <p className="config-hint kpi-order-hint" role="status">
          {order.message}{" "}
          {order.canReset && <button type="button" className="active-condition-link" onClick={order.reset}>Use everyone’s order</button>}
        </p>
      )}
      {/* The status is not a grid cell: a cell before the tiles would shift every row and put the panel a row late on a phone. */}
      {preferences?.error && <p role="status">Saved order unavailable. Showing this screen’s order.</p>}
      <div className={`kpi-grid ${reorderMode ? "reorder-mode" : ""}`} ref={setGridNode}>
        <ExpandableList items={order.entries} keyOf={e => e.tile.deviceId} noun="tiles"
          isPinned={entryPinned}
          renderItem={(entry) => {
          const { tile } = entry;
          return (
            <React.Fragment key={tile.deviceId}>
            <KpiTile {...tile}
              sourceCue={sourceCues?.[tile.deviceId]}
              bandCue={bandCues[tile.deviceId]}
              verdicts={verdictsFor(entry.d)}
              openField={openReading?.deviceId === tile.deviceId ? openReading.field : null}
              detailId={detailId}
              onToggleReading={(field, trigger) => {
                const closing = openReading?.deviceId === tile.deviceId && openReading.field === field;
                revealRef.current = { trigger, opening: !closing };
                setOpenReading(closing ? null : { deviceId: tile.deviceId, field });
              }}
              drag={order.drag.tileProps(tile.deviceId)}
              reorderMode={reorderMode}
              isPinned={entryPinned(entry)}
            />
            {panelAfter === tile.deviceId && detailPanel}
            </React.Fragment>
          );
        }} />
      </div>
      {!panelAfter && detailPanel}

      <SensorHistoryPanel devices={locDevices}
        apiBase={locCfg.apiBase} location={locCfg.id} tempUnit={tempUnit} authedFetch={auth?.authedFetch}
        signedIn={!!auth?.signedIn} />

      {locCfg.id === "cabin" && auth?.signedIn && !auth?.demo && (
        <StorageSection apiBase={locCfg.apiBase} authedFetch={auth?.authedFetch} />
      )}

      {locCfg.id === "cabin" && auth?.signedIn && !auth?.demo && (
        <RecoverySection apiBase={locCfg.apiBase} authedFetch={auth?.authedFetch} />
      )}

      {auth?.demo
        ? <DemoCameraCards devices={locDevices} title={`Camera Health — ${locCfg.label}`} />
        : <CameraHealthPanel locCfg={locCfg} />}

      <LiveEventLog locCfg={locCfg} active={active}
        cabinSession={auth?.cabinSessionToken} accessToken={auth?.accessToken} />
    </div>
  );
}

// Nate, 2026-10-31: the Trim control was reachable only from inside an expanded disk alert. This puts it on the
// Monitoring page so an administrator can find it any time, alerting or not. The widget itself hides for
// anyone who is not an administrator.
function StorageSection({ apiBase, authedFetch }) {
  const { isCollapsed, toggle } = useCollapsedSections("collapsed.storageSection");
  const collapsed = isCollapsed("trim");
  return (
    <div className="event-log storage-section">
      <div className="event-log-header">
        <span>Storage — backups and disk space</span>
        <button type="button" className="section-caret" onClick={() => toggle("trim")}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand storage" : "Collapse storage"}>
          {collapsed ? <ChevronDown size={14}/> : <ChevronUp size={14}/>}
        </button>
      </div>
      {!collapsed && <StorageTrimWidget apiBase={apiBase} authedFetch={authedFetch} quietWhenForbidden />}
    </div>
  );
}

// Recovery check and component heartbeats (docs/governance/proposals/2026-11-03-recovery-heartbeat-service.md). The host
// service writes the state; the backend serves it to administrators here, and raises the same problems as Critical banner
// alerts through /api/alerts/active, so this section is the detail behind that banner, not the only place it shows.
export function formatHeartbeatAge(seconds) {
  if (seconds == null || Number.isNaN(Number(seconds))) return "never";
  const s = Math.max(0, Math.round(Number(seconds)));
  if (s < 90) return `${s} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 172800) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

export function RecoveryStatusWidget({ apiBase, authedFetch = fetch, pollMs = 30000, quietWhenForbidden = false }) {
  const [view, setView] = useState(null);
  const [problem, setProblem] = useState(null);
  const [copied, setCopied] = useState(false);
  const url = `${apiBase}/api/system/recovery`;

  const load = useCallback(async () => {
    try {
      const r = await authedFetch(url);
      if (r.status === 401) { setProblem("Sign in to see recovery status."); return; }
      if (r.status === 403) { setProblem("Only an administrator can see recovery status."); return; }
      if (!r.ok) { setProblem("The hub could not read the recovery status."); return; }
      setView(await r.json());
      setProblem(null);
    } catch {
      setProblem("The hub could not be reached.");
    }
  }, [authedFetch, url]);

  useEffect(() => {
    load();
    if (!pollMs) return undefined;
    const id = setInterval(load, pollMs);
    return () => clearInterval(id);
  }, [load, pollMs]);

  if (problem && !view) return quietWhenForbidden && /administrator|Sign in/.test(problem) ? null : <p className="trim-note" role="status">{problem}</p>;
  if (!view) return <p className="trim-note" role="status">Loading recovery status…</p>;
  if (view.state === "disabled") return null;

  if (view.state === "not-installed") {
    const cmds = view.installCommands || "";
    const copy = async () => {
      try { await navigator.clipboard.writeText(cmds); setCopied(true); } catch { setCopied(false); setProblem("Copy was blocked by the browser; select the commands and copy them by hand."); }
    };
    return (
      <div className="trim-widget">
        <strong>Recovery heartbeat service is not installed</strong>
        <p className="trim-note" role="status">{view.message}</p>
        <pre className="trim-commands" aria-label="Install commands for the recovery heartbeat service">{cmds}</pre>
        <button type="button" className="trim-copy" onClick={copy}>{copied ? "Copied" : "Copy commands"}</button>
        {problem && <p className="trim-error" role="alert">{problem}</p>}
      </div>
    );
  }

  const comps = view.components || [];
  const down = comps.filter(c => c.status === "down");
  const headline = view.state === "stopped" ? "Recovery heartbeat STOPPED on purpose — nothing is watching the components"
    : view.state === "silent" ? `Recovery service NOT REPORTING — last report ${formatHeartbeatAge(view.ageSeconds)}`
    : view.state === "degraded" ? `${down.length} component${down.length === 1 ? "" : "s"} down: ${down.map(c => c.name).join(", ")}`
    : `Recovery service reporting — last report ${formatHeartbeatAge(view.ageSeconds)}`;
  const bad = view.state !== "ok";
  const boot = view.boot;
  const noDeadman = view.deadman && view.deadman.configured === false;
  const noPhone = view.notify && view.notify.ntfy === "not-configured";
  return (
    <div className="trim-widget recovery-widget">
      <strong className={bad ? "recovery-bad" : "recovery-good"} role="status">{headline}</strong>
      {view.message && <p className="trim-note">{view.message}</p>}
      {boot?.summary && (
        <p className="trim-note">Last restart check ({boot.severity}): {boot.summary}
          {boot.uncleanShutdown === "true" ? " The previous shutdown was not clean." : ""}</p>
      )}
      {boot?.problems?.length > 0 && (
        <ul className="recovery-rows" aria-label="Problems found at the last restart">
          {boot.problems.map((p, i) => <li key={`${p.name}-${i}`}><span>{p.name}</span><span className={p.level === "critical" ? "recovery-bad" : ""}>{p.level}</span><span>{p.detail}</span></li>)}
        </ul>
      )}
      <ul className="recovery-rows" aria-label="Component heartbeats">
        {comps.map(c => (
          <li key={c.name}>
            <span>{c.name}</span>
            <span className={c.status === "down" ? "recovery-bad" : "recovery-good"}>{c.status === "down" ? "DOWN" : "ok"}</span>
            <span>{c.status === "down" && c.downSince ? `down since ${new Date(c.downSince).toLocaleString()}` : `last heartbeat ${formatHeartbeatAge(c.ageSeconds)}`}</span>
          </li>
        ))}
      </ul>
      {noPhone && <p className="trim-error" role="alert">Phone alerts are not configured on the host: problems show here and in the banner but nothing is pushed.</p>}
      {noDeadman && <p className="trim-note">No external dead-man check is configured, so a dead host or a dead service is only noticed here, and only while this page is reachable.</p>}
      {problem && <p className="trim-error" role="alert">{problem}</p>}
    </div>
  );
}

function RecoverySection({ apiBase, authedFetch }) {
  const { isCollapsed, toggle } = useCollapsedSections("collapsed.recoverySection");
  const collapsed = isCollapsed("recovery");
  return (
    <div className="event-log storage-section recovery-section">
      <div className="event-log-header">
        <span>Recovery and heartbeats — is every component up?</span>
        <button type="button" className="section-caret" onClick={() => toggle("recovery")}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand recovery status" : "Collapse recovery status"}>
          {collapsed ? <ChevronDown size={14}/> : <ChevronUp size={14}/>}
        </button>
      </div>
      {!collapsed && <RecoveryStatusWidget apiBase={apiBase} authedFetch={authedFetch} quietWhenForbidden />}
    </div>
  );
}

const MN_VIEWS = [
  { id: "see",    label: "See",    icon: Eye },
  { id: "change", label: "Change", icon: Edit2 },
  { id: "add",    label: "Add",    icon: Plus },
  { id: "remove", label: "Remove", icon: Minus },
];

export function MonitoringPanel({ active, auth }) { // exported for src/App.test.jsx
  const { devices, activeLocation, activeProfile } = useApp();
  const [view, setView]               = useState("see");
  const [selected, setSelected]       = useState(null);
  // Reorder belongs to the location tab it was pressed on. Another tab, another view, leaving the panel or a
  // failed save turns it off.
  const [reorderAt, setReorderAt]     = useState(null);
  if (reorderAt !== null && reorderAt !== activeLocation) setReorderAt(null);
  const reorderMode = reorderAt === activeLocation;
  const endReorder = useCallback(() => setReorderAt(null), []);

  const handleViewChange = (v) => { setView(v); setSelected(null); endReorder(); };

  return (
    <div data-panel="monitoring" className="panel-content">
      <AlertControls panelId="MONITORING" />
      <div className="panel-header-bar">
        <h2>Monitoring</h2>
        <div className="header-actions">
          {view === "see" && (
            <button type="button" className={`btn-ghost ${reorderMode ? "btn-ghost-active" : ""}`}
              onClick={() => setReorderAt(reorderMode ? null : activeLocation)}>
              <GripVertical size={14}/> {reorderMode ? "Done" : "Reorder"}
            </button>
          )}
          <OnTheWayButton auth={auth} devices={devices} />
          <span className={`ws-indicator ${active ? "ws-live" : "ws-off"}`}>
            {active ? <><Wifi size={12}/> Live</> : <><WifiOff size={12}/> Docked</>}
          </span>
        </div>
      </div>

      <div className="dm-l1-nav">
        {MN_VIEWS.map(v => {
          const Icon = v.icon;
          return (
            <button key={v.id}
              className={`dm-l1-btn ${view === v.id ? "dm-l1-active" : ""}`}
              onClick={() => handleViewChange(v.id)}>
              <Icon size={15}/> {v.label}
            </button>
          );
        })}
        <span className="mn-profile-hint">
          <MapPin size={11}/> {PROFILE_LABELS[activeProfile] || activeProfile}
        </span>
      </div>

      {view === "see"    && <MnSeeView devices={devices} activeLocation={activeLocation} active={active} auth={auth}
        reorderMode={reorderMode} onReorderEnd={endReorder} />}
      {view === "change" && <MnChangeView devices={devices} selected={selected} onSelect={setSelected} auth={auth} />}
      {view === "add"    && <MnChangeView devices={devices} selected={selected} onSelect={setSelected} auth={auth} />}
      {view === "remove" && <MnRemoveView auth={auth} />}
    </div>
  );
}

// 2026-08-25: reordering now happens directly on the real grid tiles
// (LocationMonitoringSection/KpiTile) instead of a separate vertical
// list -- the list rendered a different layout than what you actually
// see day to day, so dragging in it couldn't show you real left-right
// grid position. This view always renders the same location-split grid;
// reorderMode (the Reorder button) decides whether its tiles can be dragged.
export function MnSeeView({ devices, activeLocation, active, auth, reorderMode = false, onReorderEnd,
    sharedPreferencesEnabled = import.meta.env.VITE_MONITORING_PREFERENCES === "true" }) { // default-off C1 read-through
  // Use source records before card projection/visibility can remove the timestamp sibling.
  // The clock is read on every render; the interval only forces a re-render each minute so the age cannot freeze.
  const [, setCueTick] = useState(0);
  useEffect(() => { const id = setInterval(() => setCueTick(n => n + 1), 60000); return () => clearInterval(id); }, []);
  const sourceCues = kiddeSourceCues(devices, Date.now());
  const isAlarm = useCallback((d) => d.state === "ALARM" || d.state === "CRITICAL", []);
  // D13 A1: one card per physical device; an HA entity repeating its Zigbee parent's reading is not a second card.
  // Memoized on its real inputs so useDraggableOrder and the sections below get the same array until devices or the
  // location actually change (a fresh array every render defeated every memo downstream).
  const locDevices = useMemo(() => {
    const monitored = collapseDuplicateZigbeeServices(electricalMonitoringDevices(devices));
    return activeLocation === "both"
      ? monitored
      : monitored.filter(d => !d.location || d.location === activeLocation);
  }, [devices, activeLocation]);

  const { ordered, pinnedCount, reorder } = useDraggableOrder(
    `order.monitoring.${activeLocation}`, locDevices, isAlarm
  );

  const locs = activeLocation === "both"
    ? [LOCATIONS.cabin, LOCATIONS.home]
    : [LOCATIONS[activeLocation] || LOCATIONS.cabin];
  return (
    <div className={activeLocation === "both" ? "monitoring-split" : ""}>
      {locs.map(loc => (
        <LocationMonitoringSection key={loc.id} locCfg={loc} devices={ordered} active={active}
          pinnedCount={pinnedCount} onReorder={reorder}
          reorderMode={reorderMode} onReorderEnd={onReorderEnd}
          auth={auth} sharedPreferencesEnabled={sharedPreferencesEnabled} projectedDevices={locDevices}
          sourceCues={sourceCues}
        />
      ))}
      {ordered.length === 0 && (
        <div className="empty-state"><Activity size={36} opacity={0.3}/><p>No devices for this location.</p></div>
      )}
    </div>
  );
}

function MnChangeView({ devices, selected, onSelect, auth }) {
  const { activeProfile, refreshDisplayConfigs } = useApp();
  const sel = selected ? devices.find(d => d.deviceId === selected) : null;

  return (
    <div className="dm-layout">
      <div className="dm-list">
        <div className="dm-health-bar" style={{ fontSize: 11, opacity: 0.65 }}>
          Configure display overrides for profile:&nbsp;<strong>{PROFILE_LABELS[activeProfile] || activeProfile}</strong>
        </div>
        {devices.map(d => (
          <DmDeviceRow key={d.deviceId} device={d}
            selected={selected === d.deviceId}
            onClick={() => onSelect(selected === d.deviceId ? null : d.deviceId)} />
        ))}
        {devices.length === 0 && (
          <div className="empty-state"><Cpu size={36} opacity={0.3}/><p>No devices.</p></div>
        )}
      </div>
      {sel && (
        <div className="dm-detail">
          <DisplayConfigForm device={sel} profile={activeProfile} onSaved={refreshDisplayConfigs} authedFetch={auth?.authedFetch} />
        </div>
      )}
    </div>
  );
}

function MnRemoveView({ auth }) {
  const { activeProfile, displayConfigs, refreshDisplayConfigs, devices } = useApp();
  const [removing, setRemoving] = useState(null);
  const configured = Object.values(displayConfigs);
  const doFetch = auth?.authedFetch || fetch;

  const doRemove = async (cfg) => {
    setRemoving(cfg.deviceId);
    const apiBase = cfg.location === "home" ? LOCATIONS.home.apiBase : LOCATIONS.cabin.apiBase;
    await doFetch(`${apiBase}/api/devices/${cfg.deviceId}/display-config?profile=${activeProfile}`,
      { method: "DELETE" }).catch(() => {});
    setRemoving(null);
    refreshDisplayConfigs();
  };

  if (configured.length === 0) {
    return (
      <div className="empty-state" style={{ marginTop: 24 }}>
        <Activity size={36} opacity={0.3}/>
        <p>No display overrides configured for<br/><strong>{PROFILE_LABELS[activeProfile] || activeProfile}</strong>.</p>
      </div>
    );
  }

  return (
    <div className="dm-remove-list">
      <p className="config-hint" style={{ margin: "10px 14px" }}>
        Display configs for profile: <strong>{PROFILE_LABELS[activeProfile] || activeProfile}</strong>
      </p>
      {configured.map(cfg => {
        const dev = devices.find(d => d.deviceId === cfg.deviceId);
        return (
          <div key={cfg.deviceId} className="dm-remove-row">
            <div className="dm-remove-info">
              <strong>{cfg.displayName || dev?.name || cfg.deviceId}</strong>
              <span className="config-hint">{cfg.deviceId} · {cfg.presenceProfile}</span>
              {cfg.severityOverride && (
                <span className="health-chip">Override: {cfg.severityOverride}</span>
              )}
            </div>
            <button className="btn-danger" disabled={removing === cfg.deviceId}
              onClick={() => doRemove(cfg)}>
              <Trash2 size={14}/> {removing === cfg.deviceId ? "Removing…" : "Remove"}
            </button>
          </div>
        );
      })}
    </div>
  );
}

function DisplayConfigForm({ device, profile, onSaved, authedFetch = fetch }) {
  const { displayConfigs } = useApp();
  const existing = displayConfigs?.[device.deviceId];

  const [displayName,      setDisplayName]      = useState(existing?.displayName || "");
  const [severityOverride, setSeverityOverride] = useState(existing?.severityOverride || "");
  const [labelMap,         setLabelMap]         = useState(existing?.stateLabelMap || {});
  const [newKey,  setNewKey]  = useState("");
  const [newVal,  setNewVal]  = useState("");
  const [saving,  setSaving]  = useState(false);
  const [saved,   setSaved]   = useState(false);

  // Sync form when device or existing config changes
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    setDisplayName(existing?.displayName || "");
    setSeverityOverride(existing?.severityOverride || "");
    setLabelMap(existing?.stateLabelMap || {});
    setSaved(false);
  }, [device.deviceId, JSON.stringify(existing)]);

  const save = async () => {
    setSaving(true);
    const apiBase = device.location === "home" ? LOCATIONS.home.apiBase : LOCATIONS.cabin.apiBase;
    await authedFetch(`${apiBase}/api/devices/${device.deviceId}/display-config?profile=${profile}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName, stateLabelMap: labelMap, severityOverride }),
    }).catch(() => {});
    setSaving(false);
    setSaved(true);
    onSaved();
    setTimeout(() => setSaved(false), 2000);
  };

  const addLabel = () => {
    if (!newKey.trim()) return;
    setLabelMap(m => ({ ...m, [newKey.trim()]: newVal }));
    setNewKey(""); setNewVal("");
  };
  const removeLabel = (k) => setLabelMap(m => { const n = { ...m }; delete n[k]; return n; });

  return (
    <div className="dm-edit-form">
      <div className="dm-detail-name">{device.name || device.deviceId}</div>
      <p className="config-hint">Display overrides for: <strong>{PROFILE_LABELS[profile] || profile}</strong></p>

      <label>Custom display name
        <input placeholder={device.name} value={displayName}
          onChange={e => { setDisplayName(e.target.value); setSaved(false); }} />
      </label>

      <label>Severity override
        <select value={severityOverride}
          onChange={e => { setSeverityOverride(e.target.value); setSaved(false); }}>
          <option value="">Default (auto from status)</option>
          <option value="OK">OK — green</option>
          <option value="WARN">Warn — orange</option>
          <option value="ALERT">Alert — red</option>
        </select>
      </label>

      <div className="dm-section-label">State label overrides</div>
      <p className="config-hint" style={{ marginBottom: 6 }}>
        Map raw status → display label (e.g. ONLINE → "Unlocked")
      </p>

      {Object.entries(labelMap).map(([k, v]) => (
        <div key={k} className="dm-label-row">
          <code className="dm-label-key">{k}</code>
          <span>→</span>
          <input value={v} onChange={e => setLabelMap(m => ({ ...m, [k]: e.target.value }))} />
          <button className="btn-ghost" onClick={() => removeLabel(k)}><Trash2 size={13}/></button>
        </div>
      ))}

      <div className="dm-label-row dm-label-add">
        <input placeholder="State (e.g. ONLINE)" value={newKey}
          onChange={e => setNewKey(e.target.value)}
          onKeyDown={e => e.key === "Enter" && addLabel()} />
        <span>→</span>
        <input placeholder="Label (e.g. Unlocked)" value={newVal}
          onChange={e => setNewVal(e.target.value)}
          onKeyDown={e => e.key === "Enter" && addLabel()} />
        <button className="btn-ghost" onClick={addLabel}><Plus size={13}/></button>
      </div>

      <div className="modal-actions">
        {saved && <span className="save-ok"><CheckCircle size={13}/> Saved</span>}
        <button className="btn-primary" onClick={save} disabled={saving}>
          {saving ? "Saving…" : "Save overrides"}
        </button>
      </div>
    </div>
  );
}

function severityClass(override) {
  return { OK: "state-ok", WARN: "state-warn", ALERT: "state-alarm" }[override] || null;
}

// Outside reorder mode a tile behaves like any content: its text can be selected and copied, and a click
// opens the device. In reorder mode `drag` (monitoringDrag.js) moves it with a mouse, finger or pen.
// Readings stay at the large size; wording such as "unavailable" or "State unknown" uses the card's smallest text size.
function KpiValue({ value }) {
  const segments = valueSegments(value);
  if (!segments.some(s => s.note)) {
    return <div className="kpi-value">{value}</div>;
  }
  return (
    <div className="kpi-value kpi-value-mixed">
      {segments.map((s, i) => (
        <span key={i} className={s.note ? "kpi-value-note" : undefined}>{s.text}{i < segments.length - 1 ? " · " : ""}</span>
      ))}
    </div>
  );
}

function KpiTile({ icon: Icon, label, value, state, deviceId, outdoor = false, reorderMode, isPinned, drag,
    sourceCue, footnote, bandCue, verdicts = [], openField = null, detailId, onToggleReading }) {
  // W-109 chip cues go to the Signal theme first; other themes show the words alone.
  const signal = useTheme()?.themeId === "signal";
  const { displayConfigs, devices = [], setActivePanel, setPendingDeviceFocus } = useApp();
  const canOpen = !reorderMode && deviceId && setActivePanel && setPendingDeviceFocus;
  // Releasing the mouse after selecting text on a tile also sends a click; that one must not leave the page.
  const openUnlessSelecting = event => {
    const selection = window.getSelection?.();
    if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) return;
    openDevice();
  };
  const openDevice = () => {
    if (!canOpen) return;
    setPendingDeviceFocus(monitoringDeviceTarget(deviceId, devices));
    setActivePanel("DEVICE_MANAGER");
  };
  const cfg = deviceId ? displayConfigs?.[deviceId] : null;
  // The humidity pilot cue, where bound, is the verdict for that card.
  const shownVerdicts = bandCue ? [] : verdicts;
  const worst = ["alert", "watch"].find(s => shownVerdicts.some(v => v.state === s));

  const effectiveLabel = cfg?.displayName || label;
  const effectiveValue = cfg?.stateLabelMap?.[state] || cfg?.stateLabelMap?.[value] || value;
  const stCls          = severityClass(cfg?.severityOverride) || stateColor(state);
  // A card with a verdict button is not itself a button: opening the device moves to a button on its name.
  const split          = canOpen && shownVerdicts.length > 0;
  const badgeLabel     = cfg?.stateLabelMap?.[state]
    || deviceStateText(devices.find(d => d.deviceId === deviceId), state) || "UNKNOWN";

  return (
    <div
      className={`kpi-tile kpi-${stCls} ${outdoor ? "kpi-outdoor" : ""} ${reorderMode ? "reorder-card" : ""} ${reorderMode && !isPinned ? "kpi-movable" : ""} ${drag?.dragging ? "kpi-dragging" : ""} ${drag?.isOver ? "drag-over-card" : ""}`}
      data-tile-id={drag?.tileId}
      data-attn={signal ? worst : undefined}
      onPointerDown={drag?.onPointerDown}
      onClickCapture={drag?.onClickCapture}
      onContextMenu={drag?.onContextMenu}
      role={canOpen && !split ? "button" : undefined}
      tabIndex={canOpen && !split ? 0 : undefined}
      aria-label={canOpen && !split ? `Open ${effectiveLabel} in Devices` : undefined}
      onClick={canOpen ? openUnlessSelecting : undefined}
      onKeyDown={canOpen && !split ? event => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openDevice(); }
      } : undefined}
      onDragStart={reorderMode ? e => e.preventDefault() : undefined}
    >
      {reorderMode && (isPinned
        ? <Lock size={13} className="auto-pin-icon" title="Auto-pinned: alarm active"/>
        : <GripVertical size={13} className="drag-handle"/>)}
      <Icon size={22} />
      <div className="kpi-label">
        {split
          ? <button type="button" className="kpi-open" aria-label={`Open ${effectiveLabel} in Devices`}>{effectiveLabel}</button>
          : effectiveLabel}
        {outdoor && <span className="kpi-outdoor-tag" title="Measured outside the building, not a reading of the inside">Outdoor</span>}
      </div>
      <KpiValue value={effectiveValue} />
      {sourceCue && <div className="kpi-source-cue">{sourceCue}</div>}
      {footnote && !shownVerdicts.length && <div className="kpi-footnote">{footnote}</div>}
      {shownVerdicts.map(v => (
        <ReadingVerdict key={v.field} verdict={v} measurement={effectiveLabel} showLabel={shownVerdicts.length > 1} signal={signal}
          open={openField === v.field} detailId={detailId} onToggle={trigger => onToggleReading(v.field, trigger)} />
      ))}
      {bandCue && (
        <div className="kpi-footnote" title={bandCue.title}>
          <span data-attn-chip={signal ? bandCue.attn : undefined}>{bandCue.text}</span>
          {bandCue.age && <div>{bandCue.age}</div>}
        </div>
      )}
      <span className={`state-badge ${stCls}`}>{badgeLabel}</span>
    </div>
  );
}

// ─── Panel: Rules Engine ───────────────────────────────────────────────────
// Per-location Node-RED section — mirrors LocationMonitoringSection's
// split pattern so "Both" behaves the same way here as everywhere else
// in the app (user's explicit ask, 2026-08-08: "same context shift
// behavior for all locations... I only see one node red"). "All can live
// on the 920q for now" (user's words) — this doesn't stand up a second
// Node-RED instance, it just makes the UI honest about which flows it's
// actually showing: a location without its own configured instance falls
// back to Cabin's, labeled as a fallback rather than silently presented
// as if it were Home's own.
function LocationRulesSection({ locCfg }) {
  // Cabin is always the canonical/fallback source, never a fallback target.
  const isCabin = locCfg.id === "cabin";
  const hasOwnNodeRed = isCabin || (isLocationDeployed(locCfg) && !!locCfg.noderedUrl);
  const noderedUrl = hasOwnNodeRed ? locCfg.noderedUrl : LOCATIONS.cabin.noderedUrl;
  // Lazy-mounted, 2026-08-24 -- Node-RED's own editor/admin API run with no
  // auth configured on this instance (adminAuth/httpNodeAuth both unset,
  // confirmed live) and it sends no framing-protection headers either, so
  // an always-present iframe pointed at a private-LAN URL means every
  // browser that opens this panel gets Chrome's Local Network Access
  // prompt whether or not anyone actually wants the embed -- reported
  // directly by a resident on a different network. Mounting src only on
  // an explicit click means a browser that never opens this section never
  // sees the prompt at all. This is containment, not a fix -- the real
  // gap (no auth on Node-RED itself) is a separate, live-infra change
  // that needs its own explicit go-ahead before touching a running
  // instance; see this session's plan file, Item 2.
  const [loadRequested, setLoadRequested] = useState(false);
  return (
    <div className="location-section rules-nodered">
      <div className="location-section-header">
        {locCfg.label} Automation Flows
        <a href={noderedUrl} target="_blank" rel="noreferrer" className="btn-ghost btn-ghost-sm">
          Open ↗
        </a>
      </div>
      {!hasOwnNodeRed && (
        <p className="config-hint">
          {locCfg.label} doesn't have its own Node-RED instance configured yet — showing Cabin's flows.
        </p>
      )}
      <div className="tailscale-hint">
        <Lock size={11} /> Won't load off Tailscale — the flow editor is cabin-network-only.
      </div>
      {loadRequested ? (
        <iframe title={`Node-RED — ${locCfg.label}`} src={noderedUrl} className="embed-frame" />
      ) : (
        <div className="nodered-lazy-placeholder">
          <p className="config-desc">
            Node-RED isn't loaded here yet. Your browser may ask permission to reach devices on this
            network when you load it — that's expected for an embed like this.
          </p>
          <button className="btn-secondary" onClick={() => setLoadRequested(true)}>
            Load Node-RED
          </button>
        </div>
      )}
    </div>
  );
}

// 2026-09-18 (user report, annotated screenshot): the fixed 3-column
// layout grouped 2 stacked cards per column, so a card's top edge
// depended on how tall its column-mate above it happened to be --
// Workflows (after a short Kafka card) started well above Cabin Backend
// Rules (after a taller Optimization Opportunities card) despite both
// being "second card, second column visually." Flattening every card
// into one grid's direct children (no column wrapper) lets
// .rules-cards-row's own grid-auto-flow align every card's top edge for
// real, and doubles as the item list a real drag-reorder needs -- same
// mechanism as FamilyHubPanel's "My Places" (useDraggableOrder,
// reorder-card/drag-over-card CSS, Reorder/Done toggle), not a new one.
//
// Kafka Topics card removed here, not just reordered: it never fetched
// anything real (hardcoded topic list, hardcoded "localhost:9092" that
// doesn't even match the real configured broker) and building real
// start/stop/reconfigure controls for it would put live message-bus
// lifecycle control in a resident/admin web panel -- a much bigger
// blast radius than anything else this panel touches, and out of step
// with this app's existing pattern of keeping infra control out of the
// product surface (Node-RED's own admin iframe went the other
// direction, pulled back to reduce exposure, not expanded). Flagged for
// confirmation rather than assumed silently -- the component is still
// defined below, just unreferenced, so restoring it is a one-line change
// if that call goes the other way.
const RULES_PANEL_BOXES = [
  { id: "status", Component: StatusChecksCard },
  { id: "workflows", Component: WorkflowRulesCard },
  { id: "optimization", Component: OptimizationOpportunitiesCard },
  { id: "builtin", Component: BuiltinRules },
];

export function RulesPanel({ auth }) { // exported for src/App.test.jsx's location-split test
  const { activeLocation, workflows, refreshWorkflows, devices } = useApp();
  const locationIds = Object.keys(LOCATIONS);
  const locs = activeLocation === "both"
    ? locationIds.map(id => LOCATIONS[id])
    : [LOCATIONS[activeLocation] || LOCATIONS.cabin];

  const [reorderMode, setReorderMode] = useState(false);
  const [dragIdx, setDragIdx] = useState(null);
  const [overIdx, setOverIdx] = useState(null);
  const { ordered, reorder } = useDraggableOrder("order.rulesAlertsBoxes", RULES_PANEL_BOXES);

  const onDragStart = (idx) => (e) => { setDragIdx(idx); e.dataTransfer.effectAllowed = "move"; };
  const onDragOver  = (idx) => (e) => { e.preventDefault(); setOverIdx(idx); };
  const onDrop      = (idx) => (e) => {
    e.preventDefault();
    if (dragIdx !== null) reorder(dragIdx, idx);
    setDragIdx(null); setOverIdx(null);
  };
  const onDragEnd   = () => { setDragIdx(null); setOverIdx(null); };

  const boxProps = {
    status: { auth },
    workflows: { workflows, auth, devices, activeLocation, defaultLocation: activeLocation !== "both" ? activeLocation : "cabin", onChanged: refreshWorkflows },
    optimization: { auth, devices },
    builtin: { location: activeLocation, auth },
  };

  return (
    <div data-panel="rules" className="panel-content">
      <AlertControls panelId="RULES_ENGINE" />
      <div className="panel-header-bar">
        <h2>Rules &amp; Alerts</h2>
        <div className="header-actions">
          <button type="button" className={`btn-ghost ${reorderMode ? "btn-ghost-active" : ""}`}
            onClick={() => setReorderMode(r => !r)}>
            <GripVertical size={14}/> {reorderMode ? "Done" : "Reorder"}
          </button>
        </div>
      </div>
      {/* 2026-09-17 (user report, third pass): Node-RED sharing a column
          with the alerts fixed the earlier dead-gap bug, but that column
          was full main-col width regardless -- an unloaded Node-RED embed
          is just a small placeholder message, so most of that width sat
          empty while the sidebar was pushed out past it. Current
          conditions already proved the compact, internally-scrolling
          card works well; this puts every compact card into a responsive
          row that actually uses the freed width, with Node-RED -- the
          one thing that genuinely wants full width once it's actually
          loaded -- as its own full-width section below all of them
          instead of sandwiched between. */}
      <div className={`rules-cards-row ${reorderMode ? "reorder-mode" : ""}`}>
        {ordered.map(({ id, Component }, idx) => {
          const isOver = reorderMode && overIdx === idx && dragIdx !== idx;
          return (
            <div key={id}
              className={`reorder-card rules-box-wrap ${isOver ? "drag-over-card" : ""}`}
              draggable={reorderMode}
              onDragStart={reorderMode ? onDragStart(idx) : undefined}
              onDragOver={reorderMode ? onDragOver(idx) : undefined}
              onDrop={reorderMode ? onDrop(idx) : undefined}
              onDragEnd={reorderMode ? onDragEnd : undefined}
            >
              {reorderMode && <GripVertical size={14} className="drag-handle rules-box-drag-handle" />}
              <Component {...boxProps[id]} />
            </div>
          );
        })}
      </div>
      <div className="rules-layout">
        <div className={locs.length > 1 ? "rules-nodered-split" : "rules-nodered-single"}>
          {locs.map(loc => <LocationRulesSection key={loc.id} locCfg={loc} />)}
        </div>
      </div>
    </div>
  );
}

// Found 2026-08-11 (user report, comparing the real product against
// impressive.llc's marketing site): the site shows a polished See/Think/Act
// water-pressure alert card, but the real app had no equivalent -- Rules &
// Alerts was just a Node-RED iframe link plus a sidebar list. This card is
// the first real one, backed by AutomationRuleService's now-real
// AUTOMATION_ALERT events (see docs/ontology.yaml's
// automation_alert_see_think_act entity for the full backend-to-UI trace).
//
// Broadened 2026-08-21: WorkflowRuleService.publishNotification() reuses
// this exact same {see,think,act,tags,ruleId} payload shape for its own
// WORKFLOW_ACTION/WORKFLOW_UNCONFIRMED events (docs/ontology.yaml's
// notify_critical entity), but until now this card only ever queried
// eventTypePrefix=AUTOMATION_ALERT -- every workflow-engine-driven alert
// (leak shutoff, camera-detection notify, unconfirmed commands) was
// invisible here even though the backend already narrates it identically.
// Also was hardcoded to LOCATIONS.cabin and limit=1 -- now follows
// activeLocation (same per-location fetch shape as refreshWorkflows) and
// shows a real recent list, not just the single latest.
export function humanizeRuleId(ruleId) {
  if (typeof ruleId !== "string" || !ruleId) return "Alert";
  if (ruleId.startsWith("WORKFLOW_UNCONFIRMED_")) return "Workflow Unconfirmed";
  if (ruleId.startsWith("WORKFLOW_")) return "Workflow";
  return ruleId.split("_").map(w => w[0] + w.slice(1).toLowerCase()).join(" ");
}

export function automationAlertSteps(alert) {
  const { ruleId, act, see } = alert.payload || {};
  const critical = alert.severity === "CRITICAL";
  return [
    { label: "SEE", headline: humanizeRuleId(ruleId), detail: "Sensor reports change" },
    { label: "THINK", headline: critical ? "No routine explains it" : "An ordinary explanation exists",
      detail: "Presence checked" },
    { label: "ACT", headline: act || "Logged only",
      detail: critical ? "CRITICAL event published; delivery depends on the configured channel" : "Logged, no push" },
  ];
}

// Device-condition counterpart to automationAlertSteps -- ActiveAlert.java
// (MISSED_CHECKIN/DEVICE_ALARM) has no see/think/act payload of its own,
// but title/detail already read as a see/think pair, and "Open device" is
// the real act every row already offers -- synthesized here so a merged
// Status Checks row (2026-09-18, see StatusChecksCard) can offer the same
// expand-to-steps affordance automation-sourced rows get, not a narrower
// one. Kept as a separate function rather than folding into
// automationAlertSteps -- the two source shapes (alert.payload.{see,think,act}
// vs a flat ActiveAlert) are different enough that a shared function would
// need to branch internally anyway.
export function deviceConditionSteps(item) {
  return [
    { label: "SEE", headline: item.title, detail: `${item.location} · ${item.condition}` },
    { label: "THINK", headline: item.detail, detail: "" },
    { label: "ACT", headline: item.sourceDeviceId ? "Open device to review" : "Review manually",
      detail: "" },
  ];
}

// STORAGE_ (W-11, 2026-10-12): STORAGE_THRESHOLD / STORAGE_CLEARED events from the backend's disk
// monitor -- a filling disk is exactly the quiet failure this list exists to surface (the HDD sat at
// 94% for weeks with nothing saying so). Their payload carries the same see/think/act text.
// sourceId("storage-hdd") in StorageMonitorService: the cold-tier disk alert.
export const STORAGE_HDD_SOURCE = "storage-storage-hdd";
// Physical locations can share one backend (Home collector -> Cabin).
const normalizeApiBase = value => typeof value === "string" ? value.trim().replace(/\/+$/, "") : "";

export function statusCheckApiBases(activeLocation = "cabin", locations = LOCATIONS) {
  const cabin = normalizeApiBase(locations?.cabin?.apiBase);
  const home = isLocationDeployed(locations?.home) ? normalizeApiBase(locations.home.apiBase) : cabin;
  return [...new Set((activeLocation === "both" ? [cabin, home] : [activeLocation === "home" ? home : cabin]).filter(Boolean))];
}

export function statusCheckEventsPath(activeLocation, locations = LOCATIONS) {
  const homeBase = normalizeApiBase(locations?.home?.apiBase);
  const cabinBase = normalizeApiBase(locations?.cabin?.apiBase);
  const sharedBackend = !isLocationDeployed(locations?.home) || homeBase === cabinBase;
  return `/api/events/status-checks${activeLocation === "home" && sharedBackend ? "?location=home" : ""}`;
}

async function statusCheckResponseRows(response) {
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error("Invalid status-check response");
  return rows;
}

export async function fetchStatusCheckEvents(authedFetch, ownerApiBase, activeLocation) {
  const response = await authedFetch(`${ownerApiBase}${statusCheckEventsPath(activeLocation)}`);
  if (response.status !== 404) return statusCheckResponseRows(response);
  // UI and backend deploy independently. Only a missing new route permits this
  // compatibility read; auth/server failures must not switch endpoints.
  // Old location pagination truncates at 500 over-fetched records. Deliberately
  // show all locations during fallback rather than silently lose Home alerts.
  const rows = [];
  const pageSignatures = new Set();
  const prefixes = "AUTOMATION_ALERT,WORKFLOW_ACTION,WORKFLOW_UNCONFIRMED,STORAGE_";
  for (let offset = 0; ; offset += 200) {
    const page = await statusCheckResponseRows(await authedFetch(
      `${ownerApiBase}/api/events?eventTypePrefix=${prefixes}&limit=200&offset=${offset}&window=24h`
    ));
    const signature = JSON.stringify(page.map(row => JSON.stringify(row?.eventId ?? row)).sort());
    if (page.length && pageSignatures.has(signature)) throw new Error("Legacy status-check pagination did not advance");
    pageSignatures.add(signature);
    rows.push(...page);
    if (page.length < 200) return rows;
  }
}

function useStatusCheckFeed(path, activeLocation, authedFetch) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++generation.current;
    const bases = statusCheckApiBases(activeLocation);
    const results = await Promise.all(bases.map(async ownerApiBase => {
      try {
        const list = path === "/api/events/status-checks"
          ? await fetchStatusCheckEvents(authedFetch, ownerApiBase, activeLocation)
          : await statusCheckResponseRows(await authedFetch(`${ownerApiBase}${path}`));
        return { ownerApiBase, rows: list.filter(row => row && typeof row === "object" && !Array.isArray(row)).map(row => ({ ...row, ownerApiBase })) };
      } catch { return { ownerApiBase, rows: null }; }
    }));
    if (generation.current !== current) return;
    // An outage is not evidence that a known condition cleared. Suppression,
    // however, must fail open when its current authorization cannot be read.
    setRows(previous => {
      const next = results.flatMap(result => result.rows ?? (
        path === "/api/events/status-checks"
          ? previous.filter(row => row.ownerApiBase === result.ownerApiBase) : []
      ));
      return JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
    });
    setUnavailable(bases.length === 0 || results.some(result => result.rows === null));
    setLoading(false);
  }, [path, activeLocation, authedFetch]);
  useEffect(() => {
    // Do not retain another location/authentication context's cached events.
    setRows([]);
    setLoading(true);
    setUnavailable(false);
    refresh();
    const timer = setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      ++generation.current;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [refresh]);
  return { rows, loading, unavailable, refresh };
}

export function useAutomationAlerts(activeLocation, authedFetch = fetch) {
  const { rows, loading, unavailable } = useStatusCheckFeed("/api/events/status-checks", activeLocation, authedFetch);
  return { alerts: rows, loading, unavailable };
}

export function useAlertAcknowledgments(authedFetch = fetch, activeLocation = "cabin") {
  const { rows, loading, refresh } = useStatusCheckFeed("/api/alerts/acknowledgments", activeLocation, authedFetch);
  const [expiryTick, setExpiryTick] = useState(0);
  useEffect(() => {
    const next = Math.min(...rows.filter(row => row.mode === "SNOOZED")
      .map(row => Date.parse(row.snoozedUntil)).filter(until => until > Date.now()));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setExpiryTick(tick => tick + 1), Math.min(2147483647, next - Date.now() + 1));
    return () => clearTimeout(timer);
  }, [rows, expiryTick]);
  return { acknowledgments: rows.filter(row => row.mode !== "SNOOZED" || Date.parse(row.snoozedUntil) > Date.now()), loading, refresh };
}

const alertOwner = item => normalizeApiBase(item?.ownerApiBase || LOCATIONS.cabin?.apiBase || BUILD_API_BASES.cabin);
const alertIdentity = item => JSON.stringify([alertOwner(item), item.alertKey]);

/** POST /api/alerts/acknowledgments. mode is "IGNORED" (no snoozedUntil) or "SNOOZED" (snoozedUntil required, an ISO string). */
export async function acknowledgeAlert(authedFetch, alertKey, mode, snoozedUntil = null, expectedSeverity = null, ownerApiBase = LOCATIONS.cabin.apiBase) {
  const response = await authedFetch(`${ownerApiBase}/api/alerts/acknowledgments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ alertKey, mode, snoozedUntil, ...(expectedSeverity ? { expectedSeverity } : {}) }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || `HTTP ${response.status}`);
  }
}

/** DELETE /api/alerts/acknowledgments/{alertKey} -- brings the alert back to "new" immediately instead of waiting out a snooze. */
export async function clearAlertAcknowledgment(authedFetch, alertKey, ownerApiBase = LOCATIONS.cabin.apiBase) {
  const response = await authedFetch(`${ownerApiBase}/api/alerts/acknowledgments/${encodeURIComponent(alertKey)}`, {
    method: "DELETE",
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
}

// Snooze duration options offered in the UI -- matches the user's own
// stated spec ("next hour/day/week/month, user needs to choose").
export const SNOOZE_DURATIONS = [
  { label: "1 hour", ms: 60 * 60 * 1000 },
  { label: "1 day", ms: 24 * 60 * 60 * 1000 },
  { label: "1 week", ms: 7 * 24 * 60 * 60 * 1000 },
  { label: "1 month", ms: 30 * 24 * 60 * 60 * 1000 },
];

// Normalizes both alert sources into one shape a single row renderer can
// consume -- {kind, id, severity, title, meta, detail, sourceDeviceId,
// timestamp, raw}. `raw` keeps the original object so automationAlertSteps
// (which reads alert.payload/alert.severity directly) still works unchanged.
// alertKey is the one unified suppression key backend AlertAcknowledgment
// rows are keyed by (see that record's own doc) -- device kind reuses
// ActiveAlert's own alertId verbatim (already "device:{deviceId}:
// {condition}", no new derivation needed); automation kind derives
// "automation:{ruleId}:{sourceDeviceId}" since these come from a generic
// event-log query with no per-alert identity of their own beyond the
// single event that already fired.
// Where an automation alert's "Open workflow" / "Open rule" click goes (W-64).
// WorkflowRuleService stamps ruleId = "WORKFLOW_" + workflowId on its
// notifications, so the workflow is recoverable from the alert itself; a
// WORKFLOW_UNCONFIRMED_{executionId} alert is a failed command
// confirmation, not a workflow you can edit, so it gets the device link
// only. Anything else is a built-in AutomationRuleService rule, listed
// read-only under Backend Rules.
export function alertRulesTarget(ruleId) {
  if (typeof ruleId !== "string" || !ruleId) return null;
  if (ruleId.startsWith("WORKFLOW_UNCONFIRMED_")) return null;
  if (ruleId.startsWith("WORKFLOW_")) return { kind: "workflow", id: ruleId.slice("WORKFLOW_".length) };
  return { kind: "rule", id: ruleId };
}

function statusCheckSeverity(severity) {
  const normalized = typeof severity === "string" ? severity.toUpperCase() : "";
  return ["INFO", "WARN", "CRITICAL"].includes(normalized) ? normalized : "CRITICAL";
}

function normalizeDeviceAlert(alert) {
  return {
    ownerApiBase: alertOwner(alert),
    kind: "device", id: alert.alertId, alertKey: alert.alertId, severity: statusCheckSeverity(alert.severity),
    groupKey: `device|${alert.location}|${alert.condition}|${alert.title}`,
    title: alert.title, detail: alert.detail, sourceDeviceId: alert.sourceDeviceId,
    location: alert.location, condition: (alert.condition || "").replaceAll("_", " ").toLowerCase(),
    meta: `${alert.location} · ${(alert.condition || "").replaceAll("_", " ").toLowerCase()}`,
    timestamp: alert.evidenceAt, raw: alert,
  };
}

export function automationAlertKey(alert) {
  const ruleId = typeof alert?.payload?.ruleId === "string" ? alert.payload.ruleId : "undefined";
  return `automation:${ruleId}:${alert?.sourceDeviceId || "none"}`;
}

function normalizeAutomationAlert(alert) {
  const { see, think } = alert.payload || {};
  const ruleId = typeof alert.payload?.ruleId === "string" ? alert.payload.ruleId : undefined;
  const alertKey = automationAlertKey(alert);
  return {
    ownerApiBase: alertOwner(alert),
    kind: "automation", id: alert.eventId, alertKey, groupKey: alertKey,
    severity: statusCheckSeverity(alert.severity),
    title: see || humanizeRuleId(ruleId), detail: think || "",
    sourceDeviceId: alert.sourceDeviceId,
    // Bare rule category now -- the row's own timestamp element (see
    // formatAlertTimestamp) carries date+time uniformly for every item,
    // device- or automation-sourced, so it doesn't need to be baked in here.
    meta: humanizeRuleId(ruleId),
    timestamp: alert.timestamp, raw: alert,
  };
}

// 2026-09-19 (user directive): "show dtm for each entry -- since historic
// context is the purpose of showing these entries, we need that." Full
// date+time (not just time-of-day) since a status check can be from
// yesterday or last week, not just earlier today -- a bare "3:45 PM" would
// be ambiguous about which day.
function formatAlertTimestamp(ts, withSeconds = false) {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString([], {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
  });
}

// 2026-09-18: shared by AlertControls (the nav banner) and StatusChecksCard
// (the full list) so they can never independently disagree about the total
// again -- that exact drift (banner counting device alerts only, the merged
// box counting device+automation) was the user's own next report after the
// original merge shipped. One function, one truth; both consumers just
// render a different amount of the same array.
//
// Check cached acknowledgment expiry as well as the server-owned severity floor.
// Ownership follows the serving endpoint, independently of physical location.
export function mergeStatusCheckItems(activeAlerts, activeLocation, automationAlerts, acknowledgments = []) {
  activeAlerts = (activeAlerts || []).filter(Boolean);
  automationAlerts = (automationAlerts || []).filter(Boolean);
  acknowledgments = (acknowledgments || []).filter(Boolean);
  const visibleDeviceAlerts = activeLocation === "both"
    ? activeAlerts
    : activeAlerts.filter(alert => alert.location === activeLocation);
  const ackByKey = new Map(acknowledgments.map(a => [alertIdentity(a), a]));
  // Repeat the server floor against fresh alerts even if acknowledgment polling lags.
  // Legacy/unknown or WARN acknowledgments never authorize hiding CRITICAL.
  const isSuppressed = item => {
    const ack = ackByKey.get(alertIdentity(item));
    if (!ack) return false;
    if (ack.mode === "SNOOZED" && !(Date.parse(ack.snoozedUntil) > Date.now())) return false;
    if (ack.mode !== "SNOOZED" && ack.mode !== "IGNORED") return false;
    if ((item.severity || "").toUpperCase() !== "CRITICAL") return true;
    const start = Date.parse(ack.acknowledgedAt);
    const until = Date.parse(ack.snoozedUntil);
    const now = Date.now();
    return ack.mode === "SNOOZED" && typeof ack.acknowledgedSeverity === "string" && ack.acknowledgedSeverity.toUpperCase() === "CRITICAL"
      && Number.isFinite(start) && Number.isFinite(until) && start <= now
      && until > now && until > start && until - start <= 60 * 60 * 1000;
  };
  const members = [
    ...visibleDeviceAlerts.map(normalizeDeviceAlert),
    ...automationAlerts.map(normalizeAutomationAlert),
  ].filter(item => !isSuppressed(item));

  // 2026-09-19 (user report, annotated screenshot): the same alert showed
  // up as separate rows -- "an alert for ____ condition" can't be occurring
  // multiple times at once, so one condition is one row and its repeats are
  // history, not more rows. Two real sources of repeats: several events
  // for the same automation rule+device (the event log keeps every firing),
  // and several device records that read as the same thing (same name,
  // location and condition -- e.g. one physical device discovered by both
  // Zigbee2MQTT and Home Assistant). The most recent member represents the
  // group; every member's timestamp is kept (deduped to the exact instant)
  // so "See more" can show when it has appeared, and every member's
  // alertKey is kept so ignoring/snoozing the row suppresses all of them
  // rather than leaving a twin behind to reappear as a "new" alert.
  const byGroup = new Map();
  for (const item of members) {
    const groupKey = JSON.stringify([alertOwner(item), item.groupKey]);
    if (!byGroup.has(groupKey)) byGroup.set(groupKey, []);
    byGroup.get(groupKey).push(item);
  }
  const grouped = [...byGroup.entries()].map(([groupKey, group]) => {
    const newestFirst = [...group].sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
    const seen = new Set();
    const occurrences = [];
    for (const member of newestFirst) {
      const ms = new Date(member.timestamp).getTime();
      if (Number.isNaN(ms) || seen.has(ms)) continue;
      seen.add(ms);
      occurrences.push(member.timestamp);
    }
    return {
      ...newestFirst[0],
      // Recency chooses detail, not the safety level of the remaining group.
      severity: group.some(member => (member.severity || "").toUpperCase() === "CRITICAL")
        ? "CRITICAL" : group.some(member => (member.severity || "").toUpperCase() === "WARN")
          ? "WARN" : newestFirst[0].severity,
      id: groupKey,
      alertKeys: [...new Set(group.map(member => member.alertKey))],
      occurrences,
    };
  });

  return grouped.sort((a, b) => {
    const aCritical = (a.severity || "").toLowerCase() === "critical";
    const bCritical = (b.severity || "").toLowerCase() === "critical";
    if (aCritical !== bCritical) return aCritical ? -1 : 1;
    return new Date(b.timestamp || 0) - new Date(a.timestamp || 0);
  });
}

// CRITICAL conditions can only be snoozed, and only for the shortest window
// -- see mergeStatusCheckItems' isSuppressed for why.
export const CRITICAL_SNOOZE_DURATIONS = SNOOZE_DURATIONS.slice(0, 1);

// 2026-10-12: Ignore/Snooze used to be one-way from this UI -- a silenced
// item simply vanished, with no way to see or undo it (the DELETE endpoint
// existed, nothing called it). Returns one entry per acknowledgment that is
// currently hiding something, so the card can list them with a Restore
// button. Titles are looked up across BOTH locations (the visible list is
// location-scoped, a silenced entry for the other location should still be
// recognizable); an entry whose condition has since cleared falls back to
// its key and is flagged not active -- still listed, because an IGNORED row
// outlives the condition it was made for and would silently pre-suppress
// that alert's next occurrence if there were no way to find and clear it.
export function silencedStatusChecks(activeAlerts, automationAlerts, acknowledgments = []) {
  acknowledgments = (acknowledgments || []).filter(Boolean);
  if (acknowledgments.length === 0) return [];
  const titleByKey = new Map();
  mergeStatusCheckItems(activeAlerts, "both", automationAlerts, []).forEach(item =>
    item.alertKeys.forEach(key => titleByKey.set(alertIdentity({ ...item, alertKey: key }), item.title)));
  const stillVisible = new Set();
  mergeStatusCheckItems(activeAlerts, "both", automationAlerts, acknowledgments).forEach(item =>
    item.alertKeys.forEach(key => stillVisible.add(alertIdentity({ ...item, alertKey: key }))));
  return acknowledgments
    .filter(ack => (ack.mode !== "SNOOZED" || Date.parse(ack.snoozedUntil) > Date.now()) && !stillVisible.has(alertIdentity(ack)))
    .map(ack => ({
      alertKey: ack.alertKey,
      ownerApiBase: alertOwner(ack),
      mode: ack.mode,
      snoozedUntil: ack.snoozedUntil,
      title: titleByKey.get(alertIdentity(ack)) || ack.alertKey,
      active: titleByKey.has(alertIdentity(ack)),
    }));
}

// 2026-09-18 (user report, annotated screenshot): "Current conditions" and
// "Automation alerts" were two separately-fetched, separately-styled boxes
// stacked in the same column -- confusing given "Current conditions" isn't
// conditions in any general sense, it's device health/check-in alerts
// (ActiveAlertService.java: MISSED_CHECKIN/DEVICE_ALARM only), and an
// automation-engine decision is arguably a "condition" too. Merged into one
// box, one header, one collapse toggle, one sorted list -- every row uses
// the same compact layout (icon, clamped title+meta, clamped detail, See
// more/Open device) device-condition rows already had, and every row --
// automation-sourced or device-sourced -- gets the same expand-to-See/
// Think/Act affordance (deviceConditionSteps above is the synthesized
// counterpart for rows that never had a native see/think/act payload).
// Renamed "Current conditions" -> "Status Checks" to match what the box
// actually is now that it covers both sources.
// ─── Trim old backups (W-62) ────────────────────────────────────────────────
// Nate, 2026-10-13: the disk alert's Act step took him to Device Manager, which
// is no use for a full disk. Act now offers this: one slider for how many of the
// newest nightly copies to keep in each backup folder ("cut it down from total
// or turn it up to remove more"), what that frees, what the disk would be
// afterwards, and Go. The hub cannot delete host files, so Go asks the host's
// trim service through the backend (StorageTrimService) and then waits for the
// host to report back; it never claims the space is freed until the host says so.
export function formatTrimBytes(bytes) {
  if (bytes == null || bytes < 0) return "unknown";
  const gb = bytes / (1024 ** 3);
  if (gb >= 100) return `${Math.round(gb)} GB`;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 ** 2);
  return mb >= 1 ? `${Math.round(mb)} MB` : "under 1 MB";
}

export function trimTargetLabel(id) {
  const name = String(id).replace(/^backups-/, "");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

// Pure: what keeping the newest `keepN` copies of every folder would remove.
// Snapshots are dated folders named YYYY-MM-DD, so name order is age order.
export function trimPreview(targets, keepN, disk) {
  const rows = (targets || []).map(t => {
    const snaps = [...(t.snapshots || [])].sort((a, b) => (a.name < b.name ? -1 : 1));
    const keep = Math.min(Math.max(1, keepN), snaps.length);
    const removed = snaps.slice(0, snaps.length - keep);
    const unknown = removed.some(s => s.bytes == null || s.bytes < 0);
    return {
      id: t.id, label: trimTargetLabel(t.id), count: snaps.length, keep, remove: removed.length,
      bytes: unknown ? null : removed.reduce((n, s) => n + s.bytes, 0), unknown,
    };
  });
  const removeCount = rows.reduce((n, r) => n + r.remove, 0);
  const unknown = rows.some(r => r.unknown);
  const totalBytes = unknown ? null : rows.reduce((n, r) => n + (r.bytes || 0), 0);
  let after = null;
  if (disk && totalBytes != null && disk.totalGb > 0) {
    const freedGb = totalBytes / (1024 ** 3);
    const freeGb = Math.min(disk.totalGb, disk.freeGb + freedGb);
    after = { freeGb, usedPercent: Math.round(((disk.totalGb - freeGb) / disk.totalGb) * 100) };
  }
  return { rows, removeCount, unknown, totalBytes, after };
}

// "I need N GB for a big job": the most copies we can keep and still free at least `wantGb`.
// Returns { keepN, achievable, maxFreeGb }; keepN is null when sizes are not measured yet.
// Polled lists (devices every 15 s, workflows every 30 s) used to replace their state with a freshly parsed array on every poll,
// even when nothing had changed, so React re-rendered every card each time and cards visibly shifted and resized on phones and
// tablets (Nate, 2026-11-16). Keep the previous reference when the new payload is structurally identical; React then skips the render.
export function keepIfSame(prev, next) {
  try { return JSON.stringify(prev) === JSON.stringify(next) ? prev : next; } catch { return next; }
}

// Device polls change only `lastSeen` on most polls (a Home Assistant row's lastSeen is the poll time), and a new
// array re-renders and re-lays-out every tile on the page. Treat two lists as the same when nothing but `lastSeen`
// moved by less than `slackMs`; a real reading or state change, or a lastSeen gap of 5 minutes or more, still replaces it.
export function keepIfSameDevices(prev, next, slackMs = 5 * 60 * 1000) {
  try {
    if (!Array.isArray(prev) || !Array.isArray(next) || prev.length !== next.length) return next;
    for (let i = 0; i < next.length; i++) {
      const a = prev[i], b = next[i];
      if (a === b) continue;
      const { lastSeen: la, ...ra } = a || {};
      const { lastSeen: lb, ...rb } = b || {};
      if (JSON.stringify(ra) !== JSON.stringify(rb)) return next;
      if (la !== lb) {
        const ta = Date.parse(la), tb = Date.parse(lb);
        if (!Number.isFinite(ta) || !Number.isFinite(tb) || Math.abs(tb - ta) >= slackMs) return next;
      }
    }
    return prev;
  } catch { return next; }
}

export function keepForFreeing(targets, wantGb) {
  const max = Math.max(1, ...(targets || []).map(t => (t.snapshots || []).length));
  const freedGbAt = (n) => {
    const p = trimPreview(targets, n, null);
    return p.totalBytes == null ? null : p.totalBytes / (1024 ** 3);
  };
  const atMinimum = freedGbAt(1);
  if (atMinimum == null) return { keepN: null, achievable: false, maxFreeGb: null };
  if (atMinimum < wantGb) return { keepN: 1, achievable: false, maxFreeGb: atMinimum };
  for (let n = max; n >= 1; n--) {
    if (freedGbAt(n) >= wantGb) return { keepN: n, achievable: true, maxFreeGb: atMinimum };
  }
  return { keepN: 1, achievable: true, maxFreeGb: atMinimum };
}

// Same commands as docs/STORAGE_ARCHITECTURE.md "Trim control"; the backend sends them too (installCommands),
// this copy is only the fallback if an older backend does not.
const TRIM_INSTALL_COMMANDS = [
  "git -C ~/repos/FaceoftheCabin pull --ff-only origin main && cd ~/repos/FaceoftheCabin",
  "sudo install -m 0755 scripts/host/cabin-storage-prune /usr/local/bin/cabin-storage-prune",
  "sudo install -m 0755 scripts/host/cabin-storage-trim-agent /usr/local/bin/cabin-storage-trim-agent",
  "sudo install -m 0644 scripts/host/cabin-storage-trim-agent.service /etc/systemd/system/cabin-storage-trim-agent.service",
  "sudo systemctl daemon-reload && sudo systemctl enable --now cabin-storage-trim-agent",
].join("\n");

// quietWhenForbidden: the Monitoring page shows this to every signed-in user; anyone who is not an
// administrator should see nothing rather than an error about a control they were never meant to have.
export function StorageTrimWidget({ apiBase, authedFetch = fetch, pollMs = 5000, quietWhenForbidden = false }) {
  const [copied, setCopied] = useState(false);
  const [view, setView] = useState(null);
  const [problem, setProblem] = useState(null);
  const [keepN, setKeepN] = useState(null);
  const [waitingFor, setWaitingFor] = useState(null); // requestId we are waiting on
  const [sending, setSending] = useState(false);
  const [wantGb, setWantGb] = useState("");
  const [wantNote, setWantNote] = useState(null);
  const url = `${apiBase}/api/system/storage/trim`;

  const load = useCallback(async () => {
    try {
      const r = await authedFetch(url);
      if (r.status === 401) { setProblem("Sign in to trim storage."); return null; }
      if (r.status === 403) { setProblem("Only an administrator can trim storage."); return null; }
      if (!r.ok) { setProblem("The hub could not read the trim plan."); return null; }
      const v = await r.json();
      setProblem(null);
      setView(v);
      return v;
    } catch {
      setProblem("The hub could not be reached.");
      return null;
    }
  }, [authedFetch, url]);

  useEffect(() => { load(); }, [load]);

  // Default the slider to the configured keep, once the plan is known.
  useEffect(() => {
    if (keepN != null || !view?.targets?.length) return;
    const configured = view.targets[0].keep || 3;
    const max = Math.max(...view.targets.map(t => t.count));
    // Functional update: a value the user already chose in the same tick as the first load must not be overwritten by the default.
    setKeepN((current) => current ?? Math.min(Math.max(1, configured), max));
  }, [view, keepN]);

  // After Go, wait for the host to report this request's result.
  useEffect(() => {
    if (!waitingFor) return undefined;
    const id = setInterval(async () => {
      const v = await load();
      if (v?.lastResult?.requestId === waitingFor && !v.pending) setWaitingFor(null);
    }, pollMs);
    return () => clearInterval(id);
  }, [waitingFor, load, pollMs]);

  if (problem && !view) return quietWhenForbidden && /administrator|Sign in/.test(problem) ? null : <p className="trim-note" role="status">{problem}</p>;
  if (!view) return <p className="trim-note" role="status">Loading the trim plan…</p>;
  if (!view.installed) {
    const cmds = view.installCommands || TRIM_INSTALL_COMMANDS;
    const copy = async () => {
      try { await navigator.clipboard.writeText(cmds); setCopied(true); } catch { setCopied(false); setProblem("Copy was blocked by the browser; select the commands and copy them by hand."); }
    };
    return (
      <div className="trim-widget">
        <strong>Automatic backup trim is not running</strong>
        {view.disk && <p className="trim-note">Disk now: {view.disk.usedPercent}% full, {Math.round(view.disk.freeGb)} GB free of {Math.round(view.disk.totalGb)} GB.</p>}
        <p className="trim-note" role="status">{view.message}</p>
        <p className="trim-note">To turn it on, the owner runs these on the M920q once (sudo needs the host password, so an agent cannot do it). The Trim control and automatic trimming then work without further steps:</p>
        <pre className="trim-commands" aria-label="Install commands for the host trim service">{cmds}</pre>
        <button type="button" className="trim-copy" onClick={copy}>{copied ? "Copied" : "Copy commands"}</button>
        {problem && <p className="trim-error" role="alert">{problem}</p>}
      </div>
    );
  }
  if (!view.targets?.length) return <p className="trim-note" role="status">No dated backup folders to trim.</p>;

  const max = Math.max(...view.targets.map(t => t.count));
  const n = keepN ?? Math.min(3, max);
  const preview = trimPreview(view.targets, n, view.disk);
  const busy = sending || !!waitingFor || view.pending;
  const disk = view.disk;
  const result = view.lastResult;

  const go = async () => {
    setSending(true);
    setProblem(null);
    try {
      const keep = {};
      preview.rows.forEach(r => { keep[r.id] = r.keep; });
      const r = await authedFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keep }) });
      const body = await r.json().catch(() => ({}));
      if (r.status === 202) { setWaitingFor(body.requestId); load(); }
      else setProblem(body.error || `The hub refused the request (${r.status}).`);
    } catch {
      setProblem("The hub could not be reached.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="trim-widget">
      <strong>Trim old backups</strong>
      {disk && <p className="trim-note">Disk now: {disk.usedPercent}% full, {Math.round(disk.freeGb)} GB free of {Math.round(disk.totalGb)} GB.</p>}
      {view.auto && (view.auto.enabled
        ? <p className="trim-note">Automatic trim is on: at {view.auto.aboveFull}% full the oldest backup copies are removed until the disk is back to {view.auto.downTo}%, never leaving fewer than {view.auto.floorKeep} per folder. You are told each time.</p>
        : <p className="trim-note">Automatic trim is turned off on the host (TRIM_AUTO=0), so nothing trims on its own. Use the control below.</p>)}
      {view.autoTrim === "stale" && <p className="trim-error">The host trim service has stopped updating its plan, so automatic trim may not be running.</p>}
      {view.autoTrim === "stuck" && <p className="trim-error">The last automatic trim could not get the disk under its line. Trim more by hand below.</p>}
      {view.stale && <p className="trim-note">This plan is more than 12 hours old, so recent folders may be missing from it.</p>}
      {!view.sizesMeasured && <p className="trim-note">The host is still measuring folder sizes (the first pass takes several minutes). You can trim now; the amount freed shows when it finishes.</p>}

      <label className="trim-slider">
        <span>Keep the newest <strong>{n}</strong> nightly cop{n === 1 ? "y" : "ies"} of each folder</span>
        <input type="range" min="1" max={max} step="1" value={n} disabled={busy}
               aria-label="Number of newest copies to keep in each folder"
               onChange={e => setKeepN(Number(e.target.value))} />
        <span className="trim-slider-ends"><span>Trim more</span><span>Trim less</span></span>
      </label>

      <div className="trim-want">
        <label>Need room for a big job? Free up at least{" "}
          <input type="number" min="1" inputMode="numeric" value={wantGb} disabled={busy} aria-label="Gigabytes to free"
                 onChange={e => setWantGb(e.target.value)} /> GB
        </label>
        <button type="button" disabled={busy || !(Number(wantGb) > 0)} onClick={() => {
          const r = keepForFreeing(view.targets, Number(wantGb));
          if (r.keepN == null) { setWantNote("Sizes are not measured yet, so the slider cannot be set from a target."); return; }
          setKeepN(r.keepN);
          setWantNote(r.achievable ? null
            : `Even keeping 1 copy of each folder frees only ${Math.round(r.maxFreeGb)} GB. For more, shorten recorded-video retention in Frigate or remove the one-off system copy.`);
        }}>Set the slider</button>
        {wantNote && <p className="trim-note" role="status">{wantNote}</p>}
      </div>

      <ul className="trim-rows">
        {preview.rows.map(r => (
          <li key={r.id}>
            <span className="trim-row-name">{r.label}</span>
            <span>keep {r.keep} of {r.count}{r.remove > 0 ? `, remove ${r.remove}` : ""}</span>
            <span className="trim-row-size">{r.remove > 0 ? formatTrimBytes(r.bytes) : "nothing"}</span>
          </li>
        ))}
      </ul>

      <p className="trim-summary" aria-live="polite">
        {preview.removeCount === 0
          ? "Nothing to remove at this setting. Slide toward Trim more."
          : preview.totalBytes == null
            ? `Removes ${preview.removeCount} older copies. The amount freed is not measured yet.`
            : `Frees about ${formatTrimBytes(preview.totalBytes)}.${preview.after ? ` The disk would be about ${preview.after.usedPercent}% full (${Math.round(preview.after.freeGb)} GB free).` : ""}`}
      </p>

      <button type="button" className="trim-go" onClick={go} disabled={busy || preview.removeCount === 0}>
        {sending ? "Sending…" : waitingFor || view.pending ? "Trimming on the host…" : "Go"}
      </button>
      <p className="trim-note">Go permanently deletes the older backup copies, oldest first. The newest copy of each folder is never removed. Telemetry is never touched.</p>
      {problem && <p className="trim-error" role="alert">{problem}</p>}
      {result && !waitingFor && !view.pending && (
        <p className={result.ok ? "trim-note" : "trim-error"} role="status">
          {result.ok
            ? `Last trim${result.auto ? " (automatic)" : ""}: removed ${result.removed} ${result.removed === 1 ? "copy" : "copies"}, freed ${formatTrimBytes(result.freedBytes)}.${result.reachedTarget === false ? " The disk is still above its line and every folder is at its minimum." : ""}`
            : `Last trim${result.auto ? " (automatic)" : ""} did not finish: ${result.output || "no detail"}`}
        </p>
      )}
    </div>
  );
}

function StatusChecksCard({ auth }) {
  const {
    activeAlerts = [], activeAlertLocations = [], activeLocation = "cabin",
    automationAlerts = [], automationAlertsLoading = false, automationAlertsUnavailable = false, alertAcknowledgments = [],
    refreshAlertAcknowledgments, setActivePanel, setPendingDeviceFocus, setPendingRulesFocus,
  } = useApp();
  const { isCollapsed, toggle } = useCollapsedSections("collapsed.statusChecks");
  // 2026-09-19 (user directive): "only one expansion path can be open in
  // the box" -- a single id, not a Set, so opening one entry's See more
  // always closes whichever other one was open, instead of letting the
  // box grow an arbitrary number of simultaneously-expanded rows.
  const [expandedId, setExpandedId] = useState(null);
  const [snoozeOpenFor, setSnoozeOpenFor] = useState(null);
  const [ackError, setAckError] = useState(null);
  const [showSilenced, setShowSilenced] = useState(false);
  const containerRef = useRef(null);
  const toggleExpanded = (id) => {
    setExpandedId(prev => (prev === id ? null : id));
    setSnoozeOpenFor(null);
  };
  // 2026-09-19 (user directive): clicking anywhere outside the box while a
  // drill-down is open retracts it back to the plain list -- "the original
  // context of the alerting context/menu box" -- rather than leaving a
  // stale expanded row behind once attention has moved elsewhere. Only
  // attached while something is actually open.
  useEffect(() => {
    if (expandedId === null) return;
    const handleClickOutside = (event) => {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setExpandedId(null);
        setSnoozeOpenFor(null);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [expandedId]);
  const openDevice = (deviceId) => {
    setPendingDeviceFocus?.(deviceId);
    setActivePanel("DEVICE_MANAGER");
  };
  const openRules = (target) => {
    setPendingRulesFocus?.(target);
    setActivePanel("RULES_ENGINE");
  };
  const doFetch = auth?.authedFetch || fetch;
  const ignoreAlert = async (alertKeys, ownerApiBase) => {
    setAckError(null);
    try {
      await Promise.all(alertKeys.map(key => acknowledgeAlert(doFetch, key, "IGNORED", null, null, ownerApiBase)));
      refreshAlertAcknowledgments?.();
    } catch (e) { setAckError(e.message); }
  };
  const snoozeAlert = async (alertKeys, ms, severity, ownerApiBase) => {
    setAckError(null);
    setSnoozeOpenFor(null);
    try {
      const snoozedUntil = new Date(Date.now() + ms).toISOString();
      await Promise.all(alertKeys.map(key => acknowledgeAlert(doFetch, key, "SNOOZED", snoozedUntil, severity, ownerApiBase)));
      refreshAlertAcknowledgments?.();
    } catch (e) { setAckError(e.message); }
  };
  const restoreAlert = async (alertKey, ownerApiBase) => {
    setAckError(null);
    try {
      await clearAlertAcknowledgment(doFetch, alertKey, ownerApiBase);
      refreshAlertAcknowledgments?.();
    } catch (e) { setAckError(e.message); }
  };
  const silenced = silencedStatusChecks(activeAlerts, automationAlerts, alertAcknowledgments);
  const silencedList = silenced.length > 0 && (
    <div className="active-condition-silenced">
      <button type="button" className="active-condition-link" aria-expanded={showSilenced}
        onClick={() => setShowSilenced(v => !v)}>
        {silenced.length} silenced {showSilenced ? <ChevronUp size={11}/> : <ChevronDown size={11}/>}
      </button>
      {showSilenced && (
        <ul>
          {silenced.map(entry => (
            <li key={alertIdentity(entry)}>
              <span className="active-condition-silenced-title">{entry.title}</span>
              <span className="meta-chip">
                {entry.mode === "SNOOZED" ? `Snoozed until ${formatAlertTimestamp(entry.snoozedUntil)}` : "Ignored"}
              </span>
              {!entry.active && <span className="config-hint">not currently active</span>}
              <button type="button" className="active-condition-link" onClick={() => restoreAlert(entry.alertKey, entry.ownerApiBase)}>
                Restore
              </button>
            </li>
          ))}
        </ul>
      )}
      {ackError && expandedId === null && <p className="action-result action-error">{ackError}</p>}
    </div>
  );

  const locationAvailable = activeLocation === "both"
    ? activeAlertLocations.length > 0
    : activeAlertLocations.includes(activeLocation);

  const visibleDeviceAlerts = activeLocation === "both"
    ? activeAlerts
    : activeAlerts.filter(alert => alert.location === activeLocation);

  // Device alerts arrive synchronously via context; automation alerts are
  // a separate, slower fetch (lifted to root App(), see useAutomationAlerts'
  // own comment). Don't let a slow/pending automation fetch hide device
  // alerts that are already known -- only hold off rendering when there's
  // nothing to show yet AND at least one source hasn't settled (so an
  // empty state doesn't flash before the other resolves).
  const nothingYet = visibleDeviceAlerts.length === 0 && automationAlerts.length === 0;
  if (nothingYet && silenced.length === 0 && (!locationAvailable || automationAlertsLoading) && !automationAlertsUnavailable) return null;

  const items = mergeStatusCheckItems(activeAlerts, activeLocation, automationAlerts, alertAcknowledgments);

  if (items.length === 0 && automationAlertsUnavailable) {
    return <div className="active-conditions" role="status">
      <p>Automation alert status unavailable — current conditions could not be checked.</p>
      {silencedList}
    </div>;
  }

  if (items.length === 0) {
    return (
      <div className="active-conditions active-conditions-none">
        <p className="config-desc">
          {silenced.length > 0
            ? `No status checks need attention — ${silenced.length} silenced by you, restore below.`
            : "No status checks need attention — built-in safety rules are watching."}
        </p>
        {silencedList}
      </div>
    );
  }

  const hasCritical = items.some(item => (item.severity || "").toLowerCase() === "critical");
  const open = hasCritical || !isCollapsed("main");

  return (
    <section className="active-conditions" aria-label="Status checks — device health and automation alerts" ref={containerRef}>
      <div className="active-conditions-header">
        <strong>Status Checks</strong>
        <span className="section-header-actions">
          <span className="section-count-badge">{items.length}</span>
          <button type="button" className="section-caret"
            disabled={hasCritical}
            onClick={() => toggle("main")}
            aria-expanded={open}
            aria-label={hasCritical ? "A critical condition is active and can't be collapsed"
              : (open ? "Collapse status checks" : "Expand status checks")}
            title={hasCritical ? "Can't collapse — a critical condition needs attention" : undefined}>
            {open ? <ChevronUp size={14}/> : <ChevronDown size={14}/>}
          </button>
        </span>
      </div>
      {automationAlertsUnavailable && <p role="status">Automation alert updates unavailable — showing last known conditions.</p>}
      {open && (
      <div className="active-conditions-list">
        <ExpandableList items={items} keyOf={item => item.id} noun="checks"
          isPinned={item => (item.severity || "").toLowerCase() === "critical" || expandedId === item.id}
          renderItem={item => {
          const expanded = expandedId === item.id;
          const steps = item.kind === "automation" ? automationAlertSteps(item.raw) : deviceConditionSteps(item);
          return (
            <div className={`active-condition active-condition-${(item.severity || "warn").toLowerCase()}`} key={item.id}>
              <AlertTriangle size={13} />
              <div className="active-condition-body">
                <div className="active-condition-title-row">
                  <strong className={expanded ? "" : "active-condition-clamp"}>{item.title}</strong>
                  {item.meta.split(" · ").filter(Boolean).map(part => <span key={part} className="meta-chip">{part}</span>)}
                  <span className="active-condition-timestamp">{formatAlertTimestamp(item.timestamp)}</span>
                </div>
                <p className={expanded ? "" : "active-condition-clamp"}>{item.detail}</p>
                {/* 2026-09-18 (user directive): "Open device" no longer sits
                    next to See more at the collapsed level -- a person
                    should always go through See more (the real See/Think/
                    Act detail) before a further, deliberate choice to leave
                    the alert and drill into device config. Collapsed-row
                    actions are alert-scoped only; device-scoped actions
                    live inside the expanded detail below. */}
                <div className="active-condition-actions">
                  <button type="button" className="active-condition-link" onClick={() => toggleExpanded(item.id)}>
                    {expanded ? "See less" : "See more"}
                  </button>
                </div>
                {expanded && (
                  <>
                    <div className="automation-alert-flow active-condition-flow">
                      {steps.map((step, i) => (
                        <React.Fragment key={step.label}>
                          {i > 0 && <span className="automation-alert-flow-arrow">→</span>}
                          <div className="automation-alert-flow-step">
                            <span className="automation-alert-flow-num">{String(i + 1).padStart(2, "0")} · {step.label}</span>
                            <strong>{step.headline}</strong>
                            {step.detail && <span className="config-hint">{step.detail}</span>}
                          </div>
                        </React.Fragment>
                      ))}
                    </div>
                    {/* 2026-09-19: repeats of this same alert are history here,
                        never more rows in the list. Only shown when there is
                        actually more than one distinct occurrence to show. */}
                    {item.occurrences.length > 1 && (
                      <div className="active-condition-history">
                        <span className="active-condition-history-label">Seen {item.occurrences.length} times</span>
                        <ul>
                          {item.occurrences.map(ts => <li key={ts}>{formatAlertTimestamp(ts, true)}</li>)}
                        </ul>
                      </div>
                    )}
                    {/* 2026-09-18 (user directive): the user should be able
                        to change the alert's own state -- ignore it, or ask
                        to be reminded after a chosen window -- without
                        touching the device at all. These are alert-lifecycle
                        actions (POST /api/alerts/acknowledgments); Open
                        device below is a separate, deliberate escalation,
                        not a peer of these. */}
                    <div className="active-condition-actions active-condition-actions-expanded active-condition-ack-actions">
                      {/* No open-ended Ignore for CRITICAL (safety floor, see
                          mergeStatusCheckItems) -- only a short snooze. */}
                      {(item.severity || "").toLowerCase() !== "critical" && (
                        <button type="button" className="active-condition-link" onClick={() => ignoreAlert(item.alertKeys, item.ownerApiBase)}>
                          Ignore for now
                        </button>
                      )}
                      <span className="active-condition-snooze">
                        <button type="button" className="active-condition-link"
                          onClick={() => setSnoozeOpenFor(snoozeOpenFor === item.id ? null : item.id)}>
                          Remind me in <ChevronDown size={11}/>
                        </button>
                        {snoozeOpenFor === item.id && (
                          <div className="active-condition-snooze-menu">
                            {((item.severity || "").toLowerCase() === "critical" ? CRITICAL_SNOOZE_DURATIONS : SNOOZE_DURATIONS).map(d => (
                              <button key={d.label} type="button" className="active-condition-snooze-option"
                                onClick={() => snoozeAlert(item.alertKeys, d.ms, item.severity, item.ownerApiBase)}>
                                {d.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </span>
                    </div>
                    {ackError && <p className="action-result action-error">{ackError}</p>}
                    {/* W-62: a full-disk alert's Act is the Trim control, not a device. */}
                    {item.kind === "automation" && item.sourceDeviceId === STORAGE_HDD_SOURCE ? (
                      <StorageTrimWidget apiBase={LOCATIONS.cabin.apiBase} authedFetch={doFetch} />
                    ) : (item.sourceDeviceId || (item.kind === "automation" && alertRulesTarget(item.raw?.payload?.ruleId))) && (
                      <div className="active-condition-actions active-condition-actions-expanded">
                        {item.sourceDeviceId && (
                          <button type="button" className="active-condition-link" onClick={() => openDevice(item.sourceDeviceId)}>
                            Open device <ChevronRight size={11}/>
                          </button>
                        )}
                        {item.kind === "automation" && (() => {
                          const target = alertRulesTarget(item.raw?.payload?.ruleId);
                          return target && (
                            <button type="button" className="active-condition-link" onClick={() => openRules(target)}>
                              {target.kind === "workflow" ? "Open workflow" : "Open rule"} <ChevronRight size={11}/>
                            </button>
                          );
                        })()}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        }} />
      </div>
      )}
      {silencedList}
    </section>
  );
}

// 2026-09-18: no longer rendered in RulesPanel (see RULES_PANEL_BOXES'
// own comment) -- kept defined, not deleted, since that removal is
// flagged for confirmation rather than decided unilaterally.
function KafkaStatus({ location }) {
  const loc = location === "both" ? "cabin + home" : (location || "cabin");
  const prefix = location === "home" ? "home" : "cabin";
  return (
    <div className="sidebar-card">
      <strong>Kafka Topics — {loc}</strong>
      <div className="kafka-topics">
        {[`${prefix}.events.raw`, `${prefix}.events.alerts`, `${prefix}.events.motion`].map(t => (
          <div key={t} className="kafka-topic">
            <span className="topic-dot">●</span>{t}
          </div>
        ))}
      </div>
      <p className="config-hint">Node-RED consumes {prefix}.events.raw. Broker: localhost:9092.</p>
    </div>
  );
}

// The real, persisted trigger->action rules engine (WorkflowRuleService,
// GET /api/rules/workflows) had zero frontend surface anywhere before
// 2026-08-18 -- BuiltinRules below shows AutomationRuleService's older,
// separate, hardcoded-in-Java rule catalog, not this one. Was read-only
// ("creating and editing a workflow is a real form-design task of its own,
// tracked separately" per that commit's own comment) until this change
// (2026-08-20) added WorkflowCreateForm below plus per-row activate/
// deactivate/delete, reusing CameraNotifyToggle's already-proven
// create-then-activate / delete API sequence rather than inventing a new
// one. See workflowsForDevice for how a device row's own badge
// (DmDeviceRow) cross-references this same data.
//
// The trigger/action option lists used to be hardcoded here to exactly
// what WorkflowRuleService interprets -- replaced 2026-08-21 with a real
// fetch from GET /api/rules/vocabulary/triggers|actions (RulesController),
// backed by JdbcWorkflowVocabularyStore's seeded rows (the exact same set
// this file used to hardcode) plus candidate entries merged in live from
// docs/ontology.yaml (OntologyLookupService). The user's own ask: this
// should "trace back to the ontology from a DB table owned by the
// system," not a JS constant with no connection to either.
//
// supported:false (candidate) entries are still rendered, deliberately --
// as disabled options with an explanatory suffix, not hidden -- so a
// person can see what's designed but not yet buildable (the hardware
// backlog: entry light, deterrent plug, RF tripwire, spare siren, water
// heater) instead of the option silently not existing. Never selectable,
// so the "narrower-but-genuinely-functional over broader-but-fake"
// guarantee this form always had is unchanged.
function useWorkflowVocabulary(apiBase) {
  const [triggers, setTriggers] = useState([]);
  const [actions, setActions] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      fetch(`${apiBase}/api/rules/vocabulary/triggers`).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${apiBase}/api/rules/vocabulary/actions`).then(r => r.ok ? r.json() : []).catch(() => []),
    ]).then(([t, a]) => {
      if (cancelled) return;
      setTriggers(Array.isArray(t) ? t : []);
      setActions(Array.isArray(a) ? a : []);
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [apiBase]);

  return { triggers, actions, loading };
}

// privileged actions (server-enforced by RulesController.validateReopenGuard(),
// this is a UI convenience only) are excluded from a DEVICE_EVENT workflow's
// picker so the form can't offer a combination guaranteed to be rejected on
// save; unsupported (candidate) actions stay in the list but disabled.
function actionsFor(actions, triggerKind) {
  return triggerKind === "MANUAL" ? actions : actions.filter(a => !a.privileged);
}

function newActionRow(actions, triggerKind) {
  const firstSelectable = actionsFor(actions, triggerKind).find(a => a.supported);
  return {
    key: `a${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
    actionDefinitionId: firstSelectable?.id || "", targetDeviceId: "", cooldownSeconds: "",
  };
}

function WorkflowCreateForm({ auth, devices, defaultLocation, onCreated, onCancel }) {
  const [location, setLocation] = useState(defaultLocation);
  const apiBase = LOCATIONS[location]?.apiBase || LOCATIONS.cabin.apiBase;
  const { triggers, actions, loading: vocabLoading } = useWorkflowVocabulary(apiBase);
  const [name, setName] = useState("");
  const [triggerKind, setTriggerKind] = useState("DEVICE_EVENT");
  const [triggerDefinitionId, setTriggerDefinitionId] = useState("");
  const [triggerDeviceId, setTriggerDeviceId] = useState("");
  const [resetMode, setResetMode] = useState("AUTO_ON_CLEAR");
  const [actionRows, setActionRows] = useState(null); // null until vocabulary loads
  // Row keys where a person has explicitly chosen to override an
  // instance-locked action's default device (see lockedDeviceLabel below) --
  // deliberately opt-in per row rather than removing the lock outright, so
  // the mistargeting protection it exists for still applies by default.
  const [overriddenTargetKeys, setOverriddenTargetKeys] = useState(() => new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const availableActions = actionsFor(actions, triggerKind);

  // Seed the first-selectable defaults once the real vocabulary arrives --
  // can't do this at useState-init time since triggers/actions start empty.
  useEffect(() => {
    if (vocabLoading) return;
    setTriggerDefinitionId(prev => prev || triggers.find(t => t.supported)?.id || "");
    setActionRows(prev => prev || [newActionRow(actions, "DEVICE_EVENT")]);
  }, [vocabLoading, triggers, actions]); // eslint-disable-line react-hooks/exhaustive-deps

  const changeTriggerKind = (kind) => {
    setTriggerKind(kind);
    // A privileged or now-unsupported action already picked while switching
    // away from MANUAL would silently fail (or never fire) on save.
    setActionRows(rows => (rows || []).map(r =>
      actionsFor(actions, kind).some(a => a.id === r.actionDefinitionId && a.supported)
        ? r : { ...r, actionDefinitionId: actionsFor(actions, kind).find(a => a.supported)?.id || "" }));
  };

  const updateAction = (key, patch) =>
    setActionRows(rows => (rows || []).map(r => (r.key === key ? { ...r, ...patch } : r)));

  const selectedTrigger = triggers.find(t => t.id === triggerDefinitionId);
  // Filters the device-scoping picker to devices of the selected trigger's
  // own type when the vocabulary knows one (e.g. only water-leak sensors
  // for "Water leak detected") -- purely a UI aid using ontology metadata,
  // WorkflowRuleService itself still matches by event payload, not device
  // type. Falls back to every visible device when the vocabulary doesn't
  // say (or a device's own type is missing), same as before this change.
  //
  // appliesToField (added 2026-08-27, see TriggerVocabularyEntry's own doc)
  // takes priority when present: a trigger keyed off a payload field that
  // spans more than one DeviceType (trigger_mold_risk_detected's "humidity",
  // reported by both TEMPERATURE_SENSOR and HUMIDITY_SENSOR) can't be
  // expressed as a single appliesToDeviceType -- before this existed, a null
  // appliesToDeviceType meant "show every device of every type," which is
  // exactly the gap the user hit trying to scope a mold-risk workflow to
  // just their humidity-reporting devices. DeviceRegistry.withOntologyMetadata()
  // derives attrs.reportsFields straight off DeviceType.telemetryFields(),
  // so this can never disagree with what a device's type actually reports.
  const triggerScopedDevices = selectedTrigger?.appliesToField
    ? devices.filter(d => (d.attributes?.reportsFields || []).includes(selectedTrigger.appliesToField))
    : selectedTrigger?.appliesToDeviceType
    ? devices.filter(d => !d.type || d.type === selectedTrigger.appliesToDeviceType)
    : devices;

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim() || !actionRows || actionRows.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const workflowId = `wf-${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")}-${Date.now()}`;
      const res = await auth.authedFetch(`${apiBase}/api/rules/workflows`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workflowId, name: name.trim(), location, triggerKind,
          triggerDefinitionId: triggerKind === "MANUAL" ? null : triggerDefinitionId,
          triggerDeviceId: triggerKind === "MANUAL" ? null : (triggerDeviceId || null),
          enabled: false, resetMode: triggerKind === "MANUAL" ? "MANUAL_ONLY" : resetMode, parentWorkflowId: null,
          actions: actionRows.map((r, i) => {
            const def = actions.find(a => a.id === r.actionDefinitionId);
            return {
              actionId: `${workflowId}-a${i}`, stepOrder: i, actionDefinitionId: r.actionDefinitionId,
              // An instance-specific action (a fixed targetDeviceId in the
              // vocabulary, e.g. "the" main valve) always commands that
              // device -- the row's own free-picker value is for a
              // type-generic action only and is ignored otherwise, closing
              // the mistargeting risk a free picker had for this case.
              targetDeviceId: (def?.targetDeviceId && !overriddenTargetKeys.has(r.key))
                ? def.targetDeviceId
                : (def?.needsTarget ? (r.targetDeviceId || null) : null),
              cooldownSeconds: r.cooldownSeconds === "" ? null : Number(r.cooldownSeconds),
            };
          }),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.error) throw new Error(body.error || `HTTP ${res.status}`);
      onCreated();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  if (vocabLoading || actionRows === null) {
    return <p className="config-hint">Loading available triggers and actions…</p>;
  }

  return (
    <form className="add-place-form workflow-create-form" onSubmit={submit}>
      <div className="add-place-grid">
        <label className="add-place-field">
          Name
          <input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Leak shutoff — mech room" required />
        </label>
        <label className="add-place-field">
          Location
          <select value={location} onChange={e => setLocation(e.target.value)}>
            {Object.values(LOCATIONS).map(loc => <option key={loc.id} value={loc.id}>{loc.label}</option>)}
          </select>
        </label>
        <label className="add-place-field">
          When
          <select value={triggerKind} onChange={e => changeTriggerKind(e.target.value)}>
            <option value="DEVICE_EVENT">A device reports something</option>
            <option value="MANUAL">A person triggers it</option>
          </select>
        </label>
        {triggerKind === "DEVICE_EVENT" && (
          <>
            <label className="add-place-field">
              Specifically
              <select value={triggerDefinitionId} onChange={e => setTriggerDefinitionId(e.target.value)}>
                {triggers.map(t => (
                  <option key={t.id} value={t.id} disabled={!t.supported}>
                    {t.label}{!t.supported ? " — not available yet" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="add-place-field">
              On this device (optional)
              <select value={triggerDeviceId} onChange={e => setTriggerDeviceId(e.target.value)}>
                <option value="">Any device</option>
                {triggerScopedDevices.map(d => <option key={d.deviceId} value={d.deviceId}>{d.name || d.deviceId}</option>)}
              </select>
              {triggerScopedDevices.length === 0 && (
                <span className="config-hint">
                  No matching devices registered yet on this instance — device discovery populates this list from live traffic.
                </span>
              )}
            </label>
            <label className="add-place-field">
              After it fires
              <select value={resetMode} onChange={e => setResetMode(e.target.value)}>
                <option value="AUTO_ON_CLEAR">Ready to fire again once the condition clears</option>
                <option value="MANUAL_ONLY">Stays fired until someone clears it manually</option>
              </select>
            </label>
          </>
        )}
      </div>
      {triggerKind === "DEVICE_EVENT" && (
        <p className="config-hint">
          This never resets the device itself — the actions below only run the moment this workflow
          fires, not when it clears. To restore something automatically once a condition resolves,
          build a separate workflow triggered by "Water leak cleared" (or fire a Manual workflow
          yourself, like reopening the water valve — that one's human-only, by design).
        </p>
      )}
      <div className="workflow-actions-list">
        <div className="add-place-field" style={{ marginBottom: 6 }}>Then, do this</div>
        {actionRows.map((row, i) => {
          const def = actions.find(a => a.id === row.actionDefinitionId);
          // An instance-specific action (a fixed targetDeviceId in the
          // vocabulary -- today, "the" one main water valve, not "a" valve
          // of a class, see action_main_water_valve_off/_open's own
          // docs/ontology.yaml notes) locks the device instead of offering
          // a free picker: nothing before this stopped a person from
          // pointing this action at an unrelated device.
          const lockedDeviceLabel = def?.targetDeviceId
            ? (devices.find(d => d.deviceId === def.targetDeviceId)?.name || def.targetDeviceId)
            : null;
          const isOverridden = overriddenTargetKeys.has(row.key);
          // Mirrors WorkflowActionTargetValidator's own requiresCapability
          // check server-side (Part B) -- filtering here just means a
          // person can't even pick a device that would be rejected on save,
          // same relationship triggerScopedDevices already has to the
          // trigger-side picker above.
          const capableDevices = def?.requiresCapability
            ? devices.filter(d => (d.attributes?.capabilities || []).includes(def.requiresCapability))
            : devices;
          return (
            <div key={row.key} className="workflow-action-row">
              <select value={row.actionDefinitionId} onChange={e => updateAction(row.key, { actionDefinitionId: e.target.value })}>
                {availableActions.map(a => (
                  <option key={a.id} value={a.id} disabled={!a.supported}>
                    {a.label}{!a.supported ? " — not available yet" : ""}
                  </option>
                ))}
              </select>
              {lockedDeviceLabel && !isOverridden ? (
                <span className="config-hint workflow-action-locked-device" title="This action always targets this specific device">
                  → {lockedDeviceLabel}
                  <button
                    type="button" className="btn-ghost" style={{ marginLeft: 6 }}
                    title="Point this action at a different device instead of its default — use with care, this is normally locked to prevent mistargeting"
                    onClick={() => {
                      setOverriddenTargetKeys(prev => new Set(prev).add(row.key));
                      updateAction(row.key, { targetDeviceId: row.targetDeviceId || def.targetDeviceId });
                    }}
                  >
                    Change target device
                  </button>
                </span>
              ) : def?.needsTarget && (
                <>
                  <select value={row.targetDeviceId} onChange={e => updateAction(row.key, { targetDeviceId: e.target.value })}>
                    <option value="">Choose a device…</option>
                    {capableDevices.map(d => <option key={d.deviceId} value={d.deviceId}>{d.name || d.deviceId}</option>)}
                  </select>
                  {lockedDeviceLabel && (
                    <button
                      type="button" className="btn-ghost"
                      onClick={() => {
                        setOverriddenTargetKeys(prev => { const next = new Set(prev); next.delete(row.key); return next; });
                        updateAction(row.key, { targetDeviceId: "" });
                      }}
                    >
                      Use default ({lockedDeviceLabel})
                    </button>
                  )}
                  {capableDevices.length === 0 && (
                    <span className="config-hint">No registered devices have the required capability yet.</span>
                  )}
                </>
              )}
              <input
                type="number" min="0" placeholder="No limit" value={row.cooldownSeconds}
                title="Don't repeat this specific action for this many seconds after it last ran — leave blank to always run it"
                onChange={e => updateAction(row.key, { cooldownSeconds: e.target.value })}
                style={{ width: 90 }}
              />
              <span className="config-hint" style={{ margin: 0 }}>sec cooldown</span>
              {actionRows.length > 1 && (
                <button type="button" className="btn-ghost" onClick={() => setActionRows(rows => rows.filter(r => r.key !== row.key))}>Remove</button>
              )}
            </div>
          );
        })}
        <button type="button" className="btn-ghost" onClick={() => setActionRows(rows => [...rows, newActionRow(actions, triggerKind)])}>+ Add another action</button>
      </div>
      {error && <p className="add-place-error">Not saved: {error}</p>}
      <p className="config-hint">Saves as a draft — it won't run until you tap Activate on it below.</p>
      <div className="add-place-actions">
        <button type="submit" className="btn-primary" disabled={saving}>{saving ? "Saving…" : "Save draft"}</button>
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

// One firing of a workflow -- actionResults' shape matches
// WorkflowRuleService.executeAction()'s result map exactly (success,
// commandStatus, skipped/reason for a cooldown-suppressed action, error).
// "Reset" here is deliberately just RulesController's POST .../clear --
// bookkeeping that marks the execution row resolved, never a device
// command. It must never reopen/reverse anything: reopening the main
// valve stays human-only via the "Fire now" MANUAL-workflow path above,
// not a side effect of clearing a record (flagged by the session that
// built fireManual()/validateReopenGuard() as an easy trap to reintroduce
// from this exact angle).
function WorkflowExecutionHistory({ workflow, apiBase, auth, onCleared }) {
  const [executions, setExecutions] = useState(null); // null = not yet loaded
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    fetch(`${apiBase}/api/rules/workflows/${workflow.workflowId}/executions?limit=10`)
      .then(r => r.ok ? r.json() : [])
      .then(setExecutions)
      .catch(() => setExecutions([]));
  }, [apiBase, workflow.workflowId]);

  useEffect(() => { load(); }, [load]);

  const clear = async (executionId) => {
    setBusyId(executionId);
    setError(null);
    try {
      const res = await auth.authedFetch(`${apiBase}/api/rules/executions/${executionId}/clear`, { method: "POST" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      load();
      onCleared();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  if (executions === null) return <p className="config-hint">Loading history…</p>;
  if (executions.length === 0) return <p className="config-hint">No executions yet.</p>;

  return (
    <div className="workflow-execution-history">
      {executions.map(exec => (
        <div key={exec.executionId} className="workflow-execution-row">
          <div className="workflow-execution-meta">
            <span>{new Date(exec.firedAt).toLocaleString()}</span>
            <span className={exec.clearedAt ? "workflow-execution-cleared" : "workflow-execution-active"}>
              {exec.clearedAt ? `Cleared · ${exec.clearedBy}` : "Active"}
            </span>
          </div>
          <ul className="workflow-execution-actions">
            {(exec.actionResults || []).map((r, i) => (
              <li key={i}>
                {r.actionDefinitionId}: {r.success
                  ? (r.skipped ? `skipped (${r.reason})` : (r.commandStatus || "ok"))
                  : `failed — ${r.error}`}
              </li>
            ))}
          </ul>
          {!exec.clearedAt && auth?.signedIn && (
            <button type="button" className="btn-ghost" disabled={busyId === exec.executionId}
              onClick={() => clear(exec.executionId)} title="Marks this execution resolved -- does not undo or reverse its actions">
              Reset
            </button>
          )}
        </div>
      ))}
      {error && <p className="config-hint" style={{ color: "var(--danger, #e05555)" }}>{error}</p>}
    </div>
  );
}

// Part C (2026-09-02): health is an additive field from GET .../workflows
// (RulesController.listWorkflows(), see WorkflowHealth's own doc) --
// BROKEN means at least one action's target device is missing, reassigned
// away, or lost the capability the action needs, so the workflow would not
// actually run correctly as saved; DEGRADED means every action is
// structurally fine but a target device just hasn't checked in recently.
// Only BROKEN gets a fix-it picker -- there's nothing to "replace" for a
// device that's simply offline right now.
// Small tags on a list row (owner, mode, location, status). Layer-3 objects in
// the surface system (styles.css "Surface layers"): every record in a panel is a
// framed row (layer 2) and its tags are chips (layer 3), so the same anatomy
// reads the same in every box instead of some being plain text and some framed.
function MetaChips({ items }) {
  const chips = (items || []).filter(Boolean);
  if (chips.length === 0) return null;
  return (
    <div className="meta-chips">
      {chips.map(chip => <span key={chip} className="meta-chip">{chip}</span>)}
    </div>
  );
}

function RulesFocusNotice({ text, onDismiss }) {
  if (!text) return null;
  return (
    <p className="config-hint" role="status">
      {text} <button type="button" className="active-condition-link" onClick={onDismiss}>Dismiss</button>
    </p>
  );
}

function WorkflowRow({ workflow, auth, devices = [], onChanged }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [showHistory, setShowHistory] = useState(false);
  const [focused, setFocused] = useState(false);
  const rowRef = useRef(null);
  const { pendingRulesFocus, setPendingRulesFocus } = useApp() || {};
  // Consume+clear immediately, same as DeviceManagerPanel does for
  // pendingDeviceFocus, so a later visit to this panel doesn't re-open it.
  useEffect(() => {
    if (pendingRulesFocus?.kind !== "workflow" || pendingRulesFocus.id !== workflow.workflowId) return;
    setShowHistory(true);
    setFocused(true);
    rowRef.current?.scrollIntoView?.({ block: "nearest" });
    setPendingRulesFocus?.(null);
  }, [pendingRulesFocus, setPendingRulesFocus, workflow.workflowId]);
  const [retargetingActionId, setRetargetingActionId] = useState(null);
  const [pendingTarget, setPendingTarget] = useState("");
  const apiBase = LOCATIONS[workflow.location]?.apiBase || LOCATIONS.cabin.apiBase;
  const { actions: actionVocabulary } = useWorkflowVocabulary(apiBase);

  const act = async (path, method) => {
    setBusy(true);
    setError(null);
    try {
      const res = await auth.authedFetch(`${apiBase}/api/rules/workflows/${workflow.workflowId}${path}`, { method });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const retarget = async (actionId, targetDeviceId) => {
    setBusy(true);
    setError(null);
    try {
      const res = await auth.authedFetch(`${apiBase}/api/rules/workflows/${workflow.workflowId}/actions/${actionId}/retarget`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetDeviceId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.error) throw new Error(body.error || `HTTP ${res.status}`);
      setRetargetingActionId(null);
      setPendingTarget("");
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const health = workflow.health;
  const isBroken = health?.status === "BROKEN";
  const isDegraded = health?.status === "DEGRADED";
  const brokenActions = isBroken ? (health.actions || []).filter(a => !a.deviceExists || !a.hasCapability || !a.activeUseAllowed) : [];

  return (
    <div className={`rule-row${focused ? " rule-row-focused" : ""}`} ref={rowRef}>
      <span className={`rule-dot ${workflow.enabled ? "rule-defined" : "rule-inactive"}`}>●</span>
      <div>
        <div className="rule-name">
          {workflow.name}
          {isBroken && (
            <span className="config-hint" style={{ color: "var(--danger, #e05555)", marginLeft: 6 }}
              title="A target device is missing, reassigned, or lacks a capability this workflow needs -- it will not run correctly as saved">
              ⚠ Broken
            </span>
          )}
          {isDegraded && (
            <span className="config-hint" style={{ color: "var(--warn, #cc8b00)", marginLeft: 6 }}
              title="Every target device is correctly configured, but at least one hasn't checked in recently">
              ⚠ Degraded
            </span>
          )}
        </div>
        <div className="rule-detail">
          {workflow.triggerDeviceId || workflow.triggerDefinitionId || "any trigger"}
          {" → "}
          {(workflow.actions || []).length > 0
            ? workflow.actions.map(a => a.targetDeviceId || a.actionDefinitionId).join(", ")
            : "no actions"}
        </div>
        <MetaChips items={[workflow.location, workflow.enabled ? "active" : "draft"]} />
        {isBroken && auth?.signedIn && brokenActions.map(a => {
          const vocab = actionVocabulary.find(v => v.id === a.actionDefinitionId);
          const capableDevices = vocab?.requiresCapability
            ? devices.filter(d => (d.attributes?.capabilities || []).includes(vocab.requiresCapability))
            : devices;
          const editing = retargetingActionId === a.actionId;
          const reason = !a.deviceExists ? "target device no longer exists"
            : !a.hasCapability ? "target device lacks the required capability"
            : "target device is not assigned/active";
          return (
            <div key={a.actionId} className="workflow-action-row">
              <span className="config-hint">{a.actionDefinitionId}: {reason}</span>
              {editing ? (
                <>
                  <select value={pendingTarget} onChange={e => setPendingTarget(e.target.value)}>
                    <option value="">Choose a replacement…</option>
                    {capableDevices.map(d => <option key={d.deviceId} value={d.deviceId}>{d.name || d.deviceId}</option>)}
                  </select>
                  <button type="button" className="btn-primary" disabled={!pendingTarget || busy}
                    onClick={() => retarget(a.actionId, pendingTarget)}>
                    Save
                  </button>
                  <button type="button" className="btn-ghost"
                    onClick={() => { setRetargetingActionId(null); setPendingTarget(""); }}>
                    Cancel
                  </button>
                </>
              ) : (
                <button type="button" className="btn-secondary" disabled={busy}
                  onClick={() => { setRetargetingActionId(a.actionId); setPendingTarget(""); }}>
                  Choose replacement device
                </button>
              )}
            </div>
          );
        })}
        {auth?.signedIn && (
          <div className="workflow-row-actions">
            {workflow.triggerKind === "MANUAL" && workflow.enabled && (
              <button type="button" className="btn-ghost" disabled={busy} onClick={() => act("/fire", "POST")}
                title="Runs this workflow's actions right now">
                Fire now
              </button>
            )}
            <button type="button" className="btn-ghost" disabled={busy}
              onClick={() => act(workflow.enabled ? "/deactivate" : "/activate", "POST")}>
              {workflow.enabled ? "Deactivate" : "Activate"}
            </button>
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => act("", "DELETE")}>Delete</button>
          </div>
        )}
        <button type="button" className={`btn-ghost${showHistory ? " btn-ghost-active" : ""}`} style={{ marginTop: 4 }}
          aria-expanded={showHistory} onClick={() => setShowHistory(v => !v)}>
          {showHistory ? "Hide history" : "History"}
        </button>
        {showHistory && (
          <WorkflowExecutionHistory workflow={workflow} apiBase={apiBase} auth={auth} onCleared={onChanged} />
        )}
        {error && <p className="config-hint" style={{ color: "var(--danger, #e05555)" }}>{error}</p>}
      </div>
    </div>
  );
}

// The "Recent" half of ROADMAP Phase 5's "Active→Reset, Recent→Undo"
// reductive UI item -- GET /api/rules/executions/recent (unviewed
// executions) already existed server-side with zero frontend caller
// before this. "Undo" is deliberately not offered here: there's no real
// undo primitive in this engine (reopening the valve is its own separate,
// human-only MANUAL workflow, not an automatic reversal of the close
// action) -- this button is honestly named for what POST .../view
// actually does, mark the notification acknowledged.
function RecentExecutionsList({ workflows, activeLocation, auth }) {
  const [recent, setRecent] = useState([]);
  const [loading, setLoading] = useState(true);
  const { isCollapsed, toggle } = useCollapsedSections("collapsed.recentExecutions");

  const refresh = useCallback(() => {
    setLoading(true);
    const loc = activeLocation === "both" ? "both" : (LOCATIONS[activeLocation] ? activeLocation : "cabin");
    const attempts = [];
    if (loc === "cabin" || loc === "both") {
      attempts.push(fetch(`${LOCATIONS.cabin.apiBase}/api/rules/executions/recent`)
        .then(r => r.ok ? r.json() : []).catch(() => []));
    }
    if (loc === "home" || loc === "both") {
      attempts.push(fetch(`${LOCATIONS.home.apiBase}/api/rules/executions/recent`)
        .then(r => r.ok ? r.json() : []).catch(() => []));
    }
    Promise.all(attempts)
      .then(results => setRecent(results.flat().sort((a, b) => new Date(b.firedAt) - new Date(a.firedAt))))
      .finally(() => setLoading(false));
  }, [activeLocation]);

  useEffect(() => { refresh(); }, [refresh]);

  const dismiss = async (exec) => {
    const wf = workflows.find(w => w.workflowId === exec.workflowId);
    const apiBase = LOCATIONS[wf?.location]?.apiBase || LOCATIONS.cabin.apiBase;
    try {
      await auth.authedFetch(`${apiBase}/api/rules/executions/${exec.executionId}/view`, { method: "POST" });
    } catch { /* refresh() below still re-shows it if the write failed -- no silent loss */ }
    refresh();
  };

  if (loading || recent.length === 0) return null;
  const collapsed = isCollapsed("main");

  return (
    <div className="workflow-recent-executions">
      <div className="sidebar-card-header">
        <strong>Recent</strong>
        <span className="section-header-actions">
          <span className="section-count-badge">{recent.length}</span>
          <button type="button" className="section-caret" onClick={() => toggle("main")}
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand recent firings" : "Collapse recent firings"}>
            {collapsed ? <ChevronDown size={14}/> : <ChevronUp size={14}/>}
          </button>
        </span>
      </div>
      <p className="config-hint">Unviewed workflow firings.</p>
      {!collapsed && <ExpandableList items={recent.map((exec, idx) => ({ exec, idx }))}
        keyOf={e => e.exec.executionId ?? e.idx} noun="firings"
        renderItem={({ exec, idx }) => {
        const wf = workflows.find(w => w.workflowId === exec.workflowId);
        return (
          <div key={exec.executionId ?? idx} className="rule-row">
            <span className={`rule-dot ${exec.clearedAt ? "rule-inactive" : "rule-defined"}`}>●</span>
            <div>
              <div className="rule-name">{wf?.name || exec.workflowId}</div>
              <div className="rule-detail">{new Date(exec.firedAt).toLocaleString()} · {exec.clearedAt ? "cleared" : "active"}</div>
              {auth?.signedIn && (
                <button type="button" className="btn-ghost" onClick={() => dismiss(exec)}>Mark seen</button>
              )}
            </div>
          </div>
        );
      }} />}
    </div>
  );
}

export function WorkflowRulesCard({ workflows = [], auth, devices = [], defaultLocation = "cabin", activeLocation = "cabin", onChanged = () => {} }) {
  const [creating, setCreating] = useState(false);
  const { isCollapsed, toggle } = useCollapsedSections("collapsed.workflowList");
  const collapsed = isCollapsed("main");
  const { pendingRulesFocus, setPendingRulesFocus, workflowsLoaded } = useApp() || {};
  const [focusNotice, setFocusNotice] = useState(null);
  // A listed target is consumed by its WorkflowRow, which needs the list open. A target that is not listed
  // is reported and cleared here, so it cannot open something on a later visit (W-64b).
  useEffect(() => {
    if (pendingRulesFocus?.kind !== "workflow") return;
    if (workflows.some(w => w.workflowId === pendingRulesFocus.id)) {
      setFocusNotice(null);
      if (collapsed) toggle("main");
      return;
    }
    if (!workflowsLoaded) return;
    setFocusNotice("That workflow isn't in this list. It may have been removed, belong to another location, or the list may not have loaded.");
    setPendingRulesFocus?.(null);
  }, [pendingRulesFocus, setPendingRulesFocus, workflows, workflowsLoaded, collapsed, toggle]);
  return (
    <div className="sidebar-card">
      <div className="sidebar-card-header">
        <strong>Workflows</strong>
        {workflows.length > 0 && (
          <span className="section-header-actions">
            <span className="section-count-badge">{workflows.length}</span>
            <button type="button" className="section-caret" onClick={() => toggle("main")}
              aria-expanded={!collapsed}
              aria-label={collapsed ? "Expand workflows" : "Collapse workflows"}>
              {collapsed ? <ChevronDown size={14}/> : <ChevronUp size={14}/>}
            </button>
          </span>
        )}
      </div>
      <p className="config-hint">Real, persisted trigger → action rules (separate from the rules below and from Node-RED).</p>
      <RulesFocusNotice text={focusNotice} onDismiss={() => setFocusNotice(null)} />
      <RecentExecutionsList workflows={workflows} activeLocation={activeLocation} auth={auth} />
      {workflows.length === 0 && <p className="config-hint">No workflows configured yet.</p>}
      {!collapsed && workflows.length > 0 && (
        <div className="workflow-rows-list">
          <ExpandableList items={workflows} keyOf={w => w.workflowId} noun="workflows"
            renderItem={w => <WorkflowRow key={w.workflowId} workflow={w} auth={auth} devices={devices} onChanged={onChanged} />} />
        </div>
      )}
      {!creating && (
        auth?.signedIn
          ? <button type="button" className="btn-secondary" onClick={() => setCreating(true)}>+ New Workflow</button>
          : (
            <>
              <p className="config-hint">Sign in with Google (Configuration tab) to create or manage workflows.</p>
              {auth?.signIn && <button type="button" className="btn-secondary" onClick={auth.signIn}>Sign in with Google</button>}
            </>
          )
      )}
      {creating && (
        <WorkflowCreateForm
          auth={auth} devices={devices} defaultLocation={defaultLocation}
          onCreated={() => { setCreating(false); onChanged(); }}
          onCancel={() => setCreating(false)}
        />
      )}
    </div>
  );
}

// authedFetch falls back to plain fetch when no auth prop is passed (same
// reasoning as AutomationAlertCard above) -- required in production since
// /api/alerts now needs a Google token (WebConfig.java, 2026-09-01).
// Sprint 5 WSJF #1 (r5 handover, "Optimization Opportunities") -- passive,
// admin-reviewed analytics findings from scanning device telemetry, kept
// as its own card in this sidebar (not merged into WorkflowRulesCard above,
// a reactive trigger->action engine on live events, and not merged into
// the Tech ID Service's "Opportunities" tab, OpportunityMapPanel -- that
// one surfaces externally-sourced findings from a scanning provider, a
// different data source and lifecycle entirely). ADMIN-only backend (see
// OpportunitiesController) -- degrades to a plain message on 403 rather
// than crashing or silently rendering an empty list, same pattern as
// PlatformInfoCard.
const OPPORTUNITY_TYPE_LABELS = {
  POWER_DRAW_ANOMALY: "Power",
  NOISY_ALERT: "Alert noise",
  DUPLICATE_READING: "Duplicate readings",
};

// W-65: one noisy alert's line -- what it is, how often, and where to go.
export function noisyAlertSummary(alert) {
  const parts = [];
  if (alert.raised > 0) parts.push(`raised ${alert.raised}×`);
  if (alert.silenced > 0) parts.push(`silenced ${alert.silenced}×`);
  const what = alert.kind === "device"
    ? (alert.condition || "alert").replaceAll("_", " ").toLowerCase()
    : humanizeRuleId(alert.ruleId);
  return `${what} — ${parts.join(", ")}`;
}

export function OptimizationOpportunitiesCard({ auth, devices = [] }) { // exported for src/App.test.jsx -- tested standalone rather than through RulesPanel's much larger fetch surface
  const [opportunities, setOpportunities] = useState([]);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [typeFilter, setTypeFilter] = useState("ALL");
  const app = useApp() || {};
  const doFetch = auth?.authedFetch || fetch;
  const apiBase = LOCATIONS.cabin.apiBase;

  const refresh = useCallback(() => {
    doFetch(`${apiBase}/api/opportunities`)
      .then(r => {
        if (r.status === 403) { setForbidden(true); return []; }
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        setForbidden(false);
        setError(null);
        return r.json();
      })
      .then(list => setOpportunities(Array.isArray(list) ? list : []))
      .catch(err => setError(err.message));
  }, [doFetch, apiBase]);

  useEffect(() => { refresh(); }, [refresh]);

  const setStatus = async (id, status) => {
    setActionError(null);
    const response = await doFetch(`${apiBase}/api/opportunities/${id}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      setActionError(body.error || `HTTP ${response.status}`);
      return;
    }
    refresh();
  };

  if (forbidden) {
    return (
      <div className="sidebar-card">
        <strong>Optimization Opportunities</strong>
        <p className="config-hint">Admin access required to view optimization opportunities.</p>
      </div>
    );
  }

  // Defensive against a malformed/unexpected response shape (a real `id` is
  // required for a stable React key) -- never trust the API blindly, same
  // pattern as the Array.isArray guard above.
  const open = opportunities.filter(o => o && typeof o.id === "string" && o.status !== "RESOLVED");
  const types = [...new Set(open.map(o => o.opportunityType))];
  const visible = typeFilter === "ALL" ? open : open.filter(o => o.opportunityType === typeFilter);

  return (
    <div className="sidebar-card">
      <strong>Optimization Opportunities</strong>
      <p className="config-hint">Patterns worth a look, found by scanning device telemetry — never an automatic action.</p>
      {error && <p className="action-result action-error">Couldn't load: {error}</p>}
      {types.length > 1 && (
        <div className="sensor-history-topic-tabs">
          <button type="button" className={`sensor-history-topic-tab ${typeFilter === "ALL" ? "active" : ""}`} onClick={() => setTypeFilter("ALL")}>All</button>
          {types.map(t => (
            <button key={t} type="button" className={`sensor-history-topic-tab ${typeFilter === t ? "active" : ""}`} onClick={() => setTypeFilter(t)}>
              {OPPORTUNITY_TYPE_LABELS[t] || t}
            </button>
          ))}
        </div>
      )}
      {actionError && <p className="action-result action-error">{actionError}</p>}
      {!error && visible.length === 0 && <p className="config-hint">No open opportunities — the cabin looks good.</p>}
      <div className="rule-rows">
        <ExpandableList items={visible} keyOf={o => o.id} noun="opportunities" renderItem={o => {
          const device = devices.find(d => d.deviceId === o.deviceId);
          const area = device?.attributes?.area;
          const deviceLabel = device ? `${area ? area + " · " : ""}${device.name}` : o.deviceId;
          const watts = o.evidence?.currentPowerWatts;
          const hours = o.evidence?.continuousHours;
          return (
            <div key={o.id} className="rule-row">
              <span className="rule-dot rule-defined">●</span>
              <div>
                <div className="rule-name">{deviceLabel}</div>
                <div className="rule-detail">
                  {watts != null && `Drawing ~${Number(watts).toFixed(0)}W`}
                  {hours != null && ` continuously for ${hours}h`}
                  {o.opportunityType === "NOISY_ALERT" && `Alerts keep recurring (last ${o.evidence?.windowDays ?? "?"} days)`}
                  {o.opportunityType === "DUPLICATE_READING" && `Same readings reported by the device and ${(o.evidence?.duplicates || []).length} of its services`}
                  {" · detected "}{new Date(o.detectedAt).toLocaleString()}
                </div>
                {o.opportunityType === "NOISY_ALERT" && (o.evidence?.alerts || []).map(alert => {
                  const target = alert.kind === "automation" ? alertRulesTarget(alert.ruleId) : null;
                  return (
                    <div key={alert.alertKey} className="noisy-alert-item">
                      <strong>{noisyAlertSummary(alert)}</strong>
                      <ul>
                        {(alert.recommendations || []).map((text, i) => <li key={i}>{text}</li>)}
                      </ul>
                      <div className="workflow-row-actions">
                        <button type="button" className="btn-ghost" onClick={() => { app.setPendingDeviceFocus?.(o.deviceId); app.setActivePanel?.("DEVICE_MANAGER"); }}>Open device</button>
                        {target && (
                          <button type="button" className="btn-ghost" onClick={() => { app.setPendingRulesFocus?.(target); app.setActivePanel?.("RULES_ENGINE"); }}>
                            {target.kind === "workflow" ? "Open workflow" : "Open rule"}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {o.opportunityType === "DUPLICATE_READING" && (
                  <div className="noisy-alert-item">
                    <ul>
                      {(o.evidence?.duplicates || []).map(d => (
                        <li key={d.deviceId}>{d.name}: {(d.fields || []).map(f => SENSOR_FIELD_LABELS[f] || f).join(", ")}</li>
                      ))}
                    </ul>
                    <ul>
                      {(o.evidence?.recommendations || []).map((text, i) => <li key={i}>{text}</li>)}
                    </ul>
                    <div className="workflow-row-actions">
                      <button type="button" className="btn-ghost" onClick={() => { app.setPendingDeviceFocus?.(o.deviceId); app.setActivePanel?.("DEVICE_MANAGER"); }}>Open device</button>
                    </div>
                  </div>
                )}
                <MetaChips items={[OPPORTUNITY_TYPE_LABELS[o.opportunityType] || o.opportunityType, o.status === "ACKNOWLEDGED" && "acknowledged"]} />
                <div className="workflow-row-actions">
                  {o.status === "OPEN" && (
                    <button type="button" className="btn-ghost" onClick={() => setStatus(o.id, "ACKNOWLEDGED")}>Acknowledge</button>
                  )}
                  <button type="button" className="btn-secondary" onClick={() => setStatus(o.id, "RESOLVED")}>Resolve</button>
                </div>
              </div>
            </div>
          );
        }} />
      </div>
    </div>
  );
}

function BuiltinRules({ location, auth }) {
  const loc = location === "both" ? LOCATIONS.cabin : (LOCATIONS[location] || LOCATIONS.cabin);
  const doFetch = auth?.authedFetch || fetch;
  const [rules, setRules] = useState(null);
  const { pendingRulesFocus, setPendingRulesFocus } = useApp() || {};
  const [focusedRuleId, setFocusedRuleId] = useState(null);
  const focusedRowRef = useRef(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [focusNotice, setFocusNotice] = useState(null);
  // Consumed only once the catalog load has finished, so there is a row to scroll to. A rule that is not
  // there is reported and cleared (W-64b).
  useEffect(() => {
    if (pendingRulesFocus?.kind !== "rule" || (!rules && !loadFailed)) return;
    const found = !!rules?.some(r => r.ruleId === pendingRulesFocus.id);
    setFocusedRuleId(found ? pendingRulesFocus.id : null);
    setFocusNotice(found ? null : rules
      ? "That rule isn't in this location's backend rules."
      : "The rule catalog could not be loaded, so that rule can't be shown.");
    setPendingRulesFocus?.(null);
  }, [pendingRulesFocus, rules, loadFailed, setPendingRulesFocus]);
  useEffect(() => { if (focusedRuleId) focusedRowRef.current?.scrollIntoView?.({ block: "nearest" }); }, [focusedRuleId]);

  useEffect(() => {
    let cancelled = false;
    doFetch(`${loc.apiBase}/api/alerts/rules`)
      .then(response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then(list => {
        if (cancelled) return;
        setLoadFailed(false);
        setRules(Array.isArray(list) ? list.filter(rule => rule?.ruleId) : []);
      })
      .catch(() => { if (!cancelled) { setRules(null); setLoadFailed(true); } });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.apiBase, auth]);

  return (
    <div className="sidebar-card">
      <strong>{loc.label} Backend Rules</strong>
      <p className="config-hint">Read from the backend evaluator. These are separate from the Node-RED and Home Assistant flows.</p>
      <RulesFocusNotice text={focusNotice} onDismiss={() => setFocusNotice(null)} />
      {rules === null && <p className="config-hint">Rule catalog unavailable — no status inferred.</p>}
      {rules?.map(r => (
        <div key={r.ruleId} className={`rule-row${focusedRuleId === r.ruleId ? " rule-row-focused" : ""}`}
          ref={focusedRuleId === r.ruleId ? focusedRowRef : null}>
          <span className={`rule-dot ${r.enabled ? "rule-defined" : "rule-inactive"}`}>●</span>
          <div>
            <div className="rule-name">{r.name}</div>
            <div className="rule-detail">{r.trigger} → {r.action}</div>
            <MetaChips items={[r.owner, r.configurationMode.replaceAll("_", " ").toLowerCase(), "read only"]} />
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Nav alert system ──────────────────────────────────────────────────────
// Current conditions come from GET /api/alerts/active. The browser does not
// opt in, reset, remember a timer, or turn WARN into CRITICAL on its own.
const ALERT_PANELS   = ["DEVICE_MANAGER", "MONITORING", "RULES_ENGINE"];

export function alertLevelFor(alerts = []) {
  const severityOf = alert => (alert.severity || "").toUpperCase();
  if (alerts.some(alert => severityOf(alert) === "CRITICAL")) return "critical";
  if (alerts.some(alert => severityOf(alert) === "WARN")) return "warn";
  return null;
}

export function deriveNavAlertLevels(alerts = []) {
  const level = alertLevelFor(alerts);
  return Object.fromEntries(ALERT_PANELS.map(panelId => [panelId, level]));
}

// 2026-09-19 (user report: dots on the Devices / Monitoring / Rules & Alerts
// tabs with nothing left to look at): the rail read the RAW /api/alerts/active
// list, so it kept counting alerts the banner and Status Checks list had
// already dropped -- ignored/snoozed ones (all 10 live alerts were IGNORED and
// the tabs still lit up), ones for a location that isn't selected (7 of those
// 10 were "home" while viewing cabin), and it never saw automation alerts at
// all. It was the one consumer never moved onto mergeStatusCheckItems when the
// banner was ("drift made structurally impossible" -- it wasn't). The rail now
// derives its dots from that same merged list, so a tab shows a dot exactly
// when the banner says there is something to review.
export function navAlertLevelsFor(activeAlerts, activeLocation, automationAlerts, acknowledgments = []) {
  return deriveNavAlertLevels(
    mergeStatusCheckItems(activeAlerts, activeLocation, automationAlerts, acknowledgments)
  );
}

// authedFetch defaults to plain fetch (pre-sign-in / no auth wired) --
// required in production since /api/alerts now needs a Google token
// (WebConfig.java, 2026-09-01). Unlike the [] this effect used to close
// over permanently, authedFetch is now a real dependency: it must
// re-establish the poll the moment a user signs in (its identity changes
// with accessToken, see useGoogleAuth's own authedFetch), or the nav
// badges would stay stuck on "unauthenticated, no alerts visible" even
// after sign-in until a full page reload.
function useNavAlerts(authedFetch = fetch) {
  const [feed, setFeed] = useState({ alerts: [], locations: [], unavailableLocations: [], generatedAt: null });

  useEffect(() => {
    const check = async () => {
      const targets = Object.values(LOCATIONS)
        .filter(loc => loc.id === "cabin" || isLocationDeployed(loc));
      const results = await Promise.allSettled(targets.map(async loc => {
        const response = await authedFetch(`${loc.apiBase}/api/alerts/active`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const snapshot = await response.json();
        return {
          location: loc.id,
          generatedAt: snapshot.generatedAt,
          alerts: (Array.isArray(snapshot.alerts) ? snapshot.alerts : [])
            .map(alert => ({ ...alert, ownerApiBase: loc.apiBase, location: alert.location || loc.id })),
        };
      }));
      const available = results.filter(result => result.status === "fulfilled").map(result => result.value);
      setFeed({
        alerts: available.flatMap(result => result.alerts),
        locations: available.map(result => result.location),
        unavailableLocations: results
          .map((result, index) => result.status === "rejected" ? targets[index].id : null)
          .filter(Boolean),
        generatedAt: available.map(result => result.generatedAt).filter(Boolean).sort().at(-1) || null,
      });
    };
    check();
    const t = setInterval(check, 30_000);
    return () => clearInterval(t);
  }, [authedFetch]);

  return {
    alerts: feed.alerts,
    locations: feed.locations,
    unavailableLocations: feed.unavailableLocations,
    generatedAt: feed.generatedAt,
  };
}

// ─── Draggable order ──────────────────────────────────────────────────────
// Manages a user-defined sort order for a list of items, persisted in
// localStorage. Alarm items auto-pin to the front regardless of saved order.
// Unknown items (newly registered devices) append to the tail.
function useDraggableOrder(storageKey, items, isAlarm) {
  const getId = (item) => item.deviceId || item.id || item.name;

  const [savedOrder, setSavedOrder] = useState(() => {
    try { return JSON.parse(localStorage.getItem(storageKey)) || []; }
    catch { return []; }
  });

  useEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify(savedOrder));
  }, [storageKey, savedOrder]);

  const ordered = useMemo(() => {
    const idToItem = new Map(items.map(i => [getId(i), i]));
    // Saved IDs first (filter out stale), then new unknowns at tail
    const inOrder = [
      ...savedOrder.filter(id => idToItem.has(id)).map(id => idToItem.get(id)),
      ...items.filter(i => !savedOrder.includes(getId(i))),
    ];
    if (!isAlarm) return inOrder;
    return [...inOrder.filter(isAlarm), ...inOrder.filter(i => !isAlarm(i))];
  }, [items, savedOrder, isAlarm]); // eslint-disable-line react-hooks/exhaustive-deps

  const pinnedCount = isAlarm ? ordered.filter(isAlarm).length : 0;

  const reorder = useCallback((fromIdx, toIdx) => {
    if (fromIdx === toIdx || fromIdx < pinnedCount || toIdx < pinnedCount) return;
    const next = [...ordered];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setSavedOrder(next.map(getId));
  }, [ordered, pinnedCount]); // eslint-disable-line react-hooks/exhaustive-deps

  return { ordered, pinnedCount, reorder };
}

// ─── Presence profile ─────────────────────────────────────────────────────
// ─── Hub locations: merge server-configured locations into LOCATIONS ──────
// LOCATIONS (module-level, not React state) is read synchronously from ~30
// call sites throughout this file, many of them outside any component that
// could easily receive it as a prop -- converting all of them to read from
// state instead is real, separately-scoped work (see
// docs/EXECUTION_PLAN_2026-08-07_template-theme-camera.md §1b/§3). This
// hook takes the lower-risk path for now: cabin/home stay exactly as
// hardcoded today (still the guaranteed-present fallback every other call
// site assumes), and any *additional* location the backend knows about
// (GET /api/locations, backed by the new hub_location table) gets merged
// into the same LOCATIONS object by id, so it starts showing up in
// LocationSwitcher and the My Places card grid without a source change.
// Bootstraps off LOCATIONS.cabin.apiBase, matching every other
// cross-cutting fetch in this file (usePresence, useNavAlerts, /api/system/
// health) that already treats cabin as the primary backend to reach first.

// Pure merge step, no fetch/state inside -- takes the current LOCATIONS
// object and a raw /api/locations response, returns a NEW object with each
// returned row merged in by id (existing fields preserved when the API
// value is missing/falsy). Split out from the hook below so it's directly
// unit-testable -- see src/App.test.jsx.
export function mergeHubLocations(current, apiList) {
  const merged = { ...current };
  for (const loc of apiList || []) {
    if (!loc?.id) continue;
    const existing = merged[loc.id];
    merged[loc.id] = {
      id: loc.id,
      label: loc.label || loc.id,
      apiBase: loc.apiBase || existing?.apiBase || null,
      wsBase: loc.wsBase || existing?.wsBase || null,
      grafanaUrl: loc.grafanaUrl || existing?.grafanaUrl || null,
      noderedUrl: loc.noderedUrl || existing?.noderedUrl || null,
      haUrl: loc.haUrl || existing?.haUrl || null,
      frigateUrl: loc.frigateUrl || existing?.frigateUrl || null,
      z2mUrl: loc.z2mUrl || existing?.z2mUrl || null,
      familyHubUrl: loc.familyHubUrl || existing?.familyHubUrl || null,
    };
  }
  return merged;
}

function useHubLocations() {
  const [version, setVersion] = useState(0);

  useEffect(() => {
    fetch(`${LOCATIONS.cabin.apiBase}/api/locations`)
      .then(r => r.json())
      .then(list => {
        const hadAnyValidRow = (list || []).some(loc => loc?.id);
        if (!hadAnyValidRow) return;
        const merged = mergeHubLocations(LOCATIONS, list);
        // LOCATIONS itself isn't state -- mutate it in place (so the ~30
        // call sites reading it synchronously elsewhere in this file see
        // the update immediately) and bump `version` so components that
        // render from it (LocationSwitcher, FamilyHubPanel's card grid)
        // actually re-render to reflect the mutation.
        Object.assign(LOCATIONS, merged);
        setVersion(v => v + 1);
      })
      .catch(() => {}); // offline backend: cabin/home hardcoded defaults still work exactly as before
  }, []);

  return version;
}

// Found 2026-08-08 (user report): this was a purely manual value with a
// map-pin icon that read as "your detected location" -- nothing behind
// it derived it from anything real, despite AutomationRuleService (
// backend) using it for real security-event severity decisions. Backend
// now derives it from live per-person, per-location presence signals
// (MqttBridgeService.handlePresenceTopic -> PresenceService.
// recomputeFromSignals -- N people x M locations, not cabin/Nate-only)
// whenever any exist; autoDerived/signals below are surfaced so the
// toggle can show whether the current value is live-detected or a
// manual fallback (a location/instance with no presence automation
// configured yet still needs the manual path -- see PresenceService's
// class comment).
function usePresence(authedFetch = fetch) {
  const [profile, setProfileState] = useState("AT_HOME");
  const [options, setOptions]      = useState([]);
  const [autoDerived, setAutoDerived] = useState(false);
  const [signals, setSignals]      = useState([]);
  // W-34: how old the presence signal is. `freshness` stays null until the
  // backend has seen a phone heartbeat (cabin/presence/<person>/last_seen),
  // so an instance that hasn't deployed the heartbeat publisher renders
  // exactly as before instead of guessing an age.
  const [freshness, setFreshness]  = useState(null);

  const refresh = useCallback(() => {
    authedFetch(`${LOCATIONS.cabin.apiBase}/api/presence`)
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (!data) return; // not signed in -- leave the safe AT_HOME/manual default in place
        setProfileState(data.profile);
        setOptions(data.options || []);
        setAutoDerived(!!data.autoDerived);
        setSignals(data.signals || []);
        setFreshness(data.signalAgeSeconds == null ? null : {
          signalAgeSeconds: data.signalAgeSeconds,
          stale: !!data.stale,
          staleAfterHours: data.staleAfterHours,
        });
      })
      .catch(() => {});
  }, [authedFetch]);

  useEffect(() => {
    refresh();
    // Presence is live, MQTT-driven state on the backend -- poll so a
    // signal that arrived from someone else's phone (not this browser's
    // own PUT) shows up here too, same reasoning as every other
    // cross-cutting live-state poll in this file.
    const t = setInterval(refresh, 15000);
    return () => clearInterval(t);
  }, [refresh]);

  const setProfile = (p) => {
    setProfileState(p); // optimistic
    setAutoDerived(false); // a manual PUT is never auto-derived -- see PresenceService.set()
    authedFetch(`${LOCATIONS.cabin.apiBase}/api/presence`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile: p }),
    }).then(r => r.ok ? r.json() : null).then(d => { if (d) setProfileState(d.profile); }).catch(() => {});
  };

  return { profile, setProfile, options, autoDerived, signals, freshness };
}

// Found 2026-08-08 (user question, following the presence fix above):
// "armed" already exists as a real, live, retained MQTT signal
// (cabin/security/armed_away, self-healing -- republishes on toggle and
// on HA restart, see docs/ontology.yaml's automation_cabin_security_
// publish_arm_state) -- cabin-backend just never subscribed to it, so
// the UI had no way to answer "is this actually armed" for a user
// looking at an ambiguous alert. Same wire-up pattern as usePresence,
// deliberately not folded into it -- arming and presence are different
// concerns with different sources of truth (a human toggle vs. a WiFi
// signal) even though both ride the same MQTT bridge.
function useSecurityState(authedFetch = fetch) {
  const [states, setStates] = useState({}); // { [location]: { armed, lastUpdated } }

  const refresh = useCallback(() => {
    authedFetch(`${LOCATIONS.cabin.apiBase}/api/security`)
      .then(r => r.ok ? r.json() : {}) // not signed in -- leaves securityStates empty, SecurityBadge already renders "Unknown" for that
      .then(setStates)
      .catch(() => {});
  }, [authedFetch]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 15000);
    return () => clearInterval(t);
  }, [refresh]);

  return states;
}

// ─── Display configs (bulk, for active profile) ────────────────────────────
function useDisplayConfigs(profile, authedFetch = fetch) {
  const [configs, setConfigs] = useState({}); // deviceId → DeviceDisplayConfig

  const refetch = useCallback(() => {
    if (!profile) return;
    authedFetch(`${LOCATIONS.cabin.apiBase}/api/devices/display-config?profile=${profile}`)
      .then(r => r.json())
      .then(list => {
        const map = {};
        list.forEach(c => { map[c.deviceId] = c; });
        setConfigs(map);
      })
      .catch(() => {});
  }, [profile, authedFetch]);

  useEffect(() => { refetch(); }, [refetch]);

  return { configs, refetch };
}

// The one-stop, queryable source of truth for device lifecycle state labels
// -- GET /api/devices/meta/lifecycle, added alongside JdbcDeviceLifecycleVocabularyStore
// (backend). Falls back to LIFECYCLE_LABELS (the previous hardcoded copy)
// until the fetch resolves or if it fails, so nothing regresses offline --
// this hook is additive, not a hard dependency.
function useLifecycleStateLabels(apiBase, authedFetch) {
  const [labels, setLabels] = useState(LIFECYCLE_LABELS);
  useEffect(() => {
    let cancelled = false;
    authedFetch(`${apiBase}/api/devices/meta/lifecycle`)
      .then(r => r.ok ? r.json() : null)
      .then(body => {
        if (cancelled || !Array.isArray(body?.states)) return;
        const map = {};
        body.states.forEach(s => { map[s.id] = s.label; });
        setLabels(map);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [apiBase, authedFetch]);
  return labels;
}

// ─── Presence toggle (toolbar widget) ─────────────────────────────────────
const PROFILE_LABELS = {
  AT_HOME: "At Home", AT_CABIN: "At Cabin", AWAY: "Away", BOTH_OCCUPIED: "Both Occupied",
};

// Exported for src/App.test.jsx -- builds the presence pin's tooltip text
// from real signals rather than a hardcoded string, so it says something
// concrete ("nate at cabin, emma at home") instead of just "auto" or
// "manual". Pure function, no fetch/state, for direct unit testing.
export function formatPresenceSignals(signals) {
  const present = (signals || []).filter(s => s.present);
  if (present.length === 0) return "No one currently detected present";
  return present.map(s => `${s.personId} at ${s.location}`).join(", ");
}

// W-34 (Cowork 2026-10-04): presence is published on CHANGE, so a retained
// "not_home" can be days old and still be what the badge shows -- on
// 2026-10-03 the badge read "Away" at the house because the phone had not
// reported for 41 hours. This is the age of the PHONE's last report to Home
// Assistant (cabin/presence/<person>/last_seen), not of the last change.
// Exported for src/App.test.jsx. Pure: seconds in, short duration out.
export function formatPresenceAge(seconds) {
  if (seconds == null || !Number.isFinite(seconds)) return "";
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return "just now";
  const totalMin = Math.floor(s / 60);
  if (totalMin < 60) return `${totalMin} min ago`;
  const totalHours = Math.floor(totalMin / 60);
  if (totalHours < 24) {
    const m = totalMin % 60;
    return m === 0 ? `${totalHours} h ago` : `${totalHours} h ${m} min ago`;
  }
  const d = Math.floor(totalHours / 24);
  const h = totalHours % 24;
  return h === 0 ? `${d} d ago` : `${d} d ${h} h ago`;
}

// Exported for src/App.test.jsx. What the presence badge should say. A
// stale AUTO-DERIVED value must never be shown as a fact ("Away", "At
// Cabin"): once the phone has been silent past the backend's limit the
// answer is "Presence unknown". A MANUAL override is the user's own
// statement, not a phone reading, so staleness does not hide it. No
// heartbeat (freshness null) means the backend has no age to report, so the
// badge behaves exactly as it did before W-34.
export function presenceBadgeModel({ autoDerived, signals, freshness }) {
  const hasAge = !!autoDerived && !!freshness;
  const unknown = hasAge && !!freshness.stale;
  const ageLabel = hasAge ? formatPresenceAge(freshness.signalAgeSeconds) : "";
  let title;
  if (!autoDerived) {
    title = "Manually set — no live presence signal detected yet for this instance";
  } else if (unknown) {
    title = `Presence unknown: the phone has not reported for ${ageLabel.replace(/ ago$/, "")} `
      + `(limit ${freshness.staleAfterHours} h). Last reading: ${formatPresenceSignals(signals)}.`;
  } else {
    title = `Live-detected: ${formatPresenceSignals(signals)}`
      + (hasAge ? ` — phone last reported ${ageLabel}` : "");
  }
  return { unknown, ageLabel, title };
}

// Presentational half of PresenceToggle (props in, markup out) so the
// stale/fresh/manual rendering can be tested without the whole app shell.
export function PresenceBadge({ profile, options, onChange, autoDerived, signals, freshness }) {
  const opts = options.length > 0
    ? options
    : Object.entries(PROFILE_LABELS).map(([value, label]) => ({ value, label }));
  const { unknown, ageLabel, title } = presenceBadgeModel({ autoDerived, signals, freshness });
  return (
    <div className={`presence-toggle${unknown ? " presence-toggle-unknown" : ""}`} title={title}>
      <MapPin size={13} style={{ opacity: 0.6 }}/>
      {autoDerived && (unknown
        ? <span className="presence-stale-dot" aria-label="Presence stale" />
        : <span className="presence-live-dot" aria-label="Live-detected" />)}
      <select className="presence-select" aria-label="Presence"
        value={unknown ? "__unknown__" : profile}
        onChange={e => onChange(e.target.value)}>
        {/* Display-only: picking a real option below is a manual override. */}
        {unknown && <option value="__unknown__" disabled>Presence unknown</option>}
        {opts.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {ageLabel && <span className="presence-age">{unknown ? `last seen ${ageLabel}` : ageLabel}</span>}
    </div>
  );
}

function PresenceToggle() {
  const { activeProfile, setProfile, presenceOptions, presenceAutoDerived, presenceSignals, presenceFreshness } = useApp();
  // Found 2026-08-08: this pin's icon reads as "your detected location,"
  // but the value behind it was purely a manual toggle with nothing real
  // driving it -- see PresenceService's class comment for why that
  // mattered beyond cosmetics (it feeds real security-severity logic).
  // Auto-derived now wins whenever any real signal exists; the select
  // below still allows a manual override for an instance/location with
  // no presence automation configured yet (or a guest with no tracked
  // phone) -- see usePresence's comment.
  return (
    <PresenceBadge
      profile={activeProfile}
      options={presenceOptions}
      onChange={setProfile}
      autoDerived={presenceAutoDerived}
      signals={presenceSignals}
      freshness={presenceFreshness}
    />
  );
}

// Exported for src/App.test.jsx. Pure function so the "unknown" case
// (no armed_away signal ever received for this location) is impossible
// to mix up with "disarmed" -- those are very different things to tell
// a user looking at an ambiguous alert, and conflating them was exactly
// the kind of gap that prompted this feature. See SecurityBadge below.
export function formatArmedTitle(state) {
  if (!state) return "No armed/disarmed signal received yet for this location";
  const ts = new Date(state.lastUpdated).toLocaleTimeString();
  return `${state.armed ? "Armed" : "Disarmed"} (as of ${ts})`;
}

// Found 2026-08-08, directly following the presence fix: "armed" is
// exactly the same class of gap -- a real, live, self-healing MQTT
// signal (cabin/security/armed_away, an HA automation, see
// docs/ontology.yaml's automation_cabin_security_publish_arm_state)
// that cabin-backend had simply never subscribed to, leaving the UI
// with no way to answer "is this actually armed" for a user looking at
// an ambiguous alert. See useSecurityState's comment for why this is a
// separate hook/badge from presence rather than folded into it.
function SecurityBadge() {
  const { securityStates, activeLocation } = useApp();
  const loc = activeLocation !== "both" ? activeLocation : "cabin";
  const state = securityStates?.[loc];
  const title = formatArmedTitle(state);

  if (!state) {
    return (
      <span className="security-badge security-unknown" title={title}>
        <ShieldAlert size={13} style={{ opacity: 0.5 }}/> Unknown
      </span>
    );
  }
  return state.armed ? (
    <span className="security-badge security-armed" title={title}>
      <Lock size={13}/> Armed
    </span>
  ) : (
    <span className="security-badge security-disarmed" title={title}>
      <Unlock size={13}/> Disarmed
    </span>
  );
}

// W-35 (Nate, 2026-10-04): tell the user when the system is armed Away while
// presence shows someone at that location. Never blocks or disables arming.
// The hub has no arm control (arming is the HA input_boolean or a Node-RED
// button), so this cannot hang off a click; it is derived from state the hub
// already holds: armed per location (/api/security) and the presence signals
// or, with no live signal, the manual profile.
//
// Exported for src/App.test.jsx. Who is detected at `location` right now.
// `detected` can be true with no names: the manual-profile fallback only
// says someone is there, not who.
export function peopleDetectedAt(location, { signals, autoDerived, profile }) {
  if (autoDerived) {
    const names = (signals || []).filter(s => s.present && s.location === location).map(s => s.personId);
    return { detected: names.length > 0, names };
  }
  const occupiedBy = { cabin: ["AT_CABIN", "BOTH_OCCUPIED"], home: ["AT_HOME", "BOTH_OCCUPIED"] };
  return { detected: (occupiedBy[location] || []).includes(profile), names: [] };
}

// Exported for tests. One entry per location that is armed with someone
// detected there. `key` changes with each arming (the armed signal's
// lastUpdated), so a dismissal holds for that arming only.
export function armedWhileOccupiedNotices({ securityStates, signals, autoDerived, profile }) {
  return Object.entries(securityStates || {})
    .filter(([, s]) => s && s.armed === true)
    .map(([location, s]) => ({ location, key: `${location}:${s.lastUpdated}`, ...peopleDetectedAt(location, { signals, autoDerived, profile }) }))
    .filter(n => n.detected);
}

// Presentational half (props in, markup out) so the wording and dismissal can
// be tested without the app shell. The wording says what the siren gate really
// does: an authorized user whose phone reads present suppresses the siren;
// anyone else who is there does not, and neither does a lost phone signal.
export function ArmedWhileOccupiedBanner({ notices, dismissed, onDismiss }) {
  const shown = (notices || []).filter(n => !(dismissed || []).includes(n.key));
  if (shown.length === 0) return null;
  return (
    <div className="armed-occupied-list">
      {shown.map(n => {
        const label = LOCATIONS[n.location]?.label || n.location;
        const who = n.names.length > 0 ? n.names.join(", ") : "someone";
        const verb = n.names.length > 1 ? "are" : "is";
        return (
          <div key={n.key} className="armed-occupied-notice" role="alert">
            <AlertTriangle size={16} className="armed-occupied-icon" aria-hidden="true" />
            <div className="armed-occupied-text">
              <strong>Armed while {who} {verb} detected at the {label}.</strong>{" "}
              If a door opens, the sirens will sound unless the system recognizes an authorized
              user as present. Anyone else who is here will set them off, and so will you if the
              system loses your phone. Disarm before staying.
            </div>
            <button type="button" className="armed-occupied-dismiss" onClick={() => onDismiss(n.key)}>
              Dismiss
            </button>
          </div>
        );
      })}
    </div>
  );
}

function ArmedWhileOccupiedNotice() {
  const { securityStates, presenceSignals, presenceAutoDerived, activeProfile } = useApp();
  const [dismissed, setDismissed] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem("armedOccupiedDismissed") || "[]"); }
    catch { return []; }
  });
  const dismiss = (key) => {
    const next = [...dismissed, key];
    setDismissed(next);
    try { sessionStorage.setItem("armedOccupiedDismissed", JSON.stringify(next)); } catch { /* per-viewer convenience only */ }
  };
  const notices = armedWhileOccupiedNotices({
    securityStates, signals: presenceSignals, autoDerived: presenceAutoDerived, profile: activeProfile,
  });
  return <ArmedWhileOccupiedBanner notices={notices} dismissed={dismissed} onDismiss={dismiss} />;
}

// ─── Navigation Rail ───────────────────────────────────────────────────────
export function NavRail({ active, onSelect, alertLevels = {}, children }) {
  const { themeId } = useTheme();
  const moreRef = useRef(null);
  useEffect(() => {
    if (!window.matchMedia) return;
    const desktop = window.matchMedia("(min-width: 601px)");
    const sync = () => { if (moreRef.current) moreRef.current.open = desktop.matches; };
    sync();
    desktop.addEventListener("change", sync);
    return () => desktop.removeEventListener("change", sync);
  }, []);
  const crestSrc = themeId === "asteroidcity" ? "/hodgson-crest-asteroidcity.svg" : "/hodgson-crest.svg";
  const primary = ["FAMILY_CONFIG", "DEVICE_MANAGER", "MONITORING", "CAMERA_EVENTS", "HELPDESK"];
  const secondary = PANELS.filter(p => !primary.includes(p.id));
  const moreLevel = secondary.some(p => alertLevels[p.id] === "critical") ? "critical"
    : secondary.some(p => alertLevels[p.id] === "warn") ? "warn" : null;
  const select = id => {
    if (moreRef.current && !window.matchMedia?.("(min-width: 601px)").matches) moreRef.current.open = false;
    onSelect(id);
  };
  const button = p => {
    const critical = alertLevels[p.id] === "critical";
    const warn = alertLevels[p.id] === "warn";
    const Icon = critical ? AlertTriangle : p.icon;
    return <button key={p.id} type="button" data-destination={p.id}
      className={["nav-item", active === p.id ? "nav-active" : "", critical ? "nav-critical" : warn ? "nav-warn" : ""].filter(Boolean).join(" ")}
      aria-current={active === p.id ? "page" : undefined}
      onClick={() => select(p.id)}
      title={`${p.label}${critical ? " — CRITICAL" : warn ? " — attention needed" : ""}`}>
      <Icon size={20} className={critical ? "nav-alert-icon nav-alert-critical" : warn ? "nav-alert-icon nav-alert-warn" : undefined} />
      <span className="nav-label">{p.label}</span>
      {warn && !critical && <span className="nav-badge nav-badge-warn" />}
    </button>;
  };
  return <nav className="nav-rail" aria-label="Main navigation">
    <img className="nav-logo" src={crestSrc} alt="" />
    {primary.map(id => button(PANELS.find(p => p.id === id)))}
    <details className="nav-more" ref={moreRef} onKeyDown={e => {
      if (e.key === "Escape" && !window.matchMedia?.("(min-width: 601px)").matches) { moreRef.current.open = false; moreRef.current.querySelector("summary").focus(); }
    }}>
      <summary className={["nav-item", secondary.some(p => p.id === active) ? "nav-active" : "", moreLevel ? `nav-${moreLevel}` : ""].filter(Boolean).join(" ")}
        aria-label={moreLevel ? `More — ${moreLevel === "critical" ? "CRITICAL alert" : "attention needed"}` : "More destinations"}
        title={moreLevel ? `More — ${moreLevel === "critical" ? "CRITICAL" : "attention needed"}` : "More destinations"}>
        {moreLevel === "critical" ? <AlertTriangle size={20} className="nav-alert-icon nav-alert-critical" /> : <span aria-hidden="true">•••</span>}
        <span className="nav-label">More</span>
        {moreLevel === "warn" && <span className="nav-badge nav-badge-warn" />}
      </summary>
      <div className="nav-more-items">{secondary.map(button)}</div>
    </details>
    {children}
  </nav>;
}

// ─── Root App ──────────────────────────────────────────────────────────────
export function App({ demoToken = null } = {}) { // exported for src/DemoAccess.test.jsx
  // ?panel=CAMERA_EVENTS in the URL opens directly to that panel — lets
  // Family Hub's "How's the cabin?" link-out jump straight to camera
  // activity instead of always landing on the default Monitoring panel.
  const [activePanel,    setActivePanel]    = useState(() => {
    const requested = new URLSearchParams(window.location.search).get("panel");
    return PANELS.some(p => p.id === requested) ? requested : "MONITORING";
  });
  // Lets a click on an active alert's "Open device" action land on that
  // exact device in Device Manager (the See -> Think -> Act path's "Act"
  // step -- see the current-conditions cards) instead of just switching
  // panels and leaving the person to re-find it. DeviceManagerPanel
  // consumes and clears this itself once it applies the selection, so it
  // never re-fires on an unrelated panel switch back to Device Manager.
  const [pendingDeviceFocus, setPendingDeviceFocus] = useState(null);
  // Same hand-off as pendingDeviceFocus, for the other half of an alert's
  // click-through (W-64): {kind: "workflow"|"rule", id}. WorkflowRow and
  // BuiltinRules consume and clear it once they scroll to + open the match.
  const [pendingRulesFocus, setPendingRulesFocus] = useState(null);
  const [activeLocation, setActiveLocation] = useState(() => readStoredLocation());
  useEffect(() => {
    try { localStorage.setItem(ACTIVE_LOCATION_KEY, activeLocation); } catch { /* storage unavailable: the choice just isn't remembered */ }
  }, [activeLocation]);
  // 2026-08-25: toolbar device-count toggle -- see countParentDevices'
  // own comment for why "157 devices" alone was misleading (every HA
  // sub-entity/service counted as its own device).
  const [deviceCountMode, setDeviceCountMode] = useState(() => localStorage.getItem("deviceCountMode") || "devices");
  useEffect(() => localStorage.setItem("deviceCountMode", deviceCountMode), [deviceCountMode]);
  const [devices,        setDevices]        = useState([]);
  const [workflows,      setWorkflows]      = useState([]);
  const [workflowsLoaded, setWorkflowsLoaded] = useState(false);
  const [config,         setConfig]         = useState({});
  const [connected,      setConnected]      = useState(false);
  const [apiError,       setApiError]       = useState(null); // { message, at } | null -- see refreshDevices
  // Moved ahead of useNavAlerts (2026-09-01) -- that hook now needs
  // cameraAuth.authedFetch, since /api/alerts/active requires a Google
  // token as of this same change. Purely a reordering of two independent
  // hook calls, safe under React's rules (neither's presence/count is
  // conditional).
  const googleAuth = useGoogleAuth();
  const demoAuth = useDemoAuth(demoToken);
  const cameraAuth = demoToken ? demoAuth : googleAuth;
  const isDemo = !!demoToken;
  // Usage tracking: the demo page is a SPA route that never reaches the backend, so one cheap
  // authenticated GET on mount (tagged) records that the link was opened.
  const demoAuthedFetch = demoAuth.authedFetch;
  useEffect(() => {
    if (!demoToken) return;
    demoAuthedFetch(`${LOCATIONS.cabin.apiBase}/api/dashboard/config`, { headers: { "X-Demo-Page-Open": "1" } })
      .catch(() => {});
  }, [demoToken, demoAuthedFetch]);
  const {
    alerts: activeAlerts,
    locations: activeAlertLocations,
    unavailableLocations: activeAlertUnavailableLocations,
    generatedAt: activeAlertsGeneratedAt,
  } = useNavAlerts(cameraAuth.authedFetch);
  // 2026-09-18: lifted from RulesPanel's subtree (see useAutomationAlerts'
  // own comment) so AlertControls' nav banner and StatusChecksCard share
  // one fetch/one truth for the total instead of computing it twice.
  const { alerts: automationAlerts, loading: automationAlertsLoading, unavailable: automationAlertsUnavailable } = useAutomationAlerts(activeLocation, cameraAuth.authedFetch);
  const { acknowledgments: alertAcknowledgments, refresh: refreshAlertAcknowledgments } = useAlertAcknowledgments(cameraAuth.authedFetch, "both");
  const alertLevels = navAlertLevelsFor(activeAlerts, activeLocation, automationAlerts, alertAcknowledgments);
  useHubLocations(); // merges GET /api/locations into LOCATIONS; re-renders this tree when it changes
  const { profile: activeProfile, setProfile, options: presenceOptions, autoDerived: presenceAutoDerived, signals: presenceSignals, freshness: presenceFreshness } = usePresence(cameraAuth.authedFetch);
  const securityStates = useSecurityState(cameraAuth.authedFetch);
  const { configs: displayConfigs, refetch: refreshDisplayConfigs } = useDisplayConfigs(activeProfile, cameraAuth.authedFetch);
  const lifecycleLabels = useLifecycleStateLabels(LOCATIONS.cabin.apiBase, cameraAuth.authedFetch);

  // locationCfg is null when "both" — individual components handle that case.
  const locationCfg = activeLocation !== "both" ? LOCATIONS[activeLocation] : null;

  // Found 2026-08-03 (external review): the "API offline" badge pinged
  // /actuator/health directly, which has no CORS configuration at all
  // (unlike every business endpoint, which carries @CrossOrigin) -- the
  // browser blocked reading that response every time regardless of
  // whether the backend was actually up, so the badge was permanently
  // wrong. Rather than add CORS to Actuator just to drive a status
  // badge, "connected" is now derived from whether the device fetch this
  // panel already depends on actually succeeded.
  //
  // Found 2026-08-07: "connected" required EVERY attempted fetch to
  // succeed, including home-hub's -- which is always going to fail
  // (isLocationDeployed() is false for it) until home-hub is actually
  // deployed. Viewing "Home" or "Both" therefore showed "API offline"
  // permanently regardless of cabin's real health. Only fetches for
  // *deployed* locations now count toward connected/apiError; an
  // undeployed location's fetch is still attempted (so its devices show
  // up the moment it does go live) but its failure is expected, not an
  // outage.
  const refreshDevices = useCallback(() => {
    // Fetch from cabin hub always; also fetch home hub when viewing home or both.
    //
    // Found 2026-09-12 (direct user report): Home has no backend of its own --
    // GET /api/devices always returns every location's devices from the one
    // shared cabin-backend, regardless of which location's apiBase it's
    // requested from (DeviceController.listDevices() has no location filter
    // at all -- see registry.visible()). Once VITE_HOME_API_BASE/hub_locations
    // pointed home.apiBase at that same real backend (this session's earlier
    // fix), cabin.apiBase and home.apiBase became the identical URL -- so
    // "both" mode was fetching that one endpoint twice and flattening two
    // full copies of every device together, silently doubling every count.
    // Deduping by apiBase (not by location label) fetches each distinct
    // backend exactly once no matter how many LOCATIONS entries point at it.
    const wantCabin = activeLocation === "cabin" || activeLocation === "both";
    const wantHome = activeLocation === "home" || activeLocation === "both";
    const basesToFetch = new Map();
    if (wantCabin) basesToFetch.set(LOCATIONS.cabin.apiBase, LOCATIONS.cabin);
    if (wantHome) basesToFetch.set(LOCATIONS.home.apiBase, LOCATIONS.home);
    const attempts = [...basesToFetch.entries()].map(([apiBase, loc]) => ({
      loc, promise:
        cameraAuth.authedFetch(`${apiBase}/api/devices`)
          .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
    }));
    Promise.allSettled(attempts.map(a => a.promise)).then(results => {
      const succeeded = results.filter(r => r.status === "fulfilled");
      // Every fetch failing (a blip during a toggle, a restart) must not wipe the list: that unmounted every
      // row and sent the person back to the top. Keep the last good data; apiError below says it is stale.
      if (succeeded.length > 0) { const next = succeeded.map(r => r.value).flat(); setDevices(prev => keepIfSameDevices(prev, next)); }

      const relevant = attempts
        .map((a, i) => ({ loc: a.loc, result: results[i] }))
        .filter(a => isLocationDeployed(a.loc));
      const relevantFailure = relevant.find(a => a.result.status === "rejected");

      setConnected(relevant.length === 0 || !relevantFailure);
      setApiError(relevantFailure
        ? { message: `${relevantFailure.loc.label}: ${relevantFailure.result.reason?.message || "unreachable"}`, at: new Date() }
        : null);
    });
  }, [activeLocation, cameraAuth.authedFetch]);

  useEffect(() => {
    refreshDevices();
    const apiBase = locationCfg?.apiBase || LOCATIONS.cabin.apiBase;
    fetch(`${apiBase}/api/dashboard/config`)
      .then(r => r.json()).then(setConfig).catch(() => {});
    const t = setInterval(refreshDevices, 15000);
    return () => clearInterval(t);
  }, [refreshDevices, locationCfg]);

  // Real WorkflowRule membership (see workflowsForDevice) -- same
  // per-location fetch shape as refreshDevices above, just a slower
  // refresh interval since workflows change far less often than device
  // state. GET /api/rules/workflows is unauthenticated/read-only (see
  // RulesController's own doc comment), so this needs no auth token.
  const refreshWorkflows = useCallback(() => {
    const attempts = [];
    if (activeLocation === "cabin" || activeLocation === "both") {
      attempts.push(fetch(`${LOCATIONS.cabin.apiBase}/api/rules/workflows`)
        .then(r => r.ok ? r.json() : []).catch(() => []));
    }
    if (activeLocation === "home" || activeLocation === "both") {
      attempts.push(fetch(`${LOCATIONS.home.apiBase}/api/rules/workflows`)
        .then(r => r.ok ? r.json() : []).catch(() => []));
    }
    Promise.all(attempts).then(results => {
      const next = results.flat();
      setWorkflows(prev => keepIfSame(prev, next));
      setWorkflowsLoaded(true);
    });
  }, [activeLocation]);

  useEffect(() => {
    refreshWorkflows();
    const t = setInterval(refreshWorkflows, 30000);
    return () => clearInterval(t);
  }, [refreshWorkflows]);

  const locationLabel = activeLocation === "both"
    ? "Cabin + Home"
    : (LOCATIONS[activeLocation]?.label || "Hub");

  // Found 2026-09-12 (direct user report): the toolbar's device-count
  // toggle read the raw `devices` array directly, which -- since
  // GET /api/devices always returns every location's devices from the one
  // shared cabin-backend (see refreshDevices' own comment above) -- meant
  // the two numbers never changed no matter which location tab was active.
  // DeviceManagerPanel already solved exactly this for its own list
  // (locDevices, found 2026-08-08); the toolbar count just never got the
  // same filter applied.
  const toolbarDevices = activeLocation === "both"
    ? devices
    : devices.filter(d => !d.location || d.location === activeLocation);

  if (isDemo && cameraAuth.demoInactive) return <DemoInactive />;

  return (
    <AppContext.Provider value={{
      devices, config, refreshDevices,
      workflows, refreshWorkflows,
      activeLocation, locationCfg,
      activeAlerts, activeAlertLocations, activeAlertUnavailableLocations, activeAlertsGeneratedAt,
      automationAlerts, automationAlertsLoading, automationAlertsUnavailable,
      alertAcknowledgments, refreshAlertAcknowledgments,
      activeProfile, setProfile, presenceOptions, presenceAutoDerived, presenceSignals, presenceFreshness,
      securityStates,
      displayConfigs, refreshDisplayConfigs,
      lifecycleLabels,
      setActivePanel,
      pendingDeviceFocus, setPendingDeviceFocus,
      pendingRulesFocus, setPendingRulesFocus, workflowsLoaded,
    }}>
      <div className="app-shell">
        <NavRail active={activePanel} onSelect={setActivePanel} alertLevels={alertLevels} />
        <main className="main-area">
          {isDemo && <DemoBanner />}
          <div className="main-toolbar">
            <span className="platform-name">{locationLabel} — Orchestration Hub</span>
            <div className="toolbar-right">
              <LocationSwitcher active={activeLocation} onChange={setActiveLocation} />
              {!isDemo && <PresenceToggle />}
              {!isDemo && <SecurityBadge />}
              <ThemeSwitcher />
              <KioskControls />
              {connected ? (
                <span className="api-status api-ok">
                  <CheckCircle size={12}/> API
                </span>
              ) : !cameraAuth.signedIn && cameraAuth.configured ? (
                // Found 2026-09-04 (direct user report): this badge used to
                // always link straight to /actuator/health, with no path
                // to actually fix anything -- unhelpful for the one cause
                // that's actually common now that /api/devices and
                // /api/alerts are public again (see WebConfig): a
                // still-gated call (e.g. a write action) failing because
                // nobody's signed in. Offer sign-in first since it's the
                // one-click fix; the diagnostic link is still one click
                // away for a signed-in caller below.
                <button type="button" className="api-status api-err" onClick={cameraAuth.signIn}
                  title={apiError ? `${apiError.message} (as of ${apiError.at.toLocaleTimeString()}) — click to sign in` : "click to sign in"}>
                  <AlertTriangle size={12}/> API offline — Sign in
                </button>
              ) : (
                <a
                  className="api-status api-err"
                  href={`${(locationCfg || LOCATIONS.cabin).apiBase}/actuator/health`}
                  target="_blank"
                  rel="noreferrer"
                  title={apiError
                    ? `${apiError.message} (as of ${apiError.at.toLocaleTimeString()}) — click to open /actuator/health`
                    : "click to open /actuator/health"}
                >
                  <AlertTriangle size={12}/> API offline
                </a>
              )}
              <div className="device-count-toggle">
                <button
                  className={`dc-btn ${deviceCountMode === "devices" ? "dc-active" : ""}`}
                  onClick={() => setDeviceCountMode("devices")}
                  title="Parent devices -- not itself a child of another device"
                >
                  {countParentDevices(toolbarDevices)} devices
                </button>
                <button
                  className={`dc-btn ${deviceCountMode === "services" ? "dc-active" : ""}`}
                  onClick={() => setDeviceCountMode("services")}
                  title="Every discovered device/service, including each entity of a multi-service device"
                >
                  {toolbarDevices.length} device services
                </button>
              </div>
            </div>
          </div>
          {!isDemo && <ArmedWhileOccupiedNotice />}
          <div className="panel-area">
            {isDemo && DEMO_HIDDEN_PANELS.has(activePanel) && (
              <DemoHiddenPanel title={PANELS.find(p => p.id === activePanel)?.label} />
            )}
            {isDemo && activePanel === "CAMERA_EVENTS" && (
              <div className="panel-content">
                <div className="panel-header-bar"><h2>Camera Events</h2></div>
                <DemoCameraCards devices={toolbarDevices} />
              </div>
            )}
            {!isDemo && activePanel === "FAMILY_HUB"     && <FamilyHubPanel auth={cameraAuth} />}
            {activePanel === "FAMILY_CONFIG"  && <FamilyConfigPanel auth={cameraAuth} />}
            {activePanel === "DEVICE_MANAGER" && <DeviceManagerPanel auth={cameraAuth} />}
            {activePanel === "MONITORING"     && <MonitoringPanel active={true} auth={cameraAuth} />}
            {activePanel === "RULES_ENGINE"   && <RulesPanel auth={cameraAuth} />}
            {!isDemo && activePanel === "CAMERA_EVENTS"  && <CameraEventsPanel auth={cameraAuth} />}
            {!isDemo && activePanel === "OPPORTUNITY_MAP" && <OpportunityMapPanel auth={cameraAuth} />}
            {!isDemo && activePanel === "HELPDESK"       && <HelpdeskPanel auth={cameraAuth} />}
            {!isDemo && <UnicornPongEntry />}
          </div>
        </main>
      </div>
    </AppContext.Provider>
  );
}

// ─── Demo Access (D22) ─────────────────────────────────────────────────────
// /demo/{token}: the full <App/>, read-only, for a prospective partner or
// on-site party with no account (UC-9). The backend does the real work --
// DemoAccessFilter denies by default and DemoRedactor rewrites presence-
// class devices to "hidden for Demo viewers" -- so this side only has to
// (a) send the token as a header on every request, never as ?t= (R-DM-2),
// (b) show the banner, and (c) render placeholders where a panel's data
// is denied outright (cameras, family, opportunities, Ask).
export const HIDDEN_FOR_DEMO = "hidden for Demo viewers";
export const DEMO_BANNER_TEXT = "Demo view: read-only. Items marked 'hidden for Demo viewers' are working in the live system but not viewable while previewing.";
const DEMO_CAMERA_BODY = "hidden for Demo viewers: working in the live system, not viewable while previewing.";
const DEMO_INACTIVE_TEXT = "This link is no longer active. Access links are time-limited by design. Contact the person who shared it if you still need access.";
// Panels whose every route is DENY for a demo token (DemoAccessPolicy).
export const DEMO_HIDDEN_PANELS = new Set(["FAMILY_HUB", "OPPORTUNITY_MAP", "HELPDESK"]);

function isOwnApiUrl(url) {
  const u = typeof url === "string" ? url : url?.url;
  if (!u) return false;
  return Object.values(LOCATIONS).some(loc => loc?.apiBase && u.startsWith(loc.apiBase)) || u.startsWith("/api/");
}

// Some existing callers use a bare fetch() for open (D14) routes -- dashboard
// config, rules/workflows, frigate-metrics. In demo mode every call to this
// app's own API must carry the demo token so it is classified and redacted
// server-side, not served as an anonymous caller's unredacted response.
// Installed once, before <App/> mounts, and only on /demo/*.
export function installDemoFetch(token) {
  if (window.__cabinDemoFetchInstalled) return;
  const original = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    if (!isOwnApiUrl(input)) return original(input, init);
    const headers = new Headers(init.headers || (typeof input !== "string" ? input.headers : undefined) || {});
    headers.set("Authorization", `CabinToken ${token}`);
    return original(input, { ...init, headers });
  };
  window.__cabinDemoFetchInstalled = true;
}

// Same shape useGoogleAuth() returns, so every panel works unchanged:
// signedIn is true (panels render their content rather than a SignInGate),
// signIn is absent (no sign-in control anywhere), and authedFetch sends
// `Authorization: CabinToken {token}`.
export function useDemoAuth(token) {
  const [inactive, setInactive] = useState(false);
  const authedFetch = useCallback((url, options = {}) => {
    const headers = { ...(options.headers || {}), Authorization: `CabinToken ${token}` };
    return trustedApiFetch(url, { ...options, headers }).then(res => {
      if (res.status === 401) setInactive(true);
      return res;
    });
  }, [token]);
  return useMemo(() => ({
    demo: true, demoInactive: inactive,
    accessToken: null, cabinSessionToken: null, userEmail: null,
    signedIn: !!token, managedUserRole: "VIEWER", sessionExpired: false,
    signIn: undefined, signOut: () => {}, authedFetch, configured: false,
  }), [token, inactive, authedFetch]);
}

export function DemoBanner() {
  return (
    <div className="demo-banner" role="status">
      <Eye size={14} /> {DEMO_BANNER_TEXT}
    </div>
  );
}

// R-DM-7: one card per camera in its normal position -- status badge from
// the (redacted) device row, no name, no <img>/<video>.
export function DemoCameraCards({ devices, title = "Cameras" }) {
  const cameras = (devices || []).filter(d => d.type === "CAMERA");
  return (
    <div className="embed-section demo-camera-section">
      <div className="embed-label">{title}</div>
      <div className="camera-health-grid">
        {cameras.length === 0 ? (
          <div className="camera-health-tile demo-camera-card">
            <Camera size={16} />
            <span className="camera-health-name">{HIDDEN_FOR_DEMO}</span>
            <span className="config-hint">{DEMO_CAMERA_BODY}</span>
          </div>
        ) : cameras.map(c => (
          <div key={c.deviceId} className="camera-health-tile demo-camera-card">
            <Camera size={16} />
            <span className="camera-health-name">{HIDDEN_FOR_DEMO}</span>
            <span className={`state-badge ${stateColor(c.state)}`}>{c.state}</span>
            <span className="config-hint">{DEMO_CAMERA_BODY}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DemoHiddenPanel({ title }) {
  return (
    <div className="panel-content">
      <div className="panel-header-bar"><h2>{title}</h2></div>
      <div className="demo-hidden-panel">
        <Lock size={16} />
        <p className="config-desc">Hidden for Demo viewers. Working in the live system, not viewable while previewing.</p>
      </div>
    </div>
  );
}

function DemoInactive() {
  return (
    <div className="guest-view">
      <h1>Demo link</h1>
      <p>{DEMO_INACTIVE_TEXT}</p>
    </div>
  );
}

// ─── Guest view (Tier 1 share links) ──────────────────────────────────────
// Renders instead of the normal signed-in App() when the URL is
// /view/{token} -- see CabinAccessTokenService's own doc and the plan's
// "Guest Access Model" section. No Google sign-in, no nav rail, no config
// -- a deliberately narrow, read-only summary for someone without a Google
// account (e.g. an insurance adjuster) who was handed this exact link.
// Every fetch appends ?t={token}; GoogleAuthInterceptor's guest-token path
// enforces read-only + scope server-side regardless of what this
// component asks for -- this UI is not the security boundary, the backend
// check is. cabin's own nginx.conf already SPA-falls-back every path to
// index.html, so no server-side routing change was needed for this URL to
// reach React at all.
export function GuestDashboard({ token }) { // exported for src/App.test.jsx
  const [dashboardConfig, setDashboardConfig] = useState(null);
  const [devices, setDevices] = useState(null);
  const [alerts, setAlerts] = useState(null);
  const [telemetryHistory, setTelemetryHistory] = useState(null);
  const [tokenInvalid, setTokenInvalid] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const apiBase = LOCATIONS.cabin.apiBase;
    const withToken = (url) => `${url}${url.includes("?") ? "&" : "?"}t=${encodeURIComponent(token)}`;

    // Bug #1: this used to be a single Promise.all over exactly two
    // hardcoded endpoints (devices, alerts), so ANY token scope other than
    // {device_states + alerts_read} together tripped the shared .catch and
    // showed "invalid link" for a perfectly valid, just differently-scoped
    // token. Each scope's data is now fetched independently: a 401 means
    // the token itself is invalid/expired/revoked (GoogleAuthInterceptor
    // checks that before scope, so it's unambiguous); a 403 just means this
    // link's scope doesn't cover that section, which is expected and must
    // not show an error at all -- the section simply stays empty.
    const fetchScoped = (url) => fetch(withToken(url)).then(r => {
      if (r.status === 401) { setTokenInvalid(true); return null; }
      if (!r.ok) return null;
      return r.json();
    }).catch(() => null);

    const loadTelemetryHistory = async () => {
      const fields = await fetchScoped(`${apiBase}/api/events/reported-fields`);
      if (!fields) return;
      // A handful of representative device/field combos is enough for a
      // read-only guest summary -- not every device's every field.
      const entries = Object.entries(fields).filter(([, f]) => f.length > 0).slice(0, 5);
      const points = await Promise.all(entries.map(async ([deviceId, deviceFields]) => {
        const field = deviceFields[0];
        const response = await fetchScoped(`${apiBase}/api/events/telemetry-history?deviceId=${encodeURIComponent(deviceId)}&field=${encodeURIComponent(field)}&days=7`);
        const data = response?.points;
        return Array.isArray(data) ? { deviceId, field, data } : null;
      }));
      setTelemetryHistory(points.filter(Boolean));
    };

    Promise.all([
      fetchScoped(`${apiBase}/api/dashboard/config`).then(setDashboardConfig),
      fetchScoped(`${apiBase}/api/devices`).then(setDevices),
      fetchScoped(`${apiBase}/api/alerts/active`).then(setAlerts),
      loadTelemetryHistory(),
    ]).finally(() => setLoaded(true));
  }, [token]);

  if (tokenInvalid) {
    return (
      <div className="guest-view">
        <h1>Cabin Conditions</h1>
        <p>This link can't be opened. Contact the cabin owner.</p>
      </div>
    );
  }

  if (!loaded) {
    return <div className="guest-view"><h1>Cabin Conditions</h1><p className="config-hint">Loading…</p></div>;
  }

  const nothingGranted = !dashboardConfig && !devices && !alerts && !(telemetryHistory && telemetryHistory.length > 0);

  return (
    <div className="guest-view">
      <h1>{dashboardConfig?.platformName || "Cabin Conditions"}</h1>
      <p className="config-hint">Read-only view of cabin conditions.</p>

      {nothingGranted && (
        <p className="config-hint">There is nothing to show right now. Contact the cabin owner.</p>
      )}

      {alerts && alerts.length > 0 && (
        <section className="guest-section">
          <h2>Active Alerts</h2>
          {alerts.map(a => (
            <div key={a.id} className="guest-alert-row">
              <strong>{a.severity}</strong> — {a.message || a.eventType}
              <span className="config-hint">{new Date(a.timestamp || a.occurredAt).toLocaleString()}</span>
            </div>
          ))}
        </section>
      )}

      {devices && (
        <section className="guest-section">
          <h2>Devices</h2>
          {devices.map(d => (
            <div key={d.deviceId} className="guest-device-row">
              <span>{d.name}</span>
              <span className={`state-badge ${stateColor(d.state)}`}>{d.state}</span>
              <span className="config-hint">{d.location} · last seen {d.lastSeen ? new Date(d.lastSeen).toLocaleString() : "—"}</span>
            </div>
          ))}
        </section>
      )}

      {telemetryHistory && telemetryHistory.length > 0 && (
        <section className="guest-section">
          <h2>Recent Readings</h2>
          {telemetryHistory.map(({ deviceId, field, data }) => {
            const latest = [...data].reverse().find(p => p.avg != null);
            return (
              <div key={`${deviceId}-${field}`} className="guest-device-row">
                <span>{deviceId} — {field}</span>
                <span className="config-hint">{latest ? `avg ${formatReading(field, latest.avg)} on ${dayBucketLabel(latest.day)} (${DAY_BUCKET_ZONE} day)` : "no data yet"}</span>
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}

// /auth/magic/{token} -- Tier 2 (D12, WSJF #3): a managed user's browser
// lands here right after clicking their emailed magic link.
// ManagedUserService.invite() builds this exact URL. Public POST (see
// ManagedUsersController's own doc) -- a managed user by definition has no
// Google account, so this can never require one. On success, writes the
// returned ManagedSession token+role+email straight into the same
// localStorage keys useGoogleAuth() reads on mount, then does a full
// navigation back to "/" so <App/> mounts fresh and picks it up through
// its ordinary lazy-init path -- same reasoning GuestDashboard's own
// separate-root-render split already established for /view/{token}: this
// runs in a completely different render tree than <App/>'s useGoogleAuth()
// instance, so writing shared storage + reloading is simpler and more
// robust than trying to thread state across that boundary live.
export function MagicLinkLanding({ token }) { // exported for src/App.test.jsx
  const [status, setStatus] = useState("ready"); // ready | consuming | error
  const [error, setError] = useState(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  // W-138 G4: the link is consumed on Continue, not on load.
  const continueSignIn = () => {
    setStatus("consuming");
    fetch(`${LOCATIONS.cabin.apiBase}/api/managed-users/magic/${encodeURIComponent(token)}/consume`, { method: "POST" })
      .then(async r => {
        const body = await r.json().catch(() => ({}));
        if (!alive.current) return;
        if (!r.ok || body.error || !body.sessionToken) {
          setError(body.error || "This link is invalid, expired, already used, or the account is no longer active");
          setStatus("error");
          return;
        }
        localStorage.setItem(MANAGED_SESSION_TOKEN_KEY, body.sessionToken);
        localStorage.setItem(MANAGED_SESSION_EMAIL_KEY, body.email);
        localStorage.setItem(MANAGED_SESSION_ROLE_KEY, body.role);
        if (body.expiresAt) localStorage.setItem(MANAGED_SESSION_EXPIRES_KEY, String(new Date(body.expiresAt).getTime()));
        window.location.href = "/";
      })
      .catch(() => {
        if (alive.current) { setError("Couldn't reach the cabin server. Check your connection and try the link again."); setStatus("error"); }
      });
  };

  if (status === "error") {
    return (
      <div className="guest-view">
        <h1>Sign-in link</h1>
        <p>{error}</p>
        <p className="config-hint">Contact the person who invited you for a fresh link.</p>
      </div>
    );
  }

  if (status === "consuming") {
    return (
      <div className="guest-view">
        <h1>Sign-in link</h1>
        <p className="config-hint">Signing you in…</p>
      </div>
    );
  }

  return (
    <div className="guest-view">
      <h1>Sign-in link</h1>
      <p className="config-hint">Press Continue to sign in on this device. The link works once.</p>
      <button type="button" className="btn-primary" onClick={continueSignIn}>Continue</button>
    </div>
  );
}

// Guarded so this module can be imported for its exported pure functions
// (isCameraEvent, mergeHubLocations) from a unit test without a real
// index.html/#root present -- see src/App.test.jsx. Always truthy in the
// actual app (index.html always has <div id="root">).
const rootEl = document.getElementById("root");
if (rootEl) {
  const guestMatch = window.location.pathname.match(/^\/view\/([^/]+)/);
  const demoMatch = window.location.pathname.match(/^\/demo\/([^/]+)/);
  if (demoMatch) installDemoFetch(decodeURIComponent(demoMatch[1]));
  const magicMatch = window.location.pathname.match(/^\/auth\/magic\/([^/]+)/);
  const roofMatch = window.location.pathname.match(/^\/roof\/([^/]+)/);
  createRoot(rootEl).render(
    <ThemeProvider>
      {guestMatch ? <GuestDashboard token={guestMatch[1]} />
        : demoMatch ? <App demoToken={decodeURIComponent(demoMatch[1])} />
        : magicMatch ? <MagicLinkLanding token={magicMatch[1]} />
        : roofMatch ? <div className="guest-view roof-shell"><RoofSpecPage token={roofMatch[1]} apiBase={LOCATIONS.cabin.apiBase} /></div>
        : <App />}
    </ThemeProvider>
  );
}
