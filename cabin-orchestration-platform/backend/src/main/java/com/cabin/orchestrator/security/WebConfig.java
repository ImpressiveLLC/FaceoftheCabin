package com.cabin.orchestrator.security;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * /api/notes, /api/chores, /api/profiles, /api/camera, /api/schedule,
 * /api/rules (writes only — see GoogleAuthInterceptor's GET carve-out, added
 * 2026-08-14), (PATCH only, see GoogleAuthInterceptor) /api/tech-id/findings,
 * and /api/events (GET .../telemetry-history and .../reported-fields stay
 * open — see GoogleAuthInterceptor's carve-out, added 2026-09-04; every
 * other method/path, including the bare GET collection, requires a token).
 *
 * The events gate closes a real, confirmed-live exposure: a security audit
 * found it returning full unauthenticated responses (camera/motion event
 * replay — the specific "is anyone home" signal) to the open internet.
 * cabin-ui's own fetch calls to this endpoint never sent a token before
 * that change (confirmed by direct grep) — see App.jsx's authedFetch
 * threading, added in the same change, for the frontend half of this fix.
 * telemetry-history/reported-fields don't carry that signal at all (numeric
 * sensor history, not a camera/motion log) and were only ever gated by
 * sharing the /api/events/** prefix — carving them out fixed a real,
 * reported regression: SensorHistoryPanel's charting/dropdowns/history
 * silently rendered nothing for a not-signed-in caller.
 *
 * /api/devices and /api/alerts — gated 2026-09-01, ungated again 2026-09-04
 * after direct user pushback: this app's whole purpose is glanceable,
 * zero-friction status (a kiosk/wall display can't stop and OAuth every
 * time someone looks at it), and neither endpoint's content actually maps
 * onto the threat this project cares about (a physical break-in, which
 * doesn't depend on whether someone could also see the humidity reading
 * online). Device inventory (room names, vendor/model, capabilities) and
 * alert state (leak/CO/battery) don't reveal whether anyone is home right
 * now the way camera/motion events do -- that's the one signal worth
 * protecting, and it's what /api/events above still gates. Do not re-add
 * these two without the same explicit conversation this reversal came from
 * -- see the shared "Cabin Platform Decisions" ontology artifact (D14) for
 * the full reasoning either way.
 *
 * /api/devices — WRITES gated 2026-10-03 (W-31, P0), reads stay open. The
 * 2026-09-04 reversal above was about reads not revealing occupancy, and
 * that still holds. But taking /api/devices out of this list also took its
 * writes with it: POST /api/devices/{id}/command, PUT/DELETE/PATCH, lifecycle,
 * permit-join, network-scan and discovery apply/run were all reachable with
 * no credential at all, so an anonymous caller could operate the main water
 * valve, heaters and locks. Same "GET stays open, writes don't" split as
 * /api/rules, /api/kb and /api/alerts: GoogleAuthInterceptor's isDevicesRead
 * carve-out lets GET/HEAD through, and every other method needs a signed-in
 * session -- guest and demo tokens are read-only and get 403.
 *
 * /api/locations — WRITES gated 2026-10-04 (W-32), reads stay open. Found by
 * W-31's controller audit: POST/PATCH/reorder/DELETE on the place list were
 * reachable with no credential, and PATCH can repoint a place's apiBase, the
 * address the UI sends signed-in tokens to. Same split as /api/devices:
 * GoogleAuthInterceptor's isLocationsRead lets GET/HEAD through (the toolbar
 * needs the place list before sign-in); every other method needs a signed-in
 * session, and guest and demo tokens are read-only (403).
 *
 * /api/access-tokens — added 2026-09-01, admin-only management (create/
 * list/revoke) of Tier 1 guest share links. See GoogleAuthInterceptor's
 * own guest-token path (SCOPE_PATH_PREFIXES) for the other half of this:
 * a valid, unexpired, unrevoked share link is a genuine alternative
 * credential on /api/devices and /api/alerts (GET only, scope-limited),
 * checked before the Google-token requirement -- but creating/listing/
 * revoking links itself is never reachable with a guest token, only a
 * real signed-in admin.
 *
 * /api/managed-users — added 2026-09-02, Sprint 4 (Tier 2 managed users).
 * Same pattern as access-tokens above: admin CRUD (list/create/deactivate/
 * reactivate/invite) requires a real Google token. The one exception is
 * .../magic/{token}/consume, which GoogleAuthInterceptor itself exempts
 * via an exact-prefix carve-out (a managed user has no Google account by
 * definition, so the endpoint that establishes their session can't
 * require one) -- see that class's own comment. A valid managed-user
 * session (Authorization: ManagedSession {token}) is a genuine alternative
 * credential everywhere else this interceptor gates, read-only for VIEWER
 * and full read/write for HOUSEHOLD_MEMBER.
 *
 * /api/kb — added 2026-09-02, found while correcting a stale KnowledgeNode:
 * POST .../curate (writes MANUALLY_CURATED content) and .../regenerate had
 * no gate at all, reachable from the open internet. GET .../nodes stays
 * open, same GET-only carve-out pattern as /api/rules/** above.
 *
 * /api/cross-domain — added 2026-09-03, D11's authorization-model hard gate
 * (WSJF #6). Google-gated same as everything else here, but this is the
 * first route with an ADDITIONAL per-route role check on top of "is this
 * caller authenticated at all" — see CrossDomainController and
 * GoogleAuthInterceptor.REQUEST_ATTR_HOUSEHOLD_ROLE.
 *
 * /api/helpdesk — added 2026-09-03 (WSJF #8). Was previously ungated
 * entirely; required now so REQUEST_ATTR_HOUSEHOLD_ROLE actually gets
 * resolved for a real signed-in caller at all — without this, a Tiny
 * Helpdesk question could never distinguish an administrator from anyone
 * else, making the CREDENTIAL_POINTER role gate in TinyHelpdeskService
 * unreachable rather than merely permissive. Any Google token, managed
 * session, or CabinSession may ask a question — the household-role-specific
 * redaction happens inside the answer itself, not at this gate. Corrected
 * 2026-09-23 (W-2): a Tier 1 guest token may NOT, despite
 * this comment previously claiming otherwise — "helpdesk" was never a
 * SCOPE_PATH_PREFIXES entry, and POST /api/helpdesk/ask fails
 * GoogleAuthInterceptor's read-only check before scope coverage is even
 * reached. See GoogleAuthInterceptorTest's anAllScopesGuestTokenIsDeniedOnHelpdesk.
 *
 * /api/platform-import — added 2026-09-03 (WSJF #9). GET .../records is
 * ADMINISTRATOR/ADULT_HOUSEHOLD_MEMBER (read-only, no live platform call);
 * everything else (proposals, confirm) is ADMINISTRATOR only, same
 * per-route pattern as /api/cross-domain above — see PlatformImportController.
 *
 * dashboard config stays open, matching how it already worked before this
 * interceptor existed — that decision is unchanged.
 *
 * /api/auth/session — added 2026-09-04, the CabinSession exchange endpoint
 * (see AuthController and CabinSession's own doc). Gated on purpose: this
 * is where "prove who you are" turns into "stay recognized for 30 days,"
 * so it has to go through the exact same check as everything else here --
 * the interceptor's own REQUEST_ATTR_EMAIL, set by whichever of the three
 * paths (Google token, managed session, or an existing CabinSession due
 * for renewal) actually authenticated the caller. /api/auth/session/revoke
 * is deliberately NOT in this list -- signing out only requires holding
 * the token you want to invalidate, the same "no extra proof needed to
 * destroy your own credential" contract a logout endpoint always has.
 *
 * /api/presence and /api/security — gated 2026-09-05, closing a tension
 * flagged during D14's own implementation: neither had ever been gated
 * (confirmed directly against this list), yet D14's own principle -- does
 * this endpoint reveal occupancy -- applies to both more directly than to
 * almost anything else in this file. /api/presence's GET returns the live
 * at-home/at-cabin/away profile and per-person signals; its PUT is a write
 * regardless. /api/security's GET returns armed/disarmed per location,
 * which for "armed_away" specifically implies nobody's home. Unlike
 * /api/devices/alerts above, there's no non-occupancy sub-path here worth
 * carving out -- the entire endpoint is the signal D14 says is worth
 * protecting, so both are fully gated, no GET carve-out. See the shared
 * ontology artifact's D14 section for the "Unresolved D14 Tensions" pin
 * this resolves.
 *
 * /api/opportunities — added 2026-09-06, Sprint 5 WSJF #1 (Optimization
 * Opportunities). ADMINISTRATOR only for every method, including GET — see
 * OpportunitiesController's own doc for why this is an operator surface,
 * not a glanceable one.
 *
 * /api/alerts — added 2026-09-18, writes only (see GoogleAuthInterceptor's
 * isAlertsRead GET carve-out), for the new acknowledge/snooze endpoints
 * (AlertController). This does NOT reopen the 2026-09-04 D14 reversal
 * above ("/api/devices and /api/alerts... ungated again") -- that decision
 * was specifically about reads not revealing occupancy, and still holds:
 * GET /api/alerts/active, .../rules, and .../acknowledgments all stay
 * open. Silencing a leak/CO/security alert is a different category of
 * action entirely (an anonymous caller must never be able to suppress a
 * safety-relevant alert for someone else) -- same "GET stays open, writes
 * don't" split already established for /api/rules/** above.
 *
 * /api/ha — added 2026-10-02 (W-27/W-28), every method. HaServiceController
 * turns a request into a real Home Assistant service call (heater on/off,
 * preheat trigger); that's a physical-world write, the same category as
 * silencing an alert above, never an anonymous one. Does not touch D14:
 * no read lives under this path.
 *
 * /api/assistant — added 2026-10-16 (W-67 slice 1), every method. The
 * inventory GET lists every device the Ask entity resolver may target, so
 * it needs a resolved household role (AssistantInventoryController checks
 * it); it is not an open read like /api/devices. Demo tokens: DENY.
 *
 * /api/roof-spec — added 2026-10-27, comments and requested inputs for the
 * Roof Monitoring page. A "roof_spec" guest link may GET it and POST only
 * /api/roof-spec/entries (GoogleAuthInterceptor.handleGuestToken); DELETE is
 * signed-in only. No device or other route is reachable with that scope.
 *
 * /api/events/export — added 2026-11-14, the full-history telemetry download (TelemetryExportController).
 * Already under /api/events/**, so a token is required here; the controller then requires ADMINISTRATOR, because it
 * returns every sensor reading ever kept with no day limit. Guest links do not cover it (observations_read names only
 * telemetry-history and reported-fields) and demo links are denied.
 *
 * cabin.security.googleAuth.enabled defaults to true (secure by default —
 * absence of the property changes nothing). The only reason it exists is
 * local verification: there's no way to obtain a real Google access token
 * in an automated/offline test run, so integration testing this endpoint
 * needs a way to turn the gate off. Deliberately not referenced in any
 * shipped compose/.env file — set it only as an ad-hoc local override.
 */
@Configuration
public class WebConfig implements WebMvcConfigurer {

    private final GoogleAuthInterceptor authInterceptor;

    @Value("${cabin.security.googleAuth.enabled:true}")
    private boolean googleAuthEnabled;

    public WebConfig(GoogleAuthInterceptor authInterceptor) {
        this.authInterceptor = authInterceptor;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        if (!googleAuthEnabled) return;
        registry.addInterceptor(authInterceptor)
            .addPathPatterns("/api/notes/**", "/api/chores/**", "/api/profiles/**", "/api/camera/**",
                "/api/tech-id/findings/**", "/api/rules/**", "/api/schedule/**",
                "/api/events/**", "/api/access-tokens/**",
                "/api/managed-users/**", "/api/kb/**", "/api/cross-domain/**", "/api/helpdesk/**",
                "/api/platform-import/**", "/api/system/platform-info", "/api/auth/session",
                "/api/presence/**", "/api/security/**", "/api/opportunities/**", "/api/alerts/**",
                "/api/devices/**", "/api/ha/**", "/api/assistant/**", "/api/locations/**", "/api/system/storage/trim",
                "/api/system/recovery", "/api/system/state-manifest", "/api/roof-spec/**");
    }
}
