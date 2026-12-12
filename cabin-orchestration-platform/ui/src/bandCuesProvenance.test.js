// W-235 characterization. The rows are what Zigbee2MqttHumidityProvenanceTest shows the adapter publishing for the same
// messages; the database and /api/events projection between them is stood in for, not exercised.
import { describe, expect, it } from "vitest";
import { bandBound, bandCue, reportTime } from "./bandCues";
import profiles from "./attentionProfiles.json";
import fixture from "../../contracts/w235-humidity-provenance.json";

const NOW = Date.parse("2026-11-30T18:00:00Z");
const at = (minutes) => new Date(NOW - minutes * 60000).toISOString();

function shown(testCase) {
  // newest first, as the events endpoint returns them
  const rows = [...testCase.published].reverse().map(({ ageMinutes, ...payload }) =>
    ({ sourceDeviceId: fixture.deviceId, timestamp: at(ageMinutes), payload }));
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

  it.each(fixture.cases)("$id: shows today's cue", (testCase) => {
    expect(shown(testCase)).toEqual(testCase.today);
  });

  // Known defect, pinned so a repair has to flip it: a cached value is shown as a current observation.
  it("marks exactly the cached-value cases as wrong today", () => {
    const wrong = fixture.cases.filter((c) => c.knownDefect);
    expect(wrong.map((c) => c.id)).toEqual(["omitted", "explicit-null", "retained-then-metadata", "stale-high"]);
    for (const c of wrong) expect(shown(c)).not.toEqual(c.desired);
    for (const c of fixture.cases.filter((c) => !c.knownDefect)) expect(c.today).toEqual(c.desired);
  });
});
