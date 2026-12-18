package com.cabin.orchestrator.integrations.homeassistant;

import com.cabin.orchestrator.devices.adapter.ProtocolAdapter;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceStatus;
import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.*;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestTemplate;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.*;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Pattern;

/**
 * Adapter for Home Assistant REST API — location-aware.
 *
 * Routes to cabin-hub or home-hub HA instance based on DeviceDescriptor.location().
 * Covers all ha_rest devices at both locations:
 *   cabin — locks, Kidde smoke, thermostat, Bosch dishwasher, LG washer
 *   home  — Kwikset 916 Zigbee locks, meross MTS300M Matter thermostat, Kidde P4010ACSCO-WF,
 *            Emporia Vue Gen 3, LG ThinQ washer/dryer, Bosch 500 dishwasher, Daikin Aurora HVAC
 *
 * connectionString format: HA entity_id — e.g. "lock.home_front_door"
 */
@Component
public class HomeAssistantAdapter implements ProtocolAdapter {

    private static final Logger log = LoggerFactory.getLogger(HomeAssistantAdapter.class);

    // Found 2026-08-12 (user report: Kidde CO alarm and other HA-only
    // devices never appearing in the UI, despite PR #1 explicitly adding
    // Kidde support): these @Value property paths never matched what's
    // actually deployed. docker-compose.m920q.yml sets HA_URL/HA_TOKEN
    // (cabin) and HOME_HA_URL/HOME_HA_TOKEN (home) -- both directly, not
    // nested under a "cabin.*" prefix. The old paths here
    // (cabin.homeassistant.token / cabin.locations.home.homeassistant.token)
    // resolved to Spring env vars CABIN_HOMEASSISTANT_TOKEN / CABIN_
    // LOCATIONS_HOME_HOMEASSISTANT_TOKEN, which were never set anywhere,
    // so cabinHaToken/homeHaToken were always empty strings. discover()'s
    // blank-token check (below) returns List.of() silently -- no
    // exception, no log line, unlike fetchState()'s equivalent check a
    // few lines down which does log a warning -- so this was invisible in
    // normal operation: the scheduled discovery task ran every 60s,
    // forever, and never found anything, with nothing in the logs to
    // suggest why. HomeAssistantDiscoveryService/HomeAssistantAdapter had
    // never actually worked on this deployment, for either location,
    // since the day they were written.
    @Value("${HA_URL:http://localhost:8123}")
    private String cabinHaUrl;

    @Value("${HA_TOKEN:}")
    private String cabinHaToken;

    @Value("${HOME_HA_URL:http://home-hub:8123}")
    private String homeHaUrl;

    @Value("${HOME_HA_TOKEN:}")
    private String homeHaToken;

    /**
     * Bounded so a Home Assistant that accepts the connection and never answers cannot stall a discovery pass or a command (W-118).
     * A timeout on a service call means the OUTCOME IS UNKNOWN: Home Assistant may have carried the command out. It never means
     * "did not happen" (W-127 item 7; any future W-75 executor must read the state back before it retries).
     */
    @org.springframework.beans.factory.annotation.Value("${cabin.ha.connect-timeout-seconds:3}")
    private int connectTimeoutSeconds = 3;

    @org.springframework.beans.factory.annotation.Value("${cabin.ha.read-timeout-seconds:30}")
    private int readTimeoutSeconds = 30;

    private RestTemplate rest = new RestTemplate(boundedFactory(3, 30));

    @jakarta.annotation.PostConstruct
    void applyTimeouts() {
        rest = new RestTemplate(boundedFactory(
            connectTimeoutSeconds > 0 ? connectTimeoutSeconds : 3, readTimeoutSeconds > 0 ? readTimeoutSeconds : 30));
    }
    private final ObjectMapper jsonMapper = new ObjectMapper();
    private final RestTemplate identityRest = new RestTemplate(boundedFactory(2, 3));

    private static org.springframework.http.client.SimpleClientHttpRequestFactory boundedFactory(int connectSeconds, int readSeconds) {
        org.springframework.http.client.SimpleClientHttpRequestFactory factory = new org.springframework.http.client.SimpleClientHttpRequestFactory();
        factory.setConnectTimeout((int) Math.min(Integer.MAX_VALUE, connectSeconds * 1_000L));
        factory.setReadTimeout((int) Math.min(Integer.MAX_VALUE, readSeconds * 1_000L));
        return factory;
    }

