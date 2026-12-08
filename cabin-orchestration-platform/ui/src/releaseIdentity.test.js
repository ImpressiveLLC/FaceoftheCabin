import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import "./releaseIdentity";

describe("release identity", () => {
  it("marks the page with the hash of the profile file's bytes", () => {
    const bytes = readFileSync(`${process.cwd()}/src/attentionProfiles.json`);
    const hex = createHash("sha256").update(bytes).digest("hex");
    expect(document.documentElement.dataset.profileIdentity).toBe(`profile-bytes-sha256:${hex}`);
  });
});
