// Ontology slice S1 (board 656, plan 7507166429, accepted 7507338068): what one reading means, from one bundle.
// Composes resolve() (which profile may speak for this key) with bandFor() (what the value means under it).
// Pure: no I/O, no clock, no randomness. Nothing renders it yet, and it raises, clears or changes no alert.
//
// assessment is null unless the key resolves approved and the bundle's provenance is well formed. An approved
// reading may still be stale or unclassified, exactly as bandFor says. The provenance checks assert that the
// result is consistent with the bundle passed in, not that the bundle is authentic.
import data from "./attentionProfiles.json";
import { STATUS, resolve } from "./attentionResolve";
import { bandFor, statedMaxAgeMs } from "./bandFor";

const SHA256 = /^[0-9a-f]{64}$/;
const timeMs = (t) => (t === null || t === undefined ? NaN : new Date(t).getTime());

/**
 * @param {{bundle?: object, snapshot: object, key: {deviceId: string, semanticField: string}, value: unknown,
 *   observedAt?: string, now: string|number, interval?: {source: string, freshnessMinutes: number}, mapping?: object[]}} input
 */
export function explain({ bundle = data, snapshot, key, value, observedAt = null, now, interval, mapping }) {
  const [resolution] = resolve({ bundle, snapshot, keys: [key], mapping });
  const age = timeMs(now) - timeMs(observedAt);
  const base = {
    ...resolution,
    observedAt,
    ageMs: Number.isFinite(age) && age >= 0 ? age : null,
    intervalSource: interval?.source ?? null,
    unit: null,
    assessment: null,
  };
  const reject = (reason) => ({ ...base, status: STATUS.UNRESOLVED, reason, profileId: null, profileVersion: null });

  if (resolution.status !== STATUS.APPROVED && resolution.status !== STATUS.UNPROVEN) return base;
  if (typeof resolution.sourceBundleSha256 !== "string" || !SHA256.test(resolution.sourceBundleSha256)) {
    return { ...reject("invalid-bundle-hash"), sourceBundleSha256: null };
  }
  if (!Number.isInteger(resolution.profileVersion) || resolution.profileVersion < 1) {
    return reject("invalid-profile-version");
  }
  if (resolution.status === STATUS.UNPROVEN) return base;

  const { version, state, direction, label, reason, lastKnown } = bandFor(resolution.profileId, value, observedAt, now,
    { maxAgeMs: statedMaxAgeMs(interval), bundle });
  if (version !== resolution.profileVersion) return reject("version-mismatch");
  return {
    ...base,
    unit: bundle.profiles[resolution.profileId].unit,
    assessment: { state, direction, label, reason, lastKnown },
  };
}