    /**
     * Vendor and model and how the read ended. {@code PARSED} with both blank means Home Assistant named neither, as for
     * an entity with no device. {@code PARTIAL} means a field was blank or neither text nor null, or text followed the
     * object. {@code NOT_APPLICABLE} means the descriptor is not one this read can ask about.
     */
    public record ProductIdentity(Map<String, Object> identity, Outcome outcome) {}

    /** On-demand only. Resolve one registered entity without enumerating states or triggering discovery. */
    public Map<String, Object> productIdentity(DeviceDescriptor descriptor) {
        return readProductIdentity(descriptor).identity();
    }

    /** {@link #productIdentity} with how the read ended: one request, or none when nothing can be asked. */
    public ProductIdentity readProductIdentity(DeviceDescriptor descriptor) {
        String location = descriptor.location();
        String entity = descriptor.connectionString();
        if (!"ha_rest".equals(descriptor.protocolAdapter())
                || !("cabin".equals(location) || "home".equals(location))
                || entity == null || entity.length() > 255
                || !entity.matches("[a-z][a-z0-9]*(?:_[a-z0-9]+)*\\.[a-z0-9]+(?:_[a-z0-9]+)*")) {
            return new ProductIdentity(Map.of(), Outcome.NOT_APPLICABLE);
        }
        String token = tokenFor(location);
        if (token == null || token.isBlank()) return new ProductIdentity(Map.of(), Outcome.NOT_CONFIGURED);

        // Only the validated entity id enters the fixed template. No user-provided expressions.
        String template = "{% set d = device_id('" + entity + "') %}"
            + "{{ dict(manufacturer=device_attr(d, 'manufacturer'), model_id=device_attr(d, 'model_id'), "
            + "model=device_attr(d, 'model')) | tojson if d else '{}' }}";
        try {
            HttpHeaders headers = bearerHeaders(token);
            headers.setContentType(MediaType.APPLICATION_JSON);
            ResponseEntity<String> response = identityRest.exchange(urlFor(location) + "/api/template", HttpMethod.POST,
                new HttpEntity<>(Map.of("template", template), headers), String.class);
            if (!response.getStatusCode().is2xxSuccessful() || response.getBody() == null) {
                return new ProductIdentity(Map.of(), Outcome.FAILED);
            }
            try (var parser = jsonMapper.getFactory().createParser(response.getBody())) {
                JsonNode root = jsonMapper.readTree(parser);
                // A blank body has no root; it still yields the blank pair it always did.
                JsonNode data = root != null ? root : com.fasterxml.jackson.databind.node.MissingNode.getInstance();
                String model = data.path("model_id").textValue();
                if (model == null || model.isBlank()) model = data.path("model").textValue();
                Map<String, Object> identity = Map.of("vendor", Objects.toString(data.path("manufacturer").textValue(), ""),
                    "model", Objects.toString(model, ""));
                if (!data.isObject()) return new ProductIdentity(identity, Outcome.FAILED);
                Outcome outcome = endsHere(parser) ? Outcome.PARSED : Outcome.PARTIAL;
                for (String field : List.of("manufacturer", "model_id", "model")) {
                    JsonNode value = data.path(field);
                    boolean usable = value.isMissingNode() || value.isNull()
                        || value.isTextual() && !value.asText().isBlank();
                    if (!usable) outcome = Outcome.PARTIAL;
                }
                return new ProductIdentity(identity, outcome);
            }
        } catch (org.springframework.web.client.RestClientException | java.io.IOException e) {
            return new ProductIdentity(Map.of(), Outcome.FAILED);
        }
    }

    public record DiscoveredEntity(String entityId, String state, Map<String, Object> attributes,
                                   @JsonIgnore DeviceStatus.HaEntityReport haEntityReport) {
        public DiscoveredEntity(String entityId, String state, Map<String, Object> attributes) {
            this(entityId, state, attributes, null);
        }
    }

    // One order for both REST paths, assigned before I/O. Completion time cannot order overlapping polls.
    private final AtomicLong pollSequence = new AtomicLong();

    private static final Pattern REPORT_TIMESTAMP = Pattern.compile(
        "[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\\.[0-9]{1,9})?(?:Z|[+-][0-9]{2}:[0-9]{2})");

    // HA's entity report is neither the hub poll nor a timestamp for the underlying measurement.
    // Read only the state envelope. The attribute bag is HA-controlled and feeds event comparison.
    private static DeviceStatus.HaEntityReport entityReport(Map<?, ?> row, String expectedEntity,
                                                              Instant polledAt, long poll) {
        if (expectedEntity == null || expectedEntity.isBlank()) return null;
        return new DeviceStatus.HaEntityReport(expectedEntity, reportedAt(row, expectedEntity, polledAt), poll);
    }

