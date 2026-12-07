import { describe, expect, it } from "vitest";
import data from "./attentionProfiles.json";
import { APPROVED_MAPPING } from "./attentionMapping";
import { bandBound } from "./bandCues";
import { EVIDENCE, STATUS, canonical, kpis, resolve, shadowParity } from "./attentionResolve";

// Fixtures are written by hand here, not generated from attention-profiles.yaml, so a cohort change must change this file.
const KITCHEN = "z2m-temp_kitchen";
const row = (over = {}) => ({
  deviceId: KITCHEN, semanticField: "humidity", measurementType: "humidity_percent", reportedUnit: "%",
  confirmationSource: "ADAPTER", confirmedAt: "2026-12-01T00:00:00Z", ...over,
});
const key = (deviceId = KITCHEN, semanticField = "humidity") => ({ deviceId, semanticField });
const bundleWith = (profiles) => ({ sourceSha256: "fixture-bundle-hash", profiles });
const humidityProfile = (over = {}) => ({ version: 1, element: "humidity_percent", unit: "%", bindings: [KITCHEN], ...over });
const MAP = [{ profileId: "indoor-rh", element: "humidity_percent", field: "humidity" }];
const run = (rows, keys = [key()], extra = {}) => resolve({ snapshot: { rows, ...extra }, keys, ...extra });

describe("declared cohort", () => {
  it("is exactly one approved mapping and one bound device", () => {
    expect(APPROVED_MAPPING).toEqual([{ profileId: "indoor-rh", element: "humidity_percent", field: "humidity" }]);
    expect(data.profiles["indoor-rh"].bindings).toEqual([KITCHEN]);
  });
});

