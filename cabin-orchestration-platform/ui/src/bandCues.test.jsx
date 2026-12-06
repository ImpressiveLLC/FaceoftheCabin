import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { bandBound, bandCue, profilesFor, reportTime } from "./bandCues";
import { AppContext, MnSeeView } from "./App.jsx";
import { ThemeProvider } from "./ThemeProvider.jsx";

// Invented readings on the one bound device id.
const ID = "z2m-temp_kitchen";
const NOW = Date.parse("2026-11-30T18:00:00Z");
const AT = "2026-11-30T15:00:00Z";
const device = (humidity, deviceId = ID) => ({
  deviceId, name: "Synthetic Humidity", type: "TEMPERATURE_SENSOR", state: "ONLINE", location: "cabin",
  attributes: { enabled: true, temperature: 20, humidity },
});
const row = (humidity, timestamp = AT, sourceDeviceId = ID) => ({ sourceDeviceId, timestamp, payload: { humidity } });
const stated = (minutes) => ({ source: "adapter", freshnessMinutes: minutes });
const cue = (humidity, extra = {}) =>
  bandCue({ device: device(humidity), observedAt: AT, interval: stated(1560), now: NOW, signedIn: true, ...extra });

describe("which tiles get a band", () => {
  it("only a device a profile binds by exact id", () => {
    expect(bandBound(ID)).toBe(true);
    for (const id of ["z2m-temp_mech_room", "z2m-temp_kitchen_2", "ha-cabin-sensor-temp-kitchen-humidity"]) {
      expect(bandBound(id)).toBe(false);
    }
  });
});

describe("reportTime", () => {
  it("is the time of the newest report carrying the value on screen", () => {
    expect(reportTime([row(45), row(44, "2026-11-30T10:00:00Z")], ID, 45)).toBe(AT);
  });
  it.each([
    ["the newest report holds another value", [row(44), row(45, "2026-11-30T10:00:00Z")]],
    ["the report is another device's", [row(45, AT, "z2m-other")]],
    ["there is no report", []],
    ["the read failed", null],
  ])("is unknown when %s", (_, rows) => {
    expect(reportTime(rows, ID, 45)).toBeNull();
  });
});

describe("bandCue", () => {
  it("names the band, and the preferred range for an adverse one", () => {
    expect(cue(45)).toMatchObject({ text: "Humidity normal: Preferred moisture range", attn: "normal", age: "reported 3 h ago" });
    expect(cue(55)).toMatchObject({ text: "Humidity watch, high: Elevated moisture (preferred 30 to 50%)", attn: "watch" });
    expect(cue(20).text).toBe("Humidity watch, low: Dry (preferred 30 to 50%)");
    expect(cue(65).attn).toBe("alert");
    expect(cue(45).title).toContain("indoor-rh version 1");
  });

  it("uses the check-in window as the freshness limit, to the minute", () => {
    expect(cue(45, { observedAt: new Date(NOW - 1560 * 60000).toISOString() }).attn).toBe("normal");
    expect(cue(45, { observedAt: new Date(NOW - 1560 * 60000 - 1).toISOString() }))
      .toMatchObject({ text: "Humidity reading is stale", attn: "unavailable" });
  });

  it("says Normal from a declared interval", () => {
    expect(cue(45, { interval: { source: "declared", freshnessMinutes: 1560 } }).attn).toBe("normal");
  });

  it("keeps a stale alert as last known", () => {
    expect(cue(65, { interval: stated(10) })).toMatchObject({
      text: "Humidity reading is stale. Last known alert, high: High moisture; investigate", attn: "last-known-alert",
    });
  });

  it.each([
    ["no report time", { observedAt: null }, "Humidity not classified: freshness unknown"],
    ["no check-in window", { interval: undefined }, "Humidity not classified: freshness unknown"],
    ["a built-in default window", { interval: { source: "catalog_default", expectedMinutes: 1560 } },
      "Humidity not classified: freshness unknown"],
    ["an unknown source", { interval: { source: "unknown", expectedMinutes: 30 } },
      "Humidity not classified: freshness unknown"],
    ["a default that carries a figure", { interval: { source: "catalog_default", freshnessMinutes: 1560 } },
      "Humidity not classified: freshness unknown"],
    ["an older hub that sends no source", { interval: { expectedMinutes: 1560 } },
      "Humidity not classified: freshness unknown"],
    ["signed out", { observedAt: null, signedIn: false }, "Humidity not classified: sign in to check how recent it is"],
  ])("never says Normal with %s", (_, extra, text) => {
    expect(cue(45, extra)).toMatchObject({ text, attn: "unavailable" });
  });

  it("still shows Watch and Alert when freshness cannot be proven", () => {
    expect(cue(65, { observedAt: null, signedIn: false })).toMatchObject({
      text: "Humidity alert, high: High moisture; investigate (preferred 30 to 50%), freshness unknown", attn: "alert",
    });
  });

  it("judges the stored reading, not the rounded one the tile shows", () => {
    // Both display as 50%.
    expect(cue(50.4).attn).toBe("watch");
    expect(cue(49.6).attn).toBe("normal");
  });

  it("does not classify a missing reading", () => {
    expect(cue(undefined).text).toBe("Humidity not classified: no valid reading");
  });
});

