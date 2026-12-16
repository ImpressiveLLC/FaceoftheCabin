package com.cabin.orchestrator.recovery;

import com.cabin.orchestrator.alerts.ActiveAlert;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Characterization only (W-245): pins what the recovery heartbeat reader does with an absent, null, malformed,
 * wrong-type or valid time in writtenAt, a component's lastOkAt and a component's downSince. Observed through
 * view() and activeAlerts(). No production code is touched.
 */
class RecoveryTimestampFallbackCharacterizationTest {

    private static final Instant NOW = Instant.parse("2026-11-03T12:00:00Z");

    /** Raw JSON literal, or null when the key is absent. */
    private static final Map<String, String> UNUSABLE = new LinkedHashMap<>();
    static {
        UNUSABLE.put("absent", null);
        UNUSABLE.put("null", "null");
        UNUSABLE.put("empty text", "\"\"");
        UNUSABLE.put("malformed text", "\"yesterday\"");
        UNUSABLE.put("no zone", "\"2026-11-03T11:59:30\"");
        UNUSABLE.put("date only", "\"2026-11-03\"");
        UNUSABLE.put("number", "1762171170");
        UNUSABLE.put("boolean", "true");
        UNUSABLE.put("object", "{\"at\":\"2026-11-03T11:59:30Z\"}");
        UNUSABLE.put("array", "[\"2026-11-03T11:59:30Z\"]");
    }

    @TempDir Path dir;

    private RecoveryHeartbeatService service() {
        return new RecoveryHeartbeatService(true, dir.toString(), 300);
    }

    private static String field(String name, String raw) {
        return raw == null ? "" : "\"" + name + "\":" + raw + ",";
    }

    private void write(String rawWrittenAt, String components) throws IOException {
        Files.writeString(dir.resolve("state.json"), "{" + field("writtenAt", rawWrittenAt)
            + "\"schemaVersion\":1,\"host\":\"m920q\",\"intervalSeconds\":60,\"missLimit\":5,\"status\":\"running\","
            + "\"components\":[" + components + "]}");
    }

