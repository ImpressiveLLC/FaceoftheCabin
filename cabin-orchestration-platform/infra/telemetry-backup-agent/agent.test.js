"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, TOPICS, START, DAY, BROKER, OUT } = require("./agent-harness.cjs");

// Characterization only. Assertions about gaps describe the baseline, not desired policy.
// Revisit the affected assertions when subscription and write evidence is implemented.
const prefix = "[telemetry-backup-agent] ";
const completed = a => a.logs.filter(line => line === prefix + "subscription callback completed").length;

test("startup creates the existing directory, prunes and requests exactly one connection", () => {
  const a = boot();
  assert.deepEqual(a.dirs, [[OUT, true]]);
  assert.deepEqual(a.listings, [OUT]);
  assert.equal(a.connections.length, 1);
  const { clientId, ...options } = a.connections[0];
  assert.match(clientId, /^telemetry-backup-agent-[a-z0-9]{8}$/);
  assert.deepEqual(options, { url: BROKER, reconnectPeriod: 5000 });
  assert.equal(a.subscriptions.length, 0);
  assert.deepEqual(a.timers.map(t => t.period), [DAY]);
});

test("connect requests all four filters at QoS zero before the callback", () => {
  const a = boot();
  a.client.emit("connect");
  assert.equal(a.subscriptions.length, 1);
  assert.deepEqual(a.subscriptions[0].topics, TOPICS);
  assert.equal(a.subscriptions[0].qos, 0);
  assert.equal(completed(a), 0);
  a.grant();
  assert.equal(completed(a), 1);
});

test("a callback error logs failure, without retrying the subscription itself", () => {
  const a = boot();
  a.client.emit("connect");
  a.grant(0, [], new Error("fixture refusal"));
  assert.equal(completed(a), 0);
  assert.equal(a.errors.length, 1);
  a.advance(60_000);
  assert.equal(a.subscriptions.length, 1);
});

for (const [name, grants] of [
  ["empty", []],
  ["partial", [{ topic: TOPICS[0], qos: 0 }]],
  ["denied", TOPICS.map((topic, i) => ({ topic, qos: i === 2 ? 128 : 0 }))],
]) {
  test("baseline takes the same callback branch for " + name + " grant list with no callback error", () => {
    const a = boot();
    a.client.emit("connect");
    a.grant(0, grants);
    assert.equal(completed(a), 1);
  });
}

test("close and reconnect only log until another connect, stale callback is still accepted", () => {
  const a = boot();
  a.client.emit("connect");
  a.client.emit("close");
  a.client.emit("reconnect");
  assert.equal(a.subscriptions.length, 1);
  a.client.emit("connect");
  assert.equal(a.subscriptions.length, 2);
  a.grant(0);
  assert.equal(completed(a), 1);
  a.grant(1);
  assert.equal(completed(a), 2);
  assert.equal(a.connections.length, 1);
  assert.equal(a.client.listenerCount("message"), 1);
});

test("confirmed quiet and disconnected hours leave no fresh files", () => {
  const a = boot();
  a.client.emit("connect");
  a.grant();
  a.advance(3_600_000);
  assert.equal(a.files.size, 0);
  a.client.emit("close");
  a.advance(3_600_000);
  assert.equal(a.files.size, 0);
  assert.equal(a.streams.length, 0);
});

test("messages can arrive before the grant and append JSON and text in the existing format", () => {
  const a = boot();
  a.client.emit("connect");
  a.message('{"n":1}');
  a.grant();
  a.advance(25);
  a.message("ON", "home/synthetic");
  assert.equal(a.streams.length, 1);
  const s = a.streams[0];
  assert.equal(s.file, OUT + "/mqtt-raw-2026-06-01.jsonl");
  assert.equal(s.flags, "a");
  assert.deepEqual(s.writes.map(w => JSON.parse(w.line)), [
    { receivedAt: "2026-06-01T00:00:00.000Z", topic: "cabin/synthetic", payload: { n: 1 } },
    { receivedAt: "2026-06-01T00:00:00.025Z", topic: "home/synthetic", payload: "ON" },
  ]);
  assert.ok(s.writes.every(w => w.line.endsWith("\n") && w.line.split("\n").length === 2));
});

