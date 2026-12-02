import React from "react";

// Master/detail layout for Camera Events. Production code: the design preview
// reuses it, so removing the preview never touches the real panel.
export default function CameraEventWorkspace({ children, detail, label = "Selected event" }) {
  return (
    <div className="camera-event-workspace">
      <div className="camera-recorded-events">{children}</div>
      <aside className="camera-selected-event" aria-label={label}>{detail}</aside>
    </div>
  );
}
