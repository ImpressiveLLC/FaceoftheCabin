import React, { useState } from "react";
import CameraEventWorkspace from "./CameraEventWorkspace.jsx";

export const CAMERA_DESIGN_NODES = [
  { id: "CAM-DURATION", label: "Clip duration", detail: "Show recorded duration when supplied by the media service." },
  { id: "CAM-TIMELINE", label: "Activity timeline", detail: "Browse recordings by time with explicit retention gaps." },
  { id: "CAM-CONTEXT", label: "Arrival context", detail: "Compare an expected delivery with camera, motion and lock evidence." },
];

// Synthetic examples never enter the real event list, media routes or workflows.
export function CameraEventsDesignPreview() {
  const [selected, setSelected] = useState(0);
  const examples = [
    { time: "2:41 PM", label: "Vehicle detected", duration: "00:18" },
    { time: "2:39 PM", label: "Person detected", duration: "00:12" },
    { time: "1:08 PM", label: "Driveway activity", duration: "00:24" },
  ];
  const event = examples[selected];
  return <section className="camera-design-preview" aria-label="Camera Events design preview">
    <p className="camera-design-notice">Design preview · Sample activity · AI-generated driveway image. This is an illustrative still, not a recording.</p>
    <CameraEventWorkspace label="Sample selected event" detail={<>
      <h3>Selected event / Driveway</h3>
      <img className="camera-design-image" src="/camera-design-driveway.jpg" loading="lazy" decoding="async" alt="AI-generated driveway with a white Audi SUV; illustrative camera scene" />
      <h3>{event.label}</h3><p>{event.time} · Driveway · {event.duration} sample duration</p>
      <p>Open a recorded event in Camera Events to play and download its actual clip.</p>
    </>}>
      <h3>Recorded clips</h3>
      {examples.map((item, i) => <button type="button" key={item.time}
        className={`camera-event-row camera-design-row${selected === i ? " selected" : ""}`}
        aria-pressed={selected === i} onClick={() => setSelected(i)}>
        <img src="/camera-design-driveway.jpg" alt="" loading="lazy" decoding="async" />
        <span><strong>{item.time}</strong><span>{item.label}</span><small>Driveway · {item.duration} sample</small></span>
      </button>)}
    </CameraEventWorkspace>
    <details className="camera-design-enhancements"><summary>Planned enhancements</summary>
      <p>Design nodes for the WSJF backlog; these capabilities are not enabled here.</p>
      {CAMERA_DESIGN_NODES.map(node => <div key={node.id} id={node.id}><strong>{node.label}</strong><p>{node.detail}</p>
        <a href={`https://github.com/ImpressiveLLC/FaceoftheCabin/blob/main/docs/governance/proposals/2026-12-01-camera-events-design.md#${node.id.toLowerCase()}`}>View backlog design node</a></div>)}
    </details>
  </section>;
}
