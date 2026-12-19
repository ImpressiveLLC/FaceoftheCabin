// Snooze duration options offered in the UI -- matches the user's own
// stated spec ("next hour/day/week/month, user needs to choose").
export const SNOOZE_DURATIONS = [
  { label: "1 hour", ms: 60 * 60 * 1000 },
  { label: "1 day", ms: 24 * 60 * 60 * 1000 },
  { label: "1 week", ms: 7 * 24 * 60 * 60 * 1000 },
  { label: "1 month", ms: 30 * 24 * 60 * 60 * 1000 },
];

// CRITICAL conditions can only be snoozed, and only for the shortest window
// -- see mergeStatusCheckItems' isSuppressed for why.
export const CRITICAL_SNOOZE_DURATIONS = SNOOZE_DURATIONS.slice(0, 1);

// What a failed acknowledgment write may say on screen. Chosen from the HTTP status alone: an error's own text can come
// from the browser or a response body and carry a URL or private detail, and this message stays on the card.
function acknowledgmentFailureMessage(error) {
  const status = error?.status;
  if (!Number.isInteger(status)) return "The request did not complete.";
  if (status === 409) return "This check is now critical. Refresh, then snooze it as a critical alert.";
  if (status === 400) return "The server did not allow this change (HTTP 400).";
  if (status === 401 || status === 403) return `You are not allowed to change this check (HTTP ${status}).`;
  return `HTTP ${status}`;
}

/** What a settled set of writes may say: a 409 first, then whether part was saved or the outcome is unknown. */
export function acknowledgmentOutcomeMessage(results) {
  const errors = results.filter(r => r.status === "rejected").map(r => r.reason);
  const primary = errors.find(e => e?.status === 409) || errors[0];
  const unknown = errors.some(e => !Number.isInteger(e?.status) || [502, 503, 504].includes(e.status));
  return [
    acknowledgmentFailureMessage(primary),
    unknown && "It may or may not have been saved.",
    errors.length < results.length && "Part of this was saved.",
  ].filter(Boolean).join(" ");
}
