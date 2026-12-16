import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AppContext, FamilyConfigPanel } from "./App.jsx";

const user = { id: "u1", name: "Sample", email: "sample@example.test", role: "HOUSEHOLD_MEMBER", active: true };
const open = () => fireEvent.click(screen.getByRole("button", { name: "Review or add people: Managed Users" }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// Only managed-user requests consume fixtures. Other configuration cards get empty synthetic data.
function renderPanel(...responses) {
  const requests = [];
  const authedFetch = async (url, { method = "GET" } = {}) => {
    const path = new URL(url, "https://example.test").pathname;
    if (!path.startsWith("/api/managed-users")) return Response.json({});
    requests.push(`${method} ${path}`);
    return responses.shift();
  };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
  render(<AppContext.Provider value={{}}>
    <FamilyConfigPanel auth={{ authedFetch }} />
  </AppContext.Provider>);
  open();
  return requests;
}

it("withholds active actions until reactivation refreshes the list", async () => {
  const requests = renderPanel(Response.json([{ ...user, active: false }]), Response.json({}), Response.json([user]));
  const reactivate = await screen.findByRole("button", { name: "Reactivate" });
  for (const name of ["Copy sign-in link", "Invite", "Deactivate"]) {
    expect(screen.queryByRole("button", { name })).toBeNull();
  }
  fireEvent.click(reactivate);
  await screen.findByRole("button", { name: "Deactivate" });
  expect(screen.getByRole("button", { name: "Copy sign-in link" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Invite" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Reactivate" })).toBeNull();
  expect(requests).toEqual(["GET /api/managed-users", "POST /api/managed-users/u1/reactivate", "GET /api/managed-users"]);
});

it("retains a failed creation for retry, then clears the form and refreshes without inviting", async () => {
  const requests = renderPanel(Response.json([]), Response.json({ message: "Try again" }, { status: 409 }),
    Response.json(user), Response.json([user]));
  const email = screen.getByPlaceholderText("Email address");
  const name = screen.getByPlaceholderText("Name");
  const role = screen.getByDisplayValue("Viewer (read-only)");
  const add = () => screen.getByRole("button", { name: "Add managed user" });
  for (const [field, value] of [[email, user.email], [name, user.name], [role, user.role]]) {
    fireEvent.change(field, { target: { value } });
  }
  fireEvent.click(add());
  await screen.findByText("Not added: Try again");
  expect([email.value, name.value, role.value]).toEqual([user.email, user.name, user.role]);
  fireEvent.click(add());
  await screen.findByText(user.name);
  expect(screen.queryByText("Not added: Try again")).toBeNull();
  expect(screen.getByPlaceholderText("Email address").value).toBe("");
  expect(screen.getByPlaceholderText("Name").value).toBe("");
  expect(screen.getByDisplayValue("Viewer (read-only)").value).toBe("VIEWER");
  expect(add().disabled).toBe(true);
  expect(requests).toEqual(["GET /api/managed-users", "POST /api/managed-users",
    "POST /api/managed-users", "GET /api/managed-users"]);
});

it("discards a displayed sign-in link on close and fetches a fresh list on re-entry", async () => {
  const url = "https://example.test/synthetic-link";
  const requests = renderPanel(Response.json([user]), Response.json({ url }), Response.json([{ ...user, name: "Updated" }]));
  fireEvent.click(await screen.findByRole("button", { name: "Copy sign-in link" }));
  await screen.findByText(url);
  fireEvent.click(screen.getByRole("button", { name: "Close Managed Users" }));
  expect(screen.queryByText(url)).toBeNull();
  open();
  await screen.findByText("Updated");
  expect(screen.queryByText(url)).toBeNull();
  expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
  expect(requests).toEqual(["GET /api/managed-users", "POST /api/managed-users/u1/sign-in-link", "GET /api/managed-users"]);
});
