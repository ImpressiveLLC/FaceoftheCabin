import React from "react";
import { afterEach, beforeEach, expect, it, describe, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AppContext, DeviceManagerPanel, groupDevices, buildOrderedDeviceGroups } from "./App.jsx";

const row = (name, attributes = {}, state = "ONLINE") =>
  ({ deviceId: name.toLowerCase(), name, type: "LOCK", location: "cabin", state, attributes });
const devices = [
  row("Front"), row("Service", { parentDeviceId: "front" }),
  row("Disabled", { enabled: false }), row("Potential", { candidate: true }),
  row("Discarded", { deviceLifecycle: "IGNORED" }), row("Spare", { deviceLifecycle: "AVAILABLE" }),
];
const button = name => screen.getByRole("button", { name });
const click = name => fireEvent.click(button(name));
const search = value => fireEvent.change(screen.getByRole("searchbox"), { target: { value } });

async function mount(rows = devices, extra = {}) {
  vi.stubGlobal("fetch", vi.fn(async url => ({
    ok: true, json: async () => String(url).includes("checkin-status")
      ? { late: "LATE", missed: "MISSED", front: "NOT_CONFIGURED" }
      : String(url).includes("system/health") ? { online: 8, offline: 1 } : [],
  })));
  render(<AppContext.Provider value={{ devices: rows, workflows: [], activeLocation: "cabin",
    refreshDevices: vi.fn(), setActivePanel: vi.fn(), ...extra }}><DeviceManagerPanel /></AppContext.Provider>);
  await screen.findByText(/8 online/);
}

describe("Device Manager quick filters", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

  it("starts on active hardware and restores it after searching across states and services", async () => {
    await mount();
    expect(button("Active").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Spare")).toBeTruthy();
    for (const name of ["Service", "Disabled", "Potential", "Discarded"]) expect(screen.queryByText(name)).toBeNull();
    search("Service");
    expect(screen.getByText("Service")).toBeTruthy();
    search("");
    expect(screen.queryByText("Service")).toBeNull();
    click("All");
    for (const device of devices) expect(screen.getByText(device.name)).toBeTruthy();
    click("Change");
    click("Active");
    expect(screen.queryByText("Service")).toBeNull();
  });

  it("keeps alarming services in Active", async () => {
    await mount([row("Alarm service", {parentDeviceId:"front"}, "ALARM")]);
    expect(screen.getByText("Alarm service")).toBeTruthy();
  });

  it("shows reporting issues even for services and distinguishes unscheduled and unknown", async () => {
    await mount([row("Front"), row("Late"), row("Missed", { parentDeviceId: "front" }),
      row("HA offline", { discoveredFrom: "Home Assistant", value: "unavailable" }, "UNKNOWN"), row("Lost", {}, "OFFLINE"), row("Waiting", { awaitingFirstReport: true }, "UNKNOWN"),
      row("Uncertain", {}, "UNKNOWN"), row("Disabled", { enabled: false }, "OFFLINE")]);
    click("Not reporting");
    for (const name of ["Late", "Missed", "Lost", "Waiting", "HA offline"]) expect(screen.getByText(name)).toBeTruthy();
    for (const name of ["Uncertain", "Front", "Disabled"]) expect(screen.queryByText(name)).toBeNull();
    click("Change");
    expect(screen.getByText("Missed")).toBeTruthy();
    click("Reset Filters");
    expect(screen.getByText("Front")).toBeTruthy();
  });

  it("reveals a linked service in a collapsed group", async () => {
    localStorage.setItem("collapsed.deviceGroups.cabin.type", JSON.stringify({ LOCK: true }));
    const setPendingDeviceFocus = vi.fn();
    await mount(devices, { pendingDeviceFocus: "service", setPendingDeviceFocus });
    expect(setPendingDeviceFocus).toHaveBeenCalledWith(null);
    expect(screen.getAllByText("Service").length).toBeGreaterThan(0);
    expect(button("All").getAttribute("aria-pressed")).toBe("true");
  });

  it("expands large groups from the top in both views and opens them for reorder", async () => {
    await mount(Array.from({ length: 12 }, (_, i) => row("Lock " + (10 + i))));
    for (const view of ["See", "Change"]) {
      if (view === "Change") click(view);
      expect(screen.queryByText("Lock 21")).toBeNull();
      click("Show all 12 devices");
      expect(screen.getByText("Lock 21")).toBeTruthy();
      click("Show fewer");
      expect(screen.queryByText("Lock 21")).toBeNull();
      if (view === "See") {
        click("Reorder");
        expect(screen.getByText("Lock 21")).toBeTruthy();
        click("Done");
      }
    }
  });
});

