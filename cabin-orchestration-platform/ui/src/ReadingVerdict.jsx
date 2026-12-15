// The verdict word on a reading card. It opens the ranges in one detail region under the grid; the card's own
// "open in Devices" is not triggered from here.
import React from "react";
import { ChevronDown, CircleCheck, OctagonAlert, TriangleAlert } from "lucide-react";

// One non-colour severity cue per classified reading, in every theme: a check in a circle, a triangle, an octagon. A reading that is
// not current has no state and no cue. The cue belongs to the control, so the Signal chip does not draw a second one.
const GLYPHS = { normal: CircleCheck, watch: TriangleAlert, alert: OctagonAlert };

export default function ReadingVerdict({ verdict, measurement, showLabel, signal, open, detailId, onToggle }) {
  const stop = (event) => event.stopPropagation();
  const which = showLabel && verdict.label ? `${verdict.label}: ` : "";
  // The severity is spoken whenever the visible word is a direction, so "Slightly high" is heard as "Slightly high, Watch".
  const severity = verdict.severity && verdict.severity !== verdict.name ? ` (${verdict.severity})` : "";
  // "this reading" is sample context, not part of the visible verdict: it is spoken here and written in the detail panel.
  const spoken = [measurement, ": ", which, verdict.name, severity, verdict.qualifier ? ` ${verdict.qualifier}` : "", ", show ranges"].join("");
  const Glyph = GLYPHS[verdict.state];
  return (
    <div className="kpi-verdict">
      <button type="button" aria-label={spoken} aria-expanded={open} aria-controls={open ? detailId : undefined}
        onPointerDown={stop} onKeyDown={stop} onClick={(event) => { stop(event); onToggle(event.currentTarget); }}>
        <span data-state={verdict.state ?? undefined} data-attn-chip={signal ? verdict.state ?? undefined : undefined}>
          {Glyph && <Glyph size={14} aria-hidden="true" className="kpi-verdict-glyph" data-glyph={verdict.state} />}{which}{verdict.name}
        </span>
        <ChevronDown size={14} aria-hidden="true" className="kpi-verdict-more" />
      </button>
    </div>
  );
}