test("backpressure does not stop further writes and completion has no agent callback", () => {
  const a = boot();
  a.controls.backpressure = true;
  a.message();
  a.message();
  const s = a.streams[0];
  assert.equal(s.writes.length, 2);
  assert.equal(s.listenerCount("drain"), 0);
  assert.equal(s.writes[0].done, undefined);
  s.complete(0);
  assert.equal(s.writes[1].pending, true);
  assert.equal(a.errors.length, 0);
});

test("synchronous write error is caught and logs only its category", () => {
  const a = boot();
  a.controls.error = new Error("fixture-failure");
  a.message("synthetic-body");
  assert.equal(a.streams[0].writes.length, 0);
  assert.equal(a.errors.length, 1);
  assert.ok(a.errors[0] === prefix + "append failed");
  assert.ok(!a.errors[0].includes("synthetic-body"));
});

test("asynchronous stream failure is unhandled by the agent", () => {
  const a = boot();
  a.message();
  const s = a.streams[0];
  assert.equal(s.listenerCount("error"), 0);
  assert.throws(() => s.complete(0, new Error("fixture-async")), /fixture-async/);
  assert.equal(a.errors.length, 0);
});

test("UTC rotation waits for the next message and does not await prior completion", () => {
  const a = boot({ now: START + DAY - 1 });
  a.message();
  a.advance(1);
  assert.equal(a.streams.length, 1);
  a.message();
  assert.equal(a.streams[0].ended, true);
  assert.equal(a.streams[0].writes[0].pending, true);
  assert.equal(a.streams[1].file, OUT + "/mqtt-raw-2026-06-02.jsonl");
  a.streams[1].complete(0);
  a.streams[0].complete(0);
  assert.equal(a.streams.length, 2);
});

test("retention is strictly before the 30-day UTC cutoff and ignores unrelated names", () => {
  const a = boot({ names: ["mqtt-raw-2026-05-01.jsonl", "mqtt-raw-2026-05-02.jsonl",
    "mqtt-raw-2026-05-03.jsonl", "unrelated.jsonl", ".synthetic-status.json"] });
  assert.deepEqual(a.removed, [OUT + "/mqtt-raw-2026-05-01.jsonl"]);
  a.advance(DAY);
  assert.deepEqual([...a.files], ["mqtt-raw-2026-05-03.jsonl", "unrelated.jsonl", ".synthetic-status.json"]);
  assert.equal(a.listings.length, 2);
});

test("reboot has no subscription until connect and reopens the same UTC file in append mode", () => {
  const a = boot();
  a.client.emit("connect");
  a.grant();
  a.message();
  a.streams[0].complete(0);
  const b = boot({ now: START + 1_000, names: [...a.files] });
  assert.equal(b.subscriptions.length, 0);
  assert.equal(b.streams.length, 0);
  assert.equal(completed(b), 0);
  b.client.emit("connect");
  b.grant();
  b.message();
  assert.equal(b.streams[0].file, a.streams[0].file);
  assert.equal(b.streams[0].flags, "a");
});

test("SIGTERM requests end and exits immediately with a pending write", () => {
  const a = boot();
  a.message();
  a.proc.emit("SIGTERM");
  assert.equal(a.streams[0].ended, true);
  assert.equal(a.streams[0].writes[0].pending, true);
  assert.deepEqual(a.exits, [0]);
});

test("client error is logged without creating another connection or stopping capture", () => {
  const a = boot();
  a.client.emit("connect");
  a.grant();
  a.client.emit("error", new Error("fixture-client-error"));
  assert.equal(a.errors.length, 1);
  assert.ok(a.errors[0] === prefix + "mqtt error");
  assert.equal(a.connections.length, 1);
  assert.equal(a.subscriptions.length, 1);
  assert.deepEqual(a.exits, []);
  a.message();
  assert.equal(a.streams[0].writes.length, 1);
});

