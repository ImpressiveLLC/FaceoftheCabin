import React from "react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { render, fireEvent, within, waitFor, cleanup, act } from "@testing-library/react";
import { AppContext, MnSeeView, MonitoringPanel } from "./App.jsx";
import { ThemeProvider } from "./ThemeProvider.jsx";
import { HOLD_MS, moveId, orderByIds } from "./monitoringDrag";

const temp = (deviceId, state = "ONLINE", location = "cabin") => ({ deviceId, name: deviceId,
  type: "TEMPERATURE_SENSOR", state, location, attributes: { temperature: 20 } });
const card = (deviceId, included = true) => ({ deviceId, included });
const snapshot = (revision, ids) => ({ location: "cabin", revision, cards: ids.map(id => card(id)) });

// jsdom has no PointerEvent and does no layout: send MouseEvents carrying the pointer fields, and say which
// element is under the pointer.
function pointer(type, { x = 0, y = 0, pointerType = "mouse" } = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
  Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: pointerType } });
  return event;
}

let stored, server, patches, patchStatus;
const signedIn = () => ({ signedIn: true, authedFetch: server });

beforeEach(() => {
  stored = snapshot(1, ["a", "b", "c"]);
  patches = [];
  patchStatus = 200;
  server = vi.fn(async (url, options) => {
    if (options?.method === "PATCH") {
      const body = JSON.parse(options.body);
      patches.push(body);
      if (patchStatus !== 200) return { ok: false, status: patchStatus };
      stored = { location: "cabin", revision: stored.revision + 1, cards: body.cards };
    }
    const value = url.includes("monitoring-preferences") ? structuredClone(stored) : {};
    return { ok: true, status: 200, json: async () => value };
  });
  vi.stubGlobal("fetch", server);
});

