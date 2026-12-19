package com.cabin.orchestrator.events;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.JdbcDeviceReportingRelationshipRepository;
import com.cabin.orchestrator.devices.model.ConfirmationSource;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantDiscoveryService;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.presence.PresenceService;
import com.cabin.orchestrator.presence.PresenceSignalRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Same Testcontainers-against-real-Postgres pattern as
 * EventPipelineIntegrationTest, but targets CabinEventService.recent()
 * directly (no Kafka round-trip) -- this is specifically about the
 * eventTypePrefix filter and offset pagination added 2026-08-07
 * (Phase 7 §4a/§4c real server-side fix for what CameraEventsPanel was
 * doing client-side). See docs/ontology.yaml's cabin_camera_event entry.
 */
@Testcontainers
class CabinEventServiceTest {

    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    private CabinEventService service;
    private JdbcTemplate jdbc;

    @BeforeEach
    void setUp() {
        jdbc = new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        jdbc.execute("DROP TABLE IF EXISTS cabin_event");
        // Reset between tests same as cabin_event above -- several tests below
        // reuse device ids like "z2m-humid_mech" and would otherwise see a
        // previous test's leftover reporting-relationship rows.
        jdbc.execute("DROP TABLE IF EXISTS device_reporting_relationship");
        service = new CabinEventService(jdbc); // constructor does CREATE TABLE IF NOT EXISTS

        // Seed a realistic mix: camera events (DETECTION_*/MOTION_*) interleaved
        // with non-camera device events -- the exact scenario that was the
        // reported bug ("seeing device inputs, not camera events").
        save(service, "evt-1", "front_door", "DETECTION_NEW", "INFO", Instant.now().minusSeconds(10));
        save(service, "evt-2", "leak_mech_room", "STATE_CHANGE", "WARN", Instant.now().minusSeconds(9));
        save(service, "evt-3", "front_door", "MOTION_ON", "INFO", Instant.now().minusSeconds(8));
        save(service, "evt-4", "temp_kitchen", "STATE_CHANGE", "INFO", Instant.now().minusSeconds(7));
        save(service, "evt-5", "driveway", "DETECTION_UPDATE", "INFO", Instant.now().minusSeconds(6));
    }

    private void save(CabinEventService svc, String id, String device, String type, String severity, Instant ts) {
        svc.save(new CabinEvent(id, device, type, severity, ts, Map.of()));
    }

    @Test
    void sharedKeyFixturesMatchServerAggregation() throws Exception {
        var fixtures = new com.fasterxml.jackson.databind.ObjectMapper().readTree(
            java.nio.file.Path.of("../contracts/status-check-keys.json").toFile());
        Instant now = Instant.now();
        for (var fixture : fixtures) {
            jdbc.execute("TRUNCATE cabin_event");
            var payload = new com.fasterxml.jackson.databind.ObjectMapper().convertValue(fixture.get("payload"),
                new com.fasterxml.jackson.core.type.TypeReference<Map<String,Object>>() {});
            service.save(new CabinEvent("fixture", fixture.get("sourceDeviceId").isNull() ? null : fixture.get("sourceDeviceId").asText(),
                "AUTOMATION_ALERT", "CRITICAL", now, payload));
            assertThat(service.statusCheckSeverities(now.minusSeconds(1)))
                .containsExactly(Map.entry(fixture.get("key").asText(), "CRITICAL"));
        }
    }

    @Test
    void aggregateKeepsOlderCriticalAndConservativelyHandlesUnknownSeverity() {
        Instant now = Instant.now();
        service.save(new CabinEvent("older", "sensor", "AUTOMATION_ALERT", "CRITICAL", now.minusSeconds(50), Map.of("ruleId", "rule")));
        service.save(new CabinEvent("newer", "sensor", "AUTOMATION_ALERT", "WARN", now, Map.of("ruleId", "rule")));
        service.save(new CabinEvent("unknown", "sensor", "AUTOMATION_ALERT", "ERROR", now, Map.of("ruleId", "other")));
        assertThat(service.statusCheckSeverities(now.minusSeconds(60)))
            .containsEntry("automation:rule:sensor", "CRITICAL").containsEntry("automation:other:sensor", "CRITICAL");
    }

    @Test
    void statusChecksRetainCriticalBeyondDisplayPageAndMatchLiteralPrefixes() {
        Instant now = Instant.now();
        save(service, "critical", "sensor", "AUTOMATION_ALERT", "CRITICAL", now.minusSeconds(600));
        for (int i = 0; i < 25; i++)
            save(service, "warn-" + i, "sensor", "WORKFLOW_ACTION", "WARN", now.minusSeconds(i));
        save(service, "expired", "sensor", "AUTOMATION_ALERT", "CRITICAL", now.minusSeconds(86401));
        save(service, "not-prefix", "sensor", "STORAGEXTHRESHOLD", "CRITICAL", now);
        save(service, "storage", "sensor", "STORAGE_THRESHOLD", "WARN", now);
        assertThat(service.statusCheckEvents(now.minusSeconds(86400)))
            .hasSize(27).extracting(CabinEvent::eventId)
            .contains("critical", "storage").doesNotContain("expired", "not-prefix", "evt-1");
    }

