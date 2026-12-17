import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ThemeProvider } from "./ThemeProvider.jsx";
import { App } from "./App.jsx";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("blocked browser storage still renders the app and explains session persistence", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })));
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => { throw new DOMException("blocked", "SecurityError"); });
  render(<ThemeProvider><App /></ThemeProvider>);
  expect(await screen.findByText(/Google sign-in works in this tab only/)).toBeTruthy();
});
