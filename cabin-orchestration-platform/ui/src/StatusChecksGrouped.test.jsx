// One Status Checks row can carry several alert keys. An action on it lasts until every key has answered,
// and until then no other write may touch those keys.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import * as App from "./App.jsx";
const { AppContext, RulesPanel } = App;

const calls = [];
afterEach(async () => {
  // Reservations outlive the card, so every held request is answered before the next test.
  for (const call of calls.splice(0)) await call.answer(200);
  cleanup(); vi.unstubAllGlobals(); vi.useRealTimers();
  App.endAcknowledgmentSession?.();
  sessionStorage.clear(); localStorage.clear();
});

const member = (key, { title = "Twin sensor silent", severity = "WARN", location = "cabin", ownerApiBase } = {}) => ({
  alertId: `device:${key}:sample`, sourceDeviceId: key, location, ownerApiBase,
  severity, condition: "MISSED_CHECKIN", title, detail: "Synthetic." });
const twins = [member("k1"), member("k2")];
const other = member("k9", { title: "Other sensor silent" });
const reply = (status) => ({ ok: status < 400, status, json: async () => ({}) });

function setup({ alerts = twins, acks = [], location = "cabin" } = {}) {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  const refresh = vi.fn();
  const authedFetch = vi.fn((url, init) => {
    if (!url.includes("/api/alerts/acknowledgments") || !["POST", "DELETE"].includes(init?.method)) return new Promise(() => {});
    return new Promise((resolve, reject) => {
      let done = false;
      calls.push({ url, ...(init.body ? JSON.parse(init.body) : {}), method: init.method, answer: async (status) => {
        if (done) return;
        done = true;
        await act(async () => { if (status) resolve(reply(status)); else reject(new TypeError("synthetic")); });
      } });
    });
  });
  const auth = { authedFetch };
  const ui = (activeAlerts) => (
    <AppContext.Provider value={{ activeLocation: location, activeAlertLocations: ["cabin", "home"], activeAlerts,
      alertAcknowledgments: acks, refreshAlertAcknowledgments: refresh }}>
      <RulesPanel auth={auth} />
    </AppContext.Provider>
  );
  let view = render(ui(alerts));
  return { refresh, alerts: (next) => view.rerender(ui(next)), remount: () => { view.unmount(); view = render(ui(alerts)); } };
}

const row = (title = "Twin sensor silent") =>
  screen.getByText(title, { selector: ".active-condition-title-row strong" }).closest(".active-condition");
const open = (title) => fireEvent.click(within(row(title)).getByRole("button", { name: "See more" }));
const ignoreButton = () => screen.getByRole("button", { name: "Ignore for now" });
const remindButton = () => screen.getByRole("button", { name: /remind me in/i });
const ignore = () => act(async () => { fireEvent.click(ignoreButton()); });
const snooze = async () => {
  fireEvent.click(remindButton());
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "1 hour" })); });
};
const failure = () => screen.queryByRole("alert")?.textContent ?? null;

describe("a grouped action lasts until every key has answered", () => {
  it("does not report, refresh or re-enable while a sibling write is in flight", async () => {
    const t = setup();
    open();
    await ignore();
    expect(calls).toHaveLength(2);
    await calls[0].answer(500);
    expect(failure()).toBeNull();
    expect(t.refresh).not.toHaveBeenCalled();
    expect(ignoreButton().disabled).toBe(true);
    expect(remindButton().disabled).toBe(true);
    const status = screen.getByText(/Saving: ignore “Twin sensor silent”/);
    expect(status.getAttribute("role")).toBe("status");
    expect(status.getAttribute("aria-busy")).toBe("true");

    await calls[1].answer(200);
    expect(failure()).toBe("Couldn't ignore “Twin sensor silent”: HTTP 500 Part of this was saved. Dismiss");
    expect(t.refresh).toHaveBeenCalledTimes(1);
    expect(ignoreButton().disabled).toBe(false);
    expect(screen.queryByText(/Saving:/)).toBeNull();
  });

  it("a snooze cannot start until the earlier Ignore has fully settled, then a retry succeeds", async () => {
    setup();
    open();
    await ignore();
    await calls[0].answer(500);
    fireEvent.click(remindButton());
    expect(screen.queryByRole("button", { name: "1 hour" })).toBeNull();
    expect(calls).toHaveLength(2);

    await calls[1].answer(500);
    expect(failure()).toContain("HTTP 500");
    await snooze();
    expect(calls.map(c => c.mode)).toEqual(["IGNORED", "IGNORED", "SNOOZED", "SNOOZED"]);
    await calls[2].answer(200);
    await calls[3].answer(200);
    expect(failure()).toBeNull();
  });

  it("two activations before the screen updates send one set of writes", async () => {
    setup();
    open();
    const button = ignoreButton();
    await act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(calls).toHaveLength(2);
  });

  it("refreshes once when every key succeeds", async () => {
    const t = setup();
    open();
    await ignore();
    await calls[1].answer(200);
    expect(t.refresh).not.toHaveBeenCalled();
    await calls[0].answer(200);
    expect(t.refresh).toHaveBeenCalledTimes(1);
    expect(failure()).toBeNull();
  });

  it("refreshes once when every key is refused, and claims nothing was partly saved", async () => {
    const t = setup();
    open();
    await ignore();
    await calls[0].answer(400);
    await calls[1].answer(400);
    expect(t.refresh).toHaveBeenCalledTimes(1);
    expect(failure()).toBe("Couldn't ignore “Twin sensor silent”: The server did not allow this change (HTTP 400). Dismiss");
  });
});

