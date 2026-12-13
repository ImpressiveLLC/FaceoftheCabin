import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppContext, DeviceDiscoveryOverlay, DmAddView } from "./App";
import { HaProductLookup } from "./HaProductLookup";

const revision = "ab12".repeat(10);
const product = {
  brand: "Example", model: "X1", name: "Room sensor", category: "Air quality",
  protocols: ["Zigbee"], regions: ["EU", "US"],
  sourceUrl: `https://github.com/home-assistant/works-with.home-assistant.io/blob/${revision}/src/data/devices/room-1.json`,
};
const exact = { status: "exact", revision, products: [product] };
const response = body => ({ ok: true, json: async () => body });
const auth = authedFetch => ({ signedIn: true, authedFetch });
const change = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const search = () => fireEvent.click(screen.getByRole("button", { name: "Search catalog" }));
const advance = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const endpoint = "/api/devices/discovery/ha-lookup";
const cabin = import.meta.env.VITE_CABIN_API_BASE || "http://cabin-hub:8090";
const home = import.meta.env.VITE_HOME_API_BASE || "http://home-hub:8080";
const add = fetcher => render(<AppContext.Provider value={{ locationCfg: { id: "cabin" } }}>
  <DmAddView auth={auth(fetcher)} onDone={vi.fn()} />
</AppContext.Provider>);

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("checks a candidate by id alongside discovery, with no apply, third-party requests or data from the device name", async () => {
  const fallback = vi.fn();
  vi.stubGlobal("fetch", fallback);
  const device = { deviceId: "id-a", location: "home", name: "Private name", attributes: { model: "private" } };
  const receipt = { deviceId: device.deviceId, runId: "abc" };
  const send = vi.fn(async url => {
    if (url === home + endpoint) return response(exact);
    if (url.endsWith("/run")) return response(receipt);
    if (url.endsWith("/latest")) return response({ ...receipt, matches: [] });
    throw Error("unexpected request");
  });
  render(<DeviceDiscoveryOverlay auth={auth(send)} mode="new" device={device} onClose={vi.fn()} onApplied={vi.fn()} />);
  expect(await screen.findByText("Room sensor")).toBeTruthy();
  expect(screen.getByText("Works with Home Assistant")).toBeTruthy();
  expect(screen.getByText(/Exact match/i)).toBeTruthy();
  for (const text of [/Example/, /X1/, /Zigbee/, /EU/, /US/, /Air quality/, new RegExp(revision.slice(0, 8))])
    expect(screen.getByText(text)).toBeTruthy();
  expect(screen.getByRole("link").href).toBe(product.sourceUrl);
  expect(send).toHaveBeenCalledWith(home + endpoint, expect.objectContaining({
    method: "POST", body: JSON.stringify({deviceId: device.deviceId}), headers: {"Content-Type":"application/json"}
  }));
  expect(send.mock.calls.map(([url]) => url).sort()).toEqual([home + endpoint,
    home + "/api/devices/id-a/discovery/run", home + "/api/devices/id-a/discovery/latest"].sort());
  expect(fallback).not.toHaveBeenCalled();
  expect(screen.queryByLabelText("Brand")).toBeNull();
  fireEvent.click(screen.getByRole("button", {name:"Search by brand and model"}));
  expect(screen.getByLabelText("Brand")).toBeTruthy();
});

it("allows partial manual searches after an incomplete device match without resending the id", async () => {
  const send = vi.fn().mockResolvedValueOnce(response({status:"incomplete", revision, products:[]}))
    .mockResolvedValueOnce(response({ ...exact, status:"ambiguous" }))
    .mockResolvedValueOnce(response({status:"none", revision, products:[]}));
  render(<HaProductLookup auth={auth(send)} apiBase="/site" deviceId="child" />);
  expect(await screen.findByText(/Enter a brand and model/i)).toBeTruthy();
  change("Model", " X1 ");
  search();
  expect(await screen.findByText(/Possible match/i)).toBeTruthy();
  expect(JSON.parse(send.mock.calls[1][1].body)).toEqual({model:"X1"});
  change("Brand", "Example");
  search();
  expect(await screen.findByText(/not listed/i)).toBeTruthy();
  expect(screen.queryByText("Room sensor")).toBeNull();
  expect(JSON.parse(send.mock.calls[2][1].body)).toEqual({vendor:"Example",model:"X1"});
});

