import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DmEditForm } from "./App.jsx";

const device = { deviceId: "ha-cabin-temp", name: "Temp", type: "TEMPERATURE_SENSOR", location: "cabin",
  attributes: {} };

function open(auth) {
  const authedFetch = vi.fn(() => Promise.resolve({ ok: true, json: async () => ({
    [device.deviceId]: { source: "adapter", freshnessMinutes: 1560, expectedMinutes: 1560 } }) }));
  render(<DmEditForm device={device} onSaved={() => {}} auth={{ authedFetch, ...auth }} />);
  fireEvent.click(screen.getByText("Expected report interval"));
}

describe("the report interval on the device edit screen", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it.each([
    ["a Viewer session", { signedIn: true, managedUserRole: "VIEWER" }],
    ["a demo link", { signedIn: true, demo: true, managedUserRole: "VIEWER" }],
    ["a guest link", { signedIn: true, guest: true }],
    ["nobody signed in", { signedIn: false }],
  ])("is read only for %s", async (_, auth) => {
    open(auth);
    expect(await screen.findByText(/Readings count as current for 1560 min/)).toBeTruthy();
    expect(screen.queryByText("Set interval")).toBeNull();
    expect(screen.queryByPlaceholderText("1 to 10080")).toBeNull();
  });

  it("can be set by a signed-in editor", async () => {
    open({ signedIn: true });
    expect(await screen.findByText("Set interval")).toBeTruthy();
  });
});
