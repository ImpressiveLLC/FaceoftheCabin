import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import fixture from "../../contracts/pm25-history.json";
import { kpiTileFor, airQualitySourceUnit, SensorHistoryPanel } from "./App.jsx";
import { formatReading, formatAttribute } from "./readingFormat";

// Synthetic row in the shape the backend returns for a PM2.5 sensor.
const pm = (attrs = {}) => ({ deviceId: "ha-cabin-sensor-synthetic-pm2-5", type: "PM2_5_SENSOR",
  name: "Synthetic PM2.5", location: "cabin", state: "ONLINE",
  attributes: { device_class: "pm25", unit_of_measurement: "\u03bcg/m\u00b3", enabled: true, ...attrs } });

describe("PM2.5 tile", () => {
  it("shows the concentration with its unit and an unknown-freshness note", () => {
    expect(kpiTileFor(pm({ pm2_5: 0.400000005960464 }), "F")).toMatchObject({
      label: "Synthetic PM2.5", value: "0.4 \u00b5g/m\u00b3", state: "ONLINE", footnote: "PM2.5, freshness unknown" });
  });
  it("shows a dash, never zero, when there is no reading", () => {
    for (const v of [undefined, null, "", "unavailable", "NaN"]) {
      expect(kpiTileFor(pm({ pm2_5: v }), "F").value).toBe("\u2014");
    }
    expect(kpiTileFor(pm({ pm2_5: 0 }), "F").value).toBe("0 \u00b5g/m\u00b3");
  });
  it("never reads an air quality index field as PM2.5", () => {
    expect(kpiTileFor(pm({ airQualityIndex: 42 }), "F").value).toBe("\u2014");
    expect(airQualitySourceUnit(pm())).toBe("");
  });
  it("keeps one decimal, and keeps a trace reading from becoming zero", () => {
    expect(formatReading("pm2_5", 12.345)).toBe("12.3");
    expect(formatReading("pm2_5", 0.02)).toBe("0.02");
    expect(formatAttribute("pm2_5", 0.600000023841858)).toBe("0.6");
  });
});

// The same fixture the backend test produces from synthetic bridge states (CabinEventServiceTest).
describe("PM2.5 5-minute history and CSV", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

  const device = { deviceId: fixture.deviceId, name: "Synthetic PM2.5", type: "PM2_5_SENSOR", state: "ONLINE",
    location: "cabin", attributes: { enabled: true, reportsFields: ["pm2_5"], unit_of_measurement: fixture.unit } };
  const readBlob = (blob) => new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsText(blob);
  });

  it("shows the 5-minute values in µg/m³ and exports the same unit, with no AQI field", async () => {
    const fetchMock = vi.fn((url) => Promise.resolve({ ok: true, json: async () => {
      if (url.includes("/reported-fields")) return { [device.deviceId]: ["pm2_5"] };
      if (url.includes("/telemetry-history")) {
        return url.includes("bucket=5m") ? fixture.history
          : { requestedDays: 30, effectiveDays: 30, clamped: false, points: [] };
      }
      return {};
    } }));
    vi.stubGlobal("fetch", fetchMock);
    const createObjectURL = vi.fn().mockReturnValue("blob:mock");
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
    render(<SensorHistoryPanel devices={[device]} apiBase="http://cabin" tempUnit="F" />);
    fireEvent.change(await screen.findByLabelText(/^resolution$/i), { target: { value: "5m" } });

    expect(await screen.findByText("6 µg/m³ (max 8 µg/m³, n=2)")).toBeTruthy();
    const requests = fetchMock.mock.calls.map(c => c[0]).filter(u => u.includes("/telemetry-history"));
    expect(requests.at(-1)).toContain("field=pm2_5");
    expect(requests.some(u => u.includes("airQualityIndex"))).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    const lines = (await readBlob(createObjectURL.mock.calls[0][0])).split("\n");
    expect(lines).toEqual([
      "time,utc_offset,timezone,resolution,device,avg,min,max,max_time,count,partial,unit",
      '2026-11-27 14:35:00,-06:00,America/Chicago,5m,"Synthetic PM2.5",6,4,8,2026-11-27 14:38:00,2,no,ug/m3',
      '2026-11-27 14:40:00,-06:00,America/Chicago,5m,"Synthetic PM2.5",2.5,2.5,2.5,2026-11-27 14:41:00,1,no,ug/m3',
    ]);
  });
});