it("debounces manual add, invalidates a previous site and registers independently while lookup is pending", async () => {
  vi.useFakeTimers();
  let resolveOld;
  const send = vi.fn().mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }))
    .mockImplementationOnce(() => new Promise(() => {})).mockResolvedValue(response({}));
  add(send);
  fireEvent.click(screen.getByText("Register manually"));
  change("Brand", "Example");
  await advance(1000);
  expect(send).not.toHaveBeenCalled();
  change("Model", "X");
  await advance(100);
  change("Model", "X1");
  await advance(1000);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0]).toBe(cabin + endpoint);
  expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({vendor:"Example", model:"X1"});
  change(/Location/, "home");
  await act(async () => resolveOld(response(exact)));
  expect(screen.queryByText("Room sensor")).toBeNull();
  change("Brand", "Other");
  change("Model", "Y2");
  search();
  await advance(1000);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][0]).toBe(home + endpoint);
  change("Device ID", "custom-id");
  change("Display Name", "My name");
  fireEvent.click(screen.getByText("Register Device"));
  await advance(0);
  expect(send.mock.calls[2][0]).toBe(home + "/api/devices");
  expect(JSON.parse(send.mock.calls[2][1].body)).toEqual({
    deviceId:"custom-id", name:"My name", type:"HOME_ASSISTANT_ENTITY", protocolAdapter:"ha_rest",
    connectionString:"", enabled:true, location:"home", capabilities:[]
  });
});

it("ignores a late result even if the transport ignores cancellation", async () => {
  let resolveOld;
  const send = vi.fn(() => new Promise(resolve => { resolveOld = resolve; }));
  render(<HaProductLookup apiBase="" auth={auth(send)} deviceId="sensor" />);
  await waitFor(() => expect(resolveOld).toBeDefined());
  fireEvent.click(screen.getByRole("button", {name:"Search by brand and model"}));
  change("Brand", "Different");
  send.mockResolvedValueOnce(response({status:"incomplete",revision,products:[]}));
  search();
  expect(await screen.findByText(/Enter a brand and model/i)).toBeTruthy();
  await act(async () => resolveOld(response(exact)));
  expect(screen.queryByText("Room sensor")).toBeNull();
  expect(JSON.parse(send.mock.calls[1][1].body)).toEqual({vendor:"Different"});
});

it.each([{demo:true},{guest:true},{managedUserRole:"VIEWER"},{signedIn:false}])("skips read-only sessions %j", overrides => {
  const send = vi.fn();
  render(<HaProductLookup apiBase="" auth={{...auth(send),...overrides}} deviceId="sensor" />);
  expect(send).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", {name:"Search catalog"})).toBeNull();
});

it.each([product.sourceUrl + "?redirect=other", product.sourceUrl + "#x", product.sourceUrl + "\n",
  product.sourceUrl.replace(revision, "a".repeat(40)), product.sourceUrl.replace("github.com", "github.com.evil.invalid"),
  product.sourceUrl.replace("room-1", "../room"), product.sourceUrl.replace("room-1", "Room_1"),
  product.sourceUrl.replace("https:", "http:"), "javascript:alert(1)"])("never links an untrusted source %s", async sourceUrl => {
  const send = vi.fn(async () => response({...exact, products:[{...product,sourceUrl}]}));
  render(<HaProductLookup apiBase="" auth={auth(send)} deviceId="sensor" />);
  await screen.findByText(/source unavailable|catalog unavailable/i);
  expect(screen.queryByRole("link")).toBeNull();
});

