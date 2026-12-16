package com.cabin.orchestrator.storage;

import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.kafka.EventPublisher;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentCaptor;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Characterization only (W-245): pins what the spool timestamp readers do today with an absent, null, malformed,
 * wrong-type or valid time, through AutoTrimStatus.read, StorageTrimService.view and announceAutoResult.
 * Any behavior change in the shared parse must show up here first. No production code is touched.
 */
class TimestampFallbackCharacterizationTest {

    /** Raw JSON literal for the timestamp field, or null when the key is absent. */
    private static final Map<String, String> UNUSABLE = new LinkedHashMap<>();
    static {
        UNUSABLE.put("absent", null);
        UNUSABLE.put("null", "null");
        UNUSABLE.put("empty text", "\"\"");
        UNUSABLE.put("malformed text", "\"yesterday\"");
        UNUSABLE.put("no zone", "\"2026-12-15T10:00:00\"");
        UNUSABLE.put("date only", "\"2026-12-15\"");
        // epoch seconds a minute before the fixed "now" used by the AutoTrimStatus tests: a number must not be read as a time
        UNUSABLE.put("number", String.valueOf(Instant.parse("2026-12-15T11:59:00Z").getEpochSecond()));
        UNUSABLE.put("boolean", "true");
        UNUSABLE.put("object", "{\"at\":\"2026-12-15T10:00:00Z\"}");
        UNUSABLE.put("array", "[\"2026-12-15T10:00:00Z\"]");
    }

    @TempDir Path spool;

    private static String field(String name, String raw) {
        return raw == null ? "" : "\"" + name + "\":" + raw + ",";
    }

    private void plan(String rawPlannedAt, boolean enabled) throws IOException {
        Files.writeString(spool.resolve("plan.json"), "{" + field("plannedAt", rawPlannedAt) + "\"sizesMeasured\":true,"
            + "\"auto\":{\"enabled\":" + enabled + ",\"aboveFull\":70,\"downTo\":55,\"floorKeep\":3},\"targets\":[]}");
    }

    private void result(String rawFinishedAt, String id, boolean auto, boolean ok, boolean reached) throws IOException {
        Files.writeString(spool.resolve("result.json"), "{" + field("finishedAt", rawFinishedAt) + "\"requestId\":\"" + id
            + "\",\"ok\":" + ok + ",\"removed\":2,\"freedBytes\":1,\"auto\":" + auto + ",\"reachedTarget\":" + reached + ",\"output\":\"x\"}");
    }

    private StorageTrimService service(EventPublisher publisher) {
        StorageMonitorService monitor = mock(StorageMonitorService.class);
        when(monitor.snapshot()).thenReturn(List.of(
            Map.of("mount", "storage-hdd", "available", true, "usedPercent", 80, "freeGb", 225.0, "totalGb", 916.0)));
        return new StorageTrimService(monitor, publisher, spool.toString());
    }

    // ---- AutoTrimStatus -----------------------------------------------------------------------

    @Test
    void anUnusablePlanTimeMakesTheInstalledPlanStaleNeverHealthy() throws Exception {
        Instant now = Instant.parse("2026-12-15T12:00:00Z");
        for (Map.Entry<String, String> bad : UNUSABLE.entrySet()) {
            plan(bad.getValue(), true);
            AutoTrimStatus s = AutoTrimStatus.read(spool, now);
            assertThat(s.installed()).as(bad.getKey()).isTrue();
            assertThat(s.enabled()).as(bad.getKey()).isTrue();
            assertThat(s.planStale()).as(bad.getKey()).isTrue();
            assertThat(s.healthy()).as(bad.getKey()).isFalse();
            assertThat(s.aboveFull()).as(bad.getKey()).isEqualTo(70);
        }
    }

    @Test
    void aValidPlanTimeIsFreshUntilItIsOlderThanTwelveHours() throws Exception {
        Instant now = Instant.parse("2026-12-15T12:00:00Z");
        plan("\"" + now.minusSeconds(11 * 3600) + "\"", true);
        assertThat(AutoTrimStatus.read(spool, now).healthy()).isTrue();
        plan("\"" + now.minusSeconds(12 * 3600) + "\"", true);
        assertThat(AutoTrimStatus.read(spool, now).planStale()).isFalse();          // the limit itself is still fresh
        plan("\"" + now.minusSeconds(12 * 3600 + 1) + "\"", true);
        assertThat(AutoTrimStatus.read(spool, now).planStale()).isTrue();
        plan("\"" + now.plusSeconds(3600) + "\"", true);                          // a plan dated in the future is not stale
        assertThat(AutoTrimStatus.read(spool, now).planStale()).isFalse();
    }

