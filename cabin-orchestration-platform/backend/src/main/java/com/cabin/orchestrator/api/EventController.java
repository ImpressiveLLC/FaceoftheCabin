package com.cabin.orchestrator.api;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.events.CabinEventService;
import com.cabin.orchestrator.events.EventStreamBroadcaster;
import com.cabin.orchestrator.events.HistoryBucket;
import com.cabin.orchestrator.events.ServiceHistory;
import com.cabin.orchestrator.events.TelemetryHistoryResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.time.ZoneId;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

@RestController
@RequestMapping("/api/events")
@CrossOrigin
public class EventController {

    private final CabinEventService eventService;
    private final DeviceRegistry registry;
    private final EventStreamBroadcaster streamBroadcaster;

    // W-21: the shared ceiling for every viewer, demo and authenticated
    // alike (D22 Q-DM-2, answered 2026-09-24: "demo history aligns with
    // the normal view"). DemoAccessFilter enforces its own
    // cabin.demo.max-history-days ceiling first, on the raw request
    // parameter, before this ever runs; both default to 60 and are
    // deliberately two separate properties (the demo filter is a request
    // wrapper, architecturally separate from this controller), not one
    // shared value -- so this clamp is real defense-in-depth for the demo
    // path, not redundant, and the only enforcement at all for a normal
    // authenticated caller, which had no ceiling before this.
    @Value("${cabin.history.max-days:60}")
    private int maxHistoryDays = 60;

    // W-173: the property's own zone, the one intraday history buckets are aligned to. Same property
    // PresenceActivityService reads. A zone name that does not exist fails the request, never a fallback.
    @Value("${cabin.timezone:America/Chicago}")
    private String timezone = "America/Chicago";

    public EventController(CabinEventService eventService, DeviceRegistry registry,
                           EventStreamBroadcaster streamBroadcaster) {
        this.eventService = eventService;
        this.registry = registry;
        this.streamBroadcaster = streamBroadcaster;
    }

    /** Complete 24-hour status checks; protected by the existing event-read authentication. */
    @GetMapping("/status-checks")
    public List<CabinEvent> statusChecks(@RequestParam(required = false) String location) {
        List<CabinEvent> events = eventService.statusCheckEvents(Instant.now().minus(Duration.ofHours(24)));
        if (location == null || location.isBlank() || "both".equals(location)) return events;
        Set<String> deviceIds = registry.byLocation(location).stream().map(d -> d.deviceId()).collect(Collectors.toSet());
        return events.stream().filter(event -> deviceIds.contains(event.sourceDeviceId())).toList();
    }

