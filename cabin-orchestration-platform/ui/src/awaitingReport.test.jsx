import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { deviceStateText, DmDeviceDetail } from "./App.jsx";

const device = (state, attributes) => ({
  deviceId: "z2m-synthetic", name: "Synthetic Sensor", type: "TEMPERATURE_SENSOR", state, location: "cabin",
  lastSeen: "2026-11-30T19:18:37Z", attributes: { enabled: true, deviceLifecycle: "ASSIGNED", ...attributes },
});

describe("a device not heard from since the hub restarted", () => {
  afterEach(cleanup);

  it("reads as waiting, only while its state is unknown", () => {
    expect(deviceStateText(device("UNKNOWN", { awaitingFirstReport: true }))).toBe("Waiting for report");
    expect(deviceStateText(device("ONLINE", { awaitingFirstReport: true }))).toBe("ONLINE");
    expect(deviceStateText(device("UNKNOWN", {}))).toBe("UNKNOWN");
  });

  it("does not show the restart time as Last seen", () => {
    render(<DmDeviceDetail device={device("UNKNOWN", { awaitingFirstReport: true })} checkinStatus="ON_SCHEDULE" />);

    expect(screen.getByText("No report since the hub restarted")).toBeTruthy();
    expect(screen.getByText("Waiting for report")).toBeTruthy();
    expect(screen.queryByText("awaitingFirstReport")).toBeNull();
  });
});
