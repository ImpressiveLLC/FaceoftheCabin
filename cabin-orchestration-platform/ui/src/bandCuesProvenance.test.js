// W-235. Apply the v1 report contract to the shared adapter fixture. Exercise the
// consumer with complete, unfiltered histories independently of the server query.
import { describe, expect, it } from "vitest";
import { bandBound, bandCue, reportTime } from "./bandCues";
import profiles from "./attentionProfiles.json";
import fixture from "../../contracts/w235-humidity-provenance.json";
import { now, responses } from "../../contracts/w235-humidity-responses.json";
import { publishedReports } from "./testSupport/humidityReports";

const NOW = Date.parse("2026-11-30T18:00:00Z");

function shown(testCase) {
  expect(testCase.messages.filter((m) => !m.retained)).toHaveLength(testCase.published.length);
  return cueFor(testCase, publishedReports(testCase, fixture.deviceId, NOW));
}

function cueFor(testCase, rows) {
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


describe("W-235 reportedField HTTP responses", () => {
  const repeat = fixture.cases.find((c) => c.id === "genuine-repeat");
  const stale = fixture.cases.find((c) => c.id === "old-only");
  const unknown = { attn: "unavailable", text: "Humidity not classified: freshness unknown" };

  it.each(fixture.cases)("$id: consumes the filtered response without rebuilding provenance", (c) => {
    expect(Date.parse(now)).toBe(NOW);
    expect(responses[c.id]).toBeInstanceOf(Array);
    expect(cueFor(c, responses[c.id])).toEqual(c.desired);
  });

  it("shows unknown freshness for no qualifying report and for a response missing receivedKeys", () => {
    const damaged = structuredClone(responses["genuine-repeat"]);
    delete damaged[0].provenance.receivedKeys;
    for (const rows of [responses["missing-keys"], damaged]) {
      expect(reportTime(rows, fixture.deviceId, repeat.snapshotHumidity)).toBeNull();
      expect(cueFor(repeat, rows)).toEqual(unknown);
    }
  });

  it("keeps the older report's time when only the latest observation lost its keys", () => {
    const rows = responses["missing-latest-keys"];
    expect(reportTime(rows, fixture.deviceId, repeat.snapshotHumidity)).toBe(responses["old-only"][0].timestamp);
    expect(cueFor(repeat, rows)).toEqual(stale.desired);
  });
});
