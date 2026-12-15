import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { THEMES, resolveInitialThemeId } from "./ThemeProvider.jsx";
import { familyHubThemes } from "./attentionTokens.js";
import { contrastRatio } from "./surfaceLayers.js";
import { colorLiterals, styleBlocks } from "./cssColorLiterals.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const hubPath = ["/family-hub/family-hub.html", path.join(here, "../../../family-hub/family-hub.html")].find(existsSync);
const html = hubPath ? readFileSync(hubPath, "utf8") : "";

describe("Clean theme (W-236)", () => {
  it("is selectable, is not the default, and leaves saved selections alone", () => {
    expect(THEMES.clean.label).toBe("Clean");
    expect(resolveInitialThemeId(new URLSearchParams(), null)).toBe("modern");
    expect(resolveInitialThemeId(new URLSearchParams(), "signal")).toBe("signal");
    expect(resolveInitialThemeId(new URLSearchParams("theme=clean"), "signal")).toBe("clean");
  });

  it("keeps every text color readable on its own surfaces", () => {
    const v = THEMES.clean.vars;
    for (const ink of ["--text", "--text-muted", "--text-dim", "--accent", "--success", "--warning", "--danger"]) {
      for (const ground of ["--bg", "--bg-secondary", "--bg-tertiary"]) {
        expect(contrastRatio(v[ink], v[ground]), `${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("repaints every color variable the Family Hub base rules use", () => {
    const css = styleBlocks(html).map((b) => b.css).join("\n");
    const used = new Set([...html.matchAll(/var\((--c-[a-z0-9-]+)\)/g)].map((m) => m[1]));
    const block = css.match(/:root\[data-theme="clean"\]\s*\{([^}]*)\}/)[1];
    const painted = new Set([...block.matchAll(/(--c-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    expect([...used].filter((n) => !painted.has(n))).toEqual([]);
  });

  it("sets the same Family Hub variables as modern, which keeps none behind on a theme switch", () => {
    const hub = familyHubThemes(html);
    expect(Object.keys(hub.clean.vars).sort()).toEqual(Object.keys(hub.modern.vars).sort());
  });
});

describe("Family Hub colors outside its style blocks (W-236)", () => {
  it("markup built in script writes no color literal into a style attribute", () => {
    const found = [...html.matchAll(/style="[^"\n]*?(?:color|background|border)[a-z-]*:[^";]*?(?<!var\()(#[0-9a-fA-F]{3,8}\b|rgba?\([\d., ]+\))/g)]
      .map((m) => m[0]);
    expect(found).toEqual([]);
  });

  // Left unchecked on purpose: the pong game draws its own sky and keeps its own chrome; the other two only declare
  // font faces. Every other sheet the page links must be there to be read, or this fails.
  const EXEMPT = ["unicorn-pong.css", "css2.css", "fonts/retro-fonts.css"];

  it("linked stylesheets are all present and write no color literal", () => {
    const sheets = [...html.matchAll(/<link\b[^>]*?href="(?:\.\/)?([^":]+?\.css)(?:\?[^"]*)?"/g)].map((m) => m[1]);
    expect(sheets).toEqual(expect.arrayContaining(["hub-activities.css", "kiosk.css", "unicorn-pong-entry.css"]));
    const required = sheets.filter((name) => !EXEMPT.includes(name));
    expect(required.filter((name) => !existsSync(path.join(path.dirname(hubPath), name)))).toEqual([]);
    for (const name of required) {
      const css = readFileSync(path.join(path.dirname(hubPath), name), "utf8");
      expect(colorLiterals(css).map((f) => `${name}: ${f.selector} ${f.literal}`)).toEqual([]);
    }
  });
});
