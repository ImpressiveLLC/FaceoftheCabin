import { readPreference, savePreference } from "./optionalPreferences";
/**
 * ThemeProvider — independently-selectable palette + font presets.
 *
 * Presets: Modern (default), Attention (W-110 status palette and cues), Signal (near-black HA-wall-panel look, one teal accent), Impressive (matches impressive.llc's live
 * palette, added 2026-08-21 for cross-site continuity), LCARS, Monolith,
 * Bluefin-mono, Mad Science, Deep Space, 80s Neon, Pac-Man,
 * Asteroid City -- same 12-preset catalog as
 * family-hub.html's own THEMES object (kept in sync manually as of
 * 2026-08-07; see docs/ontology.yaml's theme_preference entry for the
 * cross-app drift this file and family-hub.html are both prone to --
 * ThemeCatalogDrift.test.jsx is the automated guard).
 * Persisted to localStorage under key "cabin-theme".
 *
 * Usage:
 *   Wrap <App/> with <ThemeProvider>
 *   Call useTheme() anywhere to get { theme, setTheme, themes }
 *   CSS custom properties are stamped on <html> — use var(--bg) etc. in styles.
 */

import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { surfaceLayerVars } from "./surfaceLayers.js";
import { Palette } from "lucide-react";

// ─── Theme definitions ──────────────────────────────────────────────────────
export const THEMES = {
  modern: {
    id: "modern",
    label: "Modern",
    vars: {
      "--bg":           "#0d1117",
      "--bg-secondary": "#161b22",
      "--bg-tertiary":  "#21262d",
      "--surface":      "#161b22",
      "--border":       "#21262d",
      "--border-focus": "#1f6feb",
      "--text":         "#e6edf3",
      "--text-muted":   "#8b949e",
      "--text-dim":     "#6e7681",
      "--accent":       "#1f6feb",
      "--accent-hover": "#388bfd",
      "--success":      "#3fb950",
      "--warning":      "#d29922",
      "--danger":       "#f85149",
      "--font-display": "'Inter', system-ui, sans-serif",
      "--font-mono":    "'JetBrains Mono', 'Fira Code', monospace",
      "--radius":       "10px",
      "--radius-sm":    "6px",
      // Attention status layer (W-110, matrix: docs/governance/proposals/2026-10-26-w109-attention-presentation-matrix.md).
      // Separate from --layer-N-* and --danger. Same values in family-hub.html; checked by attentionTokens.js.
      "--attn-normal": "#2093e8", "--attn-normal-ink": "#0b0f14",
      "--attn-watch": "#fbe729", "--attn-watch-ink": "#0b0f14",
      "--attn-alert": "#f75c3e", "--attn-alert-ink": "#0b0f14",
      "--attn-cue-scale": "1",
    },
    // Layer hues, largest object -> smallest (see surfaceLayers.js / docs Visual system).
    layers: { hues: ['--accent-hover', '--text', '--success'] },
  },

  // Signal (2026-10-29, rebuilt the same day from Nate's reference dashboards: the "Signal Room" Home Assistant wall
  // panel). Blue-black ground, flat square cells with white-at-7% hairlines, ONE neon-green accent that doubles as
  // "live/online", and readings coloured by meaning (orange heat, cyan water, amber power, red trouble). Outfit carries
  // titles and the tracked 9px labels (a light weight for the big numerals), IBM Plex Mono carries readings. Fonts are
  // bundled (public/fonts, OFL), never fetched. Glow only on Normal and neutral elements, never on Watch or Alert (MA-16, W-124). The W-109 cues apply to
  // this theme only (styles.css, <attention-cues>); the three --attn-* hues came from the W-111 search over this
  // theme's own surfaces, and the neon display colours are separate from them. Same values and id in family-hub.html
  // (ThemeCatalogDrift.test.jsx).
  signal: {
    id: "signal",
    label: "Signal",
    vars: {
      "--bg":           "#04070f",
      "--bg-secondary": "#0a0e17",
      "--bg-tertiary":  "#0f121b",
      "--surface":      "#0a0e17",
      "--border":       "#161b26",
      "--border-focus": "#39ff14",
      "--text":         "#eef4fb",
      "--text-muted":   "#7a8497",
      "--text-dim":     "#6b7487",
      "--accent":       "#39ff14",
      "--accent-hover": "#7dff5e",
      "--success":      "#39ff14",
      "--warning":      "#ffb90c",
      "--danger":       "#ff2a36",
      "--font-display": "'Outfit', system-ui, sans-serif",
      "--font-ui":      "'Outfit', system-ui, sans-serif",
      "--font-mono":    "'IBM Plex Mono', 'JetBrains Mono', monospace",
      "--radius":       "0px",
      "--radius-sm":    "2px",
      // Data hues sampled from the reference dashboard (neon green is --accent): heat orange, bed amber (--warning),
      // chamber cyan, trouble red (--danger). Used for readings and their underline bars.
      "--signal-heat":  "#ff5b30",
      "--signal-cool":  "#15ddff",
      "--signal-amber": "#ffc222",
      "--signal-power": "#f86800",
      // Attention status layer (W-110, matrix: docs/governance/proposals/2026-10-26-w109-attention-presentation-matrix.md).
      // Separate from --layer-N-* and --danger. Same values in family-hub.html; checked by attentionTokens.js.
      "--attn-normal": "#84a21b", "--attn-normal-ink": "#04070f",
      "--attn-watch": "#fed51b", "--attn-watch-ink": "#04070f",
      "--attn-alert": "#cf1a05", "--attn-alert-ink": "#ffffff",
      "--attn-cue-scale": "1",
    },
    // Hairline, almost-neutral edges and flat fills: no shadow, one-pixel widths, little hue in the edge.
    layers: { hues: ['--text-muted', '--text', '--accent'], shadow: 'none', edgeHue: 0.22, tints: [0.04, 0.05, 0.06] },
  },

  // Matches impressive.llc's actual live palette (2026-08-21, sampled
  // directly from the deployed site's computed styles -- body background,
  // text color, and its one CSS custom property, --accent: #2121de -- not
  // guessed). impressive.llc uses no custom webfont, just the system-ui
  // stack, matched here rather than substituting a branded typeface it
  // doesn't actually use. warning/danger weren't directly observed on the
  // page (only --accent and a green success/status color were) -- reused
  // from Modern's values as a reasonable default until/unless the org site
  // defines its own.
  impressive: {
    id: "impressive",
    label: "Impressive",
    vars: {
      "--bg":           "#090b10",
      "--bg-secondary": "#0f1219",
      "--bg-tertiary":  "#111722",
      "--surface":      "#0d121a",
      "--border":       "#17222f",
      "--border-focus": "#2121de",
      "--text":         "#eff0ec",
      "--text-muted":   "#989d9e",
      "--text-dim":     "#6b7072",
      "--accent":       "#2121de",
      "--accent-hover": "#3d3dff",
      "--success":      "#34d35d",
      "--warning":      "#d29922",
      "--danger":       "#ef4444",
      "--font-display": "ui-sans-serif, system-ui, -apple-system, sans-serif",
      "--font-mono":    "'JetBrains Mono', 'Fira Code', monospace",
      "--radius":       "10px",
      "--radius-sm":    "6px",
      // Deep Space's tab back-lit glow recipe, in this theme's electric blue.
      "--selected-glow": "0 0 8px #3d3dff, 0 0 24px #3d3dff40",
      "--selected-color": "#3d3dff",
      // Attention status layer (W-110, matrix: docs/governance/proposals/2026-10-26-w109-attention-presentation-matrix.md).
      // Separate from --layer-N-* and --danger. Same values in family-hub.html; checked by attentionTokens.js.
      "--attn-normal": "#6091dd", "--attn-normal-ink": "#0b0f14",
      "--attn-watch": "#fee72b", "--attn-watch-ink": "#0b0f14",
      "--attn-alert": "#fc5955", "--attn-alert-ink": "#0b0f14",
      "--attn-cue-scale": "1",
    },
    // Layer hues, largest object -> smallest (see surfaceLayers.js / docs Visual system).
    layers: { hues: ['--accent-hover', '--text-muted', '--text'] },
  },

  lcars: {
    id: "lcars",
    label: "LCARS",
    vars: {
      // Black all the way down, like the control panels themselves: page,
      // panels and cards share the default background and are told apart by
      // their colored edges. --bg-tertiary is only the hover / pressed shade
      // (a neutral grey, so it adds no color of its own).
      "--bg":           "#000000",
      "--bg-secondary": "#000000",
      "--bg-tertiary":  "#1a1a1a",
      "--surface":      "#000000",
      // Okudagrams "complete set" colors. Orange stays the primary (accent,
      // active tab outline, buttons, panel edges); reading text is peach and the
      // rest comes from the set's lavender / periwinkle / blue / yellow so a
      // screen is no longer orange on black end to end.
      "--title-color":  "#99ccff",   // light blue: page titles AND tab labels
      "--table-head":   "#ffff9c",   // pale yellow: table header cells
      "--border":       "#646dcc",   // periwinkle: structure lines
      "--border-focus": "#ff9c00",
      "--text":         "#ffcc99",   // peach
      "--text-muted":   "#cc99cc",   // lavender
      "--text-dim":     "#9c9cff",   // light periwinkle
      "--accent":       "#ff9c00",   // LCARS orange
      "--accent-hover": "#f7bd5a",   // gold
      "--accent-2":     "#cc99cc",   // lavender: second layer
      "--accent-3":     "#99ccff",   // light blue: third layer
      "--success":      "#99cc00",
      "--warning":      "#ffcc00",
      "--danger":       "#cc0000",
      "--font-display": "'Antonio', 'Orbitron', 'Arial Narrow', sans-serif",
      "--font-mono":    "'Share Tech Mono', monospace",
      "--radius":       "18px",
      "--radius-sm":    "4px",
      // Attention status layer (W-110, matrix: docs/governance/proposals/2026-10-26-w109-attention-presentation-matrix.md).
      // Separate from --layer-N-* and --danger. Same values in family-hub.html; checked by attentionTokens.js.
      "--attn-normal": "#4da2d5", "--attn-normal-ink": "#0b0f14",
      "--attn-watch": "#faf775", "--attn-watch-ink": "#0b0f14",
      "--attn-alert": "#fb574b", "--attn-alert-ink": "#0b0f14",
      "--attn-cue-scale": "1",
    },
    // Layer hues, largest object -> smallest (see surfaceLayers.js / docs Visual system).
    // Panels orange, cards lavender, tiles light blue, all on black (no fill
    // tint); tab labels take the title color, their outline stays orange.
    layers: { hues: ['--accent', '--accent-2', '--accent-3'], tab: '--title-color', edgeHue: 0.9, tints: [0, 0, 0] },
  },

  monolith: {
    id: "monolith",
    label: "Monolith",
    vars: {
      "--bg":           "#0a0a0a",
      "--bg-secondary": "#111111",
      "--bg-tertiary":  "#1a1a1a",
      "--surface":      "#111111",
      "--border":       "#2a2a2a",
      "--border-focus": "#555555",
      "--text":         "#cccccc",
      "--text-muted":   "#666666",
      "--text-dim":     "#444444",
      "--accent":       "#444444",
      "--accent-hover": "#666666",
      "--success":      "#448844",
      "--warning":      "#886644",
      "--danger":       "#884444",
      "--font-display": "'IBM Plex Mono', 'Courier New', monospace",
      "--font-mono":    "'IBM Plex Mono', monospace",
      "--radius":       "2px",
      "--radius-sm":    "1px",
      // Attention status layer (W-110, matrix: docs/governance/proposals/2026-10-26-w109-attention-presentation-matrix.md).
      // Separate from --layer-N-* and --danger. Same values in family-hub.html; checked by attentionTokens.js.
      "--attn-normal": "#7692b8", "--attn-normal-ink": "#0b0f14",
      "--attn-watch": "#fee07b", "--attn-watch-ink": "#0b0f14",
      "--attn-alert": "#eb6660", "--attn-alert-ink": "#0b0f14",
      "--attn-cue-scale": "1",
    },
    // Layer hues, largest object -> smallest (see surfaceLayers.js / docs Visual system).
    layers: { hues: ['--text-muted', '--text', '--success'] },
  },

  bluefin: {
    id: "bluefin",
    label: "Bluefin-mono",
    vars: {
      "--bg":           "#0a0f1a",
      "--bg-secondary": "#0f1929",
      "--bg-tertiary":  "#162035",
      "--surface":      "#0f1929",
      "--border":       "#1e3050",
      "--border-focus": "#4080c0",
      "--text":         "#a0c8f0",
      "--text-muted":   "#608ab0",
      "--text-dim":     "#3a5570",
      "--accent":       "#2060a0",
      "--accent-hover": "#4080c0",
      "--success":      "#40a080",
      "--warning":      "#a09040",
      "--danger":       "#a04040",
      "--font-display": "'Roboto Mono', 'JetBrains Mono', monospace",
      "--font-mono":    "'Roboto Mono', monospace",
      "--radius":       "6px",
      "--radius-sm":    "3px",
      // Attention status layer (W-110, matrix: docs/governance/proposals/2026-10-26-w109-attention-presentation-matrix.md).
      // Separate from --layer-N-* and --danger. Same values in family-hub.html; checked by attentionTokens.js.
      "--attn-normal": "#499ca4", "--attn-normal-ink": "#0b0f14",
      "--attn-watch": "#f5e64e", "--attn-watch-ink": "#0b0f14",
      "--attn-alert": "#f36152", "--attn-alert-ink": "#0b0f14",
      "--attn-cue-scale": "1",
    },
    // Layer hues, largest object -> smallest (see surfaceLayers.js / docs Visual system).
    layers: { hues: ['--accent-hover', '--text', '--success'] },
  },

  madscience: {
    id: "madscience",
    label: "Mad Science",
    vars: {
      "--bg":           "#050508",
      "--bg-secondary": "#0d0a1a",
      "--bg-tertiary":  "#130f25",
      "--surface":      "#0d0a1a",
      "--border":       "#1a2e12",
      "--border-focus": "#39ff14",
      "--text":         "#c8ffb0",
      "--text-muted":   "#5a8050",
      "--text-dim":     "#3a5530",
      "--accent":       "#39ff14",
      "--accent-hover": "#bf00ff",
      "--accent-2":     "#bf00ff",
      "--success":      "#39ff14",
      "--warning":      "#f5f500",
      "--danger":       "#ff006e",
      "--font-display": "'Share Tech Mono', 'Courier New', monospace",
      "--font-mono":    "'Courier New', monospace",
      "--radius":       "2px",
      "--radius-sm":    "1px",
      "--glow-green":   "0 0 8px #39ff14, 0 0 20px #39ff1440",
      "--glow-purple":  "0 0 8px #bf00ff, 0 0 20px #bf00ff40",
      // Attention status layer (W-110, matrix: docs/governance/proposals/2026-10-26-w109-attention-presentation-matrix.md).
      // Separate from --layer-N-* and --danger. Same values in family-hub.html; checked by attentionTokens.js.
      "--attn-normal": "#3ca3c3", "--attn-normal-ink": "#0b0f14",
      "--attn-watch": "#eefe3b", "--attn-watch-ink": "#0b0f14",
      "--attn-alert": "#fe439d", "--attn-alert-ink": "#0b0f14",
      "--attn-cue-scale": "1",
    },
    // Layer hues, largest object -> smallest (see surfaceLayers.js / docs Visual system).
    layers: { hues: ['--accent', '--accent-2', '--warning'] },
  },

  deepspace: {
    id: "deepspace",
    label: "Deep Space",
    vars: {
      "--bg":           "#080a0f",   // void hull — matte deep black
      "--bg-secondary": "#111520",   // console surface
      "--bg-tertiary":  "#161c2e",   // elevated panel
      "--surface":      "#111520",
      "--border":       "#21283b",   // zero-tolerance bezel seam
      "--border-focus": "#00a3ff",   // data-cyan status readout
      "--text":         "#ffffff",   // starlight-pure
      "--text-muted":   "#8e8e93",   // starlight-dim
      "--text-dim":     "#4a4f5e",
      "--accent":       "#00a3ff",   // primary computer status blue
      "--accent-hover": "#33b8ff",
      "--success":      "#00a3ff",   // cyan = nominal / operational
      "--warning":      "#ff9500",   // data-amber secondary grid
      "--danger":       "#ff2d55",   // HAL 9000 eye — luminous red
      "--font-display": "'Chakra Petch', 'Helvetica Neue', sans-serif",
      "--font-mono":    "'Share Tech Mono', monospace",
      "--radius":       "0px",       // rectilinear — no curves in space
      "--radius-sm":    "0px",
      "--glow-hal":     "0 0 8px #ff2d55, 0 0 24px #ff2d5540",
      "--glow-cyan":    "0 0 8px #00a3ff, 0 0 20px #00a3ff40",
      // Same back-lit glow and HAL red as the active tab, on selected data.
      "--selected-glow": "0 0 8px #ff2d55, 0 0 24px #ff2d5540",
      "--selected-color": "#ff2d55",
      // Attention status layer (W-110, matrix: docs/governance/proposals/2026-10-26-w109-attention-presentation-matrix.md).
      // Separate from --layer-N-* and --danger. Same values in family-hub.html; checked by attentionTokens.js.
      "--attn-normal": "#0a95cf", "--attn-normal-ink": "#0b0f14",
      "--attn-watch": "#f4e131", "--attn-watch-ink": "#0b0f14",
      "--attn-alert": "#f45172", "--attn-alert-ink": "#0b0f14",
      "--attn-cue-scale": "1",
    },
    // Layer hues, largest object -> smallest (see surfaceLayers.js / docs Visual system).
    // Cards are a bold dark gray, not amber: no orange or brown edge in Deep Space.
    layers: { hues: ['--accent', '--text-dim', '--text'], widths: ['1px', '2px', '1px'] },
  },

  // neon80s and pacman added 2026-08-07 -- FOUND that session (see
  // docs/ontology.yaml's theme_preference entry and
  // docs/EXECUTION_PLAN_2026-08-07_template-theme-camera.md §2c/2d):
  // family-hub.html had these two presets and this file didn't, real
  // cross-app theme-catalog drift, not by design. Palette translated from
  // family-hub's THEMES entries of the same id into this file's own CSS
  // var names using the mapping already consistent across every other
  // paired theme here: family --night->--bg, --gold->--accent/--border-focus,
  // --teal->--success, --rose->--danger, --cream->--text. Not a byte-for-byte
  // port (family-hub's vars are a different, glass-morphism-oriented set),
  // but the same palette and vibe.
  neon80s: {
    id: "neon80s",
    label: "80s Neon",
    vars: {
      "--bg":           "#0d0221",
      "--bg-secondary": "#170a35",
      "--bg-tertiary":  "#20114a",
      "--surface":      "#170a35",
      "--border":       "#4a2270",
      "--border-focus": "#add8e6",
      "--text":         "#f6f0ff",
      "--text-muted":   "#b9a0d9",
      "--text-dim":     "#7a5a9e",
      "--accent":       "#ff2dd4",
      "--accent-hover": "#ff5fe0",
      "--accent-2":     "#add8e6",
      "--success":      "#7fffd4",
      "--warning":      "#ffff66",
      "--danger":       "#ff858a",
      "--font-display": "'Monoton', 'Chakra Petch', sans-serif",
      "--font-ui":      "'Baumans', 'Oxanium', sans-serif",
      "--font-mono":    "ui-monospace, monospace",
      "--radius":       "2px",
      "--radius-sm":    "1px",
      "--glow-neon":    "0 0 8px #ff2dd4, 0 0 24px #ff2dd440",
      // Attention status layer (W-110, matrix: docs/governance/proposals/2026-10-26-w109-attention-presentation-matrix.md).
      // Separate from --layer-N-* and --danger. Same values in family-hub.html; checked by attentionTokens.js.
      "--attn-normal": "#2f8ff6", "--attn-normal-ink": "#0b0f14",
      "--attn-watch": "#f7ec2a", "--attn-watch-ink": "#0b0f14",
      "--attn-alert": "#fd5a4a", "--attn-alert-ink": "#0b0f14",
      "--attn-cue-scale": "1",
    },
    // Layer hues, largest object -> smallest (see surfaceLayers.js / docs Visual system).
    layers: { hues: ['--accent', '--accent-2', '--warning'], shadow: 'glow', tab: '--warning' },
  },

  pacman: {
    id: "pacman",
    label: "Pac-Man",
    vars: {
      "--bg":           "#000000",
      "--bg-secondary": "#0a0a14",
      "--bg-tertiary":  "#12122a",
      "--surface":      "#0a0a14",
      "--border":       "#2121de",
      "--border-focus": "#ffff00",
      "--text":         "#ffffff",
      "--text-muted":   "#cccccc",
      "--text-dim":     "#888888",
      "--accent":       "#ffff00",
      "--accent-hover": "#ffff66",
      "--success":      "#00ffde",
      "--warning":      "#ffaa00",
      "--danger":       "#ff0000",
      "--font-display": "'Crackman', system-ui, sans-serif",
      "--font-ui":      "'VT323', monospace",
      "--font-mono":    "'VT323', 'Share Tech Mono', monospace",
      "--radius":       "16px",
      "--radius-sm":    "8px",
      // Deep Space's tab back-lit glow recipe, in this theme's yellow.
      "--selected-glow": "0 0 8px #ffff00, 0 0 24px #ffff0040",
      "--selected-color": "#ffff00",
      // Attention status layer (W-110, matrix: docs/governance/proposals/2026-10-26-w109-attention-presentation-matrix.md).
      // Separate from --layer-N-* and --danger. Same values in family-hub.html; checked by attentionTokens.js.
      "--attn-normal": "#1674ca", "--attn-normal-ink": "#ffffff",
      "--attn-watch": "#fbb50f", "--attn-watch-ink": "#0b0f14",
      "--attn-alert": "#f03336", "--attn-alert-ink": "#0b0f14",
      "--attn-cue-scale": "1",
    },
    // Layer hues, largest object -> smallest (see surfaceLayers.js / docs Visual system).
    layers: { hues: ['--accent', '--success', '--warning'] },
  },

  // Reworked 2026-08-19 (user report, with screenshot + the film's own
  // reference color swatch): the first pass's card surface (#f9f5eb,
  // near-white) didn't actually blend with the turquoise background --
  // family-hub.html's hardcoded rgba(75,200,200,...) card colors were the
  // real culprit there (see that file's own comment) -- but this app's
  // highway-sign yellow (--bg-tertiary) and broad terracotta accent usage
  // weren't drawn from the film's own palette at all, just an approximation.
  // Rebuilt from the user-supplied swatch (an actual Asteroid City still):
  // deep sky turquoise stays the page background as requested; "larger UI
  // element boxes... across the site" get desert sand (unmistakably
  // different from teal in both hue and lightness, not just a low-opacity
  // tint of it) as the primary surface and dusty sage as the secondary/
  // hover tier -- the sky/ground/foliage layering the reference image
  // itself uses. Blazing orange is reserved for --accent only (primary
  // actions, focus, "today"-class highlights) per "a minimal amount of
  // navajo red as accent" -- every rounded control border (--border-focus)
  // uses the more muted sun-baked rust instead, so orange doesn't spread
  // across every input/button on the page.
  asteroidcity: {
    id: "asteroidcity",
    label: "Asteroid City",
    vars: {
      "--bg":           "#009ca6", // Deep Sky Turquoise
      "--bg-secondary": "#dcb881", // Desert Sand -- primary card/box surface
      "--bg-tertiary":  "#608c4a", // Cactus Green -- secondary/hover surface (2026-08-19: same green Family Hub's schedule/legend and secondary UI tier now use, so "the green from calendar" reads as one consistent color across both apps, not two different greens that happen to look similar)
      "--surface":      "#ffffff",
      "--border":       "#1f3438", // deep matte charcoal signage outline
      "--border-focus": "#ad7154", // Sun-Baked Rust -- everyday control borders (muted, not the accent)
      "--text":         "#1f3438",
      "--text-muted":   "#3f7166", // Sage Shadow
      "--text-dim":     "#5c7d74",
      "--accent":       "#e34e24", // Blazing Orange -- minimal, high-impact accent only
      "--accent-hover": "#c98f5c", // Muted Terracotta
      "--success":      "#608c4a", // Cactus Green
      "--warning":      "#ad7154", // Sun-Baked Rust
      "--danger":       "#b33a2b",
      // Three-tier typography, approved 2026-08-19 (matches family-hub.html's
      // own asteroidcity theme): Roboto Slab for h1/h2/major titles, Futura
      // (Montserrat fallback -- no licensed Futura asset ships with this
      // app) for nav/section-header mid-tier labels, IBM Plex Mono for
      // ordinary body/UI text.
      "--font-display": '"Roboto Slab", Rockwell, Georgia, serif',
      "--font-subhead": 'Futura, "Futura PT", Montserrat, "Avenir Next", Arial, sans-serif',
      "--font-mono":    '"IBM Plex Mono", "Courier New", monospace',
      "--radius":       "2px",
      "--radius-sm":    "2px",
      // Navajo Red -- sparing use only (focus rings, today/attention
      // accents, small underlines), never a large fill. Distinct from
      // --accent (blazing orange), which stays the primary/branding color.
      "--navajo-red":   "#a63d32",
      // Routes every --control-border consumer (focus rings, select/toggle
      // borders) to Navajo Red instead of the muted rust used for
      // --border-focus elsewhere -- other themes are untouched, since the
      // base :root rule (--control-border: var(--border-focus)) only
      // applies where a theme doesn't set this key itself.
      "--control-border": "var(--navajo-red)",
      // Asteroid-City-only crest recolor, consumed by NavRail's crest-src
      // swap (a second, purpose-recolored SVG file) -- kept here as the
      // documented source of truth for those exact approved values.
      "--logo-fg":        "#245548",
      "--logo-fill":      "#608c4a",
      "--logo-highlight": "#a1c19b",
      "--logo-shadow":    "rgba(36, 85, 72, 0.34)",
      // Attention status layer (W-110, matrix: docs/governance/proposals/2026-10-26-w109-attention-presentation-matrix.md).
      // Separate from --layer-N-* and --danger. Same values in family-hub.html; checked by attentionTokens.js.
      // Unsupported theme (surfaces force dark status colors): lightness gap is short, so cues draw at 1.5x weight (MA-18).
      "--attn-normal": "#001e39", "--attn-normal-ink": "#ffffff",
      "--attn-watch": "#523f17", "--attn-watch-ink": "#ffffff",
      "--attn-alert": "#420103", "--attn-alert-ink": "#ffffff",
      "--attn-cue-scale": "1.5",
    },
    // Layer hues, largest object -> smallest (see surfaceLayers.js / docs Visual system).
    layers: { hues: ['--accent', '--success', '#ffffff'], shadow: 'hard', edgeHue: 0, widths: ['3px', '3px', '2px'], tints: [0, 0.4, 0.5] },
  },

  // Clean (W-236): off-white ground, white cards, ink text, hairlines. From the reference Nate supplied (intake R-CL-1, R-CL-2).
  // Selectable only; "modern" stays the default. Same values in family-hub.html.
  clean: {
    id: "clean",
    label: "Clean",
    vars: {
      "--bg":           "#f5f4ef",
      "--bg-secondary": "#ffffff",
      "--bg-tertiary":  "#eceae3",
      "--surface":      "#ffffff",
      "--border":       "#d8d6cd",
      "--border-focus": "#6b6d66",
      "--text":         "#11110f",
      "--text-muted":   "#4f514c",
      "--text-dim":     "#5f615b",
      "--accent":       "#0559b3",
      "--accent-hover": "#0457ad",
      "--success":      "#166d2f",
      "--warning":      "#8a5a00",
      "--danger":       "#c41e1e",
      "--font-display": "'Inter', system-ui, sans-serif",
      "--font-mono":    "'JetBrains Mono', 'Fira Code', monospace",
      "--radius":       "10px",
      "--radius-sm":    "6px",
      // Darker than the dark themes' hues so each still reads on white (attentionTokens.js).
      "--attn-normal": "#084068", "--attn-normal-ink": "#ffffff",
      "--attn-watch": "#8e740b", "--attn-watch-ink": "#ffffff",
      "--attn-alert": "#711d14", "--attn-alert-ink": "#ffffff",
      "--attn-cue-scale": "1",
    },
    layers: { hues: ['--accent', '--text', '--success'], tints: [0, 0, 0], edgeHue: 0 },
  },
};

