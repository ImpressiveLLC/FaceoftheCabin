package com.cabin.orchestrator.security;

import com.cabin.orchestrator.api.EventController;
import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.events.CabinEventService;
import com.cabin.orchestrator.events.EventStreamBroadcaster;
import com.cabin.orchestrator.security.demo.DemoAccessFilter;
import com.cabin.orchestrator.security.demo.DemoPresenceClassifier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

/**
 * D20 / W-115: who may open GET /api/events/live. The REAL demo filter and the REAL GoogleAuthInterceptor, mapped the
 * way WebConfig maps it (/api/events/**), sit in front of the REAL EventController and EventStreamBroadcaster, through
 * Spring's own routing (MockMvc). Credentials are synthetic and in memory; no session, token, endpoint or host is live.
 * "Refused" is provable as "nothing subscribed": the broadcaster's subscriber count stays 0.
 *
 * The pin's phrase "camera/motion excluded" is, in the code, the public exemption: the two sub-paths the interceptor
 * opens (telemetry-history, reported-fields) and the observations_read guest scope exclude the camera and motion event
 * log. It is not payload filtering: an authorized subscriber receives every persisted event type. The last test pins
 * that current behavior; it does not say it is the intended one.
 */
class EventLiveAccessTest {

    private EventStreamBroadcaster broadcaster;
    private CabinSessionService cabinSessions;
    private ManagedUserService managedUsers;
    private CabinAccessTokenService accessTokens;
    private MockMvc mvc;
    private final List<String> sentUrls = new ArrayList<>();

    @BeforeEach
    void setUp() {
        sentUrls.clear();
        GoogleAuthInterceptorTest fixtures = new GoogleAuthInterceptorTest();
        accessTokens = new CabinAccessTokenService(fixtures.new InMemoryAccessTokenStore());
        managedUsers = new ManagedUserService(new GoogleAuthInterceptorTest.InMemoryManagedUserStore(),
            new GoogleAuthInterceptorTest.InMemoryMagicLinkTokenStore(),
            new GoogleAuthInterceptorTest.InMemoryManagedUserSessionStore(), (to, name, url) -> sentUrls.add(url));
        ReflectionTestUtils.setField(managedUsers, "frontendOrigin", "http://localhost:5173");
        cabinSessions = new CabinSessionService(new GoogleAuthInterceptorTest.InMemoryCabinSessionStore());
        GoogleAuthInterceptor interceptor = new GoogleAuthInterceptor(accessTokens, managedUsers, cabinSessions);
        DemoAccessFilter demoFilter = new DemoAccessFilter(accessTokens, new DemoPresenceClassifier(null, null) {
            @Override public Map<String, String> presenceDevices() { return Map.of(); }
        });
        ReflectionTestUtils.setField(demoFilter, "maxHistoryDays", 1);

        broadcaster = new EventStreamBroadcaster();
        EventController controller = new EventController(mock(CabinEventService.class), mock(DeviceRegistry.class), broadcaster);
        mvc = MockMvcBuilders.standaloneSetup(controller)
            .addFilters(demoFilter)
            .addMappedInterceptors(new String[] { "/api/events/**" }, interceptor)
            .build();
    }

    private String managedToken(ManagedUserRole role) {
        ManagedUser user = managedUsers.create(role.name().toLowerCase() + "@example.com", "Test", role, "admin@example.com");
        managedUsers.invite(user.id());
        String url = sentUrls.get(sentUrls.size() - 1);
        return managedUsers.consumeMagicLink(url.substring(url.lastIndexOf('/') + 1)).orElseThrow().token();
    }

    private MvcResult open(MockHttpServletRequestBuilder request) throws Exception {
        return mvc.perform(request).andReturn();
    }

    private int status(MockHttpServletRequestBuilder request) throws Exception {
        return open(request).getResponse().getStatus();
    }

    private static CabinEvent event(String id, String type) {
        return new CabinEvent(id, "driveway", type, "INFO", Instant.parse("2026-12-17T12:00:00Z"), Map.of("zone", "front"));
    }

    @Test
    void noCredentialAndMadeUpCredentialsAreRefusedAndNothingSubscribes() throws Exception {
        assertEquals(401, status(get("/api/events/live")));
        assertEquals(401, status(get("/api/events/live").header("Authorization", "CabinSession not-a-real-session")));
        assertEquals(401, status(get("/api/events/live").param("cabin_session", "not-a-real-session")));
        assertEquals(401, status(get("/api/events/live").header("Authorization", "ManagedSession not-a-real-session")));
        assertEquals(401, status(get("/api/events/live").header("Authorization", "CabinToken not-a-real-link")));
        assertEquals(0, broadcaster.subscriberCount());
    }

    @Test
    void aValidCabinSessionOpensTheStreamByHeaderAndByTheQueryParameterEventSourceUses() throws Exception {
        String session = cabinSessions.issue("member@example.com").token();

        MvcResult byQuery = open(get("/api/events/live").param("cabin_session", session));
        assertEquals(200, byQuery.getResponse().getStatus());
        assertTrue(byQuery.getRequest().isAsyncStarted());
        assertEquals(1, broadcaster.subscriberCount());

        MvcResult byHeader = open(get("/api/events/live").header("Authorization", "CabinSession " + session));
        assertTrue(byHeader.getRequest().isAsyncStarted());
        assertEquals(2, broadcaster.subscriberCount());
    }

