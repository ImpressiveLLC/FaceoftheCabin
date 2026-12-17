import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

// Real origin storage and Web Locks, entirely synthetic pages and credentials.
test("W-247 S1: same-revision writers in two tabs have exactly one winner", async ({ context, page }) => {
  const source = readFileSync(new URL("../src/sharedSession.js", import.meta.url), "utf8");
  await context.route("**/*", route => route.fulfill(route.request().url().endsWith("/session.js")
    ? { contentType: "text/javascript", body: source }
    : { contentType: "text/html", body: "<!doctype html>" }));
  const tabs = [page, await context.newPage()];
  await Promise.all(tabs.map(async tab => {
    await tab.goto("https://session.example.test/");
    await tab.evaluate(async () => {
      const { openSharedSession, sessionKey } = await import("/session.js");
      window.store = openSharedSession();
      window.lockName = sessionKey;
    });
  }));
  // Hold the actual origin lock until both requests are queued.
  await page.evaluate(() => new Promise(ready => {
    navigator.locks.request(window.lockName, () => new Promise(release => {
      window.release = release;
      ready(true);
    }));
  }));
  await Promise.all(tabs.map((tab, i) => tab.evaluate(token => {
    window.result = window.store.replace({ token, email: token + "@example.test", expiresAt: Date.now() + 60000 });
  }, i ? "B" : "A")));
  await expect.poll(() => page.evaluate(async () => (await navigator.locks.query()).pending.length)).toBe(2);
  await page.evaluate(() => window.release());
  const results = await Promise.all(tabs.map(tab => tab.evaluate(() => window.result)));
  expect(results.filter(Boolean)).toHaveLength(1);
  const token = results[0] ? "A" : "B";
  for (const tab of tabs) {
    const saved = await tab.evaluate(async () => (await import("/session.js")).openSharedSession().session);
    expect(saved).toMatchObject({ token, email: token + "@example.test" });
  }
});

function orders(a, b) {
  if (!a || !b) return ["A".repeat(a) + "B".repeat(b)];
  return [...orders(a - 1, b).map(s => "A" + s), ...orders(a, b - 1).map(s => "B" + s)];
}

for (const immediate of [false, true]) test("HTTP without locks: 20 schedules, " + (immediate ? "one shared map" : "real browser storage"), async ({ context, page }) => {
  const source = readFileSync(new URL("../src/sharedSession.js", import.meta.url), "utf8");
  // Pause each synchronous storage operation via an intercepted, synchronous
  // request. No requests leave the browser. The production module is unmodified.
  const waiting = {};
  let visible = null;
  await context.route("**/*", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith("/step/")) return waiting[path.at(-1)](route);
    return route.fulfill(path === "/session.js" ? { contentType: "text/javascript", body: source }
      : { contentType: "text/html", body: "<!doctype html>" });
  });
  const tabs = { A: page, B: await context.newPage() };
  for (const tab of Object.values(tabs)) {
    await tab.goto("http://session.example.test/");
    expect(await tab.evaluate(() => Boolean(navigator.locks))).toBe(false);
    await tab.evaluate(async () => { window.api = await import("/session.js"); });
  }
  const schedule = orders(3, 3);
  expect(schedule).toHaveLength(20);
  let bothReportedSuccess = 0;
  for (const order of schedule) {
    visible = null;
    await page.evaluate(() => localStorage.clear());
    const steps = {}, finished = {}, results = {};
    const ready = who => { steps[who] = new Promise(done => { waiting[who] = done; }); };
    for (const [who, tab] of Object.entries(tabs)) {
      ready(who);
      finished[who] = tab.evaluate(async ({token, immediate}) => {
        const store = window.store = window.api.openSharedSession();
        const proto = Storage.prototype;
        const { getItem, setItem } = proto;
        const events = [];
        function pause(value) {
          const req = new XMLHttpRequest();
          req.open("POST", "/step/" + token, false);
          req.send(value);
          return req.responseText || null;
        }
        proto.getItem = function(key) {
          if (key !== window.api.sessionKey) return getItem.call(this, key);
          const observed = pause();
          const value = immediate ? observed : getItem.call(this, key);
          if (key === window.api.sessionKey) events.push(JSON.parse(value));
          return value;
        };
        proto.setItem = function(key, value) {
          if (key !== window.api.sessionKey) throw new Error("Unexpected second key");
          pause(value);
          setItem.call(this, key, value);
          events.push(JSON.parse(value));
        };
        try {
          const ok = await store.replace({ token, email: token + "@example.test", expiresAt: 4102444800000 });
          return { ok, events };
        } finally { Object.assign(proto, { getItem, setItem }); }
      }, { token: who, immediate }).then(result => { results[who] = result; waiting[who](null); });
      await steps[who];
    }
    for (const who of order) {
      if (results[who]) continue;
      const route = await steps[who];
      ready(who);
      const write = route.request().postData();
      if (write) visible = write;
      await route.fulfill({ body: visible || "" });
      await steps[who];
    }
    await Promise.all(Object.values(finished));
    for (const [who, { ok, events }] of Object.entries(results)) {
      for (const event of events.filter(Boolean)) {
        expect(event.rev, order).toBe(1);
        expect(event.cabin.email, order).toBe(event.cabin.token + "@example.test");
      }
      const [before, written, readback] = events;
      if (before) expect(events, order).toHaveLength(1);
      else expect(written.cabin.token, order).toBe(who);
      expect(ok, order).toBe(!before && written.nonce === readback.nonce);
    }
    const winner = await page.evaluate(() => JSON.parse(localStorage.getItem(window.api.sessionKey)));
    expect(winner, order).toEqual(results[winner.cabin.token].events[1]);
    expect(results.A.ok || results.B.ok).toBe(true);
    if (results.A.ok && results.B.ok) bothReportedSuccess += 1;
    if (immediate) {
      if (order === "ABABAB") expect(results.A.ok).toBe(false);
      if (order === "ABAABB") expect(results.A.ok && results.B.ok).toBe(true);
    }
    // Real renderers can both read their own cached write before a task boundary.
    // After convergence the loser must refuse a stale clear.
    const loser = tabs[winner.cabin.token === "A" ? "B" : "A"];
    await expect.poll(() => loser.evaluate(() => JSON.parse(localStorage.getItem(window.api.sessionKey)))).toEqual(winner);
    expect(await loser.evaluate(() => window.store.replace(null)), order).toBe(false);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem(window.api.sessionKey)))).toEqual(winner);
  }
  console.log("Both writers reported success in " + bothReportedSuccess + " of " + schedule.length + " schedules");
});
