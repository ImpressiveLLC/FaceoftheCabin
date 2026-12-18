import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { AppContext, MnSeeView } from "./App.jsx";

const pressure = { deviceId: "pipe", type: "WATER_PRESSURE_SENSOR", name: "Pipe",
  location: "cabin", state: "ONLINE", attributes: { psi: 43 } };

async function mount(device, status, shared = false) {
  vi.useFakeTimers();
  const authedFetch = vi.fn(async url => ({ ok: true, json: async () =>
    url.endsWith("/checkin-status") ? { [device.deviceId]: status }
      : { location: "cabin", revision: 1, cards: [] } }));
  vi.stubGlobal("fetch", authedFetch);
  const { container } = render(<AppContext.Provider value={{ displayConfigs: {} }}>
    <MnSeeView devices={[device]} activeLocation="cabin" active={false}
      auth={{ signedIn: true, authedFetch }} sharedPreferencesEnabled={shared} />
  </AppContext.Provider>);
  await act(() => vi.advanceTimersByTimeAsync(0));
  return { tile: container.querySelector(".kpi-tile"), async poll(next) {
    status = next;
    await act(() => vi.advanceTimersByTimeAsync(15000));
  } };
}

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Monitoring reading freshness", () => {
  it("qualifies retained values even on cards without a verdict and recovers on poll", async () => {
    const { tile, poll } = await mount({ ...pressure, lastSeen: new Date().toISOString() }, "LATE");
    expect(tile.textContent).toContain("Stale · Last known");
    expect(tile.textContent).toContain("43 PSI");
    expect(tile.querySelector(".state-badge").textContent).toBe("Late checking in");
    await poll("MISSED");
    expect(tile.textContent).toContain("Not responding");
    expect(tile.textContent).not.toContain("ONLINE");
    await poll("ON_SCHEDULE");
    expect(tile.textContent).not.toContain("Stale");
    expect(tile.textContent).toContain("Freshness unknown");
    expect(tile.textContent).toContain("ONLINE");
  });

  it.each([undefined, "NOT_CONFIGURED", "ON_SCHEDULE"])("does not date a sample from lastSeen (%s)", async status => {
    const { tile } = await mount({ ...pressure, lastSeen: "2020-01-01T00:00:00Z" }, status);
    expect(tile.textContent).toContain("Freshness unknown");
    expect(tile.textContent).not.toContain("Stale");
  });

  it("marks offline values as last known even before check-in data arrives", async () => {
    const { tile } = await mount({ ...pressure, state: "OFFLINE" });
    expect(tile.textContent).toContain("Last known");
    expect(tile.textContent).toContain("OFFLINE");
  });

  it("preserves a prior alarm as historical when the monitor marks the device offline", async () => {
    const { tile } = await mount({ ...pressure, type: "CO_ALARM", state: "OFFLINE",
      attributes: { staleSince: "2026-12-17T12:00:00Z", lastKnownState: "ALARM" } });
    expect(tile.textContent).toContain("Stale · Last known state: ALARM");
    expect(tile.querySelector(".state-badge").textContent).toBe("OFFLINE");
  });

  it.each([false, true])("keeps alarm styling and state on missed check-in (shared=%s)", async shared => {
    const { tile } = await mount({ ...pressure, type: "CO_ALARM", state: "ALARM" }, "MISSED", shared);
    expect(tile.textContent).toContain("Stale");
    expect(tile.classList.contains("kpi-state-alarm")).toBe(true);
    expect(tile.querySelector(".state-badge").textContent).toBe("ALARM");
  });
});
