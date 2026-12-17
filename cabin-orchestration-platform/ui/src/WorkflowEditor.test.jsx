// Characterization of the workflow create form and the execution history it sits beside (W-245).
// Records what the code does today so a later extraction out of App.jsx cannot change it silently.
// Synthetic vocabulary, devices and fetch only: no live calls, no credentials.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { WorkflowRulesCard } from "./App.jsx";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const triggers = [
  { id: "t_leak", label: "Water leak detected", supported: true, appliesToDeviceType: "LEAK_SENSOR" },
  { id: "t_mold", label: "Mold risk detected", supported: true, appliesToField: "humidity" },
  { id: "t_soon", label: "Smoke cleared", supported: false },
];
const actions = [
  { id: "a_notify", label: "Send a notification", supported: true, needsTarget: false },
  { id: "a_switch", label: "Turn a switch off", supported: true, needsTarget: true, requiresCapability: "switch" },
  { id: "a_main_off", label: "Close the main valve", supported: true, needsTarget: true, targetDeviceId: "valve-main" },
  { id: "a_reopen", label: "Reopen the main valve", supported: true, needsTarget: true, targetDeviceId: "valve-main", privileged: true },
  { id: "a_later", label: "Lock the door", supported: false },
];
const devices = [
  { deviceId: "leak-1", name: "Mech room leak", type: "LEAK_SENSOR", attributes: { reportsFields: ["water_leak"] } },
  { deviceId: "temp-1", name: "Loft temperature", type: "TEMPERATURE_SENSOR", attributes: { reportsFields: ["temperature", "humidity"] } },
  { deviceId: "hum-1", name: "Basement humidity", type: "HUMIDITY_SENSOR", attributes: { reportsFields: ["humidity"] } },
  { deviceId: "plug-1", name: "Dehumidifier plug", type: "SWITCH", attributes: { capabilities: ["switch"] } },
  { deviceId: "valve-main", name: "Main water valve", type: "VALVE", attributes: { capabilities: ["valve"] } },
  { deviceId: "untyped-1", name: "Untyped thing" },
];

function json(body, status = 200) {
  return Promise.resolve({ ok: status < 400, status, json: async () => body });
}

// Reads are answered by URL. `posted` collects every create request the form makes.
function setup({ signedIn = true, vocab = { triggers, actions }, post = () => json({}), list = devices } = {}) {
  const calls = [];
  const posted = [];
  vi.stubGlobal("fetch", vi.fn((url) => {
    calls.push(String(url));
    if (url.endsWith("/vocabulary/triggers")) return vocab === "fail" ? Promise.reject(new Error("down")) : json(vocab.triggers);
    if (url.endsWith("/vocabulary/actions")) return vocab === "fail" ? Promise.reject(new Error("down")) : json(vocab.actions);
    return json([]);
  }));
  const authedFetch = vi.fn((url, init) => {
    if (init?.method === "POST" && String(url).endsWith("/api/rules/workflows")) {
      posted.push({ url: String(url), body: JSON.parse(init.body) });
      return post();
    }
    return json([]);
  });
  const auth = { signedIn, authedFetch, signIn: vi.fn() };
  const onChanged = vi.fn();
  const view = render(<WorkflowRulesCard workflows={[]} auth={auth} devices={list} onChanged={onChanged} />);
  return { auth, authedFetch, posted, calls, onChanged, view };
}

async function openForm(ctx) {
  fireEvent.click(screen.getByRole("button", { name: "+ New Workflow" }));
  await screen.findByRole("button", { name: "Save draft" });
  return ctx;
}
const field = label => screen.getByLabelText(label, { exact: false });
const nameInput = () => screen.getByPlaceholderText("e.g. Leak shutoff — mech room");
const optionLabels = select => within(select).getAllByRole("option").map(o => o.textContent);
const actionSelects = () => document.querySelectorAll(".workflow-action-row > select:first-child");
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