    private static String component(String name, String status, String rawLastOk, String rawDownSince) {
        return "{\"name\":\"" + name + "\",\"status\":\"" + status + "\"," + field("lastOkAt", rawLastOk)
            + field("downSince", rawDownSince) + "\"misses\":" + ("down".equals(status) ? 6 : 0) + ",\"detail\":\"d\"}";
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> row(String name) {
        List<Map<String, Object>> rows = (List<Map<String, Object>>) service().view(NOW).get("components");
        return rows.stream().filter(r -> name.equals(r.get("name"))).findFirst().orElseThrow();
    }

    // ---- writtenAt ----------------------------------------------------------------------------

    @Test
    void anUnusableWrittenAtMeansTheStateFileCannotBeTrustedSoNothingElseIsShown() throws IOException {
        for (Map.Entry<String, String> bad : UNUSABLE.entrySet()) {
            write(bad.getValue(), component("backend", "ok", "\"2026-11-03T11:59:30Z\"", null));
            Map<String, Object> view = service().view(NOW);
            assertThat(view).as(bad.getKey()).containsEntry("state", "silent").doesNotContainKey("components")
                .doesNotContainKey("writtenAt").doesNotContainKey("ageSeconds");
            List<ActiveAlert> alerts = service().activeAlerts(NOW);
            assertThat(alerts).as(bad.getKey()).hasSize(1);
            assertThat(alerts.get(0).alertId()).as(bad.getKey()).isEqualTo("recovery:service-silent");
            assertThat(alerts.get(0).severity()).isEqualTo("CRITICAL");
            assertThat(alerts.get(0).evidenceAt()).isNull();
        }
    }

    @Test
    void aValidWrittenAtIsEchoedAsAnIsoInstantWithAgeRecomputedAtReadTime() throws IOException {
        write("\"2026-11-03T11:59:30Z\"", "");
        Map<String, Object> view = service().view(NOW);
        assertThat(view).containsEntry("state", "ok").containsEntry("writtenAt", "2026-11-03T11:59:30Z")
            .containsEntry("ageSeconds", 30L).containsEntry("stale", false);
        write("\"2026-11-03T12:30:00Z\"", "");                                      // written "after" now: age clamps to zero
        assertThat(service().view(NOW)).containsEntry("ageSeconds", 0L).containsEntry("state", "ok");
    }

    // ---- component lastOkAt -------------------------------------------------------------------

    @Test
    void anUnusableComponentLastOkAtShowsNullTimeAndNullAgeButKeepsTheRow() throws IOException {
        for (Map.Entry<String, String> bad : UNUSABLE.entrySet()) {
            write("\"2026-11-03T11:59:30Z\"", component("backend", "ok", bad.getValue(), null));
            Map<String, Object> r = row("backend");
            assertThat(r).as(bad.getKey()).containsEntry("status", "ok").containsEntry("lastOkAt", null)
                .containsEntry("ageSeconds", null);
            assertThat(service().activeAlerts(NOW)).as(bad.getKey()).isEmpty();
        }
    }

    @Test
    void aValidComponentLastOkAtIsEchoedWithItsAgeAndAFutureOneClampsToZero() throws IOException {
        write("\"2026-11-03T11:59:30Z\"", component("backend", "ok", "\"2026-11-03T11:58:00Z\"", null)
            + "," + component("kafka", "ok", "\"2026-11-03T12:10:00Z\"", null));
        assertThat(row("backend")).containsEntry("lastOkAt", "2026-11-03T11:58:00Z").containsEntry("ageSeconds", 120L);
        assertThat(row("kafka")).containsEntry("lastOkAt", "2026-11-03T12:10:00Z").containsEntry("ageSeconds", 0L);
    }

    // ---- component downSince ------------------------------------------------------------------

    @Test
    void anUnusableDownSinceOnADownComponentStillRaisesTheAlertWithNoEvidenceTime() throws IOException {
        for (Map.Entry<String, String> bad : UNUSABLE.entrySet()) {
            write("\"2026-11-03T11:59:30Z\"", component("kafka", "down", "\"2026-11-03T11:49:00Z\"", bad.getValue()));
            assertThat(row("kafka")).as(bad.getKey()).containsEntry("status", "down").containsEntry("downSince", null);
            List<ActiveAlert> alerts = service().activeAlerts(NOW);
            assertThat(alerts).as(bad.getKey()).hasSize(1);
            assertThat(alerts.get(0).alertId()).isEqualTo("recovery:component:kafka");
            assertThat(alerts.get(0).severity()).isEqualTo("CRITICAL");
            assertThat(alerts.get(0).evidenceAt()).as(bad.getKey()).isNull();
            assertThat(service().view(NOW)).containsEntry("state", "degraded");
        }
    }

    @Test
    void aValidDownSinceIsEchoedAndBecomesTheAlertEvidenceTime() throws IOException {
        write("\"2026-11-03T11:59:30Z\"", component("kafka", "down", "\"2026-11-03T11:49:00Z\"", "\"2026-11-03T11:50:00Z\""));
        assertThat(row("kafka")).containsEntry("downSince", "2026-11-03T11:50:00Z");
        assertThat(service().activeAlerts(NOW).get(0).evidenceAt()).isEqualTo(Instant.parse("2026-11-03T11:50:00Z"));
    }

    @Test
    void aDownSinceOnAnOkComponentIsNeverShown() throws IOException {
        write("\"2026-11-03T11:59:30Z\"", component("backend", "ok", "\"2026-11-03T11:59:00Z\"", "\"2026-11-03T11:50:00Z\""));
        assertThat(row("backend")).containsEntry("status", "ok").containsEntry("downSince", null);
        assertThat(service().activeAlerts(NOW)).isEmpty();
    }
}