describe("the Monitoring tile", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

  function renderTiles(devices, { signedIn }) {
    const authedFetch = vi.fn((url) => Promise.resolve({ ok: true, json: async () => {
      if (url.includes("/checkin-details")) return { [ID]: { expectedMinutes: 1560, ...stated(1560) } };
      if (url.includes("/api/events?")) return [row(45, new Date(Date.now() - 3600000).toISOString())];
      return {};
    } }));
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, json: async () => ({}) })));
    render(
      <ThemeProvider>
        <AppContext.Provider value={{ devices, displayConfigs: {} }}>
          <MnSeeView devices={devices} activeLocation="cabin" active={false} reorderMode={false}
            auth={{ authedFetch, signedIn }} />
        </AppContext.Provider>
      </ThemeProvider>
    );
    return authedFetch;
  }
  const urls = (fetchMock) => fetchMock.mock.calls.map((c) => c[0]);

  it("says Normal when signed in and the report is inside the window", async () => {
    const fetchMock = renderTiles([device(45)], { signedIn: true });

    expect(await screen.findByText("Humidity normal: Preferred moisture range")).toBeTruthy();
    expect(screen.getByText("reported 1 h ago")).toBeTruthy();
    expect(urls(fetchMock).some((u) => u.includes(`/api/events?camera=${ID}&eventTypePrefix=TELEMETRY`))).toBe(true);
  });

  it("reads no events signed out, and does not say Normal", async () => {
    const fetchMock = renderTiles([device(45)], { signedIn: false });

    await waitFor(() => expect(urls(fetchMock).some((u) => u.includes("/checkin-details"))).toBe(true));
    expect(screen.getByText("Humidity not classified: sign in to check how recent it is")).toBeTruthy();
    expect(urls(fetchMock).some((u) => u.includes("/api/events?"))).toBe(false);
  });

  it("leaves an unbound sensor's tile and requests as they were", async () => {
    const fetchMock = renderTiles([device(45, "z2m-temp_mech_room")], { signedIn: true });

    expect(await screen.findByText("Synthetic Humidity")).toBeTruthy();
    expect(screen.queryByText(/humidity (normal|not classified)/i)).toBeNull();
    expect(urls(fetchMock).some((u) => u.includes("/checkin-details") || u.includes("/api/events?"))).toBe(false);
  });
});

describe("W-222 P3b-1: more than one profile, and one-sided limits", () => {
  const generic = (attributes, deviceId = ID) => ({ deviceId, name: "Synthetic", type: "TEMPERATURE_SENSOR", state: "ONLINE",
    location: "cabin", attributes: { enabled: true, ...attributes } });
  const text = (profileId, attributes) => bandCue({ device: generic(attributes), profileId, observedAt: AT,
    interval: stated(1560), now: NOW, signedIn: true }).text;

  it("binds the kitchen sensor under humidity and temperature, and nothing else", () => {
    expect(profilesFor(ID)).toEqual(["indoor-rh", "ambient-local"]);
    expect(profilesFor("z2m-temp_mech_room")).toEqual([]);
    expect(profilesFor("ha-cabin-sensor-box-3-sen66-temperature")).toEqual([]);
  });

  it("reads temperature from the Celsius attribute and keeps the range out of the tile", () => {
    expect(text("ambient-local", { temperature: 20 })).toBe("Temperature normal: Local preferred band");
    expect(text("ambient-local", { temperature: 12.8 })).toBe("Temperature watch, low: Cool");
    expect(text("ambient-local", { temperature: 2 })).toBe("Temperature alert, low: Local freeze precaution");
  });

  it("handles an upper-limit-only profile (CO2) the same way", () => {
    expect(text("co2-ventilation", { co2: 800 })).toBe("CO2 normal: Below screening threshold");
    expect(text("co2-ventilation", { co2: 1200 })).toBe("CO2 watch, high: Review ventilation trend (preferred 0 to 1000 ppm)");
    expect(text("co2-ventilation", { co2: 1600 }))
      .toBe("CO2 alert, high: High ventilation concern when persistent (preferred 0 to 1000 ppm)");
  });

  it("handles a lower-limit-only profile (battery) the same way", () => {
    expect(text("battery-local", { battery: 100 })).toBe("Battery normal: Battery at or above 20%");
    expect(text("battery-local", { battery: 15 })).toBe("Battery watch, low: Battery below 20% (preferred 20 to 100%)");
    expect(text("battery-local", { battery: 5 }).startsWith("Battery alert, low")).toBe(true);
  });

  it("never classifies a device that reports no such field", () => {
    expect(text("co2-ventilation", {})).toBe("CO2 not classified: no valid reading");
  });
});