describe("workflow create form: entry and defaults", () => {
  it("offers sign-in instead of the form when signed out", () => {
    const { auth } = setup({ signedIn: false });
    expect(screen.queryByRole("button", { name: "+ New Workflow" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
    expect(auth.signIn).toHaveBeenCalledTimes(1);
  });

  it("shows a loading note, then seeds the first supported trigger and action", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "+ New Workflow" }));
    expect(screen.getByText(/Loading available triggers and actions/)).toBeTruthy();
    await screen.findByRole("button", { name: "Save draft" });
    expect(field("Specifically").value).toBe("t_leak");
    expect(actionSelects()[0].value).toBe("a_notify");
    expect(field("When").value).toBe("DEVICE_EVENT");
    expect(field("After it fires").value).toBe("AUTO_ON_CLEAR");
    expect(field("Location").value).toBe("cabin");
  });

  it("lists unsupported triggers and actions as disabled, not hidden", async () => {
    await openForm(setup());
    const trigger = optionLabels(field("Specifically"));
    expect(trigger).toContain("Smoke cleared — not available yet");
    expect(within(field("Specifically")).getByRole("option", { name: /Smoke cleared/ }).disabled).toBe(true);
    expect(within(actionSelects()[0]).getByRole("option", { name: /Lock the door/ }).disabled).toBe(true);
  });

  it("renders an empty form, not an error, when the vocabulary cannot be read", async () => {
    setup({ vocab: "fail" });
    fireEvent.click(screen.getByRole("button", { name: "+ New Workflow" }));
    await screen.findByRole("button", { name: "Save draft" });
    expect(field("Specifically").options).toHaveLength(0);
    expect(actionSelects()[0].value).toBe("");
  });

  it("Cancel closes the form without a request", async () => {
    const ctx = await openForm(setup());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "+ New Workflow" })).toBeTruthy();
    expect(ctx.posted).toHaveLength(0);
  });
});

describe("workflow create form: saving", () => {
  it("does nothing for a blank name", async () => {
    const ctx = await openForm(setup());
    fireEvent.change(nameInput(), { target: { value: "   " } });
    fireEvent.submit(document.querySelector("form.workflow-create-form"));
    expect(ctx.posted).toHaveLength(0);
  });

  it("saves a disabled draft with the chosen trigger, scope and action", async () => {
    const ctx = await openForm(setup());
    fireEvent.change(nameInput(), { target: { value: "  Leak shutoff — mech room " } });
    fireEvent.change(field("On this device"), { target: { value: "leak-1" } });
    fireEvent.change(field("After it fires"), { target: { value: "MANUAL_ONLY" } });
    save();
    await waitFor(() => expect(ctx.posted).toHaveLength(1));
    const { url, body } = ctx.posted[0];
    expect(url).toMatch(/\/api\/rules\/workflows$/);
    expect(body.workflowId).toMatch(/^wf-leak-shutoff-mech-room-\d+$/);
    expect(body).toMatchObject({
      name: "Leak shutoff — mech room", location: "cabin", triggerKind: "DEVICE_EVENT", triggerDefinitionId: "t_leak",
      triggerDeviceId: "leak-1", enabled: false, resetMode: "MANUAL_ONLY", parentWorkflowId: null,
    });
    expect(body.actions).toEqual([{
      actionId: `${body.workflowId}-a0`, stepOrder: 0, actionDefinitionId: "a_notify", targetDeviceId: null, cooldownSeconds: null,
    }]);
    await waitFor(() => expect(ctx.onChanged).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "+ New Workflow" })).toBeTruthy();
  });

  it("sends no device scope for 'Any device' and turns a cooldown into a number", async () => {
    const ctx = await openForm(setup());
    fireEvent.change(nameInput(), { target: { value: "Cooldown" } });
    fireEvent.change(screen.getByPlaceholderText("No limit"), { target: { value: "30" } });
    save();
    await waitFor(() => expect(ctx.posted).toHaveLength(1));
    expect(ctx.posted[0].body.triggerDeviceId).toBeNull();
    expect(ctx.posted[0].body.actions[0].cooldownSeconds).toBe(30);
  });

  it("shows the server's message and keeps the form open when a save is refused", async () => {
    const ctx = await openForm(setup({ post: () => json({ error: "Rejected by the rules engine" }, 400) }));
    fireEvent.change(nameInput(), { target: { value: "Refused" } });
    save();
    expect(await screen.findByText("Not saved: Rejected by the rules engine")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save draft" }).disabled).toBe(false);
    expect(ctx.onChanged).not.toHaveBeenCalled();
  });

  it("falls back to the status code when the refusal has no body", async () => {
    const ctx = await openForm(setup({ post: () => Promise.resolve({ ok: false, status: 502, json: async () => { throw new Error("no body"); } }) }));
    fireEvent.change(nameInput(), { target: { value: "Gateway" } });
    save();
    expect(await screen.findByText("Not saved: HTTP 502")).toBeTruthy();
    expect(ctx.onChanged).not.toHaveBeenCalled();
  });

  it("treats a 200 that carries an error as a failed save", async () => {
    const ctx = await openForm(setup({ post: () => json({ error: "duplicate" }) }));
    fireEvent.change(nameInput(), { target: { value: "Dup" } });
    save();
    expect(await screen.findByText("Not saved: duplicate")).toBeTruthy();
    expect(ctx.onChanged).not.toHaveBeenCalled();
  });

  it("disables Save and says so while a request is pending", async () => {
    let finish;
    await openForm(setup({ post: () => new Promise(resolve => { finish = () => resolve({ ok: true, status: 200, json: async () => ({}) }); }) }));
    fireEvent.change(nameInput(), { target: { value: "Slow" } });
    save();
    const busy = await screen.findByRole("button", { name: "Saving…" });
    expect(busy.disabled).toBe(true);
    finish();
    await screen.findByRole("button", { name: "+ New Workflow" });
  });
});

