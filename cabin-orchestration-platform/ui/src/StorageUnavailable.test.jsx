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

it("warns that interrupted sign-out can leave the previous sign-in active elsewhere and able to return", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })));
  sessionStorage.setItem("cabinSignedOut", "legacy");
  try {
    render(<ThemeProvider><App /></ThemeProvider>);
    const notice = await screen.findByText(/sign-out was interrupted/i);
    expect(notice.getAttribute("role")).toBe("status");
    expect(notice.textContent).toMatch(/previous sign-in may still be active elsewhere/i);
    expect(notice.textContent).toMatch(/may return after (you close|closing) this tab/i);
    expect(notice.textContent).toMatch(/sign in again/i);
  } finally {
    sessionStorage.removeItem("cabinSignedOut");
  }
});

it("directs an obsolete logout marker to reload without adopting or replacing the current viewer", () => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })));
  const winner = JSON.stringify({
    rev: 7, nonce: "replacement",
    managed: { token: "other", email: "other@example.test", role: "VIEWER", expiresAt: 4102444800000 },
  });
  localStorage.setItem("cabinSharedSession", winner);
  sessionStorage.setItem("cabinSignedOut", JSON.stringify([7, "prior"]));
  try {
    render(<ThemeProvider><App /></ThemeProvider>);
    const notice = screen.getByText("The saved session changed. Reload to check the current sign-in.");
    expect(notice.getAttribute("role")).toBe("status");
    expect(screen.queryByText(/sign-out was interrupted/i)).toBeNull();
    expect(sessionStorage.getItem("cabinSignedOut")).toBeNull();
    expect(localStorage.getItem("cabinSharedSession")).toBe(winner);
    expect(fetch.mock.calls.some(([, opts]) => new Headers(opts?.headers).has("Authorization"))).toBe(false);
  } finally {
    sessionStorage.removeItem("cabinSignedOut");
    localStorage.removeItem("cabinSharedSession");
  }
});
