import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DeviceDiscoveryOverlay } from "./App";

afterEach(cleanup);
const replace = () => screen.getByRole("button", { name: /replace device settings/i });
const check = name => screen.getByRole("checkbox", { name });

async function open(suggestions, deviceLifecycle = "ASSIGNED") {
  const device = { deviceId: "fixture", location: "cabin", name: "Original", type: "CONTACT_SENSOR",
    attributes: { deviceLifecycle, capabilities: ["COMMAND", "TELEMETRY"] } };
  const matches = suggestions.map((fields, index) => ({
    summary: "Result " + index, confidence: "low", sources: [], installGuide: { mode: "linkonly" }, ...fields,
  }));
  const writes = [];
  const authedFetch = vi.fn(async (url, options) => {
    if (url.endsWith("/apply")) writes.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ deviceId: device.deviceId, runId: "run", matches }) };
  });
  render(<DeviceDiscoveryOverlay device={device} mode="replace" auth={{ authedFetch }}
    onClose={vi.fn()} onApplied={vi.fn()} />);
  await screen.findByText("Result 0");
  return writes;
}

it.each([
  { suggestedName: "Original", suggestedType: "CONTACT_SENSOR", suggestedCapabilities: ["TELEMETRY", "COMMAND"] },
  { suggestedName: "   " },
  { suggestedReportedFields: ["temperature"] },
])("disables replacement without a supported change %j", async suggestion => {
  const writes = await open([suggestion]);
  expect(replace().disabled).toBe(true);
  expect(screen.queryAllByRole("checkbox").every(box => box.disabled)).toBe(true);
  fireEvent.click(replace());
  expect(writes).toEqual([]);
});

it.each(["CANDIDATE", "DEFERRED", "IGNORED"])("blocks replacement for %s", async lifecycle => {
  await open([{ suggestedName: "New" }], lifecycle);
  expect(replace().disabled).toBe(true);
});

it("clears stale selections on match switch and sends only a selected change", async () => {
  const writes = await open([{ suggestedName: "First", suggestedType: "LOCK" },
    { suggestedName: "Original", suggestedType: "MOTION_SENSOR", suggestedCapabilities: ["TELEMETRY"] }], "AVAILABLE");
  fireEvent.click(check(/type/i));
  fireEvent.click(screen.getByRole("button", { name: /Match 2/ }));
  expect(check(/type/i).checked).toBe(false);
  expect(replace().disabled).toBe(true);
  fireEvent.click(check(/capabilities/i));
  fireEvent.click(replace());
  await waitFor(() => expect(writes).toEqual([{ runId: "run", mode: "replace", fields: { capabilities: ["TELEMETRY"] } }]));
});
