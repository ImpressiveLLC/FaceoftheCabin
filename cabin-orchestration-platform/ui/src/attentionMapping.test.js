import { describe, expect, it } from "vitest";
import { APPROVED_MAPPING } from "./attentionMapping";
import data from "./attentionProfiles.json";

// The mapping stays hand-edited; the ontology owns what an element is reported as (W-229).
describe("approved mapping against the generated measurements index", () => {
  it.each(APPROVED_MAPPING)("$profileId reads the field the ontology states", ({ profileId, element, field }) => {
    expect(data.measurements[element]?.semanticField).toBe(field);
    expect(data.profiles[profileId].element).toBe(element);
    expect(data.profiles[profileId].unit).toBe(data.measurements[element].unit);
  });
});
