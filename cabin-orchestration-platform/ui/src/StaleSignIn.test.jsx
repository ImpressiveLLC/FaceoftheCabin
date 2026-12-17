// A sign-in finishes in steps: token callback, profile read, session exchange. A step may write only while its attempt is current.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { openSharedSession, sessionKey } from "./sharedSession";
import { AppContext, MagicLinkLanding, RulesPanel, endAcknowledgmentSession, useGoogleAuth } from "./App.jsx";

afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); sessionStorage.clear(); localStorage.clear(); delete window.google;
  endAcknowledgmentSession();
});

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const record = () => JSON.parse(localStorage.getItem(sessionKey));
const base = import.meta.env.VITE_CABIN_API_BASE || "http://cabin-hub:8090";
const mail = (t) => `${t.toLowerCase()}@example.test`;

function setup() {
  vi.stubEnv("VITE_CABIN_GOOGLE_CLIENT_ID", "synthetic-client");
  const callbacks = [];
  window.google = { accounts: { oauth2: { initTokenClient: ({ callback }) => ({ requestAccessToken() { callbacks.push(callback); } }) } } };
  const profile = {}, exchange = {}, sent = [];
  let status = 200;
  vi.stubGlobal("fetch", vi.fn((input, init) => {
    const url = String(input?.url ?? input);
    const token = (init?.headers?.Authorization || "").replace("Bearer ", "");
    if (url.includes("userinfo")) return new Promise((resolve, reject) => { profile[token] = { resolve, reject }; });
    if (url.endsWith("/api/auth/session")) return new Promise(resolve => { exchange[token] = resolve; });
    if (url.endsWith("/revoke")) return Promise.resolve(json({}));
    sent.push(init?.headers?.Authorization ?? null);
    return Promise.resolve(json({}, status));
  }));
  const hook = renderHook(() => useGoogleAuth());
  const auth = () => hook.result.current;
  const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
  const step = (fn) => act(async () => { fn(); await flush(); });
  const t = {
    auth, step, flush, exchange, profile,
    ask: async () => { await step(() => auth().signIn()); return callbacks[callbacks.length - 1]; },
    token: (value, callback = callbacks[callbacks.length - 1]) => step(() => { callback({ access_token: value, expires_in: 3600 }); }),
    out: () => step(() => auth().signOut()),
    profileOk: (v) => step(() => profile[v].resolve(json({ email: mail(v) }))),
    profileFails: (v) => step(() => profile[v].reject(new TypeError("synthetic"))),
    exchangeOk: (v) => step(() => exchange[v]?.(json({ token: `cabin-of-${v}`, expiresAt: new Date(Date.now() + 86400000).toISOString() }))),
    exchangeFails: (v) => step(() => exchange[v](json({}, 503))),
    signInFully: async (v) => { await t.ask(); await t.token(v); await t.profileOk(v); await t.exchangeOk(v); },
    reject401: async () => { status = 401; await step(() => { auth().authedFetch(`${base}/api/rules`); }); status = 200; },
    expectState: async ({ header, email, google = null, cabin = null, cabinEmail = null }) => {
      await step(() => { auth().authedFetch(`${base}/api/rules`); });
      expect({
        header: sent[sent.length - 1], email: auth().userEmail, signedIn: auth().signedIn,
        google: sessionStorage.getItem("cabinAccessToken"), sessionEmail: sessionStorage.getItem("cabinUserEmail"),
        cabin: (record()?.cabin?.token ?? null), cabinEmail: (record()?.cabin?.email ?? null),
      }).toEqual({ header, email, signedIn: header !== null, google, sessionEmail: google && email, cabin, cabinEmail });
    },
  };
  return t;
}

function useLockMode(locked) {
  let tail = Promise.resolve();
  const locks = locked ? { request: (_, fn) => (tail = tail.then(fn, fn)) } : undefined;
  vi.stubGlobal("navigator", { locks });
}