    private static Instant reportedAt(Map<?, ?> row, String expectedEntity, Instant polledAt) {
        if (!(row.get("entity_id") instanceof String id) || id.isBlank() || !id.equals(expectedEntity)
                || !(row.get("state") instanceof String state) || state.isBlank()
                || !(row.get("last_reported") instanceof String text) || !REPORT_TIMESTAMP.matcher(text).matches()
                || !(row.get("attributes") instanceof Map<?, ?> attrs)
                || restored(row) || restored(attrs)) return null;
        switch (state.strip().toLowerCase(Locale.ROOT)) {
            case "unknown", "unavailable", "restored", "null" -> { return null; }
        }
        try {
            Instant report = OffsetDateTime.parse(text).toInstant();
            return report.isAfter(polledAt) ? null : report;
        } catch (DateTimeParseException invalid) {
            return null;
        }
    }

    private static boolean restored(Map<?, ?> values) {
        return values.containsKey("restored") && !Boolean.FALSE.equals(values.get("restored"));
    }

    @Override
    public String adapterType() {
        return "ha_rest";
    }

    /**
     * How a state poll ended. {@code PARSED} means the response was read in full, not that Home Assistant had loaded
     * everything: a starting instance can answer with fewer entities, so it never alone shows that one is gone.
     * {@code PARTIAL} means a row was not an object or had no usable entity id.
     */
    public enum Outcome { NOT_CONFIGURED, FAILED, PARSED, PARTIAL, NOT_APPLICABLE }

    public record Poll(List<DiscoveredEntity> entities, Outcome outcome) {}

    /** Fetch the HA state catalog used by candidate and presence discovery. */
    public List<DiscoveredEntity> discover(String location) {
        return read(location).entities();
    }

    /** One {@code /api/states} request for a configured site, none for an unconfigured one. */
    public Poll read(String location) {
        String token = "home".equals(location) ? homeHaToken : cabinHaToken;
        String url = "home".equals(location) ? homeHaUrl : cabinHaUrl;
        // Found 2026-08-12: this silently returning empty with no log line
        // is exactly how a real property-binding bug (see the token fields'
        // own comment) went undetected -- the scheduled discovery task ran
        // every 60s forever and found nothing, with nothing anywhere to
        // suggest why. Log once per call now so a misconfigured/missing
        // token is visible instead of indistinguishable from "HA legitimately
        // has nothing new to discover."
        if (token.isBlank()) {
            // WARN, not debug: a missing token is a persistent configuration
            // problem, not a transient blip (that's the catch block below) --
            // it deserves to be visible at default log levels.
            log.warn("HA discovery skipped for '{}' — no token configured", location);
            return new Poll(List.of(), Outcome.NOT_CONFIGURED);
        }
        try {
            long poll = pollSequence.incrementAndGet();
            ResponseEntity<List> response = rest.exchange(url + "/api/states", HttpMethod.GET,
                new HttpEntity<>(bearerHeaders(token)), List.class);
            if (!response.getStatusCode().is2xxSuccessful() || response.getBody() == null) {
                log.warn("HA discovery for '{}' returned {}", location, response.getStatusCode());
                return new Poll(List.of(), Outcome.FAILED);
            }
            Instant polledAt = Instant.now();
            List<DiscoveredEntity> found = new ArrayList<>();
            Outcome outcome = Outcome.PARSED;
            for (Object raw : response.getBody()) {
                if (!(raw instanceof Map<?, ?> row)) {
                    outcome = Outcome.PARTIAL;
                    continue;
                }
                // Judged before coercion: a missing or numeric id would otherwise read as text.
                if (!(row.get("entity_id") instanceof String text && !text.isBlank())) outcome = Outcome.PARTIAL;
                String entityId = String.valueOf(row.get("entity_id"));
                String state = String.valueOf(row.get("state"));
                Map<String, Object> attrs = new LinkedHashMap<>();
                Object attrRaw = row.get("attributes");
                if (attrRaw instanceof Map<?, ?> map) map.forEach((k, v) -> attrs.put(String.valueOf(k), v));
                found.add(new DiscoveredEntity(entityId, state, attrs, entityReport(row, entityId, polledAt, poll)));
            }
            return new Poll(found, outcome);
        } catch (Exception e) {
            log.debug("HA discovery unavailable for {}: {}", location, e.getMessage());
            return new Poll(List.of(), Outcome.FAILED);
        }
    }

