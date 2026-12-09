import { describe, expect, it } from "vitest";
import data from "./attentionProfiles.json";
import { explain } from "./attentionExplain";
import { EVIDENCE, STATUS, canonical } from "./attentionResolve";
import { bandFor, statedMaxAgeMs } from "./bandFor";

// Bundles are written here, not read from the generated JSON, so a profile change on main cannot move these results.
const KITCHEN = "z2m-temp_kitchen";
const NOW = "2026-12-08T06:00:00Z";
const AT = "2026-12-08T05:55:00Z";
const HASH = { v1: "1".repeat(64), v2: "2".repeat(64) };
const band = (state, direction, label, min, minInclusive, max, maxInclusive) =>
  ({ state, direction, label, min, minInclusive, max, maxInclusive });
// The two versions differ only in where Normal ends: 50 in v1, 45 in v2.
const profile = (version, edge, over = {}) => ({
  version, element: "humidity_percent", unit: "%", bindings: [KITCHEN],
  domain: { min: 0, minInclusive: true, max: 100, maxInclusive: true },
  bands: [
    band("watch", "low", "Dry", 0, true, 30, false),
    band("normal", null, "Preferred", 30, true, edge, true),
    band("watch", "high", "Elevated", edge, false, 60, false),
    band("alert", "high", "High", 60, true, 100, true),
  ],
  ...over,
});
const bundle = (n, edge, over = {}, hash = HASH[`v${n}`]) =>
  ({ sourceSha256: hash, profiles: { "indoor-rh": profile(n, edge, over) } });
const V1 = bundle(1, 50);
const V2 = bundle(2, 45);

const row = (over = {}) => ({
  deviceId: KITCHEN, semanticField: "humidity", measurementType: "humidity_percent", reportedUnit: "%",
  confirmationSource: "ADAPTER", confirmedAt: "2026-12-01T00:00:00Z", ...over,
});
const base = {
  bundle: V1, snapshot: { rows: [row()] }, key: { deviceId: KITCHEN, semanticField: "humidity" },
  value: 40, observedAt: AT, now: NOW, interval: { source: "declared", freshnessMinutes: 60 },
};
const run = (over = {}) => explain({ ...base, ...over });
const stateOf = (o) => o.assessment && [o.assessment.state, o.assessment.direction, o.assessment.reason];

const FIXTURES = [
  ["normal", {}, STATUS.APPROVED, ["normal", null, null]],
  ["watch low", { value: 20 }, STATUS.APPROVED, ["watch", "low", null]],
  ["watch high", { value: 55 }, STATUS.APPROVED, ["watch", "high", null]],
  ["alert", { value: 70 }, STATUS.APPROVED, ["alert", "high", null]],
  ["stale", { observedAt: "2026-12-08T04:00:00Z" }, STATUS.APPROVED, ["stale", null, "stale"]],
  ["no report time", { observedAt: null }, STATUS.APPROVED, ["unclassified", null, "missing_time"]],
  ["no stated interval", { interval: undefined }, STATUS.APPROVED, ["unclassified", null, "freshness_unknown"]],
  ["out of domain", { value: 140 }, STATUS.APPROVED, ["unclassified", null, "out_of_domain"]],
  ["unbound", { key: { deviceId: "z2m-other", semanticField: "humidity" } }, STATUS.UNRESOLVED, null],
  ["duplicate rows", { snapshot: { rows: [row(), row()] } }, STATUS.AMBIGUOUS, null],
  ["unit mismatch", { snapshot: { rows: [row({ reportedUnit: "fraction" })] } }, STATUS.UNRESOLVED, null],
  ["missing provenance", { snapshot: { rows: [row({ confirmedAt: undefined })] } }, STATUS.UNRESOLVED, null],
];