    @Test
    void withNoFilterReturnsEverything() {
        List<CabinEvent> all = service.recent(null, 20, 0, Instant.now().minusSeconds(60), null);
        assertThat(all).hasSize(5);
    }

    @Test
    void eventTypePrefixFilterReturnsOnlyMatchingCameraEvents() {
        List<CabinEvent> cameraOnly = service.recent(
            null, 20, 0, Instant.now().minusSeconds(60), List.of("DETECTION_", "MOTION_"));

        assertThat(cameraOnly).hasSize(3);
        assertThat(cameraOnly).extracting(CabinEvent::eventId)
            .containsExactlyInAnyOrder("evt-1", "evt-3", "evt-5");
        assertThat(cameraOnly).extracting(CabinEvent::eventType)
            .allMatch(t -> t.startsWith("DETECTION_") || t.startsWith("MOTION_"));
    }

    @Test
    void eventTypePrefixFilterExcludesNonCameraDeviceEvents() {
        List<CabinEvent> cameraOnly = service.recent(
            null, 20, 0, Instant.now().minusSeconds(60), List.of("DETECTION_", "MOTION_"));

        assertThat(cameraOnly).extracting(CabinEvent::eventId)
            .doesNotContain("evt-2", "evt-4"); // the STATE_CHANGE (non-camera) events
    }

    @Test
    void offsetPagesPastTheFirstPage() {
        List<CabinEvent> page1 = service.recent(null, 2, 0, Instant.now().minusSeconds(60), null);
        List<CabinEvent> page2 = service.recent(null, 2, 2, Instant.now().minusSeconds(60), null);

        assertThat(page1).hasSize(2);
        assertThat(page2).hasSize(2);
        // Newest-first ordering -- page1 and page2 must not overlap.
        assertThat(page1).extracting(CabinEvent::eventId)
            .doesNotContainAnyElementsOf(page2.stream().map(CabinEvent::eventId).toList());
    }

    @Test
    void combinesDeviceCameraFilterAndPaginationTogether() {
        List<CabinEvent> firstCameraEvent = service.recent(
            "front_door", 1, 0, Instant.now().minusSeconds(60), List.of("DETECTION_", "MOTION_"));

        assertThat(firstCameraEvent).hasSize(1);
        assertThat(firstCameraEvent.get(0).sourceDeviceId()).isEqualTo("front_door");
    }

    @Test
    void threeArgOverloadStillWorksUnfiltered() {
        // The pre-existing recent(deviceId, limit, since) signature -- kept as
        // an overload for backward compatibility with any other caller.
        List<CabinEvent> all = service.recent(null, 20, Instant.now().minusSeconds(60));
        assertThat(all).hasSize(5);
    }

    // 2026-08-15: added for FrigateEventReconciliationService, which
    // upserts the same Frigate detection (keyed frigate:{id}) more than
    // once as it evolves -- e.g. hasClip starts false and flips true once
    // Frigate finishes encoding the clip. save()'s ON CONFLICT DO NOTHING
    // would mean whichever report arrived first wins forever, even if it
    // was the least complete one -- exactly the bug this method exists to
    // avoid. See CabinEventService.upsert()'s own javadoc.
    @Test
    void upsertUpdatesExistingRowInsteadOfIgnoringIt() {
        Instant firstSeen = Instant.now().minusSeconds(30);
        service.upsert(new CabinEvent("frigate:1723-abc", "driveway", "DETECTION_NEW",
            "INFO", firstSeen, Map.of("hasClip", false, "hasSnapshot", false)));

        Instant updated = Instant.now();
        service.upsert(new CabinEvent("frigate:1723-abc", "driveway", "DETECTION_END",
            "WARN", updated, Map.of("hasClip", true, "hasSnapshot", true)));

        // setUp() already seeds 5 unrelated rows (including one for
        // "driveway") -- filter to this test's own id rather than
        // asserting total table size.
        List<CabinEvent> rows = service.recent(null, 10, Instant.now().minusSeconds(60)).stream()
            .filter(e -> e.eventId().equals("frigate:1723-abc")).toList();
        assertThat(rows).hasSize(1);
        CabinEvent row = rows.get(0);
        assertThat(row.eventType()).isEqualTo("DETECTION_END");
        assertThat(row.severity()).isEqualTo("WARN");
        assertThat(row.payload()).containsEntry("hasClip", true).containsEntry("hasSnapshot", true);
    }

    @Test
    void upsertInsertsNormallyWhenTheIdIsNew() {
        service.upsert(new CabinEvent("frigate:new-id", "driveway", "DETECTION_NEW",
            "INFO", Instant.now(), Map.of()));

        List<CabinEvent> rows = service.recent("driveway", 10, Instant.now().minusSeconds(60));
        assertThat(rows).extracting(CabinEvent::eventId).contains("frigate:new-id");
    }

