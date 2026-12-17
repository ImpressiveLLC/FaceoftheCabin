// Characterization of one workflow row: activate, fire, delete, health and replacement-device flows (W-245).
// Records what the code does today so a later extraction out of App.jsx cannot change it silently.
// Synthetic workflows, devices and fetch only: no live calls, no credentials.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act as flushReact, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AppContext, WorkflowRulesCard } from "./App.jsx";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const vocabularyActions = [
  { id: "a_switch", label: "Turn a switch off", supported: true, needsTarget: true, requiresCapability: "switch" },
  { id: "a_notify", label: "Send a notification", supported: true, needsTarget: false },
];
const devices = [
  { deviceId: "plug-1", name: "Dehumidifier plug", attributes: { capabilities: ["switch"] } },
  { deviceId: "plug-2", name: "Basement plug", attributes: { capabilities: ["switch"] } },
  { deviceId: "valve-1", name: "Main valve", attributes: { capabilities: ["valve"] } },
];
const base = {
  workflowId: "wf-row", name: "Row subject", location: "cabin", enabled: false, triggerKind: "DEVICE_EVENT",
  triggerDefinitionId: "t_leak", triggerDeviceId: null, resetMode: "AUTO_ON_CLEAR",
  actions: [{ actionId: "wf-row-a0", actionDefinitionId: "a_switch", targetDeviceId: "plug-1" }],
};
const workflowWith = patch => ({ ...base, ...patch });

function json(body, status = 200) {
  return Promise.resolve({ ok: status < 400, status, json: async () => body });
}

function setup(workflow, { signedIn = true, answer = () => json({}), actions = () => json(vocabularyActions) } = {}) {
  const writes = [];
  vi.stubGlobal("fetch", vi.fn((url) => {
    if (String(url).endsWith("/vocabulary/actions")) return actions(String(url));
    if (String(url).endsWith("/vocabulary/triggers")) return json([]);
    return json([]);
  }));
  const authedFetch = vi.fn((url, init) => {
    writes.push({ url: String(url), method: init?.method, body: init?.body ? JSON.parse(init.body) : undefined });
    return answer();
  });
  const onChanged = vi.fn();
  const card = (row, list) => (
    <AppContext.Provider value={{ pendingRulesFocus: null, setPendingRulesFocus: vi.fn(), workflowsLoaded: true }}>
      <WorkflowRulesCard workflows={[row]} auth={{ signedIn, authedFetch }} devices={list} onChanged={onChanged} />
    </AppContext.Provider>
  );
  const view = render(card(workflow, devices));
  const update = (row, list = devices) => view.rerender(card(row, list));
  return { writes, authedFetch, onChanged, view, update };
}
const button = name => screen.getByRole("button", { name });
const maybeButton = name => screen.queryByRole("button", { name });

