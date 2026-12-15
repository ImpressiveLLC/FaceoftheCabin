import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import ReadingVerdict from "./ReadingVerdict.jsx";

const verdict = { field: "co2", label: null, state: "watch", name: "Watch", qualifier: "this reading", title: "Normal under 1000 ppm." };

describe("ReadingVerdict", () => {
  afterEach(cleanup);

  it("shows the qualifier, and the ranges only after a tap, without opening the card", () => {
    const openCard = vi.fn();
    render(<div onClick={openCard} onKeyDown={openCard}><ReadingVerdict verdict={verdict} /></div>);
    const button = screen.getByRole("button", { name: /Watch this reading/ });
    expect(screen.queryByText("Normal under 1000 ppm.")).toBeNull();
    fireEvent.keyDown(button, { key: "Enter" });
    fireEvent.click(button);
    expect(screen.getByText("Normal under 1000 ppm.")).toBeTruthy();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(openCard).not.toHaveBeenCalled();
  });
});
