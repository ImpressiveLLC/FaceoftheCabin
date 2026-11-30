// W-177 P2: what a reading means under one named profile. A pure function: no tile calls it yet, and it
// never raises, clears or changes an alert. Bands come from attentionProfiles.json, which is generated from
// docs/ontology/attention-profiles.yaml; no band number is written here.
import data from "./attentionProfiles.json";
import { readingNumber } from "./readingFormat";

const timeMs = (t) => {
  const ms = t instanceof Date ? t.getTime() : typeof t === "number" ? t : typeof t === "string" ? Date.parse(t) : NaN;
  return Number.isFinite(ms) ? ms : null;
};

const inside = (n, r) =>
  (r.min === null || n > r.min || (r.minInclusive && n === r.min)) &&
  (r.max === null || n < r.max || (r.maxInclusive && n === r.max));

// Why a reading cannot be called current; null when it demonstrably is.
function freshnessProblem(observedAt, now, maxAgeMs) {
  const at = timeMs(observedAt), clock = timeMs(now);
  if (at === null || clock === null) return "missing_time";
  if (at > clock) return "observed_in_future";
  if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) return "freshness_unknown";
  return clock - at > maxAgeMs ? "stale" : null;
}

// value is the stored reading in the profile's unit (Celsius for temperature), before any display rounding.
// maxAgeMs is the reading's freshness limit. No profile defines one, so the caller supplies it from the
// service's reporting contract; without it nothing is Normal.
//
// Returns { profileId, version, state, direction, label, reason, lastKnown }:
//   state  "normal" | "watch" | "alert" | "unclassified" | "stale"
//   Normal needs a proven-fresh reading. Watch and Alert are kept when freshness cannot be proven, with
//   the reason. A stale reading is "stale", and an earlier Watch or Alert stays in lastKnown with its time.
export function bandFor(profileId, value, observedAt, now, { maxAgeMs } = {}) {
  const profile = Object.hasOwn(data.profiles, profileId) ? data.profiles[profileId] : null;
  const result = (state, reason, extra) => ({
    profileId, version: profile?.version ?? null, state, direction: null, label: null, reason, lastKnown: null,
    ...extra,
  });
  if (!profile) return result("unclassified", "unknown_profile");
  const n = readingNumber(value);
  if (n === null) return result("unclassified", "no_value");
  if (profile.domain && !inside(n, profile.domain)) return result("unclassified", "out_of_domain");
  const band = profile.bands.find((b) => inside(n, b));
  if (!band) return result("unclassified", "no_band");

  const { state, direction, label } = band;
  const problem = freshnessProblem(observedAt, now, maxAgeMs);
  if (problem === "stale") {
    return result("stale", problem, {
      lastKnown: state === "normal" ? null : { state, direction, label, observedAt },
    });
  }
  if (problem && state === "normal") return result("unclassified", problem);
  return result(state, problem, { direction, label });
}
