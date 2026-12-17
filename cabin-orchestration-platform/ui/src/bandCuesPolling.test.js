import { useLayoutEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useBandCues } from "./bandCues";

const id = "z2m-temp_kitchen";
const minute = 60_000;
const windows = minutes => ({ [id]: { source: "declared", freshnessMinutes: minutes } });
const reports = minutes => [{
  sourceDeviceId: id, eventType: "TELEMETRY", payload: { humidity: 45 },
  timestamp: new Date(Date.now() - minutes * minute).toISOString(),
  provenance: { version: 1, retained: false, receivedKeys: ["humidity"] },
}];
const unknown = { attn: "unavailable", text: "Humidity not classified: freshness unknown", age: null };
const stale = { attn: "unavailable", text: "Humidity reading is stale" };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T12:00:00Z"));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

// Each fetch is held until its individual reply is released. Keep the callback
// stable, but give the hook new device objects as the live registry would.
function source() {
  const details = [], events = [];
  const fetcher = vi.fn(url => new Promise(resolve => {
    const queue = url.includes("/checkin-details") ? details : events;
    queue.push(body => act(async () => {
      resolve({ ok: true, json: async () => body });
    }));
  }));
  return { fetcher, details, events };
}

function mount(site) {
  const commits = [];
  const hook = renderHook(({ base, fetcher }) => {
    const cue = useBandCues([{ deviceId: id, attributes: { humidity: 45 } }], base, fetcher, true)[id];
    useLayoutEffect(() => { commits.push(cue); });
    return cue;
  }, { initialProps: { base: "/cabin", fetcher: site.fetcher } });
  return { ...hook, commits };
}

const tick = () => act(async () => { vi.advanceTimersByTime(minute); });

it.each(["stale", "unknown"])("a late fresh report cannot replace a newer %s result", async state => {
  const site = source();
  const { result } = mount(site);
  await site.details[0](windows(30));
  const late = site.events[0];
  const fresh = reports(5);
  await tick();
  await site.details[1](windows(30));
  await site.events[1](state === "stale" ? reports(31) : []);
  const expected = state === "stale" ? stale : unknown;
  expect(result.current).toMatchObject(expected);
  await late(fresh);
  expect(result.current).toMatchObject(expected);
});

it("a late window cannot reclassify a newer stale report", async () => {
  const site = source();
  const { result } = mount(site);
  await tick();
  await site.details[1](windows(10));
  await site.events[0](reports(20));
  expect(result.current).toMatchObject(stale);
  await site.details[0](windows(60));
  expect(result.current).toMatchObject(stale);
});

it("does not combine a new longer window with the prior poll's report", async () => {
  const site = source();
  const { result } = mount(site);
  await site.details[0](windows(10));
  await site.events[0](reports(20));
  expect(result.current).toMatchObject(stale);
  await tick();
  await site.details[1](windows(60));
  expect(result.current).toMatchObject(stale);
  await site.events[1]([]);
  expect(result.current).toMatchObject(unknown);
});

it.each(["base", "auth"])("withholds the same ID's old evidence on the first %s change commit", async change => {
  const first = source();
  const { result, rerender, commits } = mount(first);
  await first.details[0](windows(60));
  await first.events[0](reports(5));
  expect(result.current.attn).toBe("normal");
  await tick();
  await first.details[1](windows(60));
  const late = first.events[1];
  const next = change === "base" ? first : source();
  commits.length = 0;
  const base = change === "base" ? "/home" : "/cabin";
  rerender({ base, fetcher: next.fetcher });
  expect(commits[0]).toMatchObject(unknown);
  expect(next.fetcher).toHaveBeenLastCalledWith(base + "/api/devices/checkin-details");
  await late(reports(1));
  expect(result.current).toMatchObject(unknown);
  await next.details.at(-1)(windows(10));
  expect(next.fetcher).toHaveBeenLastCalledWith(expect.stringContaining(base + "/api/events?"));
  await next.events.at(-1)(reports(20));
  expect(result.current).toMatchObject(stale);
});

it("does not revive an old snapshot on a round trip before the intermediate base replies", async () => {
  const site = source();
  const { result, rerender } = mount(site);
  await site.details[0](windows(60));
  await site.events[0](reports(5));
  expect(result.current.attn).toBe("normal");
  rerender({ base: "/home", fetcher: site.fetcher });
  rerender({ base: "/cabin", fetcher: site.fetcher });
  expect(result.current).toMatchObject(unknown);
  await site.details[1](windows(60));
  expect(site.events).toHaveLength(1);
  await site.details[2](windows(60));
  await site.events[1](reports(5));
  expect(result.current.attn).toBe("normal");
});

it("publishes slow completed polls even when another has started, without a render loop", async () => {
  const site = source();
  const { result, rerender, unmount } = mount(site);
  await site.details[0](windows(60));
  await tick();
  await site.events[0](reports(5));
  expect(result.current.attn).toBe("normal");
  await site.details[1](windows(10));
  await tick();
  await site.events[1](reports(20));
  expect(result.current).toMatchObject(stale);
  rerender({ base: "/cabin", fetcher: site.fetcher });
  expect(site.details).toHaveLength(3);
  expect(site.events).toHaveLength(2);
  unmount();
  await tick();
  expect(site.details).toHaveLength(3);
});
