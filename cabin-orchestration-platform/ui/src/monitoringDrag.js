// Drag to reorder Monitoring tiles with pointer events, so it works with a mouse, a finger or a pen
// (HTML5 drag events do not fire from touch). Nothing here is attached unless `enabled`: the person has to
// press Reorder first. A mouse then starts dragging after a small movement; touch and pen after a long
// press, so an ordinary swipe still scrolls the page.
import { useCallback, useEffect, useRef, useState } from "react";

export const MOUSE_START_PX = 6;
export const HOLD_MS = 400;
export const HOLD_SLOP_PX = 10;
const EDGE_PX = 80;
const SCROLL_STEP = 14;

// `ids` with `fromId` moved to where `toId` is.
export function moveId(ids, fromId, toId) {
  const from = ids.indexOf(fromId), to = ids.indexOf(toId);
  if (from < 0 || to < 0 || from === to) return ids;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, fromId);
  return next;
}

// Items in the order of `ids`; unlisted ones keep their places after the listed, pinned ones stay first.
export function orderByIds(items, ids, idOf, pinned = () => false) {
  const rank = new Map(ids.map((id, index) => [id, index]));
  return items.map((item, index) => ({ item, index }))
    .sort((a, b) => Number(pinned(b.item)) - Number(pinned(a.item))
      || (pinned(a.item) ? 0 : (rank.get(idOf(a.item)) ?? ids.length) - (rank.get(idOf(b.item)) ?? ids.length))
      || a.index - b.index)
    .map(({ item }) => item);
}

function scrollParent(element) {
  for (let node = element?.parentElement; node; node = node.parentElement) {
    const { overflowY } = window.getComputedStyle(node);
    if (/(auto|scroll)/.test(overflowY) && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

export function useTileDrag({ enabled, canDrag, canDropOn, onDrop }) {
  const [draggingId, setDraggingId] = useState(null);
  const [overId, setOverId] = useState(null);
  const [grid, setGrid] = useState(null);
  const gesture = useRef(null);
  const swallowClick = useRef(false);
  const latest = useRef({});
  latest.current = { canDrag, canDropOn, onDrop };

  const finish = useCallback((commit) => {
    const g = gesture.current;
    if (!g) return;
    gesture.current = null;
    clearTimeout(g.timer);
    cancelAnimationFrame(g.frame);
    g.stop();
    setDraggingId(null);
    setOverId(null);
    if (!g.active) return;
    // The click that follows a drag must not open the device.
    swallowClick.current = true;
    setTimeout(() => { swallowClick.current = false; }, 0);
    if (commit && g.over) latest.current.onDrop(g.id, g.over);
  }, []);

  useEffect(() => () => finish(false), [finish]);
  useEffect(() => { if (!enabled) finish(false); }, [enabled, finish]);

  // While a tile is held the page must not scroll under the finger. The listener is attached before any
  // touch starts, which is what lets preventDefault take effect.
  useEffect(() => {
    if (!grid || !enabled) return undefined;
    const hold = (event) => { if (gesture.current?.active) event.preventDefault(); };
    grid.addEventListener("touchmove", hold, { passive: false });
    return () => grid.removeEventListener("touchmove", hold);
  }, [grid, enabled]);

  const locate = (g) => {
    const target = document.elementFromPoint?.(g.x, g.y)?.closest("[data-tile-id]");
    const id = target && grid?.contains(target) ? target.getAttribute("data-tile-id") : null;
    const next = id && id !== g.id && latest.current.canDropOn(id) ? id : null;
    g.over = next;
    setOverId(next);
  };

  const autoScroll = (g) => {
    if (gesture.current !== g) return;
    const box = g.scroller?.getBoundingClientRect() || { top: 0, bottom: window.innerHeight };
    const step = g.y < box.top + EDGE_PX ? -SCROLL_STEP : g.y > box.bottom - EDGE_PX ? SCROLL_STEP : 0;
    if (step && g.moved) {
      (g.scroller || window).scrollBy?.(0, step);
      locate(g);
    }
    g.frame = requestAnimationFrame(() => autoScroll(g));
  };

  const start = (g) => {
    g.active = true;
    setDraggingId(g.id);
    g.frame = requestAnimationFrame(() => autoScroll(g));
  };

  const onPointerDown = (id) => (event) => {
    if (gesture.current || event.button > 0 || !latest.current.canDrag(id)) return;
    const g = {
      id, pointerId: event.pointerId, touch: event.pointerType === "touch" || event.pointerType === "pen",
      startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
      active: false, moved: false, over: null, scroller: scrollParent(event.currentTarget),
    };
    const move = (e) => {
      if (e.pointerId !== g.pointerId) return;
      g.x = e.clientX;
      g.y = e.clientY;
      const distance = Math.hypot(g.x - g.startX, g.y - g.startY);
      if (!g.active) {
        if (g.touch) { if (distance > HOLD_SLOP_PX) finish(false); return; } // a swipe: leave it to scrolling
        if (distance <= MOUSE_START_PX) return;
        start(g);
      }
      if (distance > HOLD_SLOP_PX) g.moved = true;
      e.preventDefault();
      locate(g);
    };
    const up = (e) => { if (e.pointerId === g.pointerId) finish(true); };
    const cancel = (e) => { if (e.pointerId === g.pointerId) finish(false); };
    const key = (e) => { if (e.key === "Escape") finish(false); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    g.stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
    };
    if (g.touch) g.timer = setTimeout(() => start(g), HOLD_MS);
    gesture.current = g;
  };

  const tileProps = (id) => (!enabled ? { tileId: id } : {
    tileId: id,
    onPointerDown: onPointerDown(id),
    onClickCapture: (event) => {
      if (!swallowClick.current) return;
      swallowClick.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
    onContextMenu: (event) => { if (gesture.current?.touch) event.preventDefault(); },
    dragging: draggingId === id,
    isOver: overId === id,
  });

  return { gridRef: setGrid, tileProps, draggingId };
}
