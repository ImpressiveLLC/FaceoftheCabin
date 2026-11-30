// Who the Node-RED Google sign-in admits. Invented accounts; the passport module is a stub.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const SOURCE = path.join(__dirname, "..", "roles", "nodered_google_auth", "files", "google-auth.js");
const CONFIG = {
  clientID: "synthetic-client-id",
  clientSecret: "synthetic-client-secret",
  callbackURL: "https://hub.example.test/auth/strategy/callback",
  adminEmails: "Owner@example.test, family@example.test",
};

function load(config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nodered-auth-"));
  const stub = path.join(dir, "node_modules", "passport-google-oauth20");
  fs.mkdirSync(stub, { recursive: true });
  fs.writeFileSync(path.join(stub, "index.js"), "exports.Strategy = function Strategy() {};\n");
  fs.copyFileSync(SOURCE, path.join(dir, "google-auth.js"));
  fs.writeFileSync(path.join(dir, "google-auth.json"), JSON.stringify(config));
  return require(path.join(dir, "google-auth.js"));
}

const signIn = (auth, profile) => {
  let result;
  auth.strategy.options.verify("access", "refresh", profile, (error, user) => { result = user; });
  return result;
};
const profile = (value, verified = true) => ({ emails: [{ value, verified }] });

// settings.js as the playbook leaves it: the host's own settings, then the marked block.
const BLOCK = path.join(__dirname, "..", "roles", "nodered_google_auth", "files", "settings-block.js");
const EARLIER = { type: "credentials", users: [{ username: "earlier", password: "synthetic-hash", permissions: "*" }] };

function startSettings({ earlier = EARLIER, config = CONFIG, module: source = true, passport = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nodered-settings-"));
  if (passport) {
    const stub = path.join(dir, "node_modules", "passport-google-oauth20");
    fs.mkdirSync(stub, { recursive: true });
    fs.writeFileSync(path.join(stub, "index.js"), "exports.Strategy = function Strategy() {};\n");
  }
  if (source) fs.copyFileSync(SOURCE, path.join(dir, "google-auth.js"));
  if (config) fs.writeFileSync(path.join(dir, "google-auth.json"), typeof config === "string" ? config : JSON.stringify(config));
  const base = `module.exports = ${JSON.stringify({ uiPort: 1880, ...(earlier ? { adminAuth: earlier } : {}) })};\n`;
  fs.writeFileSync(path.join(dir, "settings.js"), base + fs.readFileSync(BLOCK, "utf8"));
  const logged = [];
  const original = console.error;
  console.error = (line) => logged.push(line);
  try {
    return { settings: require(path.join(dir, "settings.js")), logged };
  } finally {
    console.error = original;
  }
}

test("settings.js switches to Google sign-in when everything is in place", () => {
  const { settings, logged } = startSettings();
  assert.strictEqual(settings.adminAuth.type, "strategy");
  assert.deepStrictEqual(logged, []);
});

for (const [name, broken] of [
  ["the settings file is gone", { config: null }],
  ["the settings file is not JSON", { config: "{ half" }],
  ["the settings file lost the secret", { config: { ...CONFIG, clientSecret: "" } }],
  ["the sign-in module is gone", { module: false }],
  ["the passport package is gone", { passport: false }],
]) {
  test(`Node-RED still starts with the earlier sign-in when ${name}`, () => {
    const { settings, logged } = startSettings(broken);
    assert.deepStrictEqual(settings.adminAuth, EARLIER);
    assert.strictEqual(settings.uiPort, 1880);
    assert.match(logged[0], /Google sign-in is unavailable/);
  });
}

test("with no earlier sign-in, a broken one admits nobody", () => {
  const { settings } = startSettings({ earlier: null, config: null });
  assert.deepStrictEqual(settings.adminAuth, { type: "credentials", users: [] });
});

test("uses the strategy type with the callback and scopes Node-RED needs", () => {
  const auth = load(CONFIG);
  assert.strictEqual(auth.type, "strategy");
  assert.strictEqual(auth.strategy.options.callbackURL, CONFIG.callbackURL);
  assert.deepStrictEqual(auth.strategy.options.scope, ["email", "profile"]);
});

test("gives full permission to the listed accounts only", () => {
  assert.deepStrictEqual(load(CONFIG).users, [
    { username: "owner@example.test", permissions: "*" },
    { username: "family@example.test", permissions: "*" },
  ]);
});

test("admits a listed, verified account whatever its capitals", () => {
  assert.deepStrictEqual(signIn(load(CONFIG), profile("OWNER@example.test")), { username: "owner@example.test" });
  assert.deepStrictEqual(signIn(load(CONFIG), profile("family@example.test", "true")), { username: "family@example.test" });
});

for (const [name, who] of [
  ["a stranger", profile("stranger@example.test")],
  ["a look-alike address", profile("owner@example.test.evil.test")],
  ["an unverified listed address", profile("owner@example.test", false)],
  ["a listed address with no verification claim", { emails: [{ value: "owner@example.test" }] }],
  ["a profile with no address", {}],
  ["no profile", undefined],
]) {
  test(`refuses ${name}`, () => assert.strictEqual(signIn(load(CONFIG), who), false));
}

for (const key of Object.keys(CONFIG)) {
  test(`will not load without ${key}`, () => {
    assert.throws(() => load({ ...CONFIG, [key]: "" }), /google-auth.json needs/);
  });
}

test("will not load when the admin list is only separators", () => {
  assert.throws(() => load({ ...CONFIG, adminEmails: " , " }), /google-auth.json needs/);
});