describe("Device Manager quick grouping", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });
  const equipment = [
    row("Porch temperature", { haDeviceId: "abc", device_class: "temperature" }),
    row("Porch humidity", { haDeviceId: "abc", device_class: "humidity" }),
    row("Porch motion", { haDeviceId: "def", device_class: "motion" }),
    row("Porch voltage", { haDeviceId: "def", device_class: "voltage" }),
  ];
  const group = value => fireEvent.change(screen.getByLabelText(/^group$/i), { target: { value } });

  it("uses the parent name and type fallback, and keeps class and type keys distinct", () => {
    const rows = [row("Freezer"), row("Probe", { parentDeviceId: "freezer", device_class: "lock" }), row("Other")];
    const groups = groupDevices(rows, "equipment");
    expect(groups).toContainEqual(["parent:freezer", rows.slice(0, 2), "Freezer"]);
    expect(groups).toContainEqual(["type:LOCK", [rows[2]], "Lock"]);
    expect(groupDevices(rows, "measurement").map(([key]) => key).sort()).toEqual(["class:lock", "type:LOCK"]);
  });

  it("keeps duplicate equipment labels distinct and restores saved group and row order after switching", async () => {
    const order = ["ha:def", "ha:abc"];
    const items = { "ha:abc": ["porch humidity", "porch temperature"] };
    localStorage.setItem("order.deviceGroups.cabin.equipment", JSON.stringify(order));
    localStorage.setItem("order.devices.cabin.equipment", JSON.stringify(items));
    expect(buildOrderedDeviceGroups([...equipment].reverse(), "equipment", order, items)
      .map(([key,, label]) => [key, label])).toEqual([["ha:def", "Porch (2)"], ["ha:abc", "Porch"]]);
    await mount(equipment);
    group("equipment");
    click("Collapse Porch");
    group("measurement");
    expect(screen.getByText("Humidity")).toBeTruthy();
    group("equipment");
    expect(screen.getByText("Porch (2)")).toBeTruthy();
    expect(screen.queryByText("Porch humidity")).toBeNull();
    click("Expand Porch");
    const headers = [...document.querySelectorAll(".dm-device-group-header")];
    expect(headers[0].textContent).toContain("Porch (2)");
    expect(headers[1].closest("section").textContent).toMatch(/Porch humidity.*Porch temperature/);
    search("voltage");
    expect(screen.getByText("Porch (2)")).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("order.deviceGroups.cabin.equipment"))).toEqual(order);
  });

  it("retains nonmatching rows when reordering search hits", async () => {
    await mount([row("Door A"), row("Hidden"), row("Door B")]);
    search("Door");
    click("Reorder");
    const dataTransfer = { setData: vi.fn() };
    fireEvent.dragStart(screen.getByText("Door A").closest(".reorder-card"), { dataTransfer });
    fireEvent.drop(screen.getByText("Door B").closest(".reorder-card"), { dataTransfer });
    const saved = JSON.parse(localStorage.getItem("order.devices.cabin.type")).LOCK;
    expect(saved).toContain("hidden");
    expect(saved.indexOf("door b")).toBeLessThan(saved.indexOf("door a"));
  });
});
