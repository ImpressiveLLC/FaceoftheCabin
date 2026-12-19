import { describe, expect, it } from "vitest";
import { bandFor } from "./bandFor";
import data from "./attentionProfiles.json";

const NOW = "2026-11-30T18:00:00Z";
const AT = "2026-11-30T17:59:00Z";
const HOUR = 3600000;
const read = (profile, value, observedAt = AT, options = { maxAgeMs: HOUR }) =>
  bandFor(profile, value, observedAt, NOW, options);
const band = (profile, value) => {
  const r = read(profile, value);
  return r.direction ? `${r.state} ${r.direction}` : r.state;
};

describe("bandFor boundaries, exactly as the profiles write them", () => {
  // W-235. Keep expectations independent of the generated bundle under test.
  const particles = [[-0.001, "unclassified"], [0, "normal"], [8.999, "normal"], [9, "normal"],
    [9.001, "watch high"], [35.399, "watch high"], [35.4, "watch high"], [35.401, "alert high"], [1000, "alert high"]];
  const boundaries = [
    ["indoor-rh", [[0, "watch low"], [29.999, "watch low"], [30, "normal"], [50, "normal"],
      [50.001, "watch high"], [59.999, "watch high"], [60, "alert high"], [100, "alert high"]]],
    ["ambient-local", [[-60, "alert low"], [3.299, "alert low"], [3.3, "watch low"], [15.499, "watch low"],
      [15.5, "normal"], [26.6, "normal"], [26.601, "watch high"], [35, "watch high"], [35.001, "alert high"]]],
    ["freeze-precaution", [[-60, "alert low"], [3.299, "alert low"], [3.3, "watch low"], [12.77, "watch low"],
      [(55 - 32) * 5 / 9, "normal"], [40, "normal"]]],
    ["co2-ventilation", [[0, "normal"], [999.9, "normal"], [1000, "watch high"], [1500, "watch high"],
      [1500.1, "alert high"]]],
    ["battery-local", [[0, "alert low"], [9.9, "alert low"], [10, "watch low"], [19.9, "watch low"],
      [20, "normal"], [100, "normal"]]],
    ["sensirion-voc", [[0.999, "unclassified"], [1, "normal"], [99.999, "normal"], [100, "normal"],
      [100.001, "watch high"], [149.999, "watch high"], [150, "watch high"], [150.001, "alert high"],
      [500, "alert high"], [500.001, "unclassified"]]],
    ["sensirion-nox", [[0.999, "unclassified"], [1, "normal"], [1.499, "normal"], [1.5, "watch high"],
      [1.501, "watch high"], [19.999, "watch high"], [20, "watch high"], [20.001, "alert high"],
      [500, "alert high"], [500.001, "unclassified"]]],
    ["pm25-24h-screen", particles],
    ["pm25-sample-compare", particles],
    ["aurora-forecast", [[75, "unclassified"], [75.001, "alert high"], [76, "alert high"], [100, "alert high"]]],
  ];

  it("covers every published profile with explicit boundary cases", () => {
    expect(boundaries.map(([id]) => id).sort()).toEqual(Object.keys(data.profiles).sort());
  });

  it.each(boundaries)("%s", (profile, cases) => {
    expect(cases.length).toBeGreaterThan(0);
    for (const [value, expected] of cases) expect([value, band(profile, value)]).toEqual([value, expected]);
  });

  it.each([
    ["sensirion-voc", [100, 150, 500], ["At or below the learned background", "Above the learned background", "Large relative VOC event"]],
    ["sensirion-nox", [1, 1.5, 500], ["Learned background", "Above the learned background", "Relative NOx event"]],
    ["pm25-24h-screen", [9, 35.4, 36], ["24-hour mean in the lowest range", "24-hour mean elevated", "24-hour mean high"]],
    ["pm25-sample-compare", [9, 35.4, 36], ["This reading is in the lowest range", "This reading is elevated", "This reading is high"]],
  ])("%s preserves the meaning of each air quality band", (profile, values, labels) => {
    expect(values.map(value => read(profile, value).label)).toEqual(labels);
  });

  it("judges the stored value, not the rounded one shown on screen", () => {
    expect(band("indoor-rh", 59.6)).toBe("watch high"); // shown as 60%
    expect(band("ambient-local", "3.26")).toBe("alert low"); // shown as 3.3
  });

  it("names the profile, its version and the band label", () => {
    expect(read("freeze-precaution", 2)).toEqual({
      profileId: "freeze-precaution", version: 1, state: "alert", direction: "low",
      label: "Local freeze precaution", reason: null, lastKnown: null,
    });
  });
});

