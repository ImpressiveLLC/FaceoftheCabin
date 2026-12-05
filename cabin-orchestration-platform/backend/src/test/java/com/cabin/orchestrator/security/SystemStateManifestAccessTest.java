package com.cabin.orchestrator.security;

import com.cabin.orchestrator.api.SystemStateManifestController;
import com.cabin.orchestrator.ontology.SystemStateManifestService;
import com.cabin.orchestrator.security.demo.*;
import org.junit.jupiter.api.*;
import org.springframework.context.annotation.*;
import org.springframework.mock.web.MockServletContext;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;
import java.time.Instant;
import java.util.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Actual MVC route registration, interceptor and demo filter; only credential stores and capture are stubbed. */
class SystemStateManifestAccessTest {
    private AnnotationConfigWebApplicationContext context;
    private MockMvc mvc;
    private SystemStateManifestService capture;

    @Configuration @EnableWebMvc
    static class Config {
        @Bean CabinAccessTokenService tokens() { return mock(CabinAccessTokenService.class); }
        @Bean ManagedUserService managed() { return mock(ManagedUserService.class); }
        @Bean CabinSessionService sessions() { return mock(CabinSessionService.class); }
        @Bean SystemStateManifestService capture() { return mock(SystemStateManifestService.class); }
        @Bean SystemStateManifestController controller(SystemStateManifestService service) { return new SystemStateManifestController(service); }
        @Bean GoogleAuthInterceptor auth(CabinAccessTokenService tokens, ManagedUserService managed, CabinSessionService sessions) {
            var auth = new GoogleAuthInterceptor(tokens, managed, sessions);
            ReflectionTestUtils.setField(auth, "adminEmailsRaw", "admin@example.test");
            return auth;
        }
        @Bean WebConfig webConfig(GoogleAuthInterceptor auth) {
            var config = new WebConfig(auth);
            ReflectionTestUtils.setField(config, "googleAuthEnabled", true);
            return config;
        }
    }

    @BeforeEach void setUp() {
        context = new AnnotationConfigWebApplicationContext();
        context.setServletContext(new MockServletContext());
        context.register(Config.class);
        context.refresh();
        ReflectionTestUtils.setField(context.getBean(GoogleAuthInterceptor.class), "adminEmailsRaw", "admin@example.test");
        capture = context.getBean(SystemStateManifestService.class);
        var tokens = context.getBean(CabinAccessTokenService.class);
        var sessions = context.getBean(CabinSessionService.class);
        var managed = context.getBean(ManagedUserService.class);
        when(sessions.validateAndExtend("admin")).thenReturn(Optional.of("admin@example.test"));
        when(sessions.validateAndExtend("adult")).thenReturn(Optional.of("adult@example.test"));
        when(managed.validateSession("viewer")).thenReturn(Optional.of(new ManagedUser("viewer", "admin@example.test",
            "Viewer", ManagedUserRole.VIEWER, true, "admin", Instant.EPOCH)));
        when(tokens.lookup("demo")).thenReturn(Optional.of(new CabinAccessToken("demo-id", "demo", "demo",
            List.of("demo"), null, null, "admin", Instant.EPOCH)));
        mvc = MockMvcBuilders.webAppContextSetup(context)
            .addFilters(new DemoAccessFilter(tokens, mock(DemoPresenceClassifier.class))).build();
    }
    @AfterEach void close() { context.close(); }

    @Test void anonymousGetAndHeadFailEvenWithClientRoleClaim() throws Exception {
        mvc.perform(get("/api/system/state-manifest").header("X-Household-Role", "ADMINISTRATOR"))
            .andExpect(status().isUnauthorized());
        mvc.perform(head("/api/system/state-manifest")).andExpect(status().isUnauthorized());
        verifyNoInteractions(capture);
    }
    @Test void realAdminGetAndHeadReachCaptureWithoutCaching() throws Exception {
        mvc.perform(get("/api/system/state-manifest").header("Authorization", "CabinSession admin"))
            .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"));
        mvc.perform(head("/api/system/state-manifest").header("Authorization", "CabinSession admin"))
            .andExpect(status().isOk());
        verify(capture, times(2)).capture();
    }
    @Test void adultManagedAndDemoCannotCapture() throws Exception {
        for (String credential : List.of("CabinSession adult", "ManagedSession viewer", "CabinToken demo")) {
            mvc.perform(get("/api/system/state-manifest").header("Authorization", credential)).andExpect(status().isForbidden());
            mvc.perform(head("/api/system/state-manifest").header("Authorization", credential)).andExpect(status().isForbidden());
        }
        verifyNoInteractions(capture);
    }
}
