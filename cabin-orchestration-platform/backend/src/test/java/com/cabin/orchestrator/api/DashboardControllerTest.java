package com.cabin.orchestrator.api;

import com.cabin.orchestrator.security.demo.DemoAccessFilter;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Covers the "Template Configuration Fields" this session added --
 * platform and remoteAccess are the two new fields a template clone must
 * set at deploy time (see ROADMAP.md), surfaced verbatim through
 * GET /api/dashboard/config so the Config panel can display them without
 * any extra plumbing.
 */
class DashboardControllerTest {

    @Test
    void surfacesConfiguredPlatformAndRemoteAccess() {
        DashboardController controller = new DashboardController(
            "https://family.example.com", "Self-hosted — Lenovo M920q", "Tailscale,Cloudflare Tunnel");

        Map<String, Object> config = controller.config(new MockHttpServletRequest());

        assertEquals("Self-hosted — Lenovo M920q", config.get("platform"));
        assertEquals("Tailscale,Cloudflare Tunnel", config.get("remoteAccess"));
        assertEquals("https://family.example.com", config.get("familyDashboardUrl"));
    }

    @Test
    void defaultsGuideATemplateCloneTowardConfiguringThem() {
        // Matches @Value's default expressions in the real constructor
        // annotations -- a fresh clone with nothing set yet should read as
        // "needs setup", not silently look like a real value, except for
        // remoteAccess which intentionally defaults to Tailscale (this
        // project's documented default remote-access path for a new
        // instance) rather than an empty/unconfigured-looking string.
        DashboardController controller = new DashboardController(
            "https://family.example.com",
            "Not configured — set CABIN_INSTANCE_PLATFORM",
            "Tailscale");

        Map<String, Object> config = controller.config(new MockHttpServletRequest());

        assertEquals("Not configured — set CABIN_INSTANCE_PLATFORM", config.get("platform"));
        assertEquals("Tailscale", config.get("remoteAccess"));
    }

    // W-115 / D22: a demo caller is not handed the Family Dashboard address (no UI consumer; deployment-set value).
    @Test
    void aDemoRequestOmitsOnlyTheFamilyDashboardAddress() {
        DashboardController controller = new DashboardController(
            "https://family.example.com", "Self-hosted", "Tailscale");
        MockHttpServletRequest demo = new MockHttpServletRequest("GET", "/api/dashboard/config");
        demo.setAttribute(DemoAccessFilter.REQUEST_ATTR_DEMO_TOKEN_ID, "tok-1");

        Map<String, Object> config = controller.config(demo);

        assertFalse(config.containsKey("familyDashboardUrl"), "serialized keys: " + config.keySet());
        assertFalse(config.toString().contains("family.example.com"));
        assertEquals("Cabin Orchestration Platform", config.get("platformName"));
        assertEquals("Self-hosted", config.get("platform"));
        assertEquals("Tailscale", config.get("remoteAccess"));
        assertEquals(4, controller.config(new MockHttpServletRequest()).size());
        assertEquals(3, config.size());
    }

    @Test
    void anAuthorizedOrAnonymousRequestStillGetsTheFamilyDashboardAddress() {
        DashboardController controller = new DashboardController(
            "https://family.example.com", "Self-hosted", "Tailscale");
        for (MockHttpServletRequest request : new MockHttpServletRequest[] {
                new MockHttpServletRequest("GET", "/api/dashboard/config") }) {
            assertTrue(controller.config(request).containsKey("familyDashboardUrl"));
            assertEquals("https://family.example.com", controller.config(request).get("familyDashboardUrl"));
        }
    }
}
