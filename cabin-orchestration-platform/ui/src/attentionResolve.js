// Ontology slice 1: deterministic shadow resolution of (deviceId, semanticField) to one approved attention profile.
// Pure: no I/O, no clock, no randomness, nothing rendered, no alert or registry write. Board 656, requirements
// proposal docs/governance/proposals/2026-12-06-ontology-slice1-requirements.md, Codex CLEAN 7468873355.
//
// A result is one of: resolved-approved, resolved-unproven, unresolved, ambiguous. Unproven is its own status and is
// never eligible for an assessment or a Normal state. A rejected or ambiguous key carries no profile id or version
// and no invented provenance. The registry revision is whatever the declared snapshot supplies; it is a fixture or
// caller identity, never proof of a runtime read, and never derived from a Git SHA.
import data from "./attentionProfiles.json";
import { APPROVED_MAPPING } from "./attentionMapping";

export const STATUS = Object.freeze({
  APPROVED: "resolved-approved",
  UNPROVEN: "resolved-unproven",
  UNRESOLVED: "unresolved",
  AMBIGUOUS: "ambiguous",
});
export const EVIDENCE = Object.freeze({ QUALIFIED: "evidence-qualified", DIAGNOSTIC: "non-runtime-diagnostic" });

const present = (v) => typeof v === "string" && v.trim() !== "";
const validTime = (v) => present(v) && Number.isFinite(Date.parse(v));

function revisionOf(snapshot) {
  const r = snapshot?.registryRevision;
  return present(r) ? { registryRevision: r, evidence: EVIDENCE.QUALIFIED } : { registryRevision: "unknown", evidence: EVIDENCE.DIAGNOSTIC };
}

/**
 * Resolve each requested key.
 * @param {{bundle?: object, snapshot: {registryRevision?: string, rows: object[]}, keys: {deviceId: string, semanticField: string}[], mapping?: object[]}} input
 * @returns {object[]} one output per requested key, in request order
 */
export function resolve({ bundle = data, snapshot, keys, mapping = APPROVED_MAPPING }) {
  const rev = revisionOf(snapshot);
  const sha = typeof bundle?.sourceSha256 === "string" ? bundle.sourceSha256 : null;
  const rows = Array.isArray(snapshot?.rows) ? snapshot.rows : [];
  return (Array.isArray(keys) ? keys : []).map((key) => {
    const base = { deviceId: key?.deviceId ?? null, semanticField: key?.semanticField ?? null, sourceBundleSha256: sha, ...rev };
    const reject = (status, reason) => ({ ...base, status, profileId: null, profileVersion: null, reason });

    // Two reporting rows for one key are never resolved by order: no arbitrary winner, whatever they say.
    const matches = rows.filter((r) => r?.deviceId === key?.deviceId && r?.semanticField === key?.semanticField);
    if (matches.length > 1) return reject(STATUS.AMBIGUOUS, "duplicate-rows");
    const row = matches[0];
    if (!row) return reject(STATUS.UNRESOLVED, "no-binding");

    // Only an approved mapping row can bind. A profile with no mapping row is not eligible, whatever its bindings say.
    const bound = mapping.filter((m) => bundle.profiles?.[m.profileId]?.bindings?.includes(key.deviceId));
    if (bound.length === 0) return reject(STATUS.UNRESOLVED, "no-binding");
    const byField = bound.filter((m) => m.field === key.semanticField);
    if (byField.length === 0) return reject(STATUS.UNRESOLVED, "no-profile-for-field");
    if (byField.length > 1) return reject(STATUS.AMBIGUOUS, "competing-bindings");

    const m = byField[0];
    const profile = bundle.profiles[m.profileId];
    if (row.measurementType !== m.element || profile.element !== m.element) return reject(STATUS.UNRESOLVED, "unknown-element");
    if (!present(row.reportedUnit)) return reject(STATUS.UNRESOLVED, "missing-unit");
    if (row.reportedUnit !== profile.unit) return reject(STATUS.UNRESOLVED, "unit-mismatch");
    if (!present(row.confirmationSource) || !validTime(row.confirmedAt)) return reject(STATUS.UNRESOLVED, "missing-provenance");

    const unproven = Array.isArray(profile.unprovenBindings) && profile.unprovenBindings.includes(key.deviceId);
    return {
      ...base,
      status: unproven ? STATUS.UNPROVEN : STATUS.APPROVED,
      profileId: m.profileId,
      profileVersion: profile.version,
      reason: unproven ? "freshness-unproven" : null,
    };
  });
}

// Canonical JSON: sorted keys, so identical inputs give byte-identical output (K3).
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

// Binding presence (used by shadow parity) includes unproven; K2 eligibility does not.
const isResolved = (o) => o.status === STATUS.APPROVED || o.status === STATUS.UNPROVEN;

/**
 * KPIs over a declared fixture set (never the fleet).
 * K1: every requested key has a status, resolved or an explicit rejection.
 * K2: among SUCCESSFUL eligible (resolved-approved only; unproven is ineligible and counted apart) resolutions that supplied a revision: profile version, source bundle hash and revision all present.
 *     Rejected and ambiguous keys are not in the K2 denominator (they carry no profile provenance by design).
 *     Diagnostic outputs (no revision) are counted separately and never claimed as passing K2.
 */
export function kpis(requestedCount, outputs) {
  const known = new Set(Object.values(STATUS));
  const k1 = { num: outputs.filter((o) => known.has(o.status)).length, den: requestedCount };
  const resolved = outputs.filter((o) => o.status === STATUS.APPROVED);
  const unproven = outputs.filter((o) => o.status === STATUS.UNPROVEN).length;
  const qualified = resolved.filter((o) => o.evidence === EVIDENCE.QUALIFIED);
  const k2 = {
    num: qualified.filter((o) => o.profileVersion != null && o.sourceBundleSha256 && o.registryRevision !== "unknown").length,
    den: qualified.length,
    diagnosticResolved: resolved.length - qualified.length,
    unprovenIneligible: unproven,
    excludedRejectedOrAmbiguous: outputs.length - resolved.length - unproven,
  };
  return { k1, k2 };
}

/** K5 shadow parity: old lookup (bound or not) versus the resolver (resolved-* or not), per device id. */
export function shadowParity(bandBound, results) {
  const agree = results.filter((o) => bandBound(o.deviceId) === isResolved(o)).length;
  return { num: agree, den: results.length };
}
