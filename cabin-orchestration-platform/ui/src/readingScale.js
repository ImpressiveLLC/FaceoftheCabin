// Whether a reading on a Monitoring card is Normal, Watch or Alert, so a person knows if it needs attention.
// It raises no alert. Band numbers come from attentionProfiles.json only.
import data from "./attentionProfiles.json";
import { readingNumber } from "./readingFormat";

// Which profile reads which field. Adding a row is a reviewed change.
export const SCALE_PROFILES = Object.freeze({
  temperature: "ambient-local", humidity: "indoor-rh", co2: "co2-ventilation",
  pm2_5: "pm25-24h-screen", voc_index: "sensirion-voc", nox_index: "sensirion-nox",
});
const FIELDS_BY_TYPE = {
  TEMPERATURE_SENSOR: ["temperature", "humidity"], HUMIDITY_SENSOR: ["humidity"], CO2_SENSOR: ["co2"],
  PM2_5_SENSOR: ["pm2_5"], VOC_INDEX_SENSOR: ["voc_index"], NOX_INDEX_SENSOR: ["nox_index"],
};
const AIR_TYPES = new Set(["CO2_SENSOR", "PM2_5_SENSOR", "VOC_INDEX_SENSOR", "NOX_INDEX_SENSOR"]);
// Temperature and humidity ranges are for occupied room air. A freezer or duct probe must not be judged by them,
// so those two apply only where the same physical device also measures the air.
export function isAirDevice(device, devices) {
  const box = device.attributes?.haDeviceId;
  return AIR_TYPES.has(device.type)
    || (!!box && devices.some((d) => AIR_TYPES.has(d.type) && d.attributes?.haDeviceId === box));
}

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
const UNITS = { humidity: "%", co2: " ppm", pm2_5: " µg/m³", voc_index: "", nox_index: "" };
const LABELS = { temperature: "Temperature", humidity: "Humidity" };

// One plain verdict per reading: [{ field, label, state, name, title }]. The ranges stay in the title. A device that
// is not online gets none. PM2.5 compares one reading with 24-hour ranges (Nate, 2026-12-14); the title says so.
export function readingVerdicts(device, devices, tempUnit) {
  if (!device || device.state !== "ONLINE") return [];
  return (FIELDS_BY_TYPE[device.type] || []).flatMap((field) => {
    const value = readingNumber(device.attributes?.[field]);
    const profile = data.profiles[SCALE_PROFILES[field]];
    if (value === null || !profile) return [];
    if ((field === "temperature" || field === "humidity") && !isAirDevice(device, devices)) return [];
    const band = profile.bands.find((b) => inside(value, b));
    if (!band) return [];
    const unit = field === "temperature" ? `°${tempUnit}` : UNITS[field];
    const show = (n) => Math.round((field === "temperature" && tempUnit === "F" ? n * 9 / 5 + 32 : n) * 10) / 10;
    const ranges = STATES.map(([state, name]) => {
      const text = profile.bands.filter((b) => b.state === state).map((b) => words(b, profile, show)).join(" or ");
      return `${name} ${text.endsWith(" and up") ? text.replace(" and up", `${unit} and up`) : `${text}${unit}`}`;
    });
    const averaged = field === "pm2_5" ? " These are 24-hour average ranges." : "";
    return [{ field, label: LABELS[field] ?? null, state: band.state, name: STATES.find(([k]) => k === band.state)[1],
      title: `${ranges.join(". ")}.${averaged} ${profile.note}` }];
  });
}
