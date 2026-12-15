import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useCheckinStatuses } from "./App.jsx";

const reply = (body) => Promise.resolve({ json: () => Promise.resolve(body) });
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
});
