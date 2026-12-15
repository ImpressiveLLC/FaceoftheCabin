import { describe, expect, it } from "vitest";
import { readingScales } from "./readingScale";

const dev = (type, attributes, id = type) => ({ deviceId: id, type, attributes: { haDeviceId: "box", ...attributes } });
const co2 = dev("CO2_SENSOR", { co2: 1200 });
const scale = (device, devices = [device, co2], unit = "F") => readingScales(device, devices, unit);
const rows = (s) => s.rows.map((r) => `${r.name} ${r.range}${r.here ? " <" : ""}`);

describe("reading scales on Monitoring cards", () => {
  it.each([
    [dev("TEMPERATURE_SENSOR", { temperature: 21.5 }), ["Normal 59.9 to 79.9°F <", "Watch 37.9 to under 59.9 or over 79.9 to 95°F", "Alert under 37.9 or over 95°F"]],
    [dev("HUMIDITY_SENSOR", { humidity: 52 }), ["Normal 30 to 50%", "Watch under 30 or over 50 to under 60% <", "Alert 60% and up"]],
    [co2, ["Normal under 1000 ppm", "Watch 1000 to 1500 ppm <", "Alert over 1500 ppm"]],
    [dev("VOC_INDEX_SENSOR", { voc_index: 190 }), ["Normal up to 100", "Watch over 100 to 150", "Alert over 150 <"]],
    [dev("NOX_INDEX_SENSOR", { nox_index: 1 }), ["Normal 1 <", "Watch over 1 to 20", "Alert over 20"]],
  ])("%#: shows the ontology ranges and marks the reading", (device, expected) => {
    expect(rows(scale(device)[0])).toEqual(expected);
  });

  it("does not place a single PM2.5 reading on a 24-hour scale", () => {
    const [s] = scale(dev("PM2_5_SENSOR", { pm2_5: 50 }));
    expect(s.rows.some((r) => r.here)).toBe(false);
    expect(s.note).toMatch(/24-hour/);
  });

  it("judges temperature and humidity only for a device that also measures the air", () => {
    const probe = dev("TEMPERATURE_SENSOR", { temperature: -18, haDeviceId: "freezer" });
    expect(scale(probe)).toEqual([]);
    expect(scale(dev("CO2_SENSOR", { co2: undefined }))).toEqual([]);
  });
});