describe("the kitchen tile with two profiles", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

  it("shows one line per profile and nothing for an unbound device", async () => {
    const kitchen = { ...device(45), attributes: { enabled: true, temperature: 12.8, humidity: 45 } };
    const authedFetch = vi.fn((url) => Promise.resolve({ ok: true, json: async () => {
      if (url.includes("/checkin-details")) return { [ID]: { expectedMinutes: 1560, ...stated(1560) } };
      if (url.includes("/api/events?")) return [{ sourceDeviceId: ID, timestamp: new Date(Date.now() - 3600000).toISOString(),
        payload: { humidity: 45, temperature: 12.8 } }];
      return {};
    } }));
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, json: async () => ({}) })));
    render(
      <ThemeProvider>
        <AppContext.Provider value={{ devices: [kitchen], displayConfigs: {} }}>
          <MnSeeView devices={[kitchen]} activeLocation="cabin" active={false} reorderMode={false}
            auth={{ authedFetch, signedIn: true }} />
        </AppContext.Provider>
      </ThemeProvider>
    );
    expect(await screen.findByText("Humidity normal: Preferred moisture range")).toBeTruthy();
    expect(await screen.findByText("Temperature watch, low: Cool")).toBeTruthy();
    expect(screen.getAllByText("reported 1 h ago").length).toBe(1);
  });
});

describe("W-222: Home Assistant ids carry unproven freshness (Cowork ruling 7455133697)", () => {
  const BOX3_CO2 = "ha-cabin-sensor-box-3-sen66-co2";
  const KIDDE_RH = "ha-cabin-sensor-living-room-kidde-co-temp-and-humidity-cabin-upstairs-humidity";
  const haCue = (deviceId, attributes, extra = {}) => bandCue({
    device: { deviceId, name: "Synthetic", type: "CO2_SENSOR", state: "ONLINE", location: "cabin", attributes: { enabled: true, ...attributes } },
    profileId: deviceId === KIDDE_RH ? "indoor-rh" : "co2-ventilation",
    // Even a fresh-looking report and a stated interval must not make a Home Assistant id Normal.
    observedAt: AT, interval: stated(1560), now: NOW, signedIn: true, ...extra,
  });

  it("binds only the propose-yes Home Assistant ids", () => {
    expect(profilesFor(BOX3_CO2)).toEqual(["co2-ventilation"]);
    expect(profilesFor(KIDDE_RH)).toEqual(["indoor-rh"]);
    expect(bandBound("ha-cabin-sensor-box-3-sen66-temperature")).toBe(false);
  });

  it("never reads Normal, however fresh the report looks", () => {
    expect(haCue(BOX3_CO2, { co2: 432 })).toMatchObject({ text: "CO2 not classified: freshness unknown", attn: "unavailable" });
    expect(haCue(KIDDE_RH, { humidity: 45 })).toMatchObject({ text: "Humidity not classified: freshness unknown" });
    expect(haCue(BOX3_CO2, { co2: 432 }, { signedIn: false }).text).toBe("CO2 not classified: freshness unknown");
  });

  it("still shows Watch and Alert from the value, with the suffix", () => {
    expect(haCue(BOX3_CO2, { co2: 1200 })).toMatchObject({
      text: "CO2 watch, high: Review ventilation trend (preferred 0 to 1000 ppm), freshness unknown", attn: "watch" });
    expect(haCue(KIDDE_RH, { humidity: 65 }).attn).toBe("alert");
  });

  it("a native Zigbee id may still read Normal", () => {
    expect(cue(45).attn).toBe("normal");
  });

  it("asks for no report times for ids that can never use them", async () => {
    const authedFetch = vi.fn((url) => Promise.resolve({ ok: true, json: async () => (url.includes("/checkin-details") ? {} : []) }));
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, json: async () => ({}) })));
    const co2 = { deviceId: BOX3_CO2, name: "Synthetic CO2", type: "CO2_SENSOR", state: "ONLINE", location: "cabin",
      attributes: { enabled: true, co2: 432 } };
    render(
      <ThemeProvider>
        <AppContext.Provider value={{ devices: [co2], displayConfigs: {} }}>
          <MnSeeView devices={[co2]} activeLocation="cabin" active={false} reorderMode={false}
            auth={{ authedFetch, signedIn: true }} />
        </AppContext.Provider>
      </ThemeProvider>
    );
    expect(await screen.findByText("CO2 not classified: freshness unknown")).toBeTruthy();
    expect(authedFetch.mock.calls.some((c) => c[0].includes("/api/events?"))).toBe(false);
    cleanup(); vi.unstubAllGlobals();
  });
});