describe.each([false, true])("W-247 S3 sign-out locks=%s", locked => {
  beforeEach(() => useLockMode(locked));
  const revokes = () => fetch.mock.calls.filter(([url]) => String(url).endsWith("/api/auth/session/revoke"));

  it("16: revokes the accepted exchange before the next render", async () => {
    const t = setup();
    await t.signInFully("A");
    const callback = await t.ask();
    await act(async () => {
      const pending = callback({ access_token: "B", expires_in: 3600 });
      await t.flush(); // Wait for the retirement lock, still inside the same act/render.
      t.profile.B.resolve(json({ email: mail("B") }));
      await pending;
      t.exchange.B(json({ token: "cabin-of-B", expiresAt: new Date(Date.now() + 86400000).toISOString() }));
      await t.flush();
      expect(record().cabin.token).toBe("cabin-of-B");
      expect(t.auth().cabinSessionToken).toBe("cabin-of-A");
      t.auth().signOut();
    });
    expect(revokes()).toHaveLength(1);
    expect(JSON.parse(revokes()[0][1].body)).toEqual({ token: "cabin-of-B" });
  });

  it("17: skips revoke with no cabin token", async () => {
    const t = setup();
    await t.ask(); await t.token("A");
    await t.out();
    expect(revokes()).toHaveLength(0);
  });
});

const signedOut = { header: null, email: null };
const full = (v) => ({ header: `CabinSession cabin-of-${v}`, email: mail(v), google: v, cabin: `cabin-of-${v}`, cabinEmail: mail(v) });
const googleOnly = (v, email = mail(v)) => ({ header: `Bearer ${v}`, email, google: v });

describe("completions from a sign-in that is no longer current", () => {
  it("T1: the token callback lands after sign-out", async () => {
    const t = setup();
    await t.ask(); await t.out();
    await t.token("A");
    await t.expectState(signedOut);
    expect(t.profile.A).toBeUndefined();
  });
  it("P1: the profile lands after sign-out, and no exchange is started", async () => {
    const t = setup();
    await t.ask(); await t.token("A"); await t.out();
    await t.profileOk("A");
    await t.expectState(signedOut);
    expect(t.exchange.A).toBeUndefined();
  });
  it("the profile request fails after sign-out: the fallback starts no exchange", async () => {
    const t = setup();
    await t.ask(); await t.token("A"); await t.out();
    await t.profileFails("A");
    await t.expectState(signedOut);
    expect(t.exchange.A).toBeUndefined();
  });
  it("sign-out while the profile body is still being read", async () => {
    const t = setup();
    await t.ask(); await t.token("A");
    let body;
    await t.step(() => t.profile.A.resolve({ json: () => new Promise(r => { body = r; }) }));
    await t.out();
    await t.step(() => body({ email: mail("A") }));
    await t.expectState(signedOut);
    expect(t.exchange.A).toBeUndefined();
  });
  it("P2: the profile lands after someone else has signed in", async () => {
    const t = setup();
    await t.ask(); await t.token("A"); await t.out();
    await t.signInFully("B");
    await t.profileOk("A");
    await t.expectState(full("B"));
    expect(t.exchange.A).toBeUndefined();
  });
  it("E1: the exchange lands after sign-out", async () => {
    const t = setup();
    await t.ask(); await t.token("A"); await t.profileOk("A"); await t.out();
    await t.exchangeOk("A");
    await t.expectState(signedOut);
  });
  it("sign-out while the exchange body is still being read", async () => {
    const t = setup();
    await t.ask(); await t.token("A"); await t.profileOk("A");
    let body;
    await t.step(() => t.exchange.A({ ok: true, json: () => new Promise(r => { body = r; }) }));
    await t.out();
    await t.step(() => body({ token: "cabin-of-A", expiresAt: new Date(Date.now() + 86400000).toISOString() }));
    await t.expectState(signedOut);
  });
  it("E2: the exchange lands after sign-out and someone else signing in", async () => {
    const t = setup();
    await t.ask(); await t.token("A"); await t.profileOk("A"); await t.out();
    await t.signInFully("B");
    await t.exchangeOk("A");
    await t.expectState(full("B"));
  });
  it("E3: the exchange lands after someone else signed in without a sign-out", async () => {
    const t = setup();
    await t.ask(); await t.token("A"); await t.profileOk("A");
    await t.signInFully("B");
    await t.exchangeOk("A");
    await t.expectState(full("B"));
  });
  it("an older popup answers after a newer one was opened", async () => {
    const t = setup();
    const older = await t.ask();
    await t.ask();
    await t.token("A", older);
    await t.expectState(signedOut);
  });
  it("the credential is rejected while its profile is still in flight", async () => {
    const t = setup();
    await t.ask(); await t.token("A");
    await t.reject401();
    await t.profileOk("A");
    await t.expectState(signedOut);
    expect(t.auth().sessionExpired).toBe(true);
    expect(t.exchange.A).toBeUndefined();
  });
});

