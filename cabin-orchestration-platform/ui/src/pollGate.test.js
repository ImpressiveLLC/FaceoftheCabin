import { createPollGate } from "./pollGate";
import { expect, it } from "vitest";

it("never lets earlier completions replace a newer result or clear its warning", () => {
  const gate = createPollGate();
  const earlier = gate.begin();
  const failure = gate.begin();
  expect(failure()).toBe(true);
  expect(earlier()).toBe(false);
  const priorScope = gate.begin();
  gate.invalidate();
  expect(priorScope()).toBe(false);
  const slow = gate.begin();
  const next = gate.begin();
  expect(slow()).toBe(true);
  expect(next()).toBe(true);
});
