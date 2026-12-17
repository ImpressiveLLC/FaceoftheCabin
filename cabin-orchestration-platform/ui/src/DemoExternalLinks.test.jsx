// W-115 / D22 R-DM-12: a demo viewer must not be offered Grafana or Node-RED anywhere. Navigation links,
// embeds and the click-to-load control are absent from the demo DOM, and nothing requests either service.
// Synthetic devices and fetch only: no live calls, no demo token, no credentials.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App, AppContext, CameraHealthPanel, RulesPanel } from "./App.jsx";
import { ThemeProvider } from "./ThemeProvider.jsx";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const devices = [
  { deviceId: "leak.kitchen", type: "WATER_LEAK_SENSOR", name: "Kitchen Leak", state: "ONLINE", lastSeen: "2026-09-23T12:00:00Z", attributes: { water_leak: false }, location: "cabin" },
];

function stubFetch() {
  const fetchMock = vi.fn((url) => {
    const u = String(url);
    const body = u.endsWith("/api/devices") ? devices : u.includes("/api/dashboard/config") || u.includes("/api/alerts/active") ? {} : [];
    return Promise.resolve({ ok: true, status: 200, json: async () => body });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// The configured Grafana and Node-RED addresses (ports 3002, 3000 and 1880 by default) and the path Grafana is served under.
const pointsAtTarget = value => !!value && /:(1880|3002|3000)(\/|$)|\/grafana\//i.test(String(value));
function exposed(root) {
  const found = [];
  root.querySelectorAll("a[href], iframe, embed, object, form[action]").forEach(el => {
    const value = el.getAttribute("href") ?? el.getAttribute("src") ?? el.getAttribute("data") ?? el.getAttribute("action");
    if (pointsAtTarget(value)) found.push(`${el.tagName.toLowerCase()} ${value}`);
  });
  root.querySelectorAll("button, a").forEach(el => {
    if (/load node-red|in grafana/i.test(el.textContent || "")) found.push(`control "${el.textContent.trim()}"`);
  });
  return found;
}

const demoPanels = ["Monitoring", "Rules & Alerts", "Config", "Devices", "Camera Events"];

describe("demo mode never offers Grafana or Node-RED (R-DM-12)", () => {
  it.each(demoPanels)("the %s panel has no link, embed or load control for either service", async panel => {
    const fetchMock = stubFetch();
    const { container } = render(<ThemeProvider><App demoToken="demo-tok" /></ThemeProvider>);
    fireEvent.click(screen.getAllByTitle(panel)[0] ?? screen.getByText(panel));
    await waitFor(() => expect(container.querySelector(".panel-content, .demo-hidden-panel, .panel-area > *")).not.toBeNull());
    await new Promise(r => setTimeout(r, 50));
    // The panel really rendered: Monitoring shows the demo camera section that replaces the Grafana link.
    if (panel === "Monitoring") await screen.findAllByText(/Camera Health/);
    expect(exposed(container)).toEqual([]);
    expect(fetchMock.mock.calls.filter(([u]) => pointsAtTarget(String(u)))).toEqual([]);
  });

  it("clicking through every demo panel never creates a Node-RED frame", async () => {
    stubFetch();
    const { container } = render(<ThemeProvider><App demoToken="demo-tok" /></ThemeProvider>);
    for (const panel of demoPanels) {
      fireEvent.click(screen.getAllByTitle(panel)[0] ?? screen.getByText(panel));
      await new Promise(r => setTimeout(r, 20));
    }
    expect(container.querySelector("iframe")).toBeNull();
  });
});

describe("authenticated and local views keep both services (controls)", () => {
  it("the Rules panel still offers Node-RED to a signed-in person: link, hint and click-to-load frame", async () => {
    stubFetch();
    const { container } = render(
      <AppContext.Provider value={{ activeLocation: "cabin" }}>
        <RulesPanel auth={{ signedIn: true, demo: false, authedFetch: vi.fn(() => Promise.resolve({ ok: true, json: async () => [] })) }} />
      </AppContext.Provider>);
    const button = await screen.findByRole("button", { name: "Load Node-RED" });
    expect(container.querySelector('a[href*="1880"]')).not.toBeNull();
    expect(container.querySelector("iframe")).toBeNull();
    fireEvent.click(button);
    expect(container.querySelector("iframe")?.getAttribute("src")).toMatch(/1880/);
  });

  it("the Camera Health panel still links to Grafana outside demo mode", () => {
    const cabin = { id: "cabin", label: "Cabin", apiBase: "", grafanaUrl: "http://cabin-hub:3002" };
    const { container } = render(<CameraHealthPanel locCfg={cabin} />);
    expect(container.querySelector('a[href^="http://cabin-hub:3002/grafana/d/"]')).not.toBeNull();
  });
});
