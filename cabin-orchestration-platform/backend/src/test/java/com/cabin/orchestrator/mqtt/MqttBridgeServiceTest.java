package com.cabin.orchestrator.mqtt;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceStatus;
import com.cabin.orchestrator.devices.model.DeviceType;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.events.CabinEventService;
import com.cabin.orchestrator.integrations.cameras.BlinkLiveviewService;
import com.cabin.orchestrator.kafka.EventPublisher;
import com.cabin.orchestrator.presence.PresenceProfile;
import com.cabin.orchestrator.presence.PresenceService;
import com.cabin.orchestrator.presence.PresenceSignalRegistry;
import com.cabin.orchestrator.security.SecurityStateRegistry;
import org.eclipse.paho.client.mqttv3.MqttMessage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Regression coverage for the 2026-08-07 finding: handleCameraTopic()
 * never called DeviceRegistry.update() for any camera MQTT message, so a
 * camera's lastSeen was set once (however it first got registered) and
 * never refreshed -- DeviceHealthMonitor's 5-minute camera stale
 * threshold then always fired exactly 5 minutes after that one
 * registration and the camera could never recover on its own.
 *
 * Also covers the 2026-08-08 finding: the active PresenceProfile was
 * only ever set manually from the toolbar, with no real signal behind
 * it despite AutomationRuleService using it for real security-severity
 * decisions -- see handlePresenceTopic's tests below.
 *
 * DeviceRegistry/PresenceSignalRegistry are plain in-memory maps,
 * EventPublisher safely no-ops when constructed without @PostConstruct
 * init() (producer stays null, publish() logs and returns), and
 * PresenceService's JdbcTemplate is mocked (Mockito, via
 * spring-boot-starter-test) rather than pointed at real Postgres --
 * these tests exercise the real derivation logic in PresenceService/
 * PresenceSignalRegistry, just without needing a live DB connection for
 * what's fundamentally in-memory "who's here right now" state (see
 * PresenceSignalRegistry's own comment on why it's not Postgres-backed).
 * This exercises MqttBridgeService.messageArrived() -- the real public
 * entry point Paho calls -- directly against real Kafka/DB.
 *
 * 2026-08-15: Testcontainers Postgres was added specifically for
 * FrigateEventReconciliationService -- handleFrigateDetectionEvent() now
 * calls its upsertDetection() directly instead of publishing a CabinEvent
 * through Kafka (see that service's own javadoc for why: MQTT/REST share
 * one idempotent upsert path, and going through Kafka's
 * ON-CONFLICT-DO-NOTHING save() would defeat the "hasClip can flip from
 * false to true later" requirement this whole change exists for). A mock
 * eventPublisher stays for the presence/security/device-telemetry tests
 * below, which still go through the ordinary publish() path unchanged.
 */
@Testcontainers
class MqttBridgeServiceTest {

    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    private DeviceRegistry registry;
    private PresenceService presenceService;
    private PresenceSignalRegistry presenceSignalRegistry;
    private SecurityStateRegistry securityStateRegistry;
    private EventPublisher eventPublisher;
    private CabinEventService eventService;
    private BlinkLiveviewService blinkLiveviewService;
    private MqttBridgeService bridge;

    @BeforeEach
    void setUp() {
        registry = new DeviceRegistry(List.of());
        presenceSignalRegistry = new PresenceSignalRegistry();
        presenceService = new PresenceService(mock(JdbcTemplate.class), presenceSignalRegistry);
        securityStateRegistry = new SecurityStateRegistry();
        eventPublisher = mock(EventPublisher.class);
        JdbcTemplate jdbc = new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        jdbc.execute("DROP TABLE IF EXISTS cabin_event");
        eventService = new CabinEventService(jdbc);
        // frigateUrl/backfillDays/overlapSeconds/pageLimit are irrelevant
        // here -- these tests only exercise upsertDetection() via the MQTT
        // path, never initialBackfill()/periodicReconcile()'s own HTTP
        // call, so a bogus URL is fine. See FrigateEventReconciliationServiceTest
        // for coverage of the REST fetch/cursor/health side.
        FrigateEventReconciliationService frigateReconciliation =
            new FrigateEventReconciliationService(eventService, registry, "http://unused:0", 5, 300, 200);
        blinkLiveviewService = mock(BlinkLiveviewService.class);
        when(blinkLiveviewService.blinkCameraMap()).thenReturn(Map.of(
            "driveway", "Outdoor 4 - DHEE", "home_aldrich_front", "AldrichFront"));
        bridge = new MqttBridgeService(registry, eventPublisher, presenceService, presenceSignalRegistry,
            securityStateRegistry, frigateReconciliation, blinkLiveviewService);
    }

    private void deliver(String topic, String payload) throws Exception {
        bridge.messageArrived(topic, new MqttMessage(payload.getBytes()));
    }

    @Test
    void motionTopicAutoRegistersAndMarksCameraOnline() throws Exception {
        assertNull(registry.get("driveway"));

        deliver("cabin/camera/driveway/motion", "ON");

        DeviceStatus status = registry.get("driveway");
        assertNotNull(status, "camera should be auto-registered on first motion message");
        assertEquals(DeviceType.CAMERA, status.type());
        assertEquals("ONLINE", status.state());
        assertEquals("cabin", status.location());
    }

    // 2026-08-15: AldrichFront (a Home-location Blink camera relayed through
    // the cabin M920q's own blinkbridge/Frigate, on the same Blink account/
    // sync module as the cabin's driveway camera) still arrives on this same
    // cabin/camera/# subscription -- there is no separate home-location MQTT
    // broker or backend instance for it to arrive on instead. Before this,
    // every camera got hardcoded location "cabin" regardless of its own
    // name, so a home_-prefixed camera showed up mislabeled -- confirmed
    // against the real code, not assumed, while wiring AldrichFront in.
    @Test
    void homePrefixedCameraIsRegisteredWithHomeLocation() throws Exception {
        assertNull(registry.get("home_aldrich_front"));

        deliver("cabin/camera/home_aldrich_front/motion", "ON");

        DeviceStatus status = registry.get("home_aldrich_front");
        assertNotNull(status, "camera should be auto-registered on first motion message");
        assertEquals("home", status.location(),
            "a home_-prefixed camera id must be tagged location=home even though it arrived " +
            "on the cabin subscription, so GET /api/events?location=home can find it");
    }

    @Test
    void perLabelCountTopicAlsoTouchesTheCamera() throws Exception {
        deliver("cabin/camera/driveway/car", "1");

        DeviceStatus status = registry.get("driveway");
        assertNotNull(status, "camera should be auto-registered from a per-label count topic too");
        assertEquals("ONLINE", status.state());
    }

    @Test
    void repeatedMotionRefreshesLastSeenInsteadOfOnlyRegisteringOnce() throws Exception {
        deliver("cabin/camera/driveway/motion", "OFF");
        Instant firstSeen = registry.get("driveway").lastSeen();

        Thread.sleep(5);
        deliver("cabin/camera/driveway/motion", "ON");
        Instant secondSeen = registry.get("driveway").lastSeen();

        assertTrue(secondSeen.isAfter(firstSeen),
            "a later camera message must push lastSeen forward, or DeviceHealthMonitor's " +
            "5-minute stale threshold will fire and never recover, exactly like the 2026-08-07 incident");
    }

    @Test
    void touchingACameraPreservesItsExistingAttributes() throws Exception {
        deliver("cabin/camera/driveway/motion", "ON");
        // simulate an attribute a future enhancement might attach (e.g. resolution)
        DeviceStatus withAttrs = registry.get("driveway");
        registry.update(new DeviceStatus(withAttrs.deviceId(), withAttrs.type(), withAttrs.name(),
            withAttrs.state(), withAttrs.lastSeen(), java.util.Map.of("resolution", "1080p"), withAttrs.location()));

        deliver("cabin/camera/driveway/car", "2");

        assertEquals("1080p", registry.get("driveway").attributes().get("resolution"),
            "touchCamera() must not clobber attributes set by other paths");
    }

    @Test
    void availableTopicIsIgnoredSinceItDoesNotNameACamera() throws Exception {
        // cabin/camera/available is Frigate's single bridge-wide topic --
        // parts.length == 2, so handleCameraTopic's per-camera branches
        // must not misinterpret it as a camera named "available".
        deliver("cabin/camera/available", "online");

        assertNull(registry.get("available"),
            "the bridge-wide availability topic must never be registered as a camera device");
    }

    // 2026-08-15: handleFrigateDetectionEvent() now writes through
    // FrigateEventReconciliationService.upsertDetection() -> CabinEventService
    // .upsert() directly (Postgres), not eventPublisher.publish() -- see this
    // class's own javadoc. Assertions read the persisted row back instead of
    // capturing a publish() call that no longer happens for this path.
    @Test
    void frigateDetectionUsesClassifierInsteadOfHardcodedInfo() throws Exception {
        deliver("cabin/camera/events", """
            {"type":"new","after":{"id":"1723000000.123456-abcdef","camera":"driveway","label":"person","score":0.93,"alarm":true}}
            """);

        List<CabinEvent> events = eventService.recent("driveway", 10, Instant.now().minusSeconds(60));
        assertEquals(1, events.size());
        CabinEvent event = events.get(0);
        assertEquals("CRITICAL", event.severity());
        assertEquals("DETECTION_NEW", event.eventType());
        assertEquals("driveway", event.sourceDeviceId());
        assertEquals("frigate:1723000000.123456-abcdef", event.eventId(),
            "must use the deterministic frigate:{id} key, not a fresh random UUID, or REST reconciliation can never dedupe against this same detection");
    }

    @Test
    void ordinaryFrigateDetectionRemainsInfo() throws Exception {
        deliver("cabin/camera/events", """
            {"type":"update","after":{"id":"1723000001.000000-fedcba","camera":"driveway","label":"person","score":0.71}}
            """);

        List<CabinEvent> events = eventService.recent("driveway", 10, Instant.now().minusSeconds(60));
        assertEquals(1, events.size());
        assertEquals("INFO", events.get(0).severity());
    }

    // 2026-08-15: without a Frigate event id there's nothing to key a
    // deterministic upsert on and nothing to ever fetch a clip for (see
    // handleFrigateDetectionEvent's own comment) -- must be skipped, not
    // persisted under some other made-up key.
    @Test
    void frigateDetectionWithNoIdIsSkipped() throws Exception {
        deliver("cabin/camera/events", """
            {"type":"new","after":{"camera":"driveway","label":"person","score":0.5}}
            """);

        assertTrue(eventService.recent("driveway", 10, Instant.now().minusSeconds(60)).isEmpty(),
            "a detection with no Frigate event id must not be persisted");
    }

    // 2026-08-15: this is the actual bug the whole reconciliation change
    // exists to fix -- the same underlying Frigate detection re-reported
    // (e.g. hasClip flips from false to true once encoding finishes) must
    // update the same row, not create a duplicate or get silently dropped.
    @Test
    void repeatedFrigateDetectionUpsertsTheSameRowInsteadOfDuplicating() throws Exception {
        deliver("cabin/camera/events", """
            {"type":"new","after":{"id":"1723000002.0-cc","camera":"driveway","label":"person","score":0.5,"has_clip":false}}
            """);
        deliver("cabin/camera/events", """
            {"type":"end","after":{"id":"1723000002.0-cc","camera":"driveway","label":"person","score":0.5,"has_clip":true}}
            """);

        List<CabinEvent> events = eventService.recent("driveway", 10, Instant.now().minusSeconds(60));
        assertEquals(1, events.size(), "the second message must update the existing row, not add a second one");
        assertEquals(Boolean.TRUE, events.get(0).payload().get("hasClip"),
            "the later, more complete report (hasClip=true) must win, not the first-seen one");
    }

    @Test
    void singlePersonAtCabinDerivesAtCabin() throws Exception {
        deliver("cabin/presence/nate", "home");

        assertEquals(PresenceProfile.AT_CABIN, presenceService.get());
        assertTrue(presenceService.isAutoDerived());
    }

    @Test
    void singlePersonAtHomeDerivesAtHome() throws Exception {
        // Not cabin-only by design -- see PresenceSignalRegistry's comment.
        // home-hub isn't deployed yet, but the topic/derivation logic
        // itself makes no cabin-specific assumption.
        deliver("home/presence/emma", "home");

        assertEquals(PresenceProfile.AT_HOME, presenceService.get());
    }

    @Test
    void onePersonAtEachLocationSimultaneouslyDerivesBothOccupied() throws Exception {
        deliver("cabin/presence/nate", "home");
        deliver("home/presence/emma", "home");

        assertEquals(PresenceProfile.BOTH_OCCUPIED, presenceService.get(),
            "one person at cabin AND a different person at home, simultaneously, must read as Both Occupied");
    }

    @Test
    void everyoneLeavingDerivesAway() throws Exception {
        deliver("cabin/presence/nate", "home");
        deliver("cabin/presence/nate", "not_home");

        assertEquals(PresenceProfile.AWAY, presenceService.get());
    }

    @Test
    void secondPersonArrivingAtSameLocationStaysAtThatLocation() throws Exception {
        // Two people, one location -- must not require exactly one person
        // per location, or double-count into some other state.
        deliver("cabin/presence/nate", "home");
        deliver("cabin/presence/emma", "home");

        assertEquals(PresenceProfile.AT_CABIN, presenceService.get());

        deliver("cabin/presence/nate", "not_home");
        assertEquals(PresenceProfile.AT_CABIN, presenceService.get(),
            "emma is still at cabin -- one person leaving must not clear the whole location");
    }

    // ── W-34: the phone heartbeat topic ───────────────────────────────────

    @Test
    void aHeartbeatIsRecordedAgainstTheNewestSeenTime() throws Exception {
        deliver("cabin/presence/nate/last_seen", "2026-10-04T09:00:00Z");

        assertEquals(java.time.Instant.parse("2026-10-04T09:00:00Z"), presenceSignalRegistry.latestSeen().orElseThrow());
    }

    @Test
    void aHeartbeatIsNeverReadAsAPresenceValue() throws Exception {
        // Regression guard for the obvious mistake: cabin/presence/nate/last_seen
        // is a timestamp. If it fell into the 3-part presence handler it would be
        // read as "not 'home'" and mark Nate absent.
        deliver("cabin/presence/nate", "home");
        deliver("cabin/presence/nate/last_seen", "2026-10-04T09:00:00Z");

        assertEquals(PresenceProfile.AT_CABIN, presenceService.get());
        assertEquals(1, presenceSignalRegistry.all().size(), "the heartbeat must not create a presence signal");
        assertTrue(presenceSignalRegistry.anyPresentAt("cabin"));
    }

    @Test
    void aHeartbeatAloneDoesNotStartAutoDerivingPresence() throws Exception {
        presenceService.set(PresenceProfile.AT_HOME); // manual fallback

        deliver("cabin/presence/nate/last_seen", "2026-10-04T09:00:00Z");

        assertEquals(PresenceProfile.AT_HOME, presenceService.get());
        assertFalse(presenceService.isAutoDerived(), "only a real presence value may switch the badge from manual to live");
    }

    @Test
    void anUnparseableHeartbeatIsIgnoredAndKeepsTheLastGoodOne() throws Exception {
        deliver("cabin/presence/nate/last_seen", "2026-10-04T09:00:00Z");

        for (String junk : new String[] {"", "now", "not a date", "{\"x\":1}", "2026-13-40T99:00:00Z"}) {
            deliver("cabin/presence/nate/last_seen", junk);
        }

        assertEquals(java.time.Instant.parse("2026-10-04T09:00:00Z"), presenceSignalRegistry.latestSeen().orElseThrow());
    }

    @Test
    void manualOverrideIsSupersededByTheNextRealSignal() throws Exception {
        presenceService.set(PresenceProfile.AWAY); // manual override, e.g. no signal configured yet
        assertFalse(presenceService.isAutoDerived());

        deliver("cabin/presence/nate", "home");

        assertEquals(PresenceProfile.AT_CABIN, presenceService.get(),
            "a real signal must win over a stale manual override, not be silently ignored");
        assertTrue(presenceService.isAutoDerived());
    }

    @Test
    void presenceTopicIsNotMisroutedThroughTheJsonDeviceHandler() throws Exception {
        // {location}/presence/{personId} is plain text ("home"/"not_home"),
        // not JSON -- must be handled before the generic JSON-parse
        // fallback, or every presence message would throw and get
        // silently swallowed by messageArrived's catch block.
        deliver("cabin/presence/nate", "home");

        assertEquals(1, presenceSignalRegistry.all().size());
        assertNull(registry.get("nate"), "a presence signal must never register a device");
    }

    @Test
    void armedAwayOnRecordsArmedForThatLocation() throws Exception {
        deliver("cabin/security/armed_away", "ON");

        assertTrue(securityStateRegistry.get("cabin").orElseThrow().armed());
    }

    @Test
    void armedAwayOffRecordsDisarmedForThatLocation() throws Exception {
        deliver("cabin/security/armed_away", "OFF");

        assertFalse(securityStateRegistry.get("cabin").orElseThrow().armed());
    }

    @Test
    void armedStateIsLocationAgnosticNotHardcodedToCabin() throws Exception {
        // home-hub isn't deployed yet, but this must still work today for
        // whatever location actually publishes -- see this class's own
        // javadoc on the +/security/armed_away subscription.
        deliver("home/security/armed_away", "ON");

        assertTrue(securityStateRegistry.get("home").orElseThrow().armed());
        assertTrue(securityStateRegistry.get("cabin").isEmpty(),
            "a signal for one location must not be recorded against a different one");
    }

    @Test
    void armedTopicIsNotMisroutedThroughTheJsonDeviceHandler() throws Exception {
        // Plain text ("ON"/"OFF"), not JSON -- same reasoning as presence.
        deliver("cabin/security/armed_away", "ON");

        assertNull(registry.get("armed_away"), "an armed-state signal must never register a device");
    }

    // 2026-08-21 (Part E4) -- before this, handleArmedTopic()/
    // handlePresenceTopic() only ever updated SecurityStateRegistry/
    // PresenceSignalRegistry, invisible to WorkflowRuleService. These
    // assert the new publish() call exists and carries the right shape,
    // additive to (not instead of) the registry-update assertions above.

    @Test
    void armedTopicNowAlsoPublishesASecurityArmedChangedEvent() throws Exception {
        deliver("cabin/security/armed_away", "ON");

        ArgumentCaptor<CabinEvent> captor = ArgumentCaptor.forClass(CabinEvent.class);
        verify(eventPublisher).publish(captor.capture());
        CabinEvent event = captor.getValue();
        assertEquals("SECURITY_ARMED_CHANGED", event.eventType());
        assertEquals(Boolean.TRUE, event.payload().get("armed"));
        assertEquals("cabin", event.payload().get("location"));
    }

    @Test
    void disarmingAlsoPublishesWithArmedFalse() throws Exception {
        deliver("cabin/security/armed_away", "OFF");

        ArgumentCaptor<CabinEvent> captor = ArgumentCaptor.forClass(CabinEvent.class);
        verify(eventPublisher).publish(captor.capture());
        assertEquals(Boolean.FALSE, captor.getValue().payload().get("armed"));
    }

    @Test
    void presenceTopicNowAlsoPublishesAPresenceChangedEvent() throws Exception {
        deliver("cabin/presence/nate", "home");

        ArgumentCaptor<CabinEvent> captor = ArgumentCaptor.forClass(CabinEvent.class);
        verify(eventPublisher).publish(captor.capture());
        CabinEvent event = captor.getValue();
        assertEquals("PRESENCE_CHANGED", event.eventType());
        assertEquals(Boolean.TRUE, event.payload().get("present"));
        assertEquals("nate", event.payload().get("personId"));
        assertEquals("cabin", event.payload().get("location"));
        assertEquals("presence:cabin:nate", event.sourceDeviceId(),
            "synthetic per-person id, not a real DeviceRegistry entry -- presence signals aren't devices");
    }

    @Test
    void departingPublishesWithPresentFalse() throws Exception {
        deliver("cabin/presence/nate", "not_home");

        ArgumentCaptor<CabinEvent> captor = ArgumentCaptor.forClass(CabinEvent.class);
        verify(eventPublisher).publish(captor.capture());
        assertEquals(Boolean.FALSE, captor.getValue().payload().get("present"));
    }

    // 2026-09-05 -- real push bridge replacing the phone-side MacroDroid
    // listener (see MqttBridgeService.handleBlinkMotionTopic's own javadoc).

    @Test
    void blinkMotionTopicStartsLiveviewForAKnownCameraAndPublishesAnEvent() throws Exception {
        when(blinkLiveviewService.start("driveway"))
            .thenReturn(new BlinkLiveviewService.Result(true, false, 200, "ok", null));

        deliver("cabin/blink/motion", "driveway");

        verify(blinkLiveviewService).start("driveway");
        ArgumentCaptor<CabinEvent> captor = ArgumentCaptor.forClass(CabinEvent.class);
        verify(eventPublisher).publish(captor.capture());
        CabinEvent event = captor.getValue();
        assertEquals("BLINK_PUSH_MOTION_DETECTED", event.eventType());
        assertEquals("INFO", event.severity());
        assertEquals("driveway", event.payload().get("camera"));
        assertEquals(Boolean.TRUE, event.payload().get("liveviewStarted"));
    }

    @Test
    void blinkMotionTopicIgnoresAnUnrecognizedCameraWithoutStartingAnyLiveview() throws Exception {
        deliver("cabin/blink/motion", "some_camera_not_in_the_map");

        verify(blinkLiveviewService, never()).start(org.mockito.ArgumentMatchers.anyString());
        verify(eventPublisher, never()).publish(org.mockito.ArgumentMatchers.any());
    }

    // The exact retained-message mistake Zigbee2MqttAdapter made before it
    // started checking message.isRetained() -- a motion notification is a
    // one-off event, not ongoing state, so a broker replay on our own
    // resubscribe/restart must never re-trigger a liveview start.
    @Test
    void retainedBlinkMotionMessageIsIgnoredEvenForAKnownCamera() throws Exception {
        MqttMessage retained = new MqttMessage("driveway".getBytes());
        retained.setRetained(true);

        bridge.messageArrived("cabin/blink/motion", retained);

        verify(blinkLiveviewService, never()).start(org.mockito.ArgumentMatchers.anyString());
        verify(eventPublisher, never()).publish(org.mockito.ArgumentMatchers.any());
    }

    // 2026-09-11: the phone-side scan agent is the only thing that actually
    // sits on Home's LAN (mDNS can't cross Tailscale from cabin-backend
    // itself) -- this proves the relay side, that a result it publishes
    // becomes a real, correctly-tagged candidate.
    @Test
    void networkScanResultRegistersAHomeLocationCandidate() throws Exception {
        assertNull(registry.get("netscan-living_room_tv"));

        deliver("home/network-scan/results", """
            {"name":"Living Room TV","host":"livingroomtv.local","address":"192.168.1.50","port":8008,"type":"_googlecast._tcp.local"}
            """);

        DeviceStatus status = registry.get("netscan-living_room_tv");
        assertNotNull(status, "a network scan result should register a candidate device");
        assertEquals("home", status.location());
        assertEquals(DeviceType.HOME_ASSISTANT_ENTITY, status.type());
        assertEquals(true, status.attributes().get("candidate"));

        DeviceDescriptor descriptor = registry.descriptor("netscan-living_room_tv").orElseThrow();
        assertEquals("192.168.1.50:8008", descriptor.connectionString());
        assertEquals("http_poll", descriptor.protocolAdapter());
    }

    // Found 2026-09-12: the discovery/"identify this device" lookup only
    // treats attributes["description"] (alongside vendor/model) as something
    // worth searching on -- without this, a netscan candidate's own mDNS
    // instance name (the one real identifying string the scan found) never
    // reached that check at all, so every netscan candidate was refused a
    // lookup as "nothing to search for" regardless of API key config.
    @Test
    void networkScanResultSurfacesTheMdnsNameAsADescriptionForDiscovery() throws Exception {
        deliver("home/network-scan/results", """
            {"name":"Linksys07040","host":"linksys07040.local","address":"192.168.1.1","port":80,"type":"_http._tcp.local"}
            """);

        DeviceStatus status = registry.get("netscan-linksys07040");
        assertNotNull(status);
        assertEquals("Linksys07040 (_http._tcp.local)", status.attributes().get("description"));
    }

    @Test
    void repeatedNetworkScanResultRefreshesRatherThanDuplicates() throws Exception {
        deliver("home/network-scan/results", """
            {"name":"Living Room TV","address":"192.168.1.50","port":8008}
            """);
        deliver("home/network-scan/results", """
            {"name":"Living Room TV","address":"192.168.1.51","port":8008}
            """);

        DeviceDescriptor descriptor = registry.descriptor("netscan-living_room_tv").orElseThrow();
        assertEquals("192.168.1.51:8008", descriptor.connectionString(),
            "a repeat scan finding the same device again should refresh it, not create a second entry");
    }

    @Test
    void networkScanResultWithNoNameIsIgnored() throws Exception {
        deliver("home/network-scan/results", "{\"address\":\"192.168.1.99\"}");

        assertTrue(registry.candidates().isEmpty());
    }

    // W-245 characterization: the state of a device that reports over cabin/device/<id>/state depends only on
    // the payload's alarm flag, not on the device's type. Pinned before the unused type parameter was removed.
    @Test
    void deviceStateIsAlarmOnlyWhenThePayloadAlarmIsTrue() throws Exception {
        deliver("cabin/device/sensor-1/state", "{\"alarm\":true}");
        assertEquals("ALARM", registry.get("sensor-1").state());

        deliver("cabin/device/sensor-1/state", "{\"alarm\":false}");
        assertEquals("ONLINE", registry.get("sensor-1").state());

        deliver("cabin/device/sensor-1/state", "{\"alarm\":\"true\"}");
        assertEquals("ONLINE", registry.get("sensor-1").state(), "only the boolean true raises ALARM");

        deliver("cabin/device/sensor-1/state", "{\"temperature\":21.5}");
        assertEquals("ONLINE", registry.get("sensor-1").state());
    }
}
