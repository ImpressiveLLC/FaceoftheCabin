import { describe, expect, it } from "vitest";
import data from "./attentionProfiles.json";
import { readingVerdicts, SCALE_PROFILES, verdictWording } from "./readingScale";

const dev = (type, attributes, state = "ONLINE") => ({ deviceId: type, type, state, attributes: { haDeviceId: "box", area: "room", ...attributes } });
const co2 = dev("CO2_SENSOR", { co2: 1200 });
const verdicts = (device, devices = [device, co2]) => readingVerdicts(device, devices, "F");

describe("reading verdicts on Monitoring cards", () => {
  it.each([
    [dev("TEMPERATURE_SENSOR", { temperature: 21.5 }), "Normal", "Normal 59.9 to 79.9°F. Watch 37.9 to under 59.9 or over 79.9 to 95°F. Alert under 37.9 or over 95°F."],
    [dev("HUMIDITY_SENSOR", { humidity: 52 }), "Watch", "Normal 30 to 50%. Watch under 30 or over 50 to under 60%. Alert 60% and up."],
    [co2, "Watch", "Normal under 1000 ppm. Watch 1000 to 1500 ppm. Alert over 1500 ppm."],
    [dev("PM2_5_SENSOR", { pm2_5: 50 }), "Alert", "Alert over 35.4 µg/m³. This compares one reading with the 24-hour ranges. It is not a 24-hour average."],
    [dev("VOC_INDEX_SENSOR", { voc_index: 190 }), "Alert", "Normal up to 100. Watch over 100 to 150. Alert over 150."],
    [dev("NOX_INDEX_SENSOR", { nox_index: 1 }), "Normal", "Normal 1. Watch over 1 to 20. Alert over 20."],
  ])("%#: says whether the reading needs attention", (device, name, ranges) => {
    const [v] = verdicts(device);
    expect(v.severity).toBe(name);
    expect(v.title.startsWith(`${name} `)).toBe(true);
    for (const sentence of ranges.split(/(?<=\.) /)) expect(v.title).toContain(sentence);
  });

  it("claims nothing for an offline device, and says nothing with no value or is a temperature probe outside an air box", () => {
    expect(verdicts(dev("CO2_SENSOR", { co2: 500 }, "OFFLINE"))[0]).toMatchObject({ state: null, name: "Not current" });
    expect(verdicts(dev("CO2_SENSOR", {}))).toEqual([]);
    expect(verdicts(dev("TEMPERATURE_SENSOR", { temperature: -18, haDeviceId: "freezer" }))).toEqual([]);
  });
});

// Each cut point and both sides, written out by hand from the ontology. Temperature is stored in Celsius.
describe("verdicts at every cut point", () => {
  // [value, severity, the wording a card shows], written out by hand from the ontology: Watch is "Slightly low" or "Slightly
  // high", Alert is "Low" or "High", Normal has no direction (Nate decision 7727956030).
  it.each([
    ["TEMPERATURE_SENSOR", "temperature", [[3.29, "Alert", "Low"], [3.3, "Watch", "Slightly low"], [15.49, "Watch", "Slightly low"], [15.5, "Normal", "Normal"],
      [26.6, "Normal", "Normal"], [26.61, "Watch", "Slightly high"], [35, "Watch", "Slightly high"], [35.01, "Alert", "High"]]],
    ["HUMIDITY_SENSOR", "humidity", [[29.9, "Watch", "Slightly low"], [30, "Normal", "Normal"], [50, "Normal", "Normal"], [50.1, "Watch", "Slightly high"],
      [59.9, "Watch", "Slightly high"], [60, "Alert", "High"]]],
    ["CO2_SENSOR", "co2", [[999, "Normal", "Normal"], [1000, "Watch", "Slightly high"], [1500, "Watch", "Slightly high"], [1501, "Alert", "High"]]],
    ["PM2_5_SENSOR", "pm2_5", [[9, "Normal", "Normal"], [9.1, "Watch", "Slightly high"], [35.4, "Watch", "Slightly high"], [35.5, "Alert", "High"]]],
    ["VOC_INDEX_SENSOR", "voc_index", [[100, "Normal", "Normal"], [101, "Watch", "Slightly high"], [150, "Watch", "Slightly high"], [151, "Alert", "High"]]],
    ["NOX_INDEX_SENSOR", "nox_index", [[1, "Normal", "Normal"], [2, "Watch", "Slightly high"], [20, "Watch", "Slightly high"], [21, "Alert", "High"]]],
  ])("%s", (type, field, cases) => {
    const got = cases.map(([value]) => {
      const v = verdicts(dev(type, { [field]: value }))[0];
      return [value, v?.severity, v?.name];
    });
    expect(got).toEqual(cases);
  });
});

