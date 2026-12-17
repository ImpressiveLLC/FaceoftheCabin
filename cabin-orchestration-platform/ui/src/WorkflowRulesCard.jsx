import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { ExpandableList } from "./ExpandableList";
import MetaChips from "./MetaChips.jsx";

// W-245 slice 3: the workflow card and everything private to it, moved out of App.jsx unchanged.
// It needs three things that still live in App.jsx (LOCATIONS, useApp, useCollapsedSections). Importing them back
// would make a cycle, so App.jsx hands them in once, at module scope, before the panel registry reads the result.
// RulesFocusNotice is shared with RulesPanel, so it stays a plain export.
export function RulesFocusNotice({ text, onDismiss }) {
  if (!text) return null;
  return (
    <p className="config-hint" role="status">
      {text} <button type="button" className="active-condition-link" onClick={onDismiss}>Dismiss</button>
    </p>
  );
}

export function createWorkflowRulesCard({ LOCATIONS, useApp, useCollapsedSections }) {
  // The real, persisted trigger->action rules engine (WorkflowRuleService,
  // GET /api/rules/workflows) had zero frontend surface anywhere before
  // 2026-08-18 -- BuiltinRules below shows AutomationRuleService's older,
  // separate, hardcoded-in-Java rule catalog, not this one. Was read-only
  // ("creating and editing a workflow is a real form-design task of its own,
  // tracked separately" per that commit's own comment) until this change
  // (2026-08-20) added WorkflowCreateForm below plus per-row activate/
  // deactivate/delete, reusing CameraNotifyToggle's already-proven
  // create-then-activate / delete API sequence rather than inventing a new
  // one. See workflowsForDevice for how a device row's own badge
  // (DmDeviceRow) cross-references this same data.
  //
  // The trigger/action option lists used to be hardcoded here to exactly
  // what WorkflowRuleService interprets -- replaced 2026-08-21 with a real
  // fetch from GET /api/rules/vocabulary/triggers|actions (RulesController),
  // backed by JdbcWorkflowVocabularyStore's seeded rows (the exact same set
  // this file used to hardcode) plus candidate entries merged in live from
  // docs/ontology.yaml (OntologyLookupService). The user's own ask: this
  // should "trace back to the ontology from a DB table owned by the
  // system," not a JS constant with no connection to either.
  //
  // supported:false (candidate) entries are still rendered, deliberately --
  // as disabled options with an explanatory suffix, not hidden -- so a
  // person can see what's designed but not yet buildable (the hardware
  // backlog: entry light, deterrent plug, RF tripwire, spare siren, water
  // heater) instead of the option silently not existing. Never selectable,
  // so the "narrower-but-genuinely-functional over broader-but-fake"
  // guarantee this form always had is unchanged.
  function useWorkflowVocabulary(apiBase) {
    const [loaded, setLoaded] = useState(null);

    useEffect(() => {
      let cancelled = false;
      setLoaded(null);
      Promise.all([
        fetch(`${apiBase}/api/rules/vocabulary/triggers`).then(r => r.ok ? r.json() : []).catch(() => []),
        fetch(`${apiBase}/api/rules/vocabulary/actions`).then(r => r.ok ? r.json() : []).catch(() => []),
      ]).then(([t, a]) => {
        if (cancelled) return;
        setLoaded({ apiBase, triggers: Array.isArray(t) ? t : [], actions: Array.isArray(a) ? a : [] });
      });
      return () => { cancelled = true; };
    }, [apiBase]);

    // A location change renders once before its effect can retire the old response.
    return loaded && loaded.apiBase === apiBase
      ? { triggers: loaded.triggers, actions: loaded.actions, loading: false }
      : { triggers: [], actions: [], loading: true };
  }

  // privileged actions (server-enforced by RulesController.validateReopenGuard(),
  // this is a UI convenience only) are excluded from a DEVICE_EVENT workflow's
  // picker so the form can't offer a combination guaranteed to be rejected on
  // save; unsupported (candidate) actions stay in the list but disabled.
  function actionsFor(actions, triggerKind) {
    return triggerKind === "MANUAL" ? actions : actions.filter(a => !a.privileged);
  }

  function newActionRow(actions, triggerKind) {
    const firstSelectable = actionsFor(actions, triggerKind).find(a => a.supported);
    return {
      key: `a${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
      actionDefinitionId: firstSelectable?.id || "", targetDeviceId: "", cooldownSeconds: "",
    };
  }

  function WorkflowCreateForm({ auth, devices, defaultLocation, onCreated, onCancel }) {
    const [location, setLocation] = useState(defaultLocation);
    const apiBase = LOCATIONS[location]?.apiBase || LOCATIONS.cabin.apiBase;
    const { triggers, actions, loading: vocabLoading } = useWorkflowVocabulary(apiBase);
    const [name, setName] = useState("");
    const [triggerKind, setTriggerKind] = useState("DEVICE_EVENT");
    const [triggerDefinitionId, setTriggerDefinitionId] = useState("");
    const [triggerDeviceId, setTriggerDeviceId] = useState("");
    const [resetMode, setResetMode] = useState("AUTO_ON_CLEAR");
    const [actionRows, setActionRows] = useState(null); // null until vocabulary loads
    // Row keys where a person has explicitly chosen to override an
    // instance-locked action's default device (see lockedDeviceLabel below) --
    // deliberately opt-in per row rather than removing the lock outright, so
    // the mistargeting protection it exists for still applies by default.
    const [overriddenTargetKeys, setOverriddenTargetKeys] = useState(() => new Set());
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(null);
    const availableActions = actionsFor(actions, triggerKind);

    // Seed the first-selectable defaults once the real vocabulary arrives --
    // can't do this at useState-init time since triggers/actions start empty.
    useEffect(() => {
      if (vocabLoading) return;
      setTriggerDefinitionId(prev => prev || triggers.find(t => t.supported)?.id || "");
      setActionRows(prev => prev || [newActionRow(actions, "DEVICE_EVENT")]);
    }, [vocabLoading, triggers, actions]); // eslint-disable-line react-hooks/exhaustive-deps

    const changeTriggerKind = (kind) => {
      setTriggerKind(kind);
      // A privileged or now-unsupported action already picked while switching
      // away from MANUAL would silently fail (or never fire) on save.
      setActionRows(rows => (rows || []).map(r =>
        actionsFor(actions, kind).some(a => a.id === r.actionDefinitionId && a.supported)
          ? r : { ...r, actionDefinitionId: actionsFor(actions, kind).find(a => a.supported)?.id || "" }));
    };

    const updateAction = (key, patch) =>
      setActionRows(rows => (rows || []).map(r => (r.key === key ? { ...r, ...patch } : r)));

    const selectedTrigger = triggers.find(t => t.id === triggerDefinitionId);
    // Filters the device-scoping picker to devices of the selected trigger's
    // own type when the vocabulary knows one (e.g. only water-leak sensors
    // for "Water leak detected") -- purely a UI aid using ontology metadata,
    // WorkflowRuleService itself still matches by event payload, not device
    // type. Falls back to every visible device when the vocabulary doesn't
    // say (or a device's own type is missing), same as before this change.
    //
    // appliesToField (added 2026-08-27, see TriggerVocabularyEntry's own doc)
    // takes priority when present: a trigger keyed off a payload field that
    // spans more than one DeviceType (trigger_mold_risk_detected's "humidity",
    // reported by both TEMPERATURE_SENSOR and HUMIDITY_SENSOR) can't be
    // expressed as a single appliesToDeviceType -- before this existed, a null
    // appliesToDeviceType meant "show every device of every type," which is
    // exactly the gap the user hit trying to scope a mold-risk workflow to
    // just their humidity-reporting devices. DeviceRegistry.withOntologyMetadata()
    // derives attrs.reportsFields straight off DeviceType.telemetryFields(),
    // so this can never disagree with what a device's type actually reports.
    const triggerScopedDevices = selectedTrigger?.appliesToField
      ? devices.filter(d => (d.attributes?.reportsFields || []).includes(selectedTrigger.appliesToField))
      : selectedTrigger?.appliesToDeviceType
      ? devices.filter(d => !d.type || d.type === selectedTrigger.appliesToDeviceType)
      : devices;

    const submit = async (e) => {
      e.preventDefault();
      if (!name.trim() || !actionRows || actionRows.length === 0) return;
      setSaving(true);
      setError(null);
      try {
        const workflowId = `wf-${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")}-${Date.now()}`;
        const res = await auth.authedFetch(`${apiBase}/api/rules/workflows`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            workflowId, name: name.trim(), location, triggerKind,
            triggerDefinitionId: triggerKind === "MANUAL" ? null : triggerDefinitionId,
            triggerDeviceId: triggerKind === "MANUAL" ? null : (triggerDeviceId || null),
            enabled: false, resetMode: triggerKind === "MANUAL" ? "MANUAL_ONLY" : resetMode, parentWorkflowId: null,
            actions: actionRows.map((r, i) => {
              const def = actions.find(a => a.id === r.actionDefinitionId);
              return {
                actionId: `${workflowId}-a${i}`, stepOrder: i, actionDefinitionId: r.actionDefinitionId,
                // An instance-specific action (a fixed targetDeviceId in the
                // vocabulary, e.g. "the" main valve) always commands that
                // device -- the row's own free-picker value is for a
                // type-generic action only and is ignored otherwise, closing
                // the mistargeting risk a free picker had for this case.
                targetDeviceId: (def?.targetDeviceId && !overriddenTargetKeys.has(r.key))
                  ? def.targetDeviceId
                  : (def?.needsTarget ? (r.targetDeviceId || null) : null),
                cooldownSeconds: r.cooldownSeconds === "" ? null : Number(r.cooldownSeconds),
              };
            }),
          }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || body.error) throw new Error(body.error || `HTTP ${res.status}`);
        onCreated();
      } catch (err) {
        setError(err.message);
      } finally {
        setSaving(false);
      }
    };

    if (vocabLoading || actionRows === null) {
      return <p className="config-hint">Loading available triggers and actions…</p>;
    }

    return (
      <form className="add-place-form workflow-create-form" onSubmit={submit}>
        <div className="add-place-grid">
          <label className="add-place-field">
            Name
            <input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Leak shutoff — mech room" required />
          </label>
          <label className="add-place-field">
            Location
            <select value={location} onChange={e => setLocation(e.target.value)}>
              {Object.values(LOCATIONS).map(loc => <option key={loc.id} value={loc.id}>{loc.label}</option>)}
            </select>
          </label>
          <label className="add-place-field">
            When
            <select value={triggerKind} onChange={e => changeTriggerKind(e.target.value)}>
              <option value="DEVICE_EVENT">A device reports something</option>
              <option value="MANUAL">A person triggers it</option>
            </select>
          </label>
          {triggerKind === "DEVICE_EVENT" && (
            <>
              <label className="add-place-field">
                Specifically
                <select value={triggerDefinitionId} onChange={e => setTriggerDefinitionId(e.target.value)}>
                  {triggers.map(t => (
                    <option key={t.id} value={t.id} disabled={!t.supported}>
                      {t.label}{!t.supported ? " — not available yet" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="add-place-field">
                On this device (optional)
                <select value={triggerDeviceId} onChange={e => setTriggerDeviceId(e.target.value)}>
                  <option value="">Any device</option>
                  {triggerScopedDevices.map(d => <option key={d.deviceId} value={d.deviceId}>{d.name || d.deviceId}</option>)}
                </select>
                {triggerScopedDevices.length === 0 && (
                  <span className="config-hint">
                    No matching devices registered yet on this instance — device discovery populates this list from live traffic.
                  </span>
                )}
              </label>
              <label className="add-place-field">
                After it fires
                <select value={resetMode} onChange={e => setResetMode(e.target.value)}>
                  <option value="AUTO_ON_CLEAR">Ready to fire again once the condition clears</option>
                  <option value="MANUAL_ONLY">Stays fired until someone clears it manually</option>
                </select>
              </label>
            </>
          )}
        </div>
        {triggerKind === "DEVICE_EVENT" && (
          <p className="config-hint">
            This never resets the device itself — the actions below only run the moment this workflow
            fires, not when it clears. To restore something automatically once a condition resolves,
            build a separate workflow triggered by "Water leak cleared" (or fire a Manual workflow
            yourself, like reopening the water valve — that one's human-only, by design).
          </p>
        )}
        <div className="workflow-actions-list">
          <div className="add-place-field" style={{ marginBottom: 6 }}>Then, do this</div>
          {actionRows.map((row, i) => {
            const def = actions.find(a => a.id === row.actionDefinitionId);
            // An instance-specific action (a fixed targetDeviceId in the
            // vocabulary -- today, "the" one main water valve, not "a" valve
            // of a class, see action_main_water_valve_off/_open's own
            // docs/ontology.yaml notes) locks the device instead of offering
            // a free picker: nothing before this stopped a person from
            // pointing this action at an unrelated device.
            const lockedDeviceLabel = def?.targetDeviceId
              ? (devices.find(d => d.deviceId === def.targetDeviceId)?.name || def.targetDeviceId)
              : null;
            const isOverridden = overriddenTargetKeys.has(row.key);
            // Mirrors WorkflowActionTargetValidator's own requiresCapability
            // check server-side (Part B) -- filtering here just means a
            // person can't even pick a device that would be rejected on save,
            // same relationship triggerScopedDevices already has to the
            // trigger-side picker above.
            const capableDevices = def?.requiresCapability
              ? devices.filter(d => (d.attributes?.capabilities || []).includes(def.requiresCapability))
              : devices;
            return (
              <div key={row.key} className="workflow-action-row">
                <select value={row.actionDefinitionId} onChange={e => updateAction(row.key, { actionDefinitionId: e.target.value })}>
                  {availableActions.map(a => (
                    <option key={a.id} value={a.id} disabled={!a.supported}>
                      {a.label}{!a.supported ? " — not available yet" : ""}
                    </option>
                  ))}
                </select>
                {lockedDeviceLabel && !isOverridden ? (
                  <span className="config-hint workflow-action-locked-device" title="This action always targets this specific device">
                    → {lockedDeviceLabel}
                    <button
                      type="button" className="btn-ghost" style={{ marginLeft: 6 }}
                      title="Point this action at a different device instead of its default — use with care, this is normally locked to prevent mistargeting"
                      onClick={() => {
                        setOverriddenTargetKeys(prev => new Set(prev).add(row.key));
                        updateAction(row.key, { targetDeviceId: row.targetDeviceId || def.targetDeviceId });
                      }}
                    >
                      Change target device
                    </button>
                  </span>
                ) : def?.needsTarget && (
                  <>
                    <select value={row.targetDeviceId} onChange={e => updateAction(row.key, { targetDeviceId: e.target.value })}>
                      <option value="">Choose a device…</option>
                      {capableDevices.map(d => <option key={d.deviceId} value={d.deviceId}>{d.name || d.deviceId}</option>)}
                    </select>
                    {lockedDeviceLabel && (
                      <button
                        type="button" className="btn-ghost"
                        onClick={() => {
                          setOverriddenTargetKeys(prev => { const next = new Set(prev); next.delete(row.key); return next; });
                          updateAction(row.key, { targetDeviceId: "" });
                        }}
                      >
                        Use default ({lockedDeviceLabel})
                      </button>
                    )}
                    {capableDevices.length === 0 && (
                      <span className="config-hint">No registered devices have the required capability yet.</span>
                    )}
                  </>
                )}
                <input
                  type="number" min="0" placeholder="No limit" value={row.cooldownSeconds}
                  title="Don't repeat this specific action for this many seconds after it last ran — leave blank to always run it"
                  onChange={e => updateAction(row.key, { cooldownSeconds: e.target.value })}
                  style={{ width: 90 }}
                />
                <span className="config-hint" style={{ margin: 0 }}>sec cooldown</span>
                {actionRows.length > 1 && (
                  <button type="button" className="btn-ghost" onClick={() => setActionRows(rows => rows.filter(r => r.key !== row.key))}>Remove</button>
                )}
              </div>
            );
          })}
          <button type="button" className="btn-ghost" onClick={() => setActionRows(rows => [...rows, newActionRow(actions, triggerKind)])}>+ Add another action</button>
        </div>
        {error && <p className="add-place-error">Not saved: {error}</p>}
        <p className="config-hint">Saves as a draft — it won't run until you tap Activate on it below.</p>
        <div className="add-place-actions">
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? "Saving…" : "Save draft"}</button>
          <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    );
  }

  // One firing of a workflow -- actionResults' shape matches
  // WorkflowRuleService.executeAction()'s result map exactly (success,
  // commandStatus, skipped/reason for a cooldown-suppressed action, error).
  // "Reset" here is deliberately just RulesController's POST .../clear --
  // bookkeeping that marks the execution row resolved, never a device
  // command. It must never reopen/reverse anything: reopening the main
  // valve stays human-only via the "Fire now" MANUAL-workflow path above,
  // not a side effect of clearing a record (flagged by the session that
  // built fireManual()/validateReopenGuard() as an easy trap to reintroduce
  // from this exact angle).
  function WorkflowExecutionHistory({ workflow, apiBase, auth, onCleared }) {
    const [executions, setExecutions] = useState(null); // null = not yet loaded
    const [busyId, setBusyId] = useState(null);
    const [error, setError] = useState(null);

    const load = useCallback(() => {
      fetch(`${apiBase}/api/rules/workflows/${workflow.workflowId}/executions?limit=10`)
        .then(r => r.ok ? r.json() : [])
        .then(setExecutions)
        .catch(() => setExecutions([]));
    }, [apiBase, workflow.workflowId]);

    useEffect(() => { load(); }, [load]);

    const clear = async (executionId) => {
      setBusyId(executionId);
      setError(null);
      try {
        const res = await auth.authedFetch(`${apiBase}/api/rules/executions/${executionId}/clear`, { method: "POST" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        load();
        onCleared();
      } catch (err) {
        setError(err.message);
      } finally {
        setBusyId(null);
      }
    };

    if (executions === null) return <p className="config-hint">Loading history…</p>;
    if (executions.length === 0) return <p className="config-hint">No executions yet.</p>;

    return (
      <div className="workflow-execution-history">
        {executions.map(exec => (
          <div key={exec.executionId} className="workflow-execution-row">
            <div className="workflow-execution-meta">
              <span>{new Date(exec.firedAt).toLocaleString()}</span>
              <span className={exec.clearedAt ? "workflow-execution-cleared" : "workflow-execution-active"}>
                {exec.clearedAt ? `Cleared · ${exec.clearedBy}` : "Active"}
              </span>
            </div>
            <ul className="workflow-execution-actions">
              {(exec.actionResults || []).map((r, i) => (
                <li key={i}>
                  {r.actionDefinitionId}: {r.success
                    ? (r.skipped ? `skipped (${r.reason})` : (r.commandStatus || "ok"))
                    : `failed — ${r.error}`}
                </li>
              ))}
            </ul>
            {!exec.clearedAt && auth?.signedIn && (
              <button type="button" className="btn-ghost" disabled={busyId === exec.executionId}
                onClick={() => clear(exec.executionId)} title="Marks this execution resolved -- does not undo or reverse its actions">
                Reset
              </button>
            )}
          </div>
        ))}
        {error && <p className="config-hint" style={{ color: "var(--danger, #e05555)" }}>{error}</p>}
      </div>
    );
  }

  // Part C (2026-09-02): health is an additive field from GET .../workflows
  // (RulesController.listWorkflows(), see WorkflowHealth's own doc) --
  // BROKEN means at least one action's target device is missing, reassigned
  // away, or lost the capability the action needs, so the workflow would not
  // actually run correctly as saved; DEGRADED means every action is
  // structurally fine but a target device just hasn't checked in recently.
  // Only BROKEN gets a fix-it picker -- there's nothing to "replace" for a
  // device that's simply offline right now.
  // Small tags on a list row (owner, mode, location, status). Layer-3 objects in
  // the surface system (styles.css "Surface layers"): every record in a panel is a
  // framed row (layer 2) and its tags are chips (layer 3), so the same anatomy
  // reads the same in every box instead of some being plain text and some framed.

  function WorkflowRow({ workflow, auth, devices = [], onChanged }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const [showHistory, setShowHistory] = useState(false);
    const [focused, setFocused] = useState(false);
    const rowRef = useRef(null);
    const { pendingRulesFocus, setPendingRulesFocus } = useApp() || {};
    // Consume+clear immediately, same as DeviceManagerPanel does for
    // pendingDeviceFocus, so a later visit to this panel doesn't re-open it.
    useEffect(() => {
      if (pendingRulesFocus?.kind !== "workflow" || pendingRulesFocus.id !== workflow.workflowId) return;
      setShowHistory(true);
      setFocused(true);
      rowRef.current?.scrollIntoView?.({ block: "nearest" });
      setPendingRulesFocus?.(null);
    }, [pendingRulesFocus, setPendingRulesFocus, workflow.workflowId]);
    const [retargetingActionId, setRetargetingActionId] = useState(null);
    const [selection, setSelection] = useState(null);
    const apiBase = LOCATIONS[workflow.location]?.apiBase || LOCATIONS.cabin.apiBase;
    const { actions: actionVocabulary, loading } = useWorkflowVocabulary(apiBase);

    const act = async (path, method) => {
      setBusy(true);
      setError(null);
      try {
        const res = await auth.authedFetch(`${apiBase}/api/rules/workflows/${workflow.workflowId}${path}`, { method });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        onChanged();
      } catch (err) {
        setError(err.message);
      } finally {
        setBusy(false);
      }
    };

    const health = workflow.health;
    const isBroken = health?.status === "BROKEN";
    const isDegraded = health?.status === "DEGRADED";
    const brokenActions = isBroken ? (health.actions || []).filter(a => !a.deviceExists || !a.hasCapability || !a.activeUseAllowed) : [];
    const editingAction = brokenActions.find(a => a.actionId === retargetingActionId);
    const definition = editingAction?.actionDefinitionId &&
      actionVocabulary.find(v => v?.id === editingAction.actionDefinitionId);
    // Only a known action can have an unrestricted target list.
    const capableDevices = definition ? devices.filter(device => {
      const capabilities = device.attributes?.capabilities;
      return definition.requiresCapability == null ||
        (Array.isArray(capabilities) && capabilities.includes(definition.requiresCapability));
    }) : [];
    // A refreshed list may remove a target or its capability. Never revive that choice later.
    const canSave = selection !== null && selection.definition === definition &&
      capableDevices.some(d => d.deviceId === selection.deviceId);
    useEffect(() => {
      if (selection && !canSave) setSelection(null);
    }, [selection, canSave]);

    const retarget = async () => {
      if (!canSave || busy || !auth?.signedIn) return;
      const actionId = editingAction.actionId;
      setBusy(true);
      setError(null);
      try {
        const res = await auth.authedFetch(`${apiBase}/api/rules/workflows/${workflow.workflowId}/actions/${actionId}/retarget`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ targetDeviceId: selection.deviceId }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || body.error) throw new Error(body.error || `HTTP ${res.status}`);
        setRetargetingActionId(null);
        setSelection(null);
        onChanged();
      } catch (err) {
        setError(err.message);
      } finally {
        setBusy(false);
      }
    };

    return (
      <div className={`rule-row${focused ? " rule-row-focused" : ""}`} ref={rowRef}>
        <span className={`rule-dot ${workflow.enabled ? "rule-defined" : "rule-inactive"}`}>●</span>
        <div>
          <div className="rule-name">
            {workflow.name}
            {isBroken && (
              <span className="config-hint" style={{ color: "var(--danger, #e05555)", marginLeft: 6 }}
                title="A target device is missing, reassigned, or lacks a capability this workflow needs -- it will not run correctly as saved">
                ⚠ Broken
              </span>
            )}
            {isDegraded && (
              <span className="config-hint" style={{ color: "var(--warn, #cc8b00)", marginLeft: 6 }}
                title="Every target device is correctly configured, but at least one hasn't checked in recently">
                ⚠ Degraded
              </span>
            )}
          </div>
          <div className="rule-detail">
            {workflow.triggerDeviceId || workflow.triggerDefinitionId || "any trigger"}
            {" → "}
            {(workflow.actions || []).length > 0
              ? workflow.actions.map(a => a.targetDeviceId || a.actionDefinitionId).join(", ")
              : "no actions"}
          </div>
          <MetaChips items={[workflow.location, workflow.enabled ? "active" : "draft"]} />
          {isBroken && auth?.signedIn && brokenActions.map(a => {
            const editing = retargetingActionId === a.actionId;
            const reason = !a.deviceExists ? "target device no longer exists"
              : !a.hasCapability ? "target device lacks the required capability"
              : "target device is not assigned/active";
            return (
              <div key={a.actionId} className="workflow-action-row">
                <span className="config-hint">{a.actionDefinitionId}: {reason}</span>
                {editing ? (
                  <>
                    {!definition && <span role="status" className="config-hint">
                      {loading ? "Loading replacement options…" : "Replacement options unavailable."}
                    </span>}
                    <select disabled={!definition || busy} value={canSave ? selection.deviceId : ""}
                      onChange={e => setSelection(e.target.value ? { definition, deviceId: e.target.value } : null)}>
                      <option value="">Choose a replacement…</option>
                      {capableDevices.map(d => <option key={d.deviceId} value={d.deviceId}>{d.name || d.deviceId}</option>)}
                    </select>
                    <button type="button" className="btn-primary" disabled={!canSave || busy} onClick={retarget}>
                      Save
                    </button>
                    <button type="button" className="btn-ghost"
                      onClick={() => { setRetargetingActionId(null); setSelection(null); }}>
                      Cancel
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn-secondary" disabled={busy}
                    onClick={() => { setRetargetingActionId(a.actionId); setSelection(null); }}>
                    Choose replacement device
                  </button>
                )}
              </div>
            );
          })}
          {auth?.signedIn && (
            <div className="workflow-row-actions">
              {workflow.triggerKind === "MANUAL" && workflow.enabled && (
                <button type="button" className="btn-ghost" disabled={busy} onClick={() => act("/fire", "POST")}
                  title="Runs this workflow's actions right now">
                  Fire now
                </button>
              )}
              <button type="button" className="btn-ghost" disabled={busy}
                onClick={() => act(workflow.enabled ? "/deactivate" : "/activate", "POST")}>
                {workflow.enabled ? "Deactivate" : "Activate"}
              </button>
              <button type="button" className="btn-ghost" disabled={busy} onClick={() => act("", "DELETE")}>Delete</button>
            </div>
          )}
          <button type="button" className={`btn-ghost${showHistory ? " btn-ghost-active" : ""}`} style={{ marginTop: 4 }}
            aria-expanded={showHistory} onClick={() => setShowHistory(v => !v)}>
            {showHistory ? "Hide history" : "History"}
          </button>
          {showHistory && (
            <WorkflowExecutionHistory workflow={workflow} apiBase={apiBase} auth={auth} onCleared={onChanged} />
          )}
          {error && <p className="config-hint" style={{ color: "var(--danger, #e05555)" }}>{error}</p>}
        </div>
      </div>
    );
  }

  // The "Recent" half of ROADMAP Phase 5's "Active→Reset, Recent→Undo"
  // reductive UI item -- GET /api/rules/executions/recent (unviewed
  // executions) already existed server-side with zero frontend caller
  // before this. "Undo" is deliberately not offered here: there's no real
  // undo primitive in this engine (reopening the valve is its own separate,
  // human-only MANUAL workflow, not an automatic reversal of the close
  // action) -- this button is honestly named for what POST .../view
  // actually does, mark the notification acknowledged.
  function RecentExecutionsList({ workflows, activeLocation, auth }) {
    const [recent, setRecent] = useState([]);
    const [loading, setLoading] = useState(true);
    const { isCollapsed, toggle } = useCollapsedSections("collapsed.recentExecutions");

    const refresh = useCallback(() => {
      setLoading(true);
      const loc = activeLocation === "both" ? "both" : (LOCATIONS[activeLocation] ? activeLocation : "cabin");
      const attempts = [];
      if (loc === "cabin" || loc === "both") {
        attempts.push(fetch(`${LOCATIONS.cabin.apiBase}/api/rules/executions/recent`)
          .then(r => r.ok ? r.json() : []).catch(() => []));
      }
      if (loc === "home" || loc === "both") {
        attempts.push(fetch(`${LOCATIONS.home.apiBase}/api/rules/executions/recent`)
          .then(r => r.ok ? r.json() : []).catch(() => []));
      }
      Promise.all(attempts)
        .then(results => setRecent(results.flat().sort((a, b) => new Date(b.firedAt) - new Date(a.firedAt))))
        .finally(() => setLoading(false));
    }, [activeLocation]);

    useEffect(() => { refresh(); }, [refresh]);

    const dismiss = async (exec) => {
      const wf = workflows.find(w => w.workflowId === exec.workflowId);
      const apiBase = LOCATIONS[wf?.location]?.apiBase || LOCATIONS.cabin.apiBase;
      try {
        await auth.authedFetch(`${apiBase}/api/rules/executions/${exec.executionId}/view`, { method: "POST" });
      } catch { /* refresh() below still re-shows it if the write failed -- no silent loss */ }
      refresh();
    };

    if (loading || recent.length === 0) return null;
    const collapsed = isCollapsed("main");

    return (
      <div className="workflow-recent-executions">
        <div className="sidebar-card-header">
          <strong>Recent</strong>
          <span className="section-header-actions">
            <span className="section-count-badge">{recent.length}</span>
            <button type="button" className="section-caret" onClick={() => toggle("main")}
              aria-expanded={!collapsed}
              aria-label={collapsed ? "Expand recent firings" : "Collapse recent firings"}>
              {collapsed ? <ChevronDown size={14}/> : <ChevronUp size={14}/>}
            </button>
          </span>
        </div>
        <p className="config-hint">Unviewed workflow firings.</p>
        {!collapsed && <ExpandableList items={recent.map((exec, idx) => ({ exec, idx }))}
          keyOf={e => e.exec.executionId ?? e.idx} noun="firings"
          renderItem={({ exec, idx }) => {
          const wf = workflows.find(w => w.workflowId === exec.workflowId);
          return (
            <div key={exec.executionId ?? idx} className="rule-row">
              <span className={`rule-dot ${exec.clearedAt ? "rule-inactive" : "rule-defined"}`}>●</span>
              <div>
                <div className="rule-name">{wf?.name || exec.workflowId}</div>
                <div className="rule-detail">{new Date(exec.firedAt).toLocaleString()} · {exec.clearedAt ? "cleared" : "active"}</div>
                {auth?.signedIn && (
                  <button type="button" className="btn-ghost" onClick={() => dismiss(exec)}>Mark seen</button>
                )}
              </div>
            </div>
          );
        }} />}
      </div>
    );
  }

  function WorkflowRulesCard({ workflows = [], auth, devices = [], defaultLocation = "cabin", activeLocation = "cabin", onChanged = () => {} }) {
    const [creating, setCreating] = useState(false);
    const { isCollapsed, toggle } = useCollapsedSections("collapsed.workflowList");
    const collapsed = isCollapsed("main");
    const { pendingRulesFocus, setPendingRulesFocus, workflowsLoaded } = useApp() || {};
    const [focusNotice, setFocusNotice] = useState(null);
    // A listed target is consumed by its WorkflowRow, which needs the list open. A target that is not listed
    // is reported and cleared here, so it cannot open something on a later visit (W-64b).
    useEffect(() => {
      if (pendingRulesFocus?.kind !== "workflow") return;
      if (workflows.some(w => w.workflowId === pendingRulesFocus.id)) {
        setFocusNotice(null);
        if (collapsed) toggle("main");
        return;
      }
      if (!workflowsLoaded) return;
      setFocusNotice("That workflow isn't in this list. It may have been removed, belong to another location, or the list may not have loaded.");
      setPendingRulesFocus?.(null);
    }, [pendingRulesFocus, setPendingRulesFocus, workflows, workflowsLoaded, collapsed, toggle]);
    return (
      <div className="sidebar-card">
        <div className="sidebar-card-header">
          <strong>Workflows</strong>
          {workflows.length > 0 && (
            <span className="section-header-actions">
              <span className="section-count-badge">{workflows.length}</span>
              <button type="button" className="section-caret" onClick={() => toggle("main")}
                aria-expanded={!collapsed}
                aria-label={collapsed ? "Expand workflows" : "Collapse workflows"}>
                {collapsed ? <ChevronDown size={14}/> : <ChevronUp size={14}/>}
              </button>
            </span>
          )}
        </div>
        <p className="config-hint">Real, persisted trigger → action rules (separate from the rules below and from Node-RED).</p>
        <RulesFocusNotice text={focusNotice} onDismiss={() => setFocusNotice(null)} />
        <RecentExecutionsList workflows={workflows} activeLocation={activeLocation} auth={auth} />
        {workflows.length === 0 && <p className="config-hint">No workflows configured yet.</p>}
        {!collapsed && workflows.length > 0 && (
          <div className="workflow-rows-list">
            <ExpandableList items={workflows} keyOf={w => w.workflowId} noun="workflows"
              renderItem={w => <WorkflowRow key={w.workflowId} workflow={w} auth={auth} devices={devices} onChanged={onChanged} />} />
          </div>
        )}
        {!creating && (
          auth?.signedIn
            ? <button type="button" className="btn-secondary" onClick={() => setCreating(true)}>+ New Workflow</button>
            : (
              <>
                <p className="config-hint">Sign in with Google (Configuration tab) to create or manage workflows.</p>
                {auth?.signIn && <button type="button" className="btn-secondary" onClick={auth.signIn}>Sign in with Google</button>}
              </>
            )
        )}
        {creating && (
          <WorkflowCreateForm
            auth={auth} devices={devices} defaultLocation={defaultLocation}
            onCreated={() => { setCreating(false); onChanged(); }}
            onCancel={() => setCreating(false)}
          />
        )}
      </div>
    );
  }

  return WorkflowRulesCard;
}
