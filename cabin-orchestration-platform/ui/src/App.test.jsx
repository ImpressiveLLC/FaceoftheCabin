import React from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within, act } from "@testing-library/react";
import statusCheckKeyFixtures from "../../contracts/status-check-keys.json";
import { automationAlertKey, fetchStatusCheckEvents, statusCheckEventsPath, statusCheckApiBases, useAlertAcknowledgments, acknowledgeAlert, clearAlertAcknowledgment, dashboardCommandLimit } from "./App.jsx";
import { isCameraEvent, mergeHubLocations, buildCameraEventsUrl, cameraEventsWindowLabel, CAMERA_EVENTS_WINDOWS, groupCameraEvents, classifyMediaFetchStatus, isLocationDeployed, formatPresenceSignals, formatArmedTitle, cameraHealthLabel, cameraBelongsToLocation, CameraHealthPanel, allLocationsLabel, checkinStatusLabel, groupDevices, filterDeviceManagerDevices, importedFromOptions, importedFromLabel, resolveDeviceManagerFilter, LIFECYCLE_FILTER_OPTIONS, DEFAULT_LIFECYCLE_FILTER, buildOrderedDeviceGroups, migrateLegacyDeviceOrder, reorderIds, WORKFLOW_BY_TYPE, deviceLifecycleState, humanizeRuleId, automationAlertSteps, alertLevelFor, deriveNavAlertLevels, navAlertLevelsFor, AppContext, FamilyHubPanel, FamilyConfigPanel, RulesPanel, DmDeviceDetail, DmEditForm, DmDeviceRow, workflowsForDevice, WorkflowRulesCard, CameraEventsPanel, CameraNotifyToggle, DeviceDiscoveryOverlay, CameraEventClip, cameraClipFilename, cameraClipDownloadTarget, kpiTileFor, MnSeeView, countParentDevices, DeviceManagerPanel, SensorHistoryPanel, outdoorBaselineSeries, outdoorCellText, isOutdoorDevice, OUTDOOR_BASELINE_FIELDS, HelpdeskPanel, GuestDashboard, DmRemoveView, MagicLinkLanding, OptimizationOpportunitiesCard, PlatformImportFlow, PendingImportRow, OpportunityCard, useAutomationAlerts, AlertControls,
PresenceActivityView, formatActiveTime, formatDaysSince, formatPresenceDay,
armedWhileOccupiedNotices, ArmedWhileOccupiedBanner,
StorageTrimWidget, trimPreview, formatTrimBytes, keepForFreeing, MonitoringPanel,
formatPresenceAge, presenceBadgeModel, PresenceBadge,
mergeStatusCheckItems, silencedStatusChecks, readStoredLocation, ACTIVE_LOCATION_KEY, AlertHistoryLog, alertRulesTarget, ZigbeePairingFlow, pairingRefusedMessage, zonedTime, todaysPeak, SENSOR_HISTORY_TABLE_LIMIT, airQualitySourceUnit } from "./App.jsx";
import { ThemeProvider } from "./ThemeProvider.jsx";

// The toolbar's Cabin / Home / Both choice is remembered per browser (2026-10-10:
// it used to reset to Cabin on every visit, hiding the Home AldrichFront camera).
describe("readStoredLocation", () => {
  const store = (value) => ({ getItem: (k) => (k === ACTIVE_LOCATION_KEY ? value : null) });

  it("returns the stored location when it is a known one", () => {
    expect(readStoredLocation(store("home"), ["cabin", "home"])).toBe("home");
    expect(readStoredLocation(store("cabin"), ["cabin", "home"])).toBe("cabin");
  });

  it("returns 'both' when 'both' was stored", () => {
    expect(readStoredLocation(store("both"), ["cabin", "home"])).toBe("both");
  });

  it("falls back to cabin when nothing is stored", () => {
    expect(readStoredLocation(store(null), ["cabin", "home"])).toBe("cabin");
  });

  it("falls back to cabin for a location that no longer exists", () => {
    expect(readStoredLocation(store("lake-house"), ["cabin", "home"])).toBe("cabin");
  });

  it("falls back to cabin when storage throws", () => {
    const broken = { getItem: () => { throw new Error("blocked"); } };
    expect(readStoredLocation(broken, ["cabin", "home"])).toBe("cabin");
  });
});

// Covers the actual reported bug this session ("Camera Events" showing
// device logs instead of camera activity) -- see
// docs/EXECUTION_PLAN_2026-08-07_template-theme-camera.md §4a and
// isCameraEvent's own comment in App.jsx.
describe("isCameraEvent", () => {
  it("accepts DETECTION_* events", () => {
    expect(isCameraEvent({ eventType: "DETECTION_NEW" })).toBe(true);
    expect(isCameraEvent({ eventType: "DETECTION_UPDATE" })).toBe(true);
    expect(isCameraEvent({ eventType: "DETECTION_END" })).toBe(true);
  });

  it("accepts MOTION_* events", () => {
    expect(isCameraEvent({ eventType: "MOTION_ON" })).toBe(true);
    expect(isCameraEvent({ eventType: "MOTION_OFF" })).toBe(true);
  });

  it("rejects non-camera device event types -- this is the actual bug being fixed", () => {
    expect(isCameraEvent({ eventType: "STATE_CHANGE" })).toBe(false);
    expect(isCameraEvent({ eventType: "ALARM" })).toBe(false);
    expect(isCameraEvent({ eventType: "LEAK_DETECTED" })).toBe(false);
  });

  it("does not false-positive on a type that merely contains the camera prefix mid-string", () => {
    expect(isCameraEvent({ eventType: "NOT_A_MOTION_EVENT" })).toBe(false);
  });

  it("handles a missing/undefined eventType without throwing", () => {
    expect(isCameraEvent({})).toBe(false);
    expect(isCameraEvent({ eventType: undefined })).toBe(false);
  });
});

// 2026-08-24: a missing clip read the same regardless of whether the
// camera has a continuous feed (front_door, driveway) or a genuinely
// intermittent one (home_aldrich_front) -- see CAMERA_FEED_CONTINUOUS's
// own comment in App.jsx for the live diagnostics behind this split.
describe("CameraEventClip — missing-clip wording reflects feed continuity", () => {
  afterEach(cleanup);

  function missingFetch() {
    return vi.fn().mockResolvedValue({ ok: false, status: 404 });
  }

  it("uses confident wording for a continuous-feed camera (front_door)", async () => {
    render(<CameraEventClip authedFetch={missingFetch()} clipUrl="http://x/clip" cameraName="front_door" />);
    expect(await screen.findByText(/this camera usually has continuous footage/i)).toBeTruthy();
  });

  it("uses confident wording for driveway too", async () => {
    render(<CameraEventClip authedFetch={missingFetch()} clipUrl="http://x/clip" cameraName="driveway" />);
    expect(await screen.findByText(/this camera usually has continuous footage/i)).toBeTruthy();
  });

  it("uses the original hedged wording for an intermittent-feed camera (home_aldrich_front)", async () => {
    render(<CameraEventClip authedFetch={missingFetch()} clipUrl="http://x/clip" cameraName="home_aldrich_front" />);
    expect(await screen.findByText(/frigate only keeps recordings for a limited time/i)).toBeTruthy();
  });

  it("defaults to the hedged wording for an unrecognized camera name", async () => {
    render(<CameraEventClip authedFetch={missingFetch()} clipUrl="http://x/clip" cameraName="some_future_camera" />);
    expect(await screen.findByText(/frigate only keeps recordings for a limited time/i)).toBeTruthy();
  });
});

// 2026-08-25: LocationMonitoringSection used to render KPI tiles in a
// fixed per-type-bucket sequence (pressure, thermostats, temp sensors,
// smoke, energy, locks, cameras) regardless of any saved reorder --
// useDraggableOrder's persisted order was computed and stored by a
// separate vertical-list-only reorder view, but nothing in the real grid
// ever read it. kpiTileFor is the pure per-device-type mapping pulled out
// so the grid could iterate in saved order instead.
describe("kpiTileFor", () => {
  it("maps a known device type to its tile shape", () => {
    const pressure = { deviceId: "p1", type: "WATER_PRESSURE_SENSOR", state: "ONLINE", attributes: { psi: 52 } };
    expect(kpiTileFor(pressure, "F")).toMatchObject({ label: "Water Pressure", value: "52 PSI", state: "ONLINE" });
  });

  it("combines temperature and humidity into one value", () => {
    const sensor = { deviceId: "t1", name: "Kitchen", type: "TEMPERATURE_SENSOR", state: "ONLINE",
      attributes: { temperature: 20, humidity: 45 } };
    expect(kpiTileFor(sensor, "C").value).toBe("20.0°C · 45%");
  });

  it("returns null for a device type with no KPI tile -- unchanged from before this fix", () => {
    expect(kpiTileFor({ deviceId: "x", type: "ROUTER", state: "ONLINE" }, "F")).toBeNull();
  });

  // 2026-09-19 (user: put z2m-motion_entry on the Monitoring dashboard): motion,
  // door-contact and water-leak sensors never had a tile. Shapes below are the
  // real inventory (z2m-motion_entry, z2m-door_front_contact, z2m-leak_alarm_*).
  describe("safety sensors (motion, door contact, water leak)", () => {
    const motion = (attrs = {}, extra = {}) => ({ deviceId: "z2m-motion_entry", name: "motion_entry_movement_detect",
      type: "MOTION_SENSOR", state: "ONLINE", location: "cabin", attributes: { occupancy: false, battery: 100, ...attrs }, ...extra });
    const contact = (attrs = {}) => ({ deviceId: "z2m-door_front_contact", name: "door_front_contact",
      type: "CONTACT_SENSOR", state: "ONLINE", location: "cabin", attributes: { contact: false, battery: 87, ...attrs } });
    const leak = (attrs = {}, extra = {}) => ({ deviceId: "z2m-leak_alarm_bathroom", name: "leak_alarm_bathroom",
      type: "WATER_LEAK_SENSOR", state: "ONLINE", location: "cabin", attributes: { water_leak: false, ...attrs }, ...extra });

    it("shows a signed-in viewer Clear / Motion", () => {
      expect(kpiTileFor(motion(), "F", {}, { signedIn: true })).toMatchObject({ label: "motion_entry_movement_detect", value: "Clear", state: "ONLINE" });
      expect(kpiTileFor(motion({ occupancy: true }), "F", {}, { signedIn: true }).value).toBe("Motion");
    });

    it("shows a signed-out viewer a sign-in prompt -- never the reading, and never battery as the headline", () => {
      for (const occupancy of [true, false]) {
        const tile = kpiTileFor(motion({ occupancy }), "F");
        expect(tile.value).toBe("Sign in for status");
        expect(JSON.stringify(tile)).not.toMatch(/motion"|clear|battery/i);
      }
      expect(kpiTileFor(motion({ battery: undefined }), "F").value).toBe("Sign in for status");
    });

    it("treats a door contact the same way: Open/Closed only when signed in, and the icon follows the state", () => {
      expect(kpiTileFor(contact({ contact: false }), "F", {}, { signedIn: true })).toMatchObject({ value: "Open" });
      expect(kpiTileFor(contact({ contact: true }), "F", {}, { signedIn: true })).toMatchObject({ value: "Closed" });
      expect(kpiTileFor(contact(), "F").value).toBe("Sign in for status");
      // the icon must not leak the reading to a signed-out viewer
      expect(kpiTileFor(contact({ contact: false }), "F").icon).toBe(kpiTileFor(contact({ contact: true }), "F").icon);
    });

    it("shows a leak reading to everyone, and raises ALARM only when wet", () => {
      expect(kpiTileFor(leak(), "F")).toMatchObject({ value: "Dry", state: "ONLINE" });
      expect(kpiTileFor(leak({ water_leak: true }), "F")).toMatchObject({ value: "Wet", state: "ALARM" });
    });

    it("shows unknown, not Dry, for a leak sensor that has never reported (Zigbee2MQTT sends null)", () => {
      expect(kpiTileFor(leak({ water_leak: "null" }), "F").value).toBe("—");
      expect(kpiTileFor(leak({ water_leak: null }), "F").value).toBe("—");
    });

    it("gives no tile to a candidate, ignored or deferred device", () => {
      for (const deviceLifecycle of ["CANDIDATE", "IGNORED", "DEFERRED"]) {
        expect(kpiTileFor(motion({ deviceLifecycle }), "F", {}, { signedIn: true })).toBeNull();
        expect(kpiTileFor(leak({ deviceLifecycle }), "F")).toBeNull();
      }
    });

    it("gives no tile to a Home Assistant duplicate that carries none of the Zigbee fields", () => {
      const duplicate = { deviceId: "ha-cabin-binary-sensor-motion-entry-occu", name: "motion entry occupancy", type: "MOTION_SENSOR",
        state: "ONLINE", location: "cabin", attributes: { enabled: true } };
      expect(kpiTileFor(duplicate, "F", {}, { signedIn: true })).toBeNull();
      expect(kpiTileFor({ ...duplicate, type: "WATER_LEAK_SENSOR" }, "F")).toBeNull();
    });
  });

  // 2026-08-27 (user report): these four types were added for Sensor
  // History charting but fell through kpiTileFor's default (no tile at
  // all) -- Kidde's humidity/CO2/air-quality never showed in Monitoring
  // even though the same reading correctly charted in Sensor History.
  it("gives a humidity-only device its own tile, not folded into a temperature tile", () => {
    const device = { deviceId: "h1", name: "Kidde Humidity", type: "HUMIDITY_SENSOR", state: "ONLINE",
      attributes: { humidity: 57 } };
    expect(kpiTileFor(device, "F")).toMatchObject({ label: "Kidde Humidity", value: "57%", state: "ONLINE" });
  });

  it("maps a CO2 sensor to a ppm-labeled tile", () => {
    const device = { deviceId: "c1", name: "Kidde CO2", type: "CO2_SENSOR", state: "ONLINE",
      attributes: { co2: 633 } };
    expect(kpiTileFor(device, "F").value).toBe("633 ppm");
  });

  it("maps an air quality sensor to its index value", () => {
    const device = { deviceId: "a1", name: "Kidde AQI", type: "AIR_QUALITY_SENSOR", state: "ONLINE",
      attributes: { airQualityIndex: 58.3 } };
    expect(kpiTileFor(device, "F").value).toBe("58.3");
  });

  it("maps a CO_ALARM device the same way as SMOKE_ALARM", () => {
    const device = { deviceId: "co-alarm", name: "Kidde CO Alarm", type: "CO_ALARM", state: "ALARM" };
    expect(kpiTileFor(device, "F")).toMatchObject({ value: "ALARM", state: "ALARM" });
  });

  // D13 (Service-Level Data Lineage), WSJF bug #4: a curated display_label
  // for this device's specific measurement wins over the raw device.name --
  // the exact "Upstairs CO" vs. the real, much longer HA friendly_name case.
  it("uses the curated display_label for a CO sensor's tile title when one is set", () => {
    const device = { deviceId: "kidde-co-level", name: "Kidde CO Temp and Humidity Cabin Upstairs CO Level",
      type: "CO_SENSOR", state: "ONLINE", attributes: { co: 3 } };
    const reportingRelationships = { "kidde-co-level": [{ semanticField: "co", displayLabel: "Upstairs CO" }] };

    expect(kpiTileFor(device, "F", reportingRelationships).label).toBe("Upstairs CO");
  });

  it("falls back to device.name when no display_label has been curated yet", () => {
    const device = { deviceId: "kidde-co-level", name: "Kidde CO Level", type: "CO_SENSOR", state: "ONLINE",
      attributes: { co: 3 } };

    expect(kpiTileFor(device, "F", {}).label).toBe("Kidde CO Level");
    expect(kpiTileFor(device, "F").label).toBe("Kidde CO Level"); // reportingRelationships also fully optional
  });

  it("uses the curated display_label for a humidity-only device's tile title too", () => {
    const device = { deviceId: "kidde-humidity", name: "Kidde CO Temp and Humidity Cabin Upstairs Humidity",
      type: "HUMIDITY_SENSOR", state: "ONLINE", attributes: { humidity: 57 } };
    const reportingRelationships = { "kidde-humidity": [{ semanticField: "humidity", displayLabel: "Upstairs Humidity" }] };

    expect(kpiTileFor(device, "F", reportingRelationships).label).toBe("Upstairs Humidity");
  });

  // D15 (Energy Device Ontology, 2026-09-05): before this fix, every
  // POWER_METER tile showed the literal, hardcoded label "Energy" (never
  // device.name or a curated label) and read device.attributes.state_w,
  // a field that doesn't exist on either real smart plug -- confirmed live
  // the real keys are power/energy/current/voltage. This is the exact user
  // complaint that drove D15: a device with no name, no location, and no
  // indication of what the number means.
  it("combines power and energy into one value, primary metric first", () => {
    const device = { deviceId: "z2m-heater_mech_room", name: "heater_mech_room", type: "POWER_METER",
      state: "ONLINE", attributes: { power: 117.7, energy: 119.97, current: 1.42, voltage: 121.8 } };
    expect(kpiTileFor(device, "F").value).toBe("117.7 W · 119.97 kWh");
  });

  it("uses the curated display_label for a power meter's tile title when one is set", () => {
    const device = { deviceId: "z2m-heater_mech_room", name: "heater_mech_room", type: "POWER_METER",
      state: "ONLINE", attributes: { power: 117.7, energy: 119.97 } };
    const reportingRelationships = { "z2m-heater_mech_room": [{ semanticField: "power", displayLabel: "Mech Room Heater Power" }] };

    expect(kpiTileFor(device, "F", reportingRelationships).label).toBe("Mech Room Heater Power");
  });

  it("falls back to device.name, not a hardcoded 'Energy' literal, when no display_label has been curated yet", () => {
    const device = { deviceId: "z2m-smart_switch_breaker_box", name: "smart_switch @ breaker_box",
      type: "POWER_METER", state: "ONLINE", attributes: { power: 0, energy: 0 } };
    expect(kpiTileFor(device, "F", {}).label).toBe("smart_switch @ breaker_box");
  });

  it("names unavailable quantities when a power meter has no readings", () => {
    const device = { deviceId: "z2m-new-plug", name: "New Plug", type: "POWER_METER", state: "ONLINE", attributes: {} };
    expect(kpiTileFor(device, "F").value).toBe("Power unavailable · Energy unavailable");
  });
});

// 2026-08-25: replaces the Grafana "View Sensor History" link-out, which
// proved unreliable/unfit for its actual purpose (documented humidity/temp
// evidence for an active insurance claim -- see docs/MAINTENANCE.md Known
// Issues). Backed by the new GET /api/events/telemetry-history endpoint
// (CabinEventService.dailyAggregates()).
describe("SensorHistoryPanel", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  // "reportsFields" here is the empirical, observed-data fact this panel
  // now actually gates on (GET /api/events/reported-fields,
  // CabinEventService.reportedFieldsByDevice()) -- not
  // DeviceType.telemetryFields()'s static per-type guess, which turned out
  // wrong for a real device (z2m-temp_outside_lowest, model SNZB-02LD, has
  // never once logged humidity despite being typed the same as combo
  // sensors that do). Fixtures below double as both the "attributes" a
  // device carries AND the source for the mocked /reported-fields response
  // via reportedFieldsFetch(), so a test that wants "this device has never
  // logged humidity" states that once, not in two disagreeing places.
  const sensors = [
    { deviceId: "z2m-humid_mech", name: "Mech Room", type: "TEMPERATURE_SENSOR", state: "ONLINE", location: "cabin",
      attributes: { enabled: true, reportsFields: ["humidity", "temperature"] } },
    { deviceId: "z2m-humid_kitchen", name: "Kitchen", type: "TEMPERATURE_SENSOR", state: "ONLINE", location: "cabin",
      attributes: { enabled: true, reportsFields: ["humidity", "temperature"] } },
  ];
  const points = [
    { day: "2026-08-24T00:00:00Z", avg: 70, min: 65, max: 75, sampleCount: 12 },
    { day: "2026-08-25T00:00:00Z", avg: 75.2, min: 70, max: 80, sampleCount: 8 },
  ];

  // Builds a fetch mock that answers /reported-fields from the given
  // devices' own attributes.reportsFields (so it can never silently
  // disagree with the fixture), and everything else (telemetry-history)
  // from telemetryFn(url) -- defaulting to a constant response for tests
  // that don't care which device/field a particular call was for.
  // W-21: telemetry-history now answers with TelemetryHistoryResponse
  // ({requestedDays, effectiveDays, clamped, points}), not a bare array --
  // wrapVerbatim lets a test override the whole envelope (to exercise the
  // clamp banner) while telemetryFn keeps describing just the points, as
  // every pre-existing test here already does.
  function telemetryResponse(url, points, wrapVerbatim) {
    if (wrapVerbatim) return wrapVerbatim(points);
    const requestedDays = Number(url.match(/days=(\d+)/)?.[1]) || 30;
    return { requestedDays, effectiveDays: requestedDays, clamped: false, points };
  }

  function reportedFieldsFetch(deviceList, telemetryFn = () => points, wrapVerbatim) {
    const fieldsMap = Object.fromEntries(deviceList.map(d => [d.deviceId, d.attributes.reportsFields]));
    return vi.fn((url) => {
      if (url.includes("/reported-fields")) {
        return Promise.resolve({ ok: true, json: async () => fieldsMap });
      }
      if (url.includes("/telemetry-history")) {
        return Promise.resolve({ ok: true, json: async () => telemetryResponse(url, telemetryFn(url), wrapVerbatim) });
      }
      return Promise.resolve({ ok: true, json: async () => telemetryFn(url) });
    });
  }

  it.each([true, false])("hides reporting for a location with no devices (signedIn=%s)", signedIn => {
    const { container } = render(<SensorHistoryPanel devices={[]} apiBase="http://cabin" tempUnit="F" signedIn={signedIn} />);
    expect(container.firstChild).toBeNull();
  });

  // 2026-08-27: the primary fix the user reported -- a device typed the
  // same as a real combo sensor but that has never actually logged a
  // given field (or is disabled) must not be offered as an option for it.
  // enabled:false here mirrors what production actually looked like: every
  // HA-duplicate/dead entity cluttering the picker (temp_kitchen's own
  // "Temperature"/"Humidity" HA duplicates, the Liebherr "Loonie Mc
  // Frigerton" zone/setpoint entities, a dead Kidde entity) was disabled.
  it("excludes a device that has never actually logged the selected field, and a disabled device, even if their type/attributes claim it", async () => {
    const outsideNeverHumidity = { deviceId: "z2m-outside", name: "Outside", type: "TEMPERATURE_SENSOR",
      state: "ONLINE", location: "cabin", attributes: { enabled: true, reportsFields: ["humidity", "temperature"] } };
    const disabledDuplicate = { deviceId: "ha-kitchen-humidity-dup", name: "Kitchen Humidity (HA duplicate)",
      type: "HUMIDITY_SENSOR", state: "ONLINE", location: "cabin", attributes: { enabled: false, reportsFields: ["humidity"] } };
    const allDevices = [...sensors, outsideNeverHumidity, disabledDuplicate];
    // The empirical response is the ground truth here: "Outside" never has
    // a humidity entry at all, unlike its attributes.reportsFields claim --
    // this is the exact z2m-temp_outside_lowest shape confirmed live.
    const fieldsMap = {
      "z2m-humid_mech": ["humidity", "temperature"],
      "z2m-humid_kitchen": ["humidity", "temperature"],
      "z2m-outside": ["temperature"],
      "ha-kitchen-humidity-dup": ["humidity"],
    };
    vi.stubGlobal("fetch", vi.fn((url) => {
      if (url.includes("/reported-fields")) return Promise.resolve({ ok: true, json: async () => fieldsMap });
      if (url.includes("/telemetry-history")) {
        return Promise.resolve({ ok: true, json: async () => telemetryResponse(url, points) });
      }
      return Promise.resolve({ ok: true, json: async () => points });
    }));
    render(<SensorHistoryPanel devices={allDevices} apiBase="http://cabin" tempUnit="F" />);

    await screen.findByRole("button", { name: "Mech Room" });
    expect(screen.queryByRole("button", { name: "Outside" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Kitchen Humidity (HA duplicate)" })).toBeNull();
  });

  // Found live 2026-08-27: `devices` arrives from a parent fetch that
  // starts empty and populates moments later (same as everywhere else in
  // this app), not synchronously like every other test fixture above
  // assumes. The very first render locked `field`'s lazy useState default
  // to the plain "temperature" fallback (since availableFields was still
  // empty), and the old reset effect -- keyed only on `field` -- never
  // fired again once real data arrived because `field` itself never
  // changed, leaving the panel stuck showing Temperature with an empty,
  // unrecoverable selection until a person happened to touch the Field
  // dropdown themselves. Reproduces that exact prop sequence.
  it("recovers to Humidity with every device selected once devices load in after an initial empty render", async () => {
    const fetchMock = reportedFieldsFetch(sensors);
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(<SensorHistoryPanel devices={[]} apiBase="http://cabin" tempUnit="F" />);

    rerender(<SensorHistoryPanel devices={sensors} apiBase="http://cabin" tempUnit="F" />);

    await waitFor(() => expect(fetchMock.mock.calls.filter(c => c[0].includes("telemetry-history"))).toHaveLength(2));
    expect(screen.getByLabelText(/^field$/i).value).toBe("humidity");
    expect(screen.getByRole("button", { name: "Mech Room" }).className).toContain("selected");
    expect(screen.getByRole("button", { name: "Kitchen" }).className).toContain("selected");
  });

  // 2026-08-27: this is "step one" of the user's own request -- picking a
  // field defaults to every device that reports it selected as a group
  // ("select all the devices that log humidity"), not just the first one.
  it("defaults to selecting every humidity-reporting device and fetches each one's history", async () => {
    const fetchMock = reportedFieldsFetch(sensors);
    vi.stubGlobal("fetch", fetchMock);
    render(<SensorHistoryPanel devices={sensors} apiBase="http://cabin" tempUnit="F" />);

    await waitFor(() => expect(fetchMock.mock.calls.filter(c => c[0].includes("telemetry-history"))).toHaveLength(2));
    const urls = fetchMock.mock.calls.map(c => c[0]);
    expect(urls.some(u => u.includes("deviceId=z2m-humid_mech") && u.includes("field=humidity") && u.includes("days=30"))).toBe(true);
    expect(urls.some(u => u.includes("deviceId=z2m-humid_kitchen") && u.includes("field=humidity") && u.includes("days=30"))).toBe(true);
  });

  it("renders real day rows from the response, most recent first", async () => {
    vi.stubGlobal("fetch", reportedFieldsFetch([sensors[0]]));
    render(<SensorHistoryPanel devices={[sensors[0]]} apiBase="http://cabin" tempUnit="F" />);

    const rows = await screen.findAllByRole("row");
    // header row + 2 data rows, most recent (8/25) first
    expect(rows).toHaveLength(3);
    expect(within(rows[1]).getByText("75% (n=8)")).toBeTruthy();
    expect(within(rows[2]).getByText("70% (n=12)")).toBeTruthy();
  });

  // W-21: `since` ("N days ago from right now") almost never lands on an
  // exact midnight, so the earliest day of a window is (almost) always a
  // partial day -- labeled rather than silently averaged in as if it
  // covered the same 24 hours as every other row.
  it("labels the earliest day as (partial) and leaves later days unlabeled", async () => {
    const withPartial = [
      { day: "2026-08-24T00:00:00Z", avg: 70, min: 65, max: 75, sampleCount: 12, partial: true },
      { day: "2026-08-25T00:00:00Z", avg: 75.2, min: 70, max: 80, sampleCount: 8, partial: false },
    ];
    vi.stubGlobal("fetch", reportedFieldsFetch([sensors[0]], () => withPartial));
    render(<SensorHistoryPanel devices={[sensors[0]]} apiBase="http://cabin" tempUnit="F" />);

    // The screen writes a UTC day in the runner's locale, so the expected text is built the same way.
    const day1 = new Date("2026-08-24T00:00:00Z").toLocaleDateString(undefined, { timeZone: "UTC" });
    const day2 = new Date("2026-08-25T00:00:00Z").toLocaleDateString(undefined, { timeZone: "UTC" });
    const rows = await screen.findAllByRole("row");
    expect(within(rows[1]).getByText(day2)).toBeTruthy();
    expect(within(rows[1]).queryByText(/\(partial\)/)).toBeNull();
    expect(within(rows[2]).getByText(`${day1} (partial)`)).toBeTruthy();
  });

  // 2026-08-27: the user flagged that a wide multi-device table with only
  // an average per cell hides whether a reading came from dozens of real
  // samples or one stray point -- exactly the kind of question an
  // insurance inspector would ask. Sample count is now part of the cell.
  it("shows the sample count alongside each average, not just the bare value", async () => {
    vi.stubGlobal("fetch", reportedFieldsFetch([sensors[0]]));
    render(<SensorHistoryPanel devices={[sensors[0]]} apiBase="http://cabin" tempUnit="F" />);

    expect(await screen.findByText("75% (n=8)")).toBeTruthy();
    expect(screen.getByText("70% (n=12)")).toBeTruthy();
  });

  it("converts Celsius to Fahrenheit for display when the field is temperature and unit is F", async () => {
    vi.stubGlobal("fetch", reportedFieldsFetch([sensors[0]],
      () => [{ day: "2026-08-25T00:00:00Z", avg: 20, min: 18, max: 22, sampleCount: 5 }]));
    render(<SensorHistoryPanel devices={[sensors[0]]} apiBase="http://cabin" tempUnit="F" />);
    fireEvent.change(await screen.findByLabelText(/^field$/i), { target: { value: "temperature" } });

    expect(await screen.findByText("68.0°F (n=5)")).toBeTruthy(); // 20C -> 68F
  });

  it("shows an honest empty state instead of a blank table when there's no history yet", async () => {
    vi.stubGlobal("fetch", reportedFieldsFetch([sensors[0]], () => []));
    render(<SensorHistoryPanel devices={[sensors[0]]} apiBase="http://cabin" tempUnit="F" />);

    expect(await screen.findByText(/no humidity history for the selected devices/i)).toBeTruthy();
  });

  it("re-fetches with the new range when Range is changed", async () => {
    const fetchMock = reportedFieldsFetch([sensors[0]]);
    vi.stubGlobal("fetch", fetchMock);
    render(<SensorHistoryPanel devices={[sensors[0]]} apiBase="http://cabin" tempUnit="F" />);
    await waitFor(() => expect(fetchMock.mock.calls.filter(c => c[0].includes("telemetry-history"))).toHaveLength(1));

    fireEvent.change(screen.getByLabelText(/^range$/i), { target: { value: "60" } });
    await waitFor(() => expect(fetchMock.mock.calls.filter(c => c[0].includes("telemetry-history"))).toHaveLength(2));
    expect(fetchMock.mock.calls.filter(c => c[0].includes("telemetry-history")).at(-1)[0]).toContain("days=60");
  });

  // W-21: offering a range the server never actually honors is exactly the
  // "chart defect" this closes -- both cabin.history.max-days and
  // cabin.demo.max-history-days default to 60 (D22 Q-DM-2, answered
  // 2026-09-24), so nothing past that is a real option for any viewer.
  it("does not offer a range beyond the shared 60-day platform ceiling", async () => {
    vi.stubGlobal("fetch", reportedFieldsFetch([sensors[0]]));
    render(<SensorHistoryPanel devices={[sensors[0]]} apiBase="http://cabin" tempUnit="F" />);

    const rangeSelect = await screen.findByLabelText(/^range$/i);
    expect(within(rangeSelect).queryByText(/90 days/)).toBeNull();
    expect(within(rangeSelect).getByText(/60 days/)).toBeTruthy();
  });

  // W-21: the response is a wrapper carrying the range the server actually
  // honored -- a demo token's own ceiling (or a future divergence from the
  // normal view's own ceiling) must show up as explicit feedback, not a
  // chart that's silently shorter than what was asked for.
  it("shows a clamped-range notice when the server returns fewer days than requested", async () => {
    vi.stubGlobal("fetch", reportedFieldsFetch([sensors[0]], () => points,
      (pts) => ({ requestedDays: 60, effectiveDays: 14, clamped: true, points: pts })));
    render(<SensorHistoryPanel devices={[sensors[0]]} apiBase="http://cabin" tempUnit="F" />);

    expect(await screen.findByText(/Showing last 14 days/)).toBeTruthy();
  });

  // "step two": a real multi-select toggle -- click a device chip to
  // select/highlight it, click again to un-highlight, "Select all"/"Clear"
  // for the group action, all scoped to the currently chosen field.
  it("lets a device be toggled out of the selection, and re-fetches with only the remaining devices", async () => {
    const fetchMock = reportedFieldsFetch(sensors);
    vi.stubGlobal("fetch", fetchMock);
    render(<SensorHistoryPanel devices={sensors} apiBase="http://cabin" tempUnit="F" />);
    await waitFor(() => expect(fetchMock.mock.calls.filter(c => c[0].includes("telemetry-history"))).toHaveLength(2));

    fireEvent.click(screen.getByRole("button", { name: "Kitchen" }));

    await waitFor(() => expect(fetchMock.mock.calls.filter(c => c[0].includes("telemetry-history"))).toHaveLength(3));
    const lastUrl = fetchMock.mock.calls.at(-1)[0];
    expect(lastUrl).toContain("deviceId=z2m-humid_mech");
    expect(screen.getByRole("button", { name: "Mech Room" }).className).toContain("selected");
    expect(screen.getByRole("button", { name: "Kitchen" }).className).not.toContain("selected");
  });

  it("Select all restores every matching device after some were toggled off, Clear removes them all", async () => {
    vi.stubGlobal("fetch", reportedFieldsFetch(sensors));
    render(<SensorHistoryPanel devices={sensors} apiBase="http://cabin" tempUnit="F" />);
    await screen.findByRole("button", { name: "Mech Room" });

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(await screen.findByText(/select at least one device/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    expect(screen.getByRole("button", { name: "Mech Room" }).className).toContain("selected");
    expect(screen.getByRole("button", { name: "Kitchen" }).className).toContain("selected");
  });

  it("renders a legend and one table column per selected device when more than one is selected", async () => {
    vi.stubGlobal("fetch", reportedFieldsFetch(sensors));
    render(<SensorHistoryPanel devices={sensors} apiBase="http://cabin" tempUnit="F" />);

    const headerRow = (await screen.findAllByRole("row"))[0];
    expect(within(headerRow).getByText("Mech Room")).toBeTruthy();
    expect(within(headerRow).getByText("Kitchen")).toBeTruthy();
    const legend = document.querySelector(".sensor-history-legend");
    expect(within(legend).getByText("Mech Room")).toBeTruthy();
    expect(within(legend).getByText("Kitchen")).toBeTruthy();
  });

  // D13 (Service-Level Data Lineage), WSJF bug #4: a curated display_label
  // for THIS field wins over the device's own name in both the legend and
  // the table header -- the exact "temp_kitchen"/"temp_mech_room" mislabel
  // the bug report was about.
  it("uses a curated display_label instead of the device name in the legend and table header when one is set", async () => {
    const fieldsMap = Object.fromEntries(sensors.map(d => [d.deviceId, d.attributes.reportsFields]));
    const reportingRelationships = {
      "z2m-humid_mech": [{ semanticField: "humidity", displayLabel: "Mech Room Humidity" }],
      "z2m-humid_kitchen": [{ semanticField: "humidity", displayLabel: "Kitchen Humidity" }],
    };
    vi.stubGlobal("fetch", vi.fn((url) => {
      if (url.includes("/reported-fields")) return Promise.resolve({ ok: true, json: async () => fieldsMap });
      if (url.includes("/reporting-relationships")) return Promise.resolve({ ok: true, json: async () => reportingRelationships });
      return Promise.resolve({ ok: true, json: async () => telemetryResponse(url, points) });
    }));

    render(<SensorHistoryPanel devices={sensors} apiBase="http://cabin" tempUnit="F" />);

    const headerRow = (await screen.findAllByRole("row"))[0];
    expect(within(headerRow).getByText("Mech Room Humidity")).toBeTruthy();
    expect(within(headerRow).getByText("Kitchen Humidity")).toBeTruthy();
    expect(within(headerRow).queryByText("Mech Room")).toBeFalsy();
  });

  // 2026-08-27: closes the gap docs/MAINTENANCE.md flagged -- "Kidde's CO/CO2
  // history... aren't wired into this picker yet". Kidde's HA-discovered
  // entities are CO2_SENSOR/AIR_QUALITY_SENSOR/CO_SENSOR (not
  // TEMPERATURE_SENSOR), each its own separate device (one physical reading
  // per HA entity, unlike the Zigbee sensor's combined temp+humidity).
  const kiddeSensors = [
    { deviceId: "ha-cabin-sensor-kidde-co2", name: "Kidde CO2 Level", type: "CO2_SENSOR", state: "ONLINE", location: "cabin",
      attributes: { enabled: true, reportsFields: ["co2"] } },
    { deviceId: "ha-cabin-sensor-kidde-aqi", name: "Kidde Air Quality Index", type: "AIR_QUALITY_SENSOR", state: "ONLINE", location: "cabin",
      attributes: { enabled: true, reportsFields: ["airQualityIndex"] } },
    { deviceId: "ha-cabin-sensor-kidde-co", name: "Kidde CO Level", type: "CO_SENSOR", state: "ONLINE", location: "cabin",
      attributes: { enabled: true, reportsFields: ["co"] } },
  ];

  it("offers CO2/air-quality/CO as Field options, not just temperature/humidity, when Kidde devices are present", async () => {
    vi.stubGlobal("fetch", reportedFieldsFetch([...sensors, ...kiddeSensors], () => []));
    render(<SensorHistoryPanel devices={[...sensors, ...kiddeSensors]} apiBase="http://cabin" tempUnit="F" />);

    const fieldSelect = await screen.findByLabelText(/^field$/i);
    expect(within(fieldSelect).getByText("CO₂")).toBeTruthy();
    expect(within(fieldSelect).getByText("Air Quality Index")).toBeTruthy();
    expect(within(fieldSelect).getByText("CO")).toBeTruthy();
  });

  it("defaults the Field picker to a CO2 device's only real field, not the Zigbee temperature/humidity options", async () => {
    const fetchMock = reportedFieldsFetch(kiddeSensors, () => []);
    vi.stubGlobal("fetch", fetchMock);
    render(<SensorHistoryPanel devices={kiddeSensors} apiBase="http://cabin" tempUnit="F" />);

    await waitFor(() => expect(fetchMock.mock.calls.filter(c => c[0].includes("telemetry-history"))).toHaveLength(1));
    expect(fetchMock.mock.calls.filter(c => c[0].includes("telemetry-history"))[0][0]).toContain("deviceId=ha-cabin-sensor-kidde-co2");
    expect(fetchMock.mock.calls.filter(c => c[0].includes("telemetry-history"))[0][0]).toContain("field=co2");
    const fieldSelect = screen.getByLabelText(/^field$/i);
    expect(within(fieldSelect).queryByText("Temperature")).toBeNull();
    expect(within(fieldSelect).queryByText("Humidity")).toBeNull();
  });

  it("switching field re-scopes the selection and fetches only devices that report the new field", async () => {
    const fetchMock = reportedFieldsFetch([...sensors, ...kiddeSensors], () => []);
    vi.stubGlobal("fetch", fetchMock);
    render(<SensorHistoryPanel devices={[...sensors, ...kiddeSensors]} apiBase="http://cabin" tempUnit="F" />);
    // baseline: both humidity-reporting Zigbee sensors
    await waitFor(() => expect(fetchMock.mock.calls.filter(c => c[0].includes("telemetry-history"))).toHaveLength(2));
    fetchMock.mockClear();

    fireEvent.change(screen.getByLabelText(/^field$/i), { target: { value: "co" } });

    await waitFor(() => expect(fetchMock.mock.calls.filter(c => c[0].includes("telemetry-history"))).toHaveLength(1));
    const call = fetchMock.mock.calls.filter(c => c[0].includes("telemetry-history"))[0][0];
    expect(call).toContain("deviceId=ha-cabin-sensor-kidde-co");
    expect(call).toContain("field=co");
  });

  it("renders a Kidde CO2 reading with a ppm unit, not the Zigbee %/°F units", async () => {
    vi.stubGlobal("fetch", reportedFieldsFetch(kiddeSensors,
      () => [{ day: "2026-08-25T00:00:00Z", avg: 620, min: 590, max: 650, sampleCount: 40 }]));
    render(<SensorHistoryPanel devices={kiddeSensors} apiBase="http://cabin" tempUnit="F" />);

    expect(await screen.findByText("620 ppm (n=40)")).toBeTruthy();
  });

  // 2026-08-27: the user asked for the reading count to be its own real
  // column "for pivot type reporting on export" -- a wide table with a
  // repeated avg column per device (the on-screen table's own shape)
  // isn't actually pivotable in Excel/Sheets without unpivoting by hand
  // first. Long/tidy format (one row per date+device) is what a
  // PivotTable expects as-is.
  it("downloads a CSV in long/tidy format with count as its own column, not folded into the average", async () => {
    vi.stubGlobal("fetch", reportedFieldsFetch(sensors));
    const createObjectURL = vi.fn().mockReturnValue("blob:mock");
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
    render(<SensorHistoryPanel devices={sensors} apiBase="http://cabin" tempUnit="F" />);
    await screen.findAllByText("75% (n=8)");

    fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));

    expect(createObjectURL).toHaveBeenCalledOnce();
    const blob = createObjectURL.mock.calls[0][0];
    // jsdom's Blob has no working .text()/Response interop -- FileReader is
    // the one Blob-reading API jsdom actually implements faithfully.
    const text = await new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsText(blob);
    });
    const lines = text.split("\n");
    expect(lines[0]).toBe("date_utc,device,avg,count,partial,unit");
    expect(lines).toContain(`2026-08-24,"Mech Room",70,12,no,%`);
    expect(lines).toContain(`2026-08-25,"Kitchen",75,8,no,%`);
  });

  it("reads an instant on the named zone's clock and picks the earliest of today's highest readings", () => {
    expect(zonedTime("2026-11-27T20:37:12Z", "America/Chicago")).toMatchObject({ date: "2026-11-27", time: "14:37:12", offset: "-06:00" });
    expect(zonedTime("2026-11-01T06:30:00Z", "America/Chicago")).toMatchObject({ time: "01:30:00", offset: "-05:00" });
    expect(zonedTime("2026-11-01T07:30:00Z", "America/Chicago")).toMatchObject({ time: "01:30:00", offset: "-06:00" });
    expect(zonedTime("2026-11-27T00:00:00Z", "UTC")).toMatchObject({ time: "00:00:00", offset: "+00:00" });
    // 05:59Z is still the 26th in Chicago, so it is not today's reading.
    const points = [
      { max: 5000, maxAt: "2026-11-27T05:59:00Z" },
      { max: 2400, maxAt: "2026-11-27T20:37:12Z" },
      { max: 2400, maxAt: "2026-11-27T20:50:00Z" },
    ];
    expect(todaysPeak(points, "America/Chicago", new Date("2026-11-27T21:00:00Z"))).toBe(points[1]);
    expect(todaysPeak(points, "America/Chicago", new Date("2026-11-29T21:00:00Z"))).toBeNull();
  });

  // W-173: intraday resolution. Times are relative to now, so "today" is today in the property's zone.
  describe("intraday resolution", () => {
    const co2 = kiddeCo2();
    function kiddeCo2() {
      return { deviceId: "ha-cabin-sensor-kidde-co2", name: "Kidde CO2 Level", type: "CO2_SENSOR", state: "ONLINE",
        location: "cabin", attributes: { enabled: true, reportsFields: ["co2"] } };
    }
    const zone = "America/Chicago";
    function spikeFixture() {
      const spikeAt = new Date(Math.floor(Date.now() / 1000) * 1000);
      const start = new Date(Math.floor(spikeAt.getTime() / 300000) * 300000);
      const earlier = new Date(start.getTime() - 2 * 86400000);
      return {
        spikeAt, start,
        points: [
          { day: earlier.toISOString(), avg: 3000, min: 3000, max: 3000, sampleCount: 1, partial: true, maxAt: earlier.toISOString() },
          { day: start.toISOString(), avg: 900, min: 600, max: 2400, sampleCount: 6, partial: false, maxAt: spikeAt.toISOString() },
        ],
      };
    }
    const dayPoints = [{ day: "2026-08-25T00:00:00Z", avg: 620, min: 590, max: 650, sampleCount: 40, partial: false }];
    const intradayFetch = (points) => reportedFieldsFetch([co2], (url) => url.includes("bucket=") ? points : dayPoints,
      (pts) => pts === dayPoints
        ? { requestedDays: 30, effectiveDays: 30, clamped: false, points: pts }
        : { requestedDays: 30, effectiveDays: 30, clamped: false, bucket: "5m", timezone: zone, points: pts });
    const choose = async (value) => fireEvent.change(await screen.findByLabelText(/^resolution$/i), { target: { value } });
    const readBlob = (blob) => new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsText(blob);
    });

    it("defaults to 1 day and sends the same request as before", async () => {
      const fetchMock = intradayFetch([]);
      vi.stubGlobal("fetch", fetchMock);
      render(<SensorHistoryPanel devices={[co2]} apiBase="http://cabin" tempUnit="F" />);

      expect(await screen.findByText("620 ppm (n=40)")).toBeTruthy();
      expect(screen.getByLabelText(/^resolution$/i).value).toBe("1d");
      expect(fetchMock.mock.calls.some(c => c[0].includes("bucket"))).toBe(false);
      expect(screen.queryByRole("list", { name: /today's peak/i })).toBeNull();
    });

    it("shows today's same-day spike and its time in the named zone", async () => {
      const { points, spikeAt, start } = spikeFixture();
      const fetchMock = intradayFetch(points);
      vi.stubGlobal("fetch", fetchMock);
      render(<SensorHistoryPanel devices={[co2]} apiBase="http://cabin" tempUnit="F" />);
      await choose("5m");

      const peaks = await screen.findByRole("list", { name: /today's peak/i });
      expect(fetchMock.mock.calls.at(-1)[0]).toContain("bucket=5m");
      // The higher reading two days ago is not today's.
      expect(peaks.textContent).toBe(`Kidde CO2 Level: today's peak 2400 ppm at ${zonedTime(spikeAt, zone).label}`);
      expect(screen.getByText("900 ppm (max 2400 ppm, n=6)")).toBeTruthy();
      expect(screen.getByText(zonedTime(start, zone).label)).toBeTruthy();
      expect(screen.getByTestId(`peak-marker-${co2.deviceId}`).textContent).toContain("2400 ppm");
      expect(screen.getByText(new RegExp(`Times are ${zone} time`))).toBeTruthy();
    });

    it("exports the intraday series shown, with peak time, zone and unit", async () => {
      const { points, spikeAt, start } = spikeFixture();
      vi.stubGlobal("fetch", intradayFetch(points));
      const createObjectURL = vi.fn().mockReturnValue("blob:mock");
      vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
      render(<SensorHistoryPanel devices={[co2]} apiBase="http://cabin" tempUnit="F" />);
      await choose("5m");
      await screen.findByRole("list", { name: /today's peak/i });

      fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));

      const lines = (await readBlob(createObjectURL.mock.calls[0][0])).split("\n");
      expect(lines[0]).toBe("time,utc_offset,timezone,resolution,device,avg,min,max,max_time,count,partial,unit");
      expect(lines).toHaveLength(3);
      const at = zonedTime(start, zone);
      const peakAt = zonedTime(spikeAt, zone);
      expect(lines[2]).toBe(`${at.date} ${at.time},${at.offset},${zone},5m,"Kidde CO2 Level",900,600,2400,${peakAt.date} ${peakAt.time},6,no,ppm`);
    });

    it("says so instead of showing an empty chart when intraday needs a sign-in", async () => {
      vi.stubGlobal("fetch", vi.fn((url) => {
        if (url.includes("/reported-fields")) return Promise.resolve({ ok: true, json: async () => ({ [co2.deviceId]: ["co2"] }) });
        if (url.includes("bucket=")) return Promise.resolve({ ok: false, status: 401, json: async () => ({}) });
        return Promise.resolve({ ok: true, json: async () => ({ requestedDays: 30, effectiveDays: 30, clamped: false, points: dayPoints }) });
      }));
      render(<SensorHistoryPanel devices={[co2]} apiBase="http://cabin" tempUnit="F" />);
      await choose("15m");

      expect(await screen.findByText(/sign in to see them/i)).toBeTruthy();
      expect(screen.queryByText(/no co2 history/i)).toBeNull();
      expect(screen.getByRole("button", { name: "Download CSV" }).disabled).toBe(true);
    });

    it("never labels a day answer as intraday (demo links)", async () => {
      vi.stubGlobal("fetch", reportedFieldsFetch([co2], () => dayPoints));
      render(<SensorHistoryPanel devices={[co2]} apiBase="http://cabin" tempUnit="F" />);
      await choose("5m");

      expect(await screen.findByText(/shows 1 day values only/i)).toBeTruthy();
      expect(screen.getByText("620 ppm (n=40)")).toBeTruthy();
      expect(screen.queryByRole("list", { name: /today's peak/i })).toBeNull();
    });

    it("limits the table to the newest times and says so, while the CSV keeps every one", async () => {
      const base = Math.floor(Date.now() / 300000) * 300000;
      const many = Array.from({ length: SENSOR_HISTORY_TABLE_LIMIT + 20 }, (_, i) => {
        const day = new Date(base - (SENSOR_HISTORY_TABLE_LIMIT + 19 - i) * 300000).toISOString();
        return { day, avg: 600, min: 600, max: 600, sampleCount: 1, partial: false, maxAt: day };
      });
      vi.stubGlobal("fetch", intradayFetch(many));
      const createObjectURL = vi.fn().mockReturnValue("blob:mock");
      vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
      render(<SensorHistoryPanel devices={[co2]} apiBase="http://cabin" tempUnit="F" />);
      await choose("5m");

      expect(await screen.findByText(new RegExp(`newest ${SENSOR_HISTORY_TABLE_LIMIT} of ${many.length} times`))).toBeTruthy();
      expect(document.querySelectorAll(".sensor-history-table tbody tr")).toHaveLength(SENSOR_HISTORY_TABLE_LIMIT);
      fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
      expect((await readBlob(createObjectURL.mock.calls[0][0])).split("\n")).toHaveLength(many.length + 1);
    }, 20000);
  });

  // W-173: the "airQualityIndex" field holds Total VOC (ppb) and a unitless index. Units come per sensor.
  describe("air quality units come from each sensor", () => {
    const sensor = (id, name, attributes) => ({ deviceId: id, name, type: "AIR_QUALITY_SENSOR", state: "ONLINE",
      location: "cabin", attributes: { enabled: true, reportsFields: ["airQualityIndex"], ...attributes } });
    const mixed = [
      sensor("tvoc", "Total VOC", { device_class: "volatile_organic_compounds_parts", unit_of_measurement: "ppb" }),
      sensor("aqi", "Indoor Air Quality", { device_class: "aqi" }),
    ];
    const at = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
    const valueFor = (url) => url.includes("deviceId=tvoc") ? 1453.2 : 101.8;
    const point = (url) => ({ day: at, avg: valueFor(url), min: valueFor(url), max: valueFor(url), sampleCount: 3, partial: false, maxAt: at });

    it("reads a unit only from a volatile organic compound sensor's own metadata", () => {
      expect(airQualitySourceUnit(mixed[0])).toBe("ppb");
      expect(airQualitySourceUnit(mixed[1])).toBe("");
      expect(airQualitySourceUnit(sensor("a", "a", { device_class: "aqi", unit_of_measurement: "ppb" }))).toBe("");
      expect(airQualitySourceUnit(sensor("b", "b", { device_class: "volatile_organic_compounds_parts" }))).toBe("");
      expect(airQualitySourceUnit(sensor("c", "c", {}))).toBe("");
      expect(airQualitySourceUnit(undefined)).toBe("");
    });

    for (const [resolution, label] of [["1d", "day"], ["5m", "intraday"]]) {
      it(`shows and exports ppb on Total VOC only (${label})`, async () => {
        vi.stubGlobal("fetch", reportedFieldsFetch(mixed, (url) => [point(url)], (pts) => ({
          requestedDays: 30, effectiveDays: 30, clamped: false, points: pts,
          ...(resolution === "1d" ? {} : { bucket: resolution, timezone: "America/Chicago" }),
        })));
        const createObjectURL = vi.fn().mockReturnValue("blob:mock");
        vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
        render(<SensorHistoryPanel devices={mixed} apiBase="http://cabin" tempUnit="F" />);
        fireEvent.change(await screen.findByLabelText(/^resolution$/i), { target: { value: resolution } });

        const high = (text) => resolution === "1d" ? "" : `max ${text}, `;
        expect(await screen.findByText(`1453.2 ppb (${high("1453.2 ppb")}n=3)`)).toBeTruthy();
        expect(screen.getByText(`101.8 (${high("101.8")}n=3)`)).toBeTruthy();
        if (resolution !== "1d") {
          const peaks = screen.getByRole("list", { name: /today's peak/i });
          expect(peaks.textContent).toContain("Total VOC: today's peak 1453.2 ppb at");
          expect(peaks.textContent).toContain("Indoor Air Quality: today's peak 101.8 at");
        }
        fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
        const text = await new Promise(resolve => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.readAsText(createObjectURL.mock.calls[0][0]);
        });
        const [header, ...rows] = text.split("\n");
        expect(header.endsWith(",unit")).toBe(true);
        expect(rows.find(r => r.includes('"Total VOC"')).endsWith(",ppb")).toBe(true);
        expect(rows.find(r => r.includes('"Indoor Air Quality"')).endsWith(",")).toBe(true);
      });
    }
  });

  // The user reported not knowing what "(n=…)" meant at all until asking --
  // it must be explained on screen, not just present.
  it("explains what the (n=…) count means on screen", async () => {
    vi.stubGlobal("fetch", reportedFieldsFetch(sensors));
    render(<SensorHistoryPanel devices={sensors} apiBase="http://cabin" tempUnit="F" />);

    expect(await screen.findByText(/how many individual readings were averaged/i)).toBeTruthy();
  });

  // D16 (Reporting Topics IA, ratified 2026-09-05): the field/measurement
  // dropdown alone risked becoming a sprawling 15+-item list as the platform
  // grows -- the Topic tab-strip is the resolution, a fixed 5-tab layer
  // above the (now per-Topic-scoped) Field picker, 1:1 with the ratified
  // Topic table.
  describe("D16 Topic tab-strip", () => {
    it("renders all five ratified Topics, defaults to Comfort & Air, and disables Occupancy as coming soon", async () => {
      vi.stubGlobal("fetch", reportedFieldsFetch(sensors));
      render(<SensorHistoryPanel devices={sensors} apiBase="http://cabin" tempUnit="F" />);

      await screen.findByRole("tab", { name: /comfort & air/i });
      expect(screen.getByRole("tab", { name: /comfort & air/i }).getAttribute("aria-selected")).toBe("true");
      expect(screen.getByRole("tab", { name: /security & presence/i })).toBeTruthy();
      expect(screen.getByRole("tab", { name: /^energy$/i })).toBeTruthy();
      expect(screen.getByRole("tab", { name: /alert history/i })).toBeTruthy();
      expect(screen.getByRole("tab", { name: /occupancy/i }).disabled).toBe(true);
      // Unchanged pre-D16 behavior: Comfort & Air's own default field is still Humidity.
      expect(screen.getByLabelText(/^field$/i).value).toBe("humidity");
    });

    it("clicking a Topic with no chartable fields at this location shows an honest empty state, not a blank picker", async () => {
      vi.stubGlobal("fetch", reportedFieldsFetch(sensors)); // sensors only report humidity/temperature (comfort_air)
      render(<SensorHistoryPanel devices={sensors} apiBase="http://cabin" tempUnit="F" />);
      await screen.findByRole("tab", { name: /comfort & air/i });

      fireEvent.click(screen.getByRole("tab", { name: /energy/i }));

      expect(await screen.findByText(/no devices at this location report a field under this topic yet/i)).toBeTruthy();
      expect(screen.queryByLabelText(/^field$/i)).toBeNull();
    });

    // D15/D16: voltage/current are the one pair genuinely gated on the
    // reporting device's own DeviceType (POWER_METER only) -- everything
    // else in TOPIC_BY_FIELD is unconditional. This is the live regression
    // D16 fixed (a contact sensor's own battery voltage previously showed
    // up mislabeled as Energy) expressed as a Topic-tab test.
    it("Energy tab offers Power/Energy/Voltage/Current, but a battery-powered sensor's own voltage stays out of the device list", async () => {
      const powerMeter = { deviceId: "z2m-heater", name: "Heater", type: "POWER_METER", state: "ONLINE", location: "cabin",
        attributes: { enabled: true, reportsFields: ["power", "energy", "voltage", "current"] } };
      const batterySensor = { deviceId: "z2m-door", name: "Door", type: "CONTACT_SENSOR", state: "ONLINE", location: "cabin",
        attributes: { enabled: true, reportsFields: ["voltage"] } };
      const fieldsMap = { "z2m-heater": ["power", "energy", "voltage", "current"], "z2m-door": ["voltage"] };
      const reportingRelationships = {
        "z2m-heater": [
          { semanticField: "power", reportsTo: "energy" },
          { semanticField: "energy", reportsTo: "energy" },
          { semanticField: "voltage", reportsTo: "energy" },
          { semanticField: "current", reportsTo: "energy" },
        ],
        "z2m-door": [{ semanticField: "voltage", reportsTo: null }],
      };
      vi.stubGlobal("fetch", vi.fn((url) => {
        if (url.includes("/reported-fields")) return Promise.resolve({ ok: true, json: async () => fieldsMap });
        if (url.includes("/reporting-relationships")) return Promise.resolve({ ok: true, json: async () => reportingRelationships });
        return Promise.resolve({ ok: true, json: async () => [] });
      }));
      render(<SensorHistoryPanel devices={[powerMeter, batterySensor]} apiBase="http://cabin" tempUnit="F" />);
      await screen.findByRole("tab", { name: /^energy$/i });

      fireEvent.click(screen.getByRole("tab", { name: /^energy$/i }));

      const fieldSelect = await screen.findByLabelText(/^field$/i);
      expect(within(fieldSelect).getByText("Power")).toBeTruthy();
      expect(within(fieldSelect).getByText("Voltage")).toBeTruthy();
      // Defaults to Power (first Energy field) -- only the real power meter reports it.
      expect(screen.getByRole("button", { name: "Heater" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Door" })).toBeNull();

      fireEvent.change(fieldSelect, { target: { value: "voltage" } });
      await waitFor(() => expect(screen.getByRole("button", { name: "Heater" }).className).toContain("selected"));
      // The battery sensor also emits a raw "voltage" reading, but its
      // reporting-relationship resolves no Topic for it (not a POWER_METER)
      // -- it must never appear as a selectable device under Energy.
      expect(screen.queryByRole("button", { name: "Door" })).toBeNull();
    });

    it("Alert History tab shows currently active alerts from GET /api/alerts/active", async () => {
      const activeAlertsSnapshot = {
        generatedAt: "2026-09-05T12:00:00Z",
        alerts: [
          { alertId: "a1", sourceDeviceId: "leak_mech_room", sourceName: "Mech Room Leak", location: "cabin",
            condition: "water_leak", severity: "CRITICAL", evidenceAt: "2026-09-05T11:55:00Z",
            title: "Water leak detected", detail: "Leak sensor tripped" },
        ],
        counts: { CRITICAL: 1 },
      };
      const fieldsMap = Object.fromEntries(sensors.map(d => [d.deviceId, d.attributes.reportsFields]));
      vi.stubGlobal("fetch", vi.fn((url) => {
        if (url.includes("/reported-fields")) return Promise.resolve({ ok: true, json: async () => fieldsMap });
        if (url.includes("/alerts/active")) return Promise.resolve({ ok: true, json: async () => activeAlertsSnapshot });
        return Promise.resolve({ ok: true, json: async () => ({}) });
      }));
      render(<SensorHistoryPanel devices={sensors} apiBase="http://cabin" tempUnit="F" />);
      await screen.findByRole("tab", { name: /alert history/i });

      fireEvent.click(screen.getByRole("tab", { name: /alert history/i }));

      expect(await screen.findByText(/water leak detected/i)).toBeTruthy();
      expect(screen.getByText("CRITICAL")).toBeTruthy();
    });

    it("Occupancy tab cannot be selected and shows the Sprint 5 not-yet-built note if reached", async () => {
      vi.stubGlobal("fetch", reportedFieldsFetch(sensors));
      render(<SensorHistoryPanel devices={sensors} apiBase="http://cabin" tempUnit="F" />);
      const occupancyTab = await screen.findByRole("tab", { name: /occupancy/i });

      fireEvent.click(occupancyTab); // disabled -- must not change the active topic

      expect(occupancyTab.getAttribute("aria-selected")).toBe("false");
      expect(screen.queryByText(/sprint 5 design work/i)).toBeNull();
    });
  });
});

// jsdom has no PointerEvent; a MouseEvent carrying the pointer fields reaches the same React handlers.
function pointer(type, clientX, clientY) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
  Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: "mouse" } });
  return event;
}

describe("Monitoring reorder actually reaches the real grid (found 2026-08-25)", () => {
  afterEach(() => { cleanup(); localStorage.clear(); });

  const tempA = { deviceId: "temp-a", name: "Temp A", type: "TEMPERATURE_SENSOR", state: "ONLINE", location: "cabin", attributes: { temperature: 20 } };
  const tempB = { deviceId: "temp-b", name: "Temp B", type: "TEMPERATURE_SENSOR", state: "ONLINE", location: "cabin", attributes: { temperature: 22 } };
  const lock  = { deviceId: "lock-a", name: "Lock A", type: "LOCK", state: "LOCKED", location: "cabin" };

  // 2026-08-27 (user report, insurance-inspection-critical): a real, dead
  // orphaned entity (a 6-day-stale retained MQTT reading, unrelated to
  // this test's data) rendered as a normal-looking Monitoring tile
  // because this filter never checked `enabled` -- only `kpiTileFor`'s
  // type mapping gated what showed. A disabled device (or an unreviewed
  // candidate, which defaults to enabled:false) must not get a tile
  // indistinguishable from a real, in-use one.
  it("excludes a disabled device from the Monitoring grid entirely", () => {
    const disabled = { deviceId: "temp-c", name: "Temp C", type: "TEMPERATURE_SENSOR", state: "ONLINE",
      location: "cabin", attributes: { temperature: 99, enabled: false } };
    const { container } = render(
      <AppContext.Provider value={{ displayConfigs: {} }}>
        <MnSeeView devices={[tempA, disabled]} activeLocation="cabin" active={false} />
      </AppContext.Provider>
    );
    const kpiGrid = container.querySelector(".kpi-grid");
    expect(within(kpiGrid).queryByText("Temp C")).toBeNull();
    expect(within(kpiGrid).getByText("Temp A")).toBeTruthy();
  });

  it("puts the motion sensor on the dashboard, revealing the reading only to a signed-in viewer", () => {
    const motion = { deviceId: "z2m-motion_entry", name: "motion_entry_movement_detect", type: "MOTION_SENSOR",
      state: "ONLINE", location: "cabin", attributes: { occupancy: true, battery: 100 } };
    const renderWith = (auth) => render(
      <AppContext.Provider value={{ displayConfigs: {} }}>
        <MnSeeView devices={[tempA, motion]} activeLocation="cabin" active={false} auth={auth} />
      </AppContext.Provider>
    );

    const out = renderWith({ signedIn: false });
    const gridOut = out.container.querySelector(".kpi-grid");
    expect(within(gridOut).getByText("motion_entry_movement_detect")).toBeTruthy();
    expect(within(gridOut).getByText("Sign in for status")).toBeTruthy();
    expect(within(gridOut).queryByText(/battery/)).toBeNull();
    expect(within(gridOut).queryByText("Motion")).toBeNull();
    cleanup();

    const inn = renderWith({ signedIn: true });
    expect(within(inn.container.querySelector(".kpi-grid")).getByText("Motion")).toBeTruthy();
  });

  it("renders an enrolled switch through its enabled service without enabling the parent", () => {
    const parent={deviceId:"legacy-parent",name:"Dehumidifier",type:"HOME_ASSISTANT_ENTITY",
      location:"cabin",state:"UNKNOWN",attributes:{enabled:false,smartSwitch:true,deviceLifecycle:"ASSIGNED"}};
    const service={deviceId:"ha-watts",name:"Duplicate watts",type:"POWER_METER",location:"cabin",
      state:"ONLINE",attributes:{enabled:true,parentDeviceId:"legacy-parent",entityId:"sensor.watts",
        serviceRole:"measurement",sourceReportedFields:["power"],power:0}};
    const {container}=render(<AppContext.Provider value={{displayConfigs:{}}}>
      <MnSeeView devices={[parent,service]} activeLocation="cabin" active={false}/>
    </AppContext.Provider>);
    const grid=container.querySelector(".kpi-grid");
    expect(within(grid).getByText("Dehumidifier")).toBeTruthy();
    // The reading stays large and the wording is smaller, so the value is now several spans: assert the whole value's text.
    expect(within(grid).getByText((_, el) => el?.classList?.contains("kpi-value") && el.textContent === "0 W · Energy unavailable · State unknown")).toBeTruthy();
    expect(within(grid).queryByText("Duplicate watts")).toBeNull();
    expect(within(grid).queryByText(/Reported readings|Electrical details|Enabled services/)).toBeNull();
    expect(parent.attributes.enabled).toBe(false);
  });

  it("opens the parent device from a service tile by click and keyboard, but not while reordering", () => {
    const parent={...tempA,deviceId:"parent"};
    const service={...tempB,attributes:{temperature:22,parentDeviceId:"parent"}};
    const focus=vi.fn(), panel=vi.fn();
    const renderTiles=reorder=>render(<AppContext.Provider value={{displayConfigs:{},
      devices:[parent,service],setPendingDeviceFocus:focus,setActivePanel:panel}}>
      <MnSeeView devices={[service]} activeLocation="cabin" active={false} reorderMode={reorder}/>
    </AppContext.Provider>);
    const view=renderTiles(false);
    const tile=screen.getByRole("button",{name:"Open Temp B in Devices"});
    fireEvent.click(tile);
    expect(focus).toHaveBeenLastCalledWith("parent");
    expect(panel).toHaveBeenLastCalledWith("DEVICE_MANAGER");
    fireEvent.keyDown(tile,{key:"Enter"});
    fireEvent.keyDown(tile,{key:" "});
    expect(focus).toHaveBeenCalledTimes(3);
    view.unmount(); focus.mockClear(); panel.mockClear();
    const reordered=renderTiles(true);
    fireEvent.click(reordered.container.querySelector(".kpi-tile"));
    expect(focus).not.toHaveBeenCalled();
  });

  it("renders tiles in the saved order, not the old fixed type-bucket order", () => {
    // Saved order deliberately puts the lock before both temp sensors --
    // the previous fixed-bucket rendering always showed every temp sensor
    // before every lock, regardless of any saved preference.
    localStorage.setItem("order.monitoring.cabin", JSON.stringify(["lock-a", "temp-b", "temp-a"]));
    const { container } = render(
      <AppContext.Provider value={{ displayConfigs: {} }}>
        <MnSeeView devices={[tempA, tempB, lock]} activeLocation="cabin" active={false} />
      </AppContext.Provider>
    );
    // Scoped to .kpi-grid -- SensorHistoryPanel's own sensor picker also
    // renders these device names (as <option> text), unrelated to tile order.
    const kpiGrid = container.querySelector(".kpi-grid");
    const labels = within(kpiGrid).getAllByText(/^(Temp A|Temp B|Lock A)$/).map(el => el.textContent);
    expect(labels).toEqual(["Lock A", "Temp B", "Temp A"]);
  });

  it("drags the real grid tile itself, not a separate list row, and persists the new order", () => {
    const { container } = render(
      <AppContext.Provider value={{ displayConfigs: {} }}>
        <MnSeeView devices={[tempA, tempB, lock]} activeLocation="cabin" active={false} reorderMode />
      </AppContext.Provider>
    );
    const kpiGrid = container.querySelector(".kpi-grid");
    const tileA = within(kpiGrid).getByText("Temp A").closest(".kpi-tile");
    const tileLock = within(kpiGrid).getByText("Lock A").closest(".kpi-tile");

    // jsdom does no layout, so say which element is under the pointer.
    document.elementFromPoint = () => tileLock;
    fireEvent(tileA, pointer("pointerdown", 0, 0));
    fireEvent(window, pointer("pointermove", 40, 40));
    fireEvent(window, pointer("pointerup", 40, 40));
    delete document.elementFromPoint;

    // No saved order existed beforehand, so natural array order was
    // [temp-a, temp-b, lock-a] (indices 0,1,2). Dragging temp-a (0) onto
    // lock-a (2) splices it out and reinserts at index 2 -- standard
    // move semantics, same as reorderIds elsewhere in this file -- which
    // shifts temp-b to the front, not temp-a.
    const saved = JSON.parse(localStorage.getItem("order.monitoring.cabin"));
    expect(saved).toEqual(["temp-b", "lock-a", "temp-a"]);
  });
});

// Covers Phase 7 §4c -- CameraEventsPanel's real server-side pagination/
// filtering (replacing the old client-side isCameraEvent filter + hard
// 30-event cap). See EventController's own comment and
// docs/ontology.yaml's cabin_camera_event entry.
describe("buildCameraEventsUrl", () => {
  it("requests only camera event types (DETECTION_*/MOTION_*)", () => {
    const url = buildCameraEventsUrl("http://cabin-hub:8090", 0);
    expect(url).toContain("eventTypePrefix=DETECTION_,MOTION_");
  });

  it("requests the first page at offset 0", () => {
    const url = buildCameraEventsUrl("http://cabin-hub:8090", 0);
    expect(url).toContain("offset=0");
    expect(url).toContain("limit=30");
  });

  it("requests subsequent pages at the given offset", () => {
    const url = buildCameraEventsUrl("http://cabin-hub:8090", 30);
    expect(url).toContain("offset=30");
  });

  it("targets the given location's apiBase", () => {
    const url = buildCameraEventsUrl("http://home-hub:8080", 0);
    expect(url.startsWith("http://home-hub:8080/api/events?")).toBe(true);
  });

  // Found 2026-08-12 (user report): window=24h was hardcoded, so "Load
  // older" could never actually reach anything past 24h no matter how many
  // times clicked. window is now a real parameter, defaulting to 24h so
  // existing behavior/tests above are unchanged.
  it("defaults to a 24h window when none is given", () => {
    const url = buildCameraEventsUrl("http://cabin-hub:8090", 0);
    expect(url).toContain("window=24h");
  });

  it("uses the given window instead of the default", () => {
    const url = buildCameraEventsUrl("http://cabin-hub:8090", 0, "240h");
    expect(url).toContain("window=240h");
  });

  // 2026-08-15: a location can have real devices (AldrichFront, Home) before
  // it has its own deployed backend -- CameraEventsPanel falls back to
  // querying cabin's own apiBase filtered by this param instead. No filter
  // by default so cabin's own (already-deployed) behavior is unaffected.
  it("omits the location filter by default", () => {
    const url = buildCameraEventsUrl("http://cabin-hub:8090", 0);
    expect(url).not.toContain("location=");
  });

  it("adds a location filter when given one", () => {
    const url = buildCameraEventsUrl("http://cabin-hub:8090", 0, "24h", "home");
    expect(url).toContain("location=home");
  });
});

// 2026-08-15: FrigateEventReconciliationService/MqttBridgeService now feed
// MOTION_ON/OFF events into the same stream as real DETECTION_* activity
// -- this is CameraEventsPanel's client-side split that keeps motion from
// burying replayable detections (rendered as a separate, collapsed-by-
// default section instead of inline at the same weight).
describe("groupCameraEvents", () => {
  const detection = { eventId: "d1", eventType: "DETECTION_UPDATE" };
  const motionOn = { eventId: "m1", eventType: "MOTION_ON" };
  const motionOff = { eventId: "m2", eventType: "MOTION_OFF" };

  it("splits detections and motion events into separate buckets", () => {
    const { detections, motionEvents } = groupCameraEvents([detection, motionOn, motionOff]);
    expect(detections).toEqual([detection]);
    expect(motionEvents).toEqual([motionOn, motionOff]);
  });

  it("preserves original order within each bucket", () => {
    const detection2 = { eventId: "d2", eventType: "DETECTION_NEW" };
    const { detections } = groupCameraEvents([detection, motionOn, detection2]);
    expect(detections.map(e => e.eventId)).toEqual(["d1", "d2"]);
  });

  it("handles an empty list", () => {
    expect(groupCameraEvents([])).toEqual({ detections: [], motionEvents: [] });
  });

  it("does not throw on an entry with a missing eventType", () => {
    const { detections } = groupCameraEvents([{ eventId: "x" }]);
    expect(detections).toHaveLength(1);
  });
});

// 2026-08-15: a media 404 (clip/snapshot expired out of Frigate's shorter
// retention window, or never had footage) is expected now that the event
// list itself can reach back further than clips are ever kept -- see
// FrigateEventReconciliationService's backfillDays vs Frigate's own
// retain.days. Any other status is a real failure and should read as one.
describe("classifyMediaFetchStatus", () => {
  it("classifies 404 as missing, not an error", () => {
    expect(classifyMediaFetchStatus(404)).toBe("missing");
  });

  it("classifies every other status as a real error", () => {
    expect(classifyMediaFetchStatus(500)).toBe("error");
    expect(classifyMediaFetchStatus(401)).toBe("error");
    expect(classifyMediaFetchStatus(undefined)).toBe("error");
  });
});

describe("cameraEventsWindowLabel", () => {
  it("has a human-readable label for every offered window value", () => {
    CAMERA_EVENTS_WINDOWS.forEach(w => {
      expect(cameraEventsWindowLabel(w.value)).toBe(w.label);
    });
  });

  it("falls back to a generic label instead of crashing on an unknown value", () => {
    expect(cameraEventsWindowLabel("999h")).toBe("the selected range");
    expect(cameraEventsWindowLabel(undefined)).toBe("the selected range");
  });
});

describe("CameraEventsPanel — time range window", () => {
  afterEach(() => { cleanup(); localStorage.removeItem("cameraEvents.window"); });

  function mockAuth() {
    return {
      configured: true, signedIn: true, sessionExpired: false, userEmail: "nate@example.com",
      signOut: vi.fn(), signIn: vi.fn(), accessToken: "tok",
      authedFetch: vi.fn().mockResolvedValue({ ok: true, json: async () => [] }),
    };
  }

  function renderPanel(auth = mockAuth()) {
    return render(
      <AppContext.Provider value={{ locationCfg: { apiBase: "http://cabin-hub:8090" } }}>
        <CameraEventsPanel auth={auth} />
      </AppContext.Provider>
    );
  }

  it("fetches the default 24h window on first load", async () => {
    const auth = mockAuth();
    renderPanel(auth);

    await waitFor(() => expect(auth.authedFetch).toHaveBeenCalled());
    expect(auth.authedFetch.mock.calls[0][0]).toContain("window=24h");
    expect(await screen.findByText(/No camera activity in last 24 hours/)).toBeTruthy();
  });

  it("refetches with the newly selected window and updates the empty-state message", async () => {
    const auth = mockAuth();
    renderPanel(auth);
    await waitFor(() => expect(auth.authedFetch).toHaveBeenCalled());

    fireEvent.change(screen.getByLabelText("Camera events time range"), { target: { value: "240h" } });

    await waitFor(() => {
      const urls = auth.authedFetch.mock.calls.map(c => c[0]);
      expect(urls.some(u => u.includes("window=240h"))).toBe(true);
    });
    expect(await screen.findByText(/No camera activity in last 10 days/)).toBeTruthy();
  });

  it("persists the selected window to localStorage and restores it on next mount", async () => {
    const auth = mockAuth();
    renderPanel(auth);
    fireEvent.change(screen.getByLabelText("Camera events time range"), { target: { value: "72h" } });
    await waitFor(() => expect(localStorage.getItem("cameraEvents.window")).toBe("72h"));
    cleanup();

    const auth2 = mockAuth();
    renderPanel(auth2);

    await waitFor(() => expect(auth2.authedFetch).toHaveBeenCalled());
    expect(auth2.authedFetch.mock.calls[0][0]).toContain("window=72h");
  });
});

// 2026-09-22 (user request): bulk-select clips from Camera Events and
// download them locally, named so they're identifiable without opening
// them, no pivot to Frigate needed.
describe("cameraClipFilename", () => {
  it("names a cabin camera clip cabin_<camera>_<local-DTM><offset>.mp4 (C-BC-1)", () => {
    // Local components deliberately, not toISOString() (always UTC) --
    // matches every on-screen timestamp in this panel, all rendered via
    // toLocaleString(). Fixed via explicit local Date components so this
    // test itself isn't timezone-dependent.
    // toISOString() renders in UTC, so build the input the same way the
    // real event payload does -- an ISO string -- but assert against the
    // local Date the component itself will construct from it.
    const d = new Date(2026, 8, 22, 14, 5, 9); // months are 0-based: September
    const iso = d.toISOString();
    const expected = new Date(iso);
    const pad = (n) => String(n).padStart(2, "0");
    const offsetMinutes = -expected.getTimezoneOffset();
    const offsetSign = offsetMinutes < 0 ? "-" : "+";
    const offsetAbs = Math.abs(offsetMinutes);
    const offset = `${offsetSign}${pad(Math.floor(offsetAbs / 60))}${pad(offsetAbs % 60)}`;
    const want = `cabin_driveway_${expected.getFullYear()}-${pad(expected.getMonth() + 1)}-${pad(expected.getDate())}T${pad(expected.getHours())}${pad(expected.getMinutes())}${pad(expected.getSeconds())}${offset}.mp4`;
    expect(cameraClipFilename("driveway", iso)).toBe(want);
  });

  it("strips the home_ prefix from the camera name so it isn't duplicated", () => {
    const name = cameraClipFilename("home_aldrich_front", "2026-09-22T19:30:05.000Z");
    expect(name.startsWith("home_aldrich_front_")).toBe(true);
    expect(name).not.toContain("home_home_");
  });

  it("is filesystem-safe -- no colons from the time portion", () => {
    const name = cameraClipFilename("front_door", "2026-09-22T19:30:05.000Z");
    expect(name).not.toContain(":");
    expect(name.endsWith(".mp4")).toBe(true);
  });

  it("sanitizes to [A-Za-z0-9_.+-] (C-BC-1) even with an unexpected sourceDeviceId", () => {
    const name = cameraClipFilename("front door!", "2026-09-22T19:30:05.000Z");
    expect(name).toMatch(/^[A-Za-z0-9_.+-]+$/);
  });
});

describe("cameraClipDownloadTarget", () => {
  const apiBase = "http://cabin-hub:8090";

  it("a detection with a native Frigate clip downloads via /clip", () => {
    const event = { eventId: "e1", eventType: "DETECTION_UPDATE", sourceDeviceId: "front_door",
      timestamp: "2026-09-22T19:30:05.000Z", payload: { frigateEventId: "frigate-1", hasClip: true } };
    const target = cameraClipDownloadTarget(apiBase, event);
    expect(target.url).toBe(`${apiBase}/api/camera/events/frigate-1/clip`);
    expect(target.filename).toContain("front_door");
  });

  it("a detection with no clip has no download target", () => {
    const event = { eventId: "e2", eventType: "DETECTION_UPDATE", sourceDeviceId: "front_door",
      timestamp: "2026-09-22T19:30:05.000Z", payload: { frigateEventId: "frigate-2", hasClip: false } };
    expect(cameraClipDownloadTarget(apiBase, event)).toBeNull();
  });

  it("a motion-only event always gets a clip-by-time target -- availability isn't known until fetched", () => {
    const event = { eventId: "cabin-event-9", eventType: "MOTION_ON", sourceDeviceId: "driveway",
      timestamp: "2026-09-22T19:30:05.000Z", payload: {} };
    const target = cameraClipDownloadTarget(apiBase, event);
    expect(target.url).toBe(`${apiBase}/api/camera/events/cabin-event-9/clip-by-time`);
  });
});

describe("CameraEventsPanel — bulk clip download", () => {
  afterEach(() => { cleanup(); localStorage.removeItem("cameraEvents.window"); });

  const detectionWithClip = { eventId: "e1", eventType: "DETECTION_UPDATE", sourceDeviceId: "front_door",
    timestamp: "2026-09-22T19:30:05.000Z", payload: { frigateEventId: "frigate-1", hasClip: true, hasSnapshot: false, label: "person", score: 0.9 } };
  const detectionNoClip = { eventId: "e2", eventType: "DETECTION_UPDATE", sourceDeviceId: "front_door",
    timestamp: "2026-09-22T19:31:00.000Z", payload: { frigateEventId: "frigate-2", hasClip: false, hasSnapshot: false, label: "person", score: 0.6 } };
  const motionOn = { eventId: "cabin-event-9", eventType: "MOTION_ON", sourceDeviceId: "driveway",
    timestamp: "2026-09-22T19:32:00.000Z", payload: {} };

  function mockAuth(events) {
    return {
      configured: true, signedIn: true, sessionExpired: false, userEmail: "nate@example.com",
      signOut: vi.fn(), signIn: vi.fn(), accessToken: "tok",
      authedFetch: vi.fn((url) => {
        if (url.includes("/api/camera/list")) return Promise.resolve({ ok: true, json: async () => [] });
        if (url.includes("/api/events")) return Promise.resolve({ ok: true, json: async () => events });
        // Any clip/clip-by-time fetch.
        return Promise.resolve({ ok: true, blob: async () => new Blob(["fake video bytes"], { type: "video/mp4" }) });
      }),
    };
  }

  function renderPanel(auth) {
    return render(
      <AppContext.Provider value={{ locationCfg: { apiBase: "http://cabin-hub:8090" } }}>
        <CameraEventsPanel auth={auth} />
      </AppContext.Provider>
    );
  }

  it("shows a checkbox only for rows with an actual clip to fetch", async () => {
    const auth = mockAuth([detectionWithClip, detectionNoClip]);
    renderPanel(auth);

    expect(await screen.findByLabelText("Select front_door clip for download")).toBeTruthy();
    // Two rows share the same accessible name -- only the clip-having one renders a checkbox at all.
    expect(screen.getAllByLabelText("Select front_door clip for download")).toHaveLength(1);
  });

  it("the download button is disabled until something is selected", async () => {
    const auth = mockAuth([detectionWithClip]);
    renderPanel(auth);
    await screen.findByLabelText("Select front_door clip for download");

    expect(screen.getByRole("button", { name: /Download selected/ }).disabled).toBe(true);

    fireEvent.click(screen.getByLabelText("Select front_door clip for download"));
    expect(screen.getByRole("button", { name: /Download selected \(1\)/ }).disabled).toBe(false);
  });

  it("downloads every selected clip (detection and motion-only) with the expected filenames, one at a time", async () => {
    const createObjectURL = vi.fn().mockReturnValue("blob:mock");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
    const auth = mockAuth([detectionWithClip, motionOn]);
    renderPanel(auth);
    await screen.findByLabelText("Select front_door clip for download");
    // Motion is collapsed by default -- expand it to reach its checkbox, same as a real user would.
    fireEvent.click(screen.getByText(/motion event/));

    fireEvent.click(screen.getByLabelText("Select front_door clip for download"));
    fireEvent.click(await screen.findByLabelText("Select driveway clip for download"));
    fireEvent.click(screen.getByRole("button", { name: /Download selected \(2\)/ }));

    await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(2));
    expect(revokeObjectURL).toHaveBeenCalledTimes(2);
    const fetchedUrls = auth.authedFetch.mock.calls.map(c => c[0]);
    expect(fetchedUrls).toContain("http://cabin-hub:8090/api/camera/events/frigate-1/clip");
    expect(fetchedUrls).toContain("http://cabin-hub:8090/api/camera/events/cabin-event-9/clip-by-time");
    expect(await screen.findByText("Downloaded 2 clips.")).toBeTruthy();
    // Selection clears after a completed batch.
    expect(screen.getByRole("button", { name: /Download selected$/ }).disabled).toBe(true);
  });

  it("a 404 on one clip doesn't abort the rest of the batch, and is reported honestly", async () => {
    const createObjectURL = vi.fn().mockReturnValue("blob:mock");
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
    const flaky = { eventId: "e3", eventType: "DETECTION_UPDATE", sourceDeviceId: "driveway",
      timestamp: "2026-09-22T19:33:00.000Z", payload: { frigateEventId: "frigate-3", hasClip: true } };
    const auth = {
      configured: true, signedIn: true, sessionExpired: false, userEmail: "nate@example.com",
      signOut: vi.fn(), signIn: vi.fn(), accessToken: "tok",
      authedFetch: vi.fn((url) => {
        if (url.includes("/api/camera/list")) return Promise.resolve({ ok: true, json: async () => [] });
        if (url.includes("/api/events")) return Promise.resolve({ ok: true, json: async () => [detectionWithClip, flaky] });
        if (url.includes("frigate-3")) return Promise.resolve({ ok: false, status: 404 });
        return Promise.resolve({ ok: true, blob: async () => new Blob(["ok"], { type: "video/mp4" }) });
      }),
    };
    renderPanel(auth);
    await screen.findByLabelText("Select front_door clip for download");

    fireEvent.click(screen.getByRole("checkbox", { name: "Select all with a clip" }));
    fireEvent.click(screen.getByRole("button", { name: /Download selected \(2\)/ }));

    expect(await screen.findByText(/Downloaded 1 of 2/)).toBeTruthy();
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    // C-BC-2: the miss is named, not just tallied.
    const unavailableItem = await screen.findByText(/not available — outside recording retention/);
    expect(unavailableItem.textContent).toContain("driveway");
  });
});

// 2026-09-16 (user report): refreshCameraList() had its own
// `if (!auth.accessToken) return;` guard, written 2026-08-16 -- 19 days
// before CabinSession existed, when the raw ~1-hour Google token really
// was the only auth mechanism. When CabinSession shipped 2026-09-04 as the
// 30-day persistent login, every other data hook in this file (refresh()
// in this same component included) was already just calling authedFetch()
// directly, which prefers CabinSession automatically -- this one guard was
// never revisited. Net effect: for ~11 days, anyone relying on CabinSession
// (i.e. anyone whose accessToken had expired -- the normal state for any
// session older than an hour) silently got zero "Watch live" buttons on
// every location, with camera event history still working fine (refresh()
// has no such guard) and no error surfaced anywhere. Zero prior test
// coverage caught this -- these tests close that gap.
describe("CameraEventsPanel — live camera buttons work with CabinSession-only auth", () => {
  afterEach(cleanup);

  function mockAuthCabinSessionOnly() {
    return {
      configured: true, signedIn: true, sessionExpired: false, userEmail: "nate@example.com",
      signOut: vi.fn(), signIn: vi.fn(), accessToken: null, cabinSessionToken: "cabin-session-tok",
      authedFetch: vi.fn((url) => Promise.resolve(
        url.includes("/api/camera/list")
          ? { ok: true, json: async () => [{ name: "driveway", enabled: true }, { name: "front_door", enabled: true }] }
          : { ok: true, json: async () => [] }
      )),
    };
  }

  it("renders a Watch-live button per enabled camera when only a CabinSession is present (no accessToken)", async () => {
    const auth = mockAuthCabinSessionOnly();

    render(
      <AppContext.Provider value={{ locationCfg: { apiBase: "http://cabin-hub:8090" } }}>
        <CameraEventsPanel auth={auth} />
      </AppContext.Provider>
    );

    expect(await screen.findByRole("button", { name: /Watch Driveway live/ })).toBeTruthy();
    expect(await screen.findByRole("button", { name: /Watch Front Door live/ })).toBeTruthy();
  });

  it("still requests the camera list at all -- the actual regression was this call never firing", async () => {
    const auth = mockAuthCabinSessionOnly();

    render(
      <AppContext.Provider value={{ locationCfg: { apiBase: "http://cabin-hub:8090" } }}>
        <CameraEventsPanel auth={auth} />
      </AppContext.Provider>
    );

    await waitFor(() => {
      const urls = auth.authedFetch.mock.calls.map(c => c[0]);
      expect(urls.some(u => u.includes("/api/camera/list"))).toBe(true);
    });
  });

  // Same bug class, found in the same investigation: this effect actually
  // starts blinkbridge's on-demand liveview session server-side. Had its
  // own separate `if (!auth.accessToken) return;` guard -- so even after
  // the button-rendering fix above, clicking "Watch driveway live" would
  // show the button and open CameraLiveView's <img>, but the underlying
  // Blink liveview session would never actually start for a
  // CabinSession-only user.
  it("actually starts the liveview session when a live camera is selected, CabinSession-only", async () => {
    const auth = mockAuthCabinSessionOnly();

    render(
      <AppContext.Provider value={{ locationCfg: { apiBase: "http://cabin-hub:8090" } }}>
        <CameraEventsPanel auth={auth} />
      </AppContext.Provider>
    );

    fireEvent.click(await screen.findByRole("button", { name: /Watch Driveway live/ }));

    await waitFor(() => {
      const urls = auth.authedFetch.mock.calls.map(c => c[0]);
      expect(urls.some(u => u.includes("/api/camera/driveway/liveview/start"))).toBe(true);
    });
  });
});

// Same bug class as CameraEventsPanel above, found in the same
// investigation: OpportunityCard's logAction()/setStatus() each had their
// own `if (!auth.accessToken) return Promise.resolve();` guard -- the
// "Worth exploring"/"Not for us"/etc. buttons render fine for a
// CabinSession-only user (the surrounding render gate already correctly
// checks auth.signedIn), but clicking them silently did nothing at all.
describe("OpportunityCard — actions work with CabinSession-only auth", () => {
  afterEach(cleanup);

  function mockOpportunity() {
    return {
      id: "opp-1", findingType: "underutilized_capability", confidence: "high",
      status: "new", summary: "Test opportunity", sources: [], relatedEntityIds: [],
      actionable: null, checkedAt: new Date().toISOString(), provider: "test",
    };
  }

  function mockAuthCabinSessionOnly() {
    return {
      configured: true, signedIn: true, sessionExpired: false, userEmail: "nate@example.com",
      accessToken: null, cabinSessionToken: "cabin-session-tok",
      authedFetch: vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
    };
  }

  it("logs an action and updates status when 'Worth exploring' is clicked", async () => {
    const auth = mockAuthCabinSessionOnly();
    render(
      <OpportunityCard apiBase="http://cabin-hub:8090" auth={auth}
        opportunity={mockOpportunity()} entityLabels={{}} onChanged={() => {}} />
    );

    fireEvent.click(screen.getByRole("button", { name: /Worth exploring/ }));

    await waitFor(() => {
      const urls = auth.authedFetch.mock.calls.map(c => c[0]);
      expect(urls.some(u => u.includes("/api/tech-id/findings/opp-1/actions"))).toBe(true);
      expect(urls.some(u => u === "http://cabin-hub:8090/api/tech-id/findings/opp-1")).toBe(true);
    });
  });
});

// 2026-08-15: a location's devices (e.g. Home's AldrichFront, relayed
// through the cabin M920q's own blinkbridge/Frigate) can exist before that
// location has its own deployed backend. CameraEventsPanel falls back to
// cabin's own apiBase, filtered server-side, rather than hitting a
// non-existent home-hub server -- same fallback pattern RulesPanel's
// hasOwnNodeRed already uses for Node-RED embeds.
describe("CameraEventsPanel — undeployed location falls back to cabin, filtered", () => {
  afterEach(cleanup);

  function mockAuth() {
    return {
      configured: true, signedIn: true, sessionExpired: false, userEmail: "nate@example.com",
      signOut: vi.fn(), signIn: vi.fn(), accessToken: "tok",
      authedFetch: vi.fn().mockResolvedValue({ ok: true, json: async () => [] }),
    };
  }

  it("queries cabin's apiBase with a location filter when Home isn't deployed", async () => {
    const auth = mockAuth();

    render(
      <AppContext.Provider value={{ locationCfg: { id: "home", apiBase: "http://home-hub:8080" } }}>
        <CameraEventsPanel auth={auth} />
      </AppContext.Provider>
    );

    await waitFor(() => expect(auth.authedFetch).toHaveBeenCalled());
    const url = auth.authedFetch.mock.calls[0][0];
    expect(url.startsWith("http://cabin-hub:8090/api/events?")).toBe(true);
    expect(url).toContain("location=home");
  });

  // 2026-08-16 (user report): this test used to assert the opposite --
  // "no location filter for cabin" -- on the theory that cabin's own
  // backend only ever holds cabin's own data. That stopped being true the
  // moment Home's AldrichFront started reconciling into the same shared
  // cabin_event table (it has no independently deployed backend of its
  // own yet), so viewing "Cabin" was silently showing Home's camera too.
  it("queries cabin's apiBase WITH a location=cabin filter, since cabin's backend can also hold another location's events", async () => {
    const auth = mockAuth();

    render(
      <AppContext.Provider value={{ locationCfg: { id: "cabin", apiBase: "http://cabin-hub:8090" } }}>
        <CameraEventsPanel auth={auth} />
      </AppContext.Provider>
    );

    await waitFor(() => expect(auth.authedFetch).toHaveBeenCalled());
    const url = auth.authedFetch.mock.calls[0][0];
    expect(url.startsWith("http://cabin-hub:8090/api/events?")).toBe(true);
    expect(url).toContain("location=cabin");
  });

  it("applies no location filter when viewing 'both' (locationCfg is null)", async () => {
    const auth = mockAuth();

    render(
      <AppContext.Provider value={{ locationCfg: null }}>
        <CameraEventsPanel auth={auth} />
      </AppContext.Provider>
    );

    await waitFor(() => expect(auth.authedFetch).toHaveBeenCalled());
    const url = auth.authedFetch.mock.calls[0][0];
    expect(url).not.toContain("location=");
  });
});

// Covers Phase 7 §1b -- see docs/ontology.yaml's hub_location entity and
// mergeHubLocations' own comment in App.jsx.
describe("mergeHubLocations", () => {
  const cabin = { id: "cabin", label: "Cabin", apiBase: "http://cabin-hub:8090", grafanaUrl: "http://cabin-hub:3002" };
  const home = { id: "home", label: "Home", apiBase: "http://home-hub:8080" };
  const current = { cabin, home };

  it("adds an entirely new location from the API response", () => {
    const result = mergeHubLocations(current, [{ id: "lakehouse", label: "Lake House", apiBase: "http://lakehouse-hub:8080" }]);
    expect(Object.keys(result)).toEqual(["cabin", "home", "lakehouse"]);
    expect(result.lakehouse.label).toBe("Lake House");
  });

  it("overrides fields on an existing location the API returns a value for", () => {
    const result = mergeHubLocations(current, [{ id: "cabin", label: "Cabin (renamed)" }]);
    expect(result.cabin.label).toBe("Cabin (renamed)");
  });

  it("preserves existing fields the API response doesn't include", () => {
    const result = mergeHubLocations(current, [{ id: "cabin", label: "Cabin (renamed)" }]);
    // apiBase/grafanaUrl weren't in the API row -- must not be wiped to null
    expect(result.cabin.apiBase).toBe("http://cabin-hub:8090");
    expect(result.cabin.grafanaUrl).toBe("http://cabin-hub:3002");
  });

  it("does not mutate the object passed in as `current`", () => {
    mergeHubLocations(current, [{ id: "cabin", label: "Cabin (renamed)" }]);
    expect(current.cabin.label).toBe("Cabin"); // unchanged
  });

  it("skips rows with no id rather than throwing", () => {
    const result = mergeHubLocations(current, [{ label: "No id here" }, null, undefined]);
    expect(Object.keys(result)).toEqual(["cabin", "home"]);
  });

  it("handles an empty or missing API response", () => {
    expect(mergeHubLocations(current, [])).toEqual(current);
    expect(mergeHubLocations(current, undefined)).toEqual(current);
  });
});

// Covers the 2026-08-07 finding: the "API offline" badge required EVERY
// attempted location fetch to succeed, including home-hub's -- which is
// always going to fail until home-hub is actually deployed, permanently
// showing "offline" while viewing Home/Both regardless of cabin's real
// health. isLocationDeployed() is refreshDevices' signal for which
// locations' failures should actually count. See isLocationDeployed's
// own comment in App.jsx.
describe("isLocationDeployed", () => {
  it("treats the undeployed Docker-internal placeholder as not deployed", () => {
    expect(isLocationDeployed({ id: "home", apiBase: "http://home-hub:8080" })).toBe(false);
  });

  it("treats a real hostname/IP apiBase as deployed", () => {
    expect(isLocationDeployed({ id: "cabin", apiBase: "https://api.unicornpingpong.com" })).toBe(true);
    expect(isLocationDeployed({ id: "cabin", apiBase: "http://100.77.44.113:8090" })).toBe(true);
  });

  it("does not false-positive on a different location's placeholder-shaped host", () => {
    // "home"'s own placeholder host must not accidentally clear "cabin"'s check or vice versa
    expect(isLocationDeployed({ id: "cabin", apiBase: "http://home-hub:8080" })).toBe(true);
  });

  it("handles a missing apiBase without throwing", () => {
    expect(isLocationDeployed({ id: "home", apiBase: null })).toBe(false);
    expect(isLocationDeployed({ id: "home" })).toBe(false);
    expect(isLocationDeployed(null)).toBe(false);
  });
});

// Covers Phase 7 §3 -- place-card reordering. Renders the real
// FamilyHubPanel (not a reimplementation), reusing the same
// useDraggableOrder hook and localStorage key ("order.places") the app
// itself uses, so this exercises the actual integration, not just a
// pure helper. See docs/EXECUTION_PLAN_2026-08-07_template-theme-camera.md
// §3.
describe("FamilyHubPanel reordering", () => {
  const ORDER_KEY = "order.places";

  beforeEach(() => localStorage.removeItem(ORDER_KEY));
  afterEach(() => { cleanup(); localStorage.removeItem(ORDER_KEY); });

  function renderPanel() {
    return render(
      <ThemeProvider>
        <AppContext.Provider value={{ devices: [] }}>
          <FamilyHubPanel />
        </AppContext.Provider>
      </ThemeProvider>
    );
  }

  it("renders a card per location with no saved order", () => {
    renderPanel();
    expect(screen.getByText("Cabin")).toBeTruthy();
    expect(screen.getByText("Home")).toBeTruthy();
  });

  it("respects a previously-saved order from localStorage on initial render", () => {
    localStorage.setItem(ORDER_KEY, JSON.stringify(["home", "cabin"]));
    renderPanel();
    const labels = screen.getAllByText(/^(Cabin|Home)$/).map(el => el.textContent);
    expect(labels).toEqual(["Home", "Cabin"]);
  });

  it("toggling Reorder makes cards draggable and shows a drag handle", () => {
    const { container } = renderPanel();
    expect(container.querySelectorAll(".family-hub-drag-handle")).toHaveLength(0);

    fireEvent.click(screen.getByText("Reorder"));

    const wraps = container.querySelectorAll(".family-hub-card-wrap");
    expect(wraps.length).toBeGreaterThan(0);
    wraps.forEach(w => expect(w.getAttribute("draggable")).toBe("true"));
    expect(container.querySelectorAll(".family-hub-drag-handle")).toHaveLength(wraps.length);

    fireEvent.click(screen.getByText("Done"));
    expect(container.querySelectorAll(".family-hub-drag-handle")).toHaveLength(0);
  });

  it("a drag-and-drop persists the new order to localStorage", () => {
    const { container } = renderPanel();
    fireEvent.click(screen.getByText("Reorder"));

    const [first, second] = container.querySelectorAll(".family-hub-card-wrap");
    const dataTransfer = { effectAllowed: null };
    fireEvent.dragStart(first, { dataTransfer });
    fireEvent.dragOver(second, { dataTransfer });
    fireEvent.drop(second, { dataTransfer });

    expect(JSON.parse(localStorage.getItem(ORDER_KEY))).toEqual(["home", "cabin"]);
  });
});

// Covers the 2026-08-08 finding: hub_location's full backend CRUD
// (Phase 7 §1b) has existed since that work landed, but nothing in the
// frontend ever called POST /api/locations -- there was no way to add a
// place through the UI. User's own framing: "I will be adding another
// location" -- this needed to actually exist before that's possible.
describe("FamilyHubPanel — Add Place", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  function renderPanel() {
    return render(
      <ThemeProvider>
        <AppContext.Provider value={{ devices: [] }}>
          <FamilyHubPanel />
        </AppContext.Provider>
      </ThemeProvider>
    );
  }

  it("Add Place reveals a form requiring at least ID and Display Name", async () => {
    renderPanel();
    fireEvent.click(screen.getByText("Add Place"));

    expect(screen.getByPlaceholderText("lakehouse")).toBeTruthy();

    fireEvent.click(screen.getByText("Create Place"));

    await waitFor(() => expect(screen.getByText(/ID and Display Name are required/)).toBeTruthy());
  });

  it("submitting a valid form POSTs only the filled-in fields", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);
    // onCreated() calls window.location.reload() (a real full reload is
    // the simplest way to pick up the new location -- see App.jsx's own
    // comment). jsdom logs a harmless "Not implemented: navigation"
    // stderr line for this -- it's not a failure, jsdom's Location.reload
    // isn't configurable enough in this version to stub cleanly, and the
    // assertions below don't depend on the reload actually doing anything.
    renderPanel();
    fireEvent.click(screen.getByText("Add Place"));

    fireEvent.change(screen.getByPlaceholderText("lakehouse"), { target: { value: "lakehouse" } });
    fireEvent.change(screen.getByPlaceholderText("Lake House"), { target: { value: "Lake House" } });
    fireEvent.click(screen.getByText("Create Place"));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/locations$/);
    expect(opts.method).toBe("POST");
    const body = JSON.parse(opts.body);
    expect(body).toEqual({ id: "lakehouse", label: "Lake House" });
  });

  it("shows the server's error message rather than swallowing a failed create", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 400, text: async () => "id is required" }));
    renderPanel();
    fireEvent.click(screen.getByText("Add Place"));
    fireEvent.change(screen.getByPlaceholderText("lakehouse"), { target: { value: "x" } });
    fireEvent.change(screen.getByPlaceholderText("Lake House"), { target: { value: "X" } });
    fireEvent.click(screen.getByText("Create Place"));

    await waitFor(() => expect(screen.getByText("id is required")).toBeTruthy());
  });

  // W-32 (2026-10-04): POST /api/locations now needs a signed-in session, so the
  // create must go through the auth object's authedFetch, not a plain fetch.
  function renderPanelWithAuth(authedFetch) {
    return render(
      <ThemeProvider>
        <AppContext.Provider value={{ devices: [] }}>
          <FamilyHubPanel auth={{ authedFetch }} />
        </AppContext.Provider>
      </ThemeProvider>
    );
  }

  function fillAndSubmit() {
    fireEvent.click(screen.getByText("Add Place"));
    fireEvent.change(screen.getByPlaceholderText("lakehouse"), { target: { value: "lakehouse" } });
    fireEvent.change(screen.getByPlaceholderText("Lake House"), { target: { value: "Lake House" } });
    fireEvent.click(screen.getByText("Create Place"));
  }

  it("creates the place through the signed-in authedFetch, never a bare fetch", async () => {
    const plainFetch = vi.fn();
    vi.stubGlobal("fetch", plainFetch);
    const authedFetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    renderPanelWithAuth(authedFetch);
    fillAndSubmit();

    await waitFor(() => expect(authedFetch).toHaveBeenCalled());
    const [url, opts] = authedFetch.mock.calls[0];
    expect(url).toMatch(/\/api\/locations$/);
    expect(opts.method).toBe("POST");
    expect(plainFetch).not.toHaveBeenCalled();
  });

  it("tells a signed-out user to sign in instead of showing a bare 401", async () => {
    const authedFetch = vi.fn().mockResolvedValue({ ok: false, status: 401, text: async () => "Missing bearer token" });
    renderPanelWithAuth(authedFetch);
    fillAndSubmit();

    await waitFor(() => expect(screen.getByText(/needs a signed-in household session/)).toBeTruthy());
    expect(screen.queryByText("Missing bearer token")).toBeNull();
  });

  it("gives a read-only guest or viewer the same sign-in message on 403", async () => {
    const authedFetch = vi.fn().mockResolvedValue({ ok: false, status: 403, text: async () => "forbidden" });
    renderPanelWithAuth(authedFetch);
    fillAndSubmit();

    await waitFor(() => expect(screen.getByText(/needs a signed-in household session/)).toBeTruthy());
  });
});

describe("allLocationsLabel", () => {
  it("reads as Both for exactly two locations", () => {
    expect(allLocationsLabel(2)).toBe("Both");
  });

  it("reads as All once a third location exists", () => {
    expect(allLocationsLabel(3)).toBe("All");
    expect(allLocationsLabel(5)).toBe("All");
  });

  it("still reads as Both for a single-location instance", () => {
    expect(allLocationsLabel(1)).toBe("Both");
  });
});

// Covers the 2026-08-08 request: "offline" was firing the instant a device
// missed one poll interval, which is misleading (not-yet-reported vs.
// actually-unreachable). checkinStatusLabel is the pure function that maps
// GET /api/devices/checkin-status onto the badge shown on device cards.
describe("checkinStatusLabel", () => {
  it("never overrides an ALARM or CRITICAL state, regardless of checkin status", () => {
    expect(checkinStatusLabel("ALARM", "MISSED")).toBeNull();
    expect(checkinStatusLabel("CRITICAL", "LATE")).toBeNull();
  });

  it("shows a grace-tier label for LATE without implying the device is broken", () => {
    expect(checkinStatusLabel("OFFLINE", "LATE")).toEqual({ text: "Late checking in", cls: "state-late" });
  });

  it("shows a distinct label for MISSED", () => {
    expect(checkinStatusLabel("OFFLINE", "MISSED")).toEqual({ text: "Not responding", cls: "state-offline" });
  });

  it("shows NOT_CONFIGURED for disabled/not-yet-installed devices", () => {
    expect(checkinStatusLabel("UNKNOWN", "NOT_CONFIGURED")).toEqual({ text: "No check-in schedule", cls: "state-not-configured" });
  });

  it("falls through to the raw state for ON_SCHEDULE or missing data", () => {
    expect(checkinStatusLabel("ONLINE", "ON_SCHEDULE")).toBeNull();
    expect(checkinStatusLabel("ONLINE", undefined)).toBeNull();
  });
});

describe("groupDevices", () => {
  const devices = [
    { deviceId: "one", type: "LOCK", state: "ONLINE", attributes: { deviceLifecycle: "ASSIGNED", discoveredFrom: "Home Assistant", room: "Entry" } },
    { deviceId: "two", type: "MOTION_SENSOR", state: "ONLINE", attributes: { deviceLifecycle: "CANDIDATE", discoveredFrom: "Zigbee2MQTT", room: "Entry" } },
  ];

  it("supports horizontal UI group dimensions without changing device order", () => {
    expect(groupDevices(devices, "room")).toEqual([["Entry", devices]]);
    expect(groupDevices(devices, "candidate").map(([name]) => name)).toEqual(["Assigned", "Candidates"]);
  });

  it("groups by workflow affiliation (alerting/automations/hvac), unmapped types fall back to Other", () => {
    const withHvac = [...devices, { deviceId: "three", type: "THERMOSTAT", state: "ONLINE", attributes: {} },
      { deviceId: "four", type: "POWER_METER", state: "ONLINE", attributes: {} }];
    const grouped = groupDevices(withHvac, "workflow");
    expect(grouped.map(([name]) => name)).toEqual(["Alerting", "Automations", "HVAC", "Other"]);
    expect(grouped.find(([name]) => name === "Alerting")[1].map(d => d.deviceId)).toEqual(["two"]);
    expect(grouped.find(([name]) => name === "Automations")[1].map(d => d.deviceId)).toEqual(["one"]);
  });

  it("WORKFLOW_BY_TYPE matches the three workflows named in the request plus a safe fallback", () => {
    expect(WORKFLOW_BY_TYPE.SMOKE_ALARM).toBe("Alerting");
    expect(WORKFLOW_BY_TYPE.THERMOSTAT).toBe("HVAC");
    expect(WORKFLOW_BY_TYPE.LOCK).toBe("Automations");
    expect(WORKFLOW_BY_TYPE.DASHBOARD).toBeUndefined(); // groupDevices falls back to "Other"
  });
});

describe("workflowsForDevice", () => {
  const leakDetected = { workflowId: "wf-leak", name: "Leak shutoff", location: "cabin", enabled: true,
    triggerDeviceId: "z2m-leak_mech_room", actions: [{ targetDeviceId: "z2m-main_water_valve" }] };
  const partyModeAlert = { workflowId: "wf-party", name: "Party mode alert", location: "cabin", enabled: true,
    triggerDeviceId: "fridge-partymode", actions: [{ targetDeviceId: "notify-nate" }] };
  const twoStepNotify = { workflowId: "wf-two-step", name: "Two-step notify", location: "cabin", enabled: false,
    triggerDeviceId: "z2m-door_front_contact",
    actions: [{ targetDeviceId: "notify-nate" }, { targetDeviceId: "z2m-leak_mech_room" }] };
  const workflows = [leakDetected, partyModeAlert, twoStepNotify];

  it("matches a device that is the trigger", () => {
    expect(workflowsForDevice(workflows, "z2m-leak_mech_room").map(w => w.workflowId))
      .toEqual(["wf-leak", "wf-two-step"]); // also matches as an action target in the second workflow
  });

  it("matches a device that is only an action target, not the trigger", () => {
    expect(workflowsForDevice(workflows, "z2m-main_water_valve").map(w => w.workflowId)).toEqual(["wf-leak"]);
  });

  it("matches a device referenced by more than one action step in the same workflow only once", () => {
    const selfReferencing = { workflowId: "wf-self", name: "Self", triggerDeviceId: "x",
      actions: [{ targetDeviceId: "x" }, { targetDeviceId: "x" }] };
    expect(workflowsForDevice([selfReferencing], "x")).toHaveLength(1);
  });

  it("returns an empty list for a device in no workflow, not a fallback category", () => {
    expect(workflowsForDevice(workflows, "z2m-motion_entry")).toEqual([]);
  });

  it("handles a missing/undefined workflows list without throwing", () => {
    expect(workflowsForDevice(undefined, "any-device")).toEqual([]);
    expect(workflowsForDevice(workflows, null)).toEqual([]);
  });
});

// 2026-08-25 (user report): a device's workflow-badge count on its row had
// no way to actually see WHICH workflows or drill into them -- neither
// DmDeviceDetail (See) nor DmEditForm (Change) rendered anything using the
// already-correct workflowsForDevice(). This is deliberately read-only
// (Fire/Activate/Delete stay on WorkflowRow in RulesPanel, tested there) --
// covers the empty state, real rows, and the "Manage in Rules & Alerts"
// jump, in both places it's rendered.
describe("DmDeviceWorkflows drill-down (See + Change)", () => {
  afterEach(cleanup);

  const device = { deviceId: "z2m-leak_mech_room", name: "Mech Room Leak", type: "WATER_LEAK_SENSOR",
    state: "ONLINE", location: "cabin", attributes: { deviceLifecycle: "ASSIGNED" } };
  const activeWorkflow = { workflowId: "wf-leak", name: "Leak shutoff", location: "cabin", enabled: true,
    triggerDeviceId: "z2m-leak_mech_room", actions: [{ targetDeviceId: "z2m-main_water_valve" }] };
  const draftWorkflow = { workflowId: "wf-draft", name: "Draft rule", location: "cabin", enabled: false,
    triggerDeviceId: "z2m-leak_mech_room", actions: [] };
  const workflows = [activeWorkflow, draftWorkflow];

  it("See mode (DmDeviceDetail): shows where an imported candidate came from, its original id and when it was confirmed", () => {
    const imported = { deviceId: "smartthings-kitchen_temp", name: "Kitchen Temp", type: "TEMPERATURE_SENSOR",
      state: "UNKNOWN", location: "cabin",
      attributes: { deviceLifecycle: "CANDIDATE", importedFrom: "smartthings", originalId: "st-abc-123",
        registeredAt: "2026-09-20T15:00:00Z" } };
    render(<DmDeviceDetail device={imported} workflows={[]} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);

    expect(screen.getByText("Imported from")).toBeTruthy();
    expect(screen.getByText(/SmartThings · id st-abc-123 · confirmed /)).toBeTruthy();
    expect(screen.getByText(/Discovered from SmartThings\./)).toBeTruthy();
    // shown in its own row, not repeated as raw key/value attributes
    expect(screen.queryByText("registeredAt")).toBeNull();
    expect(screen.queryByText("importedFrom")).toBeNull();
  });

  it("See mode (DmDeviceDetail): a device not imported from a platform shows no Imported-from row and keeps an unrelated originalId attribute", () => {
    const native = { ...device, attributes: { deviceLifecycle: "ASSIGNED", originalId: "keep-me" } };
    render(<DmDeviceDetail device={native} workflows={[]} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);

    expect(screen.queryByText("Imported from")).toBeNull();
    expect(screen.getByText("originalId")).toBeTruthy();
  });

  it("See mode (DmDeviceDetail): shows an honest empty state for a device in no workflow", () => {
    render(<DmDeviceDetail device={device} workflows={[]} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);
    expect(screen.getByText("Workflows (0)")).toBeTruthy();
    expect(screen.getByText("Not used by any workflow yet.")).toBeTruthy();
  });

  it("See mode (DmDeviceDetail): lists real workflow names and trigger→action summaries, active and draft both", () => {
    render(<DmDeviceDetail device={device} workflows={workflows} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);
    expect(screen.getByText("Workflows (2)")).toBeTruthy();
    expect(screen.getByText("Leak shutoff")).toBeTruthy();
    expect(screen.getByText("Draft rule")).toBeTruthy();
    expect(screen.getByText(/z2m-leak_mech_room.*z2m-main_water_valve/)).toBeTruthy();
  });

  it("See mode: 'Manage in Rules & Alerts' calls onManageWorkflows, only shown once there's something to manage", () => {
    const onManageWorkflows = vi.fn();
    const { rerender } = render(<DmDeviceDetail device={device} workflows={[]} onConfigure={() => {}}
      onLifecycleAction={vi.fn()} onManageWorkflows={onManageWorkflows} />);
    expect(screen.queryByRole("button", { name: /manage in rules/i })).toBeNull();

    rerender(<DmDeviceDetail device={device} workflows={workflows} onConfigure={() => {}}
      onLifecycleAction={vi.fn()} onManageWorkflows={onManageWorkflows} />);
    fireEvent.click(screen.getByRole("button", { name: /manage in rules/i }));
    expect(onManageWorkflows).toHaveBeenCalledOnce();
  });

  it("Change mode (DmEditForm): shows the same real workflow list", () => {
    render(<DmEditForm device={device} onSaved={() => {}} workflows={workflows} />);
    expect(screen.getByText("Workflows (2)")).toBeTruthy();
    expect(screen.getByText("Leak shutoff")).toBeTruthy();
  });

  it("Change mode (DmEditForm): empty state when the device isn't in any workflow", () => {
    render(<DmEditForm device={{ ...device, deviceId: "unrelated-device" }} onSaved={() => {}} workflows={workflows} />);
    expect(screen.getByText("Not used by any workflow yet.")).toBeTruthy();
  });
});

// 2026-08-25 (user report): "no safe one-tap action is mapped yet" gave no
// explanation of what a one-tap action is, and its "Use Change to review
// its configuration" instruction wasn't a link -- a dead end. Now honest
// about what the preset actually covers, with a real button that reuses
// the See→Change onConfigure path (so the same device stays selected,
// per the DeviceManagerPanel fix below).
describe("DmCapabilityActions — one-tap action hint", () => {
  afterEach(cleanup);

  const outOfPresetDevice = {
    deviceId: "climate-1", name: "Thermostat", type: "THERMOSTAT", state: "ONLINE", location: "cabin",
    attributes: { deviceLifecycle: "ASSIGNED", capabilities: ["COMMAND"], entityId: "climate.thermostat" },
  };

  it("explains the preset instead of unexplained 'one-tap action' jargon, and offers a real way into Change", () => {
    const onConfigure = vi.fn();
    render(<DmDeviceDetail device={outOfPresetDevice} onConfigure={onConfigure} onLifecycleAction={vi.fn()} />);
    expect(screen.getByText(/safe one-tap buttons for a small preset of actions/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /review its configuration in change/i }));
    expect(onConfigure).toHaveBeenCalledOnce();
  });

  it("still offers real one-tap buttons for a whitelisted domain (switch/light/cover) -- unchanged", () => {
    const switchDevice = { ...outOfPresetDevice, deviceId: "switch-1", type: "GOOGLE_HOME_DEVICE",
      attributes: { ...outOfPresetDevice.attributes, entityId: "switch.porch" } };
    render(<DmDeviceDetail device={switchDevice} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Turn on" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Turn off" })).toBeTruthy();
    expect(screen.queryByText(/safe one-tap buttons for a small preset/i)).toBeNull();
  });
});

describe("DmCapabilityActions: no dashboard command buttons for a valve or a lock (safety order 2026-10-31)", () => {
  afterEach(cleanup);

  const base = { state: "ONLINE", location: "cabin", type: "HOME_ASSISTANT_ENTITY",
    attributes: { deviceLifecycle: "ASSIGNED", capabilities: ["COMMAND"] } };

  it("renders no Turn on, Turn off, Open or Close for the main water valve, however it is named", () => {
    const valves = [
      { ...base, deviceId: "z2m-main_water_valve", name: "Main shutoff", attributes: { ...base.attributes, entityId: "switch.main_water_valve" } },
      { ...base, deviceId: "ha-cabin-switch-x", name: "Main Water Valve", attributes: { ...base.attributes, entityId: "switch.shutoff" } },
      { ...base, deviceId: "ha-cabin-cover-y", name: "Shutoff", attributes: { ...base.attributes, entityId: "cover.water_valve" } },
    ];
    for (const valve of valves) {
      cleanup();
      render(<DmDeviceDetail device={valve} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);
      for (const label of ["Turn on", "Turn off", "Open", "Close"]) {
        expect(screen.queryByRole("button", { name: label }), `${valve.deviceId} ${label}`).toBeNull();
      }
      expect(screen.getByText(/does not send commands to a valve or a lock/i)).toBeTruthy();
    }
  });

  it("a lock keeps the secure Lock button and loses Unlock", () => {
    const lock = { ...base, deviceId: "lock_front", name: "Front Door Lock", type: "LOCK",
      attributes: { ...base.attributes, entityId: "lock.front_door" } };
    render(<AppContext.Provider value={{ refreshDevices: vi.fn() }}>
      <DmDeviceDetail device={lock} onConfigure={() => {}} onLifecycleAction={vi.fn()} />
    </AppContext.Provider>);
    expect(screen.getByRole("button", { name: /^lock$/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /unlock/i })).toBeNull();
  });

  it("anything else named lock gets no buttons, and an ordinary switch still does", () => {
    const relay = { ...base, deviceId: "ha-cabin-switch-z", name: "Garage Lock Relay", attributes: { ...base.attributes, entityId: "switch.garage_lock" } };
    render(<DmDeviceDetail device={relay} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Turn on" })).toBeNull();
    cleanup();
    const porch = { ...base, deviceId: "ha-cabin-switch-p", name: "Porch Light", attributes: { ...base.attributes, entityId: "switch.porch" } };
    render(<DmDeviceDetail device={porch} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Turn on" })).toBeTruthy();
  });

  it("dashboardCommandLimit also uses the device type and capability, not only the labels", () => {
    expect(dashboardCommandLimit({ deviceId: "a", name: "Plug", type: "WATER_VALVE" })).toBe("none");
    expect(dashboardCommandLimit({ deviceId: "a", name: "Plug", type: "POWER_METER", attributes: { capabilities: ["COMMAND", "ACCESS_CONTROL"] } })).toBe("lock-only");
    expect(dashboardCommandLimit({ deviceId: "a", name: "Plug", type: "POWER_METER", attributes: { capabilities: ["COMMAND"] } })).toBeNull();
  });

  it("dashboardCommandLimit mirrors the backend rules", () => {
    expect(dashboardCommandLimit({ deviceId: "z2m-main_water_valve" })).toBe("none");
    expect(dashboardCommandLimit({ deviceId: "a", name: "Water Valve" })).toBe("none");
    expect(dashboardCommandLimit({ deviceId: "a", type: "LOCK", name: "Water valve lock" })).toBe("none");
    expect(dashboardCommandLimit({ deviceId: "lock_front", type: "LOCK", name: "Front Door Lock" })).toBe("lock-only");
    expect(dashboardCommandLimit({ deviceId: "g", name: "Garage Lock Relay" })).toBe("none");
    expect(dashboardCommandLimit({ deviceId: "p", name: "Porch Light" })).toBeNull();
    expect(dashboardCommandLimit(null)).toBeNull();
  });
});

describe("Device Manager lifecycle visibility", () => {
  const assigned = { deviceId: "assigned", attributes: { deviceLifecycle: "ASSIGNED" } };
  const available = { deviceId: "available", attributes: { deviceLifecycle: "AVAILABLE" } };
  const candidate = { deviceId: "candidate", attributes: { deviceLifecycle: "CANDIDATE" } };
  const deferred = { deviceId: "deferred", attributes: { deviceLifecycle: "DEFERRED" } };
  const ignored = { deviceId: "ignored", attributes: { deviceLifecycle: "IGNORED" } };
  const legacyConfigured = { deviceId: "legacy", attributes: {} };
  const devices = [assigned, available, candidate, deferred, ignored, legacyConfigured];

  // 2026-08-25: the default used to exclude candidates -- but every OTHER
  // option in this dropdown narrows the view, so a default that silently
  // hid undecided candidates wasn't actually "everything you should see
  // by default." Merged the old separate "all" filter into this same
  // default (relabeled "All In-Scope + Candidates" in the dropdown).
  it("shows in-scope devices AND candidates in the default view -- deferred/ignored still excluded", () => {
    expect(filterDeviceManagerDevices(devices).map(d => d.deviceId))
      .toEqual(["assigned", "available", "candidate", "legacy"]);
  });

  it("shows candidates only when Candidates is the only State checked", () => {
    expect(filterDeviceManagerDevices(devices, { lifecycle: ["CANDIDATE"] }).map(d => d.deviceId)).toEqual(["candidate"]);
  });

  it("shows deferred/ignored devices when their State boxes are checked -- the 'Review previously exposed' mode's own filter shape", () => {
    expect(filterDeviceManagerDevices(devices, { lifecycle: ["DEFERRED", "IGNORED"] }).map(d => d.deviceId))
      .toEqual(["deferred", "ignored"]);
  });

  // 2026-09-16: Parent-only and State used to be one mutually-exclusive
  // enum (parents_only/candidates/previous/in_scope) -- a real, reasonable
  // combination like "parent devices only, but not Candidate or Assigned"
  // simply couldn't be expressed. Now they're independent facets on the
  // same call.
  it("combines Parent-only with an arbitrary State selection", () => {
    expect(filterDeviceManagerDevices(devices, { parentOnly: true, lifecycle: ["AVAILABLE", "DEFERRED"] }).map(d => d.deviceId))
      .toEqual(["available", "deferred"]);
  });

  // 2026-08-27 (user report): grouping by Type produced one enormous
  // catch-all group (every un-typed HA sub-entity/service, 100+ rows on
  // the real cabin instance) dwarfing every other group -- reusing the
  // same parentDeviceId relationship the toolbar's device-count toggle
  // already reads (countParentDevices) as a real list filter so a person
  // can actually collapse down to just the physical devices.
  it("shows only devices without a parentDeviceId when Parent devices only is on", () => {
    const child = { deviceId: "child", attributes: { deviceLifecycle: "ASSIGNED", parentDeviceId: "assigned" } };
    const withChild = [...devices, child];
    expect(filterDeviceManagerDevices(withChild, { parentOnly: true }).map(d => d.deviceId))
      .toEqual(["assigned", "available", "candidate", "legacy"]);
  });

  it("Parent devices only still excludes deferred/ignored devices by default, same as the default view", () => {
    expect(filterDeviceManagerDevices(devices, { parentOnly: true }).map(d => d.deviceId))
      .toEqual(["assigned", "available", "candidate", "legacy"]);
  });

  it("always reconciles Lifecycle grouping to every state, Parent-only ignored", () => {
    expect(resolveDeviceManagerFilter("candidate", { parentOnly: true, lifecycle: ["CANDIDATE"] }))
      .toEqual({ parentOnly: false, lifecycle: LIFECYCLE_FILTER_OPTIONS.map(o => o.value) });
    const saved = { parentOnly: true, lifecycle: ["CANDIDATE"] };
    expect(resolveDeviceManagerFilter("workflow", saved)).toBe(saved);
  });

  // r8 (Code Sprint 6 #1): "Device Manager CANDIDATE listing can filter by original_platform."
  describe("source-platform facet (importedFrom)", () => {
    const stCandidate = { deviceId: "st-1", attributes: { deviceLifecycle: "CANDIDATE", importedFrom: "smartthings" } };
    const ringCandidate = { deviceId: "ring-1", attributes: { deviceLifecycle: "CANDIDATE", importedFrom: "ring" } };
    const stAssigned = { deviceId: "st-2", attributes: { deviceLifecycle: "ASSIGNED", importedFrom: "smartthings" } };
    const mixed = [...devices, stCandidate, ringCandidate, stAssigned];

    it("lists only the platforms that actually have a device, sorted", () => {
      expect(importedFromOptions(mixed)).toEqual(["ring", "smartthings"]);
      expect(importedFromOptions(devices)).toEqual([]);
    });

    it("labels known platforms and passes an unknown one through unchanged", () => {
      expect(importedFromLabel("smartthings")).toBe("SmartThings");
      expect(importedFromLabel("ring")).toBe("Ring");
      expect(importedFromLabel("matter")).toBe("matter");
    });

    it("narrows to one platform and composes with the State facet", () => {
      expect(filterDeviceManagerDevices(mixed, { importedFrom: "smartthings" }).map(d => d.deviceId))
        .toEqual(["st-1", "st-2"]);
      expect(filterDeviceManagerDevices(mixed, { importedFrom: "smartthings", lifecycle: ["CANDIDATE"] }).map(d => d.deviceId))
        .toEqual(["st-1"]);
    });

    it("no platform selected leaves the list exactly as before", () => {
      expect(filterDeviceManagerDevices(mixed, { importedFrom: "" }).map(d => d.deviceId))
        .toEqual(filterDeviceManagerDevices(mixed).map(d => d.deviceId));
    });

    it("Lifecycle grouping still applies the platform choice while showing every state", () => {
      expect(resolveDeviceManagerFilter("candidate", { parentOnly: true, lifecycle: ["CANDIDATE"], importedFrom: "ring" }))
        .toEqual({ parentOnly: false, lifecycle: LIFECYCLE_FILTER_OPTIONS.map(o => o.value), importedFrom: "ring" });
    });
  });

  it("derives legacy candidate booleans but prefers the lifecycle enum", () => {
    expect(deviceLifecycleState({ attributes: { candidate: true } })).toBe("CANDIDATE");
    expect(deviceLifecycleState({ attributes: { candidate: true, deviceLifecycle: "available" } })).toBe("AVAILABLE");
    expect(deviceLifecycleState({ attributes: {} })).toBe("ASSIGNED");
  });
});

// 2026-08-25: the toolbar's "157 devices" counted every HA sub-entity as
// its own device (Kidde's ~9-18 entities, Liebherr's 9, etc.) with no way
// to tell how many physical things that represents. countParentDevices
// is the "parent devices only" half of the new toggle.
describe("countParentDevices", () => {
  it("counts every device when none has a parent set (today's real-world starting state)", () => {
    const devices = [
      { deviceId: "a", attributes: {} },
      { deviceId: "b", attributes: {} },
      { deviceId: "c", attributes: {} },
    ];
    expect(countParentDevices(devices)).toBe(3);
  });

  it("excludes devices that have a parentDeviceId set -- they're a service of something else", () => {
    const devices = [
      { deviceId: "kidde-unit", attributes: {} },
      { deviceId: "kidde-co-alarm", attributes: { parentDeviceId: "kidde-unit" } },
      { deviceId: "kidde-humidity", attributes: { parentDeviceId: "kidde-unit" } },
      { deviceId: "standalone-lock", attributes: {} },
    ];
    expect(countParentDevices(devices)).toBe(2); // kidde-unit + standalone-lock
  });

  it("treats a blank parentDeviceId (cleared, not unset) the same as no parent", () => {
    const devices = [{ deviceId: "a", attributes: { parentDeviceId: "" } }];
    expect(countParentDevices(devices)).toBe(1);
  });
});

describe("DmDeviceDetail ontology metadata (category/capabilities)", () => {
  afterEach(cleanup);

  const baseDevice = {
    deviceId: "cam-1", name: "Driveway", type: "CAMERA", state: "ONLINE", location: "cabin",
    attributes: { deviceLifecycle: "ASSIGNED", category: "SECURITY", capabilities: ["STREAM", "TELEMETRY"] },
  };

  it("shows the real backend category as a badge, not a client-side WORKFLOW_BY_TYPE guess", () => {
    render(<DmDeviceDetail device={baseDevice} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);
    expect(screen.getByText("SECURITY")).toBeTruthy();
  });

  it("shows each real capability as its own chip", () => {
    render(<DmDeviceDetail device={baseDevice} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);
    expect(screen.getByText("STREAM")).toBeTruthy();
    expect(screen.getByText("TELEMETRY")).toBeTruthy();
  });

  it("does not duplicate category/capabilities in the generic Attributes dump below", () => {
    render(<DmDeviceDetail device={baseDevice} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);
    expect(screen.queryByText("category")).toBeNull();
    expect(screen.queryByText("capabilities")).toBeNull();
  });

  it("renders cleanly when category/capabilities are absent (older cached device, or a fetch that predates this)", () => {
    const device = { deviceId: "old-1", name: "Legacy", type: "SENSOR", state: "ONLINE", location: "cabin",
      attributes: { deviceLifecycle: "ASSIGNED" } };
    render(<DmDeviceDetail device={device} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);
    expect(screen.queryByText(/category/i)).toBeNull();
    expect(screen.queryByText(/capabilities/i)).toBeNull();
  });
});

// 2026-08-25, Item 4a: parentDeviceId's resolved-name display -- same
// "show the real thing, not a raw id" reasoning as category/capabilities
// above.
describe("DmDeviceDetail parent device (Item 4a)", () => {
  afterEach(cleanup);

  const child = { deviceId: "kidde-co", name: "CO Alarm", type: "CO_ALARM", state: "ONLINE", location: "cabin",
    attributes: { deviceLifecycle: "ASSIGNED", parentDeviceId: "kidde-unit" } };

  it("resolves and shows the parent device's real name via AppContext, not the raw id", () => {
    render(
      <AppContext.Provider value={{ devices: [{ deviceId: "kidde-unit", name: "Kidde CO/Air Quality Unit" }] }}>
        <DmDeviceDetail device={child} onConfigure={() => {}} onLifecycleAction={vi.fn()} />
      </AppContext.Provider>
    );
    expect(screen.getByText("Kidde CO/Air Quality Unit")).toBeTruthy();
    expect(screen.queryByText("kidde-unit")).toBeNull();
  });

  it("falls back to the raw id if the parent isn't in the current device list", () => {
    render(
      <AppContext.Provider value={{ devices: [] }}>
        <DmDeviceDetail device={child} onConfigure={() => {}} onLifecycleAction={vi.fn()} />
      </AppContext.Provider>
    );
    expect(screen.getByText("kidde-unit")).toBeTruthy();
  });

  it("does not crash with no AppContext.Provider at all (matches every other DmDeviceDetail test's render style)", () => {
    render(<DmDeviceDetail device={child} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);
    expect(screen.getByText("kidde-unit")).toBeTruthy();
  });

  it("shows no Belongs to row and no raw parentDeviceId in the Attributes dump when unset", () => {
    const standalone = { deviceId: "driveway", name: "Driveway Cam", type: "CAMERA", state: "ONLINE", location: "cabin",
      attributes: { deviceLifecycle: "ASSIGNED" } };
    render(<DmDeviceDetail device={standalone} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);
    expect(screen.queryByText("Belongs to")).toBeNull();
    expect(screen.queryByText("parentDeviceId")).toBeNull();
  });
});

// 2026-08-27: reportsFields (DeviceType.telemetryFields(), serialized by
// DeviceRegistry.withOntologyMetadata()) closes the gap the user hit --
// a Zigbee combo sensor types as TEMPERATURE_SENSOR alone with no visible
// sign it also reports humidity, so a person browsing Device Manager had
// to already know that to make sense of it. Same "show the real thing,
// don't make a human infer it" reasoning as Capabilities/Belongs to.
describe("DmDeviceDetail reports fields", () => {
  afterEach(cleanup);

  it("shows a Reports row with human labels for a combo sensor's reportsFields", () => {
    const combo = { deviceId: "z2m-temp_kitchen", name: "Kitchen", type: "TEMPERATURE_SENSOR",
      state: "ONLINE", location: "cabin",
      attributes: { deviceLifecycle: "ASSIGNED", reportsFields: ["humidity", "temperature"] } };
    render(<DmDeviceDetail device={combo} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);
    expect(screen.getByText("Reports")).toBeTruthy();
    expect(screen.getByText("Humidity")).toBeTruthy();
    expect(screen.getByText("Temperature")).toBeTruthy();
  });

  it("shows no Reports row when reportsFields is empty", () => {
    const camera = { deviceId: "driveway-2", name: "Driveway Cam", type: "CAMERA",
      state: "ONLINE", location: "cabin",
      attributes: { deviceLifecycle: "ASSIGNED", reportsFields: [] } };
    render(<DmDeviceDetail device={camera} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);
    expect(screen.queryByText("Reports")).toBeNull();
  });
});

// Part D (2026-09-02): the "Previously exposed" review view had no "since
// when" marker on a DEFERRED/IGNORED device -- lifecycleUpdatedAt (backed
// by the device table's own updated_at column, see DeviceLifecycleRecord's
// doc) closes that gap.
describe("DmDeviceDetail previously-exposed 'since' timestamp (Part D)", () => {
  afterEach(cleanup);

  it("shows 'Ignored since' with the device's lifecycleUpdatedAt for an IGNORED device", () => {
    const device = { deviceId: "old-sensor", name: "Old sensor", type: "MOTION_SENSOR", state: "UNKNOWN", location: "cabin",
      attributes: { deviceLifecycle: "IGNORED", lifecycleUpdatedAt: "2026-08-20T12:00:00Z" } };
    render(<DmDeviceDetail device={device} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);

    expect(screen.getByText(/^Ignored since /)).toBeTruthy();
  });

  it("shows 'Deferred since', not 'Ignored since', for a DEFERRED device", () => {
    const device = { deviceId: "old-sensor", name: "Old sensor", type: "MOTION_SENSOR", state: "UNKNOWN", location: "cabin",
      attributes: { deviceLifecycle: "DEFERRED", lifecycleUpdatedAt: "2026-08-20T12:00:00Z" } };
    render(<DmDeviceDetail device={device} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);

    expect(screen.getByText(/^Deferred since /)).toBeTruthy();
    expect(screen.queryByText(/^Ignored since /)).toBeNull();
  });

  it("omits the since line gracefully when lifecycleUpdatedAt is missing", () => {
    const device = { deviceId: "old-sensor", name: "Old sensor", type: "MOTION_SENSOR", state: "UNKNOWN", location: "cabin",
      attributes: { deviceLifecycle: "IGNORED" } };
    render(<DmDeviceDetail device={device} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);

    expect(screen.getByText("Previously exposed device")).toBeTruthy();
    expect(screen.queryByText(/since /)).toBeNull();
  });

  it("does not duplicate lifecycleUpdatedAt as a raw attribute row", () => {
    const device = { deviceId: "old-sensor", name: "Old sensor", type: "MOTION_SENSOR", state: "UNKNOWN", location: "cabin",
      attributes: { deviceLifecycle: "IGNORED", lifecycleUpdatedAt: "2026-08-20T12:00:00Z" } };
    render(<DmDeviceDetail device={device} onConfigure={() => {}} onLifecycleAction={vi.fn()} />);

    expect(screen.queryByText("lifecycleUpdatedAt")).toBeNull();
  });
});

// Confirmed 2026-09-02: "Remove" calls the same non-destructive IGNORE
// lifecycle action the previously-exposed review screen uses -- it used to
// be a real DELETE FROM device (see DeviceController.removeDevice()'s own
// comment). These pin the corrected copy so a future edit can't silently
// reintroduce "cannot be undone"/"disappear" language that's no longer true.
describe("DmRemoveView (non-destructive Remove, 2026-09-02)", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const device = { deviceId: "z2m-old-sensor", name: "Old Sensor", location: "cabin" };

  it("the pre-confirm panel says data is retained, not that this is destructive", () => {
    render(<DmRemoveView devices={[device]} selected="z2m-old-sensor" onSelect={() => {}} onRefresh={() => {}} />);

    expect(screen.getByText(/keeps its data/i)).toBeTruthy();
    expect(screen.getByText(/previously exposed/i)).toBeTruthy();
    expect(screen.queryByText(/cannot be undone/i)).toBeNull();
  });

  it("the confirmation step also says it's reversible, not that it disappears permanently", () => {
    render(<DmRemoveView devices={[device]} selected="z2m-old-sensor" onSelect={() => {}} onRefresh={() => {}} />);

    fireEvent.click(screen.getByText("Remove this device"));

    expect(screen.getByText(/nothing is deleted/i)).toBeTruthy();
    expect(screen.getByText(/restore it later/i)).toBeTruthy();
    expect(screen.queryByText(/cannot be undone/i)).toBeNull();
  });

  it("confirming still calls DELETE on the device endpoint (server-side now does IGNORE, not a real delete)", async () => {
    const authedFetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    const onRefresh = vi.fn();
    render(<DmRemoveView devices={[device]} selected="z2m-old-sensor" onSelect={() => {}} onRefresh={onRefresh}
      auth={{ authedFetch }} />);
    fireEvent.click(screen.getByText("Remove this device"));

    fireEvent.click(screen.getByText("Confirm remove"));

    await waitFor(() => expect(authedFetch).toHaveBeenCalledWith(
      expect.stringContaining("/api/devices/z2m-old-sensor"), expect.objectContaining({ method: "DELETE" })));
    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  });
});

describe("Device candidate decision controls", () => {
  afterEach(cleanup);

  it("does not change lifecycle when details are merely reviewed", () => {
    const onConfigure = vi.fn();
    const onLifecycleAction = vi.fn();
    render(<DmDeviceDetail
      device={{ deviceId: "candidate", name: "New sensor", type: "MOTION_SENSOR", state: "UNKNOWN", location: "cabin", attributes: { deviceLifecycle: "CANDIDATE" } }}
      onConfigure={onConfigure}
      onLifecycleAction={onLifecycleAction}
    />);

    fireEvent.click(screen.getByRole("button", { name: /review details without deciding/i }));
    expect(onConfigure).toHaveBeenCalledOnce();
    expect(onLifecycleAction).not.toHaveBeenCalled();
  });

  it("sends an explicit ACCEPT decision when Use this device is chosen", async () => {
    const onLifecycleAction = vi.fn().mockResolvedValue({ deviceLifecycle: "AVAILABLE" });
    render(<DmDeviceDetail
      device={{ deviceId: "candidate", name: "New sensor", type: "MOTION_SENSOR", state: "UNKNOWN", location: "cabin", attributes: { deviceLifecycle: "CANDIDATE" } }}
      onConfigure={() => {}}
      onLifecycleAction={onLifecycleAction}
    />);

    fireEvent.click(screen.getByRole("button", { name: /use this device/i }));
    await waitFor(() => expect(onLifecycleAction).toHaveBeenCalledWith(expect.objectContaining({ deviceId: "candidate" }), "ACCEPT"));
    expect(await screen.findByText("Decision saved.")).toBeTruthy();
  });

  it("offers to recognize a candidate and hands off to onOpenDiscovery", () => {
    const onOpenDiscovery = vi.fn();
    const device = { deviceId: "candidate", name: "New sensor", type: "MOTION_SENSOR", state: "UNKNOWN", location: "cabin", attributes: { deviceLifecycle: "CANDIDATE" } };
    render(<DmDeviceDetail device={device} onConfigure={() => {}} onLifecycleAction={vi.fn()} onOpenDiscovery={onOpenDiscovery} />);

    fireEvent.click(screen.getByRole("button", { name: /recognize this device/i }));
    expect(onOpenDiscovery).toHaveBeenCalledWith(device, "new");
  });

  it("shows the first-seen nudge and a primary-styled button when discoverySuggested is set", () => {
    const device = { deviceId: "candidate", name: "New sensor", type: "MOTION_SENSOR", state: "UNKNOWN", location: "cabin", attributes: { deviceLifecycle: "CANDIDATE", discoverySuggested: true } };
    render(<DmDeviceDetail device={device} onConfigure={() => {}} onLifecycleAction={vi.fn()} onOpenDiscovery={() => {}} />);

    expect(screen.getByText(/new device.*want to look it up/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /recognize this device/i }).className).toContain("btn-primary");
  });

  it("does not show the first-seen nudge for a candidate that isn't newly discovered", () => {
    const device = { deviceId: "candidate", name: "New sensor", type: "MOTION_SENSOR", state: "UNKNOWN", location: "cabin", attributes: { deviceLifecycle: "CANDIDATE" } };
    render(<DmDeviceDetail device={device} onConfigure={() => {}} onLifecycleAction={vi.fn()} onOpenDiscovery={() => {}} />);

    expect(screen.queryByText(/want to look it up/i)).toBeNull();
    expect(screen.getByRole("button", { name: /recognize this device/i }).className).toContain("btn-secondary");
  });
});

describe("Device candidate configuration", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("allows Enabled on the first edit and persists the explicit assignment decision", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ changed: true, enabled: true, deviceLifecycle: "ASSIGNED" }),
    }));
    const onSaved = vi.fn();
    render(<DmEditForm
      device={{
        deviceId: "candidate-first-save",
        name: "Basement leak sensor",
        type: "WATER_LEAK_SENSOR",
        state: "ONLINE",
        location: "cabin",
        attributes: { deviceLifecycle: "CANDIDATE", enabled: false },
      }}
      onSaved={onSaved}
    />);

    const enabledToggle = screen.getByTitle(/saving enabled on accepts and assigns/i);
    expect(enabledToggle.disabled).toBe(false);
    fireEvent.click(enabledToggle);
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    const [, options] = fetch.mock.calls[0];
    expect(JSON.parse(options.body)).toEqual({ name: "Basement leak sensor", enabled: true, room: "", parentDeviceId: "" });
  });

  // 2026-08-25: a candidate reached via DmChangeView (which renders
  // DmEditForm directly, unlike DmSeeView's DmDeviceDetail) used to have
  // no discovery/lookup option at all -- the button was unconditionally
  // hidden for CANDIDATE lifecycle. Fixed to stay visible, using mode
  // "new" (the backend-correct path for a candidate) instead of "replace"
  // (which DeviceRegistry.replaceConfiguration() itself rejects for a
  // still-undecided candidate).
  it("offers a lookup for a candidate device too, using mode=new not replace", () => {
    const onOpenDiscovery = vi.fn();
    const device = {
      deviceId: "candidate-lookup", name: "Unknown sensor", type: "MOTION_SENSOR",
      state: "UNKNOWN", location: "cabin", attributes: { deviceLifecycle: "CANDIDATE" },
    };
    render(<DmEditForm device={device} onSaved={() => {}} onOpenDiscovery={onOpenDiscovery} />);

    const button = screen.getByRole("button", { name: /recognize this device/i });
    fireEvent.click(button);
    expect(onOpenDiscovery).toHaveBeenCalledWith(device, "new");
  });

  it("still offers Re-check device info (mode=replace) for an already-assigned device", () => {
    const onOpenDiscovery = vi.fn();
    const device = {
      deviceId: "assigned-recheck", name: "Kitchen sensor", type: "TEMPERATURE_SENSOR",
      state: "ONLINE", location: "cabin", attributes: { deviceLifecycle: "ASSIGNED", enabled: true },
    };
    render(<DmEditForm device={device} onSaved={() => {}} onOpenDiscovery={onOpenDiscovery} />);

    fireEvent.click(screen.getByRole("button", { name: /re-check device info/i }));
    expect(onOpenDiscovery).toHaveBeenCalledWith(device, "replace");
  });

  it("prefills Room from the device's existing attribute and includes it unchanged when saving something else", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ changed: true, enabled: false, deviceLifecycle: "ASSIGNED" }),
    }));
    const onSaved = vi.fn();
    render(<DmEditForm
      device={{
        deviceId: "fridge-partymode", name: "Party Mode", type: "HOME_ASSISTANT_ENTITY",
        state: "ONLINE", location: "cabin",
        attributes: { deviceLifecycle: "ASSIGNED", enabled: false, room: "Kitchen" },
      }}
      onSaved={onSaved}
    />);

    expect(screen.getByLabelText(/room/i).value).toBe("Kitchen");
    fireEvent.change(screen.getByLabelText(/display name/i), { target: { value: "Party Mode Switch" } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    const [, options] = fetch.mock.calls[0];
    expect(JSON.parse(options.body)).toEqual({ name: "Party Mode Switch", enabled: false, room: "Kitchen", parentDeviceId: "" });
  });

  it("saving a room-only edit is enabled and sends the new room", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ changed: true, enabled: false, deviceLifecycle: "ASSIGNED" }),
    }));
    render(<DmEditForm
      device={{
        deviceId: "kidde-co", name: "Kidde CO Alarm", type: "CO_ALARM",
        state: "ONLINE", location: "cabin",
        attributes: { deviceLifecycle: "ASSIGNED", enabled: true, room: "" },
      }}
      onSaved={() => {}}
    />);

    const saveButton = screen.getByRole("button", { name: /save changes/i });
    expect(saveButton.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/room/i), { target: { value: "Mechanical Room" } });
    expect(saveButton.disabled).toBe(false);
    fireEvent.click(saveButton);

    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    const [, options] = fetch.mock.calls[0];
    expect(JSON.parse(options.body)).toEqual({ name: "Kidde CO Alarm", enabled: true, room: "Mechanical Room", parentDeviceId: "" });
  });
});

// D15/Sprint 5 Area pipe (ratified 2026-09-05): its own small, atomic save
// against PATCH /api/devices/{id}/area -- a separate backend write path
// (DeviceMetadata.area, a real column) from Room's bundled PATCH .../config,
// so it necessarily has its own Save button rather than riding the main
// form's "Save changes".
describe("DmAreaEditor (Area pipe, via DmEditForm)", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const device = {
    deviceId: "z2m-motion_entry", name: "motion_entry", type: "MOTION_SENSOR",
    state: "ONLINE", location: "cabin", attributes: { deviceLifecycle: "ASSIGNED", enabled: true },
  };

  it("Area input starts empty and Save is disabled until a real value is entered", () => {
    render(<DmEditForm device={device} onSaved={() => {}} />);

    const areaInput = screen.getByLabelText(/^area$/i);
    expect(areaInput.value).toBe("");
    expect(screen.getByRole("button", { name: /^save$/i }).disabled).toBe(true);
  });

  it("prefills Area from the device's existing attribute, and Save stays disabled until it actually changes", () => {
    render(<DmEditForm device={{ ...device, attributes: { ...device.attributes, area: "Entryway" } }} onSaved={() => {}} />);

    expect(screen.getByLabelText(/^area$/i).value).toBe("Entryway");
    expect(screen.getByRole("button", { name: /^save$/i }).disabled).toBe(true);
  });

  it("saving a new Area calls the dedicated area endpoint, not the main config PATCH", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ deviceId: device.deviceId, area: "Entryway" }) }));
    const onSaved = vi.fn();
    render(<DmEditForm device={device} onSaved={onSaved} />);

    fireEvent.change(screen.getByLabelText(/^area$/i), { target: { value: "Entryway" } });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    const [url, options] = fetch.mock.calls[0];
    expect(url).toContain(`/api/devices/${device.deviceId}/area`);
    expect(options.method).toBe("PATCH");
    expect(JSON.parse(options.body)).toEqual({ area: "Entryway" });
    expect(await screen.findByText(/saved/i)).toBeTruthy();
  });

  it("shows a real error instead of a silent failure when the area save fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false, status: 400, json: async () => ({ error: "area must not be blank" }),
    }));
    render(<DmEditForm device={device} onSaved={() => {}} />);

    fireEvent.change(screen.getByLabelText(/^area$/i), { target: { value: "Somewhere" } });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    expect(await screen.findByText(/not saved: area must not be blank/i)).toBeTruthy();
  });
});

describe("DmDeviceRow area display", () => {
  afterEach(() => cleanup());

  it("shows the Area as a prefix in the row's meta line when set", () => {
    render(<DmDeviceRow device={{
      deviceId: "z2m-motion_entry", name: "motion_entry", type: "MOTION_SENSOR",
      state: "ONLINE", location: "cabin", attributes: { area: "Entryway" },
    }} onClick={() => {}} />);

    expect(screen.getByText("Entryway")).toBeTruthy();
  });

  it("renders no area tag at all when unset, rather than a blank one", () => {
    const { container } = render(<DmDeviceRow device={{
      deviceId: "z2m-motion_entry", name: "motion_entry", type: "MOTION_SENSOR",
      state: "ONLINE", location: "cabin", attributes: {},
    }} onClick={() => {}} />);

    expect(container.querySelector(".dm-row-area")).toBeNull();
  });
});

// 2026-08-25, Item 4a: the Parent device picker itself. Server-side
// validation (self/nonexistent/cross-location/cycle) is DeviceRegistryTest's
// job -- this covers only what the picker offers and what it saves.
describe("DmEditForm parent device picker (Item 4a)", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const child = {
    deviceId: "kidde-co", name: "CO Alarm", type: "CO_ALARM", state: "ONLINE", location: "cabin",
    attributes: { deviceLifecycle: "ASSIGNED", enabled: true, room: "" },
  };
  const devices = [
    child,
    { deviceId: "kidde-unit", name: "Kidde CO/Air Quality Unit", location: "cabin" },
    { deviceId: "home-thermostat", name: "Home Thermostat", location: "home" },
  ];

  it("offers only same-location devices, excluding itself, as parent candidates", () => {
    render(
      <AppContext.Provider value={{ devices }}>
        <DmEditForm device={child} onSaved={() => {}} />
      </AppContext.Provider>
    );
    const select = screen.getByLabelText(/parent device/i);
    const optionLabels = [...select.querySelectorAll("option")].map(o => o.textContent);
    expect(optionLabels).toContain("Kidde CO/Air Quality Unit");
    expect(optionLabels).not.toContain("Home Thermostat");
    expect(optionLabels).not.toContain("CO Alarm");
  });

  it("saves the selected parent device id", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ changed: true, enabled: true, deviceLifecycle: "ASSIGNED" }),
    }));
    render(
      <AppContext.Provider value={{ devices }}>
        <DmEditForm device={child} onSaved={() => {}} />
      </AppContext.Provider>
    );

    fireEvent.change(screen.getByLabelText(/parent device/i), { target: { value: "kidde-unit" } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    const [, options] = fetch.mock.calls[0];
    expect(JSON.parse(options.body)).toEqual({ name: "CO Alarm", enabled: true, room: "", parentDeviceId: "kidde-unit" });
  });

  it("surfaces a server-side rejection (e.g. a cycle) as a real error, not a silent no-op", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ error: "Setting this parent would create a cycle" }),
    }));
    render(
      <AppContext.Provider value={{ devices }}>
        <DmEditForm device={child} onSaved={() => {}} />
      </AppContext.Provider>
    );

    fireEvent.change(screen.getByLabelText(/parent device/i), { target: { value: "kidde-unit" } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    expect(await screen.findByText(/would create a cycle/i)).toBeTruthy();
  });

  it("renders cleanly with no AppContext.Provider (matches this file's existing DmEditForm render style)", () => {
    render(<DmEditForm device={child} onSaved={() => {}} />);
    expect(screen.getByLabelText(/parent device/i)).toBeTruthy();
  });
});

describe("DmDeviceRow inline enable toggle", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const enabledDevice = {
    deviceId: "z2m-entry", name: "Entry motion", type: "MOTION_SENSOR",
    state: "ONLINE", location: "cabin", attributes: { deviceLifecycle: "ASSIGNED", enabled: true },
  };

  it("does not render the toggle when the caller doesn't pass onToggled (DmRemoveView, MnChangeView)", () => {
    render(<DmDeviceRow device={enabledDevice} onClick={() => {}} />);
    expect(screen.queryByTitle(/disable|enable/i)).toBeNull();
  });

  it("clicking the toggle flips enabled and calls onToggled on success, without also triggering row selection", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ changed: true, enabled: false, deviceLifecycle: "ASSIGNED" }),
    }));
    const onClick = vi.fn();
    const onToggled = vi.fn();
    render(<DmDeviceRow device={enabledDevice} onClick={onClick} onToggled={onToggled} />);

    fireEvent.click(screen.getByTitle("Disable"));

    await waitFor(() => expect(onToggled).toHaveBeenCalledOnce());
    const [url, options] = fetch.mock.calls[0];
    expect(url).toContain("/api/devices/z2m-entry/config");
    expect(JSON.parse(options.body)).toEqual({ enabled: false });
    expect(onClick).not.toHaveBeenCalled();
  });

  it("a failed toggle surfaces the error without calling onToggled", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false, status: 500, json: async () => ({}),
    }));
    const onToggled = vi.fn();
    render(<DmDeviceRow device={enabledDevice} onClick={() => {}} onToggled={onToggled} />);

    fireEvent.click(screen.getByTitle("Disable"));

    await waitFor(() => expect(screen.getByTitle(/not saved/i)).toBeTruthy());
    expect(onToggled).not.toHaveBeenCalled();
  });

  it("a still-CANDIDATE device's toggle explains that enabling accepts and assigns it", () => {
    const candidate = {
      deviceId: "candidate-1", name: "New sensor", type: "CONTACT_SENSOR",
      state: "UNKNOWN", location: "cabin", attributes: { deviceLifecycle: "CANDIDATE", enabled: false },
    };
    render(<DmDeviceRow device={candidate} onClick={() => {}} onToggled={() => {}} />);
    expect(screen.getByTitle(/enabling accepts and assigns/i)).toBeTruthy();
  });
});

describe("DmDeviceRow workflow badge", () => {
  afterEach(cleanup);

  const device = {
    deviceId: "z2m-leak_mech_room", name: "Mech room leak sensor", type: "WATER_LEAK_SENSOR",
    state: "ONLINE", location: "cabin", attributes: { deviceLifecycle: "ASSIGNED" },
  };
  const workflows = [
    { workflowId: "wf-1", name: "Leak shutoff", triggerDeviceId: "z2m-leak_mech_room", actions: [] },
    { workflowId: "wf-2", name: "Leak notify", triggerDeviceId: "z2m-leak_mech_room", actions: [] },
  ];

  it("shows no badge when workflows isn't passed at all (DmRemoveView, MnChangeView)", () => {
    render(<DmDeviceRow device={device} onClick={() => {}} />);
    expect(screen.queryByText(/workflow/i)).toBeNull();
  });

  it("shows no badge when workflows is passed but this device isn't in any", () => {
    render(<DmDeviceRow device={device} onClick={() => {}} workflows={[]} />);
    expect(screen.queryByText(/workflow/i)).toBeNull();
  });

  it("shows a count badge with the workflow names in its title when the device is in one or more workflows", () => {
    render(<DmDeviceRow device={device} onClick={() => {}} workflows={workflows} />);
    expect(screen.getByText("2 workflows")).toBeTruthy();
    expect(screen.getByText("2 workflows").title).toBe("Leak shutoff, Leak notify");
  });

  it("singular wording for exactly one workflow", () => {
    render(<DmDeviceRow device={device} onClick={() => {}} workflows={[workflows[0]]} />);
    expect(screen.getByText("1 workflow")).toBeTruthy();
  });
});

// The lifecycle badge's label source -- GET /api/devices/meta/lifecycle,
// fetched once in App() and threaded via AppContext (see
// useLifecycleStateLabels). No Provider at all must still work (existing
// tests above render DmDeviceRow bare); a Provider with real fetched
// labels must actually override the hardcoded LIFECYCLE_LABELS fallback.
describe("DmDeviceRow lifecycle badge label source", () => {
  afterEach(cleanup);

  const candidateDevice = {
    deviceId: "z2m-new_sensor", name: "New sensor", type: "MOTION_SENSOR",
    state: "ONLINE", location: "cabin", attributes: { deviceLifecycle: "CANDIDATE" },
  };

  it("falls back to the hardcoded label when rendered with no AppContext at all", () => {
    render(<DmDeviceRow device={candidateDevice} onClick={() => {}} />);
    expect(screen.getByText("Candidates")).toBeTruthy();
  });

  it("uses the fetched label from AppContext when one is provided, not the hardcoded default", () => {
    render(
      <AppContext.Provider value={{ lifecycleLabels: { CANDIDATE: "Newly found" } }}>
        <DmDeviceRow device={candidateDevice} onClick={() => {}} />
      </AppContext.Provider>
    );
    expect(screen.getByText("Newly found")).toBeTruthy();
    expect(screen.queryByText("Candidates")).toBeNull();
  });
});

describe("WorkflowRulesCard", () => {
  // 2026-08-21: WorkflowRulesCard now renders RecentExecutionsList, which
  // fetches GET .../api/rules/executions/recent on mount (see App.jsx) --
  // every test in this block needs a default fetch stub now, not just the
  // ones that explicitly exercise history/recent, or it would otherwise
  // hit real (unresolvable "http://cabin"/"http://home") network calls in
  // an unmocked jsdom+Node fetch environment. Individual tests below
  // override this default where they need specific recent-executions data.
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => [] }));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("shows an empty state when there are no workflows", () => {
    render(<WorkflowRulesCard workflows={[]} />);
    expect(screen.getByText(/no workflows configured yet/i)).toBeTruthy();
  });

  it("shows each workflow's name, trigger, actions, and active/draft status", () => {
    render(<WorkflowRulesCard workflows={[
      { workflowId: "wf-1", name: "Leak shutoff", location: "cabin", enabled: true,
        triggerDeviceId: "z2m-leak_mech_room", actions: [{ targetDeviceId: "z2m-main_water_valve" }] },
      { workflowId: "wf-2", name: "Draft alert", location: "cabin", enabled: false,
        triggerDeviceId: "z2m-door_front_contact", actions: [] },
    ]} />);

    expect(screen.getByText("Leak shutoff")).toBeTruthy();
    expect(screen.getByText(/z2m-leak_mech_room.*z2m-main_water_valve/)).toBeTruthy();
    // Location and status are separate layer-3 chips now (was one joined string).
    expect(screen.getByText("active")).toBeTruthy();

    expect(screen.getByText("Draft alert")).toBeTruthy();
    expect(screen.getByText(/no actions/i)).toBeTruthy();
    expect(screen.getByText("draft")).toBeTruthy();
    expect(screen.getAllByText("cabin")).toHaveLength(2);
  });

  it("prompts to sign in instead of offering workflow creation when not signed in", () => {
    render(<WorkflowRulesCard workflows={[]} auth={{ signedIn: false, signIn: vi.fn() }} />);
    expect(screen.getByRole("button", { name: /sign in with google/i })).toBeTruthy();
    expect(screen.queryByText("+ New Workflow")).toBeNull();
  });

  function mockAuth() {
    return {
      configured: true, signedIn: true, sessionExpired: false, userEmail: "nate@example.com",
      signOut: vi.fn(), signIn: vi.fn(), accessToken: "tok",
      authedFetch: vi.fn().mockResolvedValue({ ok: true, json: async () => ({ workflowId: "wf-new" }) }),
    };
  }

  // 2026-08-21: WorkflowCreateForm's trigger/action lists used to be
  // hardcoded JS constants -- now fetched from GET
  // /api/rules/vocabulary/{triggers,actions} (RulesController), backed by
  // JdbcWorkflowVocabularyStore's seeded rows plus candidate entries
  // merged in from docs/ontology.yaml. This fixture mirrors that real
  // seeded shape (same ids/labels the backend actually seeds) plus one
  // candidate of each kind, matching two of docs/ontology.yaml's real
  // 2026-08-21 additions (trigger_rf_tripwire_crossed, action_entry_light_on).
  function vocabularyFetch(overrides = {}) {
    return vi.fn((url) => {
      if (url.includes("/vocabulary/triggers")) {
        return Promise.resolve({ ok: true, json: async () => (overrides.triggers ?? [
          { id: "trigger_water_leak_detected", label: "Water leak detected", appliesToDeviceType: "WATER_LEAK_SENSOR", supported: true },
          { id: "trigger_water_leak_cleared", label: "Water leak cleared", appliesToDeviceType: "WATER_LEAK_SENSOR", supported: true },
          { id: "trigger_camera_detection", label: "Camera detects motion", appliesToDeviceType: "CAMERA", supported: true },
          { id: "trigger_rf_tripwire_crossed", label: "RF tripwire crossed", appliesToDeviceType: "RF_TRIPWIRE", supported: false },
        ]) });
      }
      if (url.includes("/vocabulary/actions")) {
        return Promise.resolve({ ok: true, json: async () => (overrides.actions ?? [
          { id: "action_main_water_valve_off", label: "Shut off the main water valve", needsTarget: true, targetDeviceId: "z2m-main_water_valve", privileged: false, supported: true },
          { id: "action_main_water_valve_open", label: "Open the main water valve", needsTarget: true, targetDeviceId: "z2m-main_water_valve", privileged: true, supported: true },
          { id: "notify_critical", label: "Send a critical notification", needsTarget: false, privileged: false, supported: true },
          { id: "log_event", label: "Log this event only", needsTarget: false, privileged: false, supported: true },
          { id: "action_entry_light_on", label: "Turn on the entry light", needsTarget: true, privileged: false, supported: false },
        ]) });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });
  }

  it("the creation form defaults to device-triggered and excludes the privileged reopen action", async () => {
    vi.stubGlobal("fetch", vocabularyFetch());
    render(<WorkflowRulesCard workflows={[]} auth={mockAuth()} devices={[]} />);
    fireEvent.click(screen.getByText("+ New Workflow"));

    expect(await screen.findByLabelText("Specifically")).toBeTruthy(); // only shown for DEVICE_EVENT
    const actionOptions = [...screen.getAllByRole("option")].map(o => o.textContent);
    expect(actionOptions).not.toContain("Open the main water valve");
  });

  it("switching to a person-triggered workflow hides the device-trigger fields and allows the reopen action", async () => {
    vi.stubGlobal("fetch", vocabularyFetch());
    render(<WorkflowRulesCard workflows={[]} auth={mockAuth()} devices={[]} />);
    fireEvent.click(screen.getByText("+ New Workflow"));
    await screen.findByLabelText("Specifically");

    fireEvent.change(screen.getByLabelText("When"), { target: { value: "MANUAL" } });

    expect(screen.queryByLabelText("Specifically")).toBeNull();
    expect(screen.queryByLabelText("On this device (optional)")).toBeNull();
    const actionOptions = [...screen.getAllByRole("option")].map(o => o.textContent);
    expect(actionOptions).toContain("Open the main water valve");
  });

  it("switching back to device-triggered after picking the privileged action resets it to a valid choice", async () => {
    vi.stubGlobal("fetch", vocabularyFetch());
    render(<WorkflowRulesCard workflows={[]} auth={mockAuth()} devices={[]} />);
    fireEvent.click(screen.getByText("+ New Workflow"));
    await screen.findByLabelText("Specifically");
    fireEvent.change(screen.getByLabelText("When"), { target: { value: "MANUAL" } });
    fireEvent.change(screen.getByDisplayValue("Shut off the main water valve"), { target: { value: "action_main_water_valve_open" } });

    fireEvent.change(screen.getByLabelText("When"), { target: { value: "DEVICE_EVENT" } });

    expect(screen.queryByDisplayValue("Open the main water valve")).toBeNull();
  });

  it("renders a candidate (not-yet-supported) trigger and action as disabled, not selectable, not hidden", async () => {
    vi.stubGlobal("fetch", vocabularyFetch());
    render(<WorkflowRulesCard workflows={[]} auth={mockAuth()} devices={[]} />);
    fireEvent.click(screen.getByText("+ New Workflow"));
    await screen.findByLabelText("Specifically");

    const tripwireOption = screen.getByText(/RF tripwire crossed — not available yet/);
    expect(tripwireOption.disabled).toBe(true);
    const entryLightOption = screen.getByText(/Turn on the entry light — not available yet/);
    expect(entryLightOption.disabled).toBe(true);
    // A disabled option can never become the real selection this form submits.
    expect(screen.getByLabelText("Specifically").value).not.toBe("trigger_rf_tripwire_crossed");
  });

  it("locks the device field for an instance-specific action instead of offering a free picker", async () => {
    vi.stubGlobal("fetch", vocabularyFetch());
    render(<WorkflowRulesCard workflows={[]} auth={mockAuth()} devices={[
      { deviceId: "z2m-main_water_valve", name: "Main water valve" },
      { deviceId: "z2m-leak_mech_room", name: "Mech room leak sensor" },
    ]} />);
    fireEvent.click(screen.getByText("+ New Workflow"));
    await screen.findByLabelText("Specifically");
    // Default action row is the first supported one (Shut off the main
    // water valve) -- its vocabulary entry ships a fixed targetDeviceId.
    // "Main water valve" legitimately also appears as a plain <option> in
    // the trigger's own device-scoping picker below -- scope to the
    // locked-device element specifically, not a bare text search.

    const locked = document.querySelector(".workflow-action-locked-device");
    expect(locked?.textContent).toContain("Main water valve");
    expect(screen.queryByText("Choose a device…")).toBeNull();
  });

  // Part B (2026-09-02): WorkflowActionTargetValidator now rejects a
  // capability mismatch server-side -- this filter just stops a person
  // from picking a device that would be rejected on save. Devices are
  // given an unrelated `type` here so they're excluded from the trigger's
  // own device-scoping picker above, keeping each device name unique to
  // one <select> in the DOM for these assertions.
  it("filters the free device-target picker by the action's requiresCapability", async () => {
    vi.stubGlobal("fetch", vocabularyFetch({
      actions: [
        { id: "action_command_capable_only", label: "Command a capable device",
          needsTarget: true, requiresCapability: "COMMAND", privileged: false, supported: true },
      ],
    }));
    render(<WorkflowRulesCard workflows={[]} auth={mockAuth()} devices={[
      { deviceId: "z2m-command-capable", name: "Command capable", type: "SMART_PLUG", attributes: { capabilities: ["COMMAND"] } },
      { deviceId: "z2m-telemetry-only", name: "Telemetry only", type: "SMART_PLUG", attributes: { capabilities: ["TELEMETRY"] } },
    ]} />);
    fireEvent.click(screen.getByText("+ New Workflow"));
    await screen.findByLabelText("Specifically");

    expect(screen.getByText("Command capable")).toBeTruthy();
    expect(screen.queryByText("Telemetry only")).toBeNull();
  });

  it("lets a person override an instance-locked action's device via 'Change target device', and submits that override", async () => {
    const auth = mockAuth();
    vi.stubGlobal("fetch", vocabularyFetch());
    render(<WorkflowRulesCard workflows={[]} auth={auth} devices={[
      { deviceId: "z2m-main_water_valve", name: "Main water valve", attributes: { capabilities: ["COMMAND"] } },
      { deviceId: "z2m-backup_valve", name: "Backup valve", attributes: { capabilities: ["COMMAND"] } },
    ]} />);
    fireEvent.click(screen.getByText("+ New Workflow"));
    await screen.findByLabelText("Specifically");

    fireEvent.click(screen.getByText("Change target device"));
    // Seeded with the original default, not blank, so a person who doesn't
    // touch the picker still submits a valid target.
    expect(screen.getByDisplayValue("Main water valve")).toBeTruthy();
    expect(screen.queryByText(/^→ Main water valve/)).toBeNull();

    fireEvent.change(screen.getByDisplayValue("Main water valve"), { target: { value: "z2m-backup_valve" } });
    fireEvent.change(screen.getByPlaceholderText(/leak shutoff/i), { target: { value: "Backup valve test" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(auth.authedFetch).toHaveBeenCalled());
    const body = JSON.parse(auth.authedFetch.mock.calls[0][1].body);
    expect(body.actions[0].targetDeviceId).toBe("z2m-backup_valve");
  });

  it("'Use default' reverts an overridden action back to its locked device", async () => {
    vi.stubGlobal("fetch", vocabularyFetch());
    render(<WorkflowRulesCard workflows={[]} auth={mockAuth()} devices={[
      { deviceId: "z2m-main_water_valve", name: "Main water valve", attributes: { capabilities: ["COMMAND"] } },
    ]} />);
    fireEvent.click(screen.getByText("+ New Workflow"));
    await screen.findByLabelText("Specifically");
    fireEvent.click(screen.getByText("Change target device"));
    expect(screen.getByDisplayValue("Main water valve")).toBeTruthy();

    fireEvent.click(screen.getByText(/Use default/));

    const locked = document.querySelector(".workflow-action-locked-device");
    expect(locked?.textContent).toContain("Main water valve");
    expect(screen.queryByText("Choose a device…")).toBeNull();
  });

  it("scopes the device-scoping picker to the selected trigger's own device type", async () => {
    vi.stubGlobal("fetch", vocabularyFetch());
    render(<WorkflowRulesCard workflows={[]} auth={mockAuth()} devices={[
      { deviceId: "z2m-leak_mech_room", name: "Mech room leak sensor", type: "WATER_LEAK_SENSOR" },
      { deviceId: "z2m-driveway-cam", name: "Driveway camera", type: "CAMERA" },
    ]} />);
    fireEvent.click(screen.getByText("+ New Workflow"));
    await screen.findByLabelText("Specifically");
    // Default trigger is Water leak detected (WATER_LEAK_SENSOR) -- the
    // camera shouldn't be offered as a device to scope this trigger to.

    expect(screen.getByLabelText("On this device (optional)")).toBeTruthy();
    expect(screen.getByText("Mech room leak sensor")).toBeTruthy();
    expect(screen.queryByText("Driveway camera")).toBeNull();
  });

  // 2026-08-27: trigger_mold_risk_detected's appliesToDeviceType is null
  // because humidity is reported by both TEMPERATURE_SENSOR and
  // HUMIDITY_SENSOR -- before appliesToField existed, null meant "show
  // every device of every type" here, not just humidity-reporting ones
  // (the exact gap the user hit trying to scope this workflow). Confirms
  // appliesToField takes priority and filters by reportsFields instead.
  it("scopes the device-scoping picker by reportsFields when the trigger sets appliesToField, not by device type", async () => {
    vi.stubGlobal("fetch", vocabularyFetch({
      triggers: [
        { id: "trigger_mold_risk_detected", label: "Mold risk (60% humidity or above)",
          appliesToDeviceType: null, appliesToField: "humidity", supported: true },
      ],
    }));
    render(<WorkflowRulesCard workflows={[]} auth={mockAuth()} devices={[
      { deviceId: "z2m-temp_kitchen", name: "Kitchen temp/humidity", type: "TEMPERATURE_SENSOR",
        attributes: { reportsFields: ["humidity", "temperature"] } },
      { deviceId: "ha-kidde-humidity", name: "Kidde humidity", type: "HUMIDITY_SENSOR",
        attributes: { reportsFields: ["humidity"] } },
      { deviceId: "z2m-driveway-cam", name: "Driveway camera", type: "CAMERA",
        attributes: { reportsFields: [] } },
    ]} />);
    fireEvent.click(screen.getByText("+ New Workflow"));
    await screen.findByLabelText("Specifically");

    expect(screen.getByText("Kitchen temp/humidity")).toBeTruthy();
    expect(screen.getByText("Kidde humidity")).toBeTruthy();
    expect(screen.queryByText("Driveway camera")).toBeNull();
  });

  it("Fire now is only offered for active MANUAL workflows, not device-triggered or draft ones", () => {
    render(<WorkflowRulesCard auth={mockAuth()} workflows={[
      { workflowId: "wf-manual-active", name: "Reopen valve", location: "cabin", triggerKind: "MANUAL", enabled: true, actions: [] },
      { workflowId: "wf-manual-draft", name: "Reopen valve (draft)", location: "cabin", triggerKind: "MANUAL", enabled: false, actions: [] },
      { workflowId: "wf-device", name: "Leak shutoff", location: "cabin", triggerKind: "DEVICE_EVENT", enabled: true, actions: [] },
    ]} />);

    expect(screen.getAllByText("Fire now")).toHaveLength(1);
  });

  it("tapping Fire now calls the fire endpoint for that workflow", async () => {
    const auth = mockAuth();
    render(<WorkflowRulesCard auth={auth} onChanged={vi.fn()} workflows={[
      { workflowId: "wf-manual-active", name: "Reopen valve", location: "cabin", triggerKind: "MANUAL", enabled: true, actions: [] },
    ]} />);

    fireEvent.click(screen.getByText("Fire now"));

    await waitFor(() => expect(auth.authedFetch).toHaveBeenCalledWith(
      expect.stringContaining("/api/rules/workflows/wf-manual-active/fire"), expect.objectContaining({ method: "POST" })));
  });

  // 2026-08-21: RulesController.executions()/clearExecution() (GET
  // .../workflows/{id}/executions, POST .../executions/{id}/clear) already
  // existed server-side with zero frontend caller -- ROADMAP Phase 5's
  // "Active→Reset" reductive UI item. Covers the fix: History reveals real
  // execution rows, and Reset only appears while still active and posts
  // to the real clear endpoint (never a device command -- see
  // WorkflowExecutionHistory's own comment on why "Reset" must stay
  // bookkeeping-only, not an undo of the workflow's actions).
  describe("per-workflow execution history", () => {
    function executionsFetch(executions) {
      return vi.fn((url) => Promise.resolve({
        ok: true,
        json: async () => url.includes("/executions/recent") ? [] : executions,
      }));
    }

    it("History reveals fired/cleared status and per-action results, Reset only on an active execution", async () => {
      vi.stubGlobal("fetch", executionsFetch([
        { executionId: "exec-active", workflowId: "wf-1", firedAt: new Date().toISOString(), clearedAt: null, clearedBy: null,
          actionResults: [{ actionId: "a1", actionDefinitionId: "action_main_water_valve_off", success: true, commandStatus: "ACCEPTED" }] },
        { executionId: "exec-cleared", workflowId: "wf-1", firedAt: new Date().toISOString(), clearedAt: new Date().toISOString(), clearedBy: "AUTO",
          actionResults: [{ actionId: "a2", actionDefinitionId: "notify_critical", success: true }] },
      ]));
      render(<WorkflowRulesCard auth={mockAuth()} workflows={[
        { workflowId: "wf-1", name: "Leak shutoff", location: "cabin", enabled: true, actions: [] },
      ]} />);

      fireEvent.click(screen.getByText("History"));

      expect(await screen.findByText("Active")).toBeTruthy();
      expect(screen.getByText(/Cleared · AUTO/)).toBeTruthy();
      expect(screen.getByText(/action_main_water_valve_off: ACCEPTED/)).toBeTruthy();
      expect(screen.getAllByText("Reset")).toHaveLength(1); // only the active execution gets one
    });

    it("tapping Reset calls the clear endpoint for that execution, never a fire/activate endpoint", async () => {
      const auth = mockAuth();
      vi.stubGlobal("fetch", executionsFetch([
        { executionId: "exec-active", workflowId: "wf-1", firedAt: new Date().toISOString(), clearedAt: null, clearedBy: null, actionResults: [] },
      ]));
      render(<WorkflowRulesCard auth={auth} workflows={[
        { workflowId: "wf-1", name: "Leak shutoff", location: "cabin", enabled: true, actions: [] },
      ]} />);
      fireEvent.click(screen.getByText("History"));
      await screen.findByText("Reset");

      fireEvent.click(screen.getByText("Reset"));

      await waitFor(() => expect(auth.authedFetch).toHaveBeenCalledWith(
        expect.stringContaining("/api/rules/executions/exec-active/clear"), expect.objectContaining({ method: "POST" })));
      expect(auth.authedFetch).not.toHaveBeenCalledWith(expect.stringContaining("/fire"), expect.anything());
      expect(auth.authedFetch).not.toHaveBeenCalledWith(expect.stringContaining("/activate"), expect.anything());
    });

    it("shows no Reset control for a signed-out viewer -- Reset is a gated write, not a read", async () => {
      vi.stubGlobal("fetch", executionsFetch([
        { executionId: "exec-active", workflowId: "wf-1", firedAt: new Date().toISOString(), clearedAt: null, clearedBy: null, actionResults: [] },
      ]));
      render(<WorkflowRulesCard workflows={[
        { workflowId: "wf-1", name: "Leak shutoff", location: "cabin", enabled: true, actions: [] },
      ]} />);

      fireEvent.click(screen.getByText("History"));

      expect(await screen.findByText("Active")).toBeTruthy();
      expect(screen.queryByText("Reset")).toBeNull();
    });
  });

  // The "Recent" half of Phase 5's "Active→Reset, Recent→Undo" item --
  // GET /api/rules/executions/recent already existed server-side with zero
  // frontend caller. "Mark seen" is deliberately named for what
  // POST .../view actually does (see RecentExecutionsList's own comment):
  // there is no real undo primitive in this engine.
  describe("recent (unviewed) executions", () => {
    it("shows unviewed executions resolved to their workflow's real name", async () => {
      vi.stubGlobal("fetch", vi.fn((url) => Promise.resolve({
        ok: true,
        json: async () => url.includes("/executions/recent")
          ? [{ executionId: "exec-1", workflowId: "wf-1", firedAt: new Date().toISOString(), clearedAt: null }]
          : [],
      })));
      render(<WorkflowRulesCard auth={mockAuth()} workflows={[
        { workflowId: "wf-1", name: "Leak shutoff", location: "cabin", enabled: true, actions: [] },
      ]} />);

      const recentHeading = await screen.findByText("Recent");
      // "Leak shutoff" legitimately appears twice on the page (the Recent
      // row's resolved name, and the workflow's own row in the main list
      // below) -- scope to the Recent section specifically.
      expect(within(recentHeading.closest(".workflow-recent-executions")).getByText("Leak shutoff")).toBeTruthy();
    });

    it("tapping Mark seen calls the view endpoint for that execution", async () => {
      const auth = mockAuth();
      vi.stubGlobal("fetch", vi.fn((url) => Promise.resolve({
        ok: true,
        json: async () => url.includes("/executions/recent")
          ? [{ executionId: "exec-1", workflowId: "wf-1", firedAt: new Date().toISOString(), clearedAt: null }]
          : [],
      })));
      render(<WorkflowRulesCard auth={auth} workflows={[
        { workflowId: "wf-1", name: "Leak shutoff", location: "cabin", enabled: true, actions: [] },
      ]} />);
      await screen.findByText("Mark seen");

      fireEvent.click(screen.getByText("Mark seen"));

      await waitFor(() => expect(auth.authedFetch).toHaveBeenCalledWith(
        expect.stringContaining("/api/rules/executions/exec-1/view"), expect.objectContaining({ method: "POST" })));
    });

    it("renders nothing when there is nothing unviewed, rather than an empty section", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => [] }));
      render(<WorkflowRulesCard auth={mockAuth()} workflows={[
        { workflowId: "wf-1", name: "Leak shutoff", location: "cabin", enabled: true, actions: [] },
      ]} />);

      await waitFor(() => expect(screen.queryByText(/no workflows configured/i)).toBeNull()); // sanity: real render happened
      expect(screen.queryByText("Recent")).toBeNull();
    });
  });

  // Phase 3 (Part C, 2026-09-02) -- health is an additive field on each
  // workflow from GET .../workflows (RulesController.listWorkflows()).
  // WorkflowRow fetches its own action vocabulary (same useWorkflowVocabulary
  // hook WorkflowCreateForm uses) to know a broken action's requiresCapability
  // for the fix-it picker's device filter.
  describe("workflow health badges and retarget (Part C)", () => {
    function healthFetch(actionsVocab = []) {
      return vi.fn((url) => {
        if (url.includes("/vocabulary/actions")) return Promise.resolve({ ok: true, json: async () => actionsVocab });
        return Promise.resolve({ ok: true, json: async () => [] });
      });
    }
    const brokenMainValveAction = {
      actionId: "wf-1-a0", actionDefinitionId: "action_main_water_valve_off", targetDeviceId: "z2m-main_water_valve",
      deviceExists: false, hasCapability: false, activeUseAllowed: false, online: false,
    };
    const mainValveVocab = { id: "action_main_water_valve_off", label: "Shut off the main water valve",
      needsTarget: true, requiresCapability: "COMMAND", targetDeviceId: "z2m-main_water_valve", privileged: false, supported: true };

    it("shows a Broken badge and a capability-filtered fix-it picker for a structurally unhealthy action", async () => {
      vi.stubGlobal("fetch", healthFetch([mainValveVocab]));
      render(<WorkflowRulesCard auth={mockAuth()} devices={[
        { deviceId: "z2m-backup_valve", name: "Backup valve", attributes: { capabilities: ["COMMAND"] } },
        { deviceId: "z2m-sensor", name: "Some sensor", attributes: { capabilities: ["TELEMETRY"] } },
      ]} workflows={[
        { workflowId: "wf-1", name: "Leak shutoff", location: "cabin", enabled: true,
          actions: [{ actionId: "wf-1-a0", actionDefinitionId: "action_main_water_valve_off", targetDeviceId: "z2m-main_water_valve" }],
          health: { status: "BROKEN", actions: [brokenMainValveAction] } },
      ]} />);

      expect(await screen.findByText("⚠ Broken")).toBeTruthy();
      expect(screen.getByText(/target device no longer exists/)).toBeTruthy();

      fireEvent.click(screen.getByText("Choose replacement device"));
      expect(await screen.findByRole("option", { name: "Backup valve" })).toBeTruthy();
      expect(screen.queryByText("Some sensor")).toBeNull();
    });

    it("shows a Degraded badge with no fix-it picker when only reachability is the issue", async () => {
      vi.stubGlobal("fetch", healthFetch());
      render(<WorkflowRulesCard auth={mockAuth()} workflows={[
        { workflowId: "wf-1", name: "Leak shutoff", location: "cabin", enabled: true, actions: [],
          health: { status: "DEGRADED", actions: [
            { actionId: "wf-1-a0", actionDefinitionId: "action_main_water_valve_off", targetDeviceId: "z2m-main_water_valve",
              deviceExists: true, hasCapability: true, activeUseAllowed: true, online: false },
          ] } },
      ]} />);

      expect(await screen.findByText("⚠ Degraded")).toBeTruthy();
      expect(screen.queryByText("Choose replacement device")).toBeNull();
    });

    it("shows no badge for a HEALTHY workflow", async () => {
      vi.stubGlobal("fetch", healthFetch());
      render(<WorkflowRulesCard auth={mockAuth()} workflows={[
        { workflowId: "wf-1", name: "Leak shutoff", location: "cabin", enabled: true, actions: [],
          health: { status: "HEALTHY", actions: [] } },
      ]} />);

      await screen.findByText("Leak shutoff");
      expect(screen.queryByText("⚠ Broken")).toBeNull();
      expect(screen.queryByText("⚠ Degraded")).toBeNull();
    });

    it("choosing a replacement and saving calls the retarget endpoint with the new device, then refreshes", async () => {
      const auth = mockAuth();
      const onChanged = vi.fn();
      vi.stubGlobal("fetch", healthFetch([mainValveVocab]));
      render(<WorkflowRulesCard auth={auth} onChanged={onChanged} devices={[
        { deviceId: "z2m-backup_valve", name: "Backup valve", attributes: { capabilities: ["COMMAND"] } },
      ]} workflows={[
        { workflowId: "wf-1", name: "Leak shutoff", location: "cabin", enabled: true,
          actions: [{ actionId: "wf-1-a0", actionDefinitionId: "action_main_water_valve_off", targetDeviceId: "z2m-main_water_valve" }],
          health: { status: "BROKEN", actions: [brokenMainValveAction] } },
      ]} />);
      await screen.findByText("⚠ Broken");

      fireEvent.click(screen.getByText("Choose replacement device"));
      await screen.findByRole("option", { name: "Backup valve" });
      fireEvent.change(screen.getByDisplayValue("Choose a replacement…"), { target: { value: "z2m-backup_valve" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(auth.authedFetch).toHaveBeenCalledWith(
        expect.stringContaining("/api/rules/workflows/wf-1/actions/wf-1-a0/retarget"),
        expect.objectContaining({ method: "POST" })));
      const [, options] = auth.authedFetch.mock.calls[0];
      expect(JSON.parse(options.body)).toEqual({ targetDeviceId: "z2m-backup_valve" });
      await waitFor(() => expect(onChanged).toHaveBeenCalled());
    });

    it("Save stays disabled until a replacement device is actually chosen", async () => {
      vi.stubGlobal("fetch", healthFetch([mainValveVocab]));
      render(<WorkflowRulesCard auth={mockAuth()} devices={[
        { deviceId: "z2m-backup_valve", name: "Backup valve", attributes: { capabilities: ["COMMAND"] } },
      ]} workflows={[
        { workflowId: "wf-1", name: "Leak shutoff", location: "cabin", enabled: true,
          actions: [{ actionId: "wf-1-a0", actionDefinitionId: "action_main_water_valve_off", targetDeviceId: "z2m-main_water_valve" }],
          health: { status: "BROKEN", actions: [brokenMainValveAction] } },
      ]} />);
      await screen.findByText("⚠ Broken");
      fireEvent.click(screen.getByText("Choose replacement device"));

      expect(screen.getByRole("button", { name: "Save" }).disabled).toBe(true);
    });
  });
});

describe("CameraNotifyToggle", () => {
  afterEach(cleanup);

  it("shows 'Notify me' (inactive) when this camera has no trigger_camera_detection workflow", () => {
    render(<CameraNotifyToggle cameraName="driveway" apiBase="http://cabin" authedFetch={vi.fn()} workflows={[]} onChanged={() => {}} />);
    expect(screen.getByText("Notify me")).toBeTruthy();
  });

  it("ignores a workflow that targets this camera as an action, not as the trigger", () => {
    const workflows = [{ workflowId: "wf-x", triggerDefinitionId: "trigger_water_leak_detected",
      triggerDeviceId: "z2m-leak_mech_room", actions: [{ targetDeviceId: "driveway" }] }];
    render(<CameraNotifyToggle cameraName="driveway" apiBase="http://cabin" authedFetch={vi.fn()} workflows={workflows} onChanged={() => {}} />);
    expect(screen.getByText("Notify me")).toBeTruthy();
  });

  it("ignores another camera's trigger_camera_detection workflow", () => {
    const workflows = [{ workflowId: "wf-other-cam", triggerDefinitionId: "trigger_camera_detection",
      triggerDeviceId: "home_aldrich_front", actions: [] }];
    render(<CameraNotifyToggle cameraName="driveway" apiBase="http://cabin" authedFetch={vi.fn()} workflows={workflows} onChanged={() => {}} />);
    expect(screen.getByText("Notify me")).toBeTruthy();
  });

  it("shows 'Notifying' (active) when this camera has a real, matching workflow", () => {
    const workflows = [{ workflowId: "wf-driveway", triggerDefinitionId: "trigger_camera_detection",
      triggerDeviceId: "driveway", actions: [{ actionDefinitionId: "notify_critical" }] }];
    render(<CameraNotifyToggle cameraName="driveway" apiBase="http://cabin" authedFetch={vi.fn()} workflows={workflows} onChanged={() => {}} />);
    expect(screen.getByText("Notifying")).toBeTruthy();
  });

  it("clicking while inactive creates a disabled workflow scoped to this camera, then activates it", async () => {
    const calls = [];
    const authedFetch = vi.fn((url, opts) => {
      calls.push({ url, opts });
      if (opts?.method === "POST" && url.endsWith("/api/rules/workflows")) {
        return Promise.resolve({ ok: true, json: async () => ({ workflowId: "wf-new", enabled: false }) });
      }
      if (opts?.method === "POST" && url.endsWith("/activate")) {
        return Promise.resolve({ ok: true, json: async () => ({ workflowId: "wf-new", enabled: true }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    const onChanged = vi.fn();
    render(<CameraNotifyToggle cameraName="driveway" apiBase="http://cabin" authedFetch={authedFetch} workflows={[]} onChanged={onChanged} />);

    fireEvent.click(screen.getByText("Notify me"));

    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    const createCall = calls.find(c => c.url.endsWith("/api/rules/workflows") && !c.url.includes("activate"));
    const body = JSON.parse(createCall.opts.body);
    expect(body.triggerDefinitionId).toBe("trigger_camera_detection");
    expect(body.triggerDeviceId).toBe("driveway");
    expect(body.actions).toEqual([expect.objectContaining({ actionDefinitionId: "notify_critical" })]);
    expect(calls.some(c => c.url === "http://cabin/api/rules/workflows/wf-new/activate")).toBe(true);
  });

  it("clicking while active deletes the existing workflow", async () => {
    const workflows = [{ workflowId: "wf-driveway", triggerDefinitionId: "trigger_camera_detection",
      triggerDeviceId: "driveway", actions: [] }];
    const authedFetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    const onChanged = vi.fn();
    render(<CameraNotifyToggle cameraName="driveway" apiBase="http://cabin" authedFetch={authedFetch} workflows={workflows} onChanged={onChanged} />);

    fireEvent.click(screen.getByText("Notifying"));

    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(authedFetch).toHaveBeenCalledWith("http://cabin/api/rules/workflows/wf-driveway", { method: "DELETE" });
  });

  it("a failed toggle surfaces the error without calling onChanged", async () => {
    const authedFetch = vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    const onChanged = vi.fn();
    render(<CameraNotifyToggle cameraName="driveway" apiBase="http://cabin" authedFetch={authedFetch} workflows={[]} onChanged={onChanged} />);

    fireEvent.click(screen.getByText("Notify me"));

    await waitFor(() => expect(screen.getByTitle(/not saved/i)).toBeTruthy());
    expect(onChanged).not.toHaveBeenCalled();
  });
});

describe("DeviceDiscoveryOverlay", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const candidateDevice = { deviceId: "z2m-x", name: "Discovered", type: "CONTACT_SENSOR", location: "cabin", attributes: {} };

  function mockDiscoveryFetch(result, receipt = { runId: "run-1", deviceId: candidateDevice.deviceId }) {
    vi.stubGlobal("fetch", vi.fn((url, opts) => {
      if (String(url).endsWith("/discovery/run")) {
        return Promise.resolve({ ok: true, json: async () => receipt });
      }
      if (String(url).endsWith("/discovery/latest")) {
        return Promise.resolve({ ok: true, json: async () => result });
      }
      if (String(url).endsWith("/discovery/apply")) {
        return Promise.resolve({ ok: true, json: async () => ({ deviceId: "z2m-x", changed: true, deviceLifecycle: "ASSIGNED" }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    }));
  }

  const realMatch = {
    summary: "A SONOFF SNZB-04P contact sensor.",
    confidence: "high",
    suggestedName: "SONOFF SNZB-04P Contact Sensor",
    suggestedType: "CONTACT_SENSOR",
    suggestedCapabilities: ["TELEMETRY", "ACCESS_CONTROL"],
    installGuide: { mode: "summary", content: "Pair within 30 seconds of powering on." },
    sources: [{ url: "https://example.com/spec", title: "Spec sheet", snippet: "...", fetchedAt: "2026-08-13T00:00:00Z" }],
  };

  it("shows a loading state, then the result with sources once the poll resolves", async () => {
    mockDiscoveryFetch({ runId: "run-1", deviceId: "z2m-x", pending: false, matches: [realMatch] });
    render(<DeviceDiscoveryOverlay device={candidateDevice} mode="new" onClose={() => {}} onApplied={() => {}} />);

    expect(screen.getByText(/looking up discovered/i)).toBeTruthy();
    expect(await screen.findByText(realMatch.summary)).toBeTruthy();
    expect(screen.getByText("high confidence")).toBeTruthy();
    expect(screen.getByRole("link", { name: /spec sheet/i })).toHaveProperty("href", "https://example.com/spec");
  });

  it("shows an unverified notice when no sources came back", async () => {
    const noSourceMatch = { ...realMatch, confidence: "low", sources: [] };
    mockDiscoveryFetch({ runId: "run-1", deviceId: "z2m-x", pending: false, matches: [noSourceMatch] });
    render(<DeviceDiscoveryOverlay device={candidateDevice} mode="new" onClose={() => {}} onApplied={() => {}} />);

    expect(await screen.findByText(/no external sources were found/i)).toBeTruthy();
  });

  it.each([
    ["new", "run-2", "z2m-x", false],
    ["replace", "run-1", "other", false],
    ["new", undefined, "z2m-x", false],
    ["replace", "run-2", "z2m-x", true],
  ])("rejects an unrelated %s result (%s, %s, pending %s)", async (mode, runId, deviceId, pending) => {
    mockDiscoveryFetch({ runId, deviceId, pending, matches: [realMatch] });
    render(<DeviceDiscoveryOverlay device={candidateDevice} mode={mode} onClose={() => {}} onApplied={() => {}} />);

    expect(await screen.findByText(/start a new lookup/i)).toBeTruthy();
    expect(screen.queryByText(realMatch.summary)).toBeNull();
    expect(fetch.mock.calls.some(([url]) => url.endsWith("/discovery/apply"))).toBe(false);
  });

  it("does not poll without a valid start receipt", async () => {
    mockDiscoveryFetch({}, { runId: " ", deviceId: candidateDevice.deviceId });
    render(<DeviceDiscoveryOverlay device={candidateDevice} mode="new" onClose={() => {}} onApplied={() => {}} />);
    expect(await screen.findByText(/start a new lookup/i)).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("ignores the previous device's poll after changing devices", async () => {
    let resolveOld;
    const response = body => ({ ok: true, json: async () => body });
    const old = { runId: "old", deviceId: candidateDevice.deviceId };
    const current = { runId: "new", deviceId: "z2m-y" };
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(response(old))
      .mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }))
      .mockResolvedValueOnce(response(current))
      .mockResolvedValueOnce(response({ ...current, pending: false, matches: [realMatch] })));
    const overlay = device => <DeviceDiscoveryOverlay device={device} mode="new" onClose={() => {}} onApplied={() => {}} />;
    const { rerender } = render(overlay(candidateDevice));
    await waitFor(() => expect(resolveOld).toBeDefined());
    rerender(overlay({ ...candidateDevice, deviceId: current.deviceId }));
    expect(await screen.findByText(realMatch.summary)).toBeTruthy();
    await act(async () => {
      resolveOld(response({ ...old, pending: false, matches: [{ ...realMatch, summary: "Old result" }] }));
    });
    expect(screen.queryByText("Old result")).toBeNull();
    expect(screen.getByText(realMatch.summary)).toBeTruthy();
  });

  it.each(["timeout", "completed", "pending"])("handles delayed results after %s", async scenario => {
    vi.useFakeTimers();
    try {
      const polls = [];
      const ids = { runId: "run-1", deviceId: candidateDevice.deviceId };
      const response = body => ({ ok: true, json: async () => body });
      vi.stubGlobal("fetch", vi.fn(url => url.endsWith("/run")
        ? Promise.resolve(response(ids)) : new Promise(resolve => polls.push(resolve))));
      render(<DeviceDiscoveryOverlay device={candidateDevice} mode="new" onClose={() => {}} onApplied={() => {}} />);
      const advance = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      const finish = (index, summary) => act(async () => {
        polls[index](response({ ...ids, pending: !summary, matches: summary ? [{ ...realMatch, summary }] : [] }));
      });
      await advance(0);
      if (scenario === "timeout") {
        await advance(25000);
        expect(screen.getByText(/respond in time/)).toBeTruthy();
        await finish(0, "Late result");
        expect(screen.getByText(/respond in time/)).toBeTruthy();
      } else {
        if (scenario === "pending") await finish(0, null);
        await advance(2000);
        await finish(1, "Current result");
        expect(screen.getByText("Current result")).toBeTruthy();
        if (scenario === "completed") await finish(0, "Late result");
        expect(screen.getByText("Current result")).toBeTruthy();
      }
      expect(screen.queryByText("Late result")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("Import applies only the checked fields and calls onApplied", async () => {
    mockDiscoveryFetch({ runId: "run-1", deviceId: "z2m-x", pending: false, matches: [realMatch] });
    const onApplied = vi.fn();
    render(<DeviceDiscoveryOverlay device={candidateDevice} mode="new" onClose={() => {}} onApplied={onApplied} />);
    await screen.findByText(realMatch.summary);

    fireEvent.click(screen.getByRole("button", { name: /import this device/i }));

    await waitFor(() => expect(onApplied).toHaveBeenCalledOnce());
    const applyCall = fetch.mock.calls.find(([url]) => String(url).endsWith("/discovery/apply"));
    const body = JSON.parse(applyCall[1].body);
    expect(body.mode).toBe("new");
    expect(body.fields.name).toBe("SONOFF SNZB-04P Contact Sensor");
  });

  it.each([
    [true, "Changes saved."],
    [false, "Nothing needed to change."],
  ])("an unrecorded lookup (changed=%s) stays open with a warning, refreshes, and cannot be applied again", async (changed, lead) => {
    mockDiscoveryFetch({ runId: "run-1", deviceId: "z2m-x", pending: false, matches: [realMatch, { ...realMatch, summary: "Second match." }] });
    const base = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn((url, opts) => String(url).endsWith("/discovery/apply")
      ? Promise.resolve({ ok: true, json: async () => ({ deviceId: "z2m-x", changed, deviceLifecycle: "ASSIGNED", receiptUnconfirmed: true }) })
      : base(url, opts)));
    const onApplied = vi.fn();
    const onRefresh = vi.fn();
    render(<DeviceDiscoveryOverlay device={candidateDevice} mode="new" onClose={() => {}} onApplied={onApplied} onRefresh={onRefresh} />);

    const button = await screen.findByRole("button", { name: "Import this device" });
    fireEvent.click(button);

    expect(await screen.findByRole("alert")).toHaveProperty("textContent",
      `${lead} We couldn’t confirm the lookup history. Run a new lookup before applying again.`);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onApplied).not.toHaveBeenCalled();
    expect(screen.queryByText(/not applied/i)).toBeNull();
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith("/discovery/apply"))).toHaveLength(1);
  });

  it.each([["empty response", "Discovered"], ["outage", "Reported model"]])(
    "imports a disabled candidate without a name suggestion after %s", async (_, summary) => {
      const device = { ...candidateDevice, enabled: false, attributes: { deviceLifecycle: "CANDIDATE" } };
      const fallback = { summary, confidence: "low", suggestedName: null, suggestedType: null,
        suggestedCapabilities: [], sources: [], installGuide: { mode: "linkonly", content: "Local information" } };
      mockDiscoveryFetch({ runId: "run-1", deviceId: device.deviceId, pending: false, matches: [fallback] });
      const onApplied = vi.fn();
      render(<DeviceDiscoveryOverlay device={device} mode="new" onClose={vi.fn()} onApplied={onApplied} />);

      const button = await screen.findByRole("button", { name: "Import this device" });
      expect(screen.getByRole("checkbox", { name: /enable immediately/i }).checked).toBe(false);
      expect(button.disabled).toBe(false);
      fireEvent.click(button);
      await waitFor(() => expect(onApplied).toHaveBeenCalledOnce());
      const writes = fetch.mock.calls.filter(([url]) => String(url).endsWith("/discovery/apply"));
      expect(writes).toHaveLength(1);
      expect(JSON.parse(writes[0][1].body)).toEqual({ runId: "run-1", mode: "new", fields: { enabled: false } });
    }
  );

  it("new mode does not offer type or capabilities, says how to change them, and does not send them (W-178)", async () => {
    mockDiscoveryFetch({ runId: "run-1", deviceId: "z2m-x", pending: false, matches: [{ ...realMatch, suggestedType: "WATER_LEAK_SENSOR" }] });
    const onApplied = vi.fn();
    render(<DeviceDiscoveryOverlay device={candidateDevice} mode="new" onClose={() => {}} onApplied={onApplied} />);
    await screen.findByText(realMatch.summary);

    expect(screen.queryByRole("checkbox", { name: /type/i })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /capabilities/i })).toBeNull();
    const note = screen.getByText(/import keeps this device's current type and capabilities/i);
    expect(note.textContent).toContain("WATER_LEAK_SENSOR");
    expect(note.textContent).toContain("TELEMETRY, ACCESS_CONTROL");
    expect(note.textContent).toContain("Re-check device info");

    fireEvent.click(screen.getByRole("button", { name: /import this device/i }));

    await waitFor(() => expect(onApplied).toHaveBeenCalledOnce());
    const applyCall = fetch.mock.calls.find(([url]) => String(url).endsWith("/discovery/apply"));
    expect(JSON.parse(applyCall[1].body).fields).toEqual({ name: realMatch.suggestedName, enabled: false });
  });

  it("replace mode sends type and capabilities only once a person checks them", async () => {
    mockDiscoveryFetch({ runId: "run-1", deviceId: "z2m-x", pending: false, matches: [realMatch] });
    const onApplied = vi.fn();
    render(<DeviceDiscoveryOverlay device={{ ...candidateDevice, type: "MOTION_SENSOR" }} mode="replace" onClose={() => {}} onApplied={onApplied} />);
    await screen.findByText(realMatch.summary);

    const type = screen.getByRole("checkbox", { name: /type/i });
    const capabilities = screen.getByRole("checkbox", { name: /capabilities/i });
    expect(type.checked).toBe(false);
    expect(capabilities.checked).toBe(false);
    fireEvent.click(type);
    fireEvent.click(capabilities);
    fireEvent.click(screen.getByRole("button", { name: /replace device settings with new definitions/i }));

    await waitFor(() => expect(onApplied).toHaveBeenCalledOnce());
    const applyCall = fetch.mock.calls.find(([url]) => String(url).endsWith("/discovery/apply"));
    const { fields } = JSON.parse(applyCall[1].body);
    expect(fields.type).toBe("CONTACT_SENSOR");
    expect(fields.capabilities).toEqual(realMatch.suggestedCapabilities);
  });

  it("replace mode shows the current value struck through next to the suggested value", async () => {
    mockDiscoveryFetch({ runId: "run-1", deviceId: "z2m-x", pending: false, matches: [realMatch] });
    const assignedDevice = { ...candidateDevice, name: "Old name", type: "MOTION_SENSOR" };
    render(<DeviceDiscoveryOverlay device={assignedDevice} mode="replace" onClose={() => {}} onApplied={() => {}} />);

    await screen.findByText(realMatch.summary);
    expect(screen.getByText("Old name →")).toBeTruthy();
    expect(screen.getByRole("button", { name: /replace device settings with new definitions/i })).toBeTruthy();
  });

  it("shows an error state if the discovery/run call itself fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    render(<DeviceDiscoveryOverlay device={candidateDevice} mode="new" onClose={() => {}} onApplied={() => {}} />);

    expect(await screen.findByText(/didn't respond in time/i)).toBeTruthy();
  });

  it("surfaces the rate-limit guard's own message instead of the generic timeout copy", async () => {
    vi.stubGlobal("fetch", vi.fn((url) => {
      if (String(url).endsWith("/discovery/run")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ error: "A discovery run for this device was started recently -- try again in 12s", retryAfterSeconds: 12 }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    }));
    render(<DeviceDiscoveryOverlay device={candidateDevice} mode="new" onClose={() => {}} onApplied={() => {}} />);

    expect(await screen.findByText(/try again in 12s/i)).toBeTruthy();
    expect(screen.queryByText(/didn't respond in time/i)).toBeNull();
  });
});

describe("Device Manager grouped ordering", () => {
  const devices = [
    { deviceId: "lock", type: "LOCK", state: "ONLINE", attributes: {} },
    { deviceId: "motion", type: "MOTION_SENSOR", state: "ONLINE", attributes: {} },
    { deviceId: "smoke", type: "SMOKE_ALARM", state: "ALARM", attributes: {} },
    { deviceId: "thermostat", type: "THERMOSTAT", state: "ONLINE", attributes: {} },
  ];
  const isAlarm = d => d.state === "ALARM" || d.state === "CRITICAL";

  it("persists group order independently from device order inside each group", () => {
    const grouped = buildOrderedDeviceGroups(
      devices,
      "workflow",
      ["HVAC", "Alerting", "Automations"],
      { Alerting: ["motion", "smoke"], Automations: ["lock"] },
      isAlarm,
    );

    expect(grouped.map(([name]) => name)).toEqual(["HVAC", "Alerting", "Automations"]);
    expect(grouped.find(([name]) => name === "Alerting")[1].map(d => d.deviceId))
      .toEqual(["smoke", "motion"]); // active alarm auto-pins within its own group
    expect(grouped.find(([name]) => name === "HVAC")[1].map(d => d.deviceId))
      .toEqual(["thermostat"]);
  });

  it("appends newly discovered groups and devices without disturbing saved peers", () => {
    const grouped = buildOrderedDeviceGroups(
      devices,
      "workflow",
      ["Automations"],
      { Alerting: ["motion"] },
      undefined,
    );

    expect(grouped.map(([name]) => name)).toEqual(["Automations", "Alerting", "HVAC"]);
    expect(grouped.find(([name]) => name === "Alerting")[1].map(d => d.deviceId))
      .toEqual(["motion", "smoke"]);
  });

  it("reorders by stable IDs and ignores invalid or no-op drops", () => {
    expect(reorderIds(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(reorderIds(["a", "b"], "missing", "a")).toEqual(["a", "b"]);
    expect(reorderIds(["a", "b"], "a", "a")).toEqual(["a", "b"]);
  });

  // Part D of the device-lifecycle plan -- the north star from the original
  // investigation: "ignore must mean... bump it below all other statuses of
  // devices on sorted lists of all devices." isIgnored is the symmetric
  // counterpart to isAlarm's pin-to-top.
  describe("IGNORED devices sort to the bottom (Part D)", () => {
    const isIgnored = d => d.attributes?.deviceLifecycle === "IGNORED";
    const devicesWithIgnored = [
      { deviceId: "old_sensor", type: "MOTION_SENSOR", state: "ONLINE", attributes: { deviceLifecycle: "IGNORED" } },
      { deviceId: "lock", type: "LOCK", state: "ONLINE", attributes: {} },
      { deviceId: "motion", type: "MOTION_SENSOR", state: "ONLINE", attributes: {} },
    ];

    it("moves an ignored device below its non-ignored group peers regardless of saved order", () => {
      const grouped = buildOrderedDeviceGroups(
        devicesWithIgnored, "type", [], { MOTION_SENSOR: ["old_sensor", "motion"] }, undefined, isIgnored,
      );
      expect(grouped.find(([name]) => name === "MOTION_SENSOR")[1].map(d => d.deviceId))
        .toEqual(["motion", "old_sensor"]);
    });

    it("ignored-sort runs after (and wins over) the alarm pin for a device that is somehow both", () => {
      const both = [
        { deviceId: "stale_alarm", type: "SMOKE_ALARM", state: "ALARM", attributes: { deviceLifecycle: "IGNORED" } },
        { deviceId: "active_alarm", type: "SMOKE_ALARM", state: "ALARM", attributes: {} },
        { deviceId: "quiet", type: "SMOKE_ALARM", state: "ONLINE", attributes: {} },
      ];
      const isAlarmLocal = d => d.state === "ALARM";
      const grouped = buildOrderedDeviceGroups(both, "type", [], {}, isAlarmLocal, isIgnored);
      expect(grouped.find(([name]) => name === "SMOKE_ALARM")[1].map(d => d.deviceId))
        .toEqual(["active_alarm", "quiet", "stale_alarm"]);
    });

    it("omitting isIgnored entirely leaves existing ordering behavior unchanged", () => {
      const grouped = buildOrderedDeviceGroups(devicesWithIgnored, "type", [], {}, undefined);
      expect(grouped.find(([name]) => name === "MOTION_SENSOR")[1].map(d => d.deviceId))
        .toEqual(["old_sensor", "motion"]);
    });
  });

  it("waits for device loading before migrating the legacy flat order", () => {
    expect(migrateLegacyDeviceOrder([], "workflow", ["motion", "lock"])).toBeNull();
    expect(migrateLegacyDeviceOrder(devices, "workflow", ["motion", "lock", "smoke"]))
      .toEqual({ Alerting: ["motion", "smoke"], Automations: ["lock"], HVAC: [] });
  });
});

// 2026-08-25 (user report): switching from See to Change lost whatever
// device you were looking at, Change showed devices in a different order
// than a saved See-mode reorder, and Change had no Group/Show controls or
// a way to snap back after narrowing them. All three fixed by hoisting
// useGroupedDraggableOrder up to DeviceManagerPanel (so See and Change
// read one shared computed order) and only clearing `selected` when
// switching to Add.
describe("DeviceManagerPanel — selection stickiness, shared order, Reset Filters", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

  function deviceManagerFetchMock() {
    return vi.fn((url) => {
      if (String(url).includes("checkin-status") || String(url).includes("checkin-details")) {
        return Promise.resolve({ ok: true, json: async () => ({}) });
      }
      if (String(url).includes("system/health")) {
        return Promise.resolve({ ok: true, json: async () => ({ online: 0, offline: 0, alarm: 0 }) });
      }
      return Promise.resolve({ ok: true, json: async () => [] }); // candidates / previously-exposed
    });
  }

  function renderPanel({ devices, workflows = [] }) {
    vi.stubGlobal("fetch", deviceManagerFetchMock());
    return render(
      <AppContext.Provider value={{ devices, workflows, activeLocation: "cabin", refreshDevices: vi.fn(), setActivePanel: vi.fn() }}>
        <DeviceManagerPanel />
      </AppContext.Provider>
    );
  }

  const twoDevices = [
    { deviceId: "d1", name: "Device One", type: "LOCK", state: "ONLINE", location: "cabin", attributes: { deviceLifecycle: "ASSIGNED" } },
    { deviceId: "d2", name: "Device Two", type: "LOCK", state: "ONLINE", location: "cabin", attributes: { deviceLifecycle: "ASSIGNED" } },
  ];

  // Each test flushes the mount-time health/checkin-status fetches (inside
  // act, via waitFor) before interacting -- otherwise those mocked
  // promises resolve after the test body returns and React warns about an
  // unwrapped act() update, even though nothing here asserts on them.
  it("keeps the selected device when switching from See to Change (only Add clears it)", async () => {
    renderPanel({ devices: twoDevices });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    fireEvent.click(screen.getByText("Device One"));
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(screen.getByDisplayValue("Device One")).toBeTruthy();
  });

  // 2026-08-27 (user report): the selection itself carried over correctly
  // (test above), but neither See nor Change ever scrolled the still-
  // selected row into view on remount -- a person switching tabs had to
  // manually re-find it in any list of real length, making the carry-over
  // easy to miss even though it was technically working.
  it("scrolls the selected row into view when it's still selected after switching tabs", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderPanel({ devices: twoDevices });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    fireEvent.click(screen.getByText("Device One"));
    scrollIntoView.mockClear(); // only care about the switch below, not the initial click

    fireEvent.click(screen.getByRole("button", { name: "Change" }));

    expect(scrollIntoView).toHaveBeenCalled();
    delete Element.prototype.scrollIntoView;
  });

  // 2026-11-05 (user report): "nearest" parked the device a person was sent to on the very bottom edge of
  // the list. Navigation now centres it; a click on a row that is already under the pointer does not scroll.
  it("centres the selected row when navigating to it, but not when clicking a visible row", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      renderPanel({ devices: twoDevices });
      await waitFor(() => expect(fetch).toHaveBeenCalled());
      fireEvent.click(screen.getByText("Device One"));
      expect(scrollIntoView).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Change" }));
      expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: "center" }));
    } finally {
      delete Element.prototype.scrollIntoView;
    }
  });

  it("keeps the selected device and its detail visible after it is disabled out of the saved filters", async () => {
    vi.stubGlobal("fetch", deviceManagerFetchMock());
    const ctx = (devices) => ({ devices, workflows: [], activeLocation: "cabin", refreshDevices: vi.fn(), setActivePanel: vi.fn() });
    const ui = (devices) => (
      <AppContext.Provider value={ctx(devices)}><DeviceManagerPanel /></AppContext.Provider>
    );
    const view = render(ui(twoDevices));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    fireEvent.click(screen.getByText("Device One"));
    // The refresh after a disable: Device One is now "Saved for later", which the default State filter hides.
    view.rerender(ui([
      { ...twoDevices[0], attributes: { deviceLifecycle: "DEFERRED" } }, twoDevices[1],
    ]));
    expect(screen.getAllByText("Device One").length).toBeGreaterThan(0);
    expect(document.querySelector(".dm-detail")).toBeTruthy();
    // Selecting another device lets it leave the list, as the filter says.
    fireEvent.click(screen.getByText("Device Two"));
    expect(screen.queryByText("Device One")).toBeNull();
  });

  it("search reduces the list by any data element and looks past the saved lifecycle filter", async () => {
    renderPanel({ devices: [
      { deviceId: "d1", name: "Device One", type: "LOCK", state: "ONLINE", location: "cabin", attributes: { deviceLifecycle: "ASSIGNED", room: "Kitchen" } },
      { deviceId: "d2", name: "Device Two", type: "LOCK", state: "ONLINE", location: "cabin", attributes: { deviceLifecycle: "ASSIGNED", room: "Garage" } },
      { deviceId: "d3", name: "Old Sensor", type: "TEMPERATURE_SENSOR", state: "OFFLINE", location: "cabin", attributes: { deviceLifecycle: "IGNORED", room: "Garage" } },
    ] });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByText("Old Sensor")).toBeNull(); // hidden by the default State filter
    const box = screen.getByRole("searchbox", { name: /search devices/i });
    fireEvent.change(box, { target: { value: "room:garage" } });
    expect(screen.getByText("Device Two")).toBeTruthy();
    expect(screen.getByText("Old Sensor")).toBeTruthy();
    expect(screen.queryByText("Device One")).toBeNull();
    expect(screen.getByRole("status").textContent).toMatch(/2 of 3 match/);
    fireEvent.change(box, { target: { value: "room:garage -type:sensor" } });
    expect(screen.queryByText("Old Sensor")).toBeNull();
    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.getByText("Device One")).toBeTruthy();
    expect(screen.queryByText("Old Sensor")).toBeNull(); // filters resume once the search is cleared
  });

  it("clears the selection when switching to Add -- no device context makes sense there", async () => {
    renderPanel({ devices: twoDevices });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    fireEvent.click(screen.getByText("Device One"));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    // Returning to "see" remounts DmSeeView (its own key), which re-fires
    // its mount-time health/checkin fetches -- flush those before the
    // test ends so the resulting state update isn't unwrapped.
    const callsBeforeReturn = fetch.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "See" }));
    await waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThan(callsBeforeReturn));
    expect(screen.queryByText("d1")).toBeNull(); // dm-detail-id, only shown when selected
  });

  it("Change mode renders the exact same saved grouping/order as See, with no Reorder control", async () => {
    localStorage.setItem("order.devices.cabin.type", JSON.stringify({ LOCK: ["m-lock", "z-lock", "a-lock"] }));
    const devices = ["a-lock", "z-lock", "m-lock"].map(id => ({
      deviceId: id, name: id, type: "LOCK", state: "ONLINE", location: "cabin", attributes: { deviceLifecycle: "ASSIGNED" },
    }));
    const { container } = renderPanel({ devices });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    const namesInSee = [...container.querySelectorAll(".dm-row-name")].map(el => el.textContent);
    expect(namesInSee).toEqual(["m-lock", "z-lock", "a-lock"]);

    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    const namesInChange = [...container.querySelectorAll(".dm-row-name")].map(el => el.textContent);
    expect(namesInChange).toEqual(["m-lock", "z-lock", "a-lock"]);
    expect(screen.queryByText("Reorder")).toBeNull();
  });

  // The other half of "Open device" (ActiveConditionsCard) -- Device
  // Manager itself has to consume the pending target and clear it, or a
  // later unrelated panel switch back here would re-select a stale device.
  it("selects and clears a pendingDeviceFocus handed to it via context", async () => {
    const setPendingDeviceFocus = vi.fn();
    vi.stubGlobal("fetch", deviceManagerFetchMock());
    render(
      <AppContext.Provider value={{
        devices: twoDevices, workflows: [], activeLocation: "cabin",
        refreshDevices: vi.fn(), setActivePanel: vi.fn(),
        pendingDeviceFocus: "d2", setPendingDeviceFocus,
      }}>
        <DeviceManagerPanel />
      </AppContext.Provider>
    );
    await waitFor(() => expect(fetch).toHaveBeenCalled());

    expect(screen.getByText("d2")).toBeTruthy(); // dm-detail-id -- the pending device is now selected
    expect(setPendingDeviceFocus).toHaveBeenCalledWith(null);
  });

  // 2026-10-12: Open device used to land on a panel that could hide the very
  // device the person was sent to act on (saved State/Parent-only filter, or
  // its group collapsed). A focus request now reveals its target.
  function renderWithFocus(devices, focus) {
    vi.stubGlobal("fetch", deviceManagerFetchMock());
    return render(
      <AppContext.Provider value={{
        devices, workflows: [], activeLocation: "cabin",
        refreshDevices: vi.fn(), setActivePanel: vi.fn(),
        pendingDeviceFocus: focus, setPendingDeviceFocus: vi.fn(),
      }}>
        <DeviceManagerPanel />
      </AppContext.Provider>
    );
  }

  it("a focus request reveals a device the saved State filter was hiding", async () => {
    const devices = [
      ...twoDevices,
      { deviceId: "d3", name: "Device Three", type: "LOCK", state: "ONLINE", location: "cabin", attributes: { deviceLifecycle: "DEFERRED" } },
    ];
    renderWithFocus(devices, "d3");
    await waitFor(() => expect(fetch).toHaveBeenCalled());

    expect(screen.getAllByText("Device Three").length).toBeGreaterThan(0);
    expect(JSON.parse(localStorage.getItem("devices.lifecycleFilter"))).toContain("DEFERRED");
  });

  it("a focus request leaves the saved filters alone when the target was already visible", async () => {
    localStorage.setItem("devices.lifecycleFilter", JSON.stringify(["ASSIGNED"]));
    renderWithFocus(twoDevices, "d2");
    await waitFor(() => expect(fetch).toHaveBeenCalled());

    expect(JSON.parse(localStorage.getItem("devices.lifecycleFilter"))).toEqual(["ASSIGNED"]);
  });

  it("a focus request clears a saved Kind filter that was hiding the target", async () => {
    localStorage.setItem("devices.kind", "battery");
    renderWithFocus(twoDevices, "d2");
    await waitFor(() => expect(fetch).toHaveBeenCalled());

    expect(localStorage.getItem("devices.kind")).toBe("");
    expect(screen.getAllByText("Device Two").length).toBeGreaterThan(0);
  });

  it("a focus request expands the target's collapsed group", async () => {
    localStorage.setItem("collapsed.deviceGroups.cabin.type", JSON.stringify({ LOCK: true }));
    renderWithFocus(twoDevices, "d2");
    await waitFor(() => expect(fetch).toHaveBeenCalled());

    expect(screen.getByText("Device One")).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("collapsed.deviceGroups.cabin.type")).LOCK).toBe(false);
  });

  it("says so, instead of silently showing nothing, when the focused device is not in the list", async () => {
    renderWithFocus(twoDevices, "ghost_device");
    await waitFor(() => expect(fetch).toHaveBeenCalled());

    expect(screen.getByRole("status").textContent).toContain("ghost_device");
  });

  it("force-expands a device group containing an active ALARM device, even if the user had collapsed it", async () => {
    localStorage.setItem("collapsed.deviceGroups.cabin.type", JSON.stringify({ LOCK: true }));
    const devices = [
      { deviceId: "d1", name: "Device One", type: "LOCK", state: "ALARM", location: "cabin", attributes: { deviceLifecycle: "ASSIGNED" } },
      { deviceId: "d2", name: "Device Two", type: "LOCK", state: "ONLINE", location: "cabin", attributes: { deviceLifecycle: "ASSIGNED" } },
    ];
    renderPanel({ devices });
    await waitFor(() => expect(fetch).toHaveBeenCalled());

    expect(screen.getByText("Device One")).toBeTruthy();
    const caret = screen.getByLabelText(/lock has an active alarm and can't be collapsed/i);
    expect(caret.disabled).toBe(true);
  });

  it("collapses and expands a device group with no active alarm via its caret", async () => {
    renderPanel({ devices: twoDevices });
    await waitFor(() => expect(fetch).toHaveBeenCalled());

    expect(screen.getByText("Device One")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/^collapse lock$/i));
    expect(screen.queryByText("Device One")).toBeNull();
    fireEvent.click(screen.getByLabelText(/^expand lock$/i));
    expect(screen.getByText("Device One")).toBeTruthy();
  });

  it("Change mode offers the same Group/Parent-only/State controls as See", async () => {
    renderPanel({ devices: twoDevices });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(screen.getByLabelText(/^group$/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Parent devices only" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^state/i })).toBeTruthy();
  });

  it("Reset Filters snaps Group/Parent-only/State back to defaults without deselecting the current device", async () => {
    renderPanel({ devices: twoDevices });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    fireEvent.click(screen.getByText("Device One"));
    // Changing Group remounts DmSeeView (keyed on groupBy) -- flush its
    // re-fired mount-time fetches before continuing.
    let callsBefore = fetch.mock.calls.length;
    fireEvent.change(screen.getByLabelText(/^group$/i), { target: { value: "room" } });
    await waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThan(callsBefore));

    fireEvent.click(screen.getByRole("button", { name: "Parent devices only" }));
    expect(screen.getByRole("button", { name: "Parent devices only" }).className).toMatch(/btn-ghost-active/);

    fireEvent.click(screen.getByRole("button", { name: /^state/i }));
    fireEvent.click(screen.getByLabelText("Candidates"));
    expect(screen.getByRole("button", { name: /^state/i }).textContent).toMatch(/2 selected/);

    callsBefore = fetch.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: /reset filters/i }));
    await waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThan(callsBefore));
    expect(screen.getByLabelText(/^group$/i).value).toBe("type");
    expect(screen.getByRole("button", { name: "Parent devices only" }).className).not.toMatch(/btn-ghost-active/);
    expect(screen.getByRole("button", { name: /^state/i }).textContent).toMatch(/3 selected/);
    expect(screen.getByText("d1")).toBeTruthy(); // dm-detail-id -- still selected
  });

  it("Reset Filters clears a saved Kind filter", async () => {
    localStorage.setItem("devices.kind", "battery");
    renderPanel({ devices: twoDevices });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.getByLabelText(/^kind$/i).value).toBe("battery");

    fireEvent.click(screen.getByRole("button", { name: /reset filters/i }));
    await waitFor(() => expect(screen.getByLabelText(/^kind$/i).value).toBe(""));
    expect(localStorage.getItem("devices.kind")).toBe("");
  });

  it("Review previously exposed overrides Parent-only/State while checked", async () => {
    renderPanel({ devices: twoDevices });
    await waitFor(() => expect(fetch).toHaveBeenCalled());

    fireEvent.click(screen.getByLabelText(/review previously exposed/i));
    expect(screen.getByRole("button", { name: "Parent devices only" }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: /^state/i }).disabled).toBe(true);

    fireEvent.click(screen.getByLabelText(/review previously exposed/i));
    expect(screen.getByRole("button", { name: "Parent devices only" }).disabled).toBe(false);
  });
});

// Covers the 2026-08-08 request: "I only see one node red... same context
// shift behavior for all locations" — Rules & Alerts should split per
// location in "Both" mode the same way Monitoring already does, and a
// location without its own configured Node-RED should say so rather than
// silently show Cabin's flows as if they were its own.
describe("RulesPanel — per-location Node-RED", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  function renderWith(activeLocation) {
    return render(
      <AppContext.Provider value={{ activeLocation }}>
        <RulesPanel />
      </AppContext.Provider>
    );
  }

  it("shows only Cabin's flows, unlabeled as a fallback, when Cabin is the active location", () => {
    renderWith("cabin");
    fireEvent.click(screen.getByText("Load Node-RED"));
    expect(screen.getByTitle("Node-RED — Cabin")).toBeTruthy();
    expect(screen.queryByTitle("Node-RED — Home")).toBeNull();
    expect(screen.queryByText(/doesn't have its own Node-RED/)).toBeNull();
  });

  it("shows Home's section with a fallback hint when Home has no configured instance of its own", () => {
    renderWith("home");
    fireEvent.click(screen.getByText("Load Node-RED"));
    expect(screen.getByTitle("Node-RED — Home")).toBeTruthy();
    expect(screen.getByText(/Home doesn't have its own Node-RED instance configured yet/)).toBeTruthy();
  });

  it("splits into one section per location in Both mode, never flagging Cabin as a fallback", () => {
    renderWith("both");
    screen.getAllByText("Load Node-RED").forEach(btn => fireEvent.click(btn));
    expect(screen.getByTitle("Node-RED — Cabin")).toBeTruthy();
    expect(screen.getByTitle("Node-RED — Home")).toBeTruthy();
    expect(screen.getAllByText(/doesn't have its own Node-RED instance configured yet/)).toHaveLength(1);
  });

  // 2026-08-24: Node-RED runs with no auth configured on this instance and
  // sends no framing-protection headers -- see LocationRulesSection's own
  // comment. The iframe must not mount until a person explicitly asks for
  // it, so a browser that never opens this section never even gets the
  // Local Network Access prompt.
  it("does not mount the Node-RED iframe until Load Node-RED is clicked", () => {
    renderWith("cabin");
    expect(screen.queryByTitle("Node-RED — Cabin")).toBeNull();
    expect(screen.getByText("Load Node-RED")).toBeTruthy();
    fireEvent.click(screen.getByText("Load Node-RED"));
    expect(screen.getByTitle("Node-RED — Cabin")).toBeTruthy();
  });
});

// Found 2026-08-11 (user report, comparing the real product against
// impressive.llc's marketing site): the site showed a polished See/Think/Act
// water-pressure alert card with no real equivalent in the app -- Rules &
// Alerts was just a Node-RED link + a sidebar list, and that sidebar list
// itself already claimed things (active:true, "Alert + email") that the
// backend never actually did. This covers the real fix: AutomationAlertCard
// (backed by AutomationRuleService's now-real AUTOMATION_ALERT events) and
// the corrected BuiltinRules copy.
describe("humanizeRuleId", () => {
  it("turns a SCREAMING_SNAKE_CASE rule id into Title Case words", () => {
    expect(humanizeRuleId("WATER_PRESSURE_LOW")).toBe("Water Pressure Low");
    expect(humanizeRuleId("FREEZE_RISK")).toBe("Freeze Risk");
  });

  it("falls back to a generic label rather than crashing on a missing ruleId", () => {
    expect(humanizeRuleId(undefined)).toBe("Alert");
    expect(humanizeRuleId(null)).toBe("Alert");
  });

  // 2026-08-21: WorkflowRuleService.publishNotification() sets
  // ruleId="WORKFLOW_"+workflowId, and a generated workflowId (e.g.
  // "wf-leak-shutoff-1729123456789") has no underscores of its own to
  // Title Case sensibly -- the naive split would render something like
  // "Workflow Wf-leak-shutoff-1729123456789". Special-cased instead.
  it("shows a short, honest category for a workflow-engine-sourced ruleId instead of humanizing its generated id", () => {
    expect(humanizeRuleId("WORKFLOW_wf-leak-shutoff-1729123456789")).toBe("Workflow");
    expect(humanizeRuleId("WORKFLOW_UNCONFIRMED_a1b2c3")).toBe("Workflow Unconfirmed");
  });
});

describe("automationAlertSteps", () => {
  it("labels the Think step as unexplained without fabricating a delivery receipt", () => {
    const steps = automationAlertSteps({
      severity: "CRITICAL",
      payload: { ruleId: "WATER_PRESSURE_LOW", act: "Alert Nate" },
    });
    expect(steps.map(s => s.label)).toEqual(["SEE", "THINK", "ACT"]);
    expect(steps[1].headline).toBe("No routine explains it");
    expect(steps[2]).toMatchObject({
      headline: "Alert Nate",
      detail: "CRITICAL event published; delivery depends on the configured channel",
    });
  });

  it("labels Think/Act differently for a WARN alert -- an ordinary explanation, no push", () => {
    const steps = automationAlertSteps({
      severity: "WARN",
      payload: { ruleId: "WATER_PRESSURE_LOW", act: "Logged, no push" },
    });
    expect(steps[1].headline).toBe("An ordinary explanation exists");
    expect(steps[2].detail).toBe("Logged, no push");
  });
});

describe("current active alert projection", () => {
  // StatusChecksCard's collapse state persists to localStorage
  // (collapsed.statusChecks) -- both this block and the automation-alerts
  // block below share that key now that they're one merged component, so
  // a collapse-toggle test here would otherwise leak into and break the
  // other block's tests. Found via a real cross-block failure, not
  // precautionary.
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

  it("uses backend severity directly instead of a browser duration timer", () => {
    expect(alertLevelFor([])).toBeNull();
    expect(alertLevelFor([{ severity: "WARN" }])).toBe("warn");
    expect(alertLevelFor([{ severity: "WARN" }, { severity: "CRITICAL" }])).toBe("critical");
    expect(deriveNavAlertLevels([{ severity: "CRITICAL" }])).toEqual({
      DEVICE_MANAGER: "critical", MONITORING: "critical", RULES_ENGINE: "critical",
    });
  });

  // 2026-09-19 (user report): tab dots stayed lit with nothing to review. Live
  // data was 10 WARN device alerts, all 10 IGNORED, 7 of them for "home" while
  // viewing cabin -- the banner and Status Checks list said "nothing needs
  // attention" and the rail read the raw list anyway.
  describe("nav tab dots follow the same list as the banner and Status Checks", () => {
    const warn = (id, location = "cabin") => ({
      alertId: `device:${id}:missed-checkin`, sourceDeviceId: id, location,
      severity: "WARN", condition: "MISSED_CHECKIN", title: `${id} missed its check-in window`,
      evidenceAt: "2026-09-18T05:22:00Z",
    });
    const noLevel = { DEVICE_MANAGER: null, MONITORING: null, RULES_ENGINE: null };

    it("shows no dots once every alert has been ignored", () => {
      const alerts = [warn("a"), warn("b"), warn("c")];
      const acks = alerts.map(a => ({ alertKey: a.alertId, mode: "IGNORED" }));
      expect(navAlertLevelsFor(alerts, "cabin", [], acks)).toEqual(noLevel);
    });

    it("shows no dots for alerts that belong to a location that isn't selected", () => {
      expect(navAlertLevelsFor([warn("nas", "home"), warn("tv", "home")], "cabin", [])).toEqual(noLevel);
    });

    it("still shows a dot for an alert that hasn't been dealt with", () => {
      const alerts = [warn("a"), warn("b")];
      const acks = [{ alertKey: alerts[0].alertId, mode: "IGNORED" }];
      expect(navAlertLevelsFor(alerts, "cabin", [], acks).RULES_ENGINE).toBe("warn");
    });

    it("counts automation alerts, which the rail never saw before", () => {
      const event = { eventId: "e1", sourceDeviceId: "psi", eventType: "AUTOMATION_ALERT", severity: "CRITICAL",
        timestamp: "2026-09-18T05:22:00Z", payload: { ruleId: "WATER_PRESSURE_LOW", see: "Pressure dropped" } };
      expect(navAlertLevelsFor([], "cabin", [event]).DEVICE_MANAGER).toBe("critical");
    });

    it("agrees with the banner's own level for the same inputs", () => {
      const alerts = [warn("a"), warn("b", "home")];
      const acks = [{ alertKey: alerts[0].alertId, mode: "SNOOZED" }];
      const bannerLevel = alertLevelFor(mergeStatusCheckItems(alerts, "cabin", [], acks));
      expect(navAlertLevelsFor(alerts, "cabin", [], acks).RULES_ENGINE).toBe(bannerLevel);
    });

    it("treats severity case-insensitively", () => {
      expect(alertLevelFor([{ severity: "critical" }])).toBe("critical");
      expect(alertLevelFor([{ severity: "warn" }])).toBe("warn");
    });
  });

  it("shows a current backend condition and removes the old browser enable/reset controls", async () => {
    // This test supplies current conditions through context; keep the two
    // unrelated history/catalog requests pending so they cannot schedule an
    // unasserted state update after the synchronous checks below.
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(
      <AppContext.Provider value={{
        activeLocation: "cabin",
        activeAlertLocations: ["cabin"],
        activeAlerts: [{
          alertId: "device:leak:alarm", location: "cabin", severity: "CRITICAL",
          condition: "DEVICE_ALARM", title: "Basement leak reports an alarm",
          detail: "The device's current runtime state is ALARM.",
        }],
      }}>
        <RulesPanel />
      </AppContext.Provider>
    );

    expect(screen.getByText("Basement leak reports an alarm")).toBeTruthy();
    expect(screen.getByText(/Critical — 1 current condition/)).toBeTruthy();
    expect(screen.queryByText("Enable")).toBeNull();
    expect(screen.queryByText("Reset alerts")).toBeNull();
  });

  // 2026-09-16 (user report): capping the card's width made single-line
  // ellipsis truncation clip real content -- a title attribute is a
  // hover-only affordance, not keyboard- or touch-reachable, so it didn't
  // actually satisfy "I can read the full alert." "See more" is the real,
  // focusable replacement; this only checks the clamp CSS class is
  // removed on expand, since jsdom doesn't render -webkit-line-clamp
  // itself -- the actual text node was always present in the DOM.
  it("See more removes the line-clamp so the full title/detail are reachable, not just hinted at via hover", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const { container } = render(
      <AppContext.Provider value={{
        activeLocation: "cabin",
        activeAlertLocations: ["cabin"],
        activeAlerts: [{
          alertId: "a1", location: "cabin", severity: "WARN",
          condition: "MISSED_CHECKIN", title: "front_door missed its check-in window",
          detail: "No report arrived during the full grace window.",
        }],
      }}>
        <RulesPanel />
      </AppContext.Provider>
    );

    expect(container.querySelector(".active-condition-clamp")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "See more" }));
    expect(container.querySelector(".active-condition-clamp")).toBeNull();
    expect(screen.getByRole("button", { name: "See less" })).toBeTruthy();
  });

  // The See -> Think -> Act northstar's "Act" step: a real path to the
  // device that's actually causing the condition, not just more text.
  // 2026-09-18 (user directive): Open device moved out of the collapsed
  // row -- a person must go through See more (the real See/Think/Act
  // detail) before the further, deliberate choice to leave the alert and
  // drill into device config, rather than having a device-scoped action
  // sitting right next to an alert-scoped one at the collapsed level.
  it("Open device is not offered until the alert is expanded via See more", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(
      <AppContext.Provider value={{
        activeLocation: "cabin",
        activeAlertLocations: ["cabin"],
        activeAlerts: [{
          alertId: "a1", sourceDeviceId: "leak_mech_room", location: "cabin", severity: "WARN",
          condition: "MISSED_CHECKIN", title: "Mech Room Leak missed its check-in window",
          detail: "No report arrived during the full grace window.",
        }],
      }}>
        <RulesPanel />
      </AppContext.Provider>
    );

    expect(screen.queryByRole("button", { name: /open device/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "See more" }));
    expect(screen.getByRole("button", { name: /open device/i })).toBeTruthy();
  });

  it("Open device sends the alert's real sourceDeviceId to Device Manager instead of leaving the person to re-find it", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const setActivePanel = vi.fn();
    const setPendingDeviceFocus = vi.fn();
    render(
      <AppContext.Provider value={{
        activeLocation: "cabin",
        activeAlertLocations: ["cabin"],
        activeAlerts: [{
          alertId: "a1", sourceDeviceId: "leak_mech_room", location: "cabin", severity: "WARN",
          condition: "MISSED_CHECKIN", title: "Mech Room Leak missed its check-in window",
          detail: "No report arrived during the full grace window.",
        }],
        setActivePanel, setPendingDeviceFocus,
      }}>
        <RulesPanel />
      </AppContext.Provider>
    );

    fireEvent.click(screen.getByRole("button", { name: "See more" }));
    fireEvent.click(screen.getByRole("button", { name: /open device/i }));
    expect(setPendingDeviceFocus).toHaveBeenCalledWith("leak_mech_room");
    expect(setActivePanel).toHaveBeenCalledWith("DEVICE_MANAGER");
  });

  it("doesn't offer Open device when an alert has no sourceDeviceId, even expanded", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(
      <AppContext.Provider value={{
        activeLocation: "cabin",
        activeAlertLocations: ["cabin"],
        activeAlerts: [{
          alertId: "a1", location: "cabin", severity: "WARN",
          condition: "MISSED_CHECKIN", title: "front_door missed its check-in window",
          detail: "No report arrived during the full grace window.",
        }],
      }}>
        <RulesPanel />
      </AppContext.Provider>
    );

    fireEvent.click(screen.getByRole("button", { name: "See more" }));
    expect(screen.queryByRole("button", { name: /open device/i })).toBeNull();
  });

  it("won't let a CRITICAL current condition be collapsed out of view", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(
      <AppContext.Provider value={{
        activeLocation: "cabin",
        activeAlertLocations: ["cabin"],
        activeAlerts: [{
          alertId: "device:leak:alarm", location: "cabin", severity: "CRITICAL",
          condition: "DEVICE_ALARM", title: "Basement leak reports an alarm",
          detail: "The device's current runtime state is ALARM.",
        }],
      }}>
        <RulesPanel />
      </AppContext.Provider>
    );

    const caret = screen.getByLabelText(/critical condition is active and can't be collapsed/i);
    expect(caret.disabled).toBe(true);
    fireEvent.click(caret); // no-op: still can't collapse
    expect(screen.getByText("Basement leak reports an alarm")).toBeTruthy();
  });

  it("lets a WARN-only current condition collapse normally via its caret", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(
      <AppContext.Provider value={{
        activeLocation: "cabin",
        activeAlertLocations: ["cabin"],
        activeAlerts: [{
          alertId: "device:missed", location: "cabin", severity: "WARN",
          condition: "MISSED_CHECKIN", title: "front_door missed its check-in window",
          detail: "No report arrived during the grace window.",
        }],
      }}>
        <RulesPanel />
      </AppContext.Provider>
    );

    const caret = screen.getByLabelText(/^collapse status checks$/i);
    expect(caret.disabled).toBe(false);
    fireEvent.click(caret);
    expect(screen.queryByText("front_door missed its check-in window")).toBeNull();
  });

  it("renders rule status from the backend catalog with honest ownership", async () => {
    vi.stubGlobal("fetch", vi.fn((url) => Promise.resolve({
      ok: true,
      json: async () => url.includes("/api/alerts/rules") ? [{
        ruleId: "FREEZE_RISK", name: "Freeze Risk", trigger: "Temperature < 38.0°F",
        action: "Publishes a CRITICAL AUTOMATION_ALERT", severity: "CRITICAL",
        enabled: true, owner: "CABIN_BACKEND", configurationMode: "DEPLOY_TIME", editable: false,
      }] : [],
    })));
    render(
      <AppContext.Provider value={{ activeLocation: "cabin" }}>
        <RulesPanel />
      </AppContext.Provider>
    );

    expect(await screen.findByText("Freeze Risk")).toBeTruthy();
    // Each fact is its own layer-3 chip now (was one joined string).
    for (const chip of ["CABIN_BACKEND", "deploy time", "read only"]) {
      expect(screen.getAllByText(chip).length).toBeGreaterThan(0);
    }
  });
});

// 2026-09-18 (user report, annotated screenshot): the banner showed a
// count with no way to act on it, and counted device alerts only while
// the merged Status Checks box below counted device+automation -- two
// different numbers for what looked like the same thing. Covers both
// fixes directly: the banner is a real, clickable button now, and its
// count matches mergeStatusCheckItems' real total instead of just
// activeAlerts.length.
describe("AlertControls", () => {
  afterEach(cleanup);

  it("counts device AND automation alerts together, not just device ones", () => {
    render(
      <AppContext.Provider value={{
        activeLocation: "cabin",
        activeAlertLocations: ["cabin"],
        activeAlerts: [{ alertId: "a1", location: "cabin", severity: "WARN", condition: "MISSED_CHECKIN", title: "x", detail: "y" }],
        automationAlerts: [{ eventId: "e1", severity: "WARN", timestamp: new Date().toISOString(), payload: { ruleId: "FREEZE_RISK", see: "z" } }],
        automationAlertsLoading: false,
      }}>
        <AlertControls panelId="RULES_ENGINE" />
      </AppContext.Provider>
    );

    // 1 device + 1 automation = 2, not 1 -- the exact drift this fixes.
    expect(screen.getByText(/Attention — 2 current conditions/)).toBeTruthy();
  });

  it("clicking the banner navigates to Rules & Alerts", () => {
    const setActivePanel = vi.fn();
    render(
      <AppContext.Provider value={{
        activeLocation: "cabin",
        activeAlertLocations: ["cabin"],
        activeAlerts: [{ alertId: "a1", location: "cabin", severity: "WARN", condition: "MISSED_CHECKIN", title: "x", detail: "y" }],
        automationAlerts: [],
        automationAlertsLoading: false,
        setActivePanel,
      }}>
        <AlertControls panelId="DEVICE_MANAGER" />
      </AppContext.Provider>
    );

    fireEvent.click(screen.getByRole("button"));
    expect(setActivePanel).toHaveBeenCalledWith("RULES_ENGINE");
  });

  it("stays a plain, non-interactive banner when the location genuinely hasn't resolved yet", () => {
    render(
      <AppContext.Provider value={{
        activeLocation: "cabin", activeAlertLocations: [], activeAlerts: [],
        automationAlerts: [], automationAlertsLoading: true,
      }}>
        <AlertControls panelId="RULES_ENGINE" />
      </AppContext.Provider>
    );

    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getAllByText(/Current alert status unavailable/).length).toBeGreaterThan(0);
  });
});

// 2026-09-18: AutomationAlertCard was merged into StatusChecksCard (same
// box as device-condition alerts, see that component's own comment) --
// these scenarios still apply, just against the merged card's compact-row
// layout. Automation-sourced rows now start collapsed like every other
// row; See/Think/Act content (and tags) only render once expanded, so
// tests that need that content click "See more" first instead of finding
// it always-visible.
describe("StatusChecksCard — automation alerts (via RulesPanel)", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

  // 2026-09-18: useAutomationAlerts moved from RulesPanel's subtree up to
  // root App() (see its own comment -- the fetch is now shared with
  // AlertControls' nav banner, one source of truth for the total instead
  // of two independently-drifting ones). StatusChecksCard reads it from
  // context now, so these tests supply automationAlerts/
  // automationAlertsLoading directly instead of mocking the fetch that
  // used to happen inside this subtree. WorkflowRulesCard/
  // OptimizationOpportunitiesCard/BuiltinRules (RulesPanel's other
  // children) still fetch their own data on mount -- stub fetch with a
  // permanently-pending promise so those calls don't hit real network or
  // throw, same as "current active alert projection"'s own tests do.
  //
  // activeAlertLocations defaults to whichever locations activeLocation
  // implies -- StatusChecksCard deliberately won't claim "no status
  // checks" while the device-alert side hasn't confirmed a location's
  // status yet (same honesty rule as before), so a test asserting the
  // real empty state needs to represent a location that's actually
  // finished loading, not just omit it.
  function renderWith(activeLocation, automationAlerts, extra = {}) {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const loc = activeLocation || "cabin";
    const activeAlertLocations = loc === "both" ? ["cabin", "home"] : [loc];
    return render(
      <AppContext.Provider value={{ activeLocation: loc, activeAlertLocations, automationAlerts, automationAlertsLoading: false, ...extra }}>
        <RulesPanel />
      </AppContext.Provider>
    );
  }

  it("renders the See/Think/Act flow from a real CRITICAL AUTOMATION_ALERT event, matching the marketing scenario", () => {
    renderWith("cabin", [{
      eventId: "e1", sourceDeviceId: "psi_mech_room", eventType: "AUTOMATION_ALERT",
      severity: "CRITICAL", timestamp: new Date().toISOString(),
      payload: {
        ruleId: "WATER_PRESSURE_LOW",
        see: "Pressure dropped below the safe range.",
        think: "The cabin is away, no fixture is expected to be running, and the mechanical room sensor reports 26.0 PSI.",
        act: "Alert Nate",
        tags: ["CABIN - AWAY", "26.0 PSI", "UNEXPECTED USE"],
      },
    }]);

    expect(screen.getByText("Pressure dropped below the safe range.")).toBeTruthy();
    expect(screen.getByText(/mechanical room sensor reports 26.0 PSI/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "See more" }));
    expect(screen.getByText("No routine explains it")).toBeTruthy();
    expect(screen.getAllByText("Alert Nate").length).toBeGreaterThan(0);
  });

  it("won't let a CRITICAL automation alert be collapsed out of view", () => {
    renderWith("cabin", [{
      eventId: "e-crit", sourceDeviceId: "psi_mech_room", eventType: "AUTOMATION_ALERT",
      severity: "CRITICAL", timestamp: new Date().toISOString(),
      payload: {
        ruleId: "WATER_PRESSURE_LOW",
        see: "Pressure dropped below the safe range.",
        think: "The cabin is away and the mechanical room sensor reports 26.0 PSI.",
        act: "Alert Nate", tags: [],
      },
    }]);

    const caret = screen.getByLabelText(/critical condition is active and can't be collapsed/i);
    expect(caret.disabled).toBe(true);
    fireEvent.click(caret); // no-op: still can't collapse
    expect(screen.getByText("Pressure dropped below the safe range.")).toBeTruthy();
  });

  it("shows an honest empty state instead of a stale or fabricated alert when there's nothing to report", () => {
    renderWith("cabin", []);

    expect(screen.getByText(/No status checks need attention/)).toBeTruthy();
  });

  // 2026-08-21: WorkflowRuleService.publishNotification() reuses this
  // card's exact {see,think,act,tags,ruleId} shape for WORKFLOW_ACTION
  // events (docs/ontology.yaml's notify_critical entity) -- covers that a
  // WORKFLOW_ACTION event renders through the same merged-row markup as a
  // plain AUTOMATION_ALERT one, not just the latter.
  it("also surfaces WORKFLOW_ACTION events, not just AUTOMATION_ALERT ones", () => {
    renderWith("cabin", [{
      eventId: "e2", sourceDeviceId: "z2m-leak_mech_room", eventType: "WORKFLOW_ACTION",
      severity: "CRITICAL", timestamp: new Date().toISOString(),
      payload: {
        ruleId: "WORKFLOW_wf-leak-shutoff-1", see: "Water leak detected",
        think: "Human-configured workflow 'Leak shutoff' matched this event",
        act: "Shut off main water valve + Notify", tags: ["WORKFLOW"],
      },
    }]);

    // The row's meta line (title-row sibling <span>) carries the
    // humanized rule category now, replacing the old dedicated
    // .automation-alert-category badge. Date+time lives in its own
    // sibling span (see "shows a dtm for every entry" below), not baked
    // into this one anymore.
    const row = screen.getByText("Water leak detected");
    expect(row.closest(".active-condition-title-row").querySelector("span").textContent).toBe("Workflow");
  });

  // 2026-09-19 (user directive): "show dtm for each entry -- since historic
  // context is the purpose of showing these entries, we need that."
  it("shows a dtm (date+time, not just time-of-day) for every entry", () => {
    const ts = new Date("2026-09-15T15:45:00Z").toISOString();
    renderWith("cabin", [{
      eventId: "e1", sourceDeviceId: "psi_mech_room", eventType: "AUTOMATION_ALERT",
      severity: "WARN", timestamp: ts,
      payload: { ruleId: "WATER_PRESSURE_LOW", see: "Pressure dropped" },
    }]);

    const row = screen.getByText("Pressure dropped");
    const timestampSpan = row.closest(".active-condition-title-row").querySelector(".active-condition-timestamp");
    expect(timestampSpan.textContent).toContain("Sep");
    expect(timestampSpan.textContent).toContain("15");
  });

  // useAutomationAlerts' own real fetch (URL shape, cabin/home/both
  // attempts, the broadened eventTypePrefix list, sort order) is a
  // separate concern from how StatusChecksCard renders whatever it's
  // given -- covered directly against the hook's real behavior instead
  // of through this describe block, which now only supplies pre-fetched
  // data via context. See "useAutomationAlerts" below.

  it("shows a real recent list (more than just the single latest alert)", () => {
    const now = Date.now();
    renderWith("cabin", [
      { eventId: "older", sourceDeviceId: "d1", eventType: "AUTOMATION_ALERT", severity: "WARN",
        timestamp: new Date(now - 60_000).toISOString(), payload: { ruleId: "FREEZE_RISK", see: "Older alert" } },
      { eventId: "newer", sourceDeviceId: "d2", eventType: "AUTOMATION_ALERT", severity: "CRITICAL",
        timestamp: new Date(now).toISOString(), payload: { ruleId: "WATER_PRESSURE_LOW", see: "Newer alert" } },
    ]);

    expect(screen.getByText("Newer alert")).toBeTruthy();
    expect(screen.getByText("Older alert")).toBeTruthy();
  });

});

// 2026-09-19 (user report, annotated screenshot): the same alert appeared as
// separate rows -- one condition is one row, its repeats are history.
describe("mergeStatusCheckItems — one row per condition", () => {
  const deviceAlert = (deviceId, overrides = {}) => ({
    alertId: `device:${deviceId}:missed-checkin`, sourceDeviceId: deviceId, location: "cabin",
    severity: "WARN", condition: "MISSED_CHECKIN", title: "main_water_valve missed its check-in window",
    detail: "No report arrived during the full grace window.", evidenceAt: "2026-09-18T05:22:00Z",
    ...overrides,
  });
  const automationEvent = (eventId, timestamp, sourceDeviceId = "psi_mech_room") => ({
    eventId, sourceDeviceId, eventType: "AUTOMATION_ALERT", severity: "WARN", timestamp,
    payload: { ruleId: "WATER_PRESSURE_LOW", see: "Pressure dropped" },
  });

  it("collapses two device records with the same name/location/condition into one row", () => {
    const items = mergeStatusCheckItems(
      [deviceAlert("z2m-main_water_valve"), deviceAlert("ha-main_water_valve")], "cabin", []);
    expect(items).toHaveLength(1);
    expect(items[0].alertKeys.sort()).toEqual([
      "device:ha-main_water_valve:missed-checkin", "device:z2m-main_water_valve:missed-checkin"]);
  });

  it("shows an identical instant once, not once per duplicate record", () => {
    const [item] = mergeStatusCheckItems(
      [deviceAlert("a"), deviceAlert("b")], "cabin", []);
    expect(item.occurrences).toEqual(["2026-09-18T05:22:00Z"]);
  });

  it("keeps different conditions and different names as separate rows", () => {
    const items = mergeStatusCheckItems([
      deviceAlert("a"),
      deviceAlert("b", { title: "Kidde detector missed its check-in window" }),
      deviceAlert("c", { alertId: "device:c:alarm", condition: "DEVICE_ALARM", severity: "CRITICAL" }),
    ], "cabin", []);
    expect(items).toHaveLength(3);
  });

  it("collapses repeated firings of one automation rule on one device, newest as the representative", () => {
    const items = mergeStatusCheckItems([], "cabin", [
      automationEvent("old", "2026-09-18T01:00:00Z"),
      automationEvent("new", "2026-09-18T03:00:00Z"),
      automationEvent("mid", "2026-09-18T02:00:00Z"),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].raw.eventId).toBe("new");
    expect(items[0].occurrences).toEqual(["2026-09-18T03:00:00Z", "2026-09-18T02:00:00Z", "2026-09-18T01:00:00Z"]);
  });

  it("keeps the same rule firing on two different devices as two rows", () => {
    const items = mergeStatusCheckItems([], "cabin", [
      automationEvent("e1", "2026-09-18T01:00:00Z", "psi_mech_room"),
      automationEvent("e2", "2026-09-18T01:00:00Z", "psi_other_room"),
    ]);
    expect(items).toHaveLength(2);
  });

  it("gives a group a stable id that doesn't change when a newer occurrence arrives", () => {
    const before = mergeStatusCheckItems([], "cabin", [automationEvent("e1", "2026-09-18T01:00:00Z")]);
    const after = mergeStatusCheckItems([], "cabin", [
      automationEvent("e1", "2026-09-18T01:00:00Z"), automationEvent("e2", "2026-09-18T02:00:00Z")]);
    expect(after[0].id).toBe(before[0].id);
  });

  it("acknowledging every member's key removes the whole group", () => {
    const items = mergeStatusCheckItems(
      [deviceAlert("a"), deviceAlert("b")], "cabin", [],
      [{ alertKey: "device:a:missed-checkin", mode: "IGNORED" }, { alertKey: "device:b:missed-checkin", mode: "IGNORED" }]);
    expect(items).toHaveLength(0);
  });
});

describe("StatusChecksCard — duplicates render as one row with history", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

  function renderDuplicates(extra = {}) {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const dup = (deviceId, evidenceAt) => ({
      alertId: `device:${deviceId}:missed-checkin`, sourceDeviceId: deviceId, location: "cabin",
      severity: "WARN", condition: "MISSED_CHECKIN", title: "main_water_valve missed its check-in window",
      detail: "No report arrived.", evidenceAt,
    });
    return render(
      <AppContext.Provider value={{
        activeLocation: "cabin", activeAlertLocations: ["cabin"],
        activeAlerts: [dup("z2m-main_water_valve", "2026-09-18T05:22:00Z"), dup("ha-main_water_valve", "2026-09-18T05:22:00Z")],
        automationAlerts: [
          { eventId: "e1", sourceDeviceId: "psi", eventType: "AUTOMATION_ALERT", severity: "WARN",
            timestamp: "2026-09-18T01:00:00Z", payload: { ruleId: "FREEZE_RISK", see: "Freeze risk" } },
          { eventId: "e2", sourceDeviceId: "psi", eventType: "AUTOMATION_ALERT", severity: "WARN",
            timestamp: "2026-09-18T02:00:00Z", payload: { ruleId: "FREEZE_RISK", see: "Freeze risk" } },
        ],
        ...extra,
      }}>
        <RulesPanel />
      </AppContext.Provider>
    );
  }

  it("shows each alert once, however many records or events sit behind it", () => {
    renderDuplicates();
    expect(screen.getAllByText("main_water_valve missed its check-in window")).toHaveLength(1);
    expect(screen.getAllByText("Freeze risk")).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "See more" })).toHaveLength(2);
  });

  it("expands exactly the row that was clicked, and lists every distinct occurrence under it", () => {
    renderDuplicates();
    const freezeRow = screen.getByText("Freeze risk").closest(".active-condition");
    fireEvent.click(within(freezeRow).getByRole("button", { name: "See more" }));

    expect(screen.getAllByRole("button", { name: "See less" })).toHaveLength(1);
    expect(within(freezeRow).getByText("Seen 2 times")).toBeTruthy();
    expect(within(freezeRow).getAllByRole("listitem")).toHaveLength(2);
  });

  it("doesn't show an occurrence list when there's only one occurrence", () => {
    renderDuplicates();
    const valveRow = screen.getByText("main_water_valve missed its check-in window").closest(".active-condition");
    fireEvent.click(within(valveRow).getByRole("button", { name: "See more" }));
    expect(within(valveRow).queryByText(/Seen \d+ times/)).toBeNull();
  });

  it("Ignore for now acknowledges every record behind the row, so no twin reappears", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const authedFetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    render(
      <AppContext.Provider value={{
        activeLocation: "cabin", activeAlertLocations: ["cabin"],
        activeAlerts: ["a", "b"].map(id => ({
          alertId: `device:${id}:missed-checkin`, sourceDeviceId: id, location: "cabin", severity: "WARN",
          condition: "MISSED_CHECKIN", title: "Twin missed its check-in window", detail: "x",
          evidenceAt: "2026-09-18T05:22:00Z" })),
        alertAcknowledgments: [], refreshAlertAcknowledgments: vi.fn(),
      }}>
        <RulesPanel auth={{ authedFetch }} />
      </AppContext.Provider>
    );
    fireEvent.click(screen.getByRole("button", { name: "See more" }));
    fireEvent.click(screen.getByRole("button", { name: "Ignore for now" }));

    await waitFor(() => {
      const keys = authedFetch.mock.calls
        .filter(([url]) => url.includes("/api/alerts/acknowledgments"))
        .map(([, options]) => JSON.parse(options.body).alertKey);
      expect(keys.sort()).toEqual(["device:a:missed-checkin", "device:b:missed-checkin"]);
    });
  });
});

describe("mergeStatusCheckItems — acknowledgment filtering", () => {
  it("filters out an item whose alertKey has an active acknowledgment", () => {
    const items = mergeStatusCheckItems(
      [{ alertId: "device:leak_mech_room:missed-checkin", location: "cabin", severity: "WARN",
         condition: "MISSED_CHECKIN", title: "x", detail: "y" }],
      "cabin", [],
      [{ alertKey: "device:leak_mech_room:missed-checkin", mode: "IGNORED" }]
    );
    expect(items).toHaveLength(0);
  });

  it("leaves an item alone when its alertKey has no acknowledgment", () => {
    const items = mergeStatusCheckItems(
      [{ alertId: "device:leak_mech_room:missed-checkin", location: "cabin", severity: "WARN",
         condition: "MISSED_CHECKIN", title: "x", detail: "y" }],
      "cabin", [],
      [{ alertKey: "device:some_other_device:missed-checkin", mode: "IGNORED" }]
    );
    expect(items).toHaveLength(1);
  });

  it("derives a stable automation alertKey from ruleId+sourceDeviceId, filterable the same way", () => {
    const items = mergeStatusCheckItems([], "cabin",
      [{ eventId: "e1", sourceDeviceId: "psi_mech_room", severity: "WARN",
         timestamp: new Date().toISOString(), payload: { ruleId: "WATER_PRESSURE_LOW", see: "x" } }],
      [{ alertKey: "automation:WATER_PRESSURE_LOW:psi_mech_room", mode: "IGNORED" }]
    );
    expect(items).toHaveLength(0);
  });
});

// 2026-09-18 (user directive): "give the user the ability to a) ignore for
// now, b) let me know if it happens again in the next hour/day/week/month."
// Rendered through RulesPanel (not StatusChecksCard directly) since the
// actions need auth threaded from its own prop, matching how Open device's
// tests already work.
describe("StatusChecksCard — ignore/snooze actions", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  function renderExpanded(alertOverrides = {}) {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const authedFetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    const refreshAlertAcknowledgments = vi.fn();
    render(
      <AppContext.Provider value={{
        activeLocation: "cabin",
        activeAlertLocations: ["cabin"],
        activeAlerts: [{
          alertId: "device:leak_mech_room:missed-checkin", sourceDeviceId: "leak_mech_room",
          location: "cabin", severity: "WARN", condition: "MISSED_CHECKIN",
          title: "Mech Room Leak missed its check-in window",
          detail: "No report arrived during the full grace window.",
          ...alertOverrides,
        }],
        alertAcknowledgments: [], refreshAlertAcknowledgments,
      }}>
        <RulesPanel auth={{ authedFetch }} />
      </AppContext.Provider>
    );
    fireEvent.click(screen.getByRole("button", { name: "See more" }));
    return { authedFetch, refreshAlertAcknowledgments };
  }

  it("offers Ignore for now and Remind me in only once expanded, not in the collapsed row", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(
      <AppContext.Provider value={{
        activeLocation: "cabin", activeAlertLocations: ["cabin"],
        activeAlerts: [{ alertId: "a1", location: "cabin", severity: "WARN",
          condition: "MISSED_CHECKIN", title: "x", detail: "y" }],
      }}>
        <RulesPanel />
      </AppContext.Provider>
    );

    expect(screen.queryByRole("button", { name: "Ignore for now" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "See more" }));
    expect(screen.getByRole("button", { name: "Ignore for now" })).toBeTruthy();
  });

  // RulesPanel's other children (WorkflowRulesCard, OptimizationOpportunitiesCard,
  // BuiltinRules) also call authedFetch on mount through this same auth prop --
  // find the acknowledgments call specifically rather than assuming call order.
  function findAcknowledgmentCall(authedFetch) {
    return authedFetch.mock.calls.find(([url]) => url.includes("/api/alerts/acknowledgments"));
  }

  it("Ignore for now POSTs mode IGNORED with the alert's real key, then refreshes", async () => {
    const { authedFetch, refreshAlertAcknowledgments } = renderExpanded();

    fireEvent.click(screen.getByRole("button", { name: "Ignore for now" }));

    await waitFor(() => expect(findAcknowledgmentCall(authedFetch)).toBeTruthy());
    const [url, options] = findAcknowledgmentCall(authedFetch);
    expect(url).toContain("/api/alerts/acknowledgments");
    const body = JSON.parse(options.body);
    expect(body).toEqual({ alertKey: "device:leak_mech_room:missed-checkin", mode: "IGNORED", snoozedUntil: null });
    await waitFor(() => expect(refreshAlertAcknowledgments).toHaveBeenCalled());
  });

  it("Remind me in shows the four durations and snoozing POSTs a real future timestamp", async () => {
    const { authedFetch } = renderExpanded();

    fireEvent.click(screen.getByRole("button", { name: /remind me in/i }));
    for (const label of ["1 hour", "1 day", "1 week", "1 month"]) {
      expect(screen.getByRole("button", { name: label })).toBeTruthy();
    }

    const before = Date.now();
    fireEvent.click(screen.getByRole("button", { name: "1 day" }));

    await waitFor(() => expect(findAcknowledgmentCall(authedFetch)).toBeTruthy());
    const body = JSON.parse(findAcknowledgmentCall(authedFetch)[1].body);
    expect(body.mode).toBe("SNOOZED");
    const snoozedUntilMs = new Date(body.snoozedUntil).getTime();
    // Within a generous window of "now + 1 day" -- not asserting exact
    // equality against a second `Date.now()` call, which would be flaky.
    expect(snoozedUntilMs).toBeGreaterThan(before + 23 * 60 * 60 * 1000);
    expect(snoozedUntilMs).toBeLessThan(before + 25 * 60 * 60 * 1000);
  });
});

// W-64: an automation alert links to the workflow / built-in rule behind it,
// not just its device.
describe("StatusChecksCard — Open workflow / Open rule (W-64)", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  function renderAutomation(ruleId) {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const setActivePanel = vi.fn(), setPendingRulesFocus = vi.fn(), setPendingDeviceFocus = vi.fn();
    render(
      <AppContext.Provider value={{
        activeLocation: "cabin", activeAlertLocations: ["cabin"], activeAlerts: [],
        automationAlerts: [{ eventId: "e1", sourceDeviceId: "z2m-leak", eventType: "WORKFLOW_ACTION", severity: "CRITICAL",
          timestamp: "2026-10-12T10:00:00Z", payload: { ruleId, see: "Water leak detected", think: "matched" } }],
        automationAlertsLoading: false, alertAcknowledgments: [],
        setActivePanel, setPendingRulesFocus, setPendingDeviceFocus,
      }}>
        <RulesPanel />
      </AppContext.Provider>
    );
    fireEvent.click(screen.getByRole("button", { name: "See more" }));
    return { setActivePanel, setPendingRulesFocus };
  }

  it("Open workflow hands the workflow id to the Rules panel", () => {
    const { setActivePanel, setPendingRulesFocus } = renderAutomation("WORKFLOW_wf-leak-1");

    fireEvent.click(screen.getByRole("button", { name: /open workflow/i }));

    expect(setPendingRulesFocus).toHaveBeenCalledWith({ kind: "workflow", id: "wf-leak-1" });
    expect(setActivePanel).toHaveBeenCalledWith("RULES_ENGINE");
  });

  it("a built-in rule alert says Open rule", () => {
    const { setPendingRulesFocus } = renderAutomation("FREEZE_RISK");

    fireEvent.click(screen.getByRole("button", { name: /open rule/i }));

    expect(setPendingRulesFocus).toHaveBeenCalledWith({ kind: "rule", id: "FREEZE_RISK" });
  });

  it("a failed command confirmation has a device link but no workflow link", () => {
    renderAutomation("WORKFLOW_UNCONFIRMED_exec-1");

    expect(screen.getByRole("button", { name: /open device/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /open workflow/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /open rule/i })).toBeNull();
  });
});

describe("rules focus lands on the matching row (W-64)", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("opens the focused workflow's history and clears the request", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => [] }));
    const setPendingRulesFocus = vi.fn();
    const workflows = [
      { workflowId: "wf-a", name: "Other workflow", location: "cabin", enabled: true, actions: [] },
      { workflowId: "wf-leak-1", name: "Leak response", location: "cabin", enabled: true, actions: [] },
    ];
    render(
      <AppContext.Provider value={{ pendingRulesFocus: { kind: "workflow", id: "wf-leak-1" }, setPendingRulesFocus }}>
        <WorkflowRulesCard workflows={workflows} auth={{ signedIn: false }} />
      </AppContext.Provider>
    );

    await waitFor(() => expect(setPendingRulesFocus).toHaveBeenCalledWith(null));
    expect(screen.getAllByRole("button", { name: "Hide history" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "History" })).toHaveLength(1);
  });

  it("highlights the focused built-in rule once the catalog has loaded", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => [] }));
    const authedFetch = vi.fn((url) => Promise.resolve({
      ok: true,
      json: async () => url.includes("/api/alerts/rules")
        ? [{ ruleId: "FREEZE_RISK", name: "Freeze Risk", enabled: true, trigger: "t", action: "a", owner: "CABIN_BACKEND", configurationMode: "DEPLOY_TIME" },
           { ruleId: "SAFETY_ALARM", name: "Safety Alarm", enabled: true, trigger: "t", action: "a", owner: "CABIN_BACKEND", configurationMode: "CODE" }]
        : [],
    }));
    const setPendingRulesFocus = vi.fn();
    render(
      <AppContext.Provider value={{ activeLocation: "cabin", activeAlertLocations: [], activeAlerts: [], alertAcknowledgments: [],
        pendingRulesFocus: { kind: "rule", id: "FREEZE_RISK" }, setPendingRulesFocus }}>
        <RulesPanel auth={{ authedFetch }} />
      </AppContext.Provider>
    );

    await waitFor(() => expect(setPendingRulesFocus).toHaveBeenCalledWith(null));
    expect(screen.getByText("Freeze Risk").closest(".rule-row").className).toContain("rule-row-focused");
    expect(screen.getByText("Safety Alarm").closest(".rule-row").className).not.toContain("rule-row-focused");
  });

  const oneWorkflow = [{ workflowId: "wf-a", name: "A", location: "cabin", enabled: true, actions: [] }];
  function renderWorkflowFocus(workflowsLoaded, id = "gone") {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => [] }));
    const setPendingRulesFocus = vi.fn();
    render(
      <AppContext.Provider value={{ pendingRulesFocus: { kind: "workflow", id }, setPendingRulesFocus, workflowsLoaded }}>
        <WorkflowRulesCard workflows={oneWorkflow} auth={{ signedIn: false }} />
      </AppContext.Provider>
    );
    return setPendingRulesFocus;
  }

  it("says so and clears the request when the workflow is gone", async () => {
    const setPendingRulesFocus = renderWorkflowFocus(true);

    expect(await screen.findByText(/that workflow isn't in this list/i)).toBeTruthy();
    expect(setPendingRulesFocus).toHaveBeenCalledWith(null);
    expect(screen.queryByRole("button", { name: "Hide history" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/that workflow isn't in this list/i)).toBeNull();
  });

  it("keeps the request while the workflow list is still loading", async () => {
    const setPendingRulesFocus = renderWorkflowFocus(false);

    await screen.findByText("A");
    expect(setPendingRulesFocus).not.toHaveBeenCalled();
    expect(screen.queryByText(/that workflow isn't in this list/i)).toBeNull();
  });

  it("opens a collapsed list to reach the workflow", async () => {
    localStorage.setItem("collapsed.workflowList", JSON.stringify({ main: true }));
    const setPendingRulesFocus = renderWorkflowFocus(true, "wf-a");

    expect(await screen.findByRole("button", { name: "Hide history" })).toBeTruthy();
    expect(setPendingRulesFocus).toHaveBeenCalledWith(null);
    localStorage.clear();
  });

  it.each([
    ["is not in the catalog", { ok: true, json: async () => [] }, /that rule isn't in this location's backend rules/i],
    ["cannot be loaded", { ok: false, status: 503, json: async () => ({}) }, /the rule catalog could not be loaded/i],
  ])("says so and clears the request when a built-in rule %s", async (_, response, message) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => [] }));
    const authedFetch = vi.fn((url) => Promise.resolve(
      url.includes("/api/alerts/rules") ? response : { ok: true, json: async () => [] }));
    const setPendingRulesFocus = vi.fn();
    render(
      <AppContext.Provider value={{ activeLocation: "cabin", activeAlertLocations: [], activeAlerts: [], alertAcknowledgments: [],
        pendingRulesFocus: { kind: "rule", id: "GONE" }, setPendingRulesFocus }}>
        <RulesPanel auth={{ authedFetch }} />
      </AppContext.Provider>
    );

    expect(await screen.findByText(message)).toBeTruthy();
    expect(setPendingRulesFocus).toHaveBeenCalledWith(null);
  });
});

// 2026-09-19 (user directive): "for each alert, only one expansion path
// (drill-down path) can be open in the box" -- and clicking elsewhere in
// the UI while one is open retracts it back to the plain list rather than
// leaving a stale expanded row once attention has moved elsewhere.
describe("StatusChecksCard — single-open drill-down", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  function renderTwoAlerts() {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    return render(
      <AppContext.Provider value={{
        activeLocation: "cabin", activeAlertLocations: ["cabin"],
        activeAlerts: [
          { alertId: "a1", location: "cabin", severity: "WARN", condition: "MISSED_CHECKIN",
            title: "First alert", detail: "First detail" },
          { alertId: "a2", location: "cabin", severity: "WARN", condition: "MISSED_CHECKIN",
            title: "Second alert", detail: "Second detail" },
        ],
      }}>
        <RulesPanel />
      </AppContext.Provider>
    );
  }

  it("opening a second entry's See more closes whichever one was already open", () => {
    renderTwoAlerts();

    fireEvent.click(screen.getAllByRole("button", { name: "See more" })[0]);
    expect(screen.getAllByRole("button", { name: "See less" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "See more" })).toHaveLength(1);

    // The one remaining "See more" belongs to the second entry -- opening
    // it must close the first entry's drill-down, never leave both open.
    fireEvent.click(screen.getAllByRole("button", { name: "See more" })[0]);
    expect(screen.getAllByRole("button", { name: "See less" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "See more" })).toHaveLength(1);
  });

  it("clicking outside the box collapses whichever drill-down is open", () => {
    renderTwoAlerts();

    fireEvent.click(screen.getAllByRole("button", { name: "See more" })[0]);
    expect(screen.getByRole("button", { name: "See less" })).toBeTruthy();

    fireEvent.mouseDown(document.body);

    expect(screen.queryByRole("button", { name: "See less" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "See more" })).toHaveLength(2);
  });

  it("a click inside the box (on the other entry's collapsed row) does not count as outside", () => {
    renderTwoAlerts();

    fireEvent.click(screen.getAllByRole("button", { name: "See more" })[0]);
    fireEvent.mouseDown(screen.getByText("Second alert"));

    // Still expanded -- a click on unrelated content inside the same box
    // isn't "elsewhere in the UI".
    expect(screen.getByRole("button", { name: "See less" })).toBeTruthy();
  });
});

// 2026-09-18: useAutomationAlerts moved to root App() (see its own
// comment) so AlertControls and StatusChecksCard share one fetch/one
// total instead of two independently-drifting ones. Tested directly
// against a tiny host component rather than indirectly through a large
// consumer, matching this file's own stated preference for testing
// extracted logic directly.
describe("useAutomationAlerts", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  function Host({ activeLocation, authedFetch }) {
    const { alerts, loading } = useAutomationAlerts(activeLocation, authedFetch);
    if (loading) return <p>loading</p>;
    return <ul>{alerts.map(a => <li key={a.eventId}>{a.payload.see}</li>)}</ul>;
  }

  it("uses the Cabin collector when Home is an undeployed placeholder", async () => {
    const fetchMock = vi.fn((url) => Promise.resolve({
      ok: true,
      json: async () => url.startsWith("http://home-hub:8080")
        ? [{ eventId: "home1", sourceDeviceId: "d3", eventType: "WORKFLOW_ACTION", severity: "WARN",
              timestamp: new Date().toISOString(), payload: { ruleId: "WORKFLOW_wf-home-1", see: "Home alert" } }]
        : [{ eventId: "cabin1", sourceDeviceId: "d4", eventType: "AUTOMATION_ALERT", severity: "WARN",
              timestamp: new Date().toISOString(), payload: { ruleId: "FREEZE_RISK", see: "Cabin alert" } }],
    }));

    render(<Host activeLocation="both" authedFetch={fetchMock} />);

    expect(await screen.findByText("Cabin alert")).toBeTruthy();
    expect(screen.queryByText("Home alert")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("filters Home collector fallback events without filtering Both", async () => {
    const fetchMock = vi.fn(async url => ({ ok: true, json: async () => [{ eventId: "e", payload: {
      see: url.endsWith("?location=home") ? "Home only" : "All locations",
    } }] }));
    const { rerender } = render(<Host activeLocation="home" authedFetch={fetchMock} />);
    expect(await screen.findByText("Home only")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith("http://cabin-hub:8090/api/events/status-checks?location=home");
    rerender(<Host activeLocation="both" authedFetch={fetchMock} />);
    expect(await screen.findByText("All locations")).toBeTruthy();
    expect(fetchMock).toHaveBeenLastCalledWith("http://cabin-hub:8090/api/events/status-checks");
  });

  it("filters Home when both configured physical locations share the same backend", () => {
    const apiBase = "https://api.unicornpingpong.com";
    const locations = { cabin: { id: "cabin", apiBase }, home: { id: "home", apiBase: apiBase + "/" } };
    expect(statusCheckEventsPath("home", locations)).toBe("/api/events/status-checks?location=home");
    expect(statusCheckEventsPath("both", locations)).toBe("/api/events/status-checks");
    expect(statusCheckApiBases("both", locations)).toEqual([apiBase]);
  });

  it("handles missing API bases without throwing or producing undefined URLs", () => {
    expect(statusCheckApiBases("both", {})).toEqual([]);
    expect(statusCheckApiBases("home", { cabin: { apiBase: "https://cabin.example" }, home: {} })).toEqual(["https://cabin.example"]);
    expect(statusCheckEventsPath("home", {})).toBe("/api/events/status-checks?location=home");
  });

  it("rejects a repeated full legacy page instead of looping when offsets are ignored", async () => {
    const page = Array.from({ length: 200 }, (_, i) => ({ eventId: `e-${i}`, severity: "WARN" }));
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => page })
      .mockResolvedValueOnce({ ok: false, status: 404 });
    await expect(fetchStatusCheckEvents(fetcher, "http://cabin-hub:8090", "cabin")).rejects.toThrow("pagination did not advance");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("does not add a location filter for a deployed Home endpoint or Cabin", () => {
    const locations = { home: { id: "home", apiBase: "https://home.example.test" } };
    expect(statusCheckEventsPath("home", locations)).toBe("/api/events/status-checks");
    expect(statusCheckEventsPath("both", locations)).toBe("/api/events/status-checks");
    expect(statusCheckEventsPath("cabin", locations)).toBe("/api/events/status-checks");
  });

  it("reads every legacy page on 404 and keeps older critical alerts beyond 200 records", async () => {
    const page = Array.from({ length: 200 }, (_, i) => ({ eventId: `warn-${i}`, sourceDeviceId: "d",
      severity: "WARN", payload: { ruleId: "R", see: `Warning ${i}` } }));
    const critical = { eventId: "critical-old", sourceDeviceId: "d", severity: "CRITICAL",
      payload: { ruleId: "R", see: "Older critical" } };
    const fetcher = vi.fn(async url => {
      if (new URL(url).pathname.endsWith("/status-checks")) return { ok: false, status: 404 };
      return { ok: true, json: async () => new URL(url).searchParams.get("offset") === "0" ? page : [critical] };
    });
    const rows = await fetchStatusCheckEvents(fetcher, "https://home.example.test", "home");
    expect(rows).toHaveLength(201);
    expect(mergeStatusCheckItems([], "both", rows)[0].severity).toBe("CRITICAL");
    const urls = fetcher.mock.calls.map(([url]) => new URL(url));
    expect(urls.every(url => url.origin === "https://home.example.test")).toBe(true);
    expect(urls[0].searchParams.get("location")).toBe("home");
    expect(urls.slice(1).map(url => url.searchParams.get("offset"))).toEqual(["0", "200"]);
    urls.slice(1).forEach(url => {
      expect(url.searchParams.get("limit")).toBe("200");
      expect(url.searchParams.get("window")).toBe("24h");
      expect(url.searchParams.get("eventTypePrefix")).toBe("AUTOMATION_ALERT,WORKFLOW_ACTION,WORKFLOW_UNCONFIRMED,STORAGE_");
      // Mixed-version Home is deliberately broader: old location filtering truncates.
      expect(url.searchParams.has("location")).toBe(false);
    });
  });

  it.each([401, 403, 500])("does not fall back on HTTP %s", async status => {
    const fetcher = vi.fn().mockResolvedValue({ ok: false, status });
    await expect(fetchStatusCheckEvents(fetcher, "http://cabin-hub:8090", "cabin")).rejects.toThrow(`HTTP ${status}`);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("rejects incomplete fallback pages rather than replacing cached critical alerts", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce({ ok: true, json: async () => Array.from({ length: 200 }, (_, i) => ({ eventId: `${i}` })) })
      .mockResolvedValueOnce({ ok: false, status: 500 });
    await expect(fetchStatusCheckEvents(fetcher, "http://cabin-hub:8090", "cabin")).rejects.toThrow("HTTP 500");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("preserves endpoint ownership on legacy hook results", async () => {
    const fetcher = vi.fn(async url => url.includes("/status-checks")
      ? { ok: false, status: 404 }
      : { ok: true, json: async () => [{ eventId: "e", severity: "CRITICAL", payload: { see: "Legacy critical" } }] });
    function OwnerHost() {
      const { alerts } = useAutomationAlerts("home", fetcher);
      return <output>{alerts.map(alert => `${alert.payload.see}|${alert.ownerApiBase}`).join(",")}</output>;
    }
    render(<OwnerHost />);
    expect(await screen.findByText("Legacy critical|http://cabin-hub:8090")).toBeTruthy();
  });

  it("requests the uncapped status-check route", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => [] });

    render(<Host activeLocation="cabin" authedFetch={fetchMock} />);

    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) =>
      url.endsWith("/api/events/status-checks"))).toBe(true));
  });

  // W-11: the disk monitor's STORAGE_THRESHOLD events must reach this list, or a filling disk is silent again.
  it("does not fetch legacy pages when the new route succeeds", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => [] });

    render(<Host activeLocation="cabin" authedFetch={fetchMock} />);

    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) =>
      url.endsWith("/api/events/status-checks") && !url.includes("limit="))).toBe(true));
  });

  it("renders a storage warning from its see/think payload with a readable rule name", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true, json: async () => [{ eventId: "s1", sourceDeviceId: "storage-storage-hdd", eventType: "STORAGE_THRESHOLD",
        severity: "CRITICAL", timestamp: new Date().toISOString(),
        payload: { ruleId: "STORAGE_THRESHOLD", see: "storage-hdd is 94% full (57 GB free of 916 GB)", think: "Crossed the 90% critical line", act: "Prune old nightly backups first" } }],
    });

    render(<Host activeLocation="cabin" authedFetch={fetchMock} />);

    expect(await screen.findByText("storage-hdd is 94% full (57 GB free of 916 GB)")).toBeTruthy();
  });
});

// Covers the 2026-08-08 request: drop the vestigial "Family" wording from
// this panel (it configures the whole instance, not just family
// settings), and make the Google Account / Platform / Remote Access
// cards reflect real, dynamic state instead of hardcoded JSX text. See
// isLocationDeployed's sibling entity instance_template_config in
// docs/ontology.yaml for the backend side of this.
describe("FamilyConfigPanel", () => {
  afterEach(cleanup);

  function renderPanel({ auth, config = {} } = {}) {
    return render(
      <AppContext.Provider value={{ config, locationCfg: LOCATIONS_CABIN }}>
        <FamilyConfigPanel auth={auth} />
      </AppContext.Provider>
    );
  }
  const LOCATIONS_CABIN = { haUrl: "http://cabin-hub:8123" };

  it("no longer says Family anywhere in the header", () => {
    renderPanel();
    expect(screen.getByText("Configuration")).toBeTruthy();
    expect(screen.queryByText(/Family Config/i)).toBeFalsy();
  });

  it("shows the signed-in Google account and a switch-account control", () => {
    const signIn = () => {};
    renderPanel({ auth: { userEmail: "nate@example.com", signIn } });
    expect(screen.getByText(/Signed in as nate@example.com/)).toBeTruthy();
    expect(screen.getByText("Switch Google Account")).toBeTruthy();
  });

  it("offers a sign-in control when no Google account is signed in", () => {
    renderPanel({ auth: { userEmail: null, signIn: () => {} } });
    expect(screen.getByText(/Not signed in/)).toBeTruthy();
    expect(screen.getByText("Sign in with Google")).toBeTruthy();
  });

  const remoteCard = () => screen.getByText("Remote Access").closest(".config-card");

  it("displays the configured platform from real backend config", () => {
    renderPanel({ config: { platformName: "Test Platform", platform: "A test VM", remoteAccess: "Tailscale,WireGuard" } });
    expect(screen.getByText("A test VM")).toBeTruthy();
    expect(screen.getByText("Test Platform")).toBeTruthy();
  });

  it("lists each configured way in as a chip, with a one-line note for the ones it knows", () => {
    renderPanel({ config: { remoteAccess: "Tailscale,SSH via Tailscale,Cloudflare Tunnel,WireGuard" } });
    const card = within(remoteCard());
    for (const chip of ["Tailscale", "SSH via Tailscale", "Cloudflare Tunnel", "WireGuard"]) {
      expect(card.getAllByText(chip).some(el => el.className === "meta-chip")).toBe(true);
    }
    expect(card.getByText(/Private network for the app, SSH and admin tools/)).toBeTruthy();
    expect(card.getByText(/Shell access over the private network/)).toBeTruthy();
    expect(card.getByText(/Public HTTPS address for chosen pages/)).toBeTruthy();
    // WireGuard is shown but has no note (not a path this app documents).
    expect(remoteCard().querySelectorAll(".remote-access-notes li")).toHaveLength(3);
  });

  it("defaults remote access to Tailscale when config hasn't loaded yet", () => {
    renderPanel({ config: {} });
    expect(within(remoteCard()).getAllByText("Tailscale").some(el => el.className === "meta-chip")).toBe(true);
  });

  // Reported 2026-09-20: the card showed a bare command with no explanation of
  // what a clone needs, what to change in it, or how to run it.
  it("explains how to connect a new clone: what it needs, what to change, how to run it", () => {
    renderPanel({ config: {} });
    const clone = remoteCard().querySelector("details.remote-access-clone");
    expect(clone).toBeTruthy();
    expect(within(clone).getByText("Connect a new clone")).toBeTruthy();
    const text = clone.textContent;
    // needs
    expect(text).toMatch(/Tailscale account/);
    expect(text).toMatch(/LAN subnet/);
    expect(text).toMatch(/two sites can't both advertise 192\.168\.1\.0\/24/);
    // the command, with the parts to change as placeholders rather than one site's real values
    const command = clone.querySelector("code.code-block").textContent;
    expect(command).toContain("tailscale up --ssh --accept-routes");
    expect(command).toContain("--hostname=<site>-hub");
    expect(command).toContain("--advertise-routes=<subnet>/24");
    expect(command).not.toContain("home-hub");
    expect(command.split("\n").length).toBe(4);   // install line + three-line command, not collapsed onto one line
    // what to change, and what to do after
    expect(text).toMatch(/the clone's own name/);
    expect(text).toMatch(/approve the advertised route/);
    expect(text).toMatch(/CABIN_INSTANCE_REMOTE_ACCESS/);
  });

  it("is collapsed until asked for, so the card stays short on a phone", () => {
    renderPanel({ config: {} });
    expect(remoteCard().querySelector("details.remote-access-clone").hasAttribute("open")).toBe(false);
  });

  it("shows one Platform card, wide, instead of a Platform box and a separate Platform Info box", () => {
    renderPanel({ config: { platformName: "Test Platform", platform: "A test VM" } });
    expect(screen.queryByText("Platform Info")).toBeNull();
    const platform = screen.getByText("Platform").closest(".config-card");
    expect(platform.className).toContain("config-card-wide");
    expect(within(platform).getByText("A test VM")).toBeTruthy();
  });
});

// Tier 1 guest share links -- see the plan's "Guest Access Model" section.
// GuestAccessCard isn't itself exported (it's a plain internal sub-
// component of FamilyConfigPanel, same as ConfigCard) -- tested through
// its parent, matching how this file already tests several other
// internal-only sub-components.
describe("FamilyConfigPanel — Guest Access (Tier 1 share links)", () => {
  afterEach(cleanup);

  // FamilyConfigPanel also renders PlatformInfoCard (Bug #5) and
  // ManagedUsersCard (Tier 2), which independently call
  // /api/system/platform-info and /api/managed-users on mount through this
  // same authedFetch mock -- route both to their own stub responses so
  // neither ever consumes a queued /api/access-tokens response meant for
  // these tests, and never trips these tests' own positional-call assertions.
  function mockAuth(accessTokenResponses) {
    const queue = [...accessTokenResponses];
    const authedFetch = vi.fn((url) => {
      if (url.includes("/api/presence/roles")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ assignments: [], unregisteredCounted: [] }) });
      }
      if (url.includes("/api/system/platform-info")) {
        return Promise.resolve({ ok: true, json: async () => ({ versions: {}, hardware: [], aiDisclosure: null }) });
      }
      if (url.includes("/api/managed-users")) {
        return Promise.resolve({ ok: true, json: async () => [] });
      }
      return Promise.resolve(queue.shift());
    });
    return { authedFetch };
  }

  function accessTokenCalls(auth) {
    return auth.authedFetch.mock.calls.filter(([url]) => url.includes("/api/access-tokens"));
  }

  // W-141: the card starts collapsed; its list and controls only exist after the entry action is pressed.
  function renderPanel(auth) {
    const view = render(
      <AppContext.Provider value={{ config: {}, locationCfg: { haUrl: "http://cabin-hub:8123" } }}>
        <FamilyConfigPanel auth={auth} />
      </AppContext.Provider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Review or add links: Guest Access" }));
    return view;
  }

  it("lists existing share links returned by the API", async () => {
    const auth = mockAuth([{ ok: true, json: async () => [
      { id: "tok-1", label: "Insurance Claim", scope: ["dashboard", "device_states"], expiresAt: null, revokedAt: null },
    ] }]);

    renderPanel(auth);

    expect(await screen.findByText("Insurance Claim")).toBeTruthy();
    expect(screen.getByText(/dashboard, device_states/)).toBeTruthy();
  });

  it("creates a new link with only the checked scopes and shows the full URL exactly once", async () => {
    const auth = mockAuth([
      { ok: true, json: async () => [] },
      { ok: true, json: async () => ({ id: "tok-2", token: "secret-xyz", label: "Contractor", scope: ["device_states"] }) },
      { ok: true, json: async () => [{ id: "tok-2", label: "Contractor", scope: ["device_states"], revokedAt: null }] },
    ]);

    renderPanel(auth);
    await waitFor(() => expect(accessTokenCalls(auth).length).toBe(1));

    fireEvent.change(screen.getByPlaceholderText(/Label, e.g\./), { target: { value: "Contractor" } });
    // All four start checked -- uncheck the three not wanted, leaving only device_states.
    fireEvent.click(screen.getByLabelText("Dashboard"));
    fireEvent.click(screen.getByLabelText("Alerts"));
    fireEvent.click(screen.getByLabelText("Historical readings"));
    fireEvent.click(screen.getByText("Create link"));

    expect(await screen.findByText(/view\/secret-xyz/)).toBeTruthy();
    const createBody = JSON.parse(accessTokenCalls(auth)[1][1].body);
    expect(createBody.scope).toEqual(["device_states"]);
  });

  it("revokes a link and the list reflects it without a page reload", async () => {
    const auth = mockAuth([
      { ok: true, json: async () => [{ id: "tok-3", label: "Old Contractor", scope: ["dashboard"], revokedAt: null }] },
      { ok: true, json: async () => ({}) },
      { ok: true, json: async () => [{ id: "tok-3", label: "Old Contractor", scope: ["dashboard"], revokedAt: "2026-09-01T00:00:00Z" }] },
    ]);

    renderPanel(auth);
    await screen.findByText("Old Contractor");
    fireEvent.click(screen.getByText("Revoke"));

    expect(await screen.findByText("Revoked")).toBeTruthy();
    expect(accessTokenCalls(auth)[1][0]).toContain("/api/access-tokens/tok-3");
    expect(accessTokenCalls(auth)[1][1].method).toBe("DELETE");
  });

  it("keeps revoked links out of the main list, behind a collapsed history disclosure", async () => {
    const auth = mockAuth([
      { ok: true, json: async () => [
        { id: "tok-a", label: "Live Adjuster", scope: ["dashboard"], revokedAt: null },
        { id: "tok-b", label: "Old Contractor", scope: ["dashboard"], revokedAt: "2026-09-01T00:00:00Z" },
      ] },
    ]);

    renderPanel(auth);
    await screen.findByText("Live Adjuster");
    const history = screen.getByText(/History: 1 revoked or expired/).closest("details");
    expect(history.open).toBe(false);
    expect(history.textContent).toContain("Old Contractor");
    expect(screen.getByText("Live Adjuster").closest("details")).toBeNull();
  });

  it("degrades to an empty list instead of crashing when the request is unauthenticated", async () => {
    const auth = mockAuth([{ ok: false, status: 401, json: async () => ({ error: "Missing bearer token" }) }]);

    renderPanel(auth);

    expect(await screen.findByText("No share links yet.")).toBeTruthy();
  });
});

// Tier 2 managed users (WSJF #3, D12). ManagedUsersCard isn't itself
// exported -- tested through its parent, same pattern as GuestAccessCard
// above. FamilyConfigPanel also renders GuestAccessCard and PlatformInfoCard
// at the same time, each independently calling authedFetch on mount -- route
// by URL (not call order) so those two never consume a response queued for
// these tests, matching the "Platform Info" describe block's own approach.
describe("FamilyConfigPanel — Managed Users (Tier 2)", () => {
  afterEach(cleanup);

  function mockAuth(managedUserResponses) {
    const queue = [...managedUserResponses];
    const authedFetch = vi.fn((url) => {
      if (url.includes("/api/presence/roles")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ assignments: [], unregisteredCounted: [] }) });
      }
      if (url.includes("/api/system/platform-info")) {
        return Promise.resolve({ ok: true, json: async () => ({ versions: {}, hardware: [], aiDisclosure: null }) });
      }
      if (url.includes("/api/access-tokens")) {
        return Promise.resolve({ ok: true, json: async () => [] });
      }
      return Promise.resolve(queue.shift());
    });
    return { authedFetch };
  }

  function managedUserCalls(auth) {
    return auth.authedFetch.mock.calls.filter(([url]) => url.includes("/api/managed-users"));
  }

  // W-141: the card starts collapsed; its list and controls only exist after the entry action is pressed.
  function renderPanel(auth) {
    const view = render(
      <AppContext.Provider value={{ config: {}, locationCfg: { haUrl: "http://cabin-hub:8123" } }}>
        <FamilyConfigPanel auth={auth} />
      </AppContext.Provider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Review or add people: Managed Users" }));
    return view;
  }

  it("tells a signed-in non-administrator that managed users are administrator-only instead of an empty list", async () => {
    const auth = mockAuth([{ ok: false, status: 403, json: async () => ({}) }]);

    renderPanel(auth);

    expect(await screen.findByText("Only an administrator can manage these accounts.")).toBeTruthy();
    expect(screen.queryByPlaceholderText("Email address")).toBeNull();
  });

  it("lists existing managed users with their role and status", async () => {
    const auth = mockAuth([{ ok: true, json: async () => [
      { id: "u1", email: "alice@example.com", name: "Alice", role: "VIEWER", active: true },
    ] }]);

    renderPanel(auth);

    expect(await screen.findByText("Alice")).toBeTruthy();
    expect(screen.getByText(/alice@example\.com · Viewer \(read-only\)/)).toBeTruthy();
  });

  it("creates a new managed user with the selected role", async () => {
    const auth = mockAuth([
      { ok: true, json: async () => [] },
      { ok: true, json: async () => ({ id: "u2", email: "bob@example.com", name: "Bob", role: "HOUSEHOLD_MEMBER", active: true }) },
      { ok: true, json: async () => [{ id: "u2", email: "bob@example.com", name: "Bob", role: "HOUSEHOLD_MEMBER", active: true }] },
    ]);

    renderPanel(auth);
    await waitFor(() => expect(managedUserCalls(auth).length).toBe(1));

    fireEvent.change(screen.getByPlaceholderText("Email address"), { target: { value: "bob@example.com" } });
    fireEvent.change(screen.getByPlaceholderText("Name"), { target: { value: "Bob" } });
    fireEvent.change(screen.getByDisplayValue("Viewer (read-only)"), { target: { value: "HOUSEHOLD_MEMBER" } });
    fireEvent.click(screen.getByText("Add managed user"));

    expect(await screen.findByText("Bob")).toBeTruthy();
    const createBody = JSON.parse(managedUserCalls(auth)[1][1].body);
    expect(createBody).toEqual({ email: "bob@example.com", name: "Bob", role: "HOUSEHOLD_MEMBER" });
  });

  it("deactivates a managed user and the list reflects it without a page reload", async () => {
    const auth = mockAuth([
      { ok: true, json: async () => [{ id: "u3", email: "carl@example.com", name: "Carl", role: "VIEWER", active: true }] },
      { ok: true, json: async () => ({ id: "u3", active: false }) },
      { ok: true, json: async () => [{ id: "u3", email: "carl@example.com", name: "Carl", role: "VIEWER", active: false }] },
    ]);

    renderPanel(auth);
    await screen.findByText("Carl");
    fireEvent.click(screen.getByText("Deactivate"));

    expect(await screen.findByText(/deactivated/)).toBeTruthy();
    expect(managedUserCalls(auth)[1][0]).toContain("/api/managed-users/u3/deactivate");
    expect(managedUserCalls(auth)[1][1].method).toBe("POST");
  });

  it("invite shows a confirmation message", async () => {
    const auth = mockAuth([
      { ok: true, json: async () => [{ id: "u4", email: "dana@example.com", name: "Dana", role: "VIEWER", active: true }] },
      { ok: true, json: async () => ({ sent: true }) },
    ]);

    renderPanel(auth);
    await screen.findByText("Dana");
    fireEvent.click(screen.getByText("Invite"));

    expect(await screen.findByText("Invite sent.")).toBeTruthy();
  });

  it("copy sign-in link shows the link once with a Copy button and calls the no-email route", async () => {
    const auth = mockAuth([
      { ok: true, json: async () => [{ id: "u5", email: "eli@example.com", name: "Eli", role: "HOUSEHOLD_MEMBER", active: true }] },
      { ok: true, json: async () => ({ url: "https://cabin.example.com/auth/magic/abc-123", expiresInMinutes: 30 }) },
    ]);

    renderPanel(auth);
    await screen.findByText("Eli");
    fireEvent.click(screen.getByText("Copy sign-in link"));

    expect(await screen.findByText("https://cabin.example.com/auth/magic/abc-123")).toBeTruthy();
    expect(screen.getByText(/Anyone who holds it can sign in as Eli until it is used once or expires in 30 minutes/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
    const calls = managedUserCalls(auth);
    expect(calls[1][0]).toContain("/api/managed-users/u5/sign-in-link");
    expect(calls[1][1].method).toBe("POST");
  });

  it("the Copy button says Copied when the clipboard takes it and how to copy by hand when it is blocked", async () => {
    const auth = mockAuth([
      { ok: true, json: async () => [{ id: "u5", email: "eli@example.com", name: "Eli", role: "HOUSEHOLD_MEMBER", active: true }] },
      { ok: true, json: async () => ({ url: "https://cabin.example.com/auth/magic/abc-123", expiresInMinutes: 30 }) },
    ]);
    const writeText = vi.fn().mockResolvedValue();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

    renderPanel(auth);
    await screen.findByText("Eli");
    fireEvent.click(screen.getByText("Copy sign-in link"));
    await screen.findByText("https://cabin.example.com/auth/magic/abc-123");
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(await screen.findByText("Copied.")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith("https://cabin.example.com/auth/magic/abc-123");

    // no clipboard at all (a plain http address): the person is told what to do instead
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(await screen.findByText(/Copy was blocked by the browser/)).toBeTruthy();
    expect(screen.queryByText("Copied.")).toBeNull();
  });

  it("copy sign-in link says so when the server cannot make one", async () => {
    const auth = mockAuth([
      { ok: true, json: async () => [{ id: "u6", email: "fay@example.com", name: "Fay", role: "VIEWER", active: true }] },
      { ok: true, json: async () => ({ error: "Managed user not found: u6" }) },
    ]);

    renderPanel(auth);
    await screen.findByText("Fay");
    fireEvent.click(screen.getByText("Copy sign-in link"));

    expect(await screen.findByText("Managed user not found: u6")).toBeTruthy();
  });

  it("degrades to an empty list instead of crashing when the request is unauthenticated", async () => {
    const auth = mockAuth([{ ok: false, status: 401, json: async () => ({ error: "Missing bearer token" }) }]);

    renderPanel(auth);

    expect(await screen.findByText("No managed users yet.")).toBeTruthy();
  });
});

// Bug #5 (2026-09 bug sprint): admin-only versions + hardware catalog + AI
// disclosure. PlatformInfoCard isn't itself exported -- tested through its
// parent, same pattern as GuestAccessCard above.
describe("FamilyConfigPanel — Platform Info (Bug #5)", () => {
  afterEach(cleanup);

  // FamilyConfigPanel also renders GuestAccessCard, which independently
  // calls /api/access-tokens on mount through the same authedFetch mock --
  // route by URL (like mockFetchByUrl elsewhere in this file) so that call
  // gets its own empty-array shape instead of crashing on a platform-info body.
  function mockAuth(platformInfoResponse) {
    return { authedFetch: vi.fn((url) => {
      if (url.includes("/api/system/platform-info")) return Promise.resolve(platformInfoResponse);
      return Promise.resolve({ ok: true, json: async () => [] });
    }) };
  }

  function renderPanel(auth) {
    return render(
      <AppContext.Provider value={{ config: {}, locationCfg: { haUrl: "http://cabin-hub:8123" } }}>
        <FamilyConfigPanel auth={auth} />
      </AppContext.Provider>
    );
  }

  it("shows live integration versions from the API", async () => {
    const auth = mockAuth({ ok: true, json: async () => ({
      versions: { cabinBackend: "0.1.0", homeAssistant: "2026.9.1", zigbee2mqtt: "1.35.0", ollama: "0.3.12", mqttBroker: "not exposed by Mosquitto over MQTT -- no version topic to read" },
      hardware: [],
      aiDisclosure: null,
    }) });

    renderPanel(auth);

    expect(await screen.findByText("2026.9.1")).toBeTruthy();
    expect(screen.getByText("1.35.0")).toBeTruthy();
    expect(screen.getByText("0.3.12")).toBeTruthy();
    expect(screen.getByText("Home Assistant")).toBeTruthy();
  });

  it("shows the static hardware catalog rows", async () => {
    const auth = mockAuth({ ok: true, json: async () => ({
      versions: {},
      hardware: [
        { category: "Host", description: "Lenovo ThinkCentre M920q" },
        { category: "Refrigeration", description: "No refrigeration appliance is currently paired" },
      ],
      aiDisclosure: null,
    }) });

    renderPanel(auth);

    expect(await screen.findByText("Lenovo ThinkCentre M920q")).toBeTruthy();
    expect(screen.getByText("No refrigeration appliance is currently paired")).toBeTruthy();
  });

  it("shows the AI-inference disclosure naming the model and Tailscale-only exposure", async () => {
    const auth = mockAuth({ ok: true, json: async () => ({
      versions: {}, hardware: [],
      aiDisclosure: { model: "llama3.2:3b (Ollama)", hostedWhere: "Locally, on the cabin M920q", networkExposure: "Tailscale-only", dataHandling: "No prompt is ever sent to an external AI service." },
    }) });

    renderPanel(auth);

    expect(await screen.findByText(/llama3.2:3b/)).toBeTruthy();
    expect(screen.getByText(/Tailscale-only/)).toBeTruthy();
  });

  it("shows an admin-required message rather than a raw error on 403", async () => {
    const auth = mockAuth({ ok: false, status: 403, json: async () => ({ error: "forbidden" }) });

    renderPanel(auth);

    expect(await screen.findByText(/Admin access required/)).toBeTruthy();
  });
});

// The public /view/{token} view -- deliberately uses the global fetch, not
// authedFetch, since a guest by definition has no Google session; the
// token itself (appended as ?t=) is the credential, validated server-side
// by GoogleAuthInterceptor's guest-token path.
describe("GuestDashboard (Tier 1 share links, /view/{token})", () => {
  afterEach(cleanup);

  // Bug #1: this component used to fire a single Promise.all over exactly
  // two hardcoded endpoints, so a token scoped to anything other than
  // {device_states + alerts_read} together tripped the shared .catch and
  // showed "invalid link" for a perfectly valid, differently-scoped token.
  // Each of these mocks routes by URL (not call order) since the real
  // component now fetches every scope's endpoint independently and
  // concurrently -- a 403 for an out-of-scope endpoint must never surface
  // as the generic invalid-link error, only a genuine 401 may.
  const mockFetchByUrl = (handlers) => vi.fn((url) => {
    for (const [match, response] of handlers) {
      if (url.includes(match)) return Promise.resolve(response);
    }
    return Promise.resolve({ ok: false, status: 403, json: async () => ({}) });
  });

  it("device_states scope shows devices, other sections stay empty without an error", async () => {
    vi.stubGlobal("fetch", mockFetchByUrl([
      ["/api/devices", { ok: true, json: async () => [
        { deviceId: "z2m-main_water_valve", name: "main_water_valve", state: "ONLINE", location: "cabin", lastSeen: "2026-09-01T12:00:00Z" },
      ] }],
    ]));

    render(<GuestDashboard token="secret-abc" />);

    expect(await screen.findByText("main_water_valve")).toBeTruthy();
    expect(screen.queryByText(/This link can't be opened/)).toBeFalsy();
  });

  it("alerts_read scope shows active alerts (continues to work as before)", async () => {
    vi.stubGlobal("fetch", mockFetchByUrl([
      ["/api/alerts/active", { ok: true, json: async () => [
        { id: "a1", severity: "CRITICAL", message: "Water leak detected", timestamp: "2026-09-01T11:00:00Z" },
      ] }],
    ]));

    render(<GuestDashboard token="secret-abc" />);

    expect(await screen.findByText(/Water leak detected/)).toBeTruthy();
  });

  it("dashboard scope shows the platform name from /api/dashboard/config", async () => {
    vi.stubGlobal("fetch", mockFetchByUrl([
      ["/api/dashboard/config", { ok: true, json: async () => ({ platformName: "Cumberland Cabin" }) }],
    ]));

    render(<GuestDashboard token="secret-abc" />);

    expect(await screen.findByText("Cumberland Cabin")).toBeTruthy();
  });

  it("observations_read scope shows historical readings via reported-fields + telemetry-history", async () => {
    vi.stubGlobal("fetch", mockFetchByUrl([
      ["/api/events/reported-fields", { ok: true, json: async () => ({ "z2m-temp_kitchen": ["humidity"] }) }],
      ["/api/events/telemetry-history", { ok: true, json: async () => ({
        requestedDays: 7, effectiveDays: 7, clamped: false, points: [
          { day: "2026-09-01T00:00:00Z", avg: 47.5, min: 40, max: 55, sampleCount: 90 },
        ] }) }],
    ]));

    render(<GuestDashboard token="secret-abc" />);

    expect(await screen.findByText(/z2m-temp_kitchen — humidity/)).toBeTruthy();
    expect(screen.getByText(/avg 48 on/)).toBeTruthy();
  });

  it("a fresh token appends the token to every request regardless of scope", async () => {
    const fetchMock = mockFetchByUrl([]);
    vi.stubGlobal("fetch", fetchMock);

    render(<GuestDashboard token="secret-abc" />);

    await screen.findByText(/There is nothing to show right now/);
    fetchMock.mock.calls.forEach(call => expect(call[0]).toContain("t=secret-abc"));
  });

  it("shows a not-valid message only on a genuine 401, not a scope-mismatch 403", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401 }));

    render(<GuestDashboard token="bad-token" />);

    expect(await screen.findByText(/This link can't be opened/)).toBeTruthy();
  });

  it("a token granted no covered scope shows a distinct message, not the invalid-link error", async () => {
    vi.stubGlobal("fetch", mockFetchByUrl([])); // everything 403s

    render(<GuestDashboard token="secret-abc" />);

    expect(await screen.findByText(/There is nothing to show right now/)).toBeTruthy();
    expect(screen.queryByText(/This link can't be opened/)).toBeFalsy();
  });
});

// Tier 2 managed users (WSJF #3, D12) -- where a managed user's browser
// lands right after clicking their emailed magic link. Deliberately uses
// the global fetch, not authedFetch, matching GuestDashboard above: a
// managed user by definition has no session yet at this point. On success
// this writes straight to the same localStorage keys useGoogleAuth() reads
// on mount, then navigates to "/" -- jsdom logs a harmless "Not
// implemented: navigation" line for that assignment (same as the existing
// window.location.reload() precedent elsewhere in this file), so these
// tests assert on the localStorage write itself rather than the navigation.
describe("MagicLinkLanding (Tier 2 magic link, /auth/magic/{token})", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => { cleanup(); localStorage.clear(); });

  const validResponse = () => ({
    ok: true,
    json: async () => ({
      sessionToken: "sess-abc", email: "carol@example.com", name: "Carol",
      role: "HOUSEHOLD_MEMBER", expiresAt: "2026-12-01T00:00:00Z",
    }),
  });

  it("W-138 G4: nothing is posted on load", async () => {
    const fetchMock = vi.fn().mockResolvedValue(validResponse());
    vi.stubGlobal("fetch", fetchMock);

    render(<MagicLinkLanding token="link-xyz" />);
    await new Promise(r => setTimeout(r, 30));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(localStorage.getItem("managedSessionToken")).toBeNull();
    expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
  });

  it("W-138 G4: Continue consumes a valid token once and stores the managed session and role", async () => {
    const fetchMock = vi.fn().mockResolvedValue(validResponse());
    vi.stubGlobal("fetch", fetchMock);

    render(<MagicLinkLanding token="link-xyz" />);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    const saved = () => JSON.parse(localStorage.getItem("cabinSharedSession"))?.managed;
    await waitFor(() => expect(saved()?.token).toBe("sess-abc"));
    expect(localStorage.getItem("managedSessionToken")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain("/api/managed-users/magic/link-xyz/consume");
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(saved().email).toBe("carol@example.com");
    expect(saved().role).toBe("HOUSEHOLD_MEMBER");
    expect(saved().expiresAt).toBe(new Date("2026-12-01T00:00:00Z").getTime());
  });

  it("an invalid/expired token shows the server's error message and stores nothing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ error: "This link is invalid, expired, already used, or the account is no longer active" }),
    }));

    render(<MagicLinkLanding token="stale-token" />);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByText(/invalid, expired, already used/)).toBeTruthy();
    expect(localStorage.getItem("managedSessionToken")).toBeNull();
  });

  it("a network failure shows a distinct, actionable message rather than hanging", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));

    render(<MagicLinkLanding token="link-xyz" />);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByText(/Couldn't reach the cabin server/)).toBeTruthy();
  });
});

// Sprint 5 WSJF #1 (r5 handover, "Optimization Opportunities"). Tested
// standalone (not through RulesPanel, whose Node-RED/Kafka/WorkflowRulesCard
// siblings all fetch on mount too) -- OptimizationOpportunitiesCard is
// exported specifically to make this possible cleanly.
describe("OptimizationOpportunitiesCard", () => {
  afterEach(cleanup);

  const devices = [
    { deviceId: "z2m-heater_mech_room", name: "heater_mech_room", attributes: { area: "Mech Room" } },
  ];

  function mockAuth(response) {
    return { authedFetch: vi.fn().mockResolvedValue(response) };
  }

  it("shows a device's area and name resolved from the devices list, not the bare deviceId", async () => {
    const auth = mockAuth({ ok: true, json: async () => [
      { id: "op-1", opportunityType: "POWER_DRAW_ANOMALY", deviceId: "z2m-heater_mech_room", status: "OPEN",
        detectedAt: "2026-09-01T00:00:00Z", evidence: { currentPowerWatts: 42, continuousHours: 60 } },
    ] });

    render(<OptimizationOpportunitiesCard auth={auth} devices={devices} />);

    expect(await screen.findByText("Mech Room · heater_mech_room")).toBeTruthy();
    expect(screen.getByText(/Drawing ~42W continuously for 60h/)).toBeTruthy();
  });

  it("shows a noisy-alert opportunity's counts and advice, with links to the device and workflow (W-65)", async () => {
    const setActivePanel = vi.fn(), setPendingDeviceFocus = vi.fn(), setPendingRulesFocus = vi.fn();
    const auth = mockAuth({ ok: true, json: async () => [
      { id: "op-9", opportunityType: "NOISY_ALERT", deviceId: "z2m-heater_mech_room", status: "OPEN",
        detectedAt: "2026-10-12T00:00:00Z", evidence: { windowDays: 7, alerts: [
          { alertKey: "automation:WORKFLOW_wf1:z2m-heater_mech_room", kind: "automation", ruleId: "WORKFLOW_wf1",
            raised: 8, silenced: 3, recommendations: ["give its notify action a cooldown"] },
        ] } },
    ] });

    render(
      <AppContext.Provider value={{ setActivePanel, setPendingDeviceFocus, setPendingRulesFocus }}>
        <OptimizationOpportunitiesCard auth={auth} devices={devices} />
      </AppContext.Provider>
    );

    expect(await screen.findByText(/Alerts keep recurring \(last 7 days\)/)).toBeTruthy();
    expect(screen.getByText(/raised 8×, silenced 3×/)).toBeTruthy();
    expect(screen.getByText("give its notify action a cooldown")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open device" }));
    expect(setPendingDeviceFocus).toHaveBeenCalledWith("z2m-heater_mech_room");
    fireEvent.click(screen.getByRole("button", { name: "Open workflow" }));
    expect(setPendingRulesFocus).toHaveBeenCalledWith({ kind: "workflow", id: "wf1" });
    expect(setActivePanel).toHaveBeenLastCalledWith("RULES_ENGINE");
  });

  it("lists each service that repeats its parent's reading, with the guidance", async () => {
    const auth = mockAuth({ ok: true, json: async () => [
      { id: "op-2", opportunityType: "DUPLICATE_READING", deviceId: "z2m-heater_mech_room", status: "OPEN",
        detectedAt: "2026-10-30T00:00:00Z", evidence: {
          parentName: "heater_mech_room",
          duplicates: [{ deviceId: "ha-x", name: "Mech Room Temperature", fields: ["temperature", "humidity"] }],
          recommendations: ["Monitoring shows the reading once."] } },
    ] });

    render(<OptimizationOpportunitiesCard auth={auth} devices={devices} />);

    expect(await screen.findByText(/Same readings reported by the device and 1 of its services/)).toBeTruthy();
    expect(screen.getByText(/Mech Room Temperature: /)).toBeTruthy();
    expect(screen.getByText("Monitoring shows the reading once.")).toBeTruthy();
    expect(screen.getByText("Duplicate readings")).toBeTruthy();
  });

  it("falls back to the bare deviceId when no matching device is found", async () => {
    const auth = mockAuth({ ok: true, json: async () => [
      { id: "op-1", opportunityType: "POWER_DRAW_ANOMALY", deviceId: "z2m-unknown", status: "OPEN",
        detectedAt: "2026-09-01T00:00:00Z", evidence: {} },
    ] });

    render(<OptimizationOpportunitiesCard auth={auth} devices={devices} />);

    expect(await screen.findByText("z2m-unknown")).toBeTruthy();
  });

  it("shows the empty state when there are no open opportunities", async () => {
    const auth = mockAuth({ ok: true, json: async () => [] });

    render(<OptimizationOpportunitiesCard auth={auth} devices={devices} />);

    expect(await screen.findByText("No open opportunities — the cabin looks good.")).toBeTruthy();
  });

  it("excludes resolved opportunities from the visible list", async () => {
    const auth = mockAuth({ ok: true, json: async () => [
      { id: "op-1", opportunityType: "POWER_DRAW_ANOMALY", deviceId: "z2m-heater_mech_room", status: "RESOLVED",
        detectedAt: "2026-09-01T00:00:00Z", evidence: {} },
    ] });

    render(<OptimizationOpportunitiesCard auth={auth} devices={devices} />);

    expect(await screen.findByText("No open opportunities — the cabin looks good.")).toBeTruthy();
    expect(screen.queryByText("Mech Room · heater_mech_room")).toBeFalsy();
  });

  it("shows an admin-required message rather than a raw error on 403", async () => {
    const auth = mockAuth({ ok: false, status: 403, json: async () => ({ error: "forbidden" }) });

    render(<OptimizationOpportunitiesCard auth={auth} devices={devices} />);

    expect(await screen.findByText(/Admin access required/)).toBeTruthy();
  });

  it("an OPEN row offers both Acknowledge and Resolve; an ACKNOWLEDGED row offers only Resolve", async () => {
    const auth = mockAuth({ ok: true, json: async () => [
      { id: "op-1", opportunityType: "POWER_DRAW_ANOMALY", deviceId: "z2m-heater_mech_room", status: "OPEN",
        detectedAt: "2026-09-01T00:00:00Z", evidence: {} },
    ] });

    render(<OptimizationOpportunitiesCard auth={auth} devices={devices} />);

    expect(await screen.findByText("Acknowledge")).toBeTruthy();
    expect(screen.getByText("Resolve")).toBeTruthy();
  });

  it("acknowledging PATCHes the right id and status, then refreshes", async () => {
    const auth = {
      authedFetch: vi.fn()
        .mockResolvedValueOnce({ ok: true, json: async () => [
          { id: "op-1", opportunityType: "POWER_DRAW_ANOMALY", deviceId: "z2m-heater_mech_room", status: "OPEN",
            detectedAt: "2026-09-01T00:00:00Z", evidence: {} },
        ] })
        .mockResolvedValueOnce({ ok: true, json: async () => ({}) })
        .mockResolvedValueOnce({ ok: true, json: async () => [
          { id: "op-1", opportunityType: "POWER_DRAW_ANOMALY", deviceId: "z2m-heater_mech_room", status: "ACKNOWLEDGED",
            detectedAt: "2026-09-01T00:00:00Z", evidence: {} },
        ] }),
    };

    render(<OptimizationOpportunitiesCard auth={auth} devices={devices} />);
    await screen.findByText("Acknowledge");
    fireEvent.click(screen.getByText("Acknowledge"));

    expect(await screen.findByText(/acknowledged/)).toBeTruthy();
    const patchCall = auth.authedFetch.mock.calls[1];
    expect(patchCall[0]).toContain("/api/opportunities/op-1/status");
    expect(patchCall[1].method).toBe("PATCH");
    expect(JSON.parse(patchCall[1].body)).toEqual({ status: "ACKNOWLEDGED" });
  });

  it("a failed status update shows an inline error instead of crashing", async () => {
    const auth = {
      authedFetch: vi.fn()
        .mockResolvedValueOnce({ ok: true, json: async () => [
          { id: "op-1", opportunityType: "POWER_DRAW_ANOMALY", deviceId: "z2m-heater_mech_room", status: "OPEN",
            detectedAt: "2026-09-01T00:00:00Z", evidence: {} },
        ] })
        .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ error: "boom" }) }),
    };

    render(<OptimizationOpportunitiesCard auth={auth} devices={devices} />);
    await screen.findByText("Resolve");
    fireEvent.click(screen.getByText("Resolve"));

    expect(await screen.findByText("boom")).toBeTruthy();
  });

  it("shows type filter chips only when more than one type is present among open opportunities", async () => {
    const auth = mockAuth({ ok: true, json: async () => [
      { id: "op-1", opportunityType: "POWER_DRAW_ANOMALY", deviceId: "z2m-heater_mech_room", status: "OPEN",
        detectedAt: "2026-09-01T00:00:00Z", evidence: {} },
    ] });

    render(<OptimizationOpportunitiesCard auth={auth} devices={devices} />);
    await screen.findByText("heater_mech_room", { exact: false });

    expect(screen.queryByText("All")).toBeFalsy();
  });
});

// Covers the 2026-08-08 presence-toggle finding: the map-pin toolbar
// widget read as "your detected location" but was purely manual, with
// nothing real behind it despite driving real security-severity
// decisions (AutomationRuleService, backend). formatPresenceSignals
// builds the live-detection tooltip from real per-person, per-location
// signals -- N people x M locations by design, not Nate-at-cabin-only.
// See PresenceToggle's own comment and PresenceService.java (backend).
describe("formatPresenceSignals", () => {
  it("names who is present and where, for one signal", () => {
    expect(formatPresenceSignals([{ personId: "nate", location: "cabin", present: true }]))
      .toBe("nate at cabin");
  });

  it("names multiple people across different locations", () => {
    expect(formatPresenceSignals([
      { personId: "nate", location: "cabin", present: true },
      { personId: "emma", location: "home", present: true },
    ])).toBe("nate at cabin, emma at home");
  });

  it("excludes people whose signal is currently not-present", () => {
    expect(formatPresenceSignals([
      { personId: "nate", location: "cabin", present: true },
      { personId: "emma", location: "home", present: false },
    ])).toBe("nate at cabin");
  });

  it("reports nobody present without throwing on an empty or all-absent list", () => {
    expect(formatPresenceSignals([])).toBe("No one currently detected present");
    expect(formatPresenceSignals([{ personId: "nate", location: "cabin", present: false }]))
      .toBe("No one currently detected present");
    expect(formatPresenceSignals(undefined)).toBe("No one currently detected present");
  });
});

// W-34 (2026-10-03 finding): the badge read "Away" at the house because the
// retained presence value was 41 hours old. A stale auto-derived value must
// read "Presence unknown", never a confident Away/At Cabin.
describe("formatPresenceAge", () => {
  it("formats minutes, hours and days compactly", () => {
    expect(formatPresenceAge(5)).toBe("just now");
    expect(formatPresenceAge(60)).toBe("1 min ago");
    expect(formatPresenceAge(59 * 60)).toBe("59 min ago");
    expect(formatPresenceAge(3600)).toBe("1 h ago");
    expect(formatPresenceAge(3 * 3600 + 20 * 60)).toBe("3 h 20 min ago");
    expect(formatPresenceAge(24 * 3600)).toBe("1 d ago");
    expect(formatPresenceAge(41 * 3600)).toBe("1 d 17 h ago");
  });

  it("is empty for a missing or non-finite age and never negative", () => {
    expect(formatPresenceAge(null)).toBe("");
    expect(formatPresenceAge(undefined)).toBe("");
    expect(formatPresenceAge(NaN)).toBe("");
    expect(formatPresenceAge(-30)).toBe("just now");
  });
});

describe("presenceBadgeModel", () => {
  const signals = [{ personId: "nate", location: "cabin", present: false }];
  const fresh = { signalAgeSeconds: 600, stale: false, staleAfterHours: 6 };
  const stale = { signalAgeSeconds: 41 * 3600, stale: true, staleAfterHours: 6 };

  it("with no heartbeat behaves exactly as before: no age, never unknown", () => {
    const m = presenceBadgeModel({ autoDerived: true, signals, freshness: null });
    expect(m.unknown).toBe(false);
    expect(m.ageLabel).toBe("");
    expect(m.title).toBe("Live-detected: No one currently detected present");
  });

  it("shows the age and stays a confident reading while fresh", () => {
    const m = presenceBadgeModel({ autoDerived: true, signals, freshness: fresh });
    expect(m.unknown).toBe(false);
    expect(m.ageLabel).toBe("10 min ago");
    expect(m.title).toContain("phone last reported 10 min ago");
  });

  it("goes unknown past the limit and explains why", () => {
    const m = presenceBadgeModel({ autoDerived: true, signals, freshness: stale });
    expect(m.unknown).toBe(true);
    expect(m.title).toContain("Presence unknown");
    expect(m.title).toContain("1 d 17 h");
    expect(m.title).toContain("limit 6 h");
  });

  it("does not hide a manual override just because a heartbeat is old", () => {
    const m = presenceBadgeModel({ autoDerived: false, signals, freshness: stale });
    expect(m.unknown).toBe(false);
    expect(m.ageLabel).toBe("");
    expect(m.title).toMatch(/^Manually set/);
  });
});

describe("PresenceBadge", () => {
  const signals = [{ personId: "nate", location: "cabin", present: false }];
  const base = { profile: "AWAY", options: [], onChange: () => {}, autoDerived: true, signals };

  it("renders 'Presence unknown' instead of Away when the signal is stale", () => {
    const { container } = render(<PresenceBadge {...base}
      freshness={{ signalAgeSeconds: 41 * 3600, stale: true, staleAfterHours: 6 }} />);
    const select = screen.getByLabelText("Presence");
    expect(select.options[select.selectedIndex].textContent).toBe("Presence unknown");
    expect(screen.queryByText("last seen 1 d 17 h ago")).toBeTruthy();
    expect(container.querySelector(".presence-stale-dot")).toBeTruthy();
    expect(container.querySelector(".presence-live-dot")).toBeFalsy();
    // the real choices are still there as a manual override
    expect(within(select).getByText("Away")).toBeTruthy();
  });

  it("keeps the real value and the live dot when fresh, with an age chip", () => {
    const { container } = render(<PresenceBadge {...base}
      freshness={{ signalAgeSeconds: 120, stale: false, staleAfterHours: 6 }} />);
    const select = screen.getByLabelText("Presence");
    expect(select.options[select.selectedIndex].textContent).toBe("Away");
    expect(screen.queryByText("2 min ago")).toBeTruthy();
    expect(container.querySelector(".presence-live-dot")).toBeTruthy();
    expect(container.querySelector(".presence-stale-dot")).toBeFalsy();
  });

  it("renders with no age chip at all when the backend sends no heartbeat", () => {
    const { container } = render(<PresenceBadge {...base} freshness={null} />);
    expect(container.querySelector(".presence-age")).toBeFalsy();
    const select = screen.getByLabelText("Presence");
    expect(select.options[select.selectedIndex].textContent).toBe("Away");
  });

  it("picking a real option while unknown reports it as a manual override", () => {
    const onChange = vi.fn();
    render(<PresenceBadge {...base} onChange={onChange}
      freshness={{ signalAgeSeconds: 41 * 3600, stale: true, staleAfterHours: 6 }} />);
    fireEvent.change(screen.getByLabelText("Presence"), { target: { value: "AT_CABIN" } });
    expect(onChange).toHaveBeenCalledWith("AT_CABIN");
  });
});

// Covers the 2026-08-08 armed-state finding: cabin/security/armed_away
// is a real, live, HA-published MQTT signal that cabin-backend never
// subscribed to. formatArmedTitle must never let "no signal yet" read
// as "disarmed" -- those mean very different things to someone looking
// at an ambiguous alert. See SecurityBadge's own comment in App.jsx.
describe("formatArmedTitle", () => {
  it("reports armed with a timestamp", () => {
    const title = formatArmedTitle({ armed: true, lastUpdated: "2026-08-08T04:00:00Z" });
    expect(title).toMatch(/^Armed \(as of /);
  });

  it("reports disarmed with a timestamp", () => {
    const title = formatArmedTitle({ armed: false, lastUpdated: "2026-08-08T04:00:00Z" });
    expect(title).toMatch(/^Disarmed \(as of /);
  });

  it("never reads as disarmed when no signal has ever been received", () => {
    const title = formatArmedTitle(null);
    expect(title).not.toMatch(/^Disarmed/);
    expect(title).not.toMatch(/^Armed/);
    expect(title).toMatch(/no armed\/disarmed signal/i);
  });

  it("handles undefined the same as null without throwing", () => {
    expect(() => formatArmedTitle(undefined)).not.toThrow();
  });
});

// W-35 (Nate, 2026-10-04): warn, never block, when the system is armed while
// presence shows someone at that location. The hub has no arm control, so the
// rule is derived from the armed state and presence it already holds.
describe("armedWhileOccupiedNotices", () => {
  const armedCabin = { cabin: { armed: true, lastUpdated: "2026-10-04T10:00:00Z" } };
  const nateAtCabin = [{ personId: "nate", location: "cabin", present: true }];
  const live = { autoDerived: true, profile: "AT_CABIN" };

  it("warns, naming who, when armed with someone detected at that location", () => {
    const n = armedWhileOccupiedNotices({ securityStates: armedCabin, signals: nateAtCabin, ...live });
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ location: "cabin", names: ["nate"], detected: true });
  });

  it("says nothing when disarmed, even with someone present", () => {
    const disarmed = { cabin: { armed: false, lastUpdated: "2026-10-04T10:00:00Z" } };
    expect(armedWhileOccupiedNotices({ securityStates: disarmed, signals: nateAtCabin, ...live })).toEqual([]);
  });

  it("says nothing when armed and nobody is detected", () => {
    const away = [{ personId: "nate", location: "cabin", present: false }];
    expect(armedWhileOccupiedNotices({ securityStates: armedCabin, signals: away, ...live })).toEqual([]);
  });

  it("does not count presence at the other location", () => {
    const atHome = [{ personId: "nate", location: "home", present: true }];
    expect(armedWhileOccupiedNotices({ securityStates: armedCabin, signals: atHome, ...live })).toEqual([]);
  });

  it("evaluates every armed location independently", () => {
    const both = { ...armedCabin, home: { armed: true, lastUpdated: "2026-10-04T11:00:00Z" } };
    const signals = [...nateAtCabin, { personId: "emma", location: "home", present: true }];
    const n = armedWhileOccupiedNotices({ securityStates: both, signals, ...live });
    expect(n.map(x => x.location).sort()).toEqual(["cabin", "home"]);
  });

  it("with no live signal, honors the manual profile (occupied, but nobody to name)", () => {
    const manual = { autoDerived: false, signals: [] };
    const n = armedWhileOccupiedNotices({ securityStates: armedCabin, ...manual, profile: "AT_CABIN" });
    expect(n).toHaveLength(1);
    expect(n[0].names).toEqual([]);
    expect(armedWhileOccupiedNotices({ securityStates: armedCabin, ...manual, profile: "AT_HOME" })).toEqual([]);
    expect(armedWhileOccupiedNotices({ securityStates: armedCabin, ...manual, profile: "BOTH_OCCUPIED" })).toHaveLength(1);
  });

  it("ignores the manual profile once a live signal exists", () => {
    const away = [{ personId: "nate", location: "cabin", present: false }];
    expect(armedWhileOccupiedNotices({ securityStates: armedCabin, signals: away, autoDerived: true, profile: "AT_CABIN" })).toEqual([]);
  });

  it("tolerates missing state (signed out, no armed signal yet)", () => {
    expect(armedWhileOccupiedNotices({ securityStates: undefined, signals: undefined, autoDerived: true, profile: "AWAY" })).toEqual([]);
    expect(armedWhileOccupiedNotices({ securityStates: { cabin: null }, signals: nateAtCabin, ...live })).toEqual([]);
  });

  it("a new arming gets a new key, so an earlier dismissal does not hide it", () => {
    const first = armedWhileOccupiedNotices({ securityStates: armedCabin, signals: nateAtCabin, ...live })[0].key;
    const again = { cabin: { armed: true, lastUpdated: "2026-10-04T12:00:00Z" } };
    const second = armedWhileOccupiedNotices({ securityStates: again, signals: nateAtCabin, ...live })[0].key;
    expect(second).not.toBe(first);
  });
});

describe("ArmedWhileOccupiedBanner", () => {
  const notice = { location: "cabin", key: "cabin:t1", detected: true, names: ["nate"] };

  it("shows a visible, non-blocking alert that names who and where", () => {
    render(<ArmedWhileOccupiedBanner notices={[notice]} dismissed={[]} onDismiss={() => {}} />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toMatch(/Armed while nate is detected at the Cabin\./);
    expect(alert.textContent).toMatch(/sirens will sound unless the system recognizes an authorized user/);
    expect(alert.textContent).toMatch(/Anyone else who is here will set them off/);
  });

  it("does not claim the alarm sounds for a recognized authorized user", () => {
    render(<ArmedWhileOccupiedBanner notices={[notice]} dismissed={[]} onDismiss={() => {}} />);
    expect(screen.getByRole("alert").textContent).not.toMatch(/will sound if anyone is present/i);
  });

  it("uses 'someone' when the manual profile can't say who, and 'are' for several people", () => {
    const { unmount } = render(<ArmedWhileOccupiedBanner notices={[{ ...notice, names: [] }]} dismissed={[]} onDismiss={() => {}} />);
    expect(screen.getByRole("alert").textContent).toMatch(/Armed while someone is detected/);
    unmount();
    render(<ArmedWhileOccupiedBanner notices={[{ ...notice, names: ["nate", "emma"] }]} dismissed={[]} onDismiss={() => {}} />);
    expect(screen.getByRole("alert").textContent).toMatch(/Armed while nate, emma are detected/);
  });

  it("dismiss reports the notice's key; a dismissed notice is not shown", () => {
    const onDismiss = vi.fn();
    const { rerender } = render(<ArmedWhileOccupiedBanner notices={[notice]} dismissed={[]} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledWith("cabin:t1");
    rerender(<ArmedWhileOccupiedBanner notices={[notice]} dismissed={["cabin:t1"]} onDismiss={onDismiss} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders nothing at all when there are no notices", () => {
    const { container } = render(<ArmedWhileOccupiedBanner notices={[]} dismissed={[]} onDismiss={() => {}} />);
    expect(container.innerHTML).toBe("");
  });
});

// Covers the 2026-08-08 Grafana-iframe replacement: three separate fix
// attempts failed (the real blocker turned out to be a completely
// different bug -- see docs/ontology.yaml's cabin_grafana_public_access),
// so the embed was replaced with native camera-fps tiles sourced
// directly from Prometheus (FrigateMetricsController, backend) plus a
// link out to the full Grafana dashboard. cameraHealthLabel must never
// let "no data yet" (Prometheus unreachable, fps field absent) read as
// "camera confirmed down" -- those mean very different things.
describe("cameraHealthLabel", () => {
  it("reports fps for a healthy camera", () => {
    expect(cameraHealthLabel(5.1)).toEqual({ label: "5.1 fps", className: "camera-health-ok" });
  });

  it("reports no signal for a camera reporting exactly zero fps", () => {
    expect(cameraHealthLabel(0)).toEqual({ label: "No signal", className: "camera-health-down" });
  });

  it("reports unknown rather than down when fps data is simply absent", () => {
    expect(cameraHealthLabel(null)).toEqual({ label: "Unknown", className: "camera-health-unknown" });
    expect(cameraHealthLabel(undefined)).toEqual({ label: "Unknown", className: "camera-health-unknown" });
    expect(cameraHealthLabel(null, true)).toEqual({ label: "Unknown", className: "camera-health-unknown" });
  });

  // 2026-10-21: idle Blink cameras (driveway, home_aldrich_front) sit at
  // exactly 0.0 fps until Blink's cloud sees motion; the tile read "No signal".
  it("reports an idle motion-gated camera at exactly zero fps as idle, not no signal", () => {
    expect(cameraHealthLabel(0, true)).toEqual({ label: "Idle · waits for motion", className: "camera-health-idle" });
  });

  it("still reports fps for a motion-gated camera while it is live", () => {
    expect(cameraHealthLabel(5.1, true)).toEqual({ label: "5.1 fps", className: "camera-health-ok" });
  });

  it("keeps a continuous camera at zero fps as no signal", () => {
    expect(cameraHealthLabel(0, false)).toEqual({ label: "No signal", className: "camera-health-down" });
  });
});

describe("cameraBelongsToLocation", () => {
  it("keeps Home cameras out of the Cabin panel and the reverse", () => {
    expect(cameraBelongsToLocation("home_aldrich_front", "cabin")).toBe(false);
    expect(cameraBelongsToLocation("driveway", "cabin")).toBe(true);
    expect(cameraBelongsToLocation("home_aldrich_front", "home")).toBe(true);
    expect(cameraBelongsToLocation("driveway", "home")).toBe(false);
  });

  it("does not hide anything for a location it has no naming rule for", () => {
    expect(cameraBelongsToLocation("driveway", "lake-house")).toBe(true);
    expect(cameraBelongsToLocation("home_aldrich_front", "lake-house")).toBe(true);
  });
});

describe("CameraHealthPanel", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  const metrics = {
    cabin_outside_reolink: { cameraFps: 0, motionGated: false },
    driveway: { cameraFps: 0, motionGated: true },
    home_aldrich_front: { cameraFps: 0, motionGated: true },
  };

  function renderPanel(id) {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ json: () => Promise.resolve(metrics) });
    return render(<CameraHealthPanel locCfg={{ id, label: id, apiBase: "http://api", grafanaUrl: "" }} />);
  }

  it("shows the idle Blink camera as idle and the dead continuous camera as no signal in the Cabin panel", async () => {
    renderPanel("cabin");
    const driveway = (await screen.findByText("driveway")).closest(".camera-health-tile");
    expect(within(driveway).getByText("Idle · waits for motion")).toBeTruthy();
    expect(driveway.className).toContain("camera-health-idle");
    const reolink = screen.getByText("cabin_outside_reolink").closest(".camera-health-tile");
    expect(within(reolink).getByText("No signal")).toBeTruthy();
    expect(screen.queryByText("home_aldrich_front")).toBeNull();
  });

  it("lists the Home camera in the Home panel only", async () => {
    renderPanel("home");
    const aldrich = (await screen.findByText("home_aldrich_front")).closest(".camera-health-tile");
    expect(within(aldrich).getByText("Idle · waits for motion")).toBeTruthy();
    expect(screen.queryByText("driveway")).toBeNull();
  });
});

// Sprint 2's native replacement for the Open WebUI interim UI -- talks to
// POST /api/helpdesk/ask, which does its own retrieval + Ollama generation
// server-side, so this panel is display-only. D5 (docs/ontology/DECISIONS.md)
// requires each answer's source provenance be visible, not just used
// internally -- covered below.
describe("HelpdeskPanel", () => {
  afterEach(() => cleanup());

  function renderPanel() {
    return render(
      <AppContext.Provider value={{ locationCfg: { apiBase: "http://cabin-hub:8090" } }}>
        <HelpdeskPanel />
      </AppContext.Provider>
    );
  }

  it("shows the empty state before any question is asked", () => {
    renderPanel();
    expect(screen.getByText(/No questions yet/)).toBeTruthy();
  });

  // Found 2026-09-04 (direct user report): every question 401'd since
  // /api/helpdesk/** was gated (WSJF #8, 2026-09-03) because this panel
  // used a plain fetch() with no Authorization header at all -- not a
  // regression from this session's CabinSession work, just never wired.
  it("asks through auth.authedFetch when an auth prop is provided, not the global fetch", async () => {
    const authedFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ answer: "Answered via authedFetch.", sources: [] }),
    });
    const globalFetch = vi.fn();
    vi.stubGlobal("fetch", globalFetch);
    render(
      <AppContext.Provider value={{ locationCfg: { apiBase: "http://cabin-hub:8090" } }}>
        <HelpdeskPanel auth={{ signedIn: true, authedFetch }} />
      </AppContext.Provider>
    );

    fireEvent.change(screen.getByPlaceholderText("Ask a question…"), { target: { value: "Is the CO sensor online?" } });
    fireEvent.click(screen.getByRole("button", { name: /Ask/ }));

    expect(await screen.findByText("Answered via authedFetch.")).toBeTruthy();
    expect(authedFetch).toHaveBeenCalledWith("http://cabin-hub:8090/api/helpdesk/ask", expect.objectContaining({ method: "POST" }));
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it("shows a sign-in prompt instead of the chat UI when auth is provided but not signed in", () => {
    render(
      <AppContext.Provider value={{ locationCfg: { apiBase: "http://cabin-hub:8090" } }}>
        <HelpdeskPanel auth={{ signedIn: false, signIn: () => {} }} />
      </AppContext.Provider>
    );

    expect(screen.getByText(/Sign in to ask Tiny Helpdesk a question/)).toBeTruthy();
    expect(screen.getByText("Sign in with Google")).toBeTruthy();
    expect(screen.queryByPlaceholderText("Ask a question…")).toBeFalsy();
  });

  it("submits the question, renders the answer, and shows a Verified badge for a manually_curated source", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        question: "What happens during a freeze?",
        answer: "The main water valve shuts off automatically.",
        sources: [{
          entityRef: "z2m-main_water_valve", chunkType: "TROUBLESHOOTING",
          content: "freeze detail", source: "MANUALLY_CURATED", generatedAt: "2026-08-30T00:00:00Z",
        }],
        answeredByModel: true,
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPanel();

    fireEvent.change(screen.getByPlaceholderText("Ask a question…"), { target: { value: "What happens during a freeze?" } });
    fireEvent.click(screen.getByRole("button", { name: /Ask/ }));

    expect(fetchMock).toHaveBeenCalledWith("http://cabin-hub:8090/api/helpdesk/ask", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ question: "What happens during a freeze?" }),
    }));
    expect(await screen.findByText("The main water valve shuts off automatically.")).toBeTruthy();
    expect(await screen.findByText(/✓ Verified/)).toBeTruthy();
    expect(screen.getByText(/z2m-main_water_valve/)).toBeTruthy();
  });

  it("shows Auto-generated (not Verified) for an auto_generated source", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        answer: "It's a SONOFF temperature sensor.",
        sources: [{ entityRef: "z2m-temp_kitchen", chunkType: "DESCRIPTION", content: "x", source: "AUTO_GENERATED" }],
        answeredByModel: true,
      }),
    }));
    renderPanel();

    fireEvent.change(screen.getByPlaceholderText("Ask a question…"), { target: { value: "What is the kitchen sensor?" } });
    fireEvent.click(screen.getByRole("button", { name: /Ask/ }));

    expect(await screen.findByText(/Auto-generated/)).toBeTruthy();
    expect(screen.queryByText(/✓ Verified/)).toBeNull();
  });

  it("labels a reviewed-document source as such, not as Verified or Auto-generated", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        answer: "An empty card is not proof nobody was there.",
        sources: [{
          entityRef: "doc:ai-assistant/user-guide/operations.md#capability-map", chunkType: "DESCRIPTION",
          content: "## Capability map", source: "REVIEWED_DOCUMENT",
        }],
        answeredByModel: true,
      }),
    }));
    renderPanel();

    fireEvent.change(screen.getByPlaceholderText("Ask a question…"), { target: { value: "Camera card empty?" } });
    fireEvent.click(screen.getByRole("button", { name: /Ask/ }));

    expect(await screen.findByText(/Reviewed doc/)).toBeTruthy();
    expect(screen.getByText(/operations\.md#capability-map/)).toBeTruthy();
    expect(screen.queryByText(/✓ Verified/)).toBeNull();
    expect(screen.queryByText(/Auto-generated/)).toBeNull();
  });

  it("does not report an outage when Ask found no matching information", async () => {
    const answer = "I don't have any information about that yet.";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ answer, sources: [], answeredByModel: false, answeredByGuide: false }),
    }));
    renderPanel();
    fireEvent.change(screen.getByPlaceholderText("Ask a question…"), { target: { value: "What is the warranty?" } });
    fireEvent.click(screen.getByRole("button", { name: /Ask/ }));
    expect(await screen.findByText(answer)).toBeTruthy();
    expect(screen.queryByText(/wasn't reachable|From the reviewed guide/)).toBeNull();
  });

  it("identifies a direct guide answer without the outage warning", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ answer: "Use Reset Filters.", answeredByModel: false, answeredByGuide: true }),
    }));
    renderPanel();
    fireEvent.change(screen.getByPlaceholderText("Ask a question…"), { target: { value: "How do I reset device filters?" } });
    fireEvent.click(screen.getByRole("button", { name: /Ask/ }));
    expect(await screen.findByText("From the reviewed guide")).toBeTruthy();
    expect(screen.queryByText(/wasn't reachable/)).toBeNull();
  });

  it("shows the fallback note when Ollama wasn't reachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        answer: "raw retrieved facts",
        sources: [{ entityRef: "z2m-temp_kitchen", chunkType: "DESCRIPTION", content: "x", source: "AUTO_GENERATED" }],
        answeredByModel: false,
      }),
    }));
    renderPanel();

    fireEvent.change(screen.getByPlaceholderText("Ask a question…"), { target: { value: "anything" } });
    fireEvent.click(screen.getByRole("button", { name: /Ask/ }));

    expect(await screen.findByText(/wasn't reachable/)).toBeTruthy();
  });

  it("shows an error message when the request fails, without crashing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500, text: async () => "server error" }));
    renderPanel();

    fireEvent.change(screen.getByPlaceholderText("Ask a question…"), { target: { value: "anything" } });
    fireEvent.click(screen.getByRole("button", { name: /Ask/ }));

    expect(await screen.findByText("server error")).toBeTruthy();
  });

  it("does not submit an empty or whitespace-only question", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderPanel();

    fireEvent.change(screen.getByPlaceholderText("Ask a question…"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: /Ask/ }));

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// Sprint 5 WSJF #3 (r7 handover): confirm() wiring + the frontend "Pending
// Import" surface. PlatformImportFlow/PendingImportRow are exported the
// same way DmDeviceRow/DmRemoveView are, for direct testing rather than
// through the full DeviceManagerPanel (which would need candidates/
// previously-exposed/devices endpoints all mocked just to reach this one
// sub-flow).
describe("PlatformImportFlow", () => {
  afterEach(cleanup);

  function mockAuth({ records = [], types = ["TEMPERATURE_SENSOR", "MOTION_SENSOR"], proposalsResponse } = {}) {
    return { authedFetch: vi.fn((url) => {
      if (url.includes("/api/platform-import/records")) {
        return Promise.resolve({ ok: true, json: async () => records });
      }
      if (url.includes("/api/devices/meta/types")) {
        return Promise.resolve({ ok: true, json: async () => ({ types }) });
      }
      if (url.includes("/proposals")) {
        return Promise.resolve(proposalsResponse || { ok: true, json: async () => [] });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    }) };
  }

  it("shows the empty state when there are no pending imports for the selected platform", async () => {
    const auth = mockAuth({ records: [] });

    render(<PlatformImportFlow onBack={() => {}} auth={auth} />);

    expect(await screen.findByText(/No pending SmartThings imports/)).toBeTruthy();
  });

  it("lists only unconfirmed records for the currently selected platform", async () => {
    const auth = mockAuth({ records: [
      { platform: "smartthings", originalId: "1", originalName: "Kitchen Temp", originalLocation: "Kitchen", confirmedEntityId: null },
      { platform: "smartthings", originalId: "2", originalName: "Already Done", originalLocation: "Kitchen", confirmedEntityId: "smartthings-already_done" },
      { platform: "ring", originalId: "3", originalName: "Front Doorbell", originalLocation: "Front", confirmedEntityId: null },
    ] });

    render(<PlatformImportFlow onBack={() => {}} auth={auth} />);

    expect(await screen.findByText("Kitchen Temp")).toBeTruthy();
    expect(screen.queryByText("Already Done")).toBeFalsy();
    expect(screen.queryByText("Front Doorbell")).toBeFalsy();
  });

  it("switching the platform dropdown re-filters the list", async () => {
    const auth = mockAuth({ records: [
      { platform: "smartthings", originalId: "1", originalName: "Kitchen Temp", originalLocation: "Kitchen", confirmedEntityId: null },
      { platform: "ring", originalId: "3", originalName: "Front Doorbell", originalLocation: "Front", confirmedEntityId: null },
    ] });

    render(<PlatformImportFlow onBack={() => {}} auth={auth} />);
    expect(await screen.findByText("Kitchen Temp")).toBeTruthy();

    fireEvent.change(screen.getByRole("combobox", { name: /Platform/i }), { target: { value: "ring" } });

    expect(await screen.findByText("Front Doorbell")).toBeTruthy();
    expect(screen.queryByText("Kitchen Temp")).toBeFalsy();
  });

  it("shows a live-fetch error inline instead of throwing, e.g. no OAuth credential set up yet", async () => {
    const auth = mockAuth({
      records: [],
      proposalsResponse: { ok: false, status: 500, json: async () => ({ error: "No SmartThings OAuth credential in Vaultwarden (smartthings_oauth) -- complete OAuth first" }) },
    });
    render(<PlatformImportFlow onBack={() => {}} auth={auth} />);
    await screen.findByText(/No pending SmartThings imports/);

    fireEvent.click(screen.getByRole("button", { name: /Fetch devices from SmartThings/ }));

    expect(await screen.findByText(/No SmartThings OAuth credential/)).toBeTruthy();
  });

  it("shows an administrator-required message rather than a raw error on 403", async () => {
    const auth = { authedFetch: vi.fn(() => Promise.resolve({ ok: false, status: 403, json: async () => ({}) })) };

    render(<PlatformImportFlow onBack={() => {}} auth={auth} />);

    expect(await screen.findByText("Administrator access required")).toBeTruthy();
  });
});

describe("PendingImportRow", () => {
  afterEach(cleanup);

  const record = { originalId: "1", originalName: "Kitchen Temp", originalLocation: "Kitchen" };
  const deviceTypes = ["TEMPERATURE_SENSOR", "MOTION_SENSOR"];

  it("pre-fills a slugified entity ID and the original name", () => {
    render(<PendingImportRow record={record} platform="smartthings" deviceTypes={deviceTypes}
      expanded={true} onToggle={() => {}} onConfirmed={() => {}} doFetch={vi.fn()} apiBase="http://cabin" />);

    expect(screen.getByDisplayValue("smartthings-kitchen_temp")).toBeTruthy();
    expect(screen.getByDisplayValue("Kitchen Temp")).toBeTruthy();
  });

  it("does not render the confirm form until expanded", () => {
    render(<PendingImportRow record={record} platform="smartthings" deviceTypes={deviceTypes}
      expanded={false} onToggle={() => {}} onConfirmed={() => {}} doFetch={vi.fn()} apiBase="http://cabin" />);

    expect(screen.queryByLabelText(/Entity ID/)).toBeFalsy();
  });

  it("confirm is disabled until a type is chosen", () => {
    render(<PendingImportRow record={record} platform="smartthings" deviceTypes={deviceTypes}
      expanded={true} onToggle={() => {}} onConfirmed={() => {}} doFetch={vi.fn()} apiBase="http://cabin" />);

    expect(screen.getByRole("button", { name: "Confirm as Device" }).disabled).toBe(true);
  });

  it("submits exactly the confirmed fields and calls onConfirmed on success", async () => {
    const doFetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ deviceId: "smartthings-kitchen_temp", deviceLifecycle: "CANDIDATE" }) });
    const onConfirmed = vi.fn();
    render(<PendingImportRow record={record} platform="smartthings" deviceTypes={deviceTypes}
      expanded={true} onToggle={() => {}} onConfirmed={onConfirmed} doFetch={doFetch} apiBase="http://cabin" />);

    fireEvent.change(screen.getByLabelText(/Type/), { target: { value: "TEMPERATURE_SENSOR" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm as Device" }));

    await waitFor(() => expect(onConfirmed).toHaveBeenCalled());
    expect(doFetch).toHaveBeenCalledWith("http://cabin/api/platform-import/smartthings/confirm", expect.objectContaining({ method: "POST" }));
    const body = JSON.parse(doFetch.mock.calls[0][1].body);
    expect(body).toEqual({ originalId: "1", entityId: "smartthings-kitchen_temp", name: "Kitchen Temp", type: "TEMPERATURE_SENSOR", location: "cabin" });
  });

  it("shows the server's error inline on a 409 conflict instead of throwing, e.g. already confirmed", async () => {
    const doFetch = vi.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({ error: "Already confirmed", entityId: "smartthings-kitchen_temp" }) });
    render(<PendingImportRow record={record} platform="smartthings" deviceTypes={deviceTypes}
      expanded={true} onToggle={() => {}} onConfirmed={() => {}} doFetch={doFetch} apiBase="http://cabin" />);

    fireEvent.change(screen.getByLabelText(/Type/), { target: { value: "TEMPERATURE_SENSOR" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm as Device" }));

    expect(await screen.findByText("Already confirmed")).toBeTruthy();
  });
});

// Security & Presence topic: per-day motion history from
// GET /api/presence/activity (OCCUPANCY_SENSOR_ACTIVATED/CLEARED edges).
describe("formatActiveTime / formatDaysSince / formatPresenceDay", () => {
  it("formats active time in whole minutes, then hours", () => {
    expect(formatActiveTime(0)).toBe("0 min");
    expect(formatActiveTime(0.4)).toBe("<1 min");
    expect(formatActiveTime(12.4)).toBe("12 min");
    expect(formatActiveTime(60)).toBe("1 h");
    expect(formatActiveTime(125)).toBe("2 h 5 min");
  });

  it("phrases days since last activity", () => {
    expect(formatDaysSince(0)).toBe("today");
    expect(formatDaysSince(1)).toBe("yesterday");
    expect(formatDaysSince(45)).toBe("45 days ago");
  });

  it("shows the server's calendar date whatever the browser zone is", () => {
    expect(formatPresenceDay("2026-09-14")).toBe("Mon, Sep 14");
    expect(formatPresenceDay("2026-09-01")).toBe("Tue, Sep 1");
  });
});

describe("PresenceActivityView", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const hours = Array(24).fill(0);
  hours[9] = 2; hours[10] = 1;
  const payload = (over = {}) => ({
    generatedAt: "2026-09-15T18:00:00Z", timezone: "America/Chicago", days: 3, visitGapMinutes: 30,
    sensors: [{
      deviceId: "z2m-motion_entry", name: "Entry Motion", location: "cabin", battery: 87,
      lastSeen: "2026-09-15T17:59:00Z", lastActivation: "2026-09-15T15:00:00Z", daysSinceLastActivity: 0,
      totals: { activations: 3, visits: 2, activeMinutes: 4, activeDays: 2, days: 3 },
      byDay: [
        { date: "2026-09-13", activations: 0, visits: 0, activeMinutes: 0, firstAt: null, lastAt: null },
        { date: "2026-09-14", activations: 2, visits: 1, activeMinutes: 3, firstAt: "2026-09-14T14:00:00Z", lastAt: "2026-09-14T14:05:00Z" },
        { date: "2026-09-15", activations: 1, visits: 1, activeMinutes: 1, firstAt: "2026-09-15T15:00:00Z", lastAt: "2026-09-15T15:00:00Z" },
      ],
      byHour: hours, recent: ["2026-09-15T15:00:00Z"],
    }],
    ...over,
  });
  const ok = (body) => vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body });

  it("shows the sensor's totals, last activity and battery", async () => {
    const { container } = render(<PresenceActivityView apiBase="http://cabin" authedFetch={ok(payload())} />);

    await screen.findByText("Entry Motion");
    const stats = container.querySelector(".presence-stats").textContent;
    expect(stats).toContain("Visits2");
    expect(stats).toContain("Activations3");
    expect(stats).toContain("Active time4 min");
    expect(stats).toContain("Days with activity2 of 3");
    expect(screen.getByText(/Last activity today, 10:00\sAM · 87% battery/)).toBeTruthy();
  });

  it("draws one bar per day, zero days included, with the day's detail in the sensor's local time", async () => {
    const { container } = render(<PresenceActivityView apiBase="http://cabin" authedFetch={ok(payload())} />);
    await screen.findByText("Entry Motion");

    const slots = container.querySelectorAll(".presence-bar-slot");
    expect(slots).toHaveLength(3);
    expect(slots[0].title).toBe("Sun, Sep 13: no activity");
    expect(slots[1].title).toMatch(/^Mon, Sep 14: 1 visit · 2 activations · 3 min · 9:00\sAM–9:05\sAM$/);
    expect(container.querySelectorAll(".presence-bar.zero")).toHaveLength(1);
  });

  it("switching the metric rescales the bars", async () => {
    const { container } = render(<PresenceActivityView apiBase="http://cabin" authedFetch={ok(payload())} />);
    await screen.findByText("Entry Motion");
    const bars = () => container.querySelectorAll(".presence-bar");
    expect(parseFloat(bars()[1].style.height)).toBeCloseTo(100);
    expect(parseFloat(bars()[2].style.height)).toBeCloseTo(100);

    fireEvent.click(screen.getByRole("button", { name: "Active time" }));

    expect(screen.getByRole("button", { name: "Active time" }).getAttribute("aria-pressed")).toBe("true");
    expect(parseFloat(bars()[1].style.height)).toBeCloseTo(100);
    expect(parseFloat(bars()[2].style.height)).toBeCloseTo(33.33, 1);
  });

  it("lights the busiest hour fully and leaves empty hours nearly transparent", async () => {
    const { container } = render(<PresenceActivityView apiBase="http://cabin" authedFetch={ok(payload())} />);
    await screen.findByText("Entry Motion");

    const cells = container.querySelectorAll(".presence-hour");
    expect(cells).toHaveLength(24);
    expect(parseFloat(cells[9].style.opacity)).toBeCloseTo(1);
    expect(parseFloat(cells[3].style.opacity)).toBeLessThan(0.1);
    expect(cells[9].title).toBe("9 AM: 2 activations");
  });

  it("re-fetches when the range changes", async () => {
    const fetchMock = ok(payload());
    render(<PresenceActivityView apiBase="http://cabin" authedFetch={fetchMock} />);
    await screen.findByText("Entry Motion");
    expect(fetchMock).toHaveBeenLastCalledWith("http://cabin/api/presence/activity?days=30");

    fireEvent.change(screen.getByLabelText("Range"), { target: { value: "7" } });

    await waitFor(() => expect(fetchMock).toHaveBeenLastCalledWith("http://cabin/api/presence/activity?days=7"));
  });

  it("lists every day in the day-by-day table, newest first", async () => {
    const { container } = render(<PresenceActivityView apiBase="http://cabin" authedFetch={ok(payload())} />);
    await screen.findByText("Entry Motion");

    const rows = container.querySelectorAll(".presence-day-table tbody tr");
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain("Tue, Sep 15");
    expect(rows[2].textContent).toContain("Sun, Sep 13");
    expect(rows[2].textContent).toContain("—");
  });

  it.each([401, 403])("explains the restriction instead of an empty chart on %i", async (status) => {
    const authedFetch = vi.fn().mockResolvedValue({ ok: false, status, json: async () => ({}) });
    render(<PresenceActivityView apiBase="http://cabin" authedFetch={authedFetch} />);

    expect(await screen.findByText(/limited to signed-in adult household members/)).toBeTruthy();
    expect(screen.queryByText("Entry Motion")).toBeNull();
  });

  it("says so when the request fails", async () => {
    render(<PresenceActivityView apiBase="http://cabin" authedFetch={vi.fn().mockRejectedValue(new Error("down"))} />);

    expect(await screen.findByText(/Could not load motion history/)).toBeTruthy();
  });

  it("says so when no sensor has any recorded activity", async () => {
    render(<PresenceActivityView apiBase="http://cabin" authedFetch={ok(payload({ sensors: [] }))} />);

    expect(await screen.findByText("No motion history recorded yet.")).toBeTruthy();
  });

  it("is what the Security & Presence topic tab of Sensor History shows", async () => {
    const devices = [{ deviceId: "z2m-humid_mech", name: "Mech Room", type: "TEMPERATURE_SENSOR", state: "ONLINE",
      location: "cabin", attributes: { enabled: true, reportsFields: ["humidity"] } }];
    const authedFetch = vi.fn((url) => {
      if (url.includes("/reported-fields")) return Promise.resolve({ ok: true, status: 200, json: async () => ({ "z2m-humid_mech": ["humidity"] }) });
      if (url.includes("/api/presence/activity")) return Promise.resolve({ ok: true, status: 200, json: async () => payload() });
      return Promise.resolve({ ok: true, status: 200, json: async () => [] });
    });
    render(<SensorHistoryPanel devices={devices} apiBase="http://cabin" tempUnit="F" authedFetch={authedFetch} />);

    fireEvent.click(await screen.findByRole("tab", { name: "Security & Presence" }));

    expect(await screen.findByText("Entry Motion")).toBeTruthy();
    expect(authedFetch).toHaveBeenCalledWith("http://cabin/api/presence/activity?days=30");
  });
});

// One backend can serve several locations' sensors, so a location's Monitoring
// view asks for only its own.
describe("PresenceActivityView location scope", () => {
  afterEach(() => cleanup());
  const empty = { generatedAt: "2026-09-19T18:00:00Z", timezone: "America/Chicago", days: 30, visitGapMinutes: 30, sensors: [] };
  const ok = () => vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => empty });

  it("adds the location to the request when it has one", async () => {
    const fetchMock = ok();
    render(<PresenceActivityView apiBase="http://cabin" location="home" authedFetch={fetchMock} />);

    await screen.findByText("No motion history recorded yet.");
    expect(fetchMock).toHaveBeenLastCalledWith("http://cabin/api/presence/activity?days=30&location=home");
  });

  it("keeps the location on a range change", async () => {
    const fetchMock = ok();
    render(<PresenceActivityView apiBase="http://cabin" location="cabin" authedFetch={fetchMock} />);
    await screen.findByText("No motion history recorded yet.");

    fireEvent.change(screen.getByLabelText("Range"), { target: { value: "7" } });

    await waitFor(() => expect(fetchMock).toHaveBeenLastCalledWith("http://cabin/api/presence/activity?days=7&location=cabin"));
  });

  it("is passed down from Sensor History's location", async () => {
    const devices = [{ deviceId: "z2m-humid_mech", name: "Mech Room", type: "TEMPERATURE_SENSOR", state: "ONLINE",
      location: "cabin", attributes: { enabled: true, reportsFields: ["humidity"] } }];
    const authedFetch = vi.fn((url) => {
      if (url.includes("/reported-fields")) return Promise.resolve({ ok: true, status: 200, json: async () => ({ "z2m-humid_mech": ["humidity"] }) });
      if (url.includes("/api/presence/activity")) return Promise.resolve({ ok: true, status: 200, json: async () => empty });
      return Promise.resolve({ ok: true, status: 200, json: async () => [] });
    });
    render(<SensorHistoryPanel devices={devices} apiBase="http://cabin" location="cabin" tempUnit="F" authedFetch={authedFetch} />);

    fireEvent.click(await screen.findByRole("tab", { name: "Security & Presence" }));

    await waitFor(() => expect(authedFetch).toHaveBeenCalledWith("http://cabin/api/presence/activity?days=30&location=cabin"));
  });
});

// Alert History only lists what is active right now; the closest thing to a
// history screen is Status Checks (Rules & Alerts), so the tab points there.
describe("SensorHistoryPanel Alert History link", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const devices = [{ deviceId: "z2m-humid_mech", name: "Mech Room", type: "TEMPERATURE_SENSOR", state: "ONLINE",
    location: "cabin", attributes: { enabled: true, reportsFields: ["humidity"] } }];
  const stubFetch = () => vi.stubGlobal("fetch", vi.fn((url) => {
    if (url.includes("/reported-fields")) return Promise.resolve({ ok: true, json: async () => ({ "z2m-humid_mech": ["humidity"] }) });
    if (url.includes("/alerts/active")) return Promise.resolve({ ok: true, json: async () => ({ alerts: [] }) });
    return Promise.resolve({ ok: true, json: async () => ({}) });
  }));

  const tab = name => screen.getByRole("tab", { name });
  function renderHistory(fields, signedIn = true) {
    const authedFetch = vi.fn(async url => {
      if (url.includes("/reported-fields")) return fields();
      if (url.includes("/presence/activity") || !signedIn) return { ok: false, status: 403 };
      return { ok: true, json: async () => url.includes("/alerts/history") ? [] : {} };
    });
    render(<SensorHistoryPanel devices={devices} apiBase="http://cabin" location="cabin"
      tempUnit="F" authedFetch={authedFetch} signedIn={signedIn} />);
    return authedFetch;
  }

  it("retries chart fields once and keeps the selected tab during recovery", async () => {
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const fields = vi.fn().mockResolvedValueOnce({ ok: false, status: 500 }).mockReturnValue(pending);
    renderHistory(fields);
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(retry.tabIndex).toBe(0);
    fireEvent.click(retry);
    expect(screen.getByText(/loading chart fields/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    fireEvent.click(tab(/alert history/i));
    await act(async () => finish({ ok: true, json: async () => ({ "z2m-humid_mech": ["humidity"] }) }));
    expect(tab(/alert history/i).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(tab(/comfort & air/i));
    expect(await screen.findByText("Humidity", { selector: "option" })).toBeTruthy();
    expect(fields).toHaveBeenCalledTimes(2);
  });

  it("keeps the chosen history tab when chart fields arrive after rapid switches", async () => {
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const fetcher = renderHistory(() => pending);
    expect(screen.getByText(/loading chart fields/i)).toBeTruthy();
    expect(fetcher.mock.calls.some(([url]) => url.includes("/alerts/history"))).toBe(false);
    fireEvent.click(tab(/security & presence/i));
    fireEvent.click(tab(/alert history/i));
    expect(screen.getByRole("combobox", { name: /alert history range/i })).toBeTruthy();
    await act(async () => finish({ ok: true, json: async () => ({ "z2m-humid_mech": ["humidity"] }) }));
    expect(tab(/alert history/i).getAttribute("aria-selected")).toBe("true");
    expect(fetcher.mock.calls.some(([url]) => url.includes("/alerts/history"))).toBe(true);
    fireEvent.click(tab(/comfort & air/i));
    expect(await screen.findByText("Humidity", { selector: "option" })).toBeTruthy();
  });

  it.each([
    ["network failure", () => Promise.reject(new Error("offline")), /could not load chart fields/i],
    ["HTTP error", () => ({ ok: false, status: 500, json: async () => ({}) }), /could not load chart fields/i],
    ["invalid fields", () => ({ ok: true, json: async () => ({ "z2m-humid_mech": "bad" }) }), /could not load chart fields/i],
    ["no fields", () => ({ ok: true, json: async () => ({}) }), /no devices at this location/i],
  ])("keeps independent tabs and respects presence access with %s", async (_, fields, message) => {
    renderHistory(fields);
    expect(await screen.findByText(message)).toBeTruthy();
    fireEvent.click(tab(/security & presence/i));
    expect(await screen.findByText(/limited to signed-in adult/i)).toBeTruthy();
    fireEvent.click(tab(/alert history/i));
    expect(await screen.findByRole("combobox", { name: /alert history range/i })).toBeTruthy();
  });

  it("keeps the signed-out alert denial distinct from empty history", async () => {
    renderHistory(() => ({ ok: true, json: async () => ({ "z2m-humid_mech": ["humidity"] }) }), false);
    expect(screen.queryByRole("tab", { name: /alert history/i })).toBeNull();
    fireEvent.click(await screen.findByRole("tab", { name: /alert history/i }));
    expect(await screen.findByText(/sign in to see the alert history/i)).toBeTruthy();
  });

  it("sends you to Rules & Alerts, where Status Checks lives, and says what that covers", async () => {
    stubFetch();
    const setActivePanel = vi.fn();
    render(
      <AppContext.Provider value={{ setActivePanel }}>
        <SensorHistoryPanel devices={devices} apiBase="http://cabin" tempUnit="F" />
      </AppContext.Provider>
    );
    fireEvent.click(await screen.findByRole("tab", { name: /alert history/i }));

    expect(await screen.findByText(/everything that has happened is in the log below/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /open status checks/i }));

    expect(setActivePanel).toHaveBeenCalledWith("RULES_ENGINE");
  });

  it("shows no link where there is no app shell to navigate", async () => {
    stubFetch();
    render(<SensorHistoryPanel devices={devices} apiBase="http://cabin" tempUnit="F" />);
    fireEvent.click(await screen.findByRole("tab", { name: /alert history/i }));

    await screen.findByText(/everything that has happened is in the log below/i);
    expect(screen.queryByRole("button", { name: /open status checks/i })).toBeNull();
  });
});

// W-64: the Alert History tab is a real, reviewable log, not just the live
// snapshot -- device conditions, every ignore/snooze/bring-back, and the
// automation alerts already in the event log.
describe("AlertHistoryLog (W-64)", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const entry = (over) => ({
    entryId: "h:1", occurredAt: "2026-10-12T10:00:00Z", alertKey: "device:z2m-leak:missed-checkin", kind: "device",
    deviceId: "z2m-leak", condition: "MISSED_CHECKIN", ruleId: null, severity: "WARN", action: "RAISED",
    actor: null, snoozedUntil: null, title: "Leak sensor missed its check-in window", ...over,
  });
  const json = (body, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => body });
  const devices = [{ deviceId: "z2m-leak", name: "Leak sensor", location: "cabin", attributes: {} }];

  function renderLog({ history = [], silenced = [], signedIn = true, ctx = {}, fetchImpl } = {}) {
    const authedFetch = fetchImpl || vi.fn((url, opts) => {
      if (opts?.method === "DELETE") return json({ ok: true });
      if (url.includes("/api/alerts/history")) return json(history);
      if (url.includes("/api/alerts/acknowledgments")) return json(silenced);
      return json({});
    });
    render(
      <AppContext.Provider value={{ devices, ...ctx }}>
        <AlertHistoryLog devices={devices} location="cabin" authedFetch={authedFetch} signedIn={signedIn} />
      </AppContext.Provider>
    );
    return authedFetch;
  }

  it("lists raises, silencing and automation alerts newest-first with who did what", async () => {
    renderLog({ history: [
      entry({ entryId: "h:3", action: "IGNORED", actor: "nate@example.com", title: null }),
      entry({ entryId: "e:9", kind: "automation", alertKey: "automation:FREEZE_RISK:z2m-leak", ruleId: "FREEZE_RISK",
        title: "Outdoor temperature is near freezing", condition: null }),
      entry({ entryId: "h:1" }),
    ] });

    expect(await screen.findByText("Ignored")).toBeTruthy();
    expect(screen.getByText("by nate@example.com")).toBeTruthy();
    expect(screen.getByText(/outdoor temperature is near freezing — leak sensor/i)).toBeTruthy();
    expect(screen.getByText("Leak sensor missed its check-in window")).toBeTruthy();
    expect(screen.getAllByText("Raised")).toHaveLength(2);
  });

  it("asks for the range it was set to", async () => {
    const authedFetch = renderLog();
    await waitFor(() => expect(authedFetch).toHaveBeenCalledWith(expect.stringContaining("/api/alerts/history?window=7d")));

    fireEvent.change(screen.getByLabelText("Alert history range"), { target: { value: "30d" } });

    await waitFor(() => expect(authedFetch).toHaveBeenCalledWith(expect.stringContaining("window=30d")));
  });

  it.each([200, 403, 500])("ignores a late %s response for a previous history range", async status => {
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    renderLog({ fetchImpl: vi.fn(url => {
      if (url.includes("window=7d")) return pending;
      if (url.includes("window=30d")) return json([entry({ title: "Current range" })]);
      return json([]);
    }) });
    fireEvent.change(screen.getByLabelText("Alert history range"), { target: { value: "30d" } });
    expect(await screen.findByText("Current range")).toBeTruthy();
    await act(async () => { finish(await json([entry({ title: "Previous range" })], status)); });
    expect(screen.queryByText("Current range")).toBeTruthy();
    expect(screen.queryByText("Previous range")).toBeNull();
    expect(screen.queryByText(/sign in to see the alert history|HTTP 500/i)).toBeNull();
  });

  it("says to sign in instead of showing an empty log when the server refuses", async () => {
    renderLog({ fetchImpl: vi.fn((url) => url.includes("/history") ? json({}, 401) : json([])) });

    expect(await screen.findByText(/sign in to see the alert history/i)).toBeTruthy();
    expect(screen.queryByText(/nothing recorded in this range/i)).toBeNull();
  });

  it("offers Un-ignore for a silenced alert and sends the DELETE", async () => {
    const authedFetch = renderLog({ silenced: [
      { alertKey: "device:z2m-leak:missed-checkin", mode: "IGNORED", snoozedUntil: null, acknowledgedBy: "nate@example.com" },
    ] });

    fireEvent.click(await screen.findByRole("button", { name: "Un-ignore" }));

    await waitFor(() => expect(authedFetch).toHaveBeenCalledWith(
      expect.stringContaining("/api/alerts/acknowledgments/device%3Az2m-leak%3Amissed-checkin"), { method: "DELETE" }));
  });

  it("refreshes the current range when an earlier Un-ignore finishes", async () => {
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    let cleared = false;
    renderLog({ fetchImpl: vi.fn((url, opts) => {
      if (opts?.method === "DELETE") return pending;
      if (url.includes("/acknowledgments")) return json(cleared ? [] : [
        { alertKey: "device:z2m-leak:missed-checkin", mode: "IGNORED" }
      ]);
      if (url.includes("window=30d")) return json([entry({ title: cleared ? "Updated month" : "Current month" })]);
      return json([]);
    }) });
    fireEvent.click(await screen.findByRole("button", { name: "Un-ignore" }));
    fireEvent.change(screen.getByLabelText("Alert history range"), { target: { value: "30d" } });
    expect(await screen.findByText("Current month")).toBeTruthy();
    cleared = true;
    await act(async () => { finish(await json({ ok: true })); });
    expect(await screen.findByText("Updated month")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Un-ignore" })).toBeNull();
  });

  it("does not offer Un-ignore when signed out", async () => {
    renderLog({ signedIn: false, silenced: [
      { alertKey: "device:z2m-leak:missed-checkin", mode: "IGNORED", snoozedUntil: null, acknowledgedBy: "nate@example.com" },
    ] });

    await screen.findByText(/silenced right now/i);
    expect(screen.queryByRole("button", { name: "Un-ignore" })).toBeNull();
  });

  it("opens the device and the workflow behind an entry", async () => {
    const setActivePanel = vi.fn(), setPendingDeviceFocus = vi.fn(), setPendingRulesFocus = vi.fn();
    renderLog({
      ctx: { setActivePanel, setPendingDeviceFocus, setPendingRulesFocus },
      history: [entry({ entryId: "e:5", kind: "automation", alertKey: "automation:WORKFLOW_wf1:z2m-leak",
        ruleId: "WORKFLOW_wf1", title: "Water leak detected", condition: null })],
    });

    fireEvent.click(await screen.findByRole("button", { name: "Open device" }));
    expect(setPendingDeviceFocus).toHaveBeenCalledWith("z2m-leak");
    expect(setActivePanel).toHaveBeenLastCalledWith("DEVICE_MANAGER");

    fireEvent.click(screen.getByRole("button", { name: "Open workflow" }));
    expect(setPendingRulesFocus).toHaveBeenCalledWith({ kind: "workflow", id: "wf1" });
    expect(setActivePanel).toHaveBeenLastCalledWith("RULES_ENGINE");
  });

  it("hides entries for a device that belongs to the other location", async () => {
    renderLog({
      ctx: { devices: [...devices, { deviceId: "home-cam", name: "Home cam", location: "home", attributes: {} }] },
      history: [entry({ entryId: "h:1" }), entry({ entryId: "h:2", deviceId: "home-cam", title: "Home cam is quiet" })],
    });

    expect(await screen.findByText("Leak sensor missed its check-in window")).toBeTruthy();
    expect(screen.queryByText("Home cam is quiet")).toBeNull();
  });
});

describe("alertRulesTarget (W-64)", () => {
  it("maps a workflow notification back to its workflow", () => {
    expect(alertRulesTarget("WORKFLOW_wf-1")).toEqual({ kind: "workflow", id: "wf-1" });
  });
  it("gives a failed command confirmation no workflow to open", () => {
    expect(alertRulesTarget("WORKFLOW_UNCONFIRMED_exec-9")).toBeNull();
  });
  it("treats any other id as a built-in rule, and nothing as nothing", () => {
    expect(alertRulesTarget("FREEZE_RISK")).toEqual({ kind: "rule", id: "FREEZE_RISK" });
    expect(alertRulesTarget(undefined)).toBeNull();
  });
});

// A control that is open or on carries the theme's selection glow, so the open
// History toggle has to say it is open (class for the glow, aria for readers).
describe("workflow History toggle shows when it is open", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => [] }));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("is not marked open until pressed, and is marked open while the list shows", async () => {
    render(<WorkflowRulesCard workflows={[
      { workflowId: "wf-1", name: "Leak shutoff", location: "cabin", enabled: true,
        triggerDeviceId: "z2m-leak_mech_room", actions: [{ targetDeviceId: "z2m-main_water_valve" }] },
    ]} />);
    const toggle = screen.getByRole("button", { name: "History" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.className).not.toContain("btn-ghost-active");

    fireEvent.click(toggle);

    const open = await screen.findByRole("button", { name: "Hide history" });
    expect(open.getAttribute("aria-expanded")).toBe("true");
    expect(open.className).toContain("btn-ghost-active");
  });
});

// Config > Platform lists everything versioned (platform-specs.yaml, served by
// GET /api/system/platform-info as `specs`), not just five live integrations.
describe("FamilyConfigPanel — Platform specs", () => {
  afterEach(cleanup);

  const specs = {
    total: 6,
    counts: { pinned: 2, series: 1, floating: 2, unmanaged: 1 },
    groups: [
      { id: "runtimes", label: "Languages, runtimes and base images", items: [
        { id: "rt.java", name: "Java", declared: "21", track: "series", running: "21.0.11+10-LTS", liveProbe: true, locked: null, sources: [], note: "Compiler level." },
        { id: "rt.node", name: "Node.js", declared: "20-alpine", track: "series", running: null, liveProbe: false, locked: null, sources: [], note: "Node 20 reached end of life in April 2026." },
      ] },
      { id: "services", label: "Services (containers)", items: [
        { id: "svc.kafka", name: "Apache Kafka (Confluent Platform)", declared: "7.6.1", track: "pinned", running: null, liveProbe: false, locked: null, sources: [], note: null },
        { id: "svc.node-red", name: "Node-RED", declared: "latest", track: "floating", running: null, liveProbe: false, locked: null, sources: [], note: null },
        { id: "svc.home-assistant", name: "Home Assistant", declared: "stable", track: "floating", running: null, liveProbe: true, locked: null, sources: [], note: null },
      ] },
      { id: "frontend-libs", label: "UI libraries (npm)", items: [
        { id: "fe.react", name: "React", declared: "latest", track: "floating", running: null, liveProbe: false, locked: "19.2.8", sources: [], note: null },
      ] },
      { id: "host", label: "Host and tooling (not pinned in Git)", items: [
        { id: "host.docker", name: "Docker Engine", declared: "not pinned in Git", track: "unmanaged", running: null, liveProbe: false, locked: null, sources: [], note: "Check with: docker version." },
      ] },
    ],
  };

  function renderPanel(body) {
    const authedFetch = vi.fn((url) => url.includes("/api/system/platform-info")
      ? Promise.resolve({ ok: true, json: async () => body })
      : Promise.resolve({ ok: true, json: async () => [] }));
    return render(
      <AppContext.Provider value={{ config: {}, locationCfg: { haUrl: "http://cabin-hub:8123" } }}>
        <FamilyConfigPanel auth={{ authedFetch }} />
      </AppContext.Provider>
    );
  }
  const withSpecs = { versions: {}, specs, hardware: [], aiDisclosure: null };

  it("lists the backend's languages, runtimes, services and host tooling under their own headings", async () => {
    renderPanel(withSpecs);

    expect(await screen.findByText("Apache Kafka (Confluent Platform)")).toBeTruthy();
    for (const heading of ["Languages, runtimes and base images", "Services (containers)", "UI libraries (npm)", "Host and tooling (not pinned in Git)"]) {
      expect(screen.getByText(heading)).toBeTruthy();
    }
    expect(screen.getByText("Node.js")).toBeTruthy();
    expect(screen.getByText("Node-RED")).toBeTruthy();
    expect(screen.getByText("Docker Engine")).toBeTruthy();
  });

  it("shows the running version when the backend could ask, with what is declared beside it, and says so when it could not", async () => {
    renderPanel(withSpecs);
    await screen.findByText("Java");

    const java = screen.getByText("Java").closest("tr");
    expect(within(java).getByText("21.0.11+10-LTS")).toBeTruthy();
    expect(within(java).getByText("declared 21")).toBeTruthy();
    // Asked (a probe exists) and got nothing back:
    expect(within(screen.getByText("Home Assistant").closest("tr")).getByText("not reachable now")).toBeTruthy();
    // Nothing to ask: just what Git declares, no "not reachable" claim.
    const kafka = screen.getByText("Apache Kafka (Confluent Platform)").closest("tr");
    expect(within(kafka).getByText("7.6.1")).toBeTruthy();
    expect(within(kafka).queryByText(/not reachable/)).toBeNull();
  });

  it("flags what may need maintenance: floating tags, floating series and host software, but not pinned versions", async () => {
    renderPanel(withSpecs);
    await screen.findByText("Node-RED");

    expect(within(screen.getByText("Node-RED").closest("tr")).getByText("floats")).toBeTruthy();
    expect(within(screen.getByText("Node.js").closest("tr")).getByText("patches float")).toBeTruthy();
    expect(within(screen.getByText("Docker Engine").closest("tr")).getByText("not in Git")).toBeTruthy();
    const kafka = screen.getByText("Apache Kafka (Confluent Platform)").closest("tr");
    expect(kafka.querySelector(".meta-chip")).toBeNull();
  });

  it("shows what package-lock.json locks next to a floating npm range", async () => {
    renderPanel(withSpecs);
    const react = (await screen.findByText("React")).closest("tr");

    expect(within(react).getByText("latest")).toBeTruthy();
    expect(within(react).getByText("locked at 19.2.8")).toBeTruthy();
  });

  it("carries the maintenance note under the component name", async () => {
    renderPanel(withSpecs);
    expect(await screen.findByText(/Node 20 reached end of life in April 2026/)).toBeTruthy();
  });

  it("summarises how many components there are and how many float, highlighting the floating count", async () => {
    const { container } = renderPanel(withSpecs);
    await screen.findByText("Node-RED");

    const summary = container.querySelector(".spec-summary");
    expect(summary.textContent).toContain("6 components");
    expect(summary.textContent).toContain("2 pinned");
    expect(summary.textContent).toContain("1 patches float");
    expect(summary.textContent).toContain("2 float on latest");
    expect(summary.textContent).toContain("1 not pinned in Git");
    expect(within(summary).getByText("2 float on latest").className).toContain("spec-chip-warn");
  });

  it("puts each category in a section that can be collapsed, open by default", async () => {
    const { container } = renderPanel(withSpecs);
    await screen.findByText("Node-RED");

    const groups = container.querySelectorAll("details.spec-group");
    expect(groups).toHaveLength(4);
    groups.forEach(g => expect(g.hasAttribute("open")).toBe(true));
  });

  it("still shows the five live versions when the backend predates the full specs", async () => {
    renderPanel({ versions: { homeAssistant: "2026.9.1", ollama: "0.3.12" }, hardware: [], aiDisclosure: null });

    expect(await screen.findByText("2026.9.1")).toBeTruthy();
    expect(screen.getByText("Ollama")).toBeTruthy();
    expect(document.querySelector(".spec-summary")).toBeNull();
  });
});

// 2026-10-12: safety floor + undo for Ignore/Snooze. An open-ended Ignore
// must never hide a CRITICAL condition (same principle as the collapse floor),
// and anything silenced has to stay findable and restorable.
describe("Status Checks — silencing safety floor and restore", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const critical = { alertId: "device:leak_mech_room:device-alarm", sourceDeviceId: "leak_mech_room", location: "cabin",
    severity: "CRITICAL", condition: "DEVICE_ALARM", title: "Mech Room Leak is in alarm", detail: "Water detected." };
  const warn = { alertId: "device:door_front_contact:missed-checkin", sourceDeviceId: "door_front_contact", location: "cabin",
    severity: "WARN", condition: "MISSED_CHECKIN", title: "Front Door missed check-in", detail: "No report." };

  it("an IGNORED acknowledgment never hides a CRITICAL item, including ones already in the database", () => {
    const items = mergeStatusCheckItems([critical], "cabin", [], [{ alertKey: critical.alertId, mode: "IGNORED" }]);
    expect(items).toHaveLength(1);
  });

  it("an explicitly critical time-boxed SNOOZE still hides a CRITICAL item", () => {
    const items = mergeStatusCheckItems([critical], "cabin", [],
      [{ alertKey: critical.alertId, mode: "SNOOZED", acknowledgedSeverity: "CRITICAL", acknowledgedAt: new Date(Date.now()).toISOString(), snoozedUntil: new Date(Date.now() + 3599000).toISOString() }]);
    expect(items).toHaveLength(0);
  });

  it("silencedStatusChecks lists hidden items, a visible CRITICAL-IGNORED one is not 'silenced', and orphaned keys are flagged", () => {
    const acks = [
      { alertKey: warn.alertId, mode: "IGNORED" },
      { alertKey: critical.alertId, mode: "IGNORED" },
      { alertKey: "device:gone:missed-checkin", mode: "IGNORED" },
    ];
    const entries = silencedStatusChecks([critical, warn], [], acks);
    expect(entries.map(e => e.alertKey)).toEqual([warn.alertId, "device:gone:missed-checkin"]);
    expect(entries[0]).toMatchObject({ title: "Front Door missed check-in", active: true });
    expect(entries[1]).toMatchObject({ title: "device:gone:missed-checkin", active: false });
  });

  // Reads by the rest of the panel are not under test and stay unanswered, so they cannot update state after a test ends.
  function renderCard(alerts, acks, authedFetch = vi.fn((url, init) => init?.method
    ? Promise.resolve({ ok: true, json: async () => ({}) }) : new Promise(() => {}))) {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const refreshAlertAcknowledgments = vi.fn();
    render(
      <AppContext.Provider value={{
        activeLocation: "cabin", activeAlertLocations: ["cabin"], activeAlerts: alerts,
        alertAcknowledgments: acks, refreshAlertAcknowledgments,
      }}>
        <RulesPanel auth={{ authedFetch }} />
      </AppContext.Provider>
    );
    return { authedFetch, refreshAlertAcknowledgments };
  }

  it("a CRITICAL row offers no Ignore for now and only the 1 hour snooze", () => {
    renderCard([critical], []);
    fireEvent.click(screen.getByRole("button", { name: "See more" }));

    expect(screen.queryByRole("button", { name: "Ignore for now" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /remind me in/i }));
    expect(screen.getByRole("button", { name: "1 hour" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "1 day" })).toBeNull();
  });

  it("a WARN row still offers Ignore for now and every snooze length", () => {
    renderCard([warn], []);
    fireEvent.click(screen.getByRole("button", { name: "See more" }));

    expect(screen.getByRole("button", { name: "Ignore for now" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /remind me in/i }));
    expect(screen.getByRole("button", { name: "1 month" })).toBeTruthy();
  });

  it("lists silenced checks behind an 'N silenced' toggle and Restore DELETEs the key then refreshes", async () => {
    const { authedFetch, refreshAlertAcknowledgments } = renderCard([warn], [{ alertKey: warn.alertId, mode: "IGNORED" }]);

    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /1 silenced/i }));
    expect(screen.getByText("Front Door missed check-in")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));

    await waitFor(() => expect(authedFetch.mock.calls.find(([url]) => url.includes("/api/alerts/acknowledgments/"))).toBeTruthy());
    const [url, options] = authedFetch.mock.calls.find(([u]) => u.includes("/api/alerts/acknowledgments/"));
    expect(url).toContain(encodeURIComponent(warn.alertId));
    expect(options.method).toBe("DELETE");
    await waitFor(() => expect(refreshAlertAcknowledgments).toHaveBeenCalled());
  });

  it("with everything silenced, the empty state says so instead of claiming nothing is wrong", () => {
    renderCard([warn], [{ alertKey: warn.alertId, mode: "IGNORED" }]);

    expect(screen.getByText(/1 silenced by you/i)).toBeTruthy();
    expect(screen.queryByText(/built-in safety rules are watching/i)).toBeNull();
  });
});


// W-62 (Nate, 2026-10-13): the disk alert's Act step is a Trim control: how many
// newest nightly copies to keep, what that frees, what the disk would be, then Go.
describe("Trim old backups", () => {
  const GB = 1024 ** 3;
  const snaps = (n, bytes) => Array.from({ length: n }, (_, i) => ({ name: `2026-01-${String(i + 1).padStart(2, "0")}`, bytes: typeof bytes === "function" ? bytes(i) : bytes }));
  const plan = (over = {}) => ({
    installed: true, pending: false, stale: false, sizesMeasured: true, lastResult: null,
    disk: { usedPercent: 99, freeGb: 18, totalGb: 916 },
    targets: [
      { id: "backups-home", path: "/storage/backups/home", keep: 3, count: 10, snapshots: snaps(10, 50 * GB) },
      { id: "backups-data", path: "/storage/backups/data", keep: 3, count: 4, snapshots: snaps(4, 1 * GB) },
    ],
    ...over,
  });
  const reply = (status, body) => Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });

  it("formatTrimBytes is plain, and says unknown for an unmeasured size", () => {
    expect(formatTrimBytes(350 * GB)).toBe("350 GB");
    expect(formatTrimBytes(12.34 * GB)).toBe("12.3 GB");
    expect(formatTrimBytes(5 * 1024 ** 2)).toBe("5 MB");
    expect(formatTrimBytes(-1)).toBe("unknown");
    expect(formatTrimBytes(null)).toBe("unknown");
  });

  it("trimPreview removes the OLDEST copies, keeps at least one, and says what the disk would be", () => {
    const p = trimPreview(plan().targets, 3, plan().disk);
    expect(p.rows.map(r => [r.id, r.keep, r.remove])).toEqual([["backups-home", 3, 7], ["backups-data", 3, 1]]);
    expect(p.totalBytes).toBe(7 * 50 * GB + 1 * GB);
    expect(p.after.usedPercent).toBe(Math.round(((916 - (18 + 351)) / 916) * 100));
    // 0 or negative is clamped to the newest copy, never to nothing
    expect(trimPreview(plan().targets, 0).rows.every(r => r.keep === 1)).toBe(true);
    // asking to keep more than exists removes nothing
    expect(trimPreview(plan().targets, 50).removeCount).toBe(0);
    // an unmeasured size can't be summed, so it says so instead of guessing
    const u = trimPreview([{ id: "backups-home", snapshots: snaps(5, -1) }], 2, plan().disk);
    expect(u.unknown).toBe(true);
    expect(u.totalBytes).toBeNull();
    expect(u.after).toBeNull();
  });

  it("shows the disk, defaults the slider to the configured keep, and the amount it frees", async () => {
    const fetchMock = vi.fn(() => reply(200, plan()));
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={fetchMock} />);
    expect(await screen.findByText(/Disk now: 99% full, 18 GB free of 916 GB/)).toBeTruthy();
    expect(screen.getByRole("slider").value).toBe("3");
    expect(screen.getByText(/Frees about 351 GB\. The disk would be about 60% full/)).toBeTruthy();
    expect(screen.getByText(/keep 3 of 10, remove 7/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith("http://hub/api/system/storage/trim");
  });

  it("moving the slider changes what it says it will free", async () => {
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={() => reply(200, plan())} />);
    const slider = await screen.findByRole("slider");
    fireEvent.change(slider, { target: { value: "1" } });
    expect(screen.getByText(/Frees about 453 GB/)).toBeTruthy();
    fireEvent.change(slider, { target: { value: "10" } });
    expect(screen.getByText(/Nothing to remove at this setting/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Go" }).disabled).toBe(true);
  });

  it("Go sends exactly the keep counts on screen, then waits for the host before saying it is done", async () => {
    let state = plan();
    const fetchMock = vi.fn((url, opts) => {
      if (opts?.method === "POST") { state = plan({ pending: true }); return reply(202, { accepted: true, requestId: "r1" }); }
      return reply(200, state);
    });
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={fetchMock} pollMs={20} />);
    fireEvent.change(await screen.findByRole("slider"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Trimming on the host/ })).toBeTruthy());
    const post = fetchMock.mock.calls.find(c => c[1]?.method === "POST");
    expect(post[0]).toBe("http://hub/api/system/storage/trim");
    expect(JSON.parse(post[1].body)).toEqual({ keep: { "backups-home": 2, "backups-data": 2 } });
    // the host reports back
    state = plan({ disk: { usedPercent: 60, freeGb: 366, totalGb: 916 }, lastResult: { requestId: "r1", ok: true, removed: 10, freedBytes: 350 * GB, output: "done" } });
    expect(await screen.findByText(/Last trim: removed 10 copies, freed 350 GB/, {}, { timeout: 2000 })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Go" })).toBeTruthy();
  });

  it("reports a refusal from the hub instead of pretending it started", async () => {
    const fetchMock = vi.fn((url, opts) => (opts?.method === "POST" ? reply(409, { accepted: false, error: "A trim is already waiting for the host or running" }) : reply(200, plan())));
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={fetchMock} />);
    fireEvent.click(await screen.findByRole("button", { name: "Go" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/already waiting/);
  });

  it("a failed last trim shows the host's reason", async () => {
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={() => reply(200, plan({ lastResult: { requestId: "x", ok: false, removed: 0, freedBytes: 0, output: "tool exited 2: nope" } }))} />);
    expect(await screen.findByText(/Last trim did not finish: tool exited 2: nope/)).toBeTruthy();
  });

  it.each([[403, /Only an administrator can trim storage/], [401, /Sign in to trim storage/]])("a %s is explained", async (status, pattern) => {
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={() => reply(status, {})} />);
    expect((await screen.findByRole("status")).textContent).toMatch(pattern);
  });

  it("says the host service is not installed, with no slider", async () => {
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={() => reply(200, { installed: false, pending: false, disk: null, message: "The host trim service has not produced a plan yet." })} />);
    expect(await screen.findByText(/has not produced a plan yet/)).toBeTruthy();
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it("while sizes are still being measured it says so, and still lets you trim", async () => {
    const unmeasured = plan({ sizesMeasured: false, targets: [{ id: "backups-home", keep: 3, count: 6, snapshots: snaps(6, -1) }] });
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={() => reply(200, unmeasured)} />);
    expect(await screen.findByText(/still measuring folder sizes/)).toBeTruthy();
    expect(screen.getByText(/The amount freed is not measured yet/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Go" }).disabled).toBe(false);
  });

  it("a stale plan is flagged", async () => {
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={() => reply(200, plan({ stale: true }))} />);
    expect(await screen.findByText(/more than 12 hours old/)).toBeTruthy();
  });

  it("the disk alert's Act step is the Trim control, not Open device", async () => {
    vi.stubGlobal("fetch", vi.fn((url) => (String(url).includes("/api/system/storage/trim") ? reply(200, plan()) : new Promise(() => {}))));
    render(
      <AppContext.Provider value={{
        activeLocation: "cabin", activeAlertLocations: ["cabin"], activeAlerts: [],
        automationAlerts: [{
          eventId: "e1", sourceDeviceId: "storage-storage-hdd", severity: "CRITICAL", timestamp: "2026-10-13T12:00:00Z",
          payload: { ruleId: "STORAGE_THRESHOLD", see: "storage-hdd is 99% full (18 GB free of 916 GB)", think: "Crossed the 90% critical line", act: "Trim old nightly backups first" },
        }],
      }}>
        <RulesPanel />
      </AppContext.Provider>
    );
    fireEvent.click(await screen.findByRole("button", { name: "See more" }));
    expect(await screen.findByRole("slider")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /open device/i })).toBeNull();
  });
});


describe("Trim old backups: big-job helper and automatic policy", () => {
  const GB = 1024 ** 3;
  const targets = [
    { id: "backups-home", keep: 3, count: 10, snapshots: Array.from({ length: 10 }, (_, i) => ({ name: `2026-01-${String(i + 1).padStart(2, "0")}`, bytes: 50 * GB })) },
  ];
  const reply = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  const view = (extra = {}) => ({ installed: true, pending: false, stale: false, sizesMeasured: true, lastResult: null,
    disk: { usedPercent: 99, freeGb: 18, totalGb: 916 }, auto: { enabled: true, aboveFull: 70, downTo: 55, floorKeep: 3 }, targets, ...extra });

  it("keepForFreeing picks the most copies it can keep and still free the amount", () => {
    expect(keepForFreeing(targets, 200)).toEqual({ keepN: 6, achievable: true, maxFreeGb: 450 });
    expect(keepForFreeing(targets, 450).keepN).toBe(1);
    expect(keepForFreeing(targets, 1).keepN).toBe(9);
  });

  it("keepForFreeing says plainly when even the minimum is not enough, or sizes are unknown", () => {
    const r = keepForFreeing(targets, 600);
    expect(r.achievable).toBe(false);
    expect(r.keepN).toBe(1);
    expect(r.maxFreeGb).toBe(450);
    expect(keepForFreeing([{ id: "x", snapshots: [{ name: "a", bytes: -1 }, { name: "b", bytes: -1 }] }], 10).keepN).toBeNull();
  });

  it("'Free up at least N GB' moves the slider and the summary follows", async () => {
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={() => reply(view())} />);
    fireEvent.change(await screen.findByLabelText("Gigabytes to free"), { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: "Set the slider" }));
    expect(screen.getByRole("slider").value).toBe("6");
    expect(screen.getByText(/Frees about 200 GB/)).toBeTruthy();
  });

  it("when the target is more than the backups hold, it says what else could free space", async () => {
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={() => reply(view())} />);
    fireEvent.change(await screen.findByLabelText("Gigabytes to free"), { target: { value: "600" } });
    fireEvent.click(screen.getByRole("button", { name: "Set the slider" }));
    expect(screen.getByRole("slider").value).toBe("1");
    expect(screen.getByText(/Even keeping 1 copy of each folder frees only 450 GB/)).toBeTruthy();
    expect(screen.getByText(/recorded-video retention in Frigate/)).toBeTruthy();
  });

  it("states the automatic policy, and when it is off", async () => {
    const { unmount } = render(<StorageTrimWidget apiBase="http://hub" authedFetch={() => reply(view())} />);
    expect(await screen.findByText(/at 70% full the oldest backup copies are removed until the disk is back to 55%.*fewer than 3 per folder/)).toBeTruthy();
    unmount();
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={() => reply(view({ auto: { enabled: false, aboveFull: 70, downTo: 55, floorKeep: 3 } }))} />);
    expect(await screen.findByText(/Automatic trim is turned off on the host/)).toBeTruthy();
  });

  it("an automatic result is labelled, and a floor stop is explained", async () => {
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={() => reply(view({ lastResult: { requestId: "auto-1", ok: true, auto: true, reachedTarget: false, removed: 4, freedBytes: 200 * GB, output: "x" } }))} />);
    expect(await screen.findByText(/Last trim \(automatic\): removed 4 copies, freed 200 GB\. The disk is still above its line/)).toBeTruthy();
  });
});


// 2026-10-13 (Nate): "On the Way" belongs prominently on My Places, and on Monitoring in the
// same place as on Devices (the panel's header actions), not only on Devices.
describe("On the Way is reachable from My Places and Monitoring", () => {
  const devices = [{ deviceId: "z2m-temp_mech_room", name: "Mech room", type: "TEMPERATURE_SENSOR", state: "ONLINE", location: "cabin", attributes: { temperature: 12 } }];
  const okReply = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ accepted: true }) });
  const haCalls = (fn) => fn.mock.calls.filter(call => String(call[0]).includes("/api/ha/services"));

  it("My Places leads with an On the Way card showing the mech room temperature", () => {
    render(<ThemeProvider><AppContext.Provider value={{ devices }}><FamilyHubPanel auth={{}} /></AppContext.Provider></ThemeProvider>);
    const card = screen.getByRole("region", { name: "On the Way" });
    expect(card.textContent).toMatch(/Heading to the cabin\?/);
    expect(card.textContent).toMatch(/now \d+/);
    expect(within(card).getByRole("button", { name: /On the Way/ })).toBeTruthy();
    // it comes before the place cards
    expect(card.compareDocumentPosition(document.querySelector(".family-hub-grid")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("pressing it on My Places turns on the cabin helper and confirms", async () => {
    const authedFetch = vi.fn(okReply);
    render(<ThemeProvider><AppContext.Provider value={{ devices }}><FamilyHubPanel auth={{ authedFetch }} /></AppContext.Provider></ThemeProvider>);
    fireEvent.click(screen.getByRole("button", { name: /On the Way/ }));
    await waitFor(() => expect(haCalls(authedFetch)).toHaveLength(1));
    expect(JSON.parse(haCalls(authedFetch)[0][1].body)).toMatchObject({ domain: "input_boolean", service: "turn_on", entity_id: "input_boolean.on_the_way_to_cabin" });
    expect((await screen.findByRole("status")).textContent).toMatch(/^Sent\. Home Assistant decides whether the heater starts\. Mech room is/);
  });

  it("Monitoring has the same button in its header actions", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const authedFetch = vi.fn(okReply);
    render(
      <ThemeProvider>
        <AppContext.Provider value={{ devices, activeLocation: "cabin", activeProfile: "AT_CABIN", alertAcknowledgments: [], activeAlerts: [], activeAlertLocations: [], automationAlerts: [] }}>
          <MonitoringPanel active={true} auth={{ authedFetch }} />
        </AppContext.Provider>
      </ThemeProvider>
    );
    const header = document.querySelector(".panel-header-bar .header-actions");
    const btn = within(header).getByRole("button", { name: /On the Way/ });
    fireEvent.click(btn);
    await waitFor(() => expect(haCalls(authedFetch)).toHaveLength(1));
    expect(JSON.parse(haCalls(authedFetch)[0][1].body).entity_id).toBe("input_boolean.on_the_way_to_cabin");
  });
});

describe("ZigbeePairingFlow -- the pairing window must not pretend (2026-10-16)", () => {
  afterEach(cleanup);
  function authWithPermitJoin(permitJoin) {
    return {
      authedFetch: vi.fn((url) => url.includes("/permit-join")
        ? permitJoin()
        : Promise.resolve({ ok: true, status: 200, json: async () => [] })),
    };
  }
  function openWindow(auth) {
    render(<ZigbeePairingFlow onBack={() => {}} onDone={() => {}} auth={auth} />);
    fireEvent.click(screen.getByRole("button", { name: /Open pairing window/ }));
  }

  it("starts the countdown when the hub accepts the request", async () => {
    openWindow(authWithPermitJoin(() => Promise.resolve({ ok: true, status: 200, json: async () => ({}) })));
    expect(await screen.findByText(/Pairing window open/)).toBeTruthy();
  });

  it.each([
    [401, /signed out/],
    [403, /read-only/],
    [500, /HTTP 500/],
  ])("says why and does NOT show a countdown when the hub answers %s", async (status, pattern) => {
    openWindow(authWithPermitJoin(() => Promise.resolve({ ok: false, status, json: async () => ({}) })));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(pattern);
    expect(screen.queryByText(/Pairing window open/)).toBeNull();
    expect(screen.getByRole("button", { name: /Open pairing window/ })).toBeTruthy();
  });

  it("says the hub could not be reached when the request itself fails", async () => {
    openWindow(authWithPermitJoin(() => Promise.reject(new Error("network down"))));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/could not be reached/);
    expect(screen.queryByText(/Pairing window open/)).toBeNull();
  });

  it("clears an earlier error when the next attempt succeeds", async () => {
    let first = true;
    const auth = authWithPermitJoin(() => {
      if (first) { first = false; return Promise.resolve({ ok: false, status: 401, json: async () => ({}) }); }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    });
    openWindow(auth);
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: /Open pairing window/ }));
    expect(await screen.findByText(/Pairing window open/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});


// 2026-11-11 (user report): the outside probe looked like an indoor reading, and the airport baseline
// was drawn as a line. A sensor of ours placed outside is dashed and labeled "(outdoor)"; values pulled
// from a weather service are single points (daily high, mean, low), never a line.
describe("outdoor readings are marked and never mistaken for the inside", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const probe = { deviceId: "z2m-temp_outside_lowest", name: "temp_outside_lowest", type: "TEMPERATURE_SENSOR",
    state: "ONLINE", location: "cabin", attributes: { enabled: true, temperature: 1.5, humidity: 60 } };
  const inside = { deviceId: "z2m-temp_kitchen", name: "Kitchen", type: "TEMPERATURE_SENSOR",
    state: "ONLINE", location: "cabin", attributes: { enabled: true, temperature: 20, humidity: 40 } };

  it("isOutdoorDevice: explicit placement wins, otherwise the wording in area, name or id decides", () => {
    expect(isOutdoorDevice(probe)).toBe(true);
    expect(isOutdoorDevice(inside)).toBe(false);
    expect(isOutdoorDevice({ deviceId: "z2m-x", name: "Back deck", attributes: { placement: "outdoor" } })).toBe(true);
    expect(isOutdoorDevice({ deviceId: "z2m-x", name: "Outside wall probe", attributes: { placement: "indoor" } })).toBe(false);
    expect(isOutdoorDevice({ deviceId: "z2m-y", name: "Porch", attributes: { area: "Outdoors" } })).toBe(true);
    expect(isOutdoorDevice({ deviceId: "z2m-z", name: "Outsider door", attributes: {} })).toBe(false);
    expect(isOutdoorDevice(undefined)).toBe(false);
  });

  it("the Monitoring tile for an outdoor probe carries the outdoor flag and its own icon; an indoor one does not", () => {
    const out = kpiTileFor(probe, "F");
    const inn = kpiTileFor(inside, "F");
    expect(out.outdoor).toBe(true);
    expect(inn.outdoor).toBe(false);
    expect(out.icon).not.toBe(inn.icon);
  });

  it("the tile says Outdoor in words", () => {
    render(
      <AppContext.Provider value={{ displayConfigs: {}, devices: [probe, inside] }}>
        <MnSeeView devices={[probe, inside]} activeLocation="cabin" tempUnit="F" toggleTempUnit={() => {}} />
      </AppContext.Provider>
    );
    expect(screen.getAllByText("Outdoor").length).toBe(1);
  });

  const outdoorDay = (day, over = {}) => ({ day, station: "UBE", tempC: 5, dewpointC: 2, rhPct: 77, sampleCount: 70, partial: false,
    tempMinC: -2, tempMaxC: 9, dewpointMinC: -4, dewpointMaxC: 4, rhMinPct: 55, rhMaxPct: 95, ...over });

  it("outdoorBaselineSeries carries the daily low and high beside the mean", () => {
    const s = outdoorBaselineSeries("temperature", { points: [outdoorDay("2026-10-27T00:00:00Z")] });
    expect(s.find(x => x.key === "tempC").byDay["2026-10-27"]).toMatchObject({ value: 5, min: -2, max: 9 });
    expect(s.find(x => x.key === "dewpointC").byDay["2026-10-27"]).toMatchObject({ value: 2, min: -4, max: 4 });
    const h = outdoorBaselineSeries("humidity", { points: [outdoorDay("2026-10-27T00:00:00Z")] });
    expect(h[0].byDay["2026-10-27"]).toMatchObject({ value: 77, min: 55, max: 95 });
  });

  it("a day from a backend without low/high still yields the mean, with null extremes", () => {
    const s = outdoorBaselineSeries("humidity", { points: [{ day: "2026-10-27T00:00:00Z", station: "UBE", rhPct: 77, sampleCount: 70, partial: false }] });
    expect(s[0].byDay["2026-10-27"]).toMatchObject({ value: 77, min: null, max: null });
  });

  it("outdoorCellText shows mean with low and high, or the mean alone", () => {
    const id = v => v;
    expect(outdoorCellText({ value: 5, min: -2, max: 9, n: 70, partial: false }, id, "°")).toBe("5.0° (low -2.0°, high 9.0°) (n=70)");
    expect(outdoorCellText({ value: 5, min: null, max: null, n: 3, partial: true }, id, "°")).toBe("5.0° (n=3) (partial)");
  });

  function chartFetch(points, outdoorBody) {
    return vi.fn((url) => {
      if (url.includes("/reported-fields")) return Promise.resolve({ ok: true, json: async () => ({ [probe.deviceId]: ["temperature"], [inside.deviceId]: ["temperature"] }) });
      if (url.includes("/telemetry-history")) return Promise.resolve({ ok: true, json: async () => ({ requestedDays: 30, effectiveDays: 30, clamped: false, points }) });
      if (url.includes("/api/weather/outdoor-history")) return Promise.resolve({ ok: true, json: async () => outdoorBody });
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
  }
  const series = [
    { day: "2026-10-25T00:00:00Z", avg: 1, min: -3, max: 4, sampleCount: 50 },
    { day: "2026-10-26T00:00:00Z", avg: 2, min: -1, max: 5, sampleCount: 50 },
  ];

  it("charts an outdoor sensor of ours as a dashed line labeled (outdoor), and an indoor one solid", async () => {
    vi.stubGlobal("fetch", chartFetch(series, { location: "cabin", stations: [], points: [] }));
    render(<SensorHistoryPanel devices={[probe, inside]} apiBase="http://cabin" location="cabin" tempUnit="C" />);
    // every device reporting the field is selected by default, so both are charted
    const line = await screen.findByTestId("outdoor-device-line-z2m-temp_outside_lowest");
    expect(line.getAttribute("stroke-dasharray")).toBeTruthy();
    expect(screen.getAllByText(/temp_outside_lowest \(outdoor\)/).length).toBeGreaterThan(0);
    expect(screen.getByText(/It shows the outside air, not the inside/)).toBeTruthy();
    await waitFor(() => expect(document.querySelectorAll(".sensor-history-chart path").length).toBe(2));
    const dashed = [...document.querySelectorAll(".sensor-history-chart path")].filter(p => p.getAttribute("stroke-dasharray"));
    expect(dashed.length).toBe(1);
  });

  const scaleText = (chart) => [...chart.closest(".sensor-history-plot").querySelectorAll(".sensor-history-axis-label strong")]
    .map(label => label.textContent.trim());

  it("labels the actual plot bounds in the selected temperature unit", async () => {
    vi.stubGlobal("fetch", chartFetch(series, { location: "cabin", stations: [], points: [] }));
    render(<SensorHistoryPanel devices={[inside]} apiBase="http://cabin" location="cabin" tempUnit="F" />);
    const chart = await screen.findByRole("img", { name: "Sensor history chart" });
    expect(scaleText(chart)).toEqual(["35.6°F", "33.8°F"]);
    const plot = chart.closest(".sensor-history-plot");
    expect([...plot.children].map(el => el.dataset.bound ?? el.tagName.toLowerCase())).toEqual(["top", "svg", "bottom"]);
    expect(chart.querySelector("text")).toBeNull();
  });

  it("keeps close Fahrenheit bounds distinct and compact", async () => {
    const close = series.map((point, i) => ({ ...point, avg: 20.11 + i * 0.01 }));
    vi.stubGlobal("fetch", chartFetch(close, { location: "cabin", stations: [], points: [] }));
    render(<SensorHistoryPanel devices={[inside]} apiBase="http://cabin" location="cabin" tempUnit="F" />);
    const chart = await screen.findByRole("img", { name: "Sensor history chart" });
    expect(scaleText(chart)).toEqual(["68.22°F", "68.20°F"]);
  });

  it("distinguishes humidity bounds narrower than one percent", async () => {
    const close = series.map((point, i) => ({ ...point, avg: 42.12 + i * 0.16 }));
    const response = chartFetch(close, { location: "cabin", stations: [], points: [] });
    vi.stubGlobal("fetch", (url) => url.includes("/reported-fields")
      ? Promise.resolve({ ok: true, json: async () => ({ [inside.deviceId]: ["humidity"] }) })
      : response(url));
    render(<SensorHistoryPanel devices={[inside]} apiBase="http://cabin" location="cabin" tempUnit="F" />);
    const chart = await screen.findByRole("img", { name: "Sensor history chart" });
    expect(scaleText(chart)).toEqual(["42.3%", "42.1%"]);
  });

  it("shows one reference for a constant series", async () => {
    const constant = series.map(point => ({ ...point, avg: 1 }));
    vi.stubGlobal("fetch", chartFetch(constant, { location: "cabin", stations: [], points: [] }));
    render(<SensorHistoryPanel devices={[inside]} apiBase="http://cabin" location="cabin" tempUnit="C" />);
    const chart = await screen.findByRole("img", { name: "Sensor history chart" });
    expect(scaleText(chart)).toEqual(["1.0°C"]);
  });

  const fieldFetch = (name, points) => {
    const response = chartFetch(points, { location: "cabin", stations: [], points: [] });
    return (url) => url.includes("/reported-fields")
      ? Promise.resolve({ ok: true, json: async () => ({ [inside.deviceId]: [name] }) })
      : response(url);
  };

  it.each([["co2", ["2 ppm", "1 ppm"]], ["voc_index", ["2", "1"]]])("labels %s bounds with its own unit or none", async (name, expected) => {
    vi.stubGlobal("fetch", fieldFetch(name, series));
    render(<SensorHistoryPanel devices={[inside]} apiBase="http://cabin" location="cabin" tempUnit="C" />);
    const chart = await screen.findByRole("img", { name: "Sensor history chart" });
    expect(scaleText(chart)).toEqual(expected);
  });

  it("shows no scale values when no day has a value", async () => {
    vi.stubGlobal("fetch", chartFetch(series.map(p => ({ ...p, avg: null, min: null, max: null })), { location: "cabin", stations: [], points: [] }));
    render(<SensorHistoryPanel devices={[inside]} apiBase="http://cabin" location="cabin" tempUnit="C" />);
    const chart = await screen.findByRole("img", { name: "Sensor history chart" });
    expect(scaleText(chart)).toEqual([]);
  });

  it("draws weather-service values as a high, mean and low point per day, never a line", async () => {
    vi.stubGlobal("fetch", chartFetch(series, { location: "cabin", stations: ["UBE"], requestedDays: 30, effectiveDays: 30, clamped: false,
      points: [outdoorDay("2026-10-25T00:00:00Z"), outdoorDay("2026-10-26T00:00:00Z")] }));
    render(<SensorHistoryPanel devices={[inside]} apiBase="http://cabin" location="cabin" tempUnit="C" />);
    const g = await screen.findByTestId("outdoor-points-tempC");
    expect(g.querySelectorAll("circle[data-kind=mean]").length).toBe(2);
    expect(g.querySelectorAll("polygon[data-kind=high]").length).toBe(2);
    expect(g.querySelectorAll("polygon[data-kind=low]").length).toBe(2);
    expect(g.querySelector("path")).toBeNull();
    expect(screen.getByText(/Single gray points/)).toBeTruthy();
    // the table gives the same three numbers
    expect(screen.getAllByText(/\(low -2\.0°C, high 9\.0°C\)/).length).toBeGreaterThan(0);
  });
});

describe("SensorHistoryPanel outdoor baseline", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const devs = [
    { deviceId: "z2m-humid_mech", name: "Mech Room", type: "TEMPERATURE_SENSOR", state: "ONLINE", location: "cabin",
      attributes: { enabled: true, reportsFields: ["humidity", "temperature"] } },
  ];
  const indoor = [
    { day: "2026-10-25T00:00:00Z", avg: 65, min: 60, max: 70, sampleCount: 50 },
    { day: "2026-10-26T00:00:00Z", avg: 66, min: 60, max: 70, sampleCount: 50 },
    { day: "2026-10-27T00:00:00Z", avg: 63, min: 60, max: 70, sampleCount: 50 },
  ];
  const outdoorOk = {
    location: "cabin", stations: ["UBE", "RPD"], requestedDays: 30, effectiveDays: 30, clamped: false,
    points: [
      { day: "2026-10-25T00:00:00Z", station: "UBE", tempC: 9, dewpointC: 2, rhPct: 62, sampleCount: 69, partial: false },
      // 10-26 intentionally missing: the line must break, not bridge
      { day: "2026-10-27T00:00:00Z", station: "UBE", tempC: 5, dewpointC: 2, rhPct: 77, sampleCount: 71, partial: false },
      { day: "2026-10-28T00:00:00Z", station: "RPD", tempC: 14, dewpointC: 12, rhPct: 86, sampleCount: 72, partial: false },
    ],
  };

  function mockFetch(outdoorBody, calls = []) {
    return vi.fn((url) => {
      calls.push(url);
      if (url.includes("/reported-fields")) return Promise.resolve({ ok: true, json: async () => ({ "z2m-humid_mech": ["humidity", "temperature"] }) });
      if (url.includes("/telemetry-history")) return Promise.resolve({ ok: true, json: async () => ({ requestedDays: 30, effectiveDays: 30, clamped: false, points: indoor }) });
      if (url.includes("/api/weather/outdoor-history")) return Promise.resolve({ ok: true, json: async () => outdoorBody });
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
  }

  it("outdoorBaselineSeries picks RH for humidity and temperature plus dew point for temperature", () => {
    expect(OUTDOOR_BASELINE_FIELDS.has("humidity")).toBe(true);
    expect(OUTDOOR_BASELINE_FIELDS.has("power")).toBe(false);
    const h = outdoorBaselineSeries("humidity", outdoorOk);
    expect(h.map(x => x.key)).toEqual(["rhPct"]);
    expect(h[0].label).toBe("Outdoor humidity (UBE/RPD)");
    expect(h[0].byDay["2026-10-27"].value).toBe(77);
    expect(h[0].byDay["2026-10-26"]).toBeUndefined();
    const t = outdoorBaselineSeries("temperature", outdoorOk);
    expect(t.map(x => x.key)).toEqual(["tempC", "dewpointC"]);
    expect(outdoorBaselineSeries("power", outdoorOk)).toEqual([]);
    expect(outdoorBaselineSeries("humidity", null)).toEqual([]);
    expect(outdoorBaselineSeries("humidity", { points: [] })).toEqual([]);
  });

  it("draws the outdoor values as single points, labels them, and asks the weather route for this location", async () => {
    const calls = [];
    vi.stubGlobal("fetch", mockFetch(outdoorOk, calls));
    render(<SensorHistoryPanel devices={devs} apiBase="http://cabin" location="cabin" tempUnit="F" />);
    expect(await screen.findByTestId("outdoor-points-rhPct")).toBeTruthy();
    expect(calls.some(u => u.includes("/api/weather/outdoor-history?location=cabin&days=30"))).toBe(true);
    expect(screen.getAllByText(/Outdoor humidity \(UBE\/RPD\)/).length).toBeGreaterThan(0);
    // service values are single points, never a line: one mean marker per reported day,
    // and the missing 10-26 day has no marker at all (nothing bridges it)
    const g = screen.getByTestId("outdoor-points-rhPct");
    expect(g.querySelectorAll("circle[data-kind=mean]").length).toBe(2);
    expect(g.querySelector("path")).toBeNull();
    expect(document.querySelector("path[data-testid=outdoor-points-rhPct]")).toBeNull();
  });

  it("does not keep the previous location's line and station label while the next location loads", async () => {
    let releaseHome;
    const homeBody = { location: "home", stations: ["HOME1"], requestedDays: 30, effectiveDays: 30, clamped: false,
      points: [{ day: "2026-10-25T00:00:00Z", station: "HOME1", tempC: 10, dewpointC: 3, rhPct: 55, sampleCount: 70, partial: false }] };
    vi.stubGlobal("fetch", vi.fn((url) => {
      if (url.includes("/reported-fields")) return Promise.resolve({ ok: true, json: async () => ({ "z2m-humid_mech": ["humidity", "temperature"] }) });
      if (url.includes("/telemetry-history")) return Promise.resolve({ ok: true, json: async () => ({ requestedDays: 30, effectiveDays: 30, clamped: false, points: indoor }) });
      if (url.includes("outdoor-history?location=home")) return new Promise(res => { releaseHome = () => res({ ok: true, json: async () => homeBody }); });
      if (url.includes("/api/weather/outdoor-history")) return Promise.resolve({ ok: true, json: async () => outdoorOk });
      return Promise.resolve({ ok: true, json: async () => ({}) });
    }));
    const { rerender } = render(<SensorHistoryPanel devices={devs} apiBase="http://cabin" location="cabin" tempUnit="F" />);
    expect(await screen.findByTestId("outdoor-points-rhPct")).toBeTruthy();
    expect(screen.getAllByText(/\(UBE\/RPD\)/).length).toBeGreaterThan(0);

    rerender(<SensorHistoryPanel devices={devs} apiBase="http://cabin" location="home" tempUnit="F" />);
    // Home's answer has not arrived: Cabin's line and station label must already be gone
    await waitFor(() => expect(screen.queryByTestId("outdoor-points-rhPct")).toBeNull());
    expect(screen.queryAllByText(/UBE/).length).toBe(0);

    releaseHome();
    expect(await screen.findByTestId("outdoor-points-rhPct")).toBeTruthy();
    expect(screen.getAllByText(/\(HOME1\)/).length).toBeGreaterThan(0);
  });

  it("turning the checkbox off removes the line", async () => {
    vi.stubGlobal("fetch", mockFetch(outdoorOk));
    render(<SensorHistoryPanel devices={devs} apiBase="http://cabin" location="cabin" tempUnit="F" />);
    await screen.findByTestId("outdoor-points-rhPct");
    fireEvent.click(screen.getByLabelText(/Outdoor baseline/));
    await waitFor(() => expect(screen.queryByTestId("outdoor-points-rhPct")).toBeNull());
  });

  it("says so when the location has no outdoor station, and draws no line", async () => {
    vi.stubGlobal("fetch", mockFetch({ location: "cabin", stations: [], requestedDays: 30, effectiveDays: 30, clamped: false, points: [] }));
    render(<SensorHistoryPanel devices={devs} apiBase="http://cabin" location="cabin" tempUnit="F" />);
    expect(await screen.findByText(/No outdoor weather station is set up/)).toBeTruthy();
    expect(screen.queryByTestId("outdoor-points-rhPct")).toBeNull();
  });

  it("does not ask for outdoor data without a location, and survives a failed weather call", async () => {
    const calls = [];
    vi.stubGlobal("fetch", mockFetch(outdoorOk, calls));
    const { unmount } = render(<SensorHistoryPanel devices={devs} apiBase="http://cabin" tempUnit="F" />);
    await screen.findByRole("button", { name: "Mech Room" });
    expect(calls.some(u => u.includes("/api/weather"))).toBe(false);
    unmount();
    vi.stubGlobal("fetch", vi.fn((url) => {
      if (url.includes("/api/weather")) return Promise.reject(new Error("down"));
      if (url.includes("/reported-fields")) return Promise.resolve({ ok: true, json: async () => ({ "z2m-humid_mech": ["humidity"] }) });
      return Promise.resolve({ ok: true, json: async () => ({ requestedDays: 30, effectiveDays: 30, clamped: false, points: indoor }) });
    }));
    render(<SensorHistoryPanel devices={devs} apiBase="http://cabin" location="cabin" tempUnit="F" />);
    await screen.findByRole("button", { name: "Mech Room" });
    expect(screen.queryByTestId("outdoor-points-rhPct")).toBeNull();
  });
});


// Nate, 2026-10-31: with the host trim agent not installed the widget used to say only "has not produced a plan
// yet". It must say what is wrong, that automatic trim is not running, how to install it, and let the owner copy
// the commands; and the control must be findable from Monitoring, not only from inside an alert.
describe("Storage trim: not installed, automatic trim states, and the Monitoring entry point", () => {
  afterEach(cleanup);
  const reply = (status, body) => Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });
  const GB = 1024 ** 3;
  const notInstalled = {
    installed: false, pending: false, autoTrim: "not-installed", disk: { usedPercent: 80, freeGb: 225, totalGb: 916 },
    message: "Automatic backup trim is not running: the host trim service has not produced a plan, so it is not installed (or has stopped).",
    installCommands: "git -C ~/repos/FaceoftheCabin pull --ff-only origin main && cd ~/repos/FaceoftheCabin\nsudo systemctl daemon-reload && sudo systemctl enable --now cabin-storage-trim-agent",
  };
  const installed = (extra = {}) => ({
    installed: true, pending: false, stale: false, sizesMeasured: true, lastResult: null, autoTrim: "on",
    disk: { usedPercent: 80, freeGb: 225, totalGb: 916 }, auto: { enabled: true, aboveFull: 70, downTo: 55, floorKeep: 3 },
    targets: [{ id: "backups-home", keep: 3, count: 6, snapshots: Array.from({ length: 6 }, (_, i) => ({ name: `2026-01-0${i + 1}`, bytes: 10 * GB })) }],
    ...extra,
  });

  it("not installed: says what is wrong, shows the disk, the exact install commands, and no slider", async () => {
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={() => reply(200, notInstalled)} />);
    expect(await screen.findByText("Automatic backup trim is not running")).toBeTruthy();
    expect(screen.getByText(/Disk now: 80% full, 225 GB free of 916 GB/)).toBeTruthy();
    expect(screen.getByText(/not installed \(or has stopped\)/)).toBeTruthy();
    const cmds = screen.getByLabelText("Install commands for the host trim service");
    expect(cmds.textContent).toBe(notInstalled.installCommands);
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.queryByRole("button", { name: "Go" })).toBeNull();
  });

  it("not installed: falls back to the built-in commands if the backend sent none", async () => {
    const { installCommands, ...old } = notInstalled;
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={() => reply(200, old)} />);
    const cmds = await screen.findByLabelText("Install commands for the host trim service");
    expect(cmds.textContent).toContain("sudo install -m 0755 scripts/host/cabin-storage-trim-agent /usr/local/bin/cabin-storage-trim-agent");
    expect(cmds.textContent).toContain("sudo systemctl daemon-reload && sudo systemctl enable --now cabin-storage-trim-agent");
  });

  it("the copy button puts the commands on the clipboard", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={() => reply(200, notInstalled)} />);
    fireEvent.click(await screen.findByRole("button", { name: "Copy commands" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(notInstalled.installCommands));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("installed with automatic trim on: slider stays and the thresholds come from the plan", async () => {
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={() => reply(200, installed({ auto: { enabled: true, aboveFull: 66, downTo: 44, floorKeep: 5 } }))} />);
    expect(await screen.findByRole("slider")).toBeTruthy();
    expect(screen.getByText(/Automatic trim is on: at 66% full .* back to 44%, never leaving fewer than 5 per folder/)).toBeTruthy();
    expect(screen.queryByText(/Automatic backup trim is not running/)).toBeNull();
  });

  it("installed with automatic trim off: says nothing trims on its own, slider stays", async () => {
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={() => reply(200, installed({ autoTrim: "disabled", auto: { enabled: false, aboveFull: 70, downTo: 55, floorKeep: 3 } }))} />);
    expect(await screen.findByText(/Automatic trim is turned off on the host \(TRIM_AUTO=0\), so nothing trims on its own/)).toBeTruthy();
    expect(screen.getByRole("slider")).toBeTruthy();
  });

  it("flags a stopped agent and a stuck automatic run", async () => {
    const { unmount } = render(<StorageTrimWidget apiBase="http://hub" authedFetch={() => reply(200, installed({ autoTrim: "stale", stale: true }))} />);
    expect(await screen.findByText(/has stopped updating its plan, so automatic trim may not be running/)).toBeTruthy();
    unmount();
    render(<StorageTrimWidget apiBase="http://hub" authedFetch={() => reply(200, installed({ autoTrim: "stuck" }))} />);
    expect(await screen.findByText(/could not get the disk under its line/)).toBeTruthy();
  });

  it("the disk-alert Act step shows the install help when the agent is absent", async () => {
    vi.stubGlobal("fetch", vi.fn((url) => (String(url).includes("/api/system/storage/trim") ? reply(200, notInstalled) : new Promise(() => {}))));
    render(
      <AppContext.Provider value={{
        activeLocation: "cabin", activeAlertLocations: ["cabin"], activeAlerts: [],
        automationAlerts: [{
          eventId: "e2", sourceDeviceId: "storage-storage-hdd", severity: "CRITICAL", timestamp: "2026-10-31T12:00:00Z",
          payload: { ruleId: "STORAGE_THRESHOLD", see: "storage-hdd is 80% full", think: "Crossed the 75% critical line",
            act: "Automatic trim is not installed on the host, so nothing will clear this on its own and it needs you." },
        }],
      }}>
        <RulesPanel />
      </AppContext.Provider>
    );
    fireEvent.click(await screen.findByRole("button", { name: "See more" }));
    expect(await screen.findByLabelText("Install commands for the host trim service")).toBeTruthy();
    expect(screen.getByText(/needs you/)).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("Monitoring has a Storage section an administrator can reach without an alert", async () => {
    const authedFetch = vi.fn((url) => (String(url).includes("/api/system/storage/trim") ? reply(200, notInstalled) : new Promise(() => {})));
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    render(
      <ThemeProvider>
        <AppContext.Provider value={{ devices: [], activeLocation: "cabin", activeProfile: "AT_CABIN", alertAcknowledgments: [], activeAlerts: [], activeAlertLocations: [], automationAlerts: [] }}>
          <MonitoringPanel active={true} auth={{ authedFetch, signedIn: true }} />
        </AppContext.Provider>
      </ThemeProvider>
    );
    expect(await screen.findByText("Storage — backups and disk space")).toBeTruthy();
    expect(await screen.findByLabelText("Install commands for the host trim service")).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("Monitoring shows nothing about storage to a non-administrator or a signed-out visitor", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const ctx = { devices: [], activeLocation: "cabin", activeProfile: "AT_CABIN", alertAcknowledgments: [], activeAlerts: [], activeAlertLocations: [], automationAlerts: [] };
    const forbidden = vi.fn(() => reply(403, {}));
    const { unmount } = render(<ThemeProvider><AppContext.Provider value={ctx}><MonitoringPanel active={true} auth={{ authedFetch: forbidden, signedIn: true }} /></AppContext.Provider></ThemeProvider>);
    await waitFor(() => expect(forbidden).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(/Only an administrator can trim storage/)).toBeNull());
    unmount();
    render(<ThemeProvider><AppContext.Provider value={ctx}><MonitoringPanel active={true} auth={{ authedFetch: () => new Promise(() => {}), signedIn: false }} /></AppContext.Provider></ThemeProvider>);
    expect(screen.queryByText("Storage — backups and disk space")).toBeNull();
    vi.unstubAllGlobals();
  });
});


describe("status-check critical snooze regressions", () => {
  const cabin = "http://cabin-hub:8090";
  const home = "https://home.example.test";
  const key = "automation:R:d";
  const event = (severity = "WARN", extra = {}) => ({ eventId: "e", sourceDeviceId: "d", severity,
    timestamp: new Date().toISOString(), payload: { ruleId: "R", see: "Condition" }, ...extra });
  const ack = (extra = {}) => ({ alertKey: key, mode: "SNOOZED", acknowledgedSeverity: "WARN",
    acknowledgedAt: new Date(Date.now() - 1000).toISOString(),
    snoozedUntil: new Date(Date.now() + 1000).toISOString(), ...extra });
  const json = list => ({ ok: true, json: async () => list });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it.each(statusCheckKeyFixtures)("uses the shared backend key contract: $key", fixture => {
    expect(automationAlertKey(fixture)).toBe(fixture.key);
    const [item] = mergeStatusCheckItems([], "both", [{ ...fixture, severity: "WARN" }]);
    expect(item.alertKey).toBe(fixture.key);
  });

  it("ignores null array members without losing valid alerts", () => {
    expect(mergeStatusCheckItems([null], "both", [null, event("CRITICAL")], [null])).toHaveLength(1);
    expect(silencedStatusChecks([], [], [null])).toEqual([]);
  });

  it.each([null, undefined, "ERROR", 5, {}, ""])("treats malformed/unknown severity %s as CRITICAL", severity => {
    const explicit = mergeStatusCheckItems([], "both", [{ ...event(), severity }], [ack({ mode: "IGNORED" })]);
    expect(explicit[0].severity).toBe("CRITICAL");
  });

  it("does not hide critical with a missing acknowledgment start time", () => {
    expect(mergeStatusCheckItems([], "both", [event("CRITICAL")],
      [ack({ acknowledgedSeverity: "CRITICAL", acknowledgedAt: undefined })])).toHaveLength(1);
  });

  it("keeps older CRITICAL above newer WARN in the same group", () => {
    const items = mergeStatusCheckItems([], "both", [event("CRITICAL", { timestamp: "2026-11-16T00:00:00Z" }),
      event("WARN", { timestamp: "2026-11-16T01:00:00Z" })]);
    expect(items).toHaveLength(1);
    expect(items[0].severity).toBe("CRITICAL");
  });

  it("deduplicates shared backend endpoints without splitting physical locations", () => {
    const locations = { cabin: { id: "cabin", apiBase: cabin }, home: { id: "home", apiBase: cabin + "/" } };
    expect(statusCheckApiBases("both", locations)).toEqual([cabin]);
    expect(statusCheckApiBases("home", locations)).toEqual([cabin]);
    expect(statusCheckApiBases("both", { ...locations, home: { id: "home", apiBase: home } })).toEqual([cabin, home]);
    const device = { alertId: key, location: "home", severity: "WARN", ownerApiBase: cabin };
    expect(mergeStatusCheckItems([device], "home", [], [ack({ ownerApiBase: cabin })])).toHaveLength(0);
  });

  it("routes Home-owned writes and restores to Home, with legacy callers defaulting to Cabin", async () => {
    const fetcher = vi.fn().mockResolvedValue(json({}));
    await acknowledgeAlert(fetcher, key, "SNOOZED", ack().snoozedUntil, "CRITICAL", home);
    expect(fetcher.mock.calls[0][0]).toBe(`${home}/api/alerts/acknowledgments`);
    expect(JSON.parse(fetcher.mock.calls[0][1].body).expectedSeverity).toBe("CRITICAL");
    await clearAlertAcknowledgment(fetcher, key, home);
    expect(fetcher.mock.calls[1][0]).toBe(`${home}/api/alerts/acknowledgments/${encodeURIComponent(key)}`);
    await acknowledgeAlert(fetcher, key, "IGNORED");
    expect(fetcher.mock.calls[2][0]).toBe(`${cabin}/api/alerts/acknowledgments`);
  });

  it("passes the owning Home endpoint through the rendered snooze action", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const fetcher = vi.fn().mockResolvedValue(json({}));
    render(<AppContext.Provider value={{ activeLocation: "both", activeAlertLocations: ["cabin", "home"],
      activeAlerts: [], automationAlerts: [event("CRITICAL", { ownerApiBase: home })], alertAcknowledgments: [],
      refreshAlertAcknowledgments: vi.fn() }}><RulesPanel auth={{ authedFetch: fetcher }} /></AppContext.Provider>);
    fireEvent.click(screen.getByRole("button", { name: "See more" }));
    fireEvent.click(screen.getByRole("button", { name: "Remind me in" }));
    fireEvent.click(screen.getByRole("button", { name: "1 hour" }));
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => url === `${home}/api/alerts/acknowledgments`)).toBe(true));
    const [, options] = fetcher.mock.calls.find(([url]) => url === `${home}/api/alerts/acknowledgments`);
    expect(JSON.parse(options.body)).toMatchObject({ alertKey: key, mode: "SNOOZED", expectedSeverity: "CRITICAL" });
  });

  it("keeps same-key alerts and suppressions isolated by owning endpoint", () => {
    const events = [event("WARN", { ownerApiBase: cabin }), event("WARN", { ownerApiBase: home })];
    expect(mergeStatusCheckItems([], "both", events)).toHaveLength(2);
    const acks = [ack({ ownerApiBase: home })];
    const items = mergeStatusCheckItems([], "both", events, acks);
    expect(items).toHaveLength(1);
    expect(items[0].ownerApiBase).toBe(cabin);
    expect(silencedStatusChecks([], events, acks)[0]).toMatchObject({ ownerApiBase: home, active: true });
  });

  it("normalizes null and absent rule IDs identically", () => {
    const items = mergeStatusCheckItems([], "cabin", [event("WARN", { payload: { ruleId: null } }), event("WARN", { payload: {} })]);
    expect(items).toHaveLength(1);
    expect(items[0].alertKey).toBe("automation:undefined:d");
  });

  it("retains the highest group severity even when a newer event is INFO", () => {
    for (const severity of ["WARN", "CRITICAL"]) {
      const items = mergeStatusCheckItems([], "cabin", [event(severity, { timestamp: "2026-11-16T00:00:00Z" }),
        event("INFO", { timestamp: "2026-11-16T01:00:00Z" })]);
      expect(items[0].severity).toBe(severity);
    }
  });

  it("expires cached WARN snoozes and preserves normal WARN ignore/long snooze", () => {
    vi.useFakeTimers();
    const events = [event()]; const acks = [ack()];
    expect(mergeStatusCheckItems([], "cabin", events, acks)).toHaveLength(0);
    vi.advanceTimersByTime(1001);
    expect(mergeStatusCheckItems([], "cabin", events, acks)).toHaveLength(1);
    expect(silencedStatusChecks([], events, acks)).toHaveLength(0);
    expect(mergeStatusCheckItems([], "cabin", events, [ack({ mode: "IGNORED" })])).toHaveLength(0);
    expect(mergeStatusCheckItems([], "cabin", events, [ack({ snoozedUntil: new Date(Date.now() + 86400000).toISOString() })])).toHaveLength(0);
  });

  it("requires explicit critical severity and an unexpired snooze of at most one hour", () => {
    vi.useFakeTimers();
    const events = [event("CRITICAL")];
    for (const patch of [{}, { acknowledgedSeverity: null }, { mode: "IGNORED", acknowledgedSeverity: "CRITICAL" },
      { acknowledgedSeverity: "CRITICAL", snoozedUntil: new Date(Date.now() + 3600000).toISOString() }]) {
      expect(mergeStatusCheckItems([], "cabin", events, [ack(patch)])).toHaveLength(1);
    }
    const valid = ack({ acknowledgedSeverity: "CRITICAL" });
    expect(mergeStatusCheckItems([], "cabin", events, [valid])).toHaveLength(0);
    vi.advanceTimersByTime(1001);
    expect(mergeStatusCheckItems([], "cabin", events, [valid])).toHaveLength(1);
  });

  function Host({ fetcher }) {
    const { alerts } = useAutomationAlerts("home", fetcher);
    const { acknowledgments } = useAlertAcknowledgments(fetcher, "home");
    const items = mergeStatusCheckItems([], "home", alerts, acknowledgments);
    return <output data-testid="status-feed">{items.map(item => item.severity).join(",")}</output>;
  }

  function AvailabilityHost({ fetcher, location = "cabin" }) {
    const { alerts, loading, unavailable } = useAutomationAlerts(location, fetcher);
    return <AppContext.Provider value={{ activeLocation: location, activeAlertLocations: ["cabin", "home"],
      activeAlerts: [], automationAlerts: alerts, automationAlertsLoading: loading, automationAlertsUnavailable: unavailable,
      setActivePanel: vi.fn() }}><AlertControls /><RulesPanel auth={{ authedFetch: fetcher }} /></AppContext.Provider>;
  }

  it("shows status and nav unavailability on first-load failure rather than healthy", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const fetcher = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    render(<AvailabilityHost fetcher={fetcher} />);
    expect(await screen.findByText(/Automation alert status unavailable/)).toBeTruthy();
    expect(screen.getAllByText(/Current alert status unavailable/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/No status checks need attention/)).toBeNull();
    expect(screen.queryByText(/Watching assigned/)).toBeNull();
  });

  it("shows unavailability after switching location during an outage and ignores null feed rows", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    let failed = false;
    const fetcher = vi.fn(async url => {
      if (url.includes("/status-checks")) return failed ? { ok: false, status: 500 } : json([null]);
      return json([]);
    });
    const { rerender } = render(<AvailabilityHost fetcher={fetcher} />);
    expect(await screen.findByText(/No status checks need attention/)).toBeTruthy();
    failed = true;
    rerender(<AvailabilityHost fetcher={fetcher} location="home" />);
    expect(await screen.findByText(/Automation alert status unavailable/)).toBeTruthy();
    expect(screen.getAllByText(/Current alert status unavailable/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/No status checks need attention/)).toBeNull();
  });

  it("polls both feeds and reveals a WARN escalation; focus and reconnect also refresh", async () => {
    vi.useFakeTimers();
    let severity = "WARN";
    const storedAck = ack({ mode: "IGNORED" });
    const fetcher = vi.fn(async url => json(new URL(url).pathname.endsWith("/status-checks") ? [event(severity)] : [storedAck]));
    await act(async () => { render(<Host fetcher={fetcher} />); });
    expect(screen.getByTestId("status-feed").textContent).toBe("");
    expect(fetcher).toHaveBeenCalledTimes(2);
    severity = "CRITICAL";
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
    expect(screen.getByTestId("status-feed").textContent).toBe("CRITICAL");
    expect(fetcher).toHaveBeenCalledTimes(4);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(fetcher).toHaveBeenCalledTimes(8);
    cleanup();
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); window.dispatchEvent(new Event("focus")); });
    expect(fetcher).toHaveBeenCalledTimes(8);
  });

  it("reveals cached snoozes at expiry without waiting for the next poll", async () => {
    vi.useFakeTimers();
    const storedAck = ack({ acknowledgedSeverity: "CRITICAL" });
    const fetcher = vi.fn(async url => json(new URL(url).pathname.endsWith("/status-checks") ? [event("CRITICAL")] : [storedAck]));
    await act(async () => { render(<Host fetcher={fetcher} />); });
    expect(screen.getByTestId("status-feed").textContent).toBe("");
    await act(async () => { await vi.advanceTimersByTimeAsync(1001); });
    expect(screen.getByTestId("status-feed").textContent).toBe("CRITICAL");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("retains known critical events on failure while failed acknowledgment reads expose them", async () => {
    const storedAck = ack({ acknowledgedSeverity: "CRITICAL", snoozedUntil: new Date(Date.now() + 60000).toISOString() });
    let failure = false;
    const fetcher = vi.fn(async url => {
      if (failure) {
        if (new URL(url).pathname.endsWith("/status-checks")) throw new Error("Network unavailable");
        return { ok: false, status: 503 };
      }
      return json(new URL(url).pathname.endsWith("/status-checks") ? [event("CRITICAL")] : [storedAck]);
    });
    await act(async () => { render(<Host fetcher={fetcher} />); });
    expect(screen.getByTestId("status-feed").textContent).toBe("");
    failure = true;
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(screen.getByTestId("status-feed").textContent).toBe("CRITICAL");
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(screen.getByTestId("status-feed").textContent).toBe("CRITICAL");
    expect(fetcher.mock.calls.every(([url]) => new URL(url).pathname === "/api/events/status-checks" || url.endsWith("/api/alerts/acknowledgments"))).toBe(true);
  });

  it("accepts a successful empty event response as cleared conditions after an outage", async () => {
    let phase = "critical";
    const fetcher = vi.fn(async url => {
      if (!new URL(url).pathname.endsWith("/status-checks")) return json([]);
      if (phase === "failed") return { ok: false, status: 503 };
      return json(phase === "critical" ? [event("CRITICAL")] : []);
    });
    await act(async () => { render(<Host fetcher={fetcher} />); });
    phase = "failed";
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(screen.getByTestId("status-feed").textContent).toBe("CRITICAL");
    phase = "cleared";
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(screen.getByTestId("status-feed").textContent).toBe("");
  });

  it("does not let an older response overwrite a refreshed escalation", async () => {
    let finishOld;
    let calls = 0;
    const fetcher = vi.fn(url => {
      if (!new URL(url).pathname.endsWith("/status-checks")) return Promise.resolve(json([]));
      if (++calls === 1) return new Promise(resolve => { finishOld = resolve; });
      return Promise.resolve(json([event("CRITICAL")]));
    });
    await act(async () => { render(<Host fetcher={fetcher} />); });
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(screen.getByTestId("status-feed").textContent).toBe("CRITICAL");
    await act(async () => { finishOld(json([event("WARN")])); });
    expect(screen.getByTestId("status-feed").textContent).toBe("CRITICAL");
  });
});