afterEach(() => {
  cleanup();
  delete document.elementFromPoint;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function grid({ devices = [temp("a"), temp("b"), temp("c")], auth, shared = true, context = {},
    reorderMode = true, onReorderEnd } = {}) {
  return render(<AppContext.Provider value={{ displayConfigs: {}, ...context }}>
    <MnSeeView devices={devices} activeLocation="cabin" active={false} auth={auth}
      sharedPreferencesEnabled={shared} reorderMode={reorderMode} onReorderEnd={onReorderEnd} />
  </AppContext.Provider>);
}
const order = view => [...view.container.querySelectorAll(".kpi-tile")].map(t => t.getAttribute("data-tile-id"));
const tile = (view, id) => view.container.querySelector(`[data-tile-id="${id}"]`);
const loaded = view => waitFor(() => expect(order(view)).toEqual(stored.cards.map(c => c.deviceId)));

function drag(view, from, to, pointerType = "mouse") {
  document.elementFromPoint = () => tile(view, to);
  fireEvent(tile(view, from), pointer("pointerdown", { pointerType }));
  fireEvent(window, pointer("pointermove", { x: 40, y: 40, pointerType }));
  fireEvent(window, pointer("pointerup", { x: 40, y: 40, pointerType }));
}

describe("order helpers", () => {
  it("moves one id to another's place and leaves unknown ids alone", () => {
    expect(moveId(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(moveId(["a", "b", "c"], "a", "c")).toEqual(["b", "c", "a"]);
    expect(moveId(["a", "b"], "a", "z")).toEqual(["a", "b"]);
  });

  it("keeps pinned items first and unlisted ones after the listed", () => {
    expect(orderByIds(["a", "b", "x", "p"], ["b", "p", "a"], id => id, id => id === "p"))
      .toEqual(["p", "b", "a", "x"]);
  });
});

describe("dropping a tile", () => {
  it("saves for everyone through the saved-view write when signed in", async () => {
    const view = grid({ auth: signedIn() });
    await loaded(view);
    await within(view.container).findByText(/Changes are saved for everyone/);

    drag(view, "c", "a");

    await within(view.container).findByText(/Saved for everyone\./);
    expect(patches).toEqual([{ expectedRevision: 1, cards: [card("c"), card("a"), card("b")] }]);
    expect(server.mock.calls.find(([, options]) => options?.method === "PATCH")[0])
      .toMatch(/\/api\/devices\/monitoring-preferences\?location=cabin$/);
    expect(order(view)).toEqual(["c", "a", "b"]);
    expect(localStorage.getItem("order.monitoring.screen.cabin")).toBeNull();
  });

  it("stays on this screen when signed out, and can go back to everyone's order", async () => {
    const view = grid({ auth: { signedIn: false, authedFetch: server } });
    await loaded(view);

    drag(view, "c", "a");

    expect(order(view)).toEqual(["c", "a", "b"]);
    expect(within(view.container).getByText(/Only on this screen\./)).toBeTruthy();
    expect(patches).toEqual([]);
    expect(JSON.parse(localStorage.getItem("order.monitoring.screen.cabin"))).toEqual(["c", "a", "b"]);

    cleanup();
    const again = grid({ auth: { signedIn: false, authedFetch: server } });
    await waitFor(() => expect(order(again)).toEqual(["c", "a", "b"]));
    fireEvent.click(within(again.container).getByRole("button", { name: "Use everyone’s order" }));
    expect(order(again)).toEqual(["a", "b", "c"]);
    expect(localStorage.getItem("order.monitoring.screen.cabin")).toBeNull();
  });

  it("shows a signed-in viewer everyone's order, not this screen's", async () => {
    localStorage.setItem("order.monitoring.screen.cabin", JSON.stringify(["c", "b", "a"]));
    const view = grid({ auth: signedIn() });
    await within(view.container).findByText(/Changes are saved for everyone/);
    expect(order(view)).toEqual(["a", "b", "c"]);
  });

  it("stays on this screen when saved preferences are switched off", () => {
    const view = grid({ auth: signedIn(), shared: false });

    drag(view, "c", "a");

    expect(order(view)).toEqual(["c", "a", "b"]);
    expect(within(view.container).getByText(/Only on this screen\./)).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("order.monitoring.cabin"))).toEqual(["c", "a", "b"]);
    expect(patches).toEqual([]);
  });

  it("puts the tile back and says why when the saved view changed elsewhere", async () => {
    patchStatus = 409;
    const view = grid({ auth: signedIn() });
    await within(view.container).findByText(/Changes are saved for everyone/);
    await loaded(view);

    drag(view, "c", "a");

    await within(view.container).findByText(/Preferences changed elsewhere/);
    await waitFor(() => expect(order(view)).toEqual(["a", "b", "c"]));
    expect(patches).toHaveLength(1);
  });

  it("never moves an active alarm, or anything above it", async () => {
    const view = grid({ auth: signedIn(), devices: [temp("a"), temp("b", "ALARM"), temp("c")] });
    await waitFor(() => expect(order(view)).toEqual(["b", "a", "c"]));
    await within(view.container).findByText(/Changes are saved for everyone/);

    drag(view, "c", "b");
    drag(view, "b", "c");
    expect(patches).toEqual([]);
    expect(order(view)).toEqual(["b", "a", "c"]);

    drag(view, "c", "a");
    await within(view.container).findByText(/Saved for everyone\./);
    // The alarm keeps its saved position; it is only shown first while it is active.
    expect(patches[0].cards).toEqual([card("c"), card("b"), card("a")]);
    expect(order(view)).toEqual(["b", "c", "a"]);
  });
});

describe("touch and pen", () => {
  it.each(["touch", "pen"])("%s drags after a long press", pointerType => {
    vi.useFakeTimers();
    const view = grid({ auth: undefined, shared: false });
    document.elementFromPoint = () => tile(view, "a");

    fireEvent(tile(view, "c"), pointer("pointerdown", { pointerType }));
    act(() => { vi.advanceTimersByTime(HOLD_MS); });
    expect(tile(view, "c").classList.contains("kpi-dragging")).toBe(true);
    fireEvent(window, pointer("pointermove", { x: 40, y: 40, pointerType }));
    expect(tile(view, "a").classList.contains("drag-over-card")).toBe(true);
    // The page must not scroll under the finger while a tile is held.
    const scroll = new Event("touchmove", { bubbles: true, cancelable: true });
    fireEvent(tile(view, "c"), scroll);
    expect(scroll.defaultPrevented).toBe(true);
    fireEvent(window, pointer("pointerup", { x: 40, y: 40, pointerType }));

    expect(order(view)).toEqual(["c", "a", "b"]);
    expect(view.container.querySelector(".kpi-dragging")).toBeNull();
  });

  it("leaves a swipe to scroll the page", () => {
    vi.useFakeTimers();
    const view = grid({ shared: false });
    document.elementFromPoint = () => tile(view, "a");

    fireEvent(tile(view, "c"), pointer("pointerdown", { pointerType: "touch" }));
    fireEvent(window, pointer("pointermove", { y: 60, pointerType: "touch" }));
    act(() => { vi.advanceTimersByTime(HOLD_MS); });
    const scroll = new Event("touchmove", { bubbles: true, cancelable: true });
    fireEvent(tile(view, "c"), scroll);
    fireEvent(window, pointer("pointerup", { y: 60, pointerType: "touch" }));

    expect(scroll.defaultPrevented).toBe(false);
    expect(order(view)).toEqual(["a", "b", "c"]);
  });

  it("drops nothing when the browser cancels the pointer or Escape is pressed", () => {
    const view = grid({ shared: false });
    for (const end of [() => fireEvent(window, pointer("pointercancel")),
      () => fireEvent.keyDown(window, { key: "Escape" })]) {
      document.elementFromPoint = () => tile(view, "a");
      fireEvent(tile(view, "c"), pointer("pointerdown"));
      fireEvent(window, pointer("pointermove", { x: 40 }));
      end();
      fireEvent(window, pointer("pointerup", { x: 40 }));
      expect(order(view)).toEqual(["a", "b", "c"]);
    }
  });
});

describe("Reorder off", () => {
  it.each([["signed in", true], ["signed out", false]])("leaves tiles alone, %s", async (_name, signed) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = grid({ reorderMode: false, auth: signed ? signedIn() : { signedIn: false, authedFetch: server } });
    await loaded(view);

    drag(view, "c", "a");
    fireEvent(tile(view, "c"), pointer("pointerdown", { pointerType: "touch" }));
    act(() => { vi.advanceTimersByTime(HOLD_MS * 2); });
    const scroll = new Event("touchmove", { bubbles: true, cancelable: true });
    fireEvent(tile(view, "c"), scroll);
    const menu = new Event("contextmenu", { bubbles: true, cancelable: true });
    fireEvent(tile(view, "c"), menu);
    fireEvent(window, pointer("pointerup", { pointerType: "touch" }));

    expect(scroll.defaultPrevented).toBe(false);
    expect(menu.defaultPrevented).toBe(false);
    expect(order(view)).toEqual(["a", "b", "c"]);
    expect(patches).toEqual([]);
    expect(view.container.querySelector(".kpi-movable, .kpi-dragging, .reorder-card, [draggable]")).toBeNull();
    expect(view.container.querySelector(".kpi-order-hint")).toBeNull();
  });

  it("opens the device on a click, but not on the click that ends a text selection", () => {
    const focus = vi.fn();
    const view = grid({ reorderMode: false, shared: false,
      context: { setActivePanel: vi.fn(), setPendingDeviceFocus: focus } });
    fireEvent.click(tile(view, "c"));
    expect(focus).toHaveBeenCalledTimes(1);

    window.getSelection().selectAllChildren(tile(view, "c").querySelector(".kpi-label"));
    expect(window.getSelection().toString()).toContain("c");
    fireEvent.click(tile(view, "c"));
    expect(focus).toHaveBeenCalledTimes(1);

    window.getSelection().removeAllRanges();
    fireEvent.click(tile(view, "c"));
    expect(focus).toHaveBeenCalledTimes(2);
  });
});

describe("Reorder on", () => {
  it("does not open a device and says what a drop will change", async () => {
    const focus = vi.fn();
    const view = grid({ auth: signedIn(), context: { setActivePanel: vi.fn(), setPendingDeviceFocus: focus } });
    await within(view.container).findByText(/Reordering, drag tiles.*Changes are saved for everyone/);
    fireEvent.click(tile(view, "c"));
    expect(focus).not.toHaveBeenCalled();
    expect(view.container.textContent).not.toMatch(/shared mode|Tile drag is off|\bC1\b|base order/i);
  });
});

describe("the Reorder button", () => {
  function panel({ auth = signedIn(), location = "cabin" } = {}) {
    const element = (activeLocation) => <ThemeProvider><AppContext.Provider value={{ displayConfigs: {},
      devices: [temp("a"), temp("b"), temp("c")], activeLocation, activeProfile: "AT_CABIN",
      alertAcknowledgments: [], activeAlerts: [], activeAlertLocations: [], automationAlerts: [] }}>
      <MonitoringPanel active={true} auth={auth} />
    </AppContext.Provider></ThemeProvider>;
    const view = render(element(location));
    return { ...view, move: next => view.rerender(element(next)) };
  }
  const button = (view, name) => within(view.container).queryByRole("button", { name });
  const press = (view, name) => fireEvent.click(button(view, name));
  const reordering = view => view.container.querySelector(".kpi-movable") !== null;

  it.each([["signed in", true], ["signed out", false]])("starts off, turns on, and Done turns it off, %s",
    (_name, signed) => {
      const view = panel({ auth: signed ? signedIn() : { signedIn: false, authedFetch: server } });
      expect(reordering(view)).toBe(false);
      press(view, "Reorder");
      expect(reordering(view)).toBe(true);
      expect(within(view.container).getByText(/Reordering, drag tiles/)).toBeTruthy();
      press(view, "Done");
      expect(reordering(view)).toBe(false);
      expect(within(view.container).queryByText(/Reordering, drag tiles/)).toBeNull();
    });

  it("turns off on another view and stays off on return", () => {
    const view = panel();
    press(view, "Reorder");
    press(view, "Change");
    expect(button(view, "Reorder")).toBeNull();
    press(view, "See");
    expect(button(view, "Reorder")).not.toBeNull();
    expect(reordering(view)).toBe(false);
  });

  it("turns off on another location tab and stays off on return", () => {
    const view = panel();
    press(view, "Reorder");
    view.move("home");
    expect(button(view, "Reorder")).not.toBeNull();
    view.move("cabin");
    expect(button(view, "Done")).toBeNull();
    expect(reordering(view)).toBe(false);
  });

  it("is off again after leaving the panel", () => {
    const first = panel();
    press(first, "Reorder");
    first.unmount();
    expect(reordering(panel())).toBe(false);
  });
});

describe("a failed save", () => {
  it("turns Reorder off and keeps the reason on screen after the view reloads", async () => {
    patchStatus = 409;
    const end = vi.fn();
    const view = grid({ auth: signedIn(), onReorderEnd: end });
    await within(view.container).findByText(/Changes are saved for everyone/);
    await loaded(view);

    drag(view, "c", "a");
    await waitFor(() => expect(end).toHaveBeenCalledTimes(1));
    view.rerender(<AppContext.Provider value={{ displayConfigs: {} }}>
      <MnSeeView devices={[temp("a"), temp("b"), temp("c")]} activeLocation="cabin" active={false}
        auth={signedIn()} sharedPreferencesEnabled reorderMode={false} onReorderEnd={end} />
    </AppContext.Provider>);
    await loaded(view);

    expect(within(view.container).getByText(/Preferences changed elsewhere/)).toBeTruthy();
    expect(view.container.querySelector(".kpi-movable")).toBeNull();
  });
});
