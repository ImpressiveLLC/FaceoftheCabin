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
});
