import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useCheckinStatuses } from "./App.jsx";

const reply = (body, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) });
const tick = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("useCheckinStatuses", () => {
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("picks up a missed check-in while open, and drops it all when the location changes", async () => {
    vi.useFakeTimers();
    let status = "ON_SCHEDULE";
    const fetcher = vi.fn((url) => reply(url.startsWith("/a") ? { d: status } : {}));
    const { result, rerender } = renderHook(({ base }) => useCheckinStatuses(base, fetcher), { initialProps: { base: "/a" } });
    await tick(0);
    expect(result.current).toEqual({ d: "ON_SCHEDULE" });

    status = "MISSED";
    await tick(15000);
    expect(result.current).toEqual({ d: "MISSED" });

    rerender({ base: "/b" });
    await tick(0);
    expect(result.current).toEqual({});
    fetcher.mockClear();
    await tick(15000);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(["/b/api/devices/checkin-status"]);
  });

  it("ignores an older answer that arrives after a newer one", async () => {
    vi.useFakeTimers();
    let answerFirst;
    const fetcher = vi.fn()
      .mockReturnValueOnce(new Promise((resolve) => { answerFirst = resolve; }))
      .mockReturnValue(reply({ d: "MISSED" }));
    const { result } = renderHook(() => useCheckinStatuses("/a", fetcher));
    await tick(15000);
    expect(result.current).toEqual({ d: "MISSED" });
    answerFirst(await reply({ d: "ON_SCHEDULE" }));
    await tick(0);
    expect(result.current).toEqual({ d: "MISSED" });
  });

  it("keeps the last status through a 500 and a network failure", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn()
      .mockReturnValueOnce(reply({ d: "MISSED" }))
      .mockReturnValueOnce(reply({ error: "boom" }, false))
      .mockImplementation(() => Promise.reject(new Error("offline")));
    const { result } = renderHook(() => useCheckinStatuses("/a", fetcher));
    await tick(30000);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(result.current).toEqual({ d: "MISSED" });
  });
});
