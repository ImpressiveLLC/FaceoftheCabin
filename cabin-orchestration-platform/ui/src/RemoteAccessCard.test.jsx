// Characterization of RemoteAccessCard before it moves out of App.jsx (W-245, Codex 7747230248 and 7748899460). These pin today's
// copy, order, keyboard and focus behaviour so the extraction cannot change it. The named export stays importable from ./App.jsx.
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RemoteAccessCard } from "./App.jsx";

const SSH = "Shell access over the private network: ssh <user>@<tailscale-name>. No SSH port is opened to the internet.";
const TAILSCALE = "Private network for the app, SSH and admin tools. Nothing is exposed to the internet.";
const CLOUDFLARE = "Public HTTPS address for chosen pages (sign-in, share links) through an outbound tunnel. No open ports.";

const chips = (container) => [...container.querySelectorAll(".meta-chips .meta-chip")].map((el) => el.textContent);
const notes = (container) => [...container.querySelectorAll(".remote-access-notes li")].map((li) => [li.querySelector("strong").textContent, li.textContent]);

describe("RemoteAccessCard", () => {
  afterEach(cleanup);

  it("shows no chips and no notes for an empty list, and still offers the clone steps", () => {
    const { container } = render(<RemoteAccessCard methods={[]} />);
    expect(container.querySelector(".meta-chips")).toBeNull();
    expect(chips(container)).toEqual([]);
    expect(container.querySelectorAll(".remote-access-notes li")).toHaveLength(0);
    expect(container.querySelector(".remote-access-notes")).not.toBeNull();   // the empty list element is still rendered
    expect(container.querySelector("details.remote-access-clone")).not.toBeNull();
  });

  it("keeps an unknown method as a chip only, with no note", () => {
    const { container } = render(<RemoteAccessCard methods={["WireGuard"]} />);
    expect(chips(container)).toEqual(["WireGuard"]);
    expect(notes(container)).toEqual([]);
  });

  it("keeps the given order for chips and for notes, and only the matching notes", () => {
    const { container } = render(<RemoteAccessCard methods={["Cloudflare Tunnel", "WireGuard", "Tailscale"]} />);
    expect(chips(container)).toEqual(["Cloudflare Tunnel", "WireGuard", "Tailscale"]);
    expect(notes(container)).toEqual([["Cloudflare Tunnel", `Cloudflare Tunnel — ${CLOUDFLARE}`], ["Tailscale", `Tailscale — ${TAILSCALE}`]]);
  });

  it("gives SSH via Tailscale the SSH note, not Tailscale's, and a plain Tailscale its own", () => {
    const { container } = render(<RemoteAccessCard methods={["SSH via Tailscale", "Tailscale"]} />);
    expect(notes(container)).toEqual([["SSH via Tailscale", `SSH via Tailscale — ${SSH}`], ["Tailscale", `Tailscale — ${TAILSCALE}`]]);
  });

  it("renders a chip per entry as given (no de-duplication or trimming here)", () => {
    const { container } = render(<RemoteAccessCard methods={["Tailscale", "Tailscale"]} />);
    expect(chips(container)).toEqual(["Tailscale", "Tailscale"]);
  });

  it("names its summary 'Connect a new clone' and starts collapsed", () => {
    const { container } = render(<RemoteAccessCard methods={["Tailscale"]} />);
    const summary = screen.getByText("Connect a new clone");
    expect(summary.tagName).toBe("SUMMARY");
    expect(summary.closest("details").hasAttribute("open")).toBe(false);
    expect(container.querySelectorAll("details")).toHaveLength(1);
  });

  // jsdom has no keyboard activation for <summary>: the browser turns Enter and Space into a click, so activation is a click here and
  // the real keys are pressed in a real browser in e2e/remote-access.spec.js.
  it("opens and closes on activation, keeping focus on the summary", () => {
    render(<RemoteAccessCard methods={["Tailscale"]} />);
    const summary = screen.getByText("Connect a new clone");
    const details = summary.closest("details");
    summary.focus();
    for (const expected of [true, false, true, false]) {
      fireEvent.click(summary);
      expect(details.hasAttribute("open")).toBe(expected);
      expect(document.activeElement).toBe(summary);
    }
  });

  it("keeps the open state, the focus and the content when it renders again", () => {
    const { rerender } = render(<RemoteAccessCard methods={["Tailscale"]} />);
    const summary = screen.getByText("Connect a new clone");
    summary.focus();
    fireEvent.click(summary);
    const before = summary.closest("details").textContent;
    rerender(<RemoteAccessCard methods={["Tailscale"]} />);
    const after = screen.getByText("Connect a new clone");
    expect(after).toBe(summary);                                          // same element, not remounted
    expect(after.closest("details").hasAttribute("open")).toBe(true);
    expect(document.activeElement).toBe(summary);
    expect(after.closest("details").textContent).toBe(before);
    rerender(<RemoteAccessCard methods={["Tailscale", "SSH via Tailscale"]} />);   // new methods: the clone block is untouched
    expect(screen.getByText("Connect a new clone").closest("details").hasAttribute("open")).toBe(true);
  });

  it("has its headings, steps and command in the documented order", () => {
    const { container } = render(<RemoteAccessCard methods={[]} />);
    const clone = container.querySelector("details.remote-access-clone");
    expect([...clone.querySelectorAll("h4")].map((h) => h.textContent)).toEqual(["Before you start", "Run on the clone's host", "Change before running", "Then"]);
    expect(clone.querySelectorAll("ul.remote-access-steps")).toHaveLength(2);
    expect(clone.querySelectorAll("ol.remote-access-steps li")).toHaveLength(4);
    expect(clone.querySelector("code.code-block.code-block-scroll").textContent.split("\n")).toHaveLength(4);
  });

  it("is a named export of App.jsx and uses the one MetaChips markup", async () => {
    const app = await import("./App.jsx");
    expect(typeof app.RemoteAccessCard).toBe("function");
    const { container } = render(<RemoteAccessCard methods={["A", "B"]} />);
    expect(container.querySelectorAll(".meta-chips")).toHaveLength(1);
    expect(container.querySelector(".meta-chips").children).toHaveLength(2);
  });
});
