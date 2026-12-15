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

  function phone(on) {
    window.matchMedia = query => ({ matches: on && /max-width: 600px/.test(query), media: query,
      addEventListener() {}, removeEventListener() {} });
  }
  const rect = (top, bottom) => () => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top });

  it("puts the one panel directly after the active card on a phone and under the grid elsewhere", async () => {
    vi.useFakeTimers();
    try {
      phone(true);
      mount();
      await act(() => vi.advanceTimersByTimeAsync(0));
      fireEvent.click(verdict());
      expect(detail().previousElementSibling.contains(verdict())).toBe(true);
      expect(detail().parentElement.contains(verdict())).toBe(true);
      cleanup();
      phone(false);
      mount();
      await act(() => vi.advanceTimersByTimeAsync(0));
      fireEvent.click(verdict());
      expect(detail().closest(".kpi-grid")).toBeNull();
    } finally { delete window.matchMedia; }
  });

  it("moves the page once, only on an explicit open, by the least amount, and never past the control", async () => {
    vi.useFakeTimers();
    const by = vi.fn();
    window.scrollBy = by;
    const original = Element.prototype.getBoundingClientRect;
    try {
      phone(true);
      Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
      const { goStale } = mount();
      await act(() => vi.advanceTimersByTimeAsync(0));
      const button = verdict();
      button.focus();
      Element.prototype.getBoundingClientRect = function () {
        if (this.id && this.id.startsWith("reading-detail")) return rect(850, 900)();
        if (this === button) return rect(300, 332)();
        return original.call(this);
      };
      fireEvent.click(button);
      expect(by).toHaveBeenCalledTimes(1);
      expect(by.mock.calls[0][0].top).toBe(108);          // 900 less the 792 that is visible
      expect(document.activeElement).toBe(button);

      await goStale();
      fireEvent.click(button);                              // close, then refresh: nothing moves the page
      await goStale();
      expect(by).toHaveBeenCalledTimes(1);

      by.mockClear();
      Element.prototype.getBoundingClientRect = function () {
        if (this.id && this.id.startsWith("reading-detail")) return rect(850, 900)();
        if (this === button) return rect(50, 82)();       // so near the top that only 42 can be moved
        return original.call(this);
      };
      fireEvent.click(button);
      expect(by.mock.calls[0][0].top).toBe(42);
    } finally {
      Element.prototype.getBoundingClientRect = original;
      delete window.scrollBy; delete window.matchMedia; delete window.innerHeight;
    }
  });

  it("draws Not current without a state colour and leaves room for the floating toggle", () => {
    const css = fs.readFileSync(path.resolve(__dirname, "styles.css"), "utf8");
    expect(css).toMatch(/\.kpi-verdict span:not\(\[data-state\]\)\s*\{\s*border-bottom-color:\s*var\(--text-muted\)/);
    expect(css).toMatch(/\.reading-detail\s*\{\s*grid-column:\s*1 \/ -1/);
    expect(css).toMatch(/\.kpi-tile\[data-attn="alert"\] > svg \{ top: 22px; right: 22px; \}/);   // clear of the 6px corner marks
  });
  it("the panel carries the sample context the control no longer shows, and the signal chip draws no second icon", () => {
    const css = fs.readFileSync(path.resolve(__dirname, "styles.css"), "utf8");
    expect(css).toMatch(/\.kpi-verdict \[data-attn-chip\]::before \{ display: none; \}/);
    expect(fs.readFileSync(path.resolve(__dirname, "readingScale.js"), "utf8")).toContain("not an average or a lasting condition");
  });
});
