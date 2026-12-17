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

  it("a changed snapshot during hydration is ownership loss, not storage denial", async () => {
    localStorage.setItem("cabinSessionToken", "A");
    localStorage.setItem("cabinSessionExpiresAt", String(cabin("A").expiresAt));
    const get = Storage.prototype.getItem;
    let first = true;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function(k) {
      const value = get.call(this, k);
      if (first && k === "cabinSessionToken") {
        first = false;
        localStorage.setItem(k, "B");
      }
      return value;
    });
    const tab = openSharedSession();
    expect(tab.problem).toBe("changed");
    expect(tab.startedUnavailable).toBe(false);
    expect(tab.session).toBeNull();
    expect(tab.initialize()).toBeNull();
    expect(await tab.replace(null)).toBe(false);
    expect(localStorage.getItem("cabinSessionToken")).toBe("B");
  });

  it("a blank legacy credential is never used and recovers to a tombstone", async () => {
    localStorage.setItem("managedSessionToken", "  ");
    localStorage.setItem("managedSessionExpiresAt", String(managed.expiresAt));
    const tab = openSharedSession();
    expect(tab.session).toBeNull();
    expect(await tab.initialize()).toBe(true);
    expect(saved().empty).toBe(true);
  });

  it("legacy cleanup stops when a writer replaces a token between removals", async () => {
    localStorage.setItem("managedSessionToken", "A");
    localStorage.setItem("managedSessionExpiresAt", String(managed.expiresAt));
    localStorage.setItem("managedSessionRole", "HOUSEHOLD_MEMBER");
    const remove = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function(k) {
      remove.call(this, k);
      if (k === "managedSessionExpiresAt") localStorage.setItem("managedSessionToken", "B");
    });
    const tab = openSharedSession();
    await tab.initialize();
    expect(localStorage.getItem("managedSessionToken")).toBe("B");
    expect(localStorage.getItem("managedSessionRole")).toBe("HOUSEHOLD_MEMBER");
    expect(saved().empty).toBe(true);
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

  it("legacy managed metadata never authorizes restoring a bearer", async () => {
    localStorage.setItem("managedSessionToken", "M");
    localStorage.setItem("managedSessionExpiresAt", String(managed.expiresAt));
    localStorage.setItem("managedSessionRole", "HOUSEHOLD_MEMBER");
    await openSharedSession().initialize();
    expect(saved().empty).toBe(true);
    expect(openSharedSession().session).toBeNull();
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

  it("retires both legacy tokens before a metadata removal can fail", async () => {
    localStorage.setItem("cabinSessionToken", "A");
    localStorage.setItem("managedSessionToken", "B");
    localStorage.setItem("cabinSessionExpiresAt", String(managed.expiresAt));
    const remove = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function(k) {
      if (k === "cabinSessionExpiresAt") throw new Error("blocked");
      remove.call(this, k);
    });
    const tab = openSharedSession();
    expect(await tab.initialize()).toBe(false);
    expect(tab.problem).toBe("unavailable");
    expect(saved().empty).toBe(true);
    expect(localStorage.getItem("cabinSessionToken")).toBeNull();
    expect(localStorage.getItem("managedSessionToken")).toBeNull();
    expect(localStorage.getItem("cabinSessionExpiresAt")).not.toBeNull();
    expect(openSharedSession().session).toBeNull();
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

describe.each([false, true])("S1 cutover with bridge intent, locks=%s", locked => {
  beforeEach(() => {
    const locks = locked ? { request: (_, fn) => Promise.resolve().then(fn) } : undefined;
    vi.stubGlobal("navigator", { locks });
    localStorage.setItem("managedSessionToken", "A");
    localStorage.setItem("managedSessionExpiresAt", String(managed.expiresAt));
  });
  afterEach(() => sessionStorage.clear());

  it.each(["legacy", "", "{", '[7,"prior"]'])("suppresses %j before legacy migration", async intent => {
    sessionStorage.setItem("cabinSignedOut", intent);
    const before = { ...localStorage };
    const tab = openSharedSession();
    expect(tab.session).toBeNull();
    expect(tab.initialize()).toBeNull();
    expect({ ...localStorage }).toEqual(before);
    expect(sessionStorage.getItem("cabinSignedOut")).toBe(intent);
  });

  it("an intent arriving while migration is waiting blocks the first record", async () => {
    const tab = openSharedSession();
    sessionStorage.setItem("cabinSignedOut", "legacy");
    await tab.initialize();
    expect(localStorage.getItem(sessionKey)).toBeNull();
    expect(localStorage.getItem("managedSessionToken")).toBe("A");
  });

  it("a matching intent suppresses migration and retries only against its snapshot", async () => {
    localStorage.setItem(sessionKey, JSON.stringify({ rev: 2, nonce: "prior", managed }));
    sessionStorage.setItem("cabinSignedOut", '[2,"prior"]');
    const tab = openSharedSession();
    expect(tab.session).toBeNull();
    expect(tab.initialize()).toBeNull();
    const winner = JSON.stringify({ rev: 2, nonce: "winner", managed });
    localStorage.setItem(sessionKey, winner);
    expect(await tab.commitLogout({ resume: true })).toBe(false);
    expect(localStorage.getItem(sessionKey)).toBe(winner);
  });

  it.each(["cabinSessionToken", "cabinSessionExpiresAt", "cabinSessionEmail", "managedSessionToken",
    "managedSessionExpiresAt", "managedSessionEmail", "managedSessionRole"])("a change to %s defeats stale migration", async field => {
    const stale = openSharedSession();
    localStorage.setItem(field, "winner");
    const winner = { ...localStorage };
    expect(await stale.initialize()).toBe(false);
    expect({ ...localStorage }).toEqual(winner);
  });
});