describe("workflow row: activate, deactivate, delete", () => {
  it("shows the draft state and Activate for a disabled workflow, and posts to /activate", async () => {
    const { writes, onChanged } = setup(workflowWith({ enabled: false }));
    expect(screen.getByText("draft")).toBeTruthy();
    fireEvent.click(button("Activate"));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(writes).toHaveLength(1);
    expect(writes[0].method).toBe("POST");
    expect(writes[0].url).toMatch(/\/api\/rules\/workflows\/wf-row\/activate$/);
  });

  it("shows the active state and Deactivate for an enabled workflow, and posts to /deactivate", async () => {
    const { writes, onChanged } = setup(workflowWith({ enabled: true }));
    expect(screen.getByText("active")).toBeTruthy();
    fireEvent.click(button("Deactivate"));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(writes[0].url).toMatch(/\/api\/rules\/workflows\/wf-row\/deactivate$/);
  });

  it("Delete sends DELETE to the bare workflow path, with no confirmation step", async () => {
    const { writes, onChanged } = setup(workflowWith({}));
    const confirm = vi.spyOn(window, "confirm");
    fireEvent.click(button("Delete"));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(writes[0].method).toBe("DELETE");
    expect(writes[0].url).toMatch(/\/api\/rules\/workflows\/wf-row$/);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("a refused change shows the status and does not tell the parent", async () => {
    const { onChanged } = setup(workflowWith({}), { answer: () => json({}, 409) });
    fireEvent.click(button("Activate"));
    expect(await screen.findByText("HTTP 409")).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
    expect(button("Activate").disabled).toBe(false);
  });

  it("a request that throws shows its message and re-enables the buttons", async () => {
    const { onChanged } = setup(workflowWith({}), { answer: () => Promise.reject(new Error("network down")) });
    fireEvent.click(button("Delete"));
    expect(await screen.findByText("network down")).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
    expect(button("Delete").disabled).toBe(false);
  });

  it("disables every row button while a request is pending, then clears an earlier error on the next try", async () => {
    let finish;
    const answers = [() => json({}, 500), () => new Promise(resolve => { finish = () => resolve({ ok: true, status: 200, json: async () => ({}) }); })];
    setup(workflowWith({ enabled: true, triggerKind: "MANUAL" }), { answer: () => answers.shift()() });
    fireEvent.click(button("Deactivate"));
    await screen.findByText("HTTP 500");
    fireEvent.click(button("Deactivate"));
    await waitFor(() => expect(screen.queryByText("HTTP 500")).toBeNull());
    for (const name of ["Fire now", "Deactivate", "Delete"]) expect(button(name).disabled).toBe(true);
    finish();
    await waitFor(() => expect(button("Delete").disabled).toBe(false));
  });

  it("signed out: no change buttons, but the history button stays", () => {
    setup(workflowWith({ enabled: true, triggerKind: "MANUAL" }), { signedIn: false });
    for (const name of ["Fire now", "Activate", "Deactivate", "Delete"]) expect(maybeButton(name)).toBeNull();
    expect(button("History")).toBeTruthy();
  });
});

describe("workflow row: Fire now", () => {
  it("is offered only for an enabled manual workflow", () => {
    setup(workflowWith({ enabled: true, triggerKind: "MANUAL" }));
    expect(button("Fire now")).toBeTruthy();
    cleanup();
    setup(workflowWith({ enabled: false, triggerKind: "MANUAL" }));
    expect(maybeButton("Fire now")).toBeNull();
    cleanup();
    setup(workflowWith({ enabled: true, triggerKind: "DEVICE_EVENT" }));
    expect(maybeButton("Fire now")).toBeNull();
  });

  it("posts to /fire and tells the parent; a refusal shows the status instead", async () => {
    const ok = setup(workflowWith({ enabled: true, triggerKind: "MANUAL" }));
    fireEvent.click(button("Fire now"));
    await waitFor(() => expect(ok.onChanged).toHaveBeenCalledTimes(1));
    expect(ok.writes[0].method).toBe("POST");
    expect(ok.writes[0].url).toMatch(/\/api\/rules\/workflows\/wf-row\/fire$/);
    cleanup();
    const refused = setup(workflowWith({ enabled: true, triggerKind: "MANUAL" }), { answer: () => json({}, 403) });
    fireEvent.click(button("Fire now"));
    expect(await screen.findByText("HTTP 403")).toBeTruthy();
    expect(refused.onChanged).not.toHaveBeenCalled();
  });
});

describe("workflow row: summary and health", () => {
  it("summarises trigger and targets, preferring a device id over a definition id", () => {
    setup(workflowWith({ triggerDeviceId: "leak-1", actions: [
      { actionId: "x0", actionDefinitionId: "a_switch", targetDeviceId: "plug-1" },
      { actionId: "x1", actionDefinitionId: "a_notify", targetDeviceId: null },
    ] }));
    expect(screen.getByText(/leak-1/).textContent).toBe("leak-1 → plug-1, a_notify");
  });

  it("says 'any trigger' and 'no actions' when there is neither", () => {
    setup(workflowWith({ triggerDefinitionId: null, triggerDeviceId: null, actions: [] }));
    expect(screen.getByText("any trigger → no actions")).toBeTruthy();
  });

  it("flags Broken and Degraded health, and nothing for a healthy or unreported one", () => {
    setup(workflowWith({ health: { status: "BROKEN", actions: [] } }));
    expect(screen.getByText(/Broken/)).toBeTruthy();
    cleanup();
    setup(workflowWith({ health: { status: "DEGRADED", actions: [] } }));
    expect(screen.getByText(/Degraded/)).toBeTruthy();
    expect(screen.queryByText(/Broken/)).toBeNull();
    cleanup();
    setup(workflowWith({ health: { status: "OK", actions: [] } }));
    expect(screen.queryByText(/Broken|Degraded/)).toBeNull();
    cleanup();
    setup(workflowWith({}));
    expect(screen.queryByText(/Broken|Degraded/)).toBeNull();
  });
});

describe("workflow row: replacing a broken target", () => {
  const brokenHealth = actions => ({ status: "BROKEN", actions });
  const act = (patch = {}) => ({ actionId: "wf-row-a0", actionDefinitionId: "a_switch", deviceExists: true, hasCapability: true, activeUseAllowed: true, ...patch });

  it("lists only the actions that are actually broken, each with its reason", () => {
    setup(workflowWith({ health: brokenHealth([
      act({ actionId: "m", deviceExists: false }),
      act({ actionId: "c", hasCapability: false }),
      act({ actionId: "u", activeUseAllowed: false }),
      act({ actionId: "fine" }),
    ]) }));
    expect(screen.getByText("a_switch: target device no longer exists")).toBeTruthy();
    expect(screen.getByText("a_switch: target device lacks the required capability")).toBeTruthy();
    expect(screen.getByText("a_switch: target device is not assigned/active")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Choose replacement device" })).toHaveLength(3);
  });

  it("offers replacements only when signed in, and not at all for DEGRADED", () => {
    setup(workflowWith({ health: brokenHealth([act({ deviceExists: false })]) }), { signedIn: false });
    expect(maybeButton("Choose replacement device")).toBeNull();
    cleanup();
    setup(workflowWith({ health: { status: "DEGRADED", actions: [act({ deviceExists: false })] } }));
    expect(maybeButton("Choose replacement device")).toBeNull();
  });

  const broken = workflowWith({ health: brokenHealth([act({ deviceExists: false })]) });
  const choices = () => within(screen.getByRole("combobox")).getAllByRole("option").map(o => o.textContent);
  const switches = ["Choose a replacement…", "Dehumidifier plug", "Basement plug"];

  it("offers no devices while the action vocabulary is pending, then only matching devices", async () => {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const ctx = setup(broken, { actions: () => pending });
    fireEvent.click(button("Choose replacement device"));
    expect(choices()).toEqual(["Choose a replacement…"]);
    expect(screen.getByRole("combobox").disabled).toBe(true);
    expect(button("Save").disabled).toBe(true);
    expect(screen.getByText("Loading replacement options…")).toBeTruthy();
    expect(ctx.writes).toHaveLength(0);
    release(json(vocabularyActions));
    await waitFor(() => expect(choices()).toEqual(switches));
  });

  it.each([
    ["request failed", () => Promise.reject(new Error("offline"))],
    ["HTTP error", () => json(vocabularyActions, 503)],
    ["missing definition", () => json([vocabularyActions[1]])],
  ])("keeps replacements unavailable on %s", async (_, actions) => {
    const ctx = setup(broken, { actions });
    fireEvent.click(button("Choose replacement device"));
    expect(await screen.findByText("Replacement options unavailable.")).toBeTruthy();
    expect(choices()).toEqual(["Choose a replacement…"]);
    expect(screen.getByRole("combobox").disabled).toBe(true);
    expect(button("Save").disabled).toBe(true);
    fireEvent.click(button("Save"));
    expect(ctx.writes).toHaveLength(0);
  });

  it("allows all devices for a loaded definition without a capability constraint", async () => {
    const ctx = setup(broken, { actions: () => json([{ ...vocabularyActions[0], requiresCapability: null }]) });
    fireEvent.click(button("Choose replacement device"));
    await waitFor(() => expect(choices()).toEqual([...switches, "Main valve"]));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "valve-1" } });
    fireEvent.click(button("Save"));
    await waitFor(() => expect(ctx.onChanged).toHaveBeenCalledTimes(1));
    expect(ctx.writes[0].body).toEqual({ targetDeviceId: "valve-1" });
  });

  async function openPicker(options) {
    const ctx = setup(broken, options);
    fireEvent.click(button("Choose replacement device"));
    await waitFor(() => expect(choices()).toEqual(switches));
    return ctx;
  }

  it.each([
    ["disappears", devices.slice(1)],
    ["loses its capability", [{ ...devices[0], attributes: { capabilities: [] } }, ...devices.slice(1)]],
  ])("drops the selection when a device %s, even if it later returns", async (_, changed) => {
    const ctx = await openPicker();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "plug-1" } });
    expect(button("Save").disabled).toBe(false);
    ctx.update(broken, changed);
    expect(choices()).toEqual(["Choose a replacement…", "Basement plug"]);
    expect(button("Save").disabled).toBe(true);
    fireEvent.click(button("Save"));
    ctx.update(broken);
    expect(screen.getByRole("combobox").value).toBe("");
    expect(button("Save").disabled).toBe(true);
    expect(ctx.writes).toHaveLength(0);
  });

  it("requires a fresh choice when the action definition changes even if the same plug qualifies", async () => {
    const other = { ...vocabularyActions[0], id: "other_switch" };
    const ctx = await openPicker({ actions: () => json([...vocabularyActions, other]) });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "plug-2" } });
    ctx.update(workflowWith({ health: brokenHealth([act({ deviceExists: false, actionDefinitionId: other.id })]) }));
    expect(choices()).toEqual(switches);
    expect(screen.getByRole("combobox").value).toBe("");
    expect(button("Save").disabled).toBe(true);
    expect(ctx.writes).toHaveLength(0);
  });

  it("ignores the previous API base's late response after the new base resolves", async () => {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const actions = vi.fn().mockReturnValueOnce(pending).mockImplementation(() => json(vocabularyActions));
    const ctx = setup(broken, { actions });
    fireEvent.click(button("Choose replacement device"));
    ctx.update({ ...broken, location: "home" });
    await waitFor(() => expect(choices()).toEqual(switches));
    await flushReact(async () => { release(json([{ ...vocabularyActions[0], requiresCapability: "valve" }])); });
    expect(choices()).toEqual(switches);
  });

  it("discards the old API base's options and choice until the new definition loads", async () => {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const actions = vi.fn().mockImplementationOnce(() => json(vocabularyActions)).mockReturnValue(pending);
    const ctx = await openPicker({ actions });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "plug-2" } });
    ctx.update({ ...broken, location: "home" });
    expect(actions.mock.calls[1][0]).not.toBe(actions.mock.calls[0][0]);
    expect(choices()).toEqual(["Choose a replacement…"]);
    expect(button("Save").disabled).toBe(true);
    fireEvent.click(button("Save"));
    expect(ctx.writes).toHaveLength(0);
    release(json([{ ...vocabularyActions[0], requiresCapability: "valve" }]));
    await waitFor(() => expect(choices()).toEqual(["Choose a replacement…", "Main valve"]));
    expect(button("Save").disabled).toBe(true);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "valve-1" } });
    fireEvent.click(button("Save"));
    await waitFor(() => expect(ctx.onChanged).toHaveBeenCalledTimes(1));
    expect(ctx.writes[0].url).toBe(actions.mock.calls[1][0].replace("vocabulary/actions", "workflows/wf-row/actions/wf-row-a0/retarget"));
  });

  it("the picker lists only devices with the capability the action needs; Save waits for a choice", async () => {
    await openPicker();
    const picker = screen.getByDisplayValue("Choose a replacement…");
    expect(within(picker).getAllByRole("option").map(o => o.textContent))
      .toEqual(["Choose a replacement…", "Dehumidifier plug", "Basement plug"]);
    expect(button("Save").disabled).toBe(true);
    fireEvent.change(picker, { target: { value: "plug-2" } });
    expect(button("Save").disabled).toBe(false);
  });

  it("Save posts the chosen device to the action's retarget path, closes the picker and tells the parent", async () => {
    const ctx = await openPicker();
    fireEvent.change(screen.getByDisplayValue("Choose a replacement…"), { target: { value: "plug-2" } });
    fireEvent.click(button("Save"));
    await waitFor(() => expect(ctx.onChanged).toHaveBeenCalledTimes(1));
    expect(ctx.writes[0].method).toBe("POST");
    expect(ctx.writes[0].url).toMatch(/\/api\/rules\/workflows\/wf-row\/actions\/wf-row-a0\/retarget$/);
    expect(ctx.writes[0].body).toEqual({ targetDeviceId: "plug-2" });
    expect(screen.queryByDisplayValue("Choose a replacement…")).toBeNull();
    expect(button("Choose replacement device")).toBeTruthy();
  });

  it("Cancel closes the picker, forgets the choice, and sends nothing", async () => {
    const ctx = await openPicker();
    fireEvent.change(screen.getByDisplayValue("Choose a replacement…"), { target: { value: "plug-2" } });
    fireEvent.click(button("Cancel"));
    expect(ctx.writes).toHaveLength(0);
    fireEvent.click(button("Choose replacement device"));
    await waitFor(() => expect(screen.getByDisplayValue("Choose a replacement…")).toBeTruthy());
    expect(button("Save").disabled).toBe(true);
  });

  it("a server error body or status keeps the picker open and shows the message", async () => {
    const answers = [() => json({ error: "Device is not assigned" }, 400), () => json({}, 500)];
    const ctx = await openPicker({ answer: () => answers.shift()() });
    fireEvent.change(screen.getByDisplayValue("Choose a replacement…"), { target: { value: "plug-1" } });
    fireEvent.click(button("Save"));
    expect(await screen.findByText("Device is not assigned")).toBeTruthy();
    expect(screen.getByDisplayValue("Dehumidifier plug").value).toBe("plug-1");
    fireEvent.click(button("Save"));
    expect(await screen.findByText("HTTP 500")).toBeTruthy();
    expect(ctx.onChanged).not.toHaveBeenCalled();
  });
});

