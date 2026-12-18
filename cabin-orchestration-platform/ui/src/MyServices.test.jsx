import React from "react";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { MyServices, ServiceToggle, serviceReading } from "./MyServices";

const auth = { signedIn: true, userEmail: "one@example.test" };
const phone = { deviceId:"ha-phone", name:"Phone battery", type:"HOME_ASSISTANT_ENTITY", location:"cabin", state:"ONLINE",
  attributes:{ discoveredFrom:"Home Assistant", device_class:"battery", entityId:"sensor.phone_battery",
    enabled:true, deviceLifecycle:"ASSIGNED", value:"0", unit_of_measurement:"%" }};
const withAttrs = attrs => ({ ...phone, attributes:{ ...phone.attributes, ...attrs }});
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });
describe("My services", () => {
  it("shows only real percentages, including zero", () => {
    expect(serviceReading(phone)).toBe("0%");
    for (const value of ["", null, false, "-1", "100.1", "unknown", "unavailable", "90x"]) {
      expect(serviceReading(withAttrs({value}))).toBe("Unavailable");
    }
    expect(serviceReading(withAttrs({device_class:"voltage",value:"12.4",unit_of_measurement:"V"}))).toBe("12.4 V");
  });
  it("adds from Device Manager, refreshes, isolates identities and removes from Monitoring", async () => {
    vi.stubGlobal("crypto",webcrypto);
    const first = render(<ServiceToggle auth={auth} device={phone}/>);
    fireEvent.click(await screen.findByRole("button",{name:"Add to my Monitoring"}));
    first.unmount();
    const show=(user,d=phone,status="ON_SCHEDULE")=><MyServices auth={user} location="cabin" devices={[d]} statuses={{"ha-phone":status}}/>;
    const page=render(show(auth));
    expect(await screen.findByText("0%")).toBeTruthy();
    page.rerender(show(auth, withAttrs({value:"62"}),"MISSED"));
    expect(screen.getByText("62%")).toBeTruthy();
    expect(screen.getByText(/last known/i)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Find a service"), {target:{value:"private phone"}});
    page.rerender(show({...auth,userEmail:"other@example.test"}));
    expect(screen.queryByText("62%")).toBeNull();
    await screen.findByText(/Add a service/);
    expect(screen.getByLabelText("Find a service").value).toBe("");
    expect(screen.queryByText("0%")).toBeNull();
    page.rerender(show(auth));
    fireEvent.click(await screen.findByRole("button",{name:/Remove Phone battery/}));
    await waitFor(()=>expect(screen.queryByText("0%")).toBeNull());
    expect(JSON.stringify(localStorage)).not.toContain(auth.userEmail);
  });
  it("keeps inactive and unrelated services and shared displays out", async () => {
    vi.stubGlobal("crypto",webcrypto);
    for(const a of [{...auth,demo:true},{...auth,guest:true},{...auth,signedIn:false},{...auth,sessionExpired:true}]) {
      expect(render(<ServiceToggle auth={a} device={phone}/>).container.innerHTML).toBe("");
    }
    for(const attrs of [{enabled:false},{deviceLifecycle:"CANDIDATE"},{device_class:"timestamp"},{entityId:"switch.test"},{unit_of_measurement:"V"}]) {
      expect(render(<ServiceToggle auth={auth} device={withAttrs(attrs)}/>).container.innerHTML).toBe("");
    }
  });
});

import { AppContext, DeviceManagerPanel, MonitoringPanel } from "./App";

it("follows All to Monitoring and marks refresh failure until recovery", async () => {
  vi.stubGlobal("crypto",webcrypto);
  const fetcher = vi.fn(async () => ({ ok:true, json:async()=>[] }));
  vi.stubGlobal("fetch",fetcher);
  const user = {...auth, authedFetch:fetcher};
  const view = child => <AppContext.Provider value={{devices:[phone], activeLocation:"cabin",
    workflows:[], displayConfigs:{}, refreshDevices:vi.fn(), setActivePanel:vi.fn()}}>{child}</AppContext.Provider>;
  const page=render(view(<DeviceManagerPanel auth={user}/>));
  fireEvent.click(screen.getByRole("button",{name:"All"}));
  fireEvent.click(await screen.findByText("Phone battery"));
  fireEvent.click(await screen.findByRole("button",{name:"Add to my Monitoring"}));
  page.rerender(view(<MonitoringPanel active auth={user} refreshFailed/>));
  expect(await screen.findByText("0%")).toBeTruthy();
  expect(screen.getByText(/Readings and statuses may be out of date/)).toBeTruthy();
  page.rerender(view(<MonitoringPanel active auth={user}/>));
  expect(screen.queryByText(/Readings and statuses may be out of date/)).toBeNull();
  expect(fetcher.mock.calls.every(([,opts]) => !opts?.method || opts.method === "GET")).toBe(true);
});
