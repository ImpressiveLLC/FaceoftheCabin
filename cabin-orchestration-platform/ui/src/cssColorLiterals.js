/**
 * W-236: finds the color literals written directly into a stylesheet's rules. A light theme can only repaint what goes
 * through a variable. Allowed: variable definitions in :root, and rules scoped to one theme with [data-theme=...].
 */
const LITERAL = /#[0-9a-fA-F]{3,8}(?![\w-])|\b(?:rgba?|hsla?)\([^()]*\)|(?<![-\w.])(?:white|black)(?![-\w(])/g;

/** Replaces comments, strings and url(...) with spaces, so positions stay true and nothing inside them counts. */
function mask(css) {
  return css.replace(/\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/url\(\s*[^)\s]*\s*\)/g, (m) => m.replace(/[^\n]/g, " "));
}

/** The selectors of a comma-separated list; a comma inside :is(...) or [...] does not split. */
function selectorList(selector) {
  const parts = [""];
  let depth = 0;
  for (const c of selector) {
    if (c === "(" || c === "[") depth += 1;
    else if (c === ")" || c === "]") depth -= 1;
    if (c === "," && depth === 0) parts.push("");
    else parts[parts.length - 1] += c;
  }
  return parts;
}

/** True when every selector of the list only matches under a theme. :not([data-theme=...]) is the opposite of that. */
const themeScoped = (selector) =>
  !selector.startsWith("@") && selectorList(selector).every((s) => s.replace(/:not\([^()]*\)/g, "").includes("[data-theme"));

export function colorLiterals(css) {
  const masked = mask(css);
  const found = [];
  const selectors = [];
  let start = 0;
  let depth = 0;
  const declaration = (end) => {
    const text = masked.slice(start, end);
    const colon = text.indexOf(":");
    if (colon < 0 || selectors.length === 0) return;
    const property = text.slice(0, colon).trim();
    const themed = selectors.some(themeScoped);
    const rootVariable = property.startsWith("--") && selectors.at(-1) === ":root";
    if (themed || rootVariable) return;
    for (const match of text.slice(colon + 1).matchAll(LITERAL)) {
      const index = start + colon + 1 + match.index;
      found.push({ index, property, selector: selectors.at(-1), literal: css.slice(index, index + match[0].length) });
    }
  };
  for (let i = 0; i < masked.length; i += 1) {
    const c = masked[i];
    if (c === "(") depth += 1;
    else if (c === ")") depth -= 1;
    else if (depth > 0) continue;
    else if (c === "{") {
      selectors.push(masked.slice(start, i).trim().replace(/\s+/g, " "));
      start = i + 1;
    } else if (c === ";" || c === "}") {
      declaration(i);
      if (c === "}") selectors.pop();
      start = i + 1;
    }
  }
  return found;
}

/** The page's own style blocks, with where each starts. A block a sign-in library injected is not ours. */
export function styleBlocks(html) {
  return [...html.matchAll(/<style(?![^>]*googleidentityservice)[^>]*>([\s\S]*?)<\/style>/g)]
    .map((m) => ({ css: m[1], start: m.index + m[0].indexOf(">") + 1 }));
}
