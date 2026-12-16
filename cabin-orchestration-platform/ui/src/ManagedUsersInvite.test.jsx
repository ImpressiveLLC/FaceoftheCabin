// Invite feedback: "Invite sent." only for HTTP success with {sent: true}. The endpoint also answers 200 with {error}.
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ManagedUsersCard } from "./ManagedUsersCard.jsx";

afterEach(cleanup);

const user = { id: "u1", name: "Sample Person", email: "sample@example.invalid", role: "VIEWER", active: true };
const reply = (status, text) => () => Promise.resolve(new Response(text, { status }));
const GENERIC = "Could not confirm that the invite was sent.";

async function invite(answer) {
  const authedFetch = vi.fn((url) => url.endsWith("/invite")
    ? answer()
    : Promise.resolve(new Response(JSON.stringify([user]), { status: 200 })));
  render(<ManagedUsersCard auth={{ authedFetch }} apiBase="http://api.test" />);
  fireEvent.click(await screen.findByRole("button", { name: "Invite" }));
  return authedFetch;
}

it.each([
  ["503 with an empty body", reply(503, ""), GENERIC],
  ["a rejected request", () => Promise.reject(new TypeError("offline")), GENERIC],
  ["200 with an empty body", reply(200, ""), GENERIC],
  ["200 with an unparseable body", reply(200, "<html>"), GENERIC],
  ["200 with JSON null", reply(200, "null"), GENERIC],
  ["200 without sent", reply(200, "{}"), GENERIC],
  ["200 with sent as a string", reply(200, '{"sent":"true"}'), GENERIC],
  ["200 with a non-text error", reply(200, '{"error":{"code":1}}'), GENERIC],
  ["503 claiming sent", reply(503, '{"sent":true}'), GENERIC],
  ["200 with a server error message", reply(200, '{"error":"The email could not be sent."}'), "The email could not be sent."],
  ["403 with a server error message", reply(403, '{"error":"Administrators only."}'), "Administrators only."],
  ["an error beside sent: the error wins", reply(200, '{"sent":true,"error":"Account is deactivated."}'), "Account is deactivated."],
  ["sent beside an empty error", reply(200, '{"sent":true,"error":""}'), GENERIC],
  ["sent beside an object error", reply(200, '{"sent":true,"error":{"code":1}}'), GENERIC],
  ["sent beside a null error", reply(200, '{"sent":true,"error":null}'), GENERIC],
  ["sent beside a numeric error", reply(200, '{"sent":true,"error":0}'), GENERIC],
  ["sent beside a false error", reply(200, '{"sent":true,"error":false}'), GENERIC],
  ["sent beside a whitespace error", reply(200, '{"sent":true,"error":"   "}'), GENERIC],
  ["200 with a whitespace-only error", reply(200, '{"error":"   "}'), GENERIC],
])("%s is shown as a failure", async (_, answer, message) => {
  const authedFetch = await invite(answer);
  const shown = await screen.findByText(message);
  expect(shown.className).toContain("action-error");
  expect(screen.queryByText("Invite sent.")).toBeNull();
  expect(authedFetch.mock.calls.filter(([url]) => url.endsWith("/invite"))).toEqual([
    ["http://api.test/api/managed-users/u1/invite", { method: "POST" }],
  ]);
});

it("HTTP 200 with sent true is shown as sent", async () => {
  await invite(reply(200, '{"sent":true}'));
  expect((await screen.findByText("Invite sent.")).className).not.toContain("action-error");
});
