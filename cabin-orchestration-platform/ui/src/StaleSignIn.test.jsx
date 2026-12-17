// A sign-in finishes in steps: token callback, profile read, session exchange. A step may write only while its attempt is current.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { AppContext, RulesPanel, endAcknowledgmentSession, useGoogleAuth } from "./App.jsx";

afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); sessionStorage.clear(); localStorage.clear(); delete window.google;
  endAcknowledgmentSession();
});

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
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
        cabin: localStorage.getItem("cabinSessionToken"), cabinEmail: localStorage.getItem("cabinSessionEmail"),
      }).toEqual({ header, email, signedIn: header !== null, google, sessionEmail: google && email, cabin, cabinEmail });
    },
  };
  return t;
}

describe("W-247 S3 sign-out", () => {
  const revokes = () => fetch.mock.calls.filter(([url]) => String(url).endsWith("/api/auth/session/revoke"));

  it("16: revokes the accepted exchange before the next render", async () => {
    const t = setup();
    await t.signInFully("A");
    const callback = await t.ask();
    await act(async () => {
      const pending = callback({ access_token: "B", expires_in: 3600 });
      t.profile.B.resolve(json({ email: mail("B") }));
      await pending;
      t.exchange.B(json({ token: "cabin-of-B", expiresAt: new Date(Date.now() + 86400000).toISOString() }));
      await t.flush();
      expect(localStorage.getItem("cabinSessionToken")).toBe("cabin-of-B");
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
    localStorage.setItem("managedSessionToken", "M");
    localStorage.setItem("managedSessionExpiresAt", String(Date.now() + 86400000));
    const t = setup();
    await t.ask(); await t.token("B");
    expect(localStorage.getItem("managedSessionToken")).toBeNull();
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
