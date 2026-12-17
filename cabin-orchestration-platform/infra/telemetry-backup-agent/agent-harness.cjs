"use strict";

// Exercise the unmodified entry point. Only the source file is read from disk.
// This is fixture isolation for trusted repository code, not a security sandbox.
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const path = require("node:path").posix;
const vm = require("node:vm");

const source = readFileSync(require("node:path").join(__dirname, "agent.js"), "utf8");
const agent = new vm.Script(source, { filename: "agent.js" });
const DAY = 86_400_000;
const START = Date.parse("2026-06-01T00:00:00Z");
const TOPICS = ["cabin/#", "home/#", "zigbee2mqtt/#", "home_z2m/#"];
const BROKER = "mqtt://fixture.invalid:1883";
const OUT = "/fixture";

function boot({ now = START, names = [], env = {} } = {}) {
  const client = new EventEmitter();
  const proc = new EventEmitter();
  const logs = [], errors = [], timers = [], connections = [], subscriptions = [];
  const streams = [], removed = [], dirs = [], exits = [], listings = [];
  const files = new Set(names);
  const controls = { backpressure: false, error: null };

  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }

  function advance(ms) {
    const end = now + ms;
    while (timers.length) {
      const next = timers.reduce((a, b) => a.due <= b.due ? a : b);
      if (next.due > end) break;
      now = next.due;
      next.due += next.period;
      next.fn();
    }
    now = end;
  }

  class ControlledStream extends EventEmitter {
    constructor(file, options) {
      super();
      this.file = file;
      this.flags = options.flags;
      this.writes = [];
      this.ended = false;
    }
    write(line, encoding, callback) {
      if (controls.error) throw controls.error;
      const done = typeof encoding === "function" ? encoding : callback;
      this.writes.push({ line, done, pending: true });
      return !controls.backpressure;
    }
    complete(index, error) {
      const write = this.writes[index];
      if (!write.pending) throw new Error("already completed");
      write.pending = false;
      if (write.done) write.done(error);
      if (error) this.emit("error", error);
    }
    end() { this.ended = true; }
  }

  const fs = {
    mkdirSync(dir, opts) { dirs.push([dir, opts.recursive]); },
    readdirSync(dir) { listings.push(dir); return [...files]; },
    unlinkSync(file) { removed.push(file); files.delete(path.basename(file)); },
    createWriteStream(file, opts) {
      const stream = new ControlledStream(file, opts);
      streams.push(stream);
      files.add(path.basename(file));
      return stream;
    },
  };
  client.subscribe = (topics, opts, callback) => {
    subscriptions.push({ topics: [...topics], qos: opts.qos, callback });
  };
  const mqtt = {
    connect(url, opts) {
      connections.push({ url, ...opts });
      return client;
    },
  };
  proc.env = { MQTT_URL: BROKER, OUT_DIR: OUT, ...env };
  proc.exit = code => exits.push(code);
  agent.runInNewContext({
    require(name) {
      if (name === "fs") return fs;
      if (name === "path") return path;
      if (name === "mqtt") return mqtt;
      throw new Error("Unapproved fixture import");
    },
    Date: FakeDate,
    Math: Object.assign(Object.create(Math), { random: () => 0.123456789 }),
    process: proc,
    setInterval(fn, period) {
      if (!Number.isSafeInteger(period) || period <= 0) throw new Error("invalid timer");
      timers.push({ fn, period, due: now + period });
    },
    console: {
      log: (...args) => logs.push(args.join(" ")),
      error: (...args) => errors.push(args.join(" ")),
    },
  }, { timeout: 2000 });

  function grant(index = 0, grants = TOPICS.map(topic => ({ topic, qos: 0 })), err = null) {
    subscriptions[index].callback(err, grants);
  }
  function message(body = "sample", topic = "cabin/synthetic") {
    client.emit("message", topic, Buffer.from(body));
  }
  return { client, proc, grant, message, advance, controls, streams, subscriptions, connections,
    logs, errors, timers, exits, files, removed, listings, dirs };
}

module.exports = { boot, TOPICS, START, DAY, BROKER, OUT };