describe("workflow row: focus request", () => {
  it("opens the history of the requested workflow and clears the request", async () => {
    vi.stubGlobal("fetch", vi.fn(() => json([])));
    const setPendingRulesFocus = vi.fn();
    render(
      <AppContext.Provider value={{ pendingRulesFocus: { kind: "workflow", id: "wf-row" }, setPendingRulesFocus, workflowsLoaded: true }}>
        <WorkflowRulesCard workflows={[workflowWith({})]} auth={{ signedIn: true, authedFetch: vi.fn() }} devices={devices} />
      </AppContext.Provider>,
    );
    expect(await screen.findByRole("button", { name: "Hide history" })).toBeTruthy();
    expect(setPendingRulesFocus).toHaveBeenCalledWith(null);
    expect(document.querySelector(".rule-row-focused")).not.toBeNull();
  });

  it("a request for another workflow leaves this row alone", () => {
    vi.stubGlobal("fetch", vi.fn(() => json([])));
    render(
      <AppContext.Provider value={{ pendingRulesFocus: { kind: "workflow", id: "wf-other" }, setPendingRulesFocus: vi.fn(), workflowsLoaded: true }}>
        <WorkflowRulesCard workflows={[workflowWith({})]} auth={{ signedIn: true, authedFetch: vi.fn() }} devices={devices} />
      </AppContext.Provider>,
    );
    expect(button("History")).toBeTruthy();
    expect(document.querySelector(".rule-row-focused")).toBeNull();
  });
});

