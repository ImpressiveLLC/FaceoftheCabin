import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { App, MagicLinkLanding, useGoogleAuth } from "./App.jsx";
import { ThemeProvider } from "./ThemeProvider.jsx";

const key = "cabinSharedSession";
const expiry = 4102444800000;
const cabin = { token: "C", email: "c@example.test", expiresAt: expiry };
const managed = { ...cabin, token: "M", email: "m@example.test", role: "VIEWER" };
const record = payload => JSON.stringify({ rev: 7, nonce: "prior", ...payload });
const saved = () => JSON.parse(localStorage.getItem(key));
const json = body => new Response(JSON.stringify(body));
const url = (import.meta.env.VITE_CABIN_API_BASE || "http://cabin-hub:8090") + "/api/rules";

function residue() {
  for (const prefix of ["cabinSession", "managedSession"]) {
    localStorage.setItem(prefix + "Token", "old");
    localStorage.setItem(prefix + "ExpiresAt", String(expiry));
    localStorage.setItem(prefix + "Email", "old@example.test");
  }
  sessionStorage.setItem("cabinAccessToken", "old-private");
  sessionStorage.setItem("cabinTokenExpiresAt", String(expiry));
  sessionStorage.setItem("cabinUserEmail", "old@example.test");
  localStorage.setItem("unrelated", "keep");
}

function mount() {
  const { result, unmount } = renderHook(() => useGoogleAuth());
  return {
    auth: () => result.current, unmount,
    send: async () => {
      await act(async () => { await result.current.authedFetch(url); });
      return fetch.mock.calls.at(-1)[1].headers.Authorization;
    },
    login: () => act(async () => {
      result.current.signIn();
      await callback({ access_token: "fresh-private", expires_in: 3600 });
    }),
    out: () => act(async () => { result.current.signOut(); }),
  };
}

let callback;
beforeEach(() => {
  vi.stubEnv("VITE_CABIN_GOOGLE_CLIENT_ID", "synthetic");
  vi.stubGlobal("google", { accounts: { oauth2: { initTokenClient: opts => {
    callback = opts.callback;
    return { requestAccessToken() {} };
  } } } });
  vi.stubGlobal("fetch", vi.fn(async input => {
    const path = String(input);
    if (path.includes("userinfo")) return json({ email: cabin.email });
    if (path.endsWith("/api/auth/session")) return json(cabin);
    if (path.endsWith("/consume")) return json({ ...managed, sessionToken: managed.token });
    return json({});
  }));
});
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
  localStorage.clear(); sessionStorage.clear();
});

