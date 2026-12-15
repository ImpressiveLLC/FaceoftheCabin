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

// Opacity fades text toward the ground, which the token contrast checks above cannot see (W-237 found three).
describe("Clean text faded with opacity (W-236)", () => {
  const cabinCss = readFileSync(path.join(here, "styles.css"), "utf8");
  const hubCss = styleBlocks(html).map((b) => b.css).join("\n");
  const rules = (css) => [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(([, selector, body]) => ({ selector: selector.trim(), body }));
  const names = (selector, target) => new RegExp(`${target}(?![\\w-])`).test(selector);
  const opacityIn = (list) => list.map((r) => r.body.match(/(?:^|[;\s])opacity\s*:\s*([\d.]+)/)?.[1]).filter(Boolean).pop();
  // A clean-scoped rule outranks the base rule; without either the text is solid.
  const effectiveOpacity = (css, target) => {
    const all = rules(css).filter((r) => names(r.selector, target));
    return Number(opacityIn(all.filter((r) => r.selector.startsWith('[data-theme="clean"]')))
      ?? opacityIn(all.filter((r) => !r.selector.includes("[data-theme"))) ?? 1);
  };
  const blend = (ink, ground, a) => "#" + [1, 3, 5]
    .map((i) => Math.round(parseInt(ink.slice(i, i + 2), 16) * a + parseInt(ground.slice(i, i + 2), 16) * (1 - a))
      .toString(16).padStart(2, "0")).join("");
  const v = THEMES.clean.vars;

  it.each([
    ["Cabin profile hint", cabinCss, "\\.mn-profile-hint", v["--text-dim"]],
    ["Family Hub brand line", hubCss, "#brand-sub", v["--accent"]],
    ["Family Hub kid expander", hubCss, "\\.kid-compact-expand", v["--accent"]],
  ])("%s keeps 4.5:1 as drawn", (_, css, target, ink) => {
    expect(rules(css).some((r) => names(r.selector, target))).toBe(true);
    for (const ground of [v["--bg"], v["--bg-secondary"]]) {
      const drawn = blend(ink, ground, effectiveOpacity(css, target));
      expect(contrastRatio(drawn, ground), `${drawn} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("theme menu at high zoom", () => {
  const css = readFileSync(path.join(here, "styles.css"), "utf8").replace(/\r\n/g, "\n");
  const rule = css.match(/^\.theme-dropdown \{[^}]*\}/m)[0];

  it("is bounded to the window and scrolls", () => {
    expect(rule).toMatch(/max-height: calc\(100d?vh - \d+px\)/);
    expect(rule).toContain("overflow-y: auto");
  });
});
