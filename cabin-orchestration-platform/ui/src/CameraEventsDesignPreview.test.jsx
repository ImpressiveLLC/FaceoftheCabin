import React from "react";
import { describe, expect, it, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { CameraEventsDesignPreview } from "./CameraEventsDesignPreview";
import { cameraDisplayName, cameraEventLabel } from "./cameraEventPresentation";
afterEach(cleanup);

describe("Camera Events design", () => {
  it("uses human labels without turning an unknown detection into a vehicle", () => {
    expect(cameraDisplayName("home_aldrich_front")).toBe("Aldrich Front");
    expect(cameraEventLabel({ payload: { label: "car" } })).toBe("Vehicle detected");
    expect(cameraEventLabel({ payload: { label: "person", score: 0 } })).toBe("Person detected");
    expect(cameraEventLabel({ eventType: "DETECTION_NEW" })).toBe("Camera activity");
  });
  it("selects synthetic examples independently and labels unimplemented features", () => {
    const { container } = render(<CameraEventsDesignPreview />);
    const rows = screen.getAllByRole("button");
    expect(rows[0].getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(rows[1]);
    expect(rows[0].getAttribute("aria-pressed")).toBe("false");
    expect(rows[1].getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByLabelText("Sample selected event").textContent).toContain("Person detected");
    expect(screen.getByText(/illustrative still, not a recording/)).toBeTruthy();
    expect(screen.getAllByRole("link")).toHaveLength(3);
    expect(container.querySelector("video")).toBeNull();
  });
});

import { vi } from "vitest";
import { waitFor, act } from "@testing-library/react";
import { AppContext, CameraEventsPanel } from "./App.jsx";

it("clears old-scope events and ignores late results after changing the time range", async () => {
  let finishOld;
  const auth = { configured: true, signedIn: true, signOut: vi.fn(), authedFetch: vi.fn(url => {
    if (url.includes("/api/events?")) {
      if (url.includes("window=24h")) return new Promise(resolve => { finishOld = resolve; });
      return Promise.resolve({ ok: false, status: 503 });
    }
    return Promise.resolve({ ok: true, json: async () => [] });
  }) };
  render(<AppContext.Provider value={{ locationCfg: { apiBase: "http://cabin-hub:8090" } }}><CameraEventsPanel auth={auth} /></AppContext.Provider>);
  await waitFor(() => expect(finishOld).toBeTruthy());
  fireEvent.change(screen.getByLabelText("Camera events time range"), { target: { value: "72h" } });
  await screen.findByRole("alert");
  await act(async () => { finishOld({ ok: true, json: async () => [{ eventId: "old", sourceDeviceId: "old_scope_camera", eventType: "DETECTION_NEW", timestamp: "2026-12-01T20:00:00Z", payload: {} }] }); });
  await waitFor(() => expect(screen.queryByText(/Old Scope Camera/)).toBeNull());
  expect(screen.queryByText(/No camera activity/)).toBeNull();
  expect(screen.getByLabelText("Selected event").textContent).toContain("Select a recorded clip");
  localStorage.removeItem("cameraEvents.window");
});

it("surfaces a failed Load older events instead of silently stopping, and keeps loaded events", async () => {
  const page = Array.from({ length: 30 }, (_, i) => ({ eventId: `e${i}`, sourceDeviceId: "front_door", eventType: "DETECTION_NEW", timestamp: "2026-12-01T20:00:00Z", payload: { label: "person" } }));
  const auth = { configured: true, signedIn: true, signOut: vi.fn(), authedFetch: vi.fn(url => {
    if (url.includes("/api/events?")) {
      return url.includes("offset=30") ? Promise.resolve({ ok: false, status: 500 }) : Promise.resolve({ ok: true, json: async () => page });
    }
    return Promise.resolve({ ok: true, json: async () => [] });
  }) };
  render(<AppContext.Provider value={{ locationCfg: { apiBase: "http://cabin-hub:8090" } }}><CameraEventsPanel auth={auth} /></AppContext.Provider>);
  fireEvent.click(await screen.findByText("Load older events"));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("HTTP 500");
  expect(screen.getAllByText(/Person detected/).length).toBeGreaterThan(0);
  localStorage.removeItem("cameraEvents.window");
});

it("keeps the selected-event pane out of a live region so the clip player is not re-announced", () => {
  render(<CameraEventsDesignPreview />);
  expect(screen.getByLabelText("Sample selected event").getAttribute("aria-live")).toBeNull();
});