test("a second boot reads filenames for pruning only and starts with no confirmation", () => {
  const a = boot({ names: ["mqtt-raw-2026-06-01.jsonl", ".synthetic-status.json"] });
  a.advance(3_600_000);
  assert.equal(a.listings.length, 1);
  assert.equal(a.files.size, 2);
  assert.deepEqual(a.logs, []);
  assert.deepEqual(a.subscriptions, []);
  assert.deepEqual(a.streams, []);
});

// Exact categories make unanticipated diagnostic text fail without echoing it in TAP.
function expectDiagnostics(a, logs, errors) {
  for (const [actual, expected] of [[a.logs, logs], [a.errors, errors]]) {
    assert.equal(actual.length, expected.length);
    expected.forEach((category, i) => {
      assert.ok(actual[i] === prefix + category, "expected fixed diagnostic: " + category);
    });
  }
}

const syntheticEnv = { MQTT_URL: "mqtt://fixture.invalid/url-marker?key=secret-marker", OUT_DIR: "/path-marker" };

function syntheticFailure() {
  const error = new Error("error-marker\nbody-marker " + "x".repeat(4096));
  error.stack = "stack-marker";
  error.code = "code-marker";
  return error;
}

test("connection, subscription, rotation and pruning log only fixed categories", () => {
  const a = boot({ env: syntheticEnv, names: ["mqtt-raw-2026-04-01.jsonl"] });
  a.client.emit("connect");
  a.grant();
  a.message("body-marker", "home/topic-marker");
  a.advance(DAY);
  a.message();
  a.client.emit("close");
  a.client.emit("reconnect");
  expectDiagnostics(a, [
    "retention file removed", "connected", "subscription callback completed",
    "opening daily stream", "opening daily stream", "connection closed", "reconnecting...",
  ], []);
  assert.equal(a.connections[0].url, syntheticEnv.MQTT_URL);
  assert.equal(a.streams[0].file, syntheticEnv.OUT_DIR + "/mqtt-raw-2026-06-01.jsonl");
  const row = JSON.parse(a.streams[0].writes[0].line);
  assert.equal(row.topic, "home/topic-marker");
  assert.equal(row.payload, "body-marker");
});

test("broker, subscription and append errors cannot contribute diagnostic text", () => {
  const a = boot({ env: syntheticEnv });
  a.client.emit("connect");
  a.grant(0, [], syntheticFailure());
  a.client.emit("error", syntheticFailure());
  a.controls.error = syntheticFailure();
  a.message("body-marker", "home/topic-marker");
  expectDiagnostics(a, ["connected", "opening daily stream"],
    ["subscription failed", "mqtt error", "append failed"]);
});

test("listing failure omits the output directory and exception details", () => {
  const a = boot({ env: syntheticEnv });
  // The harness lists this per-boot Set by spreading it in readdirSync.
  a.files[Symbol.iterator] = () => { throw syntheticFailure(); };
  a.advance(DAY);
  expectDiagnostics(a, [], ["retention listing failed"]);
  assert.equal(a.listings.length, 2);
});

test("prune failure omits the filename and exception details, next scheduled prune still runs", () => {
  const name = "mqtt-raw-2026-05-02.jsonl";
  const a = boot({ env: syntheticEnv, names: [name] });
  // Fail the first deletion in the in-memory filesystem only.
  a.files.delete = () => { throw syntheticFailure(); };
  a.advance(DAY);
  expectDiagnostics(a, [], ["retention removal failed"]);
  assert.ok(a.files.has(name));
  delete a.files.delete;
  a.advance(DAY);
  assert.ok(!a.files.has(name));
  const attempted = syntheticEnv.OUT_DIR + "/" + name;
  assert.deepEqual(a.removed, [attempted, attempted]);
  expectDiagnostics(a, ["retention file removed"], ["retention removal failed"]);
});