    public String normalizedState(String state) { return mapHaState(state); }

    /**
     * A template lookup and how it ended, with {@link Outcome} read as for a state poll. {@code PARTIAL} means an
     * entry had a blank entity id or a value that was blank or neither text nor null, or text followed the object.
     */
    public record Lookup(Map<String, String> byEntity, Outcome outcome) {}

    /**
     * Maps every currently-known entity_id to its HA device registry id, in
     * one call. /api/states (used by discover() above) has no device_id of
     * its own -- HA's device grouping (which entities belong to the same
     * physical thing, e.g. the Liebherr fridge's 9 separate number/select/
     * sensor/switch entities) only exists via the template engine's builtin
     * device_id() function or the WebSocket API; this uses /api/template
     * (plain REST, same auth as everything else here) since it's the one
     * that doesn't require a second client/protocol just for this.
     *
     * 2026-08-18: added for HomeAssistantDiscoveryService's composite-device
     * grouping (see its own comment) after live investigation confirmed the
     * Liebherr fridge and Kidde each surface as several unrelated
     * candidates today with no shared identity. Not yet verified against a
     * live response -- HA_TOKEN/HOME_HA_TOKEN are both currently blank in
     * the M920q's deployed .env (a separate, blocking infra gap, see
     * docs/DEFINITION_OF_DONE.md), so discover() itself has been returning
     * List.of() the same way this will. device_id() is a long-standing,
     * documented HA template builtin, not something version-fragile, but
     * this still needs a real run against a working token to confirm the
     * exact response shape once that's restored. Same fail-safe shape as
     * discover(): any problem (blank token, unreachable HA, unexpected
     * response, template error) returns an empty map rather than throwing,
     * so a caller can always treat "not grouped" as the safe default.
     */
    public Map<String, String> deviceIdsByEntity(String location) {
        return readDeviceIds(location).byEntity();
    }

    /** {@link #deviceIdsByEntity} with how the lookup ended. A null value (an entity with no device) is expected. */
    public Lookup readDeviceIds(String location) {
        return entityTemplate(location, "device_id(s.entity_id)");
    }

    private static final java.util.regex.Pattern ZIGBEE_ADDRESS =
        java.util.regex.Pattern.compile("0x[0-9a-fA-F]{16}");

    /**
     * Maps an entity_id to the Zigbee hardware address (IEEE, lower case) of the physical device it
     * belongs to, read from the identifiers of that entity's Home Assistant device. Zigbee2MQTT registers
     * its devices with an identifier of the form zigbee2mqtt_0x..., so this holds however the device was
     * renamed in Home Assistant (found 2026-10-29: the mech room sensor, renamed there, matched no Zigbee
     * device by name). Empty when HA is unreachable or the template fails, like deviceIdsByEntity.
     */
    public Map<String, String> zigbeeAddressesByEntity(String location) {
        return readZigbeeAddresses(location).byEntity();
    }

    /** {@link #zigbeeAddressesByEntity} with how the lookup ended. A device with no Zigbee address is expected. */
    public Lookup readZigbeeAddresses(String location) {
        Lookup identifiers = entityTemplate(location,
            "(device_attr(device_id(s.entity_id), 'identifiers') | string) if device_id(s.entity_id) else none");
        Map<String, String> addresses = new LinkedHashMap<>();
        identifiers.byEntity().forEach((entityId, text) -> {
            java.util.regex.Matcher m = ZIGBEE_ADDRESS.matcher(text);
            if (m.find()) addresses.put(entityId, m.group().toLowerCase(java.util.Locale.ROOT));
        });
        return new Lookup(addresses, identifiers.outcome());
    }

