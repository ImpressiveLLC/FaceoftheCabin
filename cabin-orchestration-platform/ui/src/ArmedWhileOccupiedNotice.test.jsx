// Characterization of the stateful wrapper only: context wiring and the sessionStorage dismissal.
// The detection rule and the banner's markup are covered in App.test.jsx and are not repeated here.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AppContext, ArmedWhileOccupiedNotice } from "./App.jsx";

const KEY = "armedOccupiedDismissed";
const first = "cabin:2026-01-01T10:00:00Z";
const context = (lastUpdated = "2026-01-01T10:00:00Z") => ({
  securityStates: { cabin: { armed: true, lastUpdated } },
  presenceSignals: [{ personId: "resident", location: "cabin", present: true }],
  presenceAutoDerived: true,
  activeProfile: "AWAY",
});
const ui = (value) => <AppContext.Provider value={value}><ArmedWhileOccupiedNotice /></AppContext.Provider>;
const dismiss = () => fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
const stored = () => JSON.parse(sessionStorage.getItem(KEY));

beforeEach(() => sessionStorage.clear());
afterEach(() => { cleanup(); vi.restoreAllMocks(); sessionStorage.clear(); });

describe("ArmedWhileOccupiedNotice", () => {
  it("feeds the rule from context, and follows the context when it changes", () => {
    const { rerender } = render(ui(context()));
    expect(screen.getByRole("alert").textContent).toContain("resident");
    rerender(ui({ ...context(), presenceSignals: [{ personId: "resident", location: "cabin", present: false }] }));
    expect(screen.queryByRole("alert")).toBeNull();
    rerender(ui({ ...context(), presenceSignals: [], presenceAutoDerived: false, activeProfile: "AT_CABIN" }));
    expect(screen.getByRole("alert").textContent).toContain("someone");
  });

  it("restores a stored dismissal on first render", () => {
    sessionStorage.setItem(KEY, JSON.stringify([first]));
    render(ui(context()));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("treats a malformed stored value as no dismissals, and replaces it on dismiss", () => {
    sessionStorage.setItem(KEY, "{not json");
    render(ui(context()));
    dismiss();
    expect(stored()).toEqual([first]);
  });

  // Valid JSON of the wrong shape must not hide the warning or break Dismiss: only an array of strings is restored.
  it.each([
    ["null", null],
    ["an object", { [first]: true }],
    ["a string containing the exact key", `x${first}x`],
    ["a number", 7],
    ["a mixed array containing the key", [first, 7]],
    ["an array holding null", [null]],
  ])("treats stored %s as no dismissals: it renders, dismisses and is replaced", (_, value) => {
    sessionStorage.setItem(KEY, JSON.stringify(value));
    const { unmount } = render(ui(context()));
    expect(screen.getByRole("alert")).toBeTruthy();
    dismiss();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(stored()).toEqual([first]);
    unmount();
    render(ui(context()));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("still renders when storage cannot be read", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    render(ui(context()));
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("still dismisses for this mount when storage cannot be written", () => {
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    render(ui(context()));
    dismiss();
    expect(write).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("persists a dismissal across a remount", () => {
    const { unmount } = render(ui(context()));
    dismiss();
    expect(stored()).toEqual([first]);
    unmount();
    render(ui(context()));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("appends to earlier dismissals, and a new arming shows again", () => {
    sessionStorage.setItem(KEY, JSON.stringify(["home:older"]));
    const { rerender } = render(ui(context()));
    dismiss();
    expect(stored()).toEqual(["home:older", first]);
    rerender(ui(context("2026-01-01T12:00:00Z")));
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});
