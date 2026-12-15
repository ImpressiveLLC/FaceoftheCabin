import React from "react";

// A row of small labelled chips; nothing is drawn for an empty or all-blank list. One implementation, shared by Monitoring,
// Rules, Opportunities and the Remote Access card.
export default function MetaChips({ items }) {
  const chips = (items || []).filter(Boolean);
  if (chips.length === 0) return null;
  return (
    <div className="meta-chips">
      {chips.map(chip => <span key={chip} className="meta-chip">{chip}</span>)}
    </div>
  );
}