    private Lookup entityTemplate(String location, String valueExpression) {
        String token = "home".equals(location) ? homeHaToken : cabinHaToken;
        String url = "home".equals(location) ? homeHaUrl : cabinHaUrl;
        if (token.isBlank()) {
            return new Lookup(Map.of(), Outcome.NOT_CONFIGURED);
        }
        try {
            HttpHeaders headers = bearerHeaders(token);
            headers.setContentType(MediaType.APPLICATION_JSON);
            // Jinja2, HA's own template language: builds {entity_id: device_id}
            // for every entity that actually belongs to a device (device_id()
            // returns None -- rendered "null" -- for helpers/templates that
            // don't, which the JSON parse below simply drops).
            String template = "{% set ns = namespace(result={}) %}"
                + "{% for s in states %}"
                + "{% set ns.result = dict(ns.result, **{s.entity_id: " + valueExpression + "}) %}"
                + "{% endfor %}"
                + "{{ ns.result | tojson }}";
            Map<String, Object> body = Map.of("template", template);
            ResponseEntity<String> response = rest.exchange(url + "/api/template", HttpMethod.POST,
                new HttpEntity<>(body, headers), String.class);
            if (!response.getStatusCode().is2xxSuccessful() || response.getBody() == null) {
                log.warn("HA device_id template for '{}' returned {}", location, response.getStatusCode());
                return new Lookup(Map.of(), Outcome.FAILED);
            }
            Map<String, String> result = new LinkedHashMap<>();
            try (var parser = jsonMapper.getFactory().createParser(response.getBody())) {
                JsonNode root = jsonMapper.readTree(parser);
                if (root == null || !root.isObject()) return new Lookup(Map.of(), Outcome.FAILED);
                Outcome outcome = endsHere(parser) ? Outcome.PARSED : Outcome.PARTIAL;
                for (Map.Entry<String, JsonNode> entry : (Iterable<Map.Entry<String, JsonNode>>) root::fields) {
                    JsonNode value = entry.getValue();
                    if (value.isTextual()) result.put(entry.getKey(), value.asText());
                    boolean usable = value.isNull() || value.isTextual() && !value.asText().isBlank();
                    if (entry.getKey().isBlank() || !usable) outcome = Outcome.PARTIAL;
                }
                return new Lookup(result, outcome);
            }
        } catch (Exception e) {
            log.debug("HA device_id lookup unavailable for {}: {}", location, e.getMessage());
            return new Lookup(Map.of(), Outcome.FAILED);
        }
    }

    /** False when anything follows the value just read. The value itself is still used, as before. */
    private static boolean endsHere(com.fasterxml.jackson.core.JsonParser parser) {
        try {
            return parser.nextToken() == null;
        } catch (java.io.IOException trailingText) {
            return false;
        }
    }

    @Override
    public Optional<DeviceStatus> fetchState(DeviceDescriptor descriptor) {
        String token = tokenFor(descriptor);
        if (token.isBlank()) {
            log.warn("HA token not configured for location '{}' — skipping {}",
                descriptor.location(), descriptor.deviceId());
            return Optional.empty();
        }
        try {
            HttpHeaders headers = bearerHeaders(token);
            long poll = pollSequence.incrementAndGet();
            ResponseEntity<Map> response = rest.exchange(
                urlFor(descriptor) + "/api/states/" + descriptor.connectionString(),
                HttpMethod.GET, new HttpEntity<>(headers), Map.class);
            if (response.getStatusCode().is2xxSuccessful() && response.getBody() != null) {
                Map<?, ?> body = response.getBody();
                String state = String.valueOf(body.get("state"));
                Object attrsObj = body.get("attributes");
                Map<?, ?> attrs = (attrsObj instanceof Map) ? (Map<?, ?>) attrsObj : Collections.emptyMap();
                Map<String, Object> attributes = new LinkedHashMap<>();
                attrs.forEach((k, v) -> attributes.put(String.valueOf(k), v));
                ElectricalMeasurement.normalize(descriptor.connectionString(), state, attributes);
                Instant polledAt = Instant.now();
                return Optional.of(new DeviceStatus(
                    descriptor.deviceId(), descriptor.type(), descriptor.name(),
                    mapHaState(state), polledAt, attributes, descriptor.location(),
                    entityReport(body, descriptor.connectionString(), polledAt, poll)));
            }
        } catch (Exception e) {
            log.warn("HA fetch failed for {}: {}", descriptor.deviceId(), e.getMessage());
        }
        return Optional.empty();
    }

    /**
     * On-demand HA version lookup for the platform-info panel -- never
     * polled/scheduled, mirrors fetchState()'s own on-demand-fetch shape.
     * "cabin" or "home"; any other value is treated as "cabin".
     */
    public Optional<String> fetchVersion(String location) {
        String url = "home".equals(location) ? homeHaUrl : cabinHaUrl;
        String token = "home".equals(location) ? homeHaToken : cabinHaToken;
        if (token.isBlank()) {
            log.warn("HA token not configured for location '{}' — cannot fetch version", location);
            return Optional.empty();
        }
        try {
            HttpHeaders headers = bearerHeaders(token);
            ResponseEntity<Map> response = rest.exchange(
                url + "/api/config", HttpMethod.GET, new HttpEntity<>(headers), Map.class);
            if (response.getStatusCode().is2xxSuccessful() && response.getBody() != null) {
                Object version = response.getBody().get("version");
                return version == null ? Optional.empty() : Optional.of(String.valueOf(version));
            }
        } catch (Exception e) {
            log.warn("HA version fetch failed for location '{}': {}", location, e.getMessage());
        }
        return Optional.empty();
    }

