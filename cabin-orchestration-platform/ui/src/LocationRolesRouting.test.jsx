// What the Family config panel wires into the Location Roles card: the location choices, and the API that owns roles.
// Roles for every location, Home included, are read and written on the cabin API.
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppContext, FamilyConfigPanel } from "./App.jsx";
import { LocationRolesCard } from "./LocationRolesCard.jsx";

const cabin = import.meta.env.VITE_CABIN_API_BASE || "http://cabin-hub:8090";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function renderPanel() {
  const requests = [];
  const authedFetch = async (url, { method = "GET", body } = {}) => {
    if (!url.includes("/api/presence/roles")) return Response.json({});
    requests.push(body ? [method, url, JSON.parse(body)] : [method, url]);
    return Response.json({ assignments: [], unregisteredCounted: [] });
  };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
  render(<AppContext.Provider value={{}}>
    <FamilyConfigPanel auth={{ authedFetch }} />
  </AppContext.Provider>);
  fireEvent.click(screen.getByRole("button", { name: "Review roles: Location Roles" }));
  return requests;
}

it("offers the configured locations in order and starts on the first", async () => {
  renderPanel();
  const select = await screen.findByLabelText("Location");
  expect([...select.options].map(o => o.value)).toEqual(["cabin", "home"]);
  expect(select.value).toBe("cabin");
});

it.each(["cabin", "home"])("assigning at %s writes to and reloads from the cabin API", async (location) => {
  const requests = renderPanel();
  fireEvent.change(await screen.findByLabelText("Location"), { target: { value: location } });
  fireEvent.change(screen.getByLabelText("Person id"), { target: { value: "sample" } });
  fireEvent.click(screen.getByRole("button", { name: "Assign" }));
  await waitFor(() => expect(requests).toHaveLength(3));
  const url = `${cabin}/api/presence/roles`;
  expect(requests).toEqual([
    ["GET", url],
    ["PUT", url, { personId: "sample", location, roles: ["primary"] }],
    ["GET", url],
  ]);
});

it("shows a location that arrives after mount, keeps the selection, and assigns it on the cabin API", async () => {
  const requests = [];
  const auth = { authedFetch: async (url, { method = "GET", body } = {}) => {
    requests.push(body ? [method, url, JSON.parse(body)] : [method, url]);
    return Response.json({ assignments: [], unregisteredCounted: [] });
  } };
  const card = (ids) => <LocationRolesCard auth={auth} apiBase={cabin} locationIds={ids} />;
  const { rerender } = render(card(["cabin", "home"]));
  const select = await screen.findByLabelText("Location");
  fireEvent.change(select, { target: { value: "home" } });

  rerender(card(["cabin", "home", "shed"]));
  expect([...select.options].map(o => o.value)).toEqual(["cabin", "home", "shed"]);
  expect(select.value).toBe("home");

  fireEvent.change(select, { target: { value: "shed" } });
  fireEvent.change(screen.getByLabelText("Person id"), { target: { value: "sample" } });
  fireEvent.click(screen.getByRole("button", { name: "Assign" }));
  await waitFor(() => expect(requests).toHaveLength(3));
  const url = `${cabin}/api/presence/roles`;
  expect(requests).toEqual([
    ["GET", url],
    ["PUT", url, { personId: "sample", location: "shed", roles: ["primary"] }],
    ["GET", url],
  ]);
});
