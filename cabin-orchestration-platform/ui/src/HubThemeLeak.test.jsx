import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { colorLiterals, styleBlocks } from "./cssColorLiterals.js";

// Same two places ThemeCatalogDrift.test.jsx looks: this app's CI image, then a full checkout.
const here = path.dirname(fileURLToPath(import.meta.url));
const hubPath = ["/family-hub/family-hub.html", path.join(here, "../../../family-hub/family-hub.html")].find(existsSync);

describe("color literal scan", () => {
  const literals = (css) => colorLiterals(css).map((f) => f.literal);

  it("sees literals in rules, nested rules, gradients, keyframes and fallbacks", () => {
    expect(literals(`
      .a { color: #fff; border: 1px solid rgba(255, 0, 0, .5) }
      @media (max-width: 9px) { .b { background: linear-gradient(white, black 50%) } }
      @keyframes k { from { box-shadow: 0 0 1px hsl(0 0% 0%) } }
      .c { color: var(--x, #abcdef); --local: #123456; }
    `)).toEqual(["#fff", "rgba(255, 0, 0, .5)", "white", "black", "hsl(0 0% 0%)", "#abcdef", "#123456"]);
  });

  it("allows :root variables and theme-scoped rules, and ignores what is not a color value", () => {
    expect(literals(`
      :root { --ink: #fff; }
      [data-theme="pacman"] .a { color: #f00 }
      #add, .white-space { white-space: nowrap; content: "#fff"; background: url(data:image/svg+xml,%23fff) }
      /* color: #000 */
    `)).toEqual([]);
  });

  it("does not excuse a base selector because it shares a list with a theme-scoped one", () => {
    expect(literals(`
      .a, [data-theme="pacman"] .b { color: #111 }
      .c:not([data-theme="pacman"]) { color: #222 }
      @media print { .d,
        [data-theme="signal"] .e { color: #333 } }
      [data-theme="signal"] :is(.f, .g), [data-theme="pacman"] .h { color: #444 }
      [data-theme="signal"] { .i, .j { color: #555 } }
    `)).toEqual(["#111", "#222", "#333"]);
  });

  it("still reports a literal that is not a variable inside :root", () => {
    expect(literals(":root { color: #fff; }")).toEqual(["#fff"]);
  });
});

describe("Family Hub base rules (W-236)", () => {
  it.skipIf(!hubPath)("write no color literal a theme could not repaint", () => {
    const html = readFileSync(hubPath, "utf8");
    const blocks = styleBlocks(html);
    expect(blocks.length).toBeGreaterThan(0);

    const leaks = blocks.flatMap(({ css, start }) => colorLiterals(css).map((f) =>
      `line ${html.slice(0, start + f.index).split("\n").length}: ${f.selector} { ${f.property}: ${f.literal} }`));

    expect(leaks, leaks.slice(0, 15).join("\n")).toHaveLength(0);
  });
});