    @Test
    void managedUsersMatchTheDocumentedReadAccessOfAnyManagedSession() throws Exception {
        // GoogleAuthInterceptor: a managed session gets the broad read access a Google account gets; VIEWER is read-only
        // for writes. The stream is a read, so both roles may open it, as they may read the bare event collection.
        for (ManagedUserRole role : List.of(ManagedUserRole.HOUSEHOLD_MEMBER, ManagedUserRole.VIEWER)) {
            MvcResult result = open(get("/api/events/live").header("Authorization", "ManagedSession " + managedToken(role)));
            assertEquals(200, result.getResponse().getStatus(), role.name());
            assertTrue(result.getRequest().isAsyncStarted(), role.name());
        }
        assertEquals(2, broadcaster.subscriberCount());
    }

    @Test
    void everyGuestScopeIsRefusedTheStreamIncludingObservationsReadAndAllScopesTogether() throws Exception {
        for (List<String> scope : List.of(List.of("observations_read"), List.of("device_states"), List.of("alerts_read"),
                List.of("dashboard"), List.of("roof_spec"),
                List.of("dashboard", "device_states", "alerts_read", "observations_read", "roof_spec"))) {
            String guest = accessTokens.create("g", scope, null, "admin@example.com").token();
            assertEquals(403, status(get("/api/events/live").header("Authorization", "CabinToken " + guest)), scope.toString());
            assertEquals(403, status(get("/api/events/live").param("t", guest)), scope + " by ?t=");
        }
        assertEquals(0, broadcaster.subscriberCount());
    }

    @Test
    void theLiveStreamIsGatedExactlyLikeTheBareCollectionForEveryCredentialThatIsRefused() throws Exception {
        String observations = accessTokens.create("g", List.of("observations_read"), null, "admin@example.com").token();
        String demo = accessTokens.create("demo", List.of("demo"), Duration.ofDays(1), "admin@example.com").token();
        List<Map<String, String>> credentials = List.of(
            Map.of(),
            Map.of("Authorization", "CabinSession not-a-real-session"),
            Map.of("Authorization", "CabinToken " + observations),
            Map.of("Authorization", "CabinToken " + demo));
        for (Map<String, String> headers : credentials) {
            MockHttpServletRequestBuilder live = get("/api/events/live");
            MockHttpServletRequestBuilder bare = get("/api/events");
            headers.forEach((name, value) -> { live.header(name, value); bare.header(name, value); });
            int liveStatus = status(live);
            assertEquals(status(bare), liveStatus, headers.toString());
            assertTrue(liveStatus == 401 || liveStatus == 403, headers.toString());
        }
        assertEquals(0, broadcaster.subscriberCount());
    }

    @Test
    void aDemoTokenIsDeniedByTheDemoFilterBeforeAnyHandlerRuns() throws Exception {
        String demo = accessTokens.create("demo", List.of("demo"), Duration.ofDays(1), "admin@example.com").token();
        MockHttpServletResponse response = open(get("/api/events/live").header("Authorization", "CabinToken " + demo)).getResponse();
        assertEquals(403, response.getStatus());
        assertTrue(response.getContentAsString().contains("GUEST_SCOPE_NOT_INCLUDED"));
        // also when respelled with a path parameter, which Spring still routes to the same handler
        assertEquals(403, status(get("/api/events/live;x=1").header("Authorization", "CabinToken " + demo)));
        assertEquals(0, broadcaster.subscriberCount());
    }

    @Test
    void anEventFansOutToEverySubscriberAndAClosedSubscriberIsRemovedWhileTheRestKeepReceiving() throws Exception {
        String session = cabinSessions.issue("member@example.com").token();
        MvcResult first = open(get("/api/events/live").param("cabin_session", session));
        MvcResult second = open(get("/api/events/live").param("cabin_session", session));
        assertEquals(2, broadcaster.subscriberCount());

        broadcaster.broadcast(event("evt-1", "TELEMETRY"));
        for (MvcResult stream : List.of(first, second)) {
            String body = stream.getResponse().getContentAsString();
            assertTrue(body.contains("event:cabin-event"), body);
            assertTrue(body.contains("\"eventId\":\"evt-1\""), body);
        }

        // the second browser goes away (the servlet container completes its request): it is dropped; the first still receives
        second.getRequest().getAsyncContext().complete();
        assertEquals(1, broadcaster.subscriberCount());
        broadcaster.broadcast(event("evt-2", "TELEMETRY"));
        assertEquals(1, broadcaster.subscriberCount());
        assertTrue(first.getResponse().getContentAsString().contains("\"eventId\":\"evt-2\""));
        assertFalse(second.getResponse().getContentAsString().contains("\"eventId\":\"evt-2\""));
    }

    @Test
    void aSubscriberWhoseEmitterAlreadyEndedIsRemovedByTheNextFailedSend() {
        SseEmitter ended = broadcaster.subscribe();
        broadcaster.subscribe();
        assertEquals(2, broadcaster.subscriberCount());
        ended.complete();

        broadcaster.broadcast(event("evt-3", "TELEMETRY"));

        assertEquals(1, broadcaster.subscriberCount());
    }

    @Test
    void currentBehaviorAnAuthorizedSubscriberReceivesEveryPersistedEventTypeCameraAndMotionIncluded() throws Exception {
        // Characterization, not a ruling: nothing filters the payload by type once the session gate is passed.
        String session = cabinSessions.issue("member@example.com").token();
        MvcResult stream = open(get("/api/events/live").param("cabin_session", session));

        broadcaster.broadcast(event("evt-motion", "MOTION_ON"));

        String body = stream.getResponse().getContentAsString();
        assertTrue(body.contains("\"eventType\":\"MOTION_ON\""), body);
    }
}