    /**
     * GET /api/events?camera=outdoor_4&limit=20&offset=0&window=10m&eventTypePrefix=DETECTION_,MOTION_&location=home
     * Unauthenticated, same precedent as /api/devices — this is the "at
     * minimum, push events to FaceoftheCabin" tier. All params are
     * optional; defaults to the last 24h, 20 events, offset 0, any
     * camera/device, no eventType filter. window accepts a trailing unit:
     * s/m/h/d (e.g. "10m", "24h").
     *
     * eventTypePrefix and offset added 2026-08-07 (Phase 7 §4a/§4c): the
     * real server-side fix for CameraEventsPanel filtering client-side
     * (isCameraEvent, App.jsx) and being capped at the most recent 30 with
     * no way to page further back — see docs/ontology.yaml's
     * cabin_camera_event entry.
     *
     * location added 2026-08-15: cabin_event has no location column of its
     * own (events are saved from many call sites, not just camera MQTT —
     * adding one there would touch all of them for one narrow need), so
     * this filters post-fetch by joining each event's sourceDeviceId
     * against DeviceRegistry.byLocation() instead. Exists specifically so
     * a location whose own backend isn't deployed (Home is a
     * collector for the cabin backend, D23; the old locations/home/ overlay
     * was retired in W-59) can still show its devices' events by querying the
     * backend that's actually processing them, filtered down to just that
     * location — see App.jsx's CameraEventsPanel for the caller.
     */
    @GetMapping
    public List<CabinEvent> recentEvents(
            @RequestParam(name = "camera", required = false) String camera,
            @RequestParam(name = "limit", required = false, defaultValue = "20") int limit,
            @RequestParam(name = "offset", required = false, defaultValue = "0") int offset,
            @RequestParam(name = "window", required = false, defaultValue = "24h") String window,
            @RequestParam(name = "eventTypePrefix", required = false) String eventTypePrefix,
            @RequestParam(name = "location", required = false) String location,
            @RequestParam(name = "reportedField", required = false) String reportedField) {
        int cappedLimit = Math.min(Math.max(limit, 1), 200);
        int cappedOffset = Math.max(offset, 0);
        if (reportedField != null) {
            Duration span = requireReportedQuery(reportedField, camera, window, eventTypePrefix, location);
            return eventService.reported(camera, reportedField, cappedLimit, cappedOffset, Instant.now().minus(span));
        }
        Instant since = Instant.now().minus(parseWindow(window));
        List<String> prefixes = (eventTypePrefix == null || eventTypePrefix.isBlank())
            ? null
            : java.util.Arrays.stream(eventTypePrefix.split(","))
                .map(String::trim).filter(s -> !s.isEmpty()).toList();
        // Over-fetch before applying the location join so pagination still
        // makes sense once devices outside the requested location are
        // dropped -- the alternative (filter after applying limit/offset)
        // would silently return fewer than `limit` results, or an empty
        // page, whenever any non-matching devices exist in that window.
        if (location != null && !location.isBlank()) {
            Set<String> deviceIdsInLocation = registry.byLocation(location).stream()
                .map(d -> d.deviceId()).collect(Collectors.toSet());
            List<CabinEvent> overFetched = eventService.recent(
                camera, Math.min(cappedLimit + cappedOffset + 200, 500), 0, since, prefixes);
            return overFetched.stream()
                .filter(e -> deviceIdsInLocation.contains(e.sourceDeviceId()))
                .skip(cappedOffset)
                .limit(cappedLimit)
                .toList();
        }
        return eventService.recent(camera, cappedLimit, cappedOffset, since, prefixes);
    }

    /**
     * GET /api/events/telemetry-history?deviceId=z2m-temp_mech_room&field=humidity&days=30
     * Day-bucketed min/avg/max for one numeric TELEMETRY payload field on
     * one device -- built for a real historical trend view (Monitoring
     * panel's "History" section), not raw event replay: this controller's
     * own recentEvents() caps at 200 rows, which can't cover weeks of
     * ~10-15min-interval readings. Unauthenticated, same precedent as
     * every other GET here.
     *
     * W-21: the response is a wrapper, not a bare array, so a caller can
     * tell whether it got the requested range or a clamped one instead of
     * silently rendering a shorter chart with no explanation. A negative
     * or zero `days` clamps up to 1 (dailyAggregates()'s own floor), which
     * itself counts as `clamped` -- effectiveDays must always reflect what
     * the query actually covered, not what was asked for.
     *
     * W-173: {@code bucket} picks the resolution: 5m, 15m, 1h or 1d (the default, and the day answer is
     * unchanged). An intraday answer names its bucket and the zone its boundaries are in. It needs a
     * credential (GoogleAuthInterceptor leaves only the day answer open) and demo links get the day answer
     * (DemoAccessFilter). Any other value is a 400.
     */
    @GetMapping("/telemetry-history")
    public TelemetryHistoryResponse telemetryHistory(
            @RequestParam(name = "deviceId") String deviceId,
            @RequestParam(name = "field") String field,
            @RequestParam(name = "days", required = false, defaultValue = "30") int days,
            @RequestParam(name = "bucket", required = false) String bucket) {
        HistoryBucket resolution = HistoryBucket.parse(bucket).orElseThrow(() ->
            new ResponseStatusException(HttpStatus.BAD_REQUEST, "bucket must be one of 5m, 15m, 1h, 1d"));
        int effectiveDays = Math.max(1, Math.min(days, maxHistoryDays));
        // D13 A1: a Zigbee device's history includes the readings logged under its linked HA entities.
        List<String> ids = ServiceHistory.idsFor(deviceId, registry);
        if (!resolution.intraday()) {
            return new TelemetryHistoryResponse(days, effectiveDays, effectiveDays != days,
                eventService.dailyAggregates(ids, field, effectiveDays));
        }
        ZoneId zone = ZoneId.of(timezone);
        return new TelemetryHistoryResponse(days, effectiveDays, effectiveDays != days,
            eventService.intradayAggregates(ids, field, effectiveDays, resolution, zone),
            resolution.code(), zone.getId());
    }

