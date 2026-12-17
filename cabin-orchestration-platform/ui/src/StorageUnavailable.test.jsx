import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ThemeProvider } from "./ThemeProvider.jsx";
import { readStoredLocation } from "./App.jsx";
import { readPreference, savePreference } from "./optionalPreferences";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("blocked browser storage still renders the theme and uses preference defaults", () => {
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => { throw new DOMException("blocked", "SecurityError"); });
  render(<ThemeProvider><span>Ready</span></ThemeProvider>);
  expect(screen.getByText("Ready")).toBeTruthy();
  expect(readStoredLocation()).toBe("cabin");
  savePreference("tempUnit", "C");
  expect(readPreference("tempUnit")).toBeNull();
});