describe.each([false, true])("S1 bridge compatibility locks=%s", locks => {
  beforeEach(() => {
    let tail = Promise.resolve();
    vi.stubGlobal("navigator", { locks: locks ? { request: (_, fn) => (tail = tail.then(fn, fn)) } : undefined });
  });

  it.each([
    ["tombstone", record({ empty: true }), undefined, null],
    ["empty string", "", undefined, null],
    ["truncated", "{", undefined, null],
    ["mixed", record({ cabin, managed }), undefined, null],
    ["expired", record({ cabin: { ...cabin, expiresAt: 1 } }), undefined, null],
    ["cabin", record({ cabin }), "CabinSession C", cabin.email],
    ["managed", record({ managed }), "ManagedSession M", managed.email],
  ])("%s never uses legacy or unbound Google credentials", async (_, raw, header, email) => {
    residue();
    localStorage.setItem(key, raw);
    const get = vi.spyOn(Storage.prototype, "getItem");
    const tab = mount();
    expect(await tab.send()).toBe(header);
    expect(tab.auth().userEmail).toBe(email);
    expect(get.mock.calls.some(([k]) => k === "cabinAccessToken")).toBe(false);
    if (["tombstone", "expired", "cabin", "managed"].includes(_)) {
      expect(get.mock.calls.some(([k]) => /^(cabin|managed)Session/.test(k))).toBe(false);
    }
    get.mockRestore();
    expect(localStorage.getItem("unrelated")).toBe("keep");
    expect(localStorage.getItem("cabinSessionToken")).toBe(["empty string", "truncated", "mixed"].includes(_) ? null : "old");
    expect(localStorage.getItem(key)).not.toBeNull();
  });

  function seedManagedA() {
    localStorage.setItem("managedSessionToken", "A");
    localStorage.setItem("managedSessionExpiresAt", String(expiry - 1000));
    localStorage.setItem("managedSessionEmail", "a@example.test");
    localStorage.setItem("managedSessionRole", "HOUSEHOLD_MEMBER");
  }

  async function replaceManaged() {
    render(<MagicLinkLanding token="synthetic" />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Continue" })));
  }

  const privateKeys = ["cabinAccessToken", "cabinTokenExpiresAt", "cabinUserEmail", "cabinSharedId"];
  function seedPrivate() {
    sessionStorage.setItem("cabinAccessToken", "private-A");
    sessionStorage.setItem("cabinTokenExpiresAt", String(expiry));
    sessionStorage.setItem("cabinUserEmail", "a@example.test");
    sessionStorage.setItem("cabinSharedId", JSON.stringify([7, "prior"]));
    sessionStorage.setItem("unrelated", "keep");
  }

  function failRemoval(field, mode) {
    const remove = Storage.prototype.removeItem;
    return vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function(k) {
      if (this === sessionStorage && k === field) {
        if (mode === "throw") throw new DOMException("blocked", "SecurityError");
        return;
      }
      remove.call(this, k);
    });
  }

  it("opening an invalid link alone preserves a valid private session", async () => {
    seedPrivate();
    const before = { ...sessionStorage };
    const page = render(<MagicLinkLanding token="invalid" />);
    expect({ ...sessionStorage }).toEqual(before);
    expect(fetch).not.toHaveBeenCalled();
    page.unmount();
    expect(await mount().send()).toBeUndefined(); // unbound on a new S1 load
  });

  it.each(["interrupted", "shared"])("opening a link alone never discards private state (%s)", mode => {
    seedPrivate();
    if (mode === "shared") localStorage.setItem(key, record({ cabin: { ...cabin, email: "a@example.test" } }));
    else sessionStorage.setItem(intentKey, "legacy");
    const before = { ...sessionStorage };
    render(<MagicLinkLanding token="invalid" />);
    expect({ ...sessionStorage }).toEqual(before);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(privateKeys.flatMap(field => ["throw", "noop"].map(mode => [field, mode])))(
    "refuses to consume or save a managed link when removal of %s fails by %s", async (field, mode) => {
      seedPrivate();
      const prior = sessionStorage.getItem(field);
      const spy = failRemoval(field, mode);
      try { await replaceManaged(); } finally { spy.mockRestore(); }
      expect(sessionStorage.getItem(field)).toBe(prior);
      expect(sessionStorage.getItem("unrelated")).toBe("keep");
      expect(localStorage.getItem("managedSessionToken")).toBeNull();
      expect(fetch).not.toHaveBeenCalled();
      expect(screen.getByText(/this tab did not use the link/i)).toBeTruthy();
      const reload = mount();
      expect(reload.auth().managedUserRole).toBeNull();
      expect(await reload.send()).toBeUndefined();
    });

  it("cannot consume the link if the cleanup readback itself fails", async () => {
    seedPrivate();
    const get = Storage.prototype.getItem;
    const spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function(k) {
      if (this === sessionStorage && k === "cabinAccessToken") throw new Error("blocked");
      return get.call(this, k);
    });
    try { await replaceManaged(); } finally { spy.mockRestore(); }
    expect(fetch).not.toHaveBeenCalled();
    expect(localStorage.getItem("managedSessionToken")).toBeNull();
    expect(screen.getByText(/this tab did not use the link/i)).toBeTruthy();
  });

  it("private credentials appearing after consume prevent a mixed managed replacement", async () => {
    seedPrivate();
    let respond;
    fetch.mockImplementationOnce(() => new Promise(done => { respond = done; }));
    render(<MagicLinkLanding token="synthetic" />);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(fetch).toHaveBeenCalledTimes(1);
    for (const k of privateKeys) expect(sessionStorage.getItem(k)).toBeNull();
    seedPrivate();
    await act(async () => respond(json({ ...managed, sessionToken: managed.token })));
    expect(localStorage.getItem("managedSessionToken")).toBeNull();
    expect(screen.getByText(/request a new link/i)).toBeTruthy();
    expect(sessionStorage.getItem("cabinAccessToken")).toBe("private-A");
  });

  it("verified private cleanup lets a managed viewer reload alone", async () => {
    seedPrivate();
    await replaceManaged();
    expect(fetch).toHaveBeenCalledTimes(1);
    for (const k of privateKeys) expect(sessionStorage.getItem(k)).toBeNull();
    expect(sessionStorage.getItem("unrelated")).toBe("keep");
    expect(await mount().send()).toBe("ManagedSession M");
  });

  it("silent private removal failure keeps sign-out protection on reload", async () => {
    seedPrivate();
    localStorage.setItem(key, record({ cabin: { ...cabin, email: "a@example.test" } }));
    const tab = mount();
    const spy = failRemoval("cabinAccessToken", "noop");
    try { await tab.out(); } finally { spy.mockRestore(); }
    expect(tab.auth().storageProblem).toBe("unavailable");
    expect(sessionStorage.getItem(intentKey)).toBe(binding);
    tab.unmount();
    expect(await mount().send()).toBeUndefined();
  });

  it("silent private removal failure blocks Google replacement", async () => {
    seedPrivate();
    localStorage.setItem(key, record({ cabin: { ...cabin, email: "a@example.test" } }));
    const tab = mount();
    const spy = failRemoval("cabinAccessToken", "noop");
    try { await tab.login(); } finally { spy.mockRestore(); }
    expect(tab.auth()).toMatchObject({ signedIn: false, storageProblem: "unavailable" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("the camera panel offers fresh sign-in instead of using a legacy household bearer", async () => {
    seedManagedA();
    const original = window.location.href;
    window.history.replaceState(null, "", "/?panel=CAMERA_EVENTS");
    fetch.mockImplementation(async input => json(String(input).includes("/api/camera/list")
      ? [{ name: "synthetic", enabled: true }] : []));
    try {
      await act(async () => { render(<ThemeProvider><App /></ThemeProvider>); });
      expect(screen.queryByText(/older sign-in is view-only/i)).toBeNull();
      expect(screen.getByText(/new sign-in link/i)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Notify me" })).toBeNull();
      expect(fetch.mock.calls.some(([, opts]) => opts?.headers?.Authorization === "ManagedSession A")).toBe(false);
      expect(saved().empty).toBe(true);
    } finally {
      window.history.replaceState(null, "", original);
    }
  });

  it.each(["HOUSEHOLD_MEMBER", "VIEWER", "missing", "projected"])(
    "never sends an unbound managed credential (%s), even before cleanup", async role => {
      seedManagedA();
      if (role === "projected") localStorage.setItem(key, record({ managed: { ...managed, email: null } }));
      else if (role === "missing") localStorage.removeItem("managedSessionRole");
      else localStorage.setItem("managedSessionRole", role);
      const tab = mount();
      const first = tab.auth();
      await act(async () => {
        for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
          await first.authedFetch(url + "/workflows", { method });
        }
      });
      expect(fetch.mock.calls.map(([, init]) => init.headers.Authorization).filter(Boolean)).toEqual([]);
      expect(first.signedIn).toBe(false);
      expect(saved()).toMatchObject({ empty: true });
      // A pre-existing record is the authority. Its legacy residue is inert.
      expect(localStorage.getItem("managedSessionToken")).toBe(role === "projected" ? "A" : null);
      expect(await mount().send()).toBeUndefined();
    });

  it.each(["VIEWER", "HOUSEHOLD_MEMBER"])("a fresh %s link keeps its actual role on reload", async role => {
    seedManagedA();
    const old = mount();
    await act(async () => {});
    old.unmount();
    fetch.mockResolvedValueOnce(json({ ...managed, role, sessionToken: "fresh" }));
    await replaceManaged();
    const fresh = mount();
    expect(fresh.auth()).toMatchObject({ signedIn: true, managedUserRole: role, userEmail: managed.email });
    expect(await fresh.send()).toBe("ManagedSession fresh");
  });

  it("a blocked first shared write never makes an old managed token usable", async () => {
    seedManagedA();
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    try {
      const tab = mount();
      expect(tab.auth().signedIn).toBe(false);
      expect(await tab.send()).toBeUndefined();
      expect(localStorage.getItem(key)).toBeNull();
      expect(localStorage.getItem("managedSessionToken")).toBe("A");
    } finally { spy.mockRestore(); }
  });

  it("a failed managed write preserves the snapshot without restoring the legacy viewer", async () => {
    seedManagedA();
    const before = { ...localStorage };
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    try { await replaceManaged(); } finally { spy.mockRestore(); }
    expect(screen.getByText(/could not be saved/)).toBeTruthy();
    expect({ ...localStorage }).toEqual(before);
    const reload = mount();
    expect(await reload.send()).toBeUndefined();
    expect(reload.auth()).toMatchObject({ signedIn: false, userEmail: null, managedUserRole: null });
    expect(saved().empty).toBe(true);
  });

  it("failed managed staging cannot fall back to a prior cabin or private Google viewer", async () => {
    residue();
    seedManagedA();
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    try { await replaceManaged(); } finally { spy.mockRestore(); }
    const reload = mount();
    expect(await reload.send()).toBeUndefined();
    expect(reload.auth().signedIn).toBe(false);
    expect(localStorage.getItem("unrelated")).toBe("keep");
  });

  it("a second tab's completed managed sign-in survives the first tab's logout", async () => {
    localStorage.setItem(key, record({ managed: { ...managed, token: "A", role: "HOUSEHOLD_MEMBER" } }));
    const first = mount();
    expect(await first.send()).toBe("ManagedSession A");
    await replaceManaged();
    const winner = { ...localStorage };
    await first.out();
    expect({ ...localStorage }).toEqual(winner);
    expect(await mount().send()).toBe("ManagedSession M");
  });

  it("a delayed magic response cannot overwrite another legacy viewer", async () => {
    seedManagedA();
    let respond;
    fetch.mockImplementationOnce(() => new Promise(done => { respond = done; }));
    render(<MagicLinkLanding token="synthetic" />);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    localStorage.setItem("managedSessionToken", "newer");
    const before = { ...localStorage };
    await act(async () => respond(json({ ...managed, sessionToken: "late" })));
    expect({ ...localStorage }).toEqual(before);
  });

  it("a removal failure prevents activating the new Google viewer", async () => {
    seedManagedA();
    const remove = Storage.prototype.removeItem;
    const spy = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function(k) {
      if (k === "managedSessionToken") throw new Error("blocked");
      remove.call(this, k);
    });
    const tab = mount();
    await act(async () => {});
    try { await tab.login(); } finally { spy.mockRestore(); }
    expect(tab.auth()).toMatchObject({ signedIn: false, accessToken: null, storageProblem: "unavailable" });
    expect(sessionStorage.getItem("cabinAccessToken")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(localStorage.getItem("managedSessionToken")).toBe("A");
  });

  it("a failed retirement after a fresh exchange cannot be bypassed by retrying", async () => {
    const tab = mount();
    await tab.login();
    expect(saved().cabin.token).toBe("C");
    const set = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(k, v) {
      if (k === key) throw new Error("blocked");
      set.call(this, k, v);
    });
    fetch.mockClear();
    try { await tab.login(); await tab.login(); } finally { spy.mockRestore(); }
    expect(tab.auth().signedIn).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(saved().cabin.token).toBe("C");
  });

  it("two legacy credentials are ambiguous even if one has expired", async () => {
    seedManagedA();
    localStorage.setItem("cabinSessionToken", "expired");
    localStorage.setItem("cabinSessionExpiresAt", "1");
    const tab = mount();
    await act(async () => {});
    expect(localStorage.getItem("cabinSessionToken")).toBeNull();
    expect(await tab.send()).toBeUndefined();
    expect(saved().empty).toBe(true);
    await tab.out();
    expect(localStorage.getItem("managedSessionToken")).toBeNull();
  });

  it("a failed logout cannot report durable success", async () => {
    localStorage.setItem(key, record({ managed: { ...managed, token: "A" } }));
    const tab = mount();
    await act(async () => {});
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    try { await tab.out(); } finally { spy.mockRestore(); }
    expect(tab.auth().signOutPending).toBe(false);
    expect(saved().managed.token).toBe("A");
    expect(tab.auth().storageProblem).toBe("unavailable");
  });

  it("a complete legacy switch restores only the new managed viewer", async () => {
    seedManagedA();
    await replaceManaged();
    const reload = mount();
    expect(await reload.send()).toBe("ManagedSession M");
    expect(reload.auth()).toMatchObject({ userEmail: managed.email, managedUserRole: "VIEWER" });
    expect(saved().managed).toEqual(managed);
  });

  it("a competing write before readback prevents legacy retirement", async () => {
    seedManagedA();
    const winner = record({ cabin });
    const set = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(k, value) {
      set.call(this, k, value);
      if (k === key) set.call(this, key, winner);
    });
    try { await replaceManaged(); } finally { spy.mockRestore(); }
    expect(localStorage.getItem("managedSessionToken")).toBe("A");
    expect(localStorage.getItem(key)).toBe(winner);
    expect(await mount().send()).toBe("CabinSession C");
  });

  it("an empty store uses the single record for sign-in and logout", async () => {
    const tab = mount();
    await tab.login();
    expect(saved().cabin.token).toBe("C");
    expect(sessionStorage.getItem("cabinAccessToken")).toBe("fresh-private");
    tab.unmount();
    const again = mount();
    expect(await again.send()).toBe("CabinSession C");
    await again.out();
    expect(localStorage.getItem("cabinSessionToken")).toBeNull();
    expect(saved().empty).toBe(true);
  });

  it("explicit Google sign-in replaces the shared viewer, then logout stays empty", async () => {
    residue();
    localStorage.setItem(key, record({ managed }));
    const tab = mount();
    await tab.login();
    expect(saved().cabin).toEqual(cabin);
    expect(saved().managed).toBeUndefined();
    expect(sessionStorage.getItem("cabinAccessToken")).toBe("fresh-private");
    tab.unmount();
    const again = mount();
    expect(await again.send()).toBe("CabinSession C");
    await again.out();
    expect(saved().empty).toBe(true);
    expect(await mount().send()).toBeUndefined();
  });

  it("fresh magic link replaces malformed state only on Continue", async () => {
    residue();
    localStorage.setItem(key, "{");
    render(<MagicLinkLanding token="synthetic" />);
    expect(fetch).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Continue" })));
    expect(saved().managed).toEqual(managed);
    expect(await mount().send()).toBe("ManagedSession M");
    expect(localStorage.getItem("managedSessionToken")).toBeNull();
  });

  it("an S1 tab cannot replay or clear a replaced identity", async () => {
    localStorage.setItem(key, record({ cabin }));
    const tab = mount();
    const next = record({ empty: true });
    localStorage.setItem(key, next);
    await act(async () => { await expect(tab.auth().authedFetch(url)).rejects.toThrow(/session changed/); });
    expect(fetch).not.toHaveBeenCalled();
    await tab.out();
    expect(fetch.mock.calls.some(([u]) => String(u).endsWith("/revoke"))).toBe(false);
    expect(localStorage.getItem(key)).toBe(next);
  });

  it("stale magic Continue leaves the link unused", async () => {
    render(<MagicLinkLanding token="synthetic" />);
    localStorage.setItem(key, record({ cabin }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Continue" })));
    expect(fetch).not.toHaveBeenCalled();
    expect(saved().cabin).toEqual(cabin);
  });

  it("a Google exchange delayed across cutover cannot write back into either format", async () => {
    let release;
    fetch.mockImplementation(async input => {
      if (String(input).includes("userinfo")) return json({ email: cabin.email });
      if (String(input).endsWith("/api/auth/session")) return new Promise(resolve => { release = resolve; });
      return json({});
    });
    const tab = mount();
    await tab.login();
    const winner = record({ managed });
    localStorage.setItem(key, winner);
    await act(async () => release(json(cabin)));
    expect(tab.auth().signedIn).toBe(false);
    expect(localStorage.getItem(key)).toBe(winner);
    expect(localStorage.getItem("cabinSessionToken")).toBeNull();
    expect(sessionStorage.getItem("cabinAccessToken")).toBeNull();
  });

  it("a pending exchange never binds a different private token to its new cabin record", async () => {
    let release;
    fetch.mockImplementation(async input => {
      if (String(input).includes("userinfo")) return json({ email: cabin.email });
      return new Promise(resolve => { release = resolve; });
    });
    const tab = mount();
    await tab.login();
    sessionStorage.setItem("cabinAccessToken", "unrelated-private");
    await act(async () => release(json(cabin)));
    expect(saved().cabin).toEqual(cabin);
    tab.unmount();
    const fresh = mount();
    expect(fresh.auth().accessToken).toBeNull();
    expect(fresh.auth().cabinSessionToken).toBe("C");
  });

  it.each(["cabinSharedId", "cabinTokenExpiresAt", "cabinAccessToken", "cabinUserEmail"])(
    "private staging failure on %s cannot attach a partial record", async field => {
      const set = Storage.prototype.setItem;
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(k, value) {
        if (this === sessionStorage && k === field) return;
        set.call(this, k, value);
      });
      const tab = mount();
      await tab.login();
      expect(saved().cabin).toEqual(cabin);
      expect(tab.auth().storageProblem).toBe("unavailable");
      expect(sessionStorage.getItem("cabinSharedId")).toBeNull();
      tab.unmount();
      expect(mount().auth().accessToken).toBeNull();
    });

  it("a competing record wins while a magic link response is in flight", async () => {
    let resolve;
    fetch.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    localStorage.setItem(key, record({ empty: true }));
    render(<MagicLinkLanding token="synthetic" />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Continue" })));
    const winner = record({ cabin });
    localStorage.setItem(key, winner);
    await act(async () => resolve(json({ ...managed, sessionToken: "superseded" })));
    expect(screen.getByText(/could not be saved/)).toBeTruthy();
    expect(localStorage.getItem(key)).toBe(winner);
    expect(localStorage.getItem("managedSessionToken")).toBeNull();
  });

  it("a failed exchange after switching accounts leaves a tombstone, never the previous viewer", async () => {
    localStorage.setItem(key, record({ managed }));
    fetch.mockImplementation(async input => String(input).includes("userinfo")
      ? json({ email: cabin.email }) : new Response(null, { status: 503 }));
    const tab = mount();
    await tab.login();
    expect(tab.auth().accessToken).toBe("fresh-private");
    expect(saved().empty).toBe(true);
    expect(sessionStorage.getItem("cabinAccessToken")).toBe("fresh-private");
    tab.unmount();
    expect(await mount().send()).toBeUndefined();
  });

  it("cannot report a successful account switch if retiring the prior record fails", async () => {
    const original = record({ managed });
    localStorage.setItem(key, original);
    const tab = mount();
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    await tab.login();
    spy.mockRestore();
    expect(tab.auth()).toMatchObject({ signedIn: false, storageProblem: "unavailable" });
    expect(fetch).not.toHaveBeenCalled();
    expect(localStorage.getItem(key)).toBe(original);
  });

  it("a failed tombstone write leaves a malformed marker intact and the magic link unused", async () => {
    localStorage.setItem(key, "{");
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
    render(<MagicLinkLanding token="synthetic" />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Continue" })));
    expect(fetch).not.toHaveBeenCalled();
    spy.mockRestore();
    expect(localStorage.getItem(key)).toBe("{");
  });

  it("losing access after a bound Google restore cannot send a cached credential", async () => {
    localStorage.setItem(key, record({ cabin }));
    sessionStorage.setItem("cabinSharedId", JSON.stringify([7, "prior"]));
    sessionStorage.setItem("cabinAccessToken", "old");
    sessionStorage.setItem("cabinTokenExpiresAt", String(expiry));
    const tab = mount();
    expect(tab.auth().signedIn).toBe(true);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    await act(async () => { await expect(tab.auth().authedFetch(url)).rejects.toThrow(/unavailable/); });
    expect(fetch).not.toHaveBeenCalled();
    expect(tab.auth().signedIn).toBe(false);
  });

  it("a changed nonce with the same identity defeats a late clear or revoke", async () => {
    localStorage.setItem(key, record({ cabin }));
    const tab = mount();
    const newer = JSON.stringify({ rev: 7, nonce: "other", cabin });
    localStorage.setItem(key, newer);
    await tab.out();
    expect(fetch).not.toHaveBeenCalled();
    expect(localStorage.getItem(key)).toBe(newer);
  });

  it("signed-out rollback does not revive a formerly bound Google token", async () => {
    residue();
    sessionStorage.setItem("cabinSharedId", JSON.stringify([7, "prior"]));
    localStorage.setItem(key, record({ empty: true }));
    expect(await mount().send()).toBeUndefined();
    expect(sessionStorage.getItem("cabinSharedId")).toBeNull();
    expect(sessionStorage.getItem("cabinAccessToken")).toBeNull();
  });

  it("unreadable storage never falls through to older credentials", async () => {
    residue();
    const original = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (k) {
      if (k === key) throw new Error("denied");
      return original.call(this, k);
    });
    const tab = mount();
    expect(await tab.send()).toBeUndefined();
    expect(tab.auth().signedIn).toBe(false);
    expect(tab.auth().storageProblem).toBeTruthy();
  });
});

describe("sign-out and switch with a delayed Web Lock", () => {
  let pending;
  beforeEach(() => {
    pending = [];
    vi.stubGlobal("navigator", { locks: { request: (_, fn) => new Promise((resolve, reject) =>
      pending.push(() => Promise.resolve().then(fn).then(resolve, reject))) } });
    localStorage.setItem("managedSessionToken", "A");
    localStorage.setItem("managedSessionExpiresAt", String(expiry));
  });

  it.each(["legacy", "record"])("%s sign-out warns on navigation until readback, then reload is signed out", async format => {
    if (format === "record") localStorage.setItem(key, record({ managed }));
    else {
      localStorage.removeItem("managedSessionToken");
      localStorage.setItem("cabinSessionToken", "A");
      localStorage.setItem("cabinSessionExpiresAt", String(expiry));
    }
    const tab = mount();
    await tab.out();
    expect(tab.auth().signOutPending).toBe(true);
    const before = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(before);
    expect(before.defaultPrevented).toBe(true);
    await act(async () => { while (pending.length) await pending.shift()(); });
    expect(tab.auth().storageProblem).toBeNull();
    expect(tab.auth().signOutPending).toBe(false);
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
    tab.unmount();
    expect(await mount().send()).toBeUndefined();
  });

  it("rechecks private state when the managed write finally gets the lock", async () => {
    render(<MagicLinkLanding token="synthetic" />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Continue" })));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(pending).toHaveLength(1);
    sessionStorage.setItem("cabinAccessToken", "new-private");
    await act(async () => { while (pending.length) await pending.shift()(); });
    expect(screen.getByText(/request a new link/i)).toBeTruthy();
    expect(localStorage.getItem("managedSessionToken")).toBe("A");
    expect(sessionStorage.getItem("cabinAccessToken")).toBe("new-private");
  });

  it("a queued logout leaves a newer legacy viewer untouched", async () => {
    const tab = mount();
    await tab.out();
    localStorage.setItem("managedSessionToken", "B");
    await act(async () => { while (pending.length) await pending.shift()(); });
    expect(localStorage.getItem("managedSessionToken")).toBe("B");
    expect(tab.auth().storageProblem).toBe("changed");
  });

  it("delayed legacy retirement gates Google activation and aborts on replacement", async () => {
    const tab = mount();
    let done;
    await act(async () => { tab.auth().signIn(); done = callback({ access_token: "B", expires_in: 3600 }); });
    expect(tab.auth().accessToken).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("cabinAccessToken")).toBeNull();
    localStorage.setItem("managedSessionToken", "winner");
    await act(async () => { while (pending.length) await pending.shift()(); await done; });
    expect(tab.auth().signedIn).toBe(false);
    expect(localStorage.getItem("managedSessionToken")).toBe("winner");
  });

  it("Google activates only after the delayed retirement succeeds", async () => {
    const tab = mount();
    let done;
    fetch.mockImplementation(async u => String(u).includes("userinfo")
      ? json({ email: cabin.email }) : new Response(null, { status: 503 }));
    await act(async () => { tab.auth().signIn(); done = callback({ access_token: "B", expires_in: 3600 }); });
    expect(tab.auth().signedIn).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(localStorage.getItem("managedSessionToken")).toBe("A");
    await act(async () => { while (pending.length) await pending.shift()(); await done; });
    expect(localStorage.getItem("managedSessionToken")).toBeNull();
    expect(tab.auth().accessToken).toBe("B");
  });

  it("expiry reads are pure and delayed cleanup cannot delete a replacement", async () => {
    localStorage.setItem("managedSessionExpiresAt", "1");
    const tab = mount();
    expect(tab.auth().signedIn).toBe(false);
    expect(localStorage.getItem("managedSessionToken")).toBe("A");
    localStorage.setItem("managedSessionToken", "B");
    localStorage.setItem("managedSessionExpiresAt", String(expiry));
    await act(async () => { await pending.shift()(); });
    expect(localStorage.getItem("managedSessionToken")).toBe("B");
    expect(tab.auth().signedIn).toBe(false);
  });
});

const intentKey = "cabinSignedOut";
const binding = JSON.stringify([7, "prior"]);

describe.each([false, true])("same-tab sign-out intent locks=%s", locks => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { locks: locks ? { request: (_, fn) => Promise.resolve().then(fn) } : undefined });
  });

  it.each([{ cabin }, { managed }])("suppresses the matching viewer before retry and commits once %o", async payload => {
    residue();
    localStorage.setItem(key, record(payload));
    sessionStorage.setItem(intentKey, binding);
    const tab = mount();
    expect(tab.auth()).toMatchObject({ signedIn: false, userEmail: null, accessToken: null });
    await act(async () => {});
    expect(fetch).not.toHaveBeenCalled();
    expect(saved()).toMatchObject({ rev: 8, empty: true });
    expect(sessionStorage.getItem(intentKey)).toBeNull();
    expect(sessionStorage.getItem("cabinAccessToken")).toBeNull();
    expect(await tab.send()).toBeUndefined();
    tab.unmount();
    expect(await mount().send()).toBeUndefined();
  });

  it.each([[7, "new"], [8, "prior"]])("does not adopt or delete a replacement at %i/%s", async (rev, nonce) => {
    const winner = JSON.stringify({ rev, nonce, cabin });
    localStorage.setItem(key, winner);
    sessionStorage.setItem(intentKey, binding);
    const tab = mount();
    expect(await tab.send()).toBeUndefined();
    expect(localStorage.getItem(key)).toBe(winner);
    expect(sessionStorage.getItem(intentKey)).toBeNull();
    expect(tab.auth().signedIn).toBe(false);
  });

  it.each(["legacy", "{", "", "[0,1]", binding])("unbound intent %j cannot replay over legacy or restore private state", async marker => {
    residue();
    localStorage.setItem("managedSessionExpiresAt", "1");
    sessionStorage.setItem(intentKey, marker);
    const before = { ...localStorage };
    for (let i = 0; i < 2; i++) {
      const tab = mount();
      expect(await tab.send()).toBeUndefined();
      expect(tab.auth()).toMatchObject({ signedIn: false, userEmail: null });
      tab.unmount();
    }
    expect(sessionStorage.getItem(intentKey)).toBe(marker);
    expect(sessionStorage.getItem("cabinAccessToken")).toBeNull();
    expect({ ...localStorage }).toEqual(before);
  });

  it.each(["legacy", "bad"])("intent %s has no authority over a later shared identity", async marker => {
    const winner = record({ managed });
    localStorage.setItem(key, winner);
    sessionStorage.setItem(intentKey, marker);
    expect(await mount().send()).toBeUndefined();
    expect(localStorage.getItem(key)).toBe(winner);
    expect(sessionStorage.getItem(intentKey)).toBe(marker);
  });

  it.each(["Google", "managed"])("explicit %s recovery replaces suppressed legacy and survives reload", async method => {
    residue();
    sessionStorage.setItem(intentKey, "legacy");
    const tab = mount();
    expect(tab.auth().signedIn).toBe(false);
    if (method === "Google") await tab.login();
    else {
      render(<MagicLinkLanding token="synthetic" />);
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Continue" })));
    }
    expect(sessionStorage.getItem(intentKey)).toBeNull();
    expect(saved()[method === "Google" ? "cabin" : "managed"].token).toBe(method === "Google" ? "C" : "M");
    tab.unmount();
    expect(await mount().send()).toBe(method === "Google" ? "CabinSession C" : "ManagedSession M");
  });

  it("a repeated sign-out on a suppressed legacy tab has no authority to clear", async () => {
    residue();
    sessionStorage.setItem(intentKey, "legacy");
    const before = { ...localStorage };
    const tab = mount();
    await tab.out();
    expect({ ...localStorage }).toEqual(before);
    expect(sessionStorage.getItem(intentKey)).toBe("legacy");
  });

  it("a stale tab cannot bind its intent to a replacement even with the same email", async () => {
    localStorage.setItem(key, record({ cabin }));
    const tab = mount();
    const winner = JSON.stringify({ rev: 7, nonce: "winner", cabin });
    localStorage.setItem(key, winner);
    await tab.out();
    expect(sessionStorage.getItem(intentKey)).toBeNull();
    expect(localStorage.getItem(key)).toBe(winner);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("failed explicit managed recovery leaves legacy suppression in place", async () => {
    residue();
    sessionStorage.setItem(intentKey, "legacy");
    render(<MagicLinkLanding token="synthetic" />);
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    try { await act(async () => fireEvent.click(screen.getByRole("button", { name: "Continue" }))); }
    finally { spy.mockRestore(); }
    expect(sessionStorage.getItem(intentKey)).toBe("legacy");
    expect(await mount().send()).toBeUndefined();
  });

  it("blocked intent reads fail closed without shared cleanup", async () => {
    localStorage.setItem(key, record({ managed }));
    const get = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function(k) {
      if (k === intentKey) throw new Error("blocked");
      return get.call(this, k);
    });
    const tab = mount();
    expect(await tab.send()).toBeUndefined();
    expect(tab.auth().storageProblem).toBe("unavailable");
    expect(saved().managed).toEqual(managed);
  });

  it("blocked intent writes still allow the original guarded clear and warn", async () => {
    localStorage.setItem(key, record({ managed }));
    const tab = mount();
    const set = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(k, v) {
      if (k === intentKey) throw new Error("blocked");
      return set.call(this, k, v);
    });
    await tab.out();
    expect(saved().empty).toBe(true);
    expect(tab.auth().storageProblem).toBe("unavailable");
  });

  it("marker removal failure leaves the tab suppressed and reports storage failure", async () => {
    localStorage.setItem(key, record({ managed }));
    sessionStorage.setItem(intentKey, binding);
    const remove = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function(k) {
      if (k === intentKey) throw new Error("blocked");
      remove.call(this, k);
    });
    const tab = mount();
    await act(async () => {});
    expect(tab.auth()).toMatchObject({ signedIn: false, storageProblem: "unavailable" });
    expect(saved().empty).toBe(true);
    expect(sessionStorage.getItem(intentKey)).toBe(binding);
  });

  it("matching intent retries before spending a single-use link", async () => {
    localStorage.setItem(key, record({ managed }));
    sessionStorage.setItem(intentKey, binding);
    render(<MagicLinkLanding token="synthetic" />);
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    try { await act(async () => fireEvent.click(screen.getByRole("button", { name: "Continue" }))); }
    finally { spy.mockRestore(); }
    expect(fetch).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(intentKey)).toBe(binding);
    expect(saved().managed).toEqual(managed);
  });

  it("failed tombstone retains intent for another reload", async () => {
    localStorage.setItem(key, record({ managed }));
    const set = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(k, v) {
      if (k === key) throw new Error("blocked");
      return set.call(this, k, v);
    });
    const tab = mount();
    await tab.out();
    expect(sessionStorage.getItem(intentKey)).toBe(binding);
    tab.unmount();
    spy.mockRestore();
    const reload = mount();
    expect(reload.auth().signedIn).toBe(false);
    await act(async () => {});
    expect(saved().empty).toBe(true);
    expect(sessionStorage.getItem(intentKey)).toBeNull();
  });
});