    // The reverse guarantee that makes the two-method split meaningful --
    // save() must stay DO NOTHING (first write wins) for every other event
    // source, which relies on a fresh random UUID per event never
    // colliding and has no reason to want a "duplicate" to overwrite an
    // earlier row.
    @Test
    void saveStillIgnoresADuplicateIdInsteadOfOverwriting() {
        save(service, "dup-1", "front_door", "STATE_CHANGE", "INFO", Instant.now());
        save(service, "dup-1", "front_door", "STATE_CHANGE", "CRITICAL", Instant.now());

        List<CabinEvent> rows = service.recent("front_door", 10, Instant.now().minusSeconds(60));
        List<CabinEvent> matching = rows.stream().filter(r -> r.eventId().equals("dup-1")).toList();
        assertThat(matching).hasSize(1);
        assertThat(matching.get(0).severity()).isEqualTo("INFO");
    }

    // 2026-08-25: dailyAggregates() -- built for a real historical trend
    // view (weeks of temp/humidity, insurance-claim-grade evidence), which
    // recent()'s 200-row cap can't serve at a ~10-15min sample interval.
    private void saveTelemetry(String id, String device, Instant ts, Map<String, Object> payload) {
        service.save(new CabinEvent(id, device, "TELEMETRY", "INFO", ts, payload));
    }

    @Test
    void averagesMultipleSameDayReadingsIntoOneBucket() {
        // Found 2026-09-13 (live incident): dailyAggregates()' date_trunc('day', time)
        // buckets by the JDBC session's effective timezone, which follows the
        // connecting JVM's default (America/Chicago on the M920q CI runner), not
        // UTC. Instant.now() minus up to an hour genuinely crossed a calendar-day
        // boundary whenever this ran within ~60 minutes of local midnight,
        // splitting the two readings into two buckets and failing hasSize(1) --
        // exactly what blocked an unrelated, urgent same-day deploy. Anchored to
        // a fixed mid-day instant instead so the -3600s/-1800s offsets can never
        // straddle a day boundary regardless of what timezone this runs under.
        Instant today = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.DAYS).plusSeconds(12 * 3600);
        saveTelemetry("t-1", "z2m-humid_mech", today.minusSeconds(3600), Map.of("humidity", 70));
        saveTelemetry("t-2", "z2m-humid_mech", today.minusSeconds(1800), Map.of("humidity", 80));

        List<TelemetryDailyPoint> points = service.dailyAggregates("z2m-humid_mech", "humidity", 7);