describe("bandFor never calls an unproven reading Normal", () => {
  it.each([null, undefined, "", "  ", "unavailable", "unknown", NaN, Infinity, -Infinity, true, {}])(
    "value %s is unclassified", (value) => {
      expect(read("indoor-rh", value)).toMatchObject({ state: "unclassified", reason: "no_value", label: null });
    });

  it.each([-1, 100.5])("humidity %s is outside its domain", (value) => {
    expect(read("indoor-rh", value)).toMatchObject({ state: "unclassified", reason: "out_of_domain" });
  });

  it.each([
    ["no time", null, { maxAgeMs: HOUR }, "missing_time"],
    ["unreadable time", "yesterday-ish", { maxAgeMs: HOUR }, "missing_time"],
    ["time ahead of now", "2026-11-30T18:00:01Z", { maxAgeMs: HOUR }, "observed_in_future"],
    ["no freshness limit", AT, undefined, "freshness_unknown"],
    ["zero freshness limit", AT, { maxAgeMs: 0 }, "freshness_unknown"],
  ])("%s: Normal becomes unclassified, an Alert is kept", (_, observedAt, options, reason) => {
    expect(bandFor("indoor-rh", 40, observedAt, NOW, options)).toMatchObject({ state: "unclassified", reason });
    expect(bandFor("indoor-rh", 70, observedAt, NOW, options)).toMatchObject({
      state: "alert", direction: "high", reason,
    });
  });

  it("a missing clock proves nothing", () => {
    expect(bandFor("indoor-rh", 40, AT, undefined, { maxAgeMs: HOUR }).state).toBe("unclassified");
  });

  it("is current at the limit and stale one millisecond past it", () => {
    const at = Date.parse(NOW) - HOUR;
    expect(read("indoor-rh", 40, at).state).toBe("normal");
    expect(read("indoor-rh", 40, at - 1)).toMatchObject({ state: "stale", lastKnown: null, label: null });
  });

  it("keeps a stale alert with its time", () => {
    const observedAt = "2026-11-30T09:00:00Z";
    expect(read("freeze-precaution", 1, observedAt)).toMatchObject({
      state: "stale", direction: null, reason: "stale",
      lastKnown: { state: "alert", direction: "low", label: "Local freeze precaution", observedAt },
    });
  });

  it("accepts Date objects and numeric strings", () => {
    expect(bandFor("battery-local", "55", new Date(AT), new Date(NOW), { maxAgeMs: HOUR }).state).toBe("normal");
  });
});

describe("bandFor profiles", () => {
  it.each(["voc_index", "nox_index", "toString", undefined])(
    "%s has no profile", (profile) => {
      expect(read(profile, 100)).toMatchObject({ state: "unclassified", reason: "unknown_profile", version: null });
    });

  it("aurora has no band at or below 75", () => {
    for (const value of [0, 74, 75]) {
      expect(read("aurora-forecast", value)).toMatchObject({ state: "unclassified", reason: "no_band" });
    }
  });

  it("a safety temperature alert has no lower limit that would drop it", () => {
    expect(data.profiles["freeze-precaution"].domain).toBeNull();
    expect(data.profiles["ambient-local"].domain).toBeNull();
  });
});