describe("meaning of one reading", () => {
  it.each(FIXTURES)("%s", (_, over, status, assessment) => {
    const o = run(over);
    expect([o.status, stateOf(o)]).toEqual([status, assessment]);
    if (assessment === null) expect([o.profileId, o.profileVersion, o.unit]).toEqual([null, null, null]);
  });

  it.each(FIXTURES)("%s: v2 reports its own provenance and rollback repeats v1 byte for byte", (_, over) => {
    const first = canonical(run(over));
    const second = run({ ...over, bundle: V2 });
    expect(second.sourceBundleSha256).toBe(HASH.v2);
    if (second.status === STATUS.APPROVED) expect(second.profileVersion).toBe(2);
    expect(canonical(run(over))).toBe(first);
  });

  it("carries the unit, versions, age and interval source, with an unknown registry revision", () => {
    expect(run()).toMatchObject({
      profileId: "indoor-rh", profileVersion: 1, sourceBundleSha256: HASH.v1, unit: "%", ageMs: 300000,
      intervalSource: "declared", registryRevision: "unknown", evidence: EVIDENCE.DIAGNOSTIC,
    });
    expect(run({ snapshot: { registryRevision: "fixture-r1", rows: [row()] } }))
      .toMatchObject({ registryRevision: "fixture-r1", evidence: EVIDENCE.QUALIFIED });
  });

  it("changes meaning with the bundle and returns on rollback", () => {
    const at47 = (b) => { const o = run({ bundle: b, value: 47 }); return [o.profileVersion, ...stateOf(o)]; };
    expect([at47(V1), at47(V2), at47(V1)]).toEqual([
      [1, "normal", null, null], [2, "watch", "high", null], [1, "normal", null, null],
    ]);
  });

  it("keeps an earlier alert on a stale reading", () => {
    const o = run({ value: 70, observedAt: "2026-12-08T04:00:00Z" });
    expect(o.assessment).toMatchObject({ state: "stale", lastKnown: { state: "alert", direction: "high" } });
  });

  it.each([
    ["missing", undefined], ["built-in default", { source: "default", freshnessMinutes: 60 }],
    ["no minutes", { source: "declared" }], ["zero", { source: "adapter", freshnessMinutes: 0 }],
    ["negative", { source: "declared", freshnessMinutes: -5 }], ["text", { source: "declared", freshnessMinutes: "60" }],
  ])("a %s interval never produces Normal", (_, interval) => {
    expect(statedMaxAgeMs(interval)).toBeUndefined();
    expect(stateOf(run({ interval }))).toEqual(["unclassified", null, "freshness_unknown"]);
  });
});

describe("provenance and eligibility", () => {
  it.each([
    ["missing hash", { bundle: { profiles: V1.profiles } }, "invalid-bundle-hash"],
    ["malformed hash", { bundle: bundle(1, 50, {}, "not-a-hash") }, "invalid-bundle-hash"],
    ["missing version", { bundle: bundle(1, 50, { version: undefined }) }, "invalid-profile-version"],
    ["malformed version", { bundle: bundle(1, 50, { version: "1" }) }, "invalid-profile-version"],
    ["zero version", { bundle: bundle(1, 50, { version: 0 }) }, "invalid-profile-version"],
  ])("%s: no assessment and no profile claimed", (_, over, reason) => {
    expect(run(over)).toMatchObject({
      status: STATUS.UNRESOLVED, reason, profileId: null, profileVersion: null, assessment: null,
    });
  });

  it("an unproven binding stays unproven and gets no assessment", () => {
    const o = run({ bundle: bundle(1, 50, { unprovenBindings: [KITCHEN] }), value: 70 });
    expect(o).toMatchObject({ status: STATUS.UNPROVEN, reason: "freshness-unproven", assessment: null, unit: null });
  });

  it("refuses a result whose classifier version differs from the resolved one", () => {
    let reads = 0;
    const shifting = profile(1, 50);
    Object.defineProperty(shifting, "version", { get: () => (reads++ === 0 ? 1 : 2) });
    const o = run({ bundle: { sourceSha256: HASH.v1, profiles: { "indoor-rh": shifting } } });
    expect(o).toMatchObject({ status: STATUS.UNRESOLVED, reason: "version-mismatch", assessment: null });
  });
});

describe("bandFor without a bundle option", () => {
  it("still reads the generated profiles", () => {
    for (const value of [0, 29.9, 30, 47, 50, 55, 60, 101]) {
      const options = { maxAgeMs: 3600000 };
      expect(bandFor("indoor-rh", value, AT, NOW, options))
        .toEqual(bandFor("indoor-rh", value, AT, NOW, { ...options, bundle: data }));
    }
    expect(bandFor("indoor-rh", 47, AT, NOW, { maxAgeMs: 3600000 }))
      .toMatchObject({ version: data.profiles["indoor-rh"].version, state: "normal" });
  });
});
