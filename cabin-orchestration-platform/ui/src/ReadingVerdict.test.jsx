import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import ReadingVerdict from "./ReadingVerdict.jsx";

const verdict = { field: "co2", label: null, state: "watch", name: "Watch", qualifier: "this reading", title: "Watch 1000 to 1500 ppm." };

describe("ReadingVerdict", () => {
  afterEach(cleanup);

  it("names the measurement, says it opens ranges, and does not open the card", () => {
    const openCard = vi.fn();
    const onToggle = vi.fn();
    render(<div onClick={openCard} onKeyDown={openCard}>
      <ReadingVerdict verdict={verdict} measurement="CO2" open={false} detailId="d" onToggle={onToggle} />
    </div>);
    const button = screen.getByRole("button", { name: "CO2: Watch this reading, show ranges" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(button, { key: "Enter" });
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(openCard).not.toHaveBeenCalled();
  });
  const glyphs = (container) => [...container.querySelectorAll("[data-glyph]")].map((g) => g.getAttribute("data-glyph"));

  it.each([["modern", false], ["signal", true]])("draws one non-colour severity cue per classified reading, in the %s theme", (_, signal) => {
    const { container } = render(<>
      {["normal", "watch", "alert"].map((state) => (
        <ReadingVerdict key={state} verdict={{ ...verdict, state, name: state, qualifier: null }} measurement="Humidity" signal={signal} open={false} detailId="d" onToggle={() => {}} />
      ))}
    </>);
    expect(glyphs(container)).toEqual(["normal", "watch", "alert"]);
    // three different silhouettes, not one shape in three colours
    const shapes = [...container.querySelectorAll(".kpi-verdict-glyph")].map((g) => g.innerHTML);
    expect(new Set(shapes).size).toBe(3);
    // the only other svg in a control is the chevron: no second severity icon
    for (const control of container.querySelectorAll(".kpi-verdict button")) expect(control.querySelectorAll("svg").length).toBe(2);
  });

  it("gives each reading of a composite card its own cue and label", () => {
    const { container } = render(<>
      <ReadingVerdict verdict={{ ...verdict, field: "temperature", label: "Temperature", state: "alert", name: "High", qualifier: null }} measurement="Hub" showLabel open={false} detailId="d" onToggle={() => {}} />
      <ReadingVerdict verdict={{ ...verdict, field: "humidity", label: "Humidity", state: "watch", name: "Slightly low", qualifier: null }} measurement="Hub" showLabel open={false} detailId="d" onToggle={() => {}} />
    </>);
    expect(glyphs(container)).toEqual(["alert", "watch"]);
    expect(container.textContent).toContain("Temperature: High");
    expect(container.textContent).toContain("Humidity: Slightly low");
  });

  it("shows no visible qualifier; sample context is spoken and kept for the detail", () => {
    const { container } = render(<ReadingVerdict verdict={verdict} measurement="CO2" open={false} detailId="d" onToggle={() => {}} />);
    expect(container.textContent).not.toMatch(/this reading/i);
    expect(container.querySelector("small")).toBeNull();
    expect(screen.getByRole("button").getAttribute("aria-label")).toContain("this reading");
  });

  it("keeps a reading that is not current neutral: no severity cue", () => {
    const { container } = render(<ReadingVerdict verdict={{ ...verdict, state: null, name: "Not current", qualifier: null }} measurement="CO2" signal open={false} detailId="d" onToggle={() => {}} />);
    expect(glyphs(container)).toEqual([]);
    expect(container.querySelector("[data-state]")).toBeNull();
  });
});