        assertThat(points).hasSize(1);
        assertThat(points.get(0).avg()).isEqualTo(75.0);
        assertThat(points.get(0).min()).isEqualTo(70.0);
        assertThat(points.get(0).max()).isEqualTo(80.0);
        assertThat(points.get(0).sampleCount()).isEqualTo(2);
    }

    @Test
    void splitsReadingsFromDifferentDaysIntoSeparateBuckets() {
        Instant now = Instant.now();
        saveTelemetry("t-1", "z2m-humid_mech", now.minus(java.time.Duration.ofDays(2)), Map.of("humidity", 60));
        saveTelemetry("t-2", "z2m-humid_mech", now, Map.of("humidity", 90));

        List<TelemetryDailyPoint> points = service.dailyAggregates("z2m-humid_mech", "humidity", 7);

        assertThat(points).hasSize(2);
        assertThat(points).extracting(TelemetryDailyPoint::avg).containsExactlyInAnyOrder(60.0, 90.0);
    }

    @Test
    void ignoresReadingsOutsideTheRequestedWindow() {
        Instant now = Instant.now();
        saveTelemetry("old", "z2m-humid_mech", now.minus(java.time.Duration.ofDays(40)), Map.of("humidity", 10));
        saveTelemetry("recent", "z2m-humid_mech", now, Map.of("humidity", 90));

        List<TelemetryDailyPoint> points = service.dailyAggregates("z2m-humid_mech", "humidity", 30);

        assertThat(points).hasSize(1);
        assertThat(points.get(0).avg()).isEqualTo(90.0);
    }

    @Test
    void isScopedToOneDeviceAndOneField() {
        Instant now = Instant.now();
        saveTelemetry("this-device", "z2m-humid_mech", now, Map.of("humidity", 70, "temperature", 18));
        saveTelemetry("other-device", "z2m-humid_kitchen", now, Map.of("humidity", 40));

        List<TelemetryDailyPoint> humidity = service.dailyAggregates("z2m-humid_mech", "humidity", 7);
        List<TelemetryDailyPoint> temperature = service.dailyAggregates("z2m-humid_mech", "temperature", 7);

        assertThat(humidity).singleElement().satisfies(p -> assertThat(p.avg()).isEqualTo(70.0));
        assertThat(temperature).singleElement().satisfies(p -> assertThat(p.avg()).isEqualTo(18.0));
    }

    @Test
    void skipsNonNumericValuesInsteadOfFailingTheWholeQuery() {
        Instant now = Instant.now();
        saveTelemetry("bad", "z2m-humid_mech", now, Map.of("humidity", "unavailable"));
        saveTelemetry("good", "z2m-humid_mech", now, Map.of("humidity", 55));

        List<TelemetryDailyPoint> points = service.dailyAggregates("z2m-humid_mech", "humidity", 7);

        assertThat(points).hasSize(1);
        assertThat(points.get(0).avg()).isEqualTo(55.0);
        assertThat(points.get(0).sampleCount()).isEqualTo(1);
    }

    @Test
    void returnsNoBucketsForADeviceWithNoMatchingReadings() {
        List<TelemetryDailyPoint> points = service.dailyAggregates("nonexistent-device", "humidity", 7);
        assertThat(points).isEmpty();
    }

    // W-21: `since` ("N days ago from right now") almost never lands on an
    // exact midnight, so the earliest day a window can return only has
    // partial coverage -- a reading placed just inside `since` should land
    // in that boundary day and be flagged, while a reading from today
    // (comfortably inside the window, not the boundary day) should not.
    //
    // The boundary reading sits 2 minutes after the test's own `since`
    // because dailyAggregates() computes its own `since` a few ms later --
    // a reading exactly at the test's `since` falls just before the query's
    // and is excluded (found when this first ran against a real Postgres).
    // The assumption skips, rather than flakes, in the ~2 minutes around a
    // day boundary where that margin would cross into the next day, the
    // same class of midnight flake averagesMultipleSameDayReadingsIntoOneBucket
    // documents above. Zone is the JVM default because that is what the
    // JDBC session -- and so date_trunc('day', ...) -- buckets by.
    @Test
    void marksOnlyTheEarliestDayInTheWindowAsPartial() {
        Instant now = Instant.now();
        Instant since = now.minus(java.time.Duration.ofDays(7));
        Instant boundaryReading = since.plusSeconds(120);
        java.time.ZoneId zone = java.time.ZoneId.systemDefault();
        org.junit.jupiter.api.Assumptions.assumeTrue(
            since.atZone(zone).toLocalDate().equals(boundaryReading.atZone(zone).toLocalDate()),
            "window start is within 2 minutes of a day boundary; the margin would cross into the next day");
        saveTelemetry("boundary", "z2m-humid_mech", boundaryReading, Map.of("humidity", 50));
        saveTelemetry("recent", "z2m-humid_mech", now, Map.of("humidity", 90));

        List<TelemetryDailyPoint> points = service.dailyAggregates("z2m-humid_mech", "humidity", 7);

        assertThat(points).hasSize(2);
        assertThat(points.get(0).partial()).isTrue();
        assertThat(points.get(points.size() - 1).partial()).isFalse();
    }

    // W-173: intraday resolution. Fixed instants and a fixed window end, so none of these depend on when
    // they run.
    private static final java.time.ZoneId CENTRAL = java.time.ZoneId.of("America/Chicago");
    private static final Instant FIXTURE_NOW = Instant.parse("2026-11-27T21:00:00Z"); // 15:00 CST
    private static final Instant SPIKE_AT = Instant.parse("2026-11-27T20:37:12Z");    // 14:37:12 CST

    // SEN66 slices (ruling 7251776937): one synthetic path from the Home Assistant bridge, through the event
    // discovery publishes, to 5-minute history. The UI tests read the same fixtures for the screen and CSV.
    @Test
    void pm25BridgeStatesBecomeFiveMinuteHistoryInTheSharedFixture() throws Exception {
        assertBridgeHistory("pm25-history.json");
    }

    @Test
    void vocIndexBridgeStatesBecomeFiveMinuteHistoryInTheSharedFixture() throws Exception {
        assertBridgeHistory("sen66-voc-history.json");
    }

    private void assertBridgeHistory(String fixtureFile) throws Exception {
        var json = com.fasterxml.jackson.databind.json.JsonMapper.builder()
            .addModule(new com.fasterxml.jackson.datatype.jsr310.JavaTimeModule())
            .disable(com.fasterxml.jackson.databind.SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
            .build();
        var fixture = json.readTree(java.nio.file.Path.of("../contracts", fixtureFile).toFile());
        String location = fixture.get("location").asText();
        String entityId = fixture.get("entityId").asText();
        String deviceId = fixture.get("deviceId").asText();
        String field = fixture.get("field").asText();
        Map<String, Object> haAttributes = json.convertValue(fixture.get("attributes"),
            new com.fasterxml.jackson.core.type.TypeReference<Map<String, Object>>() {});

        var adapter = org.mockito.Mockito.mock(HomeAssistantAdapter.class);
        org.mockito.Mockito.when(adapter.normalizedState(org.mockito.ArgumentMatchers.anyString())).thenReturn("ONLINE");
        var published = new java.util.ArrayList<CabinEvent>();
        var publisher = new EventPublisher() {
            @Override public void publish(CabinEvent event) { published.add(event); }
        };
        var registry = new DeviceRegistry(List.of());
        var discovery = new HomeAssistantDiscoveryService(adapter, registry, new PresenceSignalRegistry(),
            org.mockito.Mockito.mock(PresenceService.class), publisher);
        // W-162: only an assigned source publishes. Seen once as a candidate, then assigned before the samples.
        org.mockito.Mockito.when(adapter.discover(location)).thenReturn(List.of(
            new HomeAssistantAdapter.DiscoveredEntity(entityId, fixture.get("samples").get(0).get("state").asText(),
                haAttributes)));
        discovery.discover();
        registry.saveConfiguration(deviceId, null, true);

        for (var sample : fixture.get("samples")) {
            org.mockito.Mockito.when(adapter.discover(location)).thenReturn(List.of(
                new HomeAssistantAdapter.DiscoveredEntity(entityId, sample.get("state").asText(),
                    haAttributes)));
            published.clear();
            discovery.discover();
            boolean valid = sample.get("valid").asBoolean();
            // The first sight of an entity publishes nothing.
            if (sample.path("firstSight").asBoolean()) assertThat(published).isEmpty();
            else if (valid) assertThat(published).hasSize(1);
            for (CabinEvent event : published) {
                assertThat(event.eventType()).isEqualTo("TELEMETRY");
                assertThat(event.payload()).containsAllEntriesOf(haAttributes).doesNotContainKey("airQualityIndex");
                assertThat(event.payload().containsKey(field)).isEqualTo(valid);
                // Stored at the fixture's time instead of the wall clock, with the bridge's payload unchanged.
                saveTelemetry("bridge-" + sample.get("time").asText(), event.sourceDeviceId(),
                    Instant.parse(sample.get("time").asText()), event.payload());
            }
        }
        assertThat(registry.get(deviceId).attributes()).containsAllEntriesOf(haAttributes)
            .doesNotContainKey("airQualityIndex");

        var history = fixture.get("history");
        assertThat(HistoryBucket.FIVE_MINUTES.code()).isEqualTo(history.get("bucket").asText());
        assertThat(CENTRAL.getId()).isEqualTo(history.get("timezone").asText());
        var points = service.intradayAggregates(List.of(deviceId), field, 1, HistoryBucket.FIVE_MINUTES,
            CENTRAL, Instant.parse(fixture.get("now").asText()));
        assertThat(json.readTree(json.writeValueAsString(points))).isEqualTo(history.get("points"));
        assertThat(service.reportedFieldsByDevice().get(deviceId)).contains(field)
            .doesNotContain("airQualityIndex");
    }

    @Test
    void latestTelemetryByDeviceReturnsOnlyEachDevicesNewestTelemetryInTheWindow() {
        Instant now = Instant.now();
        saveTelemetry("restore-old", "restore-a", now.minusSeconds(120), Map.of("humidity", 40));
        saveTelemetry("restore-new", "restore-a", now.minusSeconds(60), Map.of("humidity", 41));
        saveTelemetry("restore-ancient", "restore-b", now.minusSeconds(30 * 86400), Map.of("humidity", 42));

        assertThat(service.latestTelemetryByDevice(now.minusSeconds(86400)))
            .filteredOn(e -> e.sourceDeviceId().startsWith("restore-"))
            .extracting(CabinEvent::eventId).containsExactly("restore-new");
    }

    private void saveSameDaySpike() {
        // Six hours of quiet readings every 10 minutes, one short spike inside them.
        for (int i = 0; i < 36; i++) {
            saveTelemetry("quiet-" + i, "kidde-co2",
                Instant.parse("2026-11-27T15:00:00Z").plusSeconds(i * 600L), Map.of("co2", 600));
        }
        saveTelemetry("spike", "kidde-co2", SPIKE_AT, Map.of("co2", 2400));
        // A quiet reading inside the spike's own 5 minute bucket, so min and max differ at every resolution.
        saveTelemetry("quiet-near", "kidde-co2", SPIKE_AT.minusSeconds(60), Map.of("co2", 600));
    }

    private List<TelemetryDailyPoint> intraday(CabinEventService svc, HistoryBucket bucket, java.time.ZoneId zone,
                                               Instant now, int days) {
        return svc.intradayAggregates(List.of("kidde-co2"), "co2", days, bucket, zone, now);
    }

    @Test
    void aSameDaySpikeKeepsItsPeakAndItsTimeAtEveryIntradayResolution() {
        saveSameDaySpike();
        Map<HistoryBucket, Instant> expectedStart = Map.of(
            HistoryBucket.FIVE_MINUTES, Instant.parse("2026-11-27T20:35:00Z"),
            HistoryBucket.FIFTEEN_MINUTES, Instant.parse("2026-11-27T20:30:00Z"),
            HistoryBucket.ONE_HOUR, Instant.parse("2026-11-27T20:00:00Z"));

        expectedStart.forEach((bucket, start) -> {
            List<TelemetryDailyPoint> points = intraday(service, bucket, CENTRAL, FIXTURE_NOW, 1);
            TelemetryDailyPoint peak = points.stream()
                .max(java.util.Comparator.comparingDouble(TelemetryDailyPoint::max)).orElseThrow();
            assertThat(peak.max()).isEqualTo(2400.0);
            assertThat(peak.maxAt()).isEqualTo(SPIKE_AT);
            assertThat(peak.day()).isEqualTo(start);
            assertThat(peak.min()).isEqualTo(600.0);
            assertThat(points).filteredOn(p -> p.max() > 600).hasSize(1);
            assertThat(points.stream().mapToLong(TelemetryDailyPoint::sampleCount).sum()).isEqualTo(38);
        });
    }

    @Test
    void intradayBucketsDoNotMoveWithTheJvmOrDatabaseSessionZone() {
        saveSameDaySpike();
        java.util.TimeZone original = java.util.TimeZone.getDefault();
        try {
            List<List<TelemetryDailyPoint>> answers = new java.util.ArrayList<>();
            for (String jvmZone : List.of("UTC", "Pacific/Auckland", "Asia/Kathmandu")) {
                java.util.TimeZone.setDefault(java.util.TimeZone.getTimeZone(jvmZone));
                // A new connection takes the new JVM default as its database session zone.
                CabinEventService fresh = new CabinEventService(new JdbcTemplate(new SimpleDriverDataSource(
                    new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword())));
                answers.add(intraday(fresh, HistoryBucket.ONE_HOUR, CENTRAL, FIXTURE_NOW, 1));
            }
            assertThat(answers.get(1)).isEqualTo(answers.get(0));
            assertThat(answers.get(2)).isEqualTo(answers.get(0));
        } finally {
            java.util.TimeZone.setDefault(original);
        }
        // The named zone is what decides: at +05:45 the same readings fall in hours that start at :15 UTC.
        assertThat(intraday(service, HistoryBucket.ONE_HOUR, java.time.ZoneId.of("Asia/Kathmandu"), FIXTURE_NOW, 1))
            .allSatisfy(p -> assertThat(p.day().atZone(java.time.ZoneOffset.UTC).getMinute()).isEqualTo(15));
    }

    @Test
    void theRepeatedFallBackHourIsTwoIntradayBuckets() {
        saveTelemetry("cdt", "kidde-co2", Instant.parse("2026-11-01T06:30:00Z"), Map.of("co2", 500)); // 01:30 CDT
        saveTelemetry("cst", "kidde-co2", Instant.parse("2026-11-01T07:30:00Z"), Map.of("co2", 900)); // 01:30 CST

        List<TelemetryDailyPoint> points = intraday(service, HistoryBucket.ONE_HOUR, CENTRAL,
            Instant.parse("2026-11-02T00:00:00Z"), 7);

        assertThat(points).extracting(TelemetryDailyPoint::day).containsExactly(
            Instant.parse("2026-11-01T06:00:00Z"), Instant.parse("2026-11-01T07:00:00Z"));
        assertThat(points).extracting(TelemetryDailyPoint::max).containsExactly(500.0, 900.0);
    }

    @Test
    void onlyTheEarliestIntradayBucketCutByTheWindowStartIsPartial() {
        Instant now = Instant.parse("2026-11-27T21:02:00Z"); // window starts 21:02 the day before
        saveTelemetry("cut-off", "kidde-co2", Instant.parse("2026-11-26T21:01:00Z"), Map.of("co2", 999));
        saveTelemetry("edge", "kidde-co2", Instant.parse("2026-11-26T21:03:00Z"), Map.of("co2", 500));
        saveTelemetry("later", "kidde-co2", Instant.parse("2026-11-27T20:00:00Z"), Map.of("co2", 600));

        List<TelemetryDailyPoint> points = intraday(service, HistoryBucket.FIVE_MINUTES, CENTRAL, now, 1);

        assertThat(points).extracting(TelemetryDailyPoint::partial).containsExactly(true, false);
        assertThat(points.get(0).sampleCount()).isEqualTo(1);
    }

    @Test
    void intradayReadsOnlyTheNamedDeviceAndNumericValuesAndLeavesDayPointsWithoutAPeakTime() {
        saveTelemetry("mine", "kidde-co2", SPIKE_AT, Map.of("co2", 700));
        saveTelemetry("bad", "kidde-co2", SPIKE_AT.plusSeconds(1), Map.of("co2", "unavailable"));
        saveTelemetry("other", "another-co2", SPIKE_AT, Map.of("co2", 5000));

        assertThat(intraday(service, HistoryBucket.FIVE_MINUTES, CENTRAL, FIXTURE_NOW, 1))
            .singleElement().satisfies(p -> {
                assertThat(p.max()).isEqualTo(700.0);
                assertThat(p.sampleCount()).isEqualTo(1);
            });
        saveTelemetry("today", "z2m-humid_mech", Instant.now(), Map.of("humidity", 40));
        assertThat(service.dailyAggregates("z2m-humid_mech", "humidity", 7))
            .singleElement().satisfies(p -> assertThat(p.maxAt()).isNull());
    }

    // 2026-08-27: reportedFieldsByDevice() -- the real, observed-data
    // ground truth for the field/device picker, replacing
    // DeviceType.telemetryFields()'s static per-type guess (see its own
    // and this method's doc for the z2m-temp_outside_lowest case that
    // exposed the guess as wrong).
    @Test
    void reportedFieldsByDeviceReturnsExactlyTheFieldsEachDeviceHasActuallyLogged() {
        Instant now = Instant.now();
        saveTelemetry("combo-1", "z2m-humid_mech", now, Map.of("humidity", 70, "temperature", 18));
        saveTelemetry("temp-only-1", "z2m-temp_outside_lowest", now, Map.of("temperature", 12));

        Map<String, List<String>> result = service.reportedFieldsByDevice();

        assertThat(result.get("z2m-humid_mech")).containsExactlyInAnyOrder("humidity", "temperature");
        assertThat(result.get("z2m-temp_outside_lowest")).containsExactly("temperature");
    }

    @Test
    void reportedFieldsByDeviceOmitsNonNumericAndNonTelemetryEntries() {
        Instant now = Instant.now();
        saveTelemetry("bad-value", "z2m-humid_mech", now, Map.of("humidity", "unavailable"));
        service.save(new CabinEvent("state-change", "z2m-humid_mech", "STATE_CHANGE", "INFO", now, Map.of("humidity", 70)));

        Map<String, List<String>> result = service.reportedFieldsByDevice();

        assertThat(result.get("z2m-humid_mech")).isNull();
    }

    @Test
    void reportedFieldsByDeviceHasNoEntryForADeviceThatHasNeverLoggedAnything() {
        Map<String, List<String>> result = service.reportedFieldsByDevice();
        assertThat(result).doesNotContainKey("z2m-never-reported-anything");
    }

    // Issue #31: reportedFieldsByDevice() also reconciles each recognized
    // field into a real, queryable device_reporting_relationship row --
    // the shared `service` field above uses the no-op convenience
    // constructor (see CabinEventService's own comment on why), so this
    // needs its own instance wired to a real repository to observe it.
    @Test
    void reportedFieldsByDevicePersistsRecognizedFieldsAsEmpiricalObservation() {
        JdbcDeviceReportingRelationshipRepository reportingRepository = new JdbcDeviceReportingRelationshipRepository(jdbc);
        CabinEventService serviceWithPersistence = new CabinEventService(jdbc, reportingRepository);
        saveTelemetry("combo-persist-1", "z2m-humid_persist", Instant.now(), Map.of("humidity", 70, "temperature", 18));

        serviceWithPersistence.reportedFieldsByDevice();

        var saved = reportingRepository.findByDevice("z2m-humid_persist");
        assertThat(saved).hasSize(2);
        assertThat(saved).allMatch(r -> r.confirmationSource() == ConfirmationSource.EMPIRICAL_OBSERVATION);
    }

    @Test
    void theSameVocPickerEntryCanRepresentOldOrRecentTelemetry() {
        var relationships = new JdbcDeviceReportingRelationshipRepository(jdbc);
        var picker = new CabinEventService(jdbc, relationships);
        String device = "ha-cabin-sensor-box-3-sen66-voc-index";
        Instant old = Instant.parse("2026-11-01T12:00:00Z");
        Instant cutoff = Instant.parse("2026-11-27T20:00:00Z");
        Instant later = Instant.parse("2026-11-27T20:35:00Z");
        saveTelemetry("old-voc", device, old, Map.of("voc_index", 101));

        // Reconciliation confirms the field. Reading the picker again must not create or redate telemetry.
        var historical = picker.reportedFieldsByDevice();
        assertThat(historical.get(device)).containsExactly("voc_index");
        assertThat(picker.reportedFieldsByDevice()).isEqualTo(historical);
        assertThat(relationships.findByDevice(device)).singleElement().satisfies(row -> {
            assertThat(row.semanticField()).isEqualTo("voc_index");
            assertThat(row.confirmedAt()).isEqualTo(old);
            assertThat(row.confirmationSource()).isEqualTo(ConfirmationSource.EMPIRICAL_OBSERVATION);
        });
        assertThat(service.recent(device, 2, old)).extracting(CabinEvent::timestamp).containsExactly(old);
        assertThat(service.recent(device, 2, cutoff)).isEmpty();

        // Only a separate event changes the time evidence. The picker cannot distinguish the two histories.
        saveTelemetry("later-voc", device, later, Map.of("voc_index", 101));
        assertThat(picker.reportedFieldsByDevice()).isEqualTo(historical);
        assertThat(relationships.findByDevice(device).get(0).confirmedAt()).isEqualTo(later);
        assertThat(service.recent(device, 2, cutoff)).extracting(CabinEvent::timestamp).containsExactly(later);
    }

    @Test
    void pickerKeepsHistoryButOnlyReceivedFieldsAdvanceZigbeeEvidence() {
        var relationships = new JdbcDeviceReportingRelationshipRepository(jdbc);
        var picker = new CabinEventService(jdbc, relationships);
        String id = "z2m-room-b2";
        Instant start = Instant.parse("2026-01-02T03:04:05Z");
        var payload = Map.<String, Object>of("humidity", 45, "temperature", 21);
        var actual = new CabinEvent.Provenance(1, List.of("temperature"), false);
        service.save(new CabinEvent("first", id, "TELEMETRY", "INFO", start, payload, actual));
        service.save(new CabinEvent("cached", id, "TELEMETRY", "INFO", start.plusSeconds(1), payload,
            new CabinEvent.Provenance(1, List.of(), false)));
        service.save(new CabinEvent("retained", id, "TELEMETRY", "INFO", start.plusSeconds(2), payload,
            new CabinEvent.Provenance(1, List.of("temperature", "humidity"), true)));
        service.save(new CabinEvent("invalid", id, "TELEMETRY", "INFO", start.plusSeconds(3), payload,
            new CabinEvent.Provenance(2, List.of("temperature", "humidity"), false)));
        assertThat(picker.reportedFieldsByDevice().get(id)).containsExactlyInAnyOrder("temperature", "humidity");
        assertThat(relationships.findByDevice(id)).singleElement().satisfies(row -> {
            assertThat(row.semanticField()).isEqualTo("temperature");
            assertThat(row.confirmedAt()).isEqualTo(start);
        });
        Instant later = start.plusSeconds(4);
        service.save(new CabinEvent("newer", id, "TELEMETRY", "INFO", later, payload, actual));
        picker.reportedFieldsByDevice();
        assertThat(relationships.findByDevice(id)).singleElement()
            .satisfies(row -> assertThat(row.confirmedAt()).isEqualTo(later));
    }

    @Test
    void reportedFieldsByDeviceNeverDowngradesAnAlreadyVendorSpecConfirmedField() {
        JdbcDeviceReportingRelationshipRepository reportingRepository = new JdbcDeviceReportingRelationshipRepository(jdbc);
        reportingRepository.upsert(new com.cabin.orchestrator.devices.model.DeviceReportingRelationship(
            "z2m-humid_confirmed", "humidity", "humidity", ConfirmationSource.VENDOR_SPEC, Instant.now()));
        CabinEventService serviceWithPersistence = new CabinEventService(jdbc, reportingRepository);
        saveTelemetry("combo-persist-2", "z2m-humid_confirmed", Instant.now(), Map.of("humidity", 70));

        serviceWithPersistence.reportedFieldsByDevice();

        var found = reportingRepository.findByDevice("z2m-humid_confirmed").get(0);
        assertThat(found.confirmationSource()).isEqualTo(ConfirmationSource.VENDOR_SPEC);
    }

    // WSJF bug #2 (Kidde false OFFLINE): DeviceHealthMonitor's own
    // liveness cross-check calls this directly against real Postgres.
    @Test
    void hasRecentEventIsTrueOnlyForAMatchingDeviceAndEventTypeWithinTheWindow() {
        save(service, "evt-telemetry-1", "kidde-co", "TELEMETRY", "INFO", Instant.now().minusSeconds(30));

        assertThat(service.hasRecentEvent("kidde-co", "TELEMETRY", Instant.now().minus(java.time.Duration.ofMinutes(5))))
            .isTrue();
        assertThat(service.hasRecentEvent("kidde-co", "TELEMETRY", Instant.now().plusSeconds(5)))
            .isFalse();
        assertThat(service.hasRecentEvent("some-other-device", "TELEMETRY", Instant.now().minus(java.time.Duration.ofMinutes(5))))
            .isFalse();
        assertThat(service.hasRecentEvent("kidde-co", "KIDDE_CO_ALARM_CHANGED", Instant.now().minus(java.time.Duration.ofMinutes(5))))
            .isFalse();
    }

    // Sprint 5 WSJF #1 (Optimization Opportunities) -- OptimizationAnalyticsService's
    // own continuous-power-draw check.
    @Test
    void mostRecentAtOrBelowFindsTheNewestQualifyingReadingNotTheOldest() {
        saveTelemetry("power-1", "z2m-plug", Instant.now().minusSeconds(300), Map.of("power", 0.5));
        saveTelemetry("power-2", "z2m-plug", Instant.now().minusSeconds(200), Map.of("power", 40.0));
        saveTelemetry("power-3", "z2m-plug", Instant.now().minusSeconds(100), Map.of("power", 0.3));

        var found = service.mostRecentAtOrBelow("z2m-plug", "power", 1.0, Instant.now().minusSeconds(600));

        assertThat(found).isPresent();
        assertThat(found.get()).isCloseTo(Instant.now().minusSeconds(100), org.assertj.core.api.Assertions.within(2, java.time.temporal.ChronoUnit.SECONDS));
    }

    @Test
    void mostRecentAtOrBelowIsEmptyWhenNothingEverDippedBelowTheThreshold() {
        saveTelemetry("power-4", "z2m-always-on", Instant.now().minusSeconds(100), Map.of("power", 40.0));

        var found = service.mostRecentAtOrBelow("z2m-always-on", "power", 1.0, Instant.now().minusSeconds(600));

        assertThat(found).isEmpty();
    }

    @Test
    void mostRecentAtOrBelowIgnoresReadingsOutsideTheLookbackWindow() {
        saveTelemetry("power-5", "z2m-plug2", Instant.now().minusSeconds(1000), Map.of("power", 0.1));

        var found = service.mostRecentAtOrBelow("z2m-plug2", "power", 1.0, Instant.now().minusSeconds(600));

        assertThat(found).isEmpty();
    }

    @Test
    void earliestInWindowFindsTheOldestReadingNotTheNewest() {
        saveTelemetry("power-6", "z2m-plug3", Instant.now().minusSeconds(500), Map.of("power", 40.0));
        saveTelemetry("power-7", "z2m-plug3", Instant.now().minusSeconds(100), Map.of("power", 42.0));

        var found = service.earliestInWindow("z2m-plug3", "power", Instant.now().minusSeconds(600));

        assertThat(found).isPresent();
        assertThat(found.get()).isCloseTo(Instant.now().minusSeconds(500), org.assertj.core.api.Assertions.within(2, java.time.temporal.ChronoUnit.SECONDS));
    }

    @Test
    void earliestInWindowIsEmptyWhenTheDeviceHasNeverReportedThatField() {
        var found = service.earliestInWindow("z2m-never-reported", "power", Instant.now().minusSeconds(600));

        assertThat(found).isEmpty();
    }
}