    /**
     * GET /api/events/reported-fields -> { "z2m-temp_kitchen": ["humidity","temperature"], ... }
     * See CabinEventService.reportedFieldsByDevice()'s own doc for why
     * this exists (a real, observed-data alternative to
     * DeviceType.telemetryFields()'s static per-type guess).
     */
    @GetMapping("/reported-fields")
    public java.util.Map<String, List<String>> reportedFields() {
        return ServiceHistory.mergeReportedFields(eventService.reportedFieldsByDevice(), registry);
    }

    /**
     * GET /api/events/live -- D20 (Cabin Platform Decisions artifact):
     * real-time push of already-persisted CabinEvents via Server-Sent
     * Events, replacing cabin-ui's old Live MQTT tile (a raw WebSocket
     * straight to mosquitto -- unauthenticated MQTT pub/sub, a de facto
     * device-control channel, not a scoped telemetry feed). SSE is
     * one-directional by construction: there is no way for a connected
     * browser to publish anything back through this endpoint, unlike
     * the broker connection it replaces.
     *
     * Falls under this class's own /api/events/** prefix in WebConfig,
     * so it is gated exactly like the bare GET /api/events collection
     * this mirrors -- deliberately not exempted the way telemetry-history/
     * reported-fields are (see GoogleAuthInterceptor's own comment on
     * that exact-path carve-out). EventSource can't set a custom
     * Authorization header, so the browser passes its session the same
     * way CameraLiveView already does for the same reason -- a
     * cabin_session (or access_token) query parameter, both already
     * supported by GoogleAuthInterceptor's token extraction.
     */
    @GetMapping("/live")
    public SseEmitter liveEvents() {
        return streamBroadcaster.subscribe();
    }

    /**
     * {@code reportedField} asks for the events of one device whose own message carried that reading, so that reports of
     * other fields cannot push the last real one past the limit. Anything that would widen or blur that is refused
     * rather than ignored. {@code camera} is this endpoint's name for the exact device id. Returns the window.
     * <p>
     * Only the requested field is qualified: every other key of a returned payload may be a cached value. The event
     * time is when the hub received the message, not when the device measured, and no unit is stored.
     */
    private Duration requireReportedQuery(String reportedField, String camera, String window, String eventTypePrefix,
                                      String location) {
        Duration span = boundedWindow(window);
        String refused =
            !REPORTED_FIELDS.contains(reportedField) ? "reportedField must be humidity or power"
            : camera == null || camera.isBlank() ? "reportedField needs camera, the device id"
            : location != null ? "reportedField cannot be combined with location"
            : eventTypePrefix != null && !"TELEMETRY".equals(eventTypePrefix) ? "reportedField reads TELEMETRY only"
            : span == null ? "reportedField needs a window from 1s to 48h, such as 24h"
            : null;
        if (refused != null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, refused);
        return span;
    }

    private static final Set<String> REPORTED_FIELDS = Set.of("humidity", "power");

    private static final Pattern WINDOW = Pattern.compile("([0-9]+)([smhd])");

    /** A positive window of at most 48h, or null. The bound is tested on the number, before any Duration arithmetic. */
    private static Duration boundedWindow(String window) {
        Matcher m = WINDOW.matcher(window);
        if (!m.matches()) return null;
        ChronoUnit unit = switch (m.group(2)) {
            case "s" -> ChronoUnit.SECONDS;
            case "m" -> ChronoUnit.MINUTES;
            case "h" -> ChronoUnit.HOURS;
            default -> ChronoUnit.DAYS;
        };
        long value;
        try { value = Long.parseLong(m.group(1)); }
        catch (NumberFormatException tooLong) { return null; }
        boolean inRange = value >= 1 && value <= Duration.ofHours(48).toSeconds() / unit.getDuration().toSeconds();
        return inRange ? Duration.of(value, unit) : null;
    }

    private Duration parseWindow(String window) {
        try {
            char unit = window.charAt(window.length() - 1);
            long value = Long.parseLong(window.substring(0, window.length() - 1));
            return switch (unit) {
                case 's' -> Duration.ofSeconds(value);
                case 'm' -> Duration.ofMinutes(value);
                case 'h' -> Duration.ofHours(value);
                case 'd' -> Duration.ofDays(value);
                default -> Duration.ofHours(24);
            };
        } catch (Exception e) {
            return Duration.ofHours(24);
        }
    }
}
