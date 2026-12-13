// @vitest-environment node
// W-235 rank 4. Only the twelve indoor RH assessments are exercised here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import oracle from "../../../docs/governance/verification/measurement-attention/oracle-cases.json";
import published from "./attentionProfiles.json";
import { evaluateRh } from "./testSupport/rhAdapter";

const now = "2026-12-12T12:00:00.000Z";
const cases = oracle.cases.filter(c => c.group === "assessment" && c.id.startsWith("rh-"));
const evaluate = (c, bundle) => evaluateRh(c.input, bundle, now);

function checkControl(bundle) {
  expect(cases).toHaveLength(12);
  expect(new Set(cases.map(c => c.id)).size).toBe(cases.length);
  for (const c of cases) {
    expect(c.input.measurement).toBe("relative_humidity");
    const result = evaluate(c, bundle);
    expect(result.actual, c.id).toMatchObject(c.expected);
    // Invalid values must reach assessment. A missing binding can also return Unclassified.
    if (c.expected.eligible === false) {
      expect(result.reason, c.id).toBe(typeof c.input.value === "number" ? "out_of_domain" : "no_value");
    }
  }
}

it("matches the independent W-105 indoor RH cases with the published profile", () => {
  checkControl(published);
});

// CI regenerates these in a temporary directory before Vitest. Regular UI tests need no Python.
const directory = process.env.W235_RH_BUNDLES;
if (directory) {
  it("detects a shifted boundary, inconsistent registry unit and missing pilot binding after regeneration", () => {
    const load = name => JSON.parse(readFileSync(join(directory, name + ".json"), "utf8"));
    const control = load("control");
    expect(control).toEqual(published);
    checkControl(control);
    const edge = cases.find(c => c.id === "rh-above50");
    const shifted = evaluate(edge, load("boundary"));
    expect(shifted.actual).not.toMatchObject(edge.expected);
    expect(shifted.actual).toMatchObject({ attention: "Normal", current: true });
    for (const [name, reason] of [["unit", "unit-mismatch"], ["binding", "no-binding"]]) {
      const rejected = evaluate(edge, load(name));
      expect(rejected.reason).toBe(reason);
      expect(rejected.actual).not.toEqual(expect.objectContaining(edge.expected));
    }
    checkControl(control);
  });
}
