// Whether a reading on a Monitoring card is Normal, Watch or Alert, so a person knows if it needs attention.
// It raises no alert. Band numbers come from attentionProfiles.json only.
import data from "./attentionProfiles.json";
import { readingNumber } from "./readingFormat";

// Which profile reads which field. Adding a row is a reviewed change.
export const SCALE_PROFILES = Object.freeze({
  temperature: "ambient-local", humidity: "indoor-rh", co2: "co2-ventilation",
  pm2_5: "pm25-sample-compare", voc_index: "sensirion-voc", nox_index: "sensirion-nox",
});
const FIELDS_BY_TYPE = {
  TEMPERATURE_SENSOR: ["temperature", "humidity"], HUMIDITY_SENSOR: ["humidity"], CO2_SENSOR: ["co2"],
  PM2_5_SENSOR: ["pm2_5"], VOC_INDEX_SENSOR: ["voc_index"], NOX_INDEX_SENSOR: ["nox_index"],
};
const AIR_TYPES = new Set(["CO2_SENSOR", "PM2_5_SENSOR", "VOC_INDEX_SENSOR", "NOX_INDEX_SENSOR"]);
// Temperature and humidity ranges are for occupied room air. A freezer or duct probe must not be judged by them.
// Sharing a physical device with an air sensor is not enough: the registry must also place it in a room or indoors.
// Any other explicit placement (outdoor, duct, attic) rules the ranges out, whatever the room is called.
export function isRoomAir(device, devices) {
  const { haDeviceId: box, placement, area } = device.attributes ?? {};
  const where = String(placement ?? "").trim().toLowerCase();
  if (where ? where !== "indoor" : !String(area ?? "").trim()) return false;
  return !!box && devices.some((d) => AIR_TYPES.has(d.type) && d.attributes?.haDeviceId === box);
}
// A source unit, when the device reports one, must be the unit the ranges are written in. A VOC or NOx index has no
// unit, so a concentration (ppb, µg/m³) is never judged as one. Temperature is stored in Celsius whatever the source.
const SOURCE_UNITS = {
  temperature: ["°c", "c", "°f", "f"], humidity: ["%"], co2: ["ppm"], pm2_5: ["µg/m³", "μg/m³", "ug/m3"],
  voc_index: [], nox_index: [],
};
function unitFits(device, field) {
  const unit = String(device.attributes?.unit_of_measurement ?? "").trim().toLowerCase();
  // A temperature sensor's unit describes its temperature, not a humidity carried beside it.
  if (field === "humidity" && device.type === "TEMPERATURE_SENSOR") return true;
  return !unit || SOURCE_UNITS[field].some((u) => u.toLowerCase() === unit);
}
// One air reading is not an average or a lasting event, so the card says which it judged.
const SAMPLE_ONLY = new Set(["co2", "pm2_5"]);
// Check-in states that mean the value on screen is known to be old.
const KNOWN_STALE = { LATE: "The device is late checking in.", MISSED: "The device is not responding." };
const staleReason = (device, checkinStatus) =>
  (device.state !== "ONLINE" ? "The device is not online." : KNOWN_STALE[checkinStatus] ?? null);

const inside = (n, r) =>
  (r.min === null || n > r.min || (r.minInclusive && n === r.min)) &&
  (r.max === null || n < r.max || (r.maxInclusive && n === r.max));

function words(band, profile, show) {
  const floor = profile.domain?.min ?? (profile.unit === "Cel" ? null : 0);
  const { min, max, minInclusive, maxInclusive } = band;
  if (min === null || min === floor) {
    if (max - min < 1 && min !== null) return `${show(min)}`;
    return `${maxInclusive ? "up to" : "under"} ${show(max)}`;
  }
  // Whole-number index: the stored [1.5, ...) is the ontology's "over 1".
  if (profile.unit === "Sensirion_NOx_Index" && minInclusive && min === 1.5) return `over 1 to ${show(max)}`;
  if (max === null || max === profile.domain?.max) return minInclusive ? `${show(min)} and up` : `over ${show(min)}`;
  return `${minInclusive ? "" : "over "}${show(min)} to ${maxInclusive ? "" : "under "}${show(max)}`;
}

const STATES = [["normal", "Normal"], ["watch", "Watch"], ["alert", "Alert"]];

// The one place a verdict is worded. A card shows the direction ("Slightly high", "Low") and keeps the severity ("Watch",
// "Alert") in its glyph and its accessible name. The wording is the ontology profile contract's direction_labels, generated into
// attentionProfiles.json: nothing here writes a word or a number of its own. A Watch or Alert band whose direction is missing or
// not one the contract names shows the severity name, never a guess and never a generic "not optimal".
export function verdictWording(state, direction) {
  const labels = data.directionLabels;
  if (state === "normal") return labels.normal;
  const byDirection = labels[state];
  if (byDirection && typeof direction === "string" && Object.hasOwn(byDirection, direction)) return byDirection[direction];
  return STATES.find(([key]) => key === state)?.[1] ?? "Not current";
}
const UNITS = { humidity: "%", co2: " ppm", pm2_5: " µg/m³", voc_index: "", nox_index: "" };
const LABELS = { temperature: "Temperature", humidity: "Humidity" };

// One plain verdict per reading: [{ field, label, state, name, severity, qualifier, title }]. title carries the ranges, the one
// that applies first. A device that is offline, late or not responding keeps the control, says "Not current" and has no
// state, so nothing is claimed about now and keyboard focus has somewhere to stay.
export function readingVerdicts(device, devices, tempUnit, checkinStatus) {
  if (!device) return [];
  const stale = staleReason(device, checkinStatus);
  return (FIELDS_BY_TYPE[device.type] || []).flatMap((field) => {
    const value = readingNumber(device.attributes?.[field]);
    const profile = data.profiles[SCALE_PROFILES[field]];
    if (value === null || !profile || !unitFits(device, field)) return [];
    if ((field === "temperature" || field === "humidity") && !isRoomAir(device, devices)) return [];
    const band = profile.bands.find((b) => inside(value, b));
    if (!band) return [];
    const unit = field === "temperature" ? `°${tempUnit}` : UNITS[field];
    const show = (n) => Math.round((field === "temperature" && tempUnit === "F" ? n * 9 / 5 + 32 : n) * 10) / 10;
    if (stale) {
      return [{ field, label: LABELS[field] ?? null, state: null, name: "Not current", qualifier: null,
        title: `${stale} The reading shown is the last one received.` }];
    }
    const ranges = [...STATES].sort((a, b) => (b[0] === band.state) - (a[0] === band.state)).map(([state, name]) => {
      const text = profile.bands.filter((b) => b.state === state).map((b) => words(b, profile, show)).join(" or ");
      return `${name} ${text.endsWith(" and up") ? text.replace(" and up", `${unit} and up`) : `${text}${unit}`}`;
    });
    const severity = STATES.find(([k]) => k === band.state)[1];
    return [{ field, label: LABELS[field] ?? null, state: band.state, name: verdictWording(band.state, band.direction), severity,
      qualifier: SAMPLE_ONLY.has(field) ? "this reading" : null,
      context: SAMPLE_ONLY.has(field) ? "This judges the one reading shown, not an average or a lasting condition." : null,
      title: `${ranges.join(". ")}. ${profile.note}` }];
  });
}