it("caps candidates at five and never promotes a model-only hit", async () => {
  const send = vi.fn().mockResolvedValueOnce(response(exact)).mockResolvedValueOnce(response({...exact,
    status:"ambiguous",products:Array.from({length:6}, (_,i) => ({...product,name:"Option "+i}))}));
  render(<HaProductLookup apiBase="" auth={auth(send)} />);
  change("Model", "X1");
  search();
  expect(await screen.findByText(/Possible match/i)).toBeTruthy();
  search();
  expect(await screen.findAllByText(/^Option /)).toHaveLength(5);
});

it.each([null, {status:"unavailable",revision:"",products:[]}, {...exact, revision:revision.toUpperCase()},
  {...exact,products:[]}, {...exact, products:[{...product, protocols:{}}]}])("handles unavailable or malformed data %#", async body => {
  render(<HaProductLookup apiBase="" auth={auth(async () => response(body))} deviceId="sensor" />);
  expect(await screen.findByText(/catalog unavailable/i)).toBeTruthy();
  expect(screen.queryByRole("link")).toBeNull();
});

it("shows named ambiguous listings with no model and rejects them as exact", async () => {
  const listing = {...product, model:""};
  const send = vi.fn().mockResolvedValueOnce(response({...exact, status:"ambiguous", products:[listing]}))
    .mockResolvedValueOnce(response({...exact, products:[listing]}));
  render(<HaProductLookup apiBase="" auth={auth(send)} deviceId="sensor" />);
  expect(await screen.findByText(/Model not listed/)).toBeTruthy();
  expect(screen.getByText("Room sensor")).toBeTruthy();
  expect(screen.getByText(/Possible match/i)).toBeTruthy();
  change("Brand", "Example");
  change("Model", "X1");
  search();
  expect(await screen.findByText(/catalog unavailable/i)).toBeTruthy();
  expect(screen.queryByRole("link")).toBeNull();
});

it.each([["Pair a Zigbee device","Open pairing window"],["Scan for devices","Start scan"]])(
  "checks new rows once across polling and completion during %s", async (flow, start) => {
    vi.useFakeTimers();
    let polls = 0;
    const send = vi.fn(async url => {
      if (url.endsWith("/api/devices")) return response(polls++ === 0 ? [] : [{deviceId:"new",name:"Found",location:"home"}]);
      return response(url.endsWith(endpoint) ? exact : {});
    });
    add(send);
    fireEvent.click(screen.getByText(flow));
    fireEvent.click(screen.getByText(start));
    await advance(3100);
    await advance(1);
    expect(send.mock.calls[3][0]).toBe(home + endpoint);
    expect(JSON.parse(send.mock.calls[3][1].body)).toEqual({deviceId:"new"});
    const summary = screen.getByText(/Works with Home Assistant.*Room sensor/);
    fireEvent.click(summary);
    expect(summary.closest("details").open).toBe(true);
    await advance(3000);
    fireEvent.click(screen.getByText("Stop early"));
    await advance(50);
    expect(screen.getByText("See all devices")).toBeTruthy();
    expect(summary.closest("details").open).toBe(true);
    expect(screen.getByText("Room sensor")).toBeTruthy();
    expect(send.mock.calls.filter(([url]) => url.endsWith(endpoint))).toHaveLength(1);
  });


it("keeps the existing discovery result and apply payload when the catalog request fails", async () => {
  const device = {deviceId:"primary", name:"Original", location:"cabin", attributes:{}};
  const receipt = {runId:"existing", deviceId:device.deviceId};
  const applied = vi.fn();
  const send = vi.fn(async url => {
    if (url.endsWith(endpoint)) throw Error("private upstream error");
    if (url.endsWith("/latest")) return response({...receipt,matches:[{
      suggestedName:"Reviewed suggestion",summary:"Existing discovery",confidence:"high",
      installGuide:{mode:"linkonly",content:"Local instructions"},sources:[]
    }]});
    return response(receipt);
  });
  render(<DeviceDiscoveryOverlay auth={auth(send)} device={device} mode="replace" onClose={vi.fn()} onApplied={applied} />);
  expect(await screen.findByText(/catalog unavailable/i)).toBeTruthy();
  expect(screen.queryByText(/private upstream/)).toBeNull();
  expect(screen.getByText("Existing discovery")).toBeTruthy();
  expect(applied).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:/Replace device settings/}));
  await waitFor(() => expect(applied).toHaveBeenCalledTimes(1));
  const writes = send.mock.calls.filter(([url]) => url.endsWith("/apply"));
  expect(writes).toHaveLength(1);
  expect(JSON.parse(writes[0][1].body)).toEqual({runId:"existing",mode:"replace",fields:{name:"Reviewed suggestion"}});
});

