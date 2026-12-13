// W-235 rank 4: translates one relative-humidity oracle input into the real explain() call for the kitchen pilot and
// returns what explain() concluded. Test support only. It takes the input, never the expected result.
import { explain } from "../attentionExplain";

const DEVICE_ID = "z2m-temp_kitchen";
const FIELD = "humidity";
const FRESHNESS_MINUTES = 60;

const unclassified = (reason) => ({ actual: { attention: "Unclassified", eligible: false }, reason });
const capitalized = (word) => word[0].toUpperCase() + word.slice(1);

/**
 * @param {{measurement: string, value: unknown, unit: string, fresh?: boolean}} input one oracle case input
 * @param {object} bundle the attention profile bundle under test
 * @param {string} now ISO time the judgement is made at
 * @returns {{actual: object, reason: string|null}}
 */
export function evaluateRh(input, bundle, now) {
  // Anything else would be judged as room humidity and could pass for the wrong reason.
  if (input.measurement !== "relative_humidity") throw new Error(`not a relative humidity input: ${input.measurement}`);
  // fresh is omitted by the invalid-value cases; a current time isolates what is wrong with the value.
  const age = input.fresh === false ? (FRESHNESS_MINUTES + 1) * 60000 : 0;
  const result = explain({
    bundle,
    // A registry row written here, not derived from the bundle: the reported unit is the input's own.
    snapshot: {
      registryRevision: "synthetic",
      rows: [{ deviceId: DEVICE_ID, semanticField: FIELD, measurementType: "humidity_percent", reportedUnit: input.unit,
        confirmationSource: "synthetic-fixture", confirmedAt: now }],
    },
    key: { deviceId: DEVICE_ID, semanticField: FIELD },
    value: input.value,
    observedAt: new Date(Date.parse(now) - age).toISOString(),
    now,
    interval: { source: "declared", freshnessMinutes: FRESHNESS_MINUTES },
  });

  const assessment = result.assessment;
  // No assessment means the key did not resolve: keep the resolver's reason.
  if (!assessment) return unclassified(result.reason);
  if (assessment.state === "unclassified") return unclassified(assessment.reason);
  if (assessment.state === "stale") return { actual: { attention: "Unclassified", current: false }, reason: assessment.reason };
  return { actual: { attention: capitalized(assessment.state), current: assessment.reason === null }, reason: assessment.reason };
}