describe("what a mixed result says", () => {
  it.each([
    ["no answer and a success", [0, 200], "The request did not complete. It may or may not have been saved. Part of this was saved."],
    ["a gateway timeout and a refusal", [504, 400], "HTTP 504 It may or may not have been saved."],
    ["a 500 and a 409, 409 last", [500, 409], "This check is now critical. Refresh, then snooze it as a critical alert."],
    ["a 409 and a success", [409, 200], "This check is now critical. Refresh, then snooze it as a critical alert. Part of this was saved."],
    ["a 409 and no answer", [409, 0], "This check is now critical. Refresh, then snooze it as a critical alert. It may or may not have been saved."],
  ])("%s", async (_, statuses, message) => {
    setup();
    open();
    await ignore();
    await calls[0].answer(statuses[0]);
    await calls[1].answer(statuses[1]);
    expect(failure()).toBe(`Couldn't ignore “Twin sensor silent”: ${message} Dismiss`);
  });

  it("a partly saved snooze of a CRITICAL row adds no request and offers no Ignore", async () => {
    setup({ alerts: [member("k1", { severity: "CRITICAL" }), member("k2", { severity: "CRITICAL" })] });
    open();
    await snooze();
    expect(calls.map(c => [c.mode, c.expectedSeverity])).toEqual([["SNOOZED", "CRITICAL"], ["SNOOZED", "CRITICAL"]]);
    await calls[0].answer(409);
    await calls[1].answer(200);
    expect(calls).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Ignore for now" })).toBeNull();
  });
});

