// W-235. Apply the v1 report contract to the shared adapter fixture. Exercise the
// consumer with complete, unfiltered histories independently of the server query.
import { describe, expect, it } from "vitest";
import { bandBound, bandCue, reportTime } from "./bandCues";
import profiles from "./attentionProfiles.json";
import fixture from "../../contracts/w235-humidity-provenance.json";

import { publishedReports } from "./testSupport/humidityReports";

const NOW = Date.parse("2026-11-30T18:00:00Z");

function shown(testCase) {
  expect(testCase.messages.filter((m) => !m.retained)).toHaveLength(testCase.published.length);
  const rows = publishedReports(testCase, fixture.deviceId, NOW);
  const device = { deviceId: fixture.deviceId, attributes: { humidity: testCase.snapshotHumidity } };
  const { text, attn } = bandCue({
    device,
    observedAt: reportTime(rows, fixture.deviceId, testCase.snapshotHumidity),
    interval: { source: "adapter", freshnessMinutes: fixture.freshnessMinutes },
    now: NOW,
    signedIn: true,
  });
  return { attn, text };
}

describe("W-235 humidity provenance", () => {
  it("uses the pilot binding and unit the fixture was written for", () => {
    expect(fixture.deviceId).toBe("z2m-temp_kitchen");
    expect(bandBound(fixture.deviceId)).toBe(true);
    expect(profiles.profiles["indoor-rh"].unit).toBe("%");
    expect(fixture.unit).toBe("%");
  });

  it.each(fixture.cases)("$id: shows the desired cue", (testCase) => {
    expect(shown(testCase)).toEqual(testCase.desired);
  });

  it("corrects the four cached-value cases and preserves all controls", () => {
    const wrong = fixture.cases.filter((c) => c.knownDefect);
    expect(wrong.map((c) => c.id)).toEqual(["omitted", "explicit-null", "retained-then-metadata", "stale-high"]);
    for (const c of wrong) expect(shown(c)).not.toEqual(c.today);
    for (const c of fixture.cases.filter((c) => !c.knownDefect)) expect(c.today).toEqual(c.desired);
  });
});
