// The verdict word on a reading card. Tap, click or Enter shows the ranges; the card's own "open in Devices" is not
// triggered from here.
import React, { useState } from "react";

export default function ReadingVerdict({ verdict, showLabel, signal, extra }) {
  const [open, setOpen] = useState(false);
  const details = extra ? `${verdict.title} ${extra}.` : verdict.title;
  const stop = (event) => event.stopPropagation();
  return (
    <div className="kpi-verdict">
      <button type="button" aria-expanded={open} title={details} onPointerDown={stop} onKeyDown={stop}
        onClick={(event) => { stop(event); setOpen((v) => !v); }}>
        <span data-state={verdict.state} data-attn-chip={signal ? verdict.state : undefined}>
          {showLabel && verdict.label ? `${verdict.label}: ` : ""}{verdict.name}
        </span>
        {verdict.qualifier && <small> {verdict.qualifier}</small>}
      </button>
      {open && <p className="kpi-verdict-ranges">{details}</p>}
    </div>
  );
}