describe("which actions wait", () => {
  it("a row that gains a key while pending stays blocked as a whole", async () => {
    const t = setup();
    open();
    await ignore();
    t.alerts([...twins, member("k3")]);
    expect(ignoreButton().disabled).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("Restore of a key that is still being written waits for it", async () => {
    setup({ alerts: [member("k1")], acks: [] });
    open();
    await ignore();
    cleanup();
    setup({ alerts: [other], acks: [{ alertKey: "device:k1:sample", mode: "IGNORED" }] });
    fireEvent.click(screen.getByRole("button", { name: /1 silenced/i }));
    expect(screen.getByRole("button", { name: "Restore" }).disabled).toBe(true);
    await calls[0].answer(200);
    expect(screen.getByRole("button", { name: "Restore" }).disabled).toBe(false);
  });

  it("an Ignore waits for a Restore of the same key", async () => {
    setup({ alerts: [other], acks: [{ alertKey: "device:k1:sample", mode: "IGNORED" }] });
    fireEvent.click(screen.getByRole("button", { name: /1 silenced/i }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Restore" })); });
    expect(calls.map(c => c.method)).toEqual(["DELETE"]);
    cleanup();
    setup({ alerts: [member("k1")] });
    open();
    expect(ignoreButton().disabled).toBe(true);
  });

  it("leaving the panel and coming back keeps the wait", async () => {
    const t = setup();
    open();
    await ignore();
    t.remount();
    open();
    expect(ignoreButton().disabled).toBe(true);
    await calls[0].answer(200);
    expect(ignoreButton().disabled).toBe(true);
    await calls[1].answer(200);
    expect(ignoreButton().disabled).toBe(false);
  });

  it("an unrelated row stays usable", async () => {
    setup({ alerts: [...twins, other] });
    open();
    await ignore();
    open("Other sensor silent");
    expect(within(row("Other sensor silent")).getByRole("button", { name: "Ignore for now" }).disabled).toBe(false);
  });

  it("the same key and title owned by another backend stays usable, and messages name the location", async () => {
    setup({ location: "both", alerts: [member("k1", { ownerApiBase: "http://one.test" }), member("k1", { location: "home", ownerApiBase: "http://two.test" })] });
    const rows = () => screen.getAllByText("Twin sensor silent", { selector: ".active-condition-title-row strong" }).map(e => e.closest(".active-condition"));
    const at = (location) => rows().find(r => r.textContent.includes(location));
    fireEvent.click(within(at("cabin")).getByRole("button", { name: "See more" }));
    await act(async () => { fireEvent.click(ignoreButton()); });
    expect(screen.getByText(/Saving: ignore “Twin sensor silent” \(cabin\)/)).toBeTruthy();
    fireEvent.click(within(at("home")).getByRole("button", { name: "See more" }));
    expect(ignoreButton().disabled).toBe(false);
    await calls[0].answer(400);
    expect(failure()).toContain("Couldn't ignore “Twin sensor silent” (cabin):");
  });
});

describe("a slow answer", () => {
  it("stays blocked with no time limit, adds guidance after a delay, and leaves no timer behind", async () => {
    vi.useFakeTimers();
    setup();
    open();
    await ignore();
    expect(screen.queryByText(/Still waiting/)).toBeNull();
    await act(async () => { vi.advanceTimersByTime(8000); });
    const status = screen.getByText(/Still waiting for confirmation/);
    expect(status.textContent).toContain("Trying again could conflict with this change, so this check's other actions wait until it finishes.");
    expect(status.textContent).not.toMatch(/reload/i);
    await act(async () => { vi.advanceTimersByTime(60 * 60 * 1000); });
    expect(ignoreButton().disabled).toBe(true);
    expect(calls).toHaveLength(2);
    await calls[0].answer(200);
    await calls[1].answer(200);
    expect(screen.queryByText(/Still waiting/)).toBeNull();
    expect(ignoreButton().disabled).toBe(false);
  });

  it("an answer before the delay cancels the guidance timer", async () => {
    vi.useFakeTimers();
    setup();
    open();
    const before = vi.getTimerCount();
    await ignore();
    expect(vi.getTimerCount()).toBe(before + 1);
    await calls[0].answer(200);
    await calls[1].answer(200);
    expect(vi.getTimerCount()).toBe(before);
  });
});

describe("feedback belongs to the session that took the action".trim(), () => {
  const newSession = () => act(async () => { App.endAcknowledgmentSession?.(); });
  const generic = "Another change to this check is still being saved.";

  it("a mixed result that lands after leaving and reopening the panel is shown", async () => {
    const t = setup();
    open();
    await ignore();
    t.remount();
    await calls[0].answer(409);
    await calls[1].answer(200);
    expect(failure()).toBe("Couldn't ignore “Twin sensor silent”: This check is now critical. Refresh, then snooze it as a critical alert. Part of this was saved. Dismiss");
  });

  it("a failure already shown survives leaving and reopening the panel", async () => {
    const t = setup();
    open();
    await ignore();
    await calls[0].answer(400);
    await calls[1].answer(400);
    t.remount();
    expect(failure()).toContain("HTTP 400");
  });

  it("a session change while pending keeps the wait and drops the detail", async () => {
    setup();
    open();
    await ignore();
    await newSession();
    expect(screen.queryByText(/Saving:/)).toBeNull();
    expect(screen.getByText(generic).getAttribute("role")).toBe("status");
    expect(ignoreButton().disabled).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("a write that answers after the session changed reports nothing, refreshes nothing, and releases only when all have answered", async () => {
    const t = setup();
    open();
    await ignore();
    await newSession();
    await calls[0].answer(500);
    expect(ignoreButton().disabled).toBe(true);
    await calls[1].answer(200);
    expect(failure()).toBeNull();
    expect(t.refresh).not.toHaveBeenCalled();
    expect(ignoreButton().disabled).toBe(false);
    expect(screen.queryByText(generic)).toBeNull();
  });

  it("a blocked Restore tells the next session only that something is being saved", async () => {
    setup({ alerts: [member("k1")] });
    open();
    await ignore();
    cleanup();
    await newSession();
    setup({ alerts: [other], acks: [{ alertKey: "device:k1:sample", mode: "IGNORED" }] });
    fireEvent.click(screen.getByRole("button", { name: /1 silenced/i }));
    expect(screen.getByText(generic)).toBeTruthy();
    expect(screen.queryByText(/Saving:/)).toBeNull();
  });

  const signedInHook = () => {
    const expiresAt = Date.now() + 3600000;
    localStorage.setItem("cabinSharedSession", JSON.stringify({
      rev: 1, nonce: "fixture", cabin: { token: "synthetic", email: null, expiresAt },
    }));
    return renderHook(() => App.useGoogleAuth());
  };

  it("signing out clears a kept failure", async () => {
    setup();
    open();
    await ignore();
    await calls[0].answer(400);
    await calls[1].answer(400);
    expect(failure()).toContain("HTTP 400");
    const hook = signedInHook();
    act(() => hook.result.current.signOut());
    expect(failure()).toBeNull();
  });

  it("a 401 that clears the session clears a kept failure", async () => {
    setup();
    open();
    await ignore();
    await calls[0].answer(400);
    await calls[1].answer(400);
    const hook = signedInHook();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 401 })));
    const base = import.meta.env.VITE_CABIN_API_BASE || "http://cabin-hub:8090";
    await act(async () => { await hook.result.current.authedFetch(`${base}/api/rules`); });
    expect(hook.result.current.sessionExpired).toBe(true);
    expect(failure()).toBeNull();
  });
});
