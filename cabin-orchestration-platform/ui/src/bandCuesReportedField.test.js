// W-235. Simulate the optional server projection before pagination. No database or broker here.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import fixture from "../../contracts/w235-humidity-provenance.json";
import { bandBound, reportTime, useBandCues } from "./bandCues";

const id = fixture.deviceId;
const now = Date.parse("2026-11-30T18:00:00Z");
const at = (minutes) => new Date(now - minutes * 60000).toISOString();
const provenance = (receivedKeys) => ({ version: 1, receivedKeys, retained: false });
const row = (minutes, payload, receivedKeys = Object.keys(payload)) => ({
  sourceDeviceId: id, eventType: "TELEMETRY", timestamp: at(minutes), payload,
  provenance: provenance(receivedKeys),
});
const reading = (minutes, humidity = 45) => row(minutes, { humidity });
const legacy = (humidity) => ({ ...reading(5, humidity), provenance: null });
const sparse = [5, 6, 7, 8, 9].map((minutes) => row(minutes, { linkquality: 110 - minutes }));
const merged = sparse.map((r) => ({ ...r, payload: { ...r.payload, humidity: 45 } }));
const desired = (name) => fixture.cases.find((c) => c.id === name).desired;
const unknown = desired("retained-only");
const unknownHigh = {
  attn: "alert", text: "Humidity alert, high: High moisture; investigate (preferred 30 to 50%), freshness unknown",
};

// Received keys come from the incoming non-null fields, never the merged snapshot.
// Expected ages are independent of the mock server's selection.
const minutes = {
  "old-only": 2000, "old-high-only": 2000, "genuine-repeat": 5, omitted: 2000, "explicit-null": 2000,
  "retained-only": null, "retained-then-metadata": null, "stale-high": 2000, "fraction-control": 5,
};
const cases = fixture.cases.map((c) => {
  const messages = c.messages.filter((m) => !m.retained);
  const rows = c.published.map(({ ageMinutes, ...payload }, i) => {
    const incoming = messages[i].payload;
    return row(ageMinutes, payload, Object.keys(incoming).filter((k) => incoming[k] != null));
  }).reverse();
  return [c.id, c.snapshotHumidity, rows, c.desired, minutes[c.id]];
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("Monitoring report age on the bound Zigbee humidity tile", () => {
  it.each([
    ...cases,
    ["one sparse", 45, [sparse[0], reading(2000)], desired("old-only"), 2000],
    ["five sparse", 45, [...sparse, reading(2000)], desired("old-only"), 2000],
    ["five sparse recent", 45, [...sparse, reading(30)], desired("genuine-repeat"), 30],
    ["five merged", 45, [...merged, reading(2000)], desired("old-only"), 2000],
    ["legacy", 45, [legacy(45)], unknown, null],
    ["newest mismatch", 45, [reading(5, 46), reading(2000)], unknown, null],
    ["high no time", 65, [], unknownHigh, null],
    ["high legacy", 65, [legacy(65)], unknownHigh, null],
  ])("%s", async (_, humidity, rows, expected, ageMinutes) => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    const devices = [{ deviceId: id, attributes: { humidity } }];
    const fetcher = vi.fn(async (url) => {
      const { pathname, searchParams: params } = new URL(url, "https://fixture.invalid");
      if (pathname === "/site/api/devices/checkin-details") return { ok: true, json: async () =>
        ({ [id]: { source: "adapter", freshnessMinutes: fixture.freshnessMinutes } }) };
      const field = params.get("reportedField");
      const selected = field ? rows.filter((r) => r.provenance?.receivedKeys.includes(field)) : rows;
      return { ok: true, json: async () => selected.slice(0, Number(params.get("limit") ?? 20)) };
    });
    let hook;
    await act(async () => { hook = renderHook(() => useBandCues(devices, "/site", fetcher, true)); });
    expect(fetcher.mock.calls.filter(([url]) => url.startsWith("/site/api/events?"))).toHaveLength(1);
    const age = ageMinutes === null ? null : ageMinutes === 2000 ? "reported 33 h ago" : "reported " + ageMinutes + " min ago";
    expect(hook.result.current[id]).toMatchObject({ ...expected, age });
  });

  it("requests the reported field for the exact device through the signed-in site API", async () => {
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => [] }));
    await act(async () => {
      renderHook(() => useBandCues([{ deviceId: id, attributes: { humidity: 45 } }], "/site", fetcher, true));
    });
    const events = fetcher.mock.calls.map(([url]) => new URL(url, "https://fixture.invalid"))
      .filter((u) => u.pathname === "/site/api/events");
    expect(events).toHaveLength(1);
    expect([...events[0].searchParams]).toHaveLength(4);
    expect(Object.fromEntries(events[0].searchParams)).toEqual({
      camera: id, reportedField: "humidity", window: "48h", limit: "1",
    });
  });
});

describe("reportTime when a server returns unfiltered rows", () => {
  const valid = reading(5);
  it.each([
    ["absent", undefined], ["legacy null", null], ["only metadata", provenance(["linkquality"])],
    ["replay", { ...valid.provenance, retained: true }], ["unknown version", { ...valid.provenance, version: 2 }],
    ["string version", { ...valid.provenance, version: "1" }], ["numeric retained", { ...valid.provenance, retained: 0 }],
    ["mixed keys", provenance(["humidity", 1])], ["string retained", { ...valid.provenance, retained: "false" }],
    ["missing retained", { version: 1, receivedKeys: ["humidity"] }], ["string keys", provenance("humidity")],
  ])("rejects %s even with payload-supplied provenance", (_, metadata) => {
    const forged = { ...valid, provenance: metadata, payload: { humidity: 45, provenance: valid.provenance } };
    expect(reportTime([forged], id, 45)).toBeNull();
  });

  it("requires numeric telemetry and a timestamp on the Zigbee report", () => {
    expect(reportTime([reading(5, "45")], id, 45)).toBeNull();
    expect(reportTime([{ ...valid, eventType: "STATE" }], id, 45)).toBeNull();
    expect(reportTime([{ ...valid, timestamp: 1000 }], id, 45)).toBeNull();
    expect(reportTime([{ ...valid, timestamp: "invalid" }], id, 45)).toBeNull();
  });

  it("ignores a newer cached copy when a trusted report is available", () => {
    expect(reportTime([merged[0], reading(30)], id, 45)).toBe(at(30));
  });
  it("compares the raw newest value before rounding", () => {
    expect(reportTime([reading(5, 45.1), reading(30)], id, 45)).toBeNull();
  });

  it("requires the exact device even with valid provenance", () => {
    expect(reportTime([{ ...valid, sourceDeviceId: id + "_2" }], id, 45)).toBeNull();
  });

  it.each(["ha-cabin-sensor-humidity", "mqtt-synthetic"])("preserves unbound producer %s", (sourceDeviceId) => {
    expect(bandBound(sourceDeviceId)).toBe(false);
    expect(reportTime([{ ...legacy(45), sourceDeviceId }], sourceDeviceId, 45)).toBe(at(5));
  });
});