    @Override
    public boolean sendCommand(DeviceDescriptor descriptor, String command, Object payload) {
        String[] parts = command.split("\\.");   // "lock.lock" or "climate.set_temperature"
        if (parts.length < 2) return false;
        Map<String, Object> extra = payload == null ? Map.of() : Map.of("data", payload);
        return callService(descriptor.location(), parts[0], parts[1], descriptor.connectionString(), extra);
    }

    /**
     * POST /api/services/{domain}/{service} on the given location's HA
     * instance with {"entity_id": entityId, ...extra}. The one place this
     * app calls an HA service -- sendCommand() above (registered devices)
     * and HaServiceController (entities with no device row, e.g.
     * input_boolean.on_the_way_to_cabin) both go through here. Returns
     * false, never throws, on a blank token or any HTTP/network failure.
     */
    public boolean callService(String location, String domain, String service, String entityId,
                               Map<String, Object> extra) {
        return callServiceOutcome(location, domain, service, entityId, extra) == ServiceOutcome.ACCEPTED;
    }

    /**
     * What is known about a service call. UNKNOWN is a read timeout: the request was sent and Home Assistant may have carried
     * the command out, so it must never be reported as "not accepted" or retried blind (W-75 prerequisite, W-127 item 7).
     * NOT_ACCEPTED means the call was refused, failed before it was sent (no token, connect failure) or HA answered with an error.
     */
    public enum ServiceOutcome { ACCEPTED, NOT_ACCEPTED, UNKNOWN }

    public ServiceOutcome callServiceOutcome(String location, String domain, String service, String entityId,
                                             Map<String, Object> extra) {
        String token = tokenFor(location);
        if (token.isBlank()) {
            log.warn("HA token not configured for location '{}' — cannot call {}.{} on {}",
                location, domain, service, entityId);
            return ServiceOutcome.NOT_ACCEPTED;
        }
        try {
            HttpHeaders headers = bearerHeaders(token);
            headers.setContentType(MediaType.APPLICATION_JSON);
            Map<String, Object> body = new HashMap<>(extra);
            body.put("entity_id", entityId);
            rest.exchange(urlFor(location) + "/api/services/" + domain + "/" + service,
                HttpMethod.POST, new HttpEntity<>(body, headers), Void.class);
            return ServiceOutcome.ACCEPTED;
        } catch (Exception e) {
            if (readTimedOut(e)) {
                log.error("HA service {}.{} timed out waiting for {}: OUTCOME UNKNOWN, the command may have been carried out: {}",
                    domain, service, entityId, e.getMessage());
                return ServiceOutcome.UNKNOWN;
            }
            log.error("HA service {}.{} failed for {}: {}", domain, service, entityId, e.getMessage());
            return ServiceOutcome.NOT_ACCEPTED;
        }
    }

    /** A read timeout: the request went out and no answer came back. A connect timeout is not one (nothing was sent). */
    static boolean readTimedOut(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof java.net.SocketTimeoutException && t.getMessage() != null
                    && t.getMessage().toLowerCase(java.util.Locale.ROOT).contains("read")) {
                return true;
            }
        }
        return false;
    }

    private String urlFor(DeviceDescriptor d) {
        return urlFor(d.location());
    }

    private String tokenFor(DeviceDescriptor d) {
        return tokenFor(d.location());
    }

    private String urlFor(String location) {
        return "home".equals(location) ? homeHaUrl : cabinHaUrl;
    }

    private String tokenFor(String location) {
        return "home".equals(location) ? homeHaToken : cabinHaToken;
    }

    private HttpHeaders bearerHeaders(String token) {
        HttpHeaders h = new HttpHeaders();
        h.setBearerAuth(token);
        return h;
    }

    private String mapHaState(String haState) {
        return switch (haState.toLowerCase()) {
            case "on", "locked", "home", "heating", "cooling", "idle" -> "ONLINE";
            case "off", "unlocked" -> "ONLINE";
            case "unavailable", "unknown" -> "UNKNOWN";
            case "alarm_triggered" -> "ALARM";
            default -> "ONLINE";
        };
    }
}
