// A failed Ignore, snooze or Restore is reported for the check it was taken on, and for no other.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { AppContext, RulesPanel, endAcknowledgmentSession } from "./App.jsx";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); endAcknowledgmentSession(); });

const alert = (id, title, severity = "WARN") => ({ alertId: `device:${id}:sample`, sourceDeviceId: id, location: "cabin",
  severity, condition: "MISSED_CHECKIN", title, detail: "Synthetic." });
const A = alert("a", "Alpha sensor silent");
const B = alert("b", "Bravo sensor silent");
const C = alert("c", "Charlie sensor silent");
const ignoredC = [{ alertKey: C.alertId, mode: "IGNORED" }];

const ok = () => Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
const refused = () => Promise.resolve({ ok: false, status: 500, json: async () => ({}) });
function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

function renderCard({ alerts = [A, B, C], acks = ignoredC, answers = [] } = {}) {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  const writes = [];
  const authedFetch = vi.fn((url, init) => {
    // Reads by the rest of the panel are not under test and stay unanswered, so they cannot update state after a test ends.
    if (!url.includes("/api/alerts/acknowledgments") || !init?.method || init.method === "GET") return new Promise(() => {});
    writes.push({ url, ...init });
    return (answers.shift() || ok)();
  });
  const auth = { authedFetch };
  const ui = (activeLocation, feed = {}) => (
    <AppContext.Provider value={{ activeLocation, activeAlertLocations: ["cabin", "home"], activeAlerts: alerts,
      alertAcknowledgments: acks, refreshAlertAcknowledgments: vi.fn(), ...feed }}>
      <RulesPanel auth={auth} />
    </AppContext.Provider>
  );
  const { rerender } = render(ui("cabin"));
  return { writes, at: (location) => rerender(ui(location)), feed: (value) => rerender(ui("cabin", value)) };
}