describe("forced reload with a queued sign-out", () => {
  let pending;
  beforeEach(() => {
    pending = [];
    vi.stubGlobal("navigator", { locks: { request: (_, fn) => new Promise((resolve, reject) =>
      pending.push(() => Promise.resolve().then(fn).then(resolve, reject))) } });
  });

  it.each(["cabin", "managed", "legacy"])("%s intent contains only the expected binding or a sentinel", async type => {
    if (type === "legacy") residue();
    else localStorage.setItem(key, record(type === "cabin" ? { cabin } : { managed }));
    const tab = mount();
    const before = { ...localStorage };
    await tab.out();
    expect({ ...sessionStorage }).toEqual({ [intentKey]: type === "legacy" ? "legacy" : binding });
    expect({ ...localStorage }).toEqual(before);
    tab.unmount();
    const reload = mount();
    expect(reload.auth().signedIn).toBe(false);
    expect(pending).toHaveLength(2);
    if (type === "legacy") {
      await act(async () => { await pending.shift()(); }); // queued migration must cancel
      expect({ ...localStorage }).toEqual(before);
    }
    if (type !== "legacy") {
      expect(reload.auth().signOutPending).toBe(true);
      await act(async () => { await pending.pop()(); });
      expect(saved().empty).toBe(true);
      expect(sessionStorage.getItem(intentKey)).toBeNull();
    } else {
      expect({ ...localStorage }).toEqual(before);
      expect(reload.auth().signOutPending).toBe(false);
      // The original live writer still has its snapshot. A competing viewer
      // must defeat it even if the browser happens to let it finish.
      localStorage.setItem("cabinSessionToken", "winner");
    }
    // Settle the original request too, simulating a late callback.
    await act(async () => { await pending.shift()(); });
    expect(fetch).not.toHaveBeenCalled();
    if (type === "legacy") expect(localStorage.getItem("cabinSessionToken")).toBe("winner");
  });

  it("a replacement while retry waits wins without adoption or revocation", async () => {
    localStorage.setItem(key, record({ cabin }));
    sessionStorage.setItem(intentKey, binding);
    const tab = mount();
    const winner = JSON.stringify({ rev: 7, nonce: "new", cabin });
    localStorage.setItem(key, winner);
    await act(async () => { await pending.shift()(); });
    expect(tab.auth().signedIn).toBe(false);
    expect(localStorage.getItem(key)).toBe(winner);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("a newer private intent cancels a queued retry even when the record still matches", async () => {
    localStorage.setItem(key, record({ managed }));
    sessionStorage.setItem(intentKey, binding);
    const tab = mount();
    const newer = JSON.stringify([8, "new"]);
    sessionStorage.setItem(intentKey, newer);
    await act(async () => { await pending.shift()(); });
    expect(tab.auth().signedIn).toBe(false);
    expect(sessionStorage.getItem(intentKey)).toBe(newer);
    expect(saved().managed).toEqual(managed);
  });

  it("a late operation cannot erase newer private intent", async () => {
    localStorage.setItem(key, record({ managed }));
    const tab = mount();
    await tab.out();
    const newer = JSON.stringify([8, "new"]);
    sessionStorage.setItem(intentKey, newer);
    await act(async () => { await pending.shift()(); });
    expect(saved().managed).toEqual(managed);
    expect(sessionStorage.getItem(intentKey)).toBe(newer);
  });
});