describe("fixtures (hand-written expectations)", () => {
  it("1 resolved: the kitchen humidity key gives indoor-rh version 1 and the real bundle hash", () => {
    const [o] = run([row()]);
    expect(o).toMatchObject({ status: STATUS.APPROVED, profileId: "indoor-rh", profileVersion: 1, reason: null,
      sourceBundleSha256: data.sourceSha256 });
    expect(o.sourceBundleSha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it("2 missing key: no snapshot row and no binding are both no-binding, with no profile provenance", () => {
    const noRow = run([], [key()])[0];
    const noBinding = run([row({ deviceId: "z2m-unbound" })], [key("z2m-unbound")])[0];
    for (const o of [noRow, noBinding]) {
      expect(o).toMatchObject({ status: STATUS.UNRESOLVED, reason: "no-binding", profileId: null, profileVersion: null });
    }
  });
  it("3 right device, field with no mapped profile: no-profile-for-field", () => {
    const [o] = run([row({ semanticField: "temperature", measurementType: "temperature_celsius", reportedUnit: "Cel" })],
      [key(KITCHEN, "temperature")]);
    expect(o).toMatchObject({ status: STATUS.UNRESOLVED, reason: "no-profile-for-field", profileId: null });
  });
  it("4 competing bindings: ambiguous, no winner, no profile id", () => {
    const bundle = bundleWith({ "indoor-rh": humidityProfile(), "indoor-rh-b": humidityProfile() });
    const mapping = [...MAP, { profileId: "indoor-rh-b", element: "humidity_percent", field: "humidity" }];
    const [o] = resolve({ bundle, mapping, snapshot: { rows: [row()] }, keys: [key()] });
    expect(o).toMatchObject({ status: STATUS.AMBIGUOUS, reason: "competing-bindings", profileId: null, profileVersion: null });
  });
  it("5 unit mismatch: a reported unit that differs from the profile unit is rejected", () => {
    const [o] = run([row({ reportedUnit: "fraction" })]);
    expect(o).toMatchObject({ status: STATUS.UNRESOLVED, reason: "unit-mismatch", profileId: null });
  });
  it("5b missing or invalid unit is its own explicit reason", () => {
    for (const reportedUnit of [undefined, null, "", "  ", 5]) {
      expect(run([row({ reportedUnit })])[0]).toMatchObject({ status: STATUS.UNRESOLVED, reason: "missing-unit" });
    }
  });
  it("5c element mismatch: a measurement type that is not the mapped element is unknown-element", () => {
    expect(run([row({ measurementType: "temperature_celsius" })])[0]).toMatchObject({ reason: "unknown-element" });
  });
  it("6 changed revision: only the revision differs between two runs", () => {
    const a = run([row()], [key()], { registryRevision: "r1" })[0];
    const b = run([row()], [key()], { registryRevision: "r2" })[0];
    expect(a.registryRevision).toBe("r1");
    expect(b.registryRevision).toBe("r2");
    const { registryRevision: _a, ...restA } = a;
    const { registryRevision: _b, ...restB } = b;
    expect(restA).toEqual(restB);
  });
  it("7 missing provenance: no confirmation source, no confirmed time or an invalid time", () => {
    for (const over of [{ confirmationSource: undefined }, { confirmationSource: "" }, { confirmedAt: undefined },
      { confirmedAt: "not a date" }, { confirmedAt: 12345 }]) {
      expect(run([row(over)])[0]).toMatchObject({ status: STATUS.UNRESOLVED, reason: "missing-provenance", profileId: null });
    }
  });
  it("8 unproven binding: its own status, not resolved-approved, with the profile named", () => {
    const bundle = bundleWith({ "indoor-rh": humidityProfile({ unprovenBindings: [KITCHEN] }) });
    const [o] = resolve({ bundle, snapshot: { rows: [row()] }, keys: [key()] });
    expect(o.status).toBe(STATUS.UNPROVEN);
    expect(o.status).not.toBe(STATUS.APPROVED);
    expect(o).toMatchObject({ profileId: "indoor-rh", reason: "freshness-unproven" });
  });
  it("9 missing revision: resolves but is non-runtime diagnostic with revision unknown", () => {
    for (const registryRevision of [undefined, null, "", "   ", 5, {}]) {
      const [o] = run([row()], [key()], { registryRevision });
      expect(o).toMatchObject({ status: STATUS.APPROVED, registryRevision: "unknown", evidence: EVIDENCE.DIAGNOSTIC });
    }
  });
  it("10 supplied revision: evidence-qualified, and the revision is a declared identity, not a Git SHA", () => {
    const [o] = run([row()], [key()], { registryRevision: "r1" });
    expect(o).toMatchObject({ status: STATUS.APPROVED, registryRevision: "r1", evidence: EVIDENCE.QUALIFIED });
    expect(o.registryRevision).not.toBe(data.sourceSha256);
  });
  it("a profile that is bound but has no approved mapping row cannot resolve", () => {
    const bundle = bundleWith({ "indoor-rh": humidityProfile(), "ambient-local": humidityProfile({ element: "temperature_celsius", unit: "Cel" }) });
    const [o] = resolve({ bundle, snapshot: { rows: [row({ semanticField: "temperature", measurementType: "temperature_celsius", reportedUnit: "Cel" })] },
      keys: [key(KITCHEN, "temperature")] });
    expect(o).toMatchObject({ status: STATUS.UNRESOLVED, reason: "no-profile-for-field", profileId: null });
  });
});

describe("determinism and purity", () => {
  const keys = [key(), key("z2m-unbound"), key(KITCHEN, "temperature")];
  const rows = [row(), row({ deviceId: "z2m-unbound" }), row({ semanticField: "temperature" })];
  it("K3: identical declared inputs give byte-identical canonical output over 20 runs", () => {
    const first = canonical(resolve({ snapshot: { rows, registryRevision: "r1" }, keys }));
    for (let i = 0; i < 20; i += 1) expect(canonical(resolve({ snapshot: { rows, registryRevision: "r1" }, keys }))).toBe(first);
  });
  it("snapshot row order does not change any key's result", () => {
    const a = resolve({ snapshot: { rows, registryRevision: "r1" }, keys });
    const b = resolve({ snapshot: { rows: [...rows].reverse(), registryRevision: "r1" }, keys });
    expect(canonical(b)).toBe(canonical(a));
  });
  it("does not mutate its inputs", () => {
    const deep = (o) => { Object.values(o).forEach((v) => v && typeof v === "object" && deep(v)); return Object.freeze(o); };
    const snapshot = deep({ rows: rows.map((r) => ({ ...r })), registryRevision: "r1" });
    expect(() => resolve({ snapshot, keys: deep(keys.map((k) => ({ ...k }))) })).not.toThrow();
  });
});

describe("duplicate rows and unproven K2 (Codex HOLD 7469303754)", () => {
  const good = row();
  const bad = row({ reportedUnit: "fraction" });
  it("duplicate rows for one key are ambiguous in every order, with no winner or profile", () => {
    for (const rows of [[good, bad], [bad, good], [good, { ...good }], [good, row({ confirmationSource: "OTHER" })]]) {
      expect(run(rows)[0]).toMatchObject({ status: STATUS.AMBIGUOUS, reason: "duplicate-rows", profileId: null, profileVersion: null });
    }
  });
  it("duplicates do not disturb other keys", () => {
    const out = run([good, bad, row({ deviceId: "z2m-other" })], [key(), key("z2m-other")]);
    expect(out[0].status).toBe(STATUS.AMBIGUOUS);
    expect(out[1].reason).toBe("no-binding");
  });
  it("an unproven binding cannot raise K2 and is counted apart", () => {
    const bundle = bundleWith({ "indoor-rh": humidityProfile({ unprovenBindings: [KITCHEN] }) });
    const out = resolve({ bundle, snapshot: { rows: [good], registryRevision: "r1" }, keys: [key()] });
    expect(out[0].status).toBe(STATUS.UNPROVEN);
    expect(kpis(1, out).k2).toEqual({ num: 0, den: 0, diagnosticResolved: 0, unprovenIneligible: 1, excludedRejectedOrAmbiguous: 0 });
    expect(shadowParity(bandBound, out)).toEqual({ num: 1, den: 1 });
  });
});

describe("KPIs over the declared fixture set", () => {
  const keys = [key(), key("z2m-unbound"), key(KITCHEN, "temperature"), key("dup")];
  const rows = [row(), row({ deviceId: "z2m-unbound" }), row({ semanticField: "temperature" })];
  it("K1 covers every key; K2 counts only successful evidence-qualified resolutions, rejected keys are outside its denominator", () => {
    const out = resolve({ snapshot: { rows, registryRevision: "r1" }, keys });
    const { k1, k2 } = kpis(keys.length, out);
    expect(k1).toEqual({ num: 4, den: 4 });
    expect(k2).toEqual({ num: 1, den: 1, diagnosticResolved: 0, unprovenIneligible: 0, excludedRejectedOrAmbiguous: 3 });
    out.filter((o) => o.status === STATUS.UNRESOLVED).forEach((o) => {
      expect(o.profileId).toBeNull();
      expect(o.profileVersion).toBeNull();
    });
  });
  it("a diagnostic (no revision) resolution is counted separately and never as a K2 pass", () => {
    const out = resolve({ snapshot: { rows }, keys });
    expect(kpis(keys.length, out).k2).toEqual({ num: 0, den: 0, diagnosticResolved: 1, unprovenIneligible: 0, excludedRejectedOrAmbiguous: 3 });
  });
});

describe("K5 shadow parity with the existing lookup", () => {
  it("agrees with bandBound for the declared cohort and for unbound devices with valid rows", () => {
    const ids = [KITCHEN, "z2m-other", "z2m-unbound-2"];
    const rows = ids.map((deviceId) => row({ deviceId }));
    const out = resolve({ snapshot: { rows, registryRevision: "r1" }, keys: ids.map((id) => key(id)) });
    expect(shadowParity(bandBound, out)).toEqual({ num: 3, den: 3 });
    expect(bandBound(KITCHEN)).toBe(true);
  });
});