describe("workflow create form: trigger kind", () => {
  it("a manual workflow hides trigger fields and saves without trigger or reset settings", async () => {
    const ctx = await openForm(setup());
    fireEvent.change(field("When"), { target: { value: "MANUAL" } });
    expect(screen.queryByLabelText("Specifically", { exact: false })).toBeNull();
    expect(screen.queryByLabelText("After it fires", { exact: false })).toBeNull();
    fireEvent.change(nameInput(), { target: { value: "Reopen valve" } });
    save();
    await waitFor(() => expect(ctx.posted).toHaveLength(1));
    expect(ctx.posted[0].body).toMatchObject({
      triggerKind: "MANUAL", triggerDefinitionId: null, triggerDeviceId: null, resetMode: "MANUAL_ONLY", enabled: false,
    });
  });

  it("privileged actions appear only for a manual workflow", async () => {
    await openForm(setup());
    expect(optionLabels(actionSelects()[0]).some(l => l.includes("Reopen the main valve"))).toBe(false);
    fireEvent.change(field("When"), { target: { value: "MANUAL" } });
    expect(optionLabels(actionSelects()[0]).some(l => l.includes("Reopen the main valve"))).toBe(true);
  });

  it("switching back to a device trigger replaces a privileged pick with the first supported action", async () => {
    await openForm(setup());
    fireEvent.change(field("When"), { target: { value: "MANUAL" } });
    fireEvent.change(actionSelects()[0], { target: { value: "a_reopen" } });
    expect(actionSelects()[0].value).toBe("a_reopen");
    fireEvent.change(field("When"), { target: { value: "DEVICE_EVENT" } });
    expect(actionSelects()[0].value).toBe("a_notify");
  });

  it("keeps a supported, non-privileged pick when switching kinds", async () => {
    await openForm(setup());
    fireEvent.change(actionSelects()[0], { target: { value: "a_switch" } });
    fireEvent.change(field("When"), { target: { value: "MANUAL" } });
    expect(actionSelects()[0].value).toBe("a_switch");
  });
});

