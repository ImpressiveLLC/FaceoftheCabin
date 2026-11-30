import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import fixture from "../../contracts/sen66-voc-history.json";
import { kpiTileFor, SensorHistoryPanel } from "./App.jsx";
import { formatAttribute } from "./readingFormat";

const row = (type, attributes) => ({ deviceId: fixture.deviceId, type, name: "Synthetic index", location: "cabin",
  state: "ONLINE", attributes: { enabled: true, ...attributes } });

describe("SEN66 index tiles", () => {
  it.each([["VOC_INDEX_SENSOR", "voc_index", "VOC"], ["NOX_INDEX_SENSOR", "nox_index", "NOx"]])(
    "%s shows a whole number with no unit and says it is relative", (type, field, gas) => {
      expect(kpiTileFor(row(type, { [field]: 101.4 }), "F")).toMatchObject({
        value: "101", footnote: `${gas} index (relative), freshness unknown` });
      for (const value of [undefined, null, "", "unavailable"]) {
        expect(kpiTileFor(row(type, { [field]: value }), "F").value).toBe("\u2014");
      }
      expect(kpiTileFor(row(type, { airQualityIndex: 42 }), "F").value).toBe("\u2014");
      expect(formatAttribute(field, 101.00000001)).toBe("101");
    });
});

// The same fixture the backend test produces from synthetic bridge states (CabinEventServiceTest).
describe("VOC index 5-minute history and CSV", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

  const device = row("VOC_INDEX_SENSOR", { reportsFields: ["voc_index"] });
  const readBlob = (blob) => new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsText(blob);
  });

  it("shows and exports the index with no concentration unit and no AQI field", async () => {
    const fetchMock = vi.fn((url) => Promise.resolve({ ok: true, json: async () => {
      if (url.includes("/reported-fields")) return { [device.deviceId]: ["voc_index"] };
      if (url.includes("/telemetry-history")) {
        return url.includes("bucket=5m") ? fixture.history
          : { requestedDays: 30, effectiveDays: 30, clamped: false, points: [] };
      }
      return {};
    } }));
    vi.stubGlobal("fetch", fetchMock);
    const createObjectURL = vi.fn().mockReturnValue("blob:mock");
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
    render(<SensorHistoryPanel devices={[device]} apiBase="http://cabin" tempUnit="F" />);
    fireEvent.change(await screen.findByLabelText(/^resolution$/i), { target: { value: "5m" } });

    expect(await screen.findByText("102 (max 103, n=2)")).toBeTruthy();
    const requests = fetchMock.mock.calls.map(c => c[0]).filter(u => u.includes("/telemetry-history"));
    expect(requests.at(-1)).toContain("field=voc_index");
    expect(requests.some(u => u.includes("airQualityIndex"))).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    const lines = (await readBlob(createObjectURL.mock.calls[0][0])).split("\n");
    expect(lines).toEqual([
      "time,utc_offset,timezone,resolution,device,avg,min,max,max_time,count,partial,unit",
      '2026-11-27 14:35:00,-06:00,America/Chicago,5m,"Synthetic index",102,101,103,2026-11-27 14:38:00,2,no,',
      '2026-11-27 14:40:00,-06:00,America/Chicago,5m,"Synthetic index",250,250,250,2026-11-27 14:41:00,1,no,',
    ]);
  });
});