describe("the one verdict formatter", () => {
  it("uses the approved wording from the generated ontology contract, verbatim, with no generic Not optimal", () => {
    expect(data.directionLabels).toEqual({ normal: "Normal", watch: { low: "Slightly low", high: "Slightly high" }, alert: { low: "Low", high: "High" } });
    expect(JSON.stringify(data)).not.toContain("Not optimal");
  });

  it("covers all 15 Watch and Alert bands of the six profiles from their direction", () => {
    let seen = 0;
    for (const id of Object.values(SCALE_PROFILES)) {
      for (const band of data.profiles[id].bands) {
        if (band.state === "normal") { expect(verdictWording("normal", band.direction)).toBe("Normal"); continue; }
        seen += 1;
        expect(verdictWording(band.state, band.direction)).toBe(data.directionLabels[band.state][band.direction]);
        expect(verdictWording(band.state, band.direction)).not.toBe(band.state === "watch" ? "Watch" : "Alert");
      }
    }
    expect(seen).toBe(15);
  });

  it("falls back to the severity name, never a guess, for a missing or unknown direction", () => {
    for (const direction of [undefined, null, "", "sideways", "__proto__", "constructor", 3]) {
      expect(verdictWording("watch", direction)).toBe("Watch");
      expect(verdictWording("alert", direction)).toBe("Alert");
    }
    expect(verdictWording("normal", "high")).toBe("Normal");
    expect(verdictWording("unknown", "high")).toBe("Not current");
  });

  it("keeps severity apart from wording, and Not current neutral with no state", () => {
    const [watch] = verdicts(dev("CO2_SENSOR", { co2: 1200 }));
    expect([watch.state, watch.severity, watch.name]).toEqual(["watch", "Watch", "Slightly high"]);
    const [stale] = verdicts(dev("CO2_SENSOR", { co2: 1200 }, "OFFLINE"));
    expect([stale.state, stale.name]).toEqual([null, "Not current"]);
    expect(stale.severity).toBeUndefined();
  });
});

describe("when a card must not judge", () => {
  it("marks CO2 and PM2.5 as one reading, and nothing else", () => {
    expect(verdicts(co2)[0].qualifier).toBe("this reading");
    expect(verdicts(dev("PM2_5_SENSOR", { pm2_5: 5 }))[0].qualifier).toBe("this reading");
    expect(verdicts(dev("HUMIDITY_SENSOR", { humidity: 40 }))[0].qualifier).toBeNull();
  });

  it.each(["LATE", "MISSED"])("claims no present condition when the check-in status is %s", (status) => {
    const [v] = readingVerdicts(co2, [co2], "F", status);
    expect([v.state, v.name, v.qualifier]).toEqual([null, "Not current", null]);
    expect(v.title).not.toContain("ppm");
  });

  it.each([
    ["outdoors on an air-sensing box", { placement: "outdoor" }],
    ["with no room and no placement", { area: "" }],
  ])("does not judge temperature %s", (_, attributes) => {
    expect(verdicts(dev("TEMPERATURE_SENSOR", { temperature: 21, ...attributes }))).toEqual([]);
  });

  it("judges temperature placed indoors with no room name", () => {
    expect(verdicts(dev("TEMPERATURE_SENSOR", { temperature: 21, area: "", placement: "indoor" }))[0].name).toBe("Normal");
  });
});

describe("source units and placement", () => {
  it.each([
    ["VOC_INDEX_SENSOR", "voc_index", "ppb"], ["VOC_INDEX_SENSOR", "voc_index", "µg/m³"], ["NOX_INDEX_SENSOR", "nox_index", "ppb"],
    ["CO2_SENSOR", "co2", "ppb"], ["PM2_5_SENSOR", "pm2_5", "mg/m³"], ["HUMIDITY_SENSOR", "humidity", "g/m³"],
    ["TEMPERATURE_SENSOR", "temperature", "K"],
  ])("does not judge %s %s reported in %s", (type, field, unit) => {
    const extra = { device_class: "volatile_organic_compounds", unit_of_measurement: unit };
    expect(verdicts(dev(type, { [field]: 20, ...extra }))).toEqual([]);
  });

  it.each([
    ["CO2_SENSOR", "co2", "ppm"], ["PM2_5_SENSOR", "pm2_5", "µg/m³"], ["PM2_5_SENSOR", "pm2_5", "μg/m³"],
    ["HUMIDITY_SENSOR", "humidity", "%"], ["TEMPERATURE_SENSOR", "temperature", "°F"], ["VOC_INDEX_SENSOR", "voc_index", ""],
  ])("judges %s %s reported in '%s'", (type, field, unit) => {
    expect(verdicts(dev(type, { [field]: 20, unit_of_measurement: unit }))).toHaveLength(1);
  });

  it.each(["duct", "attic", "Outdoor"])("does not judge temperature placed in the %s, room name or not", (placement) => {
    expect(verdicts(dev("TEMPERATURE_SENSOR", { temperature: 21, placement }))).toEqual([]);
  });
});