describe("workflow create form: device pickers", () => {
  const triggerDeviceNames = () => optionLabels(field("On this device")).slice(1);

  it("scopes the trigger device list to the trigger's device type, keeping untyped devices", async () => {
    await openForm(setup());
    expect(triggerDeviceNames()).toEqual(["Mech room leak", "Untyped thing"]);
  });

  it("scopes by reported field before device type", async () => {
    await openForm(setup());
    fireEvent.change(field("Specifically"), { target: { value: "t_mold" } });
    expect(triggerDeviceNames()).toEqual(["Loft temperature", "Basement humidity"]);
  });

  it("a trigger naming both a field and a type scopes by the field only", async () => {
    const both = { id: "t_both", label: "Both", supported: true, appliesToField: "humidity", appliesToDeviceType: "LEAK_SENSOR" };
    await openForm(setup({ vocab: { triggers: [both], actions } }));
    // The leak sensor has the named type but does not report humidity; the other two report it under other types.
    expect(triggerDeviceNames()).toEqual(["Loft temperature", "Basement humidity"]);
  });

  it("offers every device when the trigger names neither a type nor a field", async () => {
    await openForm(setup({ vocab: { triggers: [{ id: "t_any", label: "Anything", supported: true }], actions } }));
    expect(triggerDeviceNames()).toHaveLength(devices.length);
  });

  it("says so when no registered device matches the trigger", async () => {
    const door = { id: "t_door", label: "Door opened", supported: true, appliesToDeviceType: "DOOR_SENSOR" };
    await openForm(setup({ vocab: { triggers: [door], actions }, list: devices.filter(d => d.type) }));
    expect(screen.getByText(/No matching devices registered yet/)).toBeTruthy();
  });

  it("a target-taking action lists only devices with the required capability and sends the pick", async () => {
    const ctx = await openForm(setup());
    fireEvent.change(actionSelects()[0], { target: { value: "a_switch" } });
    const picker = screen.getByDisplayValue("Choose a device…");
    expect(optionLabels(picker)).toEqual(["Choose a device…", "Dehumidifier plug"]);
    fireEvent.change(picker, { target: { value: "plug-1" } });
    fireEvent.change(nameInput(), { target: { value: "Switch off" } });
    save();
    await waitFor(() => expect(ctx.posted).toHaveLength(1));
    expect(ctx.posted[0].body.actions[0]).toMatchObject({ actionDefinitionId: "a_switch", targetDeviceId: "plug-1" });
  });

  it("sends no target when a target-taking action is left on 'Choose a device…'", async () => {
    const ctx = await openForm(setup());
    fireEvent.change(actionSelects()[0], { target: { value: "a_switch" } });
    fireEvent.change(nameInput(), { target: { value: "No target" } });
    save();
    await waitFor(() => expect(ctx.posted).toHaveLength(1));
    expect(ctx.posted[0].body.actions[0].targetDeviceId).toBeNull();
  });

  it("an action that takes no target never sends one", async () => {
    const ctx = await openForm(setup());
    fireEvent.change(nameInput(), { target: { value: "Notify only" } });
    save();
    await waitFor(() => expect(ctx.posted).toHaveLength(1));
    expect(ctx.posted[0].body.actions[0].targetDeviceId).toBeNull();
  });
});

describe("workflow create form: instance-locked actions", () => {
  async function lockedForm() {
    const ctx = await openForm(setup());
    fireEvent.change(actionSelects()[0], { target: { value: "a_main_off" } });
    fireEvent.change(nameInput(), { target: { value: "Close main" } });
    return ctx;
  }

  it("locks the action to its device by name and sends that device", async () => {
    const ctx = await lockedForm();
    expect(screen.getByText(/→ Main water valve/)).toBeTruthy();
    expect(screen.queryByDisplayValue("Choose a device…")).toBeNull();
    save();
    await waitFor(() => expect(ctx.posted).toHaveLength(1));
    expect(ctx.posted[0].body.actions[0].targetDeviceId).toBe("valve-main");
  });

  it("falls back to the device id when the device is not registered", async () => {
    await openForm(setup({ list: devices.filter(d => d.deviceId !== "valve-main") }));
    fireEvent.change(actionSelects()[0], { target: { value: "a_main_off" } });
    expect(screen.getByText(/→ valve-main/)).toBeTruthy();
  });

  it("an explicit override unlocks the picker, sends the chosen device, and can return to the default", async () => {
    const ctx = await lockedForm();
    fireEvent.click(screen.getByRole("button", { name: "Change target device" }));
    const picker = screen.getByDisplayValue("Main water valve");
    fireEvent.change(picker, { target: { value: "plug-1" } });
    save();
    await waitFor(() => expect(ctx.posted).toHaveLength(1));
    expect(ctx.posted[0].body.actions[0].targetDeviceId).toBe("plug-1");

  });

  it("'Use default' re-locks the row and clears the override", async () => {
    const ctx = await lockedForm();
    fireEvent.click(screen.getByRole("button", { name: "Change target device" }));
    fireEvent.click(screen.getByRole("button", { name: /Use default \(Main water valve\)/ }));
    expect(screen.getByText(/→ Main water valve/)).toBeTruthy();
    save();
    await waitFor(() => expect(ctx.posted).toHaveLength(1));
    expect(ctx.posted[0].body.actions[0].targetDeviceId).toBe("valve-main");
  });
});