const STORAGE_KEY = "cabin-theme";

// A cross-app link-out (family-hub.html's "How's the cabin?") carries the
// source app's active theme as ?theme=<id> so it keeps carrying over here
// instead of resetting -- localStorage alone can't do this, since the two
// apps live on different subdomains and don't share it. Query param wins
// over this app's own last-saved choice on first load only; every
// subsequent in-app change persists to localStorage as before. Pure
// function (no window/localStorage reads inside it) so it's directly
// unit-testable -- see src/ThemeProvider.test.jsx.
export function resolveInitialThemeId(searchParams, storedThemeId, themes = THEMES) {
  const fromUrl = searchParams.get("theme");
  if (fromUrl && Object.hasOwn(themes, fromUrl)) return fromUrl;
  return (storedThemeId && Object.hasOwn(themes, storedThemeId)) ? storedThemeId : "modern";
}

// ─── Context ────────────────────────────────────────────────────────────────
// Every theme resolves ALL layer variables, so switching themes can never
// leave a previous theme's layer value behind (the plain `vars` leak that way).
export function layerVarsFor(theme) {
  const v = theme.vars, L = theme.layers;
  const pick = (role) => (role.startsWith("--") ? v[role] : role);
  const vars = surfaceLayerVars(
    { page: v["--bg"], panel: v["--bg-secondary"], border: v["--border"], text: v["--text"], muted: v["--text-muted"], accent: v["--accent"] },
    { hues: L.hues.map(pick), shadow: L.shadow, widths: L.widths, edgeHue: L.edgeHue, tints: L.tints, tab: L.tab && pick(L.tab) },
  );
  // "none" can't sit in a list with another shadow (a selected row layers its
  // edge bar on top of the layer shadow), so themes without one get a
  // shadow that draws nothing.
  for (const k of Object.keys(vars)) if (k.endsWith("-shadow") && vars[k] === "none") vars[k] = "0 0 0 0 transparent";
  return vars;
}

