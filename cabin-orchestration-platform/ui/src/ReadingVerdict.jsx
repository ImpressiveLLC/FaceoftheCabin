// The verdict word on a reading card. It opens the ranges in one detail region under the grid; the card's own
// "open in Devices" is not triggered from here.
import React from "react";
import { ChevronDown } from "lucide-react";

export default function ReadingVerdict({ verdict, measurement, showLabel, signal, open, detailId, onToggle }) {
  const stop = (event) => event.stopPropagation();
  const which = showLabel && verdict.label ? `${verdict.label}: ` : "";
  // The severity is spoken whenever the visible word is a direction, so "Slightly high" is heard as "Slightly high, Watch".
  const severity = verdict.severity && verdict.severity !== verdict.name ? ` (${verdict.severity})` : "";
  const spoken = [measurement, ": ", which, verdict.name, severity, verdict.qualifier ? ` ${verdict.qualifier}` : "", ", show ranges"].join("");
  return (
    <div className="kpi-verdict">
      <button type="button" aria-label={spoken} aria-expanded={open} aria-controls={open ? detailId : undefined}
        onPointerDown={stop} onKeyDown={stop} onClick={(event) => { stop(event); onToggle(event.currentTarget); }}>
        <span data-state={verdict.state ?? undefined} data-attn-chip={signal ? verdict.state ?? undefined : undefined}>
          {which}{verdict.name}
        </span>
        {verdict.qualifier && <small> {verdict.qualifier}</small>}
        <ChevronDown size={14} aria-hidden="true" className="kpi-verdict-more" />
      </button>
    </div>
  );
}
