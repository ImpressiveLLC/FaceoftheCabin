import { describe, expect, it } from "vitest";
import { kpiTileFor, airQualitySourceUnit } from "./App.jsx";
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
