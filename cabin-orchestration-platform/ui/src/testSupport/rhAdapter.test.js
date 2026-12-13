// Translation checks for the adapter alone. Oracle comparison lives elsewhere.
import { describe, expect, it } from "vitest";
import data from "../attentionProfiles.json";
import { evaluateRh } from "./rhAdapter";

const NOW = "2026-12-01T12:00:00Z";
const input = (over = {}) => ({ measurement: "relative_humidity", value: 45, unit: "%", fresh: true, ...over });
const run = (over, bundle = data) => evaluateRh(input(over), bundle, NOW);

describe("relative humidity oracle adapter", () => {
  it("returns a current band for a fresh valid reading", () => {
    expect(run()).toEqual({ actual: { attention: "Normal", current: true }, reason: null });
    expect(run({ value: 55 }).actual).toEqual({ attention: "Watch", current: true });
    expect(run({ value: 65 }).actual).toEqual({ attention: "Alert", current: true });
  });

  it("reports an invalid value as unclassified, with explain's reason", () => {
    expect(run({ value: -1, fresh: undefined })).toEqual({ actual: { attention: "Unclassified", eligible: false }, reason: "out_of_domain" });
    expect(run({ value: null, fresh: undefined }).reason).toBe("no_value");
    expect(run({ value: "unknown", fresh: undefined }).reason).toBe("no_value");
  });

  it("keeps a resolution error as the reason", () => {
    expect(run({ unit: "g/m3" }).reason).toBe("unit-mismatch");
    const unbound = structuredClone(data);
    unbound.profiles["indoor-rh"].bindings = [];
    expect(run({}, unbound)).toEqual({ actual: { attention: "Unclassified", eligible: false }, reason: "no-binding" });
  });

  it("judges the bundle it is given", () => {
    const moved = structuredClone(data);
    moved.profiles["indoor-rh"].bands.find((b) => b.state === "normal").max = 40;
    moved.profiles["indoor-rh"].bands.find((b) => b.state === "watch" && b.direction === "high").min = 40;
    expect(run({}, moved).actual.attention).toBe("Watch");
  });

  it("does not call a stale reading current, and refuses another measurement", () => {
    expect(run({ fresh: false })).toEqual({ actual: { attention: "Unclassified", current: false }, reason: "stale" });
    expect(() => run({ measurement: "carbon_dioxide" })).toThrow("not a relative humidity input");
  });
});