describe("workflow create form: several actions", () => {
  it("adds and removes rows, and numbers the saved steps in order", async () => {
    const ctx = await openForm(setup());
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "+ Add another action" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add another action" }));
    expect(actionSelects()).toHaveLength(3);
    fireEvent.change(actionSelects()[1], { target: { value: "a_switch" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);
    expect(actionSelects()).toHaveLength(2);
    fireEvent.change(nameInput(), { target: { value: "Two steps" } });
    save();
    await waitFor(() => expect(ctx.posted).toHaveLength(1));
    const { body } = ctx.posted[0];
    expect(body.actions.map(a => [a.stepOrder, a.actionDefinitionId])).toEqual([[0, "a_switch"], [1, "a_notify"]]);
    expect(body.actions.map(a => a.actionId)).toEqual([`${body.workflowId}-a0`, `${body.workflowId}-a1`]);
  });

  it("a new row starts on the first action allowed for the current trigger kind", async () => {
    await openForm(setup());
    fireEvent.change(field("When"), { target: { value: "MANUAL" } });
    fireEvent.click(screen.getByRole("button", { name: "+ Add another action" }));
    expect(actionSelects()[1].value).toBe("a_notify");
  });
});

describe("workflow create form: location", () => {
  it("re-reads the vocabulary for the chosen location and saves under it", async () => {
    const ctx = await openForm(setup());
    const before = ctx.calls.filter(u => u.endsWith("/vocabulary/triggers")).length;
    fireEvent.change(field("Location"), { target: { value: "home" } });
    await waitFor(() => expect(ctx.calls.filter(u => u.endsWith("/vocabulary/triggers")).length).toBe(before + 1));
    await screen.findByRole("button", { name: "Save draft" });
    fireEvent.change(nameInput(), { target: { value: "At home" } });
    save();
    await waitFor(() => expect(ctx.posted).toHaveLength(1));
    expect(ctx.posted[0].body.location).toBe("home");
    expect(ctx.posted[0].url.startsWith(ctx.calls.filter(u => u.endsWith("/vocabulary/triggers")).at(-1).replace("/api/rules/vocabulary/triggers", ""))).toBe(true);
  });

  // Pins the guard that keeps a vocabulary tied to the API base it came from. The form scopes devices with
  // devices.filter only when it holds a trigger from the vocabulary, so a filter spy sees every render that
  // used one. Dropping the apiBase check in useWorkflowVocabulary makes the first render after a location
  // change reuse the old base's triggers, and this test fails on the spy (verified by mutation).
  it("never renders the previous location's vocabulary, not even for the first render after a change", async () => {
    let vocabularyReads = 0;
    vi.stubGlobal("fetch", vi.fn((url) => {
      if (!String(url).includes("/vocabulary/")) return json([]);
      vocabularyReads += 1;
      if (vocabularyReads > 2) return new Promise(() => {}); // the second location never answers
      return json(String(url).endsWith("/vocabulary/triggers") ? triggers : actions);
    }));
    const filter = vi.fn(function (...args) { return Array.prototype.filter.apply(this, args); });
    const spied = Object.assign([...devices], { filter });
    render(<WorkflowRulesCard workflows={[]} auth={{ signedIn: true, authedFetch: vi.fn(), signIn: vi.fn() }} devices={spied} />);
    await openForm({});
    expect(filter).toHaveBeenCalled(); // control: a loaded form does scope devices by its triggers
    filter.mockClear();
    fireEvent.change(field("Location"), { target: { value: "home" } });
    expect(screen.getByText(/Loading available triggers and actions/)).toBeTruthy();
    expect(filter).not.toHaveBeenCalled();
  });
});

describe("workflow execution history", () => {
  const workflow = { workflowId: "wf-hist", name: "History subject", location: "cabin", enabled: false, triggerKind: "MANUAL",
    triggerDefinitionId: null, triggerDeviceId: null, resetMode: "MANUAL_ONLY", actions: [] };
  const executions = [
    { executionId: "e1", firedAt: "2026-12-01T10:00:00Z", clearedAt: null, clearedBy: null, actionResults: [
      { actionDefinitionId: "a_notify", success: true, commandStatus: "SENT" },
      { actionDefinitionId: "a_switch", success: true, skipped: true, reason: "cooldown" },
      { actionDefinitionId: "a_main_off", success: false, error: "device offline" },
      { actionDefinitionId: "a_plain", success: true },
    ] },
    { executionId: "e2", firedAt: "2026-11-30T10:00:00Z", clearedAt: "2026-11-30T11:00:00Z", clearedBy: "someone@example.test", actionResults: [] },
  ];

  function historySetup({ signedIn = true, list = executions, clear = () => json({}) } = {}) {
    const requests = [];
    vi.stubGlobal("fetch", vi.fn((url) => {
      requests.push(String(url));
      if (String(url).includes("/executions?limit=10")) return json(list);
      return json([]);
    }));
    const authedFetch = vi.fn((url, init) => { requests.push(`${init?.method || "GET"} ${url}`); return clear(); });
    const onChanged = vi.fn();
    render(<WorkflowRulesCard workflows={[workflow]} auth={{ signedIn, authedFetch }} devices={devices} onChanged={onChanged} />);
    return { requests, authedFetch, onChanged };
  }
  const openHistory = () => fireEvent.click(screen.getByRole("button", { name: "History" }));

  it("describes each action result, and marks active versus cleared runs", async () => {
    historySetup();
    openHistory();
    expect(await screen.findByText("a_notify: SENT")).toBeTruthy();
    expect(screen.getByText("a_switch: skipped (cooldown)")).toBeTruthy();
    expect(screen.getByText("a_main_off: failed — device offline")).toBeTruthy();
    expect(screen.getByText("a_plain: ok")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
    expect(screen.getByText("Cleared · someone@example.test")).toBeTruthy();
  });

  it("offers Reset only on an active run and only when signed in", async () => {
    historySetup();
    openHistory();
    await screen.findByText("Active");
    expect(screen.getAllByRole("button", { name: "Reset" })).toHaveLength(1);
    cleanup();
    vi.unstubAllGlobals();
    historySetup({ signedIn: false });
    openHistory();
    await screen.findByText("Active");
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
  });

  it("Reset posts to the clear endpoint, reloads the list and tells the parent", async () => {
    const ctx = historySetup();
    openHistory();
    fireEvent.click(await screen.findByRole("button", { name: "Reset" }));
    await waitFor(() => expect(ctx.onChanged).toHaveBeenCalledTimes(1));
    expect(ctx.requests.some(r => /^POST .*\/api\/rules\/executions\/e1\/clear$/.test(r))).toBe(true);
    expect(ctx.requests.filter(r => r.includes("/executions?limit=10")).length).toBe(2);
  });

  it("a failed Reset shows the status and leaves the parent alone", async () => {
    const ctx = historySetup({ clear: () => json({}, 500) });
    openHistory();
    fireEvent.click(await screen.findByRole("button", { name: "Reset" }));
    expect(await screen.findByText("HTTP 500")).toBeTruthy();
    expect(ctx.onChanged).not.toHaveBeenCalled();
  });

  it("says so when there is no history, and when it cannot be read", async () => {
    historySetup({ list: [] });
    openHistory();
    expect(await screen.findByText("No executions yet.")).toBeTruthy();
    cleanup();
    vi.unstubAllGlobals();
    vi.stubGlobal("fetch", vi.fn((url) => String(url).includes("/executions?limit=10") ? Promise.reject(new Error("down")) : json([])));
    render(<WorkflowRulesCard workflows={[workflow]} auth={{ signedIn: true, authedFetch: vi.fn() }} devices={devices} />);
    openHistory();
    expect(await screen.findByText("No executions yet.")).toBeTruthy();
  });

  it("Hide history removes the list", async () => {
    historySetup();
    openHistory();
    await screen.findByText("Active");
    fireEvent.click(screen.getByRole("button", { name: "Hide history" }));
    expect(screen.queryByText("Active")).toBeNull();
  });
});
