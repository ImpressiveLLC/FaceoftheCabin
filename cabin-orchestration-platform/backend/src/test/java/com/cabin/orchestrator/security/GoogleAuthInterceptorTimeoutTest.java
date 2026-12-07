package com.cabin.orchestrator.security;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.http.HttpMethod;
import org.springframework.http.client.ClientHttpRequest;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.client.RestTemplate;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.URI;
import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

/** W-225: the tokeninfo call is bounded. Everything here talks only to loopback sockets, never to Google. */
class GoogleAuthInterceptorTimeoutTest {

    private GoogleAuthInterceptor interceptor;

    @BeforeEach
    void setUp() {
        // Mocks answer "not one of ours" (empty Optional), so the bearer token falls through to the Google check.
        interceptor = new GoogleAuthInterceptor(mock(CabinAccessTokenService.class), mock(ManagedUserService.class),
            mock(CabinSessionService.class));
        ReflectionTestUtils.setField(interceptor, "expectedClientId", "");
        ReflectionTestUtils.setField(interceptor, "adminEmailsRaw", "");
    }

    @Test
    void theRealClientCarriesTheConnectAndReadTimeouts() {
        RestTemplate http = (RestTemplate) ReflectionTestUtils.getField(interceptor, "http");
        Object factory = http.getRequestFactory();
        assertInstanceOf(SimpleClientHttpRequestFactory.class, factory);
        assertEquals(3_000, ReflectionTestUtils.getField(factory, "connectTimeout"));
        assertEquals(5_000, ReflectionTestUtils.getField(factory, "readTimeout"));
    }

    @Test
    @Timeout(20)
    void aServerThatNeverAnswersGives401AndNoIdentity() throws Exception {
        // The socket accepts the connection into its backlog and never writes a byte.
        try (ServerSocket silent = new ServerSocket(0, 5, InetAddress.getLoopbackAddress())) {
            sendTokeninfoTo(silent.getLocalPort(), 300);
            assertRejected();
        }
    }

    @Test
    @Timeout(20)
    void aRefusedConnectionGives401AndNoIdentity() throws Exception {
        int closedPort;
        try (ServerSocket once = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            closedPort = once.getLocalPort();
        }
        sendTokeninfoTo(closedPort, 300);
        assertRejected();
    }

    @Test
    @Timeout(20)
    void aPromptAnswerStillSignsIn() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", exchange -> {
            byte[] body = "{\"email\":\"member@example.com\",\"aud\":\"x\"}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        try {
            sendTokeninfoTo(server.getAddress().getPort(), 5_000);
            var request = request();
            var response = new MockHttpServletResponse();
            assertTrue(interceptor.preHandle(request, response, new Object()));
            assertEquals("member@example.com", request.getAttribute(GoogleAuthInterceptor.REQUEST_ATTR_EMAIL));
            assertNotNull(request.getAttribute(GoogleAuthInterceptor.REQUEST_ATTR_HOUSEHOLD_ROLE));
        } finally {
            server.stop(0);
        }
    }

    private void assertRejected() throws Exception {
        var request = request();
        var response = new MockHttpServletResponse();
        assertFalse(interceptor.preHandle(request, response, new Object()));
        assertEquals(401, response.getStatus());
        assertEquals("Token validation failed", response.getErrorMessage());
        assertNull(request.getAttribute(GoogleAuthInterceptor.REQUEST_ATTR_EMAIL));
        assertNull(request.getAttribute(GoogleAuthInterceptor.REQUEST_ATTR_HOUSEHOLD_ROLE));
    }

    private static MockHttpServletRequest request() {
        var request = new MockHttpServletRequest("GET", "/api/events/status-checks");
        request.addHeader("Authorization", "Bearer not-a-real-token");
        return request;
    }

    /** Same factory type as production, redirected to a loopback port with a test-sized read timeout. */
    private void sendTokeninfoTo(int port, int readTimeoutMs) {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory() {
            @Override
            public ClientHttpRequest createRequest(URI uri, HttpMethod method) throws IOException {
                return super.createRequest(URI.create("http://127.0.0.1:" + port + "/tokeninfo"), method);
            }
        };
        factory.setConnectTimeout(1_000);
        factory.setReadTimeout(readTimeoutMs);
        ReflectionTestUtils.setField(interceptor, "http", new RestTemplate(factory));
    }
}