describe("workflow card: mounting", () => {
  it("is mounted by the Rules panel registry", async () => {
    const { RulesPanel } = await import("./App.jsx");
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(
      <AppContext.Provider value={{ activeLocation: "cabin", activeAlertLocations: ["cabin"], activeAlerts: [], alertAcknowledgments: [],
        refreshAlertAcknowledgments: vi.fn(), pendingRulesFocus: null, setPendingRulesFocus: vi.fn(), workflows: [workflowWith({})], workflowsLoaded: true }}>
        <RulesPanel auth={{ signedIn: true, authedFetch: vi.fn(() => new Promise(() => {})), signIn: vi.fn() }} />
      </AppContext.Provider>,
    );
    expect(await screen.findByText("Workflows")).toBeTruthy();
    expect(button("+ New Workflow")).toBeTruthy();
  });

  it("keeps its state, not remounting, when the parent re-renders with new props", async () => {
    vi.stubGlobal("fetch", vi.fn(() => json([])));
    const auth = { signedIn: true, authedFetch: vi.fn(() => json({})) };
    const view = render(<WorkflowRulesCard workflows={[]} auth={auth} devices={devices} />);
    fireEvent.click(button("+ New Workflow"));
    await screen.findByRole("button", { name: "Save draft" });
    view.rerender(<WorkflowRulesCard workflows={[workflowWith({})]} auth={{ ...auth }} devices={devices} />);
    expect(maybeButton("Save draft")).toBeTruthy();
    expect(screen.getByText("Row subject")).toBeTruthy();
  });
});