    @Test
    void anUnusableResultTimeIsNeverStuckEvenForAFailedAutomaticRun() throws Exception {
        Instant now = Instant.parse("2026-12-15T12:00:00Z");
        plan("\"" + now + "\"", true);
        for (Map.Entry<String, String> bad : UNUSABLE.entrySet()) {
            result(bad.getValue(), "auto-1", true, false, false);
            assertThat(AutoTrimStatus.read(spool, now).stuck()).as(bad.getKey()).isFalse();
        }
        result("\"" + now.minusSeconds(600) + "\"", "auto-1", true, false, false);
        assertThat(AutoTrimStatus.read(spool, now).stuck()).as("valid recent failure").isTrue();
        result("\"" + now.minusSeconds(24 * 3600) + "\"", "auto-1", true, false, false);
        assertThat(AutoTrimStatus.read(spool, now).stuck()).as("exactly 24 hours old").isTrue();
        result("\"" + now.minusSeconds(24 * 3600 + 1) + "\"", "auto-1", true, false, false);
        assertThat(AutoTrimStatus.read(spool, now).stuck()).as("older than 24 hours").isFalse();
    }

    // ---- StorageTrimService.view --------------------------------------------------------------

    @Test
    @SuppressWarnings("unchecked")
    void viewWithAnUnusablePlanTimeShowsNoTimeAndStaleButStillInstalled() throws Exception {
        for (Map.Entry<String, String> bad : UNUSABLE.entrySet()) {
            plan(bad.getValue(), true);
            Map<String, Object> v = service(mock(EventPublisher.class)).view();
            assertThat(v).as(bad.getKey()).containsEntry("installed", true).containsEntry("stale", true)
                .containsEntry("autoTrim", "stale").containsEntry("plannedAt", null).containsEntry("planAgeSeconds", null);
        }
        plan("\"yesterday\"", false);
        assertThat(service(mock(EventPublisher.class)).view()).containsEntry("autoTrim", "disabled").containsEntry("stale", true);
    }

    @Test
    void viewWithAValidPlanTimeEchoesItAsAnIsoInstantAndNotStale() throws Exception {
        Instant at = Instant.now().minusSeconds(90);
        plan("\"" + at + "\"", true);
        Map<String, Object> v = service(mock(EventPublisher.class)).view();
        assertThat(v).containsEntry("installed", true).containsEntry("stale", false).containsEntry("autoTrim", "on")
            .containsEntry("plannedAt", at.toString());
        assertThat((Long) v.get("planAgeSeconds")).isBetween(90L, 120L);
    }

    @Test
    void viewWithNoPlanFileIsNotInstalledAndShowsNoTimeKeys() {
        Map<String, Object> v = service(mock(EventPublisher.class)).view();
        assertThat(v).containsEntry("installed", false).containsEntry("autoTrim", "not-installed")
            .doesNotContainKey("plannedAt").doesNotContainKey("planAgeSeconds");
    }

    // ---- StorageTrimService.announceAutoResult ------------------------------------------------

    @Test
    void anAutomaticResultWithAnUnusableTimeIsConsumedSilentlyAndNeverAnnouncedLater() throws Exception {
        for (Map.Entry<String, String> bad : UNUSABLE.entrySet()) {
            EventPublisher publisher = mock(EventPublisher.class);
            StorageTrimService service = service(publisher);
            result(bad.getValue(), "auto-x", true, false, false);
            service.announceAutoResult();
            verify(publisher, never()).publish(any());
            // the same request id with a good, recent time is then skipped: the id was already marked announced
            result("\"" + Instant.now() + "\"", "auto-x", true, false, false);
            service.announceAutoResult();
            verify(publisher, never()).publish(any());
            // a different request id with a good, recent time is announced
            result("\"" + Instant.now() + "\"", "auto-y", true, false, false);
            service.announceAutoResult();
            verify(publisher, times(1)).publish(any(CabinEvent.class));
        }
    }

    @Test
    void anAutomaticResultAtTheFifteenMinuteEdgeAnnouncesJustInsideAndSkipsJustOutside() throws Exception {
        EventPublisher publisher = mock(EventPublisher.class);
        StorageTrimService service = service(publisher);
        result("\"" + Instant.now().minusSeconds(14 * 60) + "\"", "auto-in", true, true, true);
        service.announceAutoResult();
        ArgumentCaptor<CabinEvent> c = ArgumentCaptor.forClass(CabinEvent.class);
        verify(publisher, times(1)).publish(c.capture());
        assertThat(c.getValue().payload()).containsEntry("reachedTarget", true);
        result("\"" + Instant.now().minusSeconds(16 * 60) + "\"", "auto-out", true, true, true);
        service.announceAutoResult();
        verify(publisher, times(1)).publish(any());
    }
}
