// A 401 ends the session only when the credential it rejects is still the current one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useGoogleAuth } from "./App.jsx";

afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); sessionStorage.clear(); localStorage.clear(); delete window.google;
});

const base = import.meta.env.VITE_CABIN_API_BASE || "http://cabin-hub:8090";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const cabinSession = () => json({ token: "C", expiresAt: new Date(Date.now() + 86400000).toISOString() });
const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

function setup({ exchange = () => Promise.resolve(json({}, 503)) } = {}) {
  vi.stubEnv("VITE_CABIN_GOOGLE_CLIENT_ID", "synthetic-client");
  let tokenCallback;
  window.google = { accounts: { oauth2: { initTokenClient: ({ callback }) => { tokenCallback = callback; return { requestAccessToken() {} }; } } } };
  const held = [];
  vi.stubGlobal("fetch", vi.fn((input, init) => {
    const url = String(input?.url ?? input);
    if (url.includes("userinfo")) return Promise.resolve(json({ email: "viewer@example.test" }));
    if (url.endsWith("/api/auth/session")) return exchange();
    if (url.endsWith("/revoke")) return Promise.resolve(json({}));
    return new Promise(resolve => held.push({ header: init?.headers?.Authorization, resolve }));
  }));
  const hook = renderHook(() => useGoogleAuth());
  const auth = () => hook.result.current;
  const signIn = async (token) => {
    await act(async () => { auth().signIn(); });
    await act(async () => { await tokenCallback({ access_token: token, expires_in: 3600 }); });
  };
  const signOut = () => act(async () => { auth().signOut(); });
  const send = async (fetcher = auth().authedFetch) => {
    let response;
    await act(async () => { response = fetcher(`${base}/api/rules`); });
    const request = held[held.length - 1];
    return { header: request.header, response, resolve: request.resolve };
  };
  const answer = (request, status = 401) => act(async () => { request.resolve(json({}, status)); await request.response; });
  return { auth, held, signIn, signOut, send, answer, token: () => tokenCallback };
}

describe("a 401 for a credential that has been replaced or cleared", () => {
  it("L1: sent as A, signed out, signed in as B", async () => {
    const t = setup();
    await t.signIn("A");
    const request = await t.send();
    expect(request.header).toBe("Bearer A");
    await t.signOut();
    await t.signIn("B");
    await t.answer(request);
    expect(t.auth().accessToken).toBe("B");
    expect(t.auth().sessionExpired).toBe(false);
    expect(sessionStorage.getItem("cabinAccessToken")).toBe("B");
  });

  it("L2: sent with the Google token, replaced by the cabin session from the exchange", async () => {
    let finish;
    const t = setup({ exchange: () => new Promise(resolve => { finish = resolve; }) });
    await t.signIn("A");
    const request = await t.send();
    expect(request.header).toBe("Bearer A");
    await act(async () => { finish(cabinSession()); });
    expect(t.auth().cabinSessionToken).toBe("C");
    await t.answer(request);
    expect(t.auth().cabinSessionToken).toBe("C");
    expect(t.auth().sessionExpired).toBe(false);
    expect(JSON.parse(localStorage.getItem("cabinSharedSession")).cabin.token).toBe("C");
  });

  it("L3: a callback captured under A sends after B is current", async () => {
    const t = setup();
    await t.signIn("A");
    const captured = t.auth().authedFetch;
    await t.signOut();
    await t.signIn("B");
    const request = await t.send(captured);
    expect(request.header).toBe("Bearer A");
    await t.answer(request);
    expect(t.auth().accessToken).toBe("B");
    expect(t.auth().sessionExpired).toBe(false);
  });

  it("replacement and the old 401 in one batched turn, before any render", async () => {
    const t = setup();
    await t.signIn("A");
    const request = await t.send();
    await act(async () => {
      const replaced = t.token()({ access_token: "B", expires_in: 3600 });
      request.resolve(json({}, 401));
      await request.response;
      await replaced;
    });
    expect(t.auth().accessToken).toBe("B");
    expect(t.auth().sessionExpired).toBe(false);
  });

  it("sign-out and the old 401 in one batched turn: signed out, not reported as expired", async () => {
    const t = setup();
    await t.signIn("A");
    const request = await t.send();
    await act(async () => {
      t.auth().signOut();
      request.resolve(json({}, 401));
      await request.response;
    });
    expect(t.auth().signedIn).toBe(false);
    expect(t.auth().sessionExpired).toBe(false);
  });

  it("the caller still receives the 401, and nothing is sent again", async () => {
    const t = setup();
    await t.signIn("A");
    const request = await t.send();
    await t.signOut();
    await t.signIn("B");
    await t.answer(request);
    expect((await request.response).status).toBe(401);
    expect(t.held).toHaveLength(1);
  });
});

describe("a 401 for the current credential", () => {
  it("L4: a current Google token is cleared and reported as expired", async () => {
    const t = setup();
    await t.signIn("B");
    await t.answer(await t.send());
    expect(t.auth().signedIn).toBe(false);
    expect(t.auth().sessionExpired).toBe(true);
    expect(sessionStorage.getItem("cabinAccessToken")).toBeNull();
  });

  it("a current cabin session is cleared, including when stored from an earlier visit", async () => {
    localStorage.setItem("cabinSessionToken", "C");
    localStorage.setItem("cabinSessionExpiresAt", String(Date.now() + 86400000));
    const t = setup();
    const request = await t.send();
    expect(request.header).toBe("CabinSession C");
    await t.answer(request);
    expect(t.auth().sessionExpired).toBe(true);
    expect(localStorage.getItem("cabinSessionToken")).toBeNull();
    expect(JSON.parse(localStorage.getItem("cabinSharedSession")).empty).toBe(true);
  });

  it("a current managed session is cleared", async () => {
    localStorage.setItem("cabinSharedSession", JSON.stringify({
      rev: 1, nonce: "fresh",
      managed: { token: "M", expiresAt: Date.now() + 86400000, email: "fresh@example.test", role: "HOUSEHOLD_MEMBER" },
    }));
    const t = setup();
    const request = await t.send();
    expect(request.header).toBe("ManagedSession M");
    await t.answer(request);
    expect(t.auth().sessionExpired).toBe(true);
    expect(localStorage.getItem("managedSessionToken")).toBeNull();
    expect(JSON.parse(localStorage.getItem("cabinSharedSession")).empty).toBe(true);
  });

  it("an anonymous 401 is not an expired session", async () => {
    const t = setup();
    const request = await t.send();
    expect(request.header).toBeUndefined();
    await t.answer(request);
    expect(t.auth().sessionExpired).toBe(false);
  });
});