describe("accepting a new sign-in over an existing one", () => {
  it("the previous cabin session and email are gone while the new profile is pending", async () => {
    const t = setup();
    await t.signInFully("A");
    await t.ask(); await t.token("B");
    await t.expectState(googleOnly("B", null));
  });
  it("they stay gone while the new exchange is pending", async () => {
    const t = setup();
    await t.signInFully("A");
    await t.ask(); await t.token("B"); await t.profileOk("B");
    await t.expectState(googleOnly("B"));
  });
  it("they stay gone when the new exchange fails", async () => {
    const t = setup();
    await t.signInFully("A");
    await t.ask(); await t.token("B"); await t.profileOk("B"); await t.exchangeFails("B");
    await t.expectState(googleOnly("B"));
  });
  it("they stay gone when the new profile fails", async () => {
    const t = setup();
    await t.signInFully("A");
    await t.ask(); await t.token("B"); await t.profileFails("B"); await t.exchangeFails("B");
    await t.expectState(googleOnly("B", null));
  });
  it("a stored managed session does not come back under the new sign-in", async () => {
    localStorage.setItem(sessionKey, JSON.stringify({
      rev: 3, nonce: "managed", managed: {
        token: "M", role: "HOUSEHOLD_MEMBER", email: mail("M"), expiresAt: Date.now() + 86400000,
      },
    }));
    const t = setup();
    expect(t.auth().managedUserRole).toBe("HOUSEHOLD_MEMBER");
    await t.ask(); await t.token("B");
    expect(t.auth().managedUserRole).toBeNull();
    expect(record().empty).toBe(true);
  });
  it("the previous viewer's kept Status Checks failure is retired", async () => {
    const t = setup();
    const alert = { alertId: "device:a:sample", sourceDeviceId: "a", location: "cabin", severity: "WARN", condition: "MISSED_CHECKIN", title: "Alpha sensor silent", detail: "Synthetic." };
    const auth = { authedFetch: (url, init) => init?.method === "POST" ? Promise.resolve(json({}, 500)) : new Promise(() => {}) };
    render(<AppContext.Provider value={{ activeLocation: "cabin", activeAlertLocations: ["cabin"], activeAlerts: [alert], alertAcknowledgments: [], refreshAlertAcknowledgments: () => {} }}>
      <RulesPanel auth={auth} />
    </AppContext.Provider>);
    fireEvent.click(screen.getByRole("button", { name: "See more" }));
    await t.step(() => fireEvent.click(screen.getByRole("button", { name: "Ignore for now" })));
    expect(screen.getByRole("alert").textContent).toContain("HTTP 500");
    await t.ask(); await t.token("B");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("what still works", () => {
  it("an uninterrupted sign-in, then sign-out", async () => {
    const t = setup();
    await t.signInFully("A");
    await t.expectState(full("A"));
    await t.out();
    await t.expectState(signedOut);
  });
  it("a profile failure still exchanges the token", async () => {
    const t = setup();
    await t.ask(); await t.token("A"); await t.profileFails("A");
    expect(t.exchange.A).toBeTypeOf("function");
  });
  it("a cancelled popup leaves a valid session alone", async () => {
    const t = setup();
    await t.signInFully("A");
    const callback = await t.ask();
    await t.step(() => { callback({ error: "popup_closed" }); });
    await t.expectState(full("A"));
  });
  it("opening a popup does not cancel the current sign-in's own exchange", async () => {
    const t = setup();
    await t.ask(); await t.token("A"); await t.profileOk("A");
    const own = t.exchange.A;
    const callback = await t.ask();
    await t.step(() => { callback({ error: "popup_closed" }); });
    expect(t.exchange.A).toBe(own);
    await t.exchangeOk("A");
    await t.expectState(full("A"));
  });
  it("a current 401 on the old session does not cancel a newer popup", async () => {
    const t = setup();
    await t.signInFully("A");
    const callback = await t.ask();
    await t.reject401();
    expect(t.auth().sessionExpired).toBe(true);
    await t.token("B", callback); await t.profileOk("B"); await t.exchangeOk("B");
    await t.expectState(full("B"));
  });
  it("the same person signing in again", async () => {
    const t = setup();
    await t.signInFully("A");
    await t.signInFully("A");
    await t.expectState(full("A"));
  });
});

// W-247 S1: two hooks, one localStorage. Switch only at settled steps or while
// A's exchange is explicitly held. No real browser events or network.
describe.each([false, true])("W-247 S1 locks=%s", locked => {
  beforeEach(() => useLockMode(locked));
  const shared = record;

  function seedRecovery(kind) {
    const expiry = String(Date.now() + 3600000);
    sessionStorage.setItem("cabinAccessToken", "unbound");
    sessionStorage.setItem("cabinUserEmail", mail("old"));
    sessionStorage.setItem("cabinTokenExpiresAt", expiry);
    localStorage.setItem("cabinSessionToken", "old-cabin");
    localStorage.setItem("cabinSessionEmail", mail("old"));
    localStorage.setItem("cabinSessionExpiresAt", expiry);
    if (kind === "malformed") localStorage.setItem(sessionKey, "{");
    else {
      localStorage.setItem("managedSessionToken", "old-managed");
      localStorage.setItem("managedSessionExpiresAt", expiry);
      localStorage.setItem("managedSessionEmail", mail("other"));
      localStorage.setItem("managedSessionRole", "HOUSEHOLD_MEMBER");
    }
  }

  for (const kind of ["ambiguous", "malformed"]) {
    it(kind + ": sign out once, never send an old credential, then persist a fresh sign-in", async () => {
      seedRecovery(kind);
      const a = setup();
      expect(a.auth()).toMatchObject({ signedIn: false, userEmail: null, sessionExpired: false });
      await a.expectState(signedOut);
      expect(sessionStorage.length).toBe(0);
      expect(localStorage.length).toBe(1);
      const tombstone = record();
      expect(tombstone).toEqual({ rev: 1, nonce: expect.any(String), empty: true });
      expect(fetch.mock.calls.some(([url]) => String(url).endsWith("/revoke"))).toBe(false);
      // An old client repopulating a legacy key cannot resurrect either identity.
      localStorage.setItem("cabinSessionToken", "stale");
      localStorage.setItem("cabinSessionExpiresAt", String(Date.now() + 3600000));
      const fresh = setup();
      await fresh.expectState(signedOut);
      expect(record()).toEqual(tombstone);
      await fresh.signInFully("N");
      await setup().expectState(full("N"));
      expect(record().rev).toBeGreaterThan(tombstone.rev);
    });

    it(kind + ": magic link consumes only after guarded recovery with no legacy authority", async () => {
      seedRecovery(kind);
      let atRequest;
      vi.stubGlobal("fetch", vi.fn(() => {
        atRequest = { saved: record(), keys: localStorage.length, privateKeys: sessionStorage.length };
        return Promise.resolve(json({ sessionToken: "new", email: mail("new"), role: "VIEWER",
          expiresAt: new Date(Date.now() + 3600000).toISOString() }));
      }));
      render(<React.StrictMode><MagicLinkLanding token="synthetic" /></React.StrictMode>);
      expect(fetch).not.toHaveBeenCalled();
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Continue" })));
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/consume"), { method: "POST" });
      expect(atRequest).toEqual({ saved: { rev: 1, nonce: expect.any(String), empty: true }, keys: 1, privateKeys: 0 });
      expect(record().managed.token).toBe("new");
      await setup().expectState({ header: "ManagedSession new", email: mail("new") });
    });

    it(kind + ": failed tombstone does not spend the link or retire legacy keys", async () => {
      seedRecovery(kind);
      vi.stubGlobal("fetch", vi.fn());
      render(<MagicLinkLanding token="synthetic" />);
      const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
      try {
        await act(async () => fireEvent.click(screen.getByRole("button", { name: "Continue" })));
      } finally { write.mockRestore(); }
      expect(fetch).not.toHaveBeenCalled();
      expect(screen.getByText(/This tab did not use the link/)).toBeTruthy();
      expect(localStorage.getItem("cabinSessionToken")).toBe("old-cabin");
      expect(localStorage.getItem(sessionKey)).toBe(kind === "malformed" ? "{" : null);
      expect(sessionStorage.length).toBe(0);
    });

    it(kind + ": concurrent winner survives both stale recovery and magic Continue", async () => {
      seedRecovery(kind);
      const stale = openSharedSession();
      vi.stubGlobal("fetch", vi.fn());
      render(<MagicLinkLanding token="synthetic" />);
      const winner = openSharedSession();
      expect(await winner.initialize()).toBe(true);
      expect(await winner.replace({ token: "winner", email: mail("winner"), expiresAt: Date.now() + 60000 })).toBe(true);
      const before = record();
      expect(await stale.initialize()).toBe(false);
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Continue" })));
      expect(fetch).not.toHaveBeenCalled();
      expect(record()).toEqual(before);
    });
  }


  async function otherTab(action) {
    const original = { sessionStorage, fetch, google: window.google };
    const data = new Map();
    vi.stubGlobal("sessionStorage", {
      getItem: k => data.get(k) ?? null,
      setItem: (k, v) => data.set(k, String(v)),
      removeItem: k => data.delete(k),
      clear: () => data.clear(),
    });
    try {
      const b = setup();
      await b.signInFully("B");
      expect((shared()?.cabin?.token ?? null)).toBe("cabin-of-B");
      expect(shared().cabin.email).toBe(mail("B"));
      await b.expectState(full("B"));
      if (action === "clear") await b.out();
    } finally {
      vi.stubGlobal("sessionStorage", original.sessionStorage);
      vi.stubGlobal("fetch", original.fetch);
      window.google = original.google;
    }
  }

  async function pendingA() {
    const a = setup();
    await a.ask(); await a.token("A"); await a.profileOk("A");
    expect(a.exchange.A).toBeTypeOf("function");
    expect((shared()?.cabin?.token ?? null)).toBeNull();
    return a;
  }

  it("a late managed link cannot overwrite an intervening cabin sign-in", async () => {
    let resolve;
    vi.stubGlobal("fetch", vi.fn(() => new Promise(done => { resolve = done; })));
    render(<MagicLinkLanding token="synthetic" />);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await openSharedSession().replace({ token: "B", email: mail("B"), expiresAt: Date.now() + 60000 });
    const before = shared();
    await act(async () => resolve(json({
      sessionToken: "M", role: "VIEWER", email: mail("M"), expiresAt: new Date(Date.now() + 60000).toISOString(),
    })));
    expect(screen.getByText(/browser session changed/)).toBeTruthy();
    expect(shared()).toEqual(before);
  });

  it("a managed replacement survives a late cabin exchange and cannot inherit private Google state", async () => {
    const a = await pendingA();
    await openSharedSession().replace({ token: "M", role: "VIEWER", email: mail("M"), expiresAt: Date.now() + 60000 });
    const before = shared();
    await a.exchangeOk("A");
    expect(shared()).toEqual(before);
    expect(a.auth().cabinSessionToken).toBeNull();
    const reloaded = setup();
    expect(reloaded.auth()).toMatchObject({ accessToken: null, userEmail: mail("M"), managedUserRole: "VIEWER" });
    await reloaded.expectState({ header: "ManagedSession M", email: mail("M") });
  });

  it("an old tab cannot change the displayed viewer through the retired keys", async () => {
    const a = setup();
    await a.signInFully("A");
    localStorage.setItem("cabinSessionEmail", mail("B"));
    const reloaded = setup();
    expect(reloaded.auth()).toMatchObject({ signedIn: true, userEmail: mail("A") });
    expect((record()?.cabin?.token ?? null)).toBe("cabin-of-A");
  });

  it("uncontested reload preserves the matching private and shared sessions", async () => {
    await setup().signInFully("A");
    await setup().expectState(full("A"));
  });

  it.each(["cabin", "managed"])("expired %s is cleaned through the guarded path", async kind => {
    localStorage.setItem(kind + "SessionToken", "expired");
    localStorage.setItem(kind + "SessionExpiresAt", "1");
    const t = setup();
    expect(t.auth().signedIn).toBe(false);
    await t.step(() => {});
    expect(localStorage.getItem(kind + "SessionToken")).toBeNull();
    expect(record()).toMatchObject({ rev: 1, empty: true });
  });

  it("unavailable storage leaves Google in memory and sign-out still clears it", async () => {
    const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); },
      removeItem() { throw new Error("blocked"); } };
    vi.stubGlobal("localStorage", blocked);
    vi.stubGlobal("sessionStorage", blocked);
    const a = setup();
    await a.signInFully("A");
    expect(a.auth()).toMatchObject({ accessToken: "A", cabinSessionToken: null });
    await a.out();
    expect(a.auth().signedIn).toBe(false);
  });

  it("sign-out while waiting for the exchange lock retires the queued write", async () => {
    const a = await pendingA();
    const queue = [];
    vi.stubGlobal("navigator", { locks: { request: (_, fn) => new Promise(done => queue.push(() => done(fn()))) } });
    await a.exchangeOk("A");
    await a.out();
    expect(queue).toHaveLength(2);
    await a.step(queue.shift());
    expect((shared()?.cabin?.token ?? null)).toBeNull();
    await a.step(queue.shift());
    expect(a.auth().signedIn).toBe(false);
  });

  it("losing readback drops local state and never sends the winning token", async () => {
    const a = await pendingA();
    const set = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(key, value) {
      set.call(this, key, value);
      if (key === sessionKey) {
        const own = JSON.parse(value);
        set.call(this, key, JSON.stringify({ rev: own.rev, nonce: "other", cabin: {
          token: "synthetic-B", email: mail("B"), expiresAt: own.cabin.expiresAt,
        } }));
      }
    });
    try { await a.exchangeOk("A"); } finally { spy.mockRestore(); }
    expect(a.auth()).toMatchObject({ signedIn: false, userEmail: null, storageProblem: "changed" });
    await a.step(() => a.auth().authedFetch(base + "/api/rules"));
    expect(fetch.mock.calls.at(-1)[1].headers.Authorization).toBeUndefined();
    expect(record().nonce).toBe("other");
    expect(sessionStorage.getItem("cabinAccessToken")).toBeNull();
  });

  it("failed persistence retains only the current in-memory Google session", async () => {
    const a = await pendingA();
    const prior = record();
    const set = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(key, value) {
      if (key === sessionKey) throw new Error("quota");
      set.call(this, key, value);
    });
    try { await a.exchangeOk("A"); } finally { spy.mockRestore(); }
    expect(record()).toEqual(prior);
    expect(a.auth()).toMatchObject({ accessToken: "A", userEmail: mail("A"), storageProblem: "unavailable" });
    expect(sessionStorage.getItem("cabinAccessToken")).toBeNull();
    await a.step(() => a.auth().authedFetch(base + "/api/rules"));
    expect(fetch.mock.calls.at(-1)[1].headers.Authorization).toBe("Bearer A");
    await a.out();
    expect(record()).toEqual(prior);
    expect(a.auth().signedIn).toBe(false);
  });

  it("a different revision with the same email cannot inherit a tab-private bearer", async () => {
    const a = setup();
    await a.signInFully("A");
    const original = record();
    expect(Object.keys(original)).toEqual(["rev", "nonce", "cabin"]);
    expect(original.cabin).toEqual({ token: "cabin-of-A", email: mail("A"), expiresAt: expect.any(Number) });
    await openSharedSession().replace({ ...original.cabin, token: "replacement" });
    expect(a.auth().cabinSessionToken).toBe("cabin-of-A");
    const fresh = setup();
    expect(fresh.auth()).toMatchObject({ accessToken: null, cabinSessionToken: "replacement", userEmail: mail("A") });
  });

  it("3 control: uncontested exchange persists", async () => {
    const a = await pendingA();
    await a.exchangeOk("A");
    await a.expectState(full("A"));
  });

  for (const action of ["keep", "clear"]) {
    it(action === "keep" ? "1: late A must preserve B" : "4: late A must preserve empty after B clears", async () => {
      const a = await pendingA();
      const initial = shared();
      await otherTab(action);
      const before = shared();
      if (action === "clear") {
        expect(before.empty).toBe(true);
        expect(before.rev).toBeGreaterThan(initial.rev);
      }
      expect(a.auth().accessToken).toBe("A");
      await a.exchangeOk("A");
      expect(shared()).toEqual(before);
      expect(a.auth().signedIn).toBe(false);
      expect(a.auth().storageProblem).toBe("changed");
    });
  }

  for (const action of ["out", "reject401"]) {
    it("2: stale " + action + " must leave B intact", async () => {
      const a = setup();
      await a.signInFully("A");
      // The bridge blocks new requests after ownership changes. Start the
      // old request before replacement and deliver its rejection afterward.
      let rejectOld, request;
      if (action === "reject401") {
        fetch.mockImplementationOnce(() => new Promise(resolve => { rejectOld = resolve; }));
        request = a.auth().authedFetch(base + "/api/rules");
        expect(fetch.mock.calls.at(-1)[1].headers.Authorization).toBe("CabinSession cabin-of-A");
      }
      await otherTab("keep");
      const before = shared();
      expect(a.auth().cabinSessionToken).toBe("cabin-of-A");
      expect(a.auth().userEmail).toBe(mail("A"));
      if (action === "reject401") {
        await act(async () => { rejectOld(json({}, 401)); await request; });
      } else await a.out();
      expect(fetch.mock.calls.some(([url]) => String(url).endsWith("/revoke"))).toBe(false);
      expect(a.auth().signedIn).toBe(false);
      expect(a.auth().sessionExpired).toBe(action === "reject401");
      expect(shared()).toEqual(before);
      expect(a.auth().storageProblem).toBe("changed");
    });
  }
});
