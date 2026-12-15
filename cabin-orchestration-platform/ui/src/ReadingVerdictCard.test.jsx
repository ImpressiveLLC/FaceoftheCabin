// The verdict control inside the real Monitoring cards: keyboard, touch, and a check-in going stale while it has focus.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { AppContext, MnSeeView } from "./App.jsx";

const co2 = { deviceId: "air", name: "Air", type: "CO2_SENSOR", state: "ONLINE", location: "cabin", attributes: { co2: 720 } };

function mount() {
  let status = "ON_SCHEDULE";
  const authedFetch = vi.fn((url) => Promise.resolve({ ok: true,
    json: () => Promise.resolve(url.endsWith("/checkin-status") ? { air: status } : {}) }));
  const setActivePanel = vi.fn();
  render(<AppContext.Provider value={{ displayConfigs: {}, setActivePanel, setPendingDeviceFocus: vi.fn() }}>
    <MnSeeView devices={[co2]} activeLocation="cabin" active={false} auth={{ signedIn: true, authedFetch }} />
  </AppContext.Provider>);
  return { setActivePanel, goStale: async () => { status = "MISSED"; await act(() => vi.advanceTimersByTimeAsync(15000)); } };
}
const verdict = () => screen.getByRole("button", { name: /show ranges/ });
const detail = () => screen.getByRole("region", { name: "Reading ranges" });

describe("card verdict control", () => {
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("keeps focus on the same control when the reading goes stale, and claims nothing about now", async () => {
    vi.useFakeTimers();
    const { goStale } = mount();
    await act(() => vi.advanceTimersByTimeAsync(0));
    const button = verdict();
    button.focus();
    fireEvent.click(button);
    expect(detail().textContent).toContain("Normal under 1000 ppm");
    expect(button.closest('[role="button"]')).toBeNull();
    expect(detail().closest(".kpi-grid")).toBeNull();

    await goStale();
    expect(document.activeElement).toBe(button);
    expect(button.textContent).toBe("Not current");
    expect(button.querySelector("[data-state]")).toBeNull();
    expect(detail().textContent).toMatch(/Not current\. The device is not responding\./);
    expect(detail().textContent).not.toContain("ppm");
  });

  it("opens and closes on touch without opening the device; the name button opens it", async () => {
    vi.useFakeTimers();
    const { setActivePanel } = mount();
    await act(() => vi.advanceTimersByTimeAsync(0));
    for (let i = 0; i < 2; i++) {
      fireEvent.pointerDown(verdict(), { pointerType: "touch" });
      fireEvent.click(verdict());
    }
    expect(screen.queryByRole("region", { name: "Reading ranges" })).toBeNull();
    expect(setActivePanel).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /^Open .* in Devices$/ }));
    expect(setActivePanel).toHaveBeenCalledWith("DEVICE_MANAGER");
  });

  it("brings the ranges into view once on an explicit open, never on a refresh, and keeps focus", async () => {
    vi.useFakeTimers();
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    try {
      const { goStale } = mount();
      await act(() => vi.advanceTimersByTimeAsync(0));
      const button = verdict();
      button.focus();
      fireEvent.click(button);
      expect(scroll).toHaveBeenCalledTimes(2);
      expect(scroll.mock.contexts[0]).toBe(detail());   // the ranges come into view,
      expect(scroll.mock.contexts[1]).toBe(button);     // then the focused control, so it is never left out of sight
      expect(document.activeElement).toBe(button);

      await goStale();
      expect(scroll).toHaveBeenCalledTimes(2);   // a poll that changes the card does not move the page

      fireEvent.click(button);                    // closing keeps the control in view and nothing else
      expect(scroll).toHaveBeenCalledTimes(3);
      expect(scroll.mock.contexts[2]).toBe(button);
    } finally { delete Element.prototype.scrollIntoView; }
  });

  it("draws Not current without a state colour and leaves room for the floating toggle", () => {
    const css = fs.readFileSync(path.resolve(__dirname, "styles.css"), "utf8");
    expect(css).toMatch(/\.kpi-verdict span:not\(\[data-state\]\)\s*\{\s*border-bottom-color:\s*var\(--text-muted\)/);
    expect(css).toMatch(/\.reading-detail\s*\{\s*scroll-margin-bottom:\s*76px/);
    expect(css).toMatch(/\.kpi-tile\[data-attn="alert"\] > svg \{ top: 22px; right: 22px; \}/);   // clear of the 6px corner marks
  });
});