const ThemeContext = createContext(null);
export function useTheme() { return useContext(ThemeContext); }

// ─── Provider ───────────────────────────────────────────────────────────────
export function ThemeProvider({ children }) {
  const [themeId, setThemeId] = useState(() =>
    resolveInitialThemeId(new URLSearchParams(window.location.search), readPreference(STORAGE_KEY))
  );

  const theme = Object.hasOwn(THEMES, themeId) ? THEMES[themeId] : THEMES.modern;
  // Custom properties the previous theme stamped on <html>. A theme only lists
  // the variables it needs (Deep Space's --glow-hal, --selected-glow ...), so
  // without this a value set by one theme stayed on the page after switching to
  // a theme that doesn't define it.
  const appliedVars = useRef(new Set());

  useEffect(() => {
    const root = document.documentElement;
    const next = { ...theme.vars, ...layerVarsFor(theme) };
    appliedVars.current.forEach(k => { if (!(k in next)) root.style.removeProperty(k); });
    Object.entries(next).forEach(([k, v]) => root.style.setProperty(k, v));
    appliedVars.current = new Set(Object.keys(next));
    const uiFont = theme.vars["--font-ui"] || theme.vars["--font-display"];
    root.style.setProperty("--font-ui", uiFont);
    document.body.style.fontFamily = uiFont;
    // Stamp data-theme so CSS selectors can apply theme-specific effects
    root.setAttribute("data-theme", themeId);
    savePreference(STORAGE_KEY, themeId);

    // Load web fonts only for themes that need them
    const THEME_FONTS = {
      madscience: {
        id: "cabin-font-madscience",
        href: "https://fonts.googleapis.com/css2?family=Share+Tech+Mono&display=swap",
      },
      deepspace: {
        id: "cabin-font-deepspace",
        href: "https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@400;700&family=Share+Tech+Mono&display=swap",
      },
      neon80s: {
        id: "cabin-font-neon80s",
        href: "https://fonts.googleapis.com/css2?family=Monoton&display=swap",
      },
      pacman: {
        id: "cabin-font-pacman",
        href: "https://fonts.googleapis.com/css2?family=VT323&display=swap",
      },
      asteroidcity: {
        id: "cabin-font-asteroid",
        href: "https://fonts.googleapis.com/css2?family=Roboto+Slab:wght@400;500;700&family=Montserrat:wght@500;600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap",
      },
    };
    Object.entries(THEME_FONTS).forEach(([tid, font]) => {
      let el = document.getElementById(font.id);
      if (themeId === tid) {
        if (!el) {
          el = document.createElement("link");
          el.id = font.id;
          el.rel = "stylesheet";
          el.href = font.href;
          document.head.appendChild(el);
        }
      } else {
        el?.remove();
      }
    });
  }, [themeId, theme]);

  const setTheme = (id) => {
    if (!Object.hasOwn(THEMES, id)) return;
    setThemeId(id);
    // A handoff applies on arrival. A later choice must win on reload.
    const url = new URL(window.location.href);
    if (url.searchParams.has("theme")) {
      url.searchParams.delete("theme");
      window.history.replaceState(window.history.state, "", url);
    }
  };

  return (
    <ThemeContext.Provider value={{ theme, themeId, setTheme, themes: THEMES }}>
      {children}
    </ThemeContext.Provider>
  );
}

// ─── ThemeSwitcher widget (drop into any toolbar) ───────────────────────────
export function ThemeSwitcher() {
  const { themeId, setTheme, themes } = useTheme();
  const [open, setOpen] = useState(false);

  return (
    <div className="theme-switcher" style={{ position: "relative" }}>
      <button
        className="btn-ghost theme-btn"
        onClick={() => setOpen(o => !o)}
        title="Change theme"
      >
        <Palette size={14}/>
        <span>{themes[themeId]?.label || "Theme"}</span>
      </button>
      {open && (
        <div className="theme-dropdown">
          {Object.values(themes).map(t => (
            <button
              key={t.id}
              className={`theme-option ${themeId === t.id ? "theme-option-active" : ""}`}
              onClick={() => { setTheme(t.id); setOpen(false); }}
            >
              <ThemeSwatch vars={t.vars}/>
              {t.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ThemeSwatch({ vars }) {
  return (
    <span className="theme-swatch" style={{
      background: `linear-gradient(135deg, ${vars["--bg-secondary"]} 50%, ${vars["--accent"]} 50%)`,
      border: `1px solid ${vars["--border"]}`,
    }}/>
  );
}
