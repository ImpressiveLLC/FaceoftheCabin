import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import CheckinIntervalField, { intervalSentence } from "./CheckinIntervalField.jsx";

const device = { deviceId: "ha-cabin-temp" };
const reply = (body, ok = true, status = 200) => Promise.resolve({ ok, status, json: async () => body });

function renderField({ detail, canEdit = true, put } = {}) {
  const authedFetch = vi.fn((url, options) => {
    if (url.endsWith("/checkin-details")) return reply({ [device.deviceId]: detail });
    return put ? put(options) : reply({ source: "declared", freshnessMinutes: 90, expectedMinutes: 30 });
  });
  render(<CheckinIntervalField device={device} apiBase="" authedFetch={authedFetch} canEdit={canEdit} />);
  expect(authedFetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Expected report interval"));
  return authedFetch;
}

describe("CheckinIntervalField", () => {
  afterEach(cleanup);

  it("says a built-in default does not prove a reading is current", () => {
    expect(intervalSentence({ source: "catalog_default", expectedMinutes: 15 }))
      .toBe("No stated report interval: built-in default, which does not prove a reading is current.");
    expect(intervalSentence(null)).toBe("Report interval not available.");
  });

  it("saves a declared interval and then offers to clear it", async () => {
    const fetchMock = renderField({ detail: { source: "unknown", expectedMinutes: 30 } });
    await screen.findByText("No stated report interval: not known.");
    expect(screen.getByText("Set interval").disabled).toBe(true);

    fireEvent.change(screen.getByPlaceholderText("1 to 10080"), { target: { value: "90" } });
    fireEvent.click(screen.getByText("Set interval"));

    expect(await screen.findByText("Readings count as current for 90 min (set by a person).")).toBeTruthy();
    const put = fetchMock.mock.calls.find(([, o]) => o?.method === "PUT");
    expect(put[0]).toBe("/api/devices/ha-cabin-temp/checkin-interval");
    expect(JSON.parse(put[1].body)).toEqual({ minutes: 90 });
    expect(screen.getByText("Clear interval")).toBeTruthy();
  });

  it("drops the old freshness figure when clearing falls back to a default", async () => {
    renderField({
      detail: { source: "declared", freshnessMinutes: 90, expectedMinutes: 15 },
      put: () => reply({ source: "catalog_default", expectedMinutes: 15 }),
    });
    fireEvent.click(await screen.findByText("Clear interval"));
    await waitFor(() => expect(screen.getByText(/No stated report interval: built-in default/)).toBeTruthy());
    expect(screen.queryByText(/90 min/)).toBeNull();
  });

  it("shows the server's reason when a value is refused", async () => {
    renderField({
      detail: { source: "catalog_default", expectedMinutes: 15 },
      put: () => reply({ error: "cannot be longer than 15 minutes" }, false, 400),
    });
    await screen.findByText(/built-in default/);
    fireEvent.change(screen.getByPlaceholderText("1 to 10080"), { target: { value: "60" } });
    fireEvent.click(screen.getByText("Set interval"));
    expect(await screen.findByText("Not saved: cannot be longer than 15 minutes")).toBeTruthy();
  });

  it("is read only for someone who may not edit", async () => {
    renderField({ detail: { source: "adapter", freshnessMinutes: 1560, expectedMinutes: 1560 }, canEdit: false });
    expect(await screen.findByText("Readings count as current for 1560 min (stated by the device's adapter).")).toBeTruthy();
    expect(screen.queryByPlaceholderText("1 to 10080")).toBeNull();
    expect(screen.queryByText("Set interval")).toBeNull();
  });
});
