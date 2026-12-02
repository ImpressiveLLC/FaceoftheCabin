// Labels are presentation only: never rewrite stable camera IDs or event types.
export function cameraDisplayName(id) {
  return (id || "Unknown camera").replace(/^(home|cabin)_/, "").replace(/[_-]+/g, " ")
    .replace(/\b\w/g, c => c.toUpperCase());
}

export function cameraEventLabel(event) {
  const label = event?.payload?.label;
  if (label) {
    const name = ["car", "truck", "bus", "motorcycle"].includes(label) ? "Vehicle" : cameraDisplayName(label);
    return `${name} detected`;
  }
  return "Camera activity";
}