it("rejects a late device result after a switch and a response arriving after timeout", async () => {
  vi.useFakeTimers();
  const pending = [];
  const send = vi.fn(() => new Promise(resolve => pending.push(resolve)));
  const view = id => <HaProductLookup apiBase="/local" deviceId={id} auth={auth(send)} />;
  const {rerender} = render(view("first"));
  await advance(1);
  rerender(view("second"));
  await advance(1);
  expect(send.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => pending[0](response(exact)));
  expect(screen.queryByText("Room sensor")).toBeNull();
  await advance(12500);
  expect(screen.getByText(/catalog unavailable/i)).toBeTruthy();
  await act(async () => pending[1](response(exact)));
  expect(screen.queryByText("Room sensor")).toBeNull();
});

it("does not display products from a rejected request", async () => {
  const send = vi.fn(async () => ({...response(exact),ok:false,status:403}));
  render(<HaProductLookup apiBase="/local" auth={auth(send)} deviceId="sensor" />);
  expect(await screen.findByText(/catalog unavailable/i)).toBeTruthy();
  expect(screen.queryByRole("link")).toBeNull();
});

it.each([["Pair a Zigbee device","Open pairing window"],["Scan for devices","Start scan"]])(
  "requires a valid inventory before %s and excludes existing devices after retry", async (flow, start) => {
    vi.useFakeTimers();
    const existing = Array.from({length: 8}, (_, i) => ({ deviceId: "old-" + i, name: "Existing", location: "cabin" }));
    const send = vi.fn(async url => response(url.endsWith("/api/devices") ? existing : {}))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ ...response([]), ok: false })
      .mockResolvedValueOnce(response([{}]));
    add(send);
    fireEvent.click(screen.getByText(flow));
    for (let attempt = 1; attempt <= 3; attempt++) {
      fireEvent.click(screen.getByText(start));
      await advance(3100);
      await advance(1);
      expect(send.mock.calls.filter(([url]) => url.endsWith(endpoint))).toHaveLength(0);
      expect(send).toHaveBeenCalledTimes(attempt);
      expect(screen.getByRole("alert").textContent).toMatch(/device list/i);
    }
    fireEvent.click(screen.getByText(start));
    await advance(3100);
    await advance(1);
    expect(screen.getByText("Stop early")).toBeTruthy();
    expect(send.mock.calls.filter(([url]) => url.endsWith(endpoint))).toHaveLength(0);
  });

it.each([["Pair a Zigbee device","Open pairing window"],["Scan for devices","Start scan"]])(
  "ignores a previous %s poll that completes after a retry", async (flow, start) => {
    vi.useFakeTimers();
    const existing = Array.from({ length: 8 }, (_, i) => ({ deviceId: "old-" + i, location: "cabin" }));
    let finish, reads = 0;
    const send = vi.fn(async url => {
      if (!url.endsWith("/api/devices")) return response({});
      if (++reads === 1) return response([]);
      if (reads === 2) return new Promise(resolve => { finish = resolve; });
      return response(existing);
    });
    add(send);
    fireEvent.click(screen.getByText(flow));
    fireEvent.click(screen.getByText(start));
    await advance(3100);
    fireEvent.click(screen.getByText("Stop early"));
    await advance(1);
    fireEvent.click(screen.getByText("Try again"));
    fireEvent.click(screen.getByText(start));
    await advance(1);
    await act(async () => finish(response(existing)));
    await advance(3100);
    expect(send.mock.calls.filter(([url]) => url.endsWith(endpoint))).toHaveLength(0);
  });