const row = (item) => screen.getByText(item.title, { selector: ".active-condition-title-row strong" }).closest(".active-condition");
const open = (item) => fireEvent.click(within(row(item)).getByRole("button", { name: "See more" }));
const ignore = (item) => act(async () => { fireEvent.click(within(row(item)).getByRole("button", { name: "Ignore for now" })); });
const restore = async () => {
  fireEvent.click(screen.getByRole("button", { name: /1 silenced/i }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Restore" })); });
};

describe("a failure is not shown under another check", () => {
  it("a failed Restore while an unrelated row is expanded", async () => {
    renderCard({ answers: [refused] });
    open(B);
    await restore();
    expect(row(B).textContent).not.toContain("HTTP 500");
    expect(screen.getByText(/HTTP 500/).textContent).toContain(C.title);
  });

  it("a failed Ignore on A, then opening B", async () => {
    renderCard({ answers: [refused] });
    open(A);
    await ignore(A);
    open(B);
    expect(row(B).textContent).not.toContain("HTTP 500");
    expect(screen.getByText(/HTTP 500/).textContent).toContain(A.title);
  });

  it("an Ignore on A that fails after B has been opened", async () => {
    const pending = deferred();
    renderCard({ answers: [() => pending.promise] });
    open(A);
    await ignore(A);
    open(B);
    await act(async () => { pending.resolve(await refused()); });
    expect(row(B).textContent).not.toContain("HTTP 500");
    expect(screen.getByText(/HTTP 500/).textContent).toContain(A.title);
  });
});

describe("a failure stays with its own action", () => {
  it("stays visible after clicking outside the card", async () => {
    renderCard({ acks: [], answers: [refused] });
    open(A);
    await ignore(A);
    fireEvent.mouseDown(document.body);
    expect(screen.getByRole("alert").textContent).toContain(`Couldn't ignore “${A.title}”: HTTP 500`);
  });

  it("is not cleared by a successful action on another check", async () => {
    renderCard({ answers: [refused, ok] });
    open(A);
    await ignore(A);
    open(B);
    await ignore(B);
    expect(screen.getByRole("alert").textContent).toContain(A.title);
  });

  it("is cleared by a successful retry on the same check", async () => {
    renderCard({ answers: [refused, ok] });
    open(A);
    await ignore(A);
    await ignore(A);
    expect(screen.queryByText(/HTTP 500/)).toBeNull();
  });

  it("a second attempt cannot start until the first has answered, and a retry after that succeeds", async () => {
    const pending = deferred();
    const { writes } = renderCard({ answers: [() => pending.promise, ok] });
    open(A);
    await ignore(A);
    await ignore(A);
    expect(writes).toHaveLength(1);
    await act(async () => { pending.resolve(await refused()); });
    expect(screen.getByRole("alert").textContent).toContain(A.title);
    await ignore(A);
    expect(writes).toHaveLength(2);
    expect(screen.queryByText(/HTTP 500/)).toBeNull();
  });

  it("is not shown while another location is selected", async () => {
    const { at } = renderCard({ answers: [refused] });
    open(A);
    await ignore(A);
    at("home");
    expect(screen.queryByText(/HTTP 500/)).toBeNull();
    at("cabin");
    expect(screen.getByText(/HTTP 500/)).toBeTruthy();
  });

  it("can be dismissed", async () => {
    renderCard({ answers: [refused] });
    open(A);
    await ignore(A);
    fireEvent.click(screen.getByRole("button", { name: `Dismiss: ${A.title}` }));
    expect(screen.queryByText(/HTTP 500/)).toBeNull();
  });

  it("does not show the text of a network error", async () => {
    renderCard({ answers: [() => Promise.reject(new TypeError("failed to reach https://internal.test/?token=synthetic"))] });
    open(A);
    await ignore(A);
    expect(screen.getByRole("alert").textContent).toContain(`Couldn't ignore “${A.title}”: The request did not complete.`);
    expect(document.body.textContent).not.toContain("token=synthetic");
  });
});

describe("a retained failure does not produce an all-clear while the answer is unknown", () => {
  const empty = { activeAlerts: [], alertAcknowledgments: [] };
  const allClear = /No status checks need attention/;
  it.each([
    ["the automation feed is still loading", { ...empty, automationAlertsLoading: true }],
    ["the selected location has not answered", { ...empty, activeAlertLocations: [] }],
  ])("%s", async (_, pendingFeed) => {
    const { feed } = renderCard({ answers: [refused] });
    open(A);
    await ignore(A);
    feed(pendingFeed);
    expect(screen.getByRole("alert").textContent).toContain(A.title);
    expect(screen.queryByText(allClear)).toBeNull();
    feed(empty);
    expect(screen.getByText(allClear)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(A.title);
  });

  it("a failure that arrives after the feed has become pending", async () => {
    const pending = deferred();
    const { feed } = renderCard({ answers: [() => pending.promise] });
    open(A);
    await ignore(A);
    feed({ ...empty, automationAlertsLoading: true });
    await act(async () => { pending.resolve(await refused()); });
    expect(screen.getByRole("alert").textContent).toContain(A.title);
    expect(screen.queryByText(allClear)).toBeNull();
  });
});

describe("only fixed wording is shown for a failure", () => {
  const secret = "synthetic-private-detail";
  const answered = (status, body) => () => Promise.resolve({ ok: false, status, json: async () => body });
  const abort = () => Promise.reject(Object.assign(new Error(`aborted https://internal.test/?k=${secret}`), { name: "AbortError" }));
  it.each([
    ["a generic Error", () => Promise.reject(new Error(`boom at https://internal.test/?k=${secret}`)), "The request did not complete. It may or may not have been saved."],
    ["an AbortError", abort, "The request did not complete. It may or may not have been saved."],
    ["a 400 with server text", answered(400, { error: secret }), "The server did not allow this change (HTTP 400)."],
    ["a 500 with server text", answered(500, { error: secret }), "HTTP 500"],
    ["a 403 with server text", answered(403, { error: secret }), "You are not allowed to change this check (HTTP 403)."],
    ["a 409 escalation", answered(409, { error: `Alert is CRITICAL ${secret}` }), "This check is now critical. Refresh, then snooze it as a critical alert."],
  ])("%s", async (_, answer, message) => {
    renderCard({ answers: [answer] });
    open(A);
    await ignore(A);
    expect(screen.getByRole("alert").textContent).toBe(`Couldn't ignore “${A.title}”: ${message} Dismiss`);
    expect(document.body.textContent).not.toContain(secret);
  });
});

it("the one hour snooze on a CRITICAL check sends expectedSeverity CRITICAL", async () => {
  const D = alert("d", "Delta leak alarm", "CRITICAL");
  const { writes } = renderCard({ alerts: [D], acks: [] });
  open(D);
  fireEvent.click(within(row(D)).getByRole("button", { name: /remind me in/i }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "1 hour" })); });
  expect(writes).toHaveLength(1);
  expect(JSON.parse(writes[0].body)).toMatchObject({ alertKey: D.alertId, mode: "SNOOZED", expectedSeverity: "CRITICAL" });
});
