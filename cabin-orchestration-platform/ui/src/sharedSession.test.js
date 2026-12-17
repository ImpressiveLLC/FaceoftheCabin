import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openSharedSession, sessionKey } from "./sharedSession";

const cabin = token => ({ token, expiresAt: 4102444800000, email: token + "@example.test" });
const managed = { ...cabin("M"), role: "HOUSEHOLD_MEMBER" };
const saved = () => JSON.parse(localStorage.getItem(sessionKey));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe.each([false, true])("shared session, locks=%s", locked => {
  beforeEach(() => {
    let tail = Promise.resolve();
    const locks = locked ? { request: (_, fn) => (tail = tail.then(fn, fn)) } : undefined;
    vi.stubGlobal("navigator", { locks });
  });

  it("one value per write, tombstones survive clears and a backward clock step", async () => {
    const time = vi.spyOn(Date, "now").mockReturnValue(100000);
    const set = vi.spyOn(Storage.prototype, "setItem");
    const tab = openSharedSession();
    const nonces = new Set();
    for (const [i, value] of [cabin("A"), managed, null, null].entries()) {
      time.mockReturnValue(99999 - i);
      expect(await tab.replace(value)).toBe(true);
      const record = saved();
      expect(record.rev).toBe(i + 1);
      nonces.add(record.nonce);
      expect(openSharedSession().session).toEqual(value);
      expect(localStorage.length).toBe(1);
    }
    expect(saved().empty).toBe(true);
    expect(set).toHaveBeenCalledTimes(4);
    expect(nonces.size).toBe(4);
  });

  it("migration commits before retiring old keys and never reads them again", async () => {
    localStorage.setItem("cabinSessionToken", "A");
    localStorage.setItem("cabinSessionExpiresAt", String(cabin("A").expiresAt));
    localStorage.setItem("cabinSessionEmail", "different@example.test");
    const tab = openSharedSession();
    expect(await tab.initialize()).toBe(true);
    expect(saved().cabin).toEqual({ ...cabin("A"), email: null });
    expect(localStorage.length).toBe(1);
    localStorage.setItem("cabinSessionToken", "old-client");
    localStorage.setItem("managedSessionEmail", managed.email);
    expect(openSharedSession().initialize()).toBeNull();
    expect(openSharedSession().session).toEqual(saved().cabin);
    await tab.replace(null);
    expect(openSharedSession().session).toBeNull();
    expect(saved().empty).toBe(true);
  });

  it("legacy managed metadata cannot grant a different token write controls", async () => {
    localStorage.setItem("managedSessionToken", "M");
    localStorage.setItem("managedSessionExpiresAt", String(managed.expiresAt));
    localStorage.setItem("managedSessionRole", "HOUSEHOLD_MEMBER");
    await openSharedSession().initialize();
    expect(saved().managed).toEqual({ ...managed, email: null, role: "VIEWER" });
  });

  it("legacy mutation after first read cancels migration", async () => {
    localStorage.setItem("cabinSessionToken", "A");
    localStorage.setItem("cabinSessionExpiresAt", String(cabin("A").expiresAt));
    const tab = openSharedSession();
    localStorage.setItem("cabinSessionToken", "B");
    expect(await tab.initialize()).toBe(false);
    expect(saved()).toBeNull();
    expect(localStorage.getItem("cabinSessionToken")).toBe("B");
  });

  it("failed migration leaves the original untouched and stops later writes", async () => {
    localStorage.setItem("cabinSessionToken", "A");
    localStorage.setItem("cabinSessionExpiresAt", String(cabin("A").expiresAt));
    const tab = openSharedSession();
    vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw new Error("quota"); });
    expect(await tab.initialize()).toBe(false);
    expect(await tab.replace(null)).toBe(false);
    expect(saved()).toBeNull();
    expect(localStorage.getItem("cabinSessionToken")).toBe("A");
  });

  it("an interruption during legacy cleanup cannot resurrect the legacy viewer", async () => {
    localStorage.setItem("cabinSessionToken", "A");
    localStorage.setItem("cabinSessionExpiresAt", String(cabin("A").expiresAt));
    const tab = openSharedSession();
    vi.spyOn(Storage.prototype, "removeItem").mockImplementationOnce(() => { throw new Error("blocked"); });
    await tab.initialize();
    expect(tab.problem).toBe("unavailable");
    expect(saved().cabin.token).toBe("A");
    await openSharedSession().replace(null);
    expect(openSharedSession().session).toBeNull();
  });

  it("stale expiry cleanup cannot erase a replacement", async () => {
    await openSharedSession().replace({ ...cabin("old"), expiresAt: 1 });
    const stale = openSharedSession();
    expect(stale.session).toBeNull();
    await openSharedSession().replace(managed);
    expect(await stale.initialize()).toBe(false);
    expect(saved().managed).toEqual(managed);
  });

  it.each([
    ["{", 1], ["null", 1], ['{"rev":1,"nonce":"N","empty":false}', 2],
    [JSON.stringify({ rev: 1, nonce: "N", managed, cabin: cabin("A") }), 2],
    [JSON.stringify({ rev: 1, nonce: "N", managed: { ...managed, role: "UNKNOWN" } }), 2],
    [JSON.stringify({ rev: 2, nonce: "N", cabin: { token: "A" } }), 3],
  ])("repairs malformed records without falling back to legacy", async (raw, nextRev) => {
    localStorage.setItem(sessionKey, raw);
    localStorage.setItem("cabinSessionToken", "A");
    localStorage.setItem("cabinSessionExpiresAt", String(cabin("A").expiresAt));
    const tab = openSharedSession();
    expect(tab.session).toBeNull();
    expect(tab.needsRecovery).toBe(true);
    expect(await tab.replace(managed)).toBe(false);
    expect(localStorage.getItem(sessionKey)).toBe(raw);
    expect(await tab.initialize()).toBe(true);
    expect(saved()).toEqual({ empty: true, rev: nextRev, nonce: expect.any(String) });
    expect(openSharedSession().initialize()).toBeNull();
    expect(await tab.replace(managed)).toBe(true);
    expect(openSharedSession().session).toEqual(managed);
  });

  it("malformed JSON alone recovers once, even with two initialization attempts", async () => {
    localStorage.setItem(sessionKey, "{");
    const tab = openSharedSession();
    await Promise.all([tab.initialize(), tab.initialize()]);
    expect(saved()).toMatchObject({ rev: 1, empty: true });
    expect(tab.needsRecovery).toBe(false);
    expect(await tab.replace(cabin("new"))).toBe(true);
    expect(saved().rev).toBe(2);
  });

  it("a backward revision or new nonce permanently retires this writer", async () => {
    const tab = openSharedSession();
    await tab.replace(cabin("A"));
    await tab.replace(cabin("B"));
    const old = saved();
    localStorage.setItem(sessionKey, JSON.stringify({ ...old, rev: 1 }));
    expect(await tab.replace(null)).toBe(false);
    localStorage.setItem(sessionKey, JSON.stringify(old));
    expect(await tab.replace(null)).toBe(false);
    const other = openSharedSession();
    localStorage.setItem(sessionKey, JSON.stringify({ ...old, nonce: "replacement" }));
    expect(await other.replace(null)).toBe(false);
  });
});

it("a rejected lock never downgrades to unlocked writes", async () => {
  vi.stubGlobal("navigator", { locks: { request: () => Promise.reject(new Error("blocked")) } });
  expect(await openSharedSession().replace(cabin("A"))).toBe(false);
  expect(localStorage.length).toBe(0);
});
