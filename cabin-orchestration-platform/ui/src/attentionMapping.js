// The one approved mapping from an attention profile to the element and report field it reads. Slice 1 of the ontology
// track (board 656, Codex CLEAN 7468873355): only the kitchen-humidity pilot is approved, so this table has one row.
// Adding a row is a reviewed change, never an inference from a field name. The value of PROFILE_ID and FIELD is
// exactly what bandCues.js held before this extraction.
export const APPROVED_MAPPING = Object.freeze([
  Object.freeze({ profileId: "indoor-rh", element: "humidity_percent", field: "humidity" }),
]);

export const PROFILE_ID = APPROVED_MAPPING[0].profileId;
export const FIELD = APPROVED_MAPPING[0].field;
