// Synthetic Sensor History fixture for the Cabin UI. No real device, no real reading. Key order matters:
// the guard answers with the FIRST key contained in the URL, so "/api/devices" must stay last.
import fs from "node:fs";
export const SENSORS = 8;
export const expectedIds = (n = SENSORS) => Array.from({ length: n }, (_, i) => `demo-sensor-${i + 1}`);
export function makeFixture(n = SENSORS) {
  const ids = expectedIds(n);
  const fx = { "/api/devices/reporting-relationships": {}, "/api/events/reported-fields": Object.fromEntries(ids.map((i) => [i, ["temperature"]])) };
  ids.forEach((id, k) => {
    const points = Array.from({ length: 30 }, (_, d) => ({ day: `2026-08-${String(d + 1).padStart(2, "0")}T00:00:00Z`, avg: +(8 + 2.5 * k + Math.sin((d + 1) / 2 + k)).toFixed(2), min: +(7 + 2.5 * k).toFixed(2), max: +(10 + 2.5 * k).toFixed(2), sampleCount: 24 }));
    fx[`deviceId=${id}&`] = { requestedDays: 30, effectiveDays: 30, clamped: false, points };
  });
  fx["/api/devices"] = ids.map((id, k) => ({ deviceId: id, name: `Synthetic sensor ${k + 1}`, type: "TEMPERATURE_SENSOR", state: "ONLINE", location: "cabin", attributes: { enabled: true } }));
  return fx;
}
if (process.argv[1] && process.argv[1].endsWith("chart-fixture.mjs") && process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(makeFixture(), null, 1));
