package com.cabin.orchestrator.alerts;

import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class AlertHistoryRetentionServiceTest {

    private static final Instant NOW = Instant.parse("2027-10-01T00:00:00Z");
    private final JdbcAlertHistoryStore store = mock(JdbcAlertHistoryStore.class);
    private final AlertHistoryRetentionService service =
        new AlertHistoryRetentionService(store, Clock.fixed(NOW, ZoneOffset.UTC));

    private Map<String, Object> summaryForAge(long days) {
        when(store.oldestRemovable()).thenReturn(Optional.of(NOW.minus(days, ChronoUnit.DAYS)));
        return service.summary();
    }

    @Test
    void youngerThanTheWarningAgeIsOk() {
        Map<String, Object> s = summaryForAge(299);
        assertEquals("ok", s.get("status"));
        assertEquals(299L, s.get("oldestRemovableRowAgeDays"));
        assertEquals(365, s.get("retentionDays"));
        assertEquals(300, s.get("warnAfterDays"));
    }

    @Test
    void threeHundredDaysWarns() {
        assertEquals("warn", summaryForAge(300).get("status"));
    }

    @Test
    void anEmptyTableIsOkWithNoAge() {
        when(store.oldestRemovable()).thenReturn(Optional.empty());
        Map<String, Object> s = service.summary();
        assertEquals("ok", s.get("status"));
        assertFalse(s.containsKey("oldestRemovableRowAgeDays"));
    }

    @Test
    void aReadIsCachedForAnHour() {
        summaryForAge(10);
        service.summary();
        verify(store, times(1)).oldestRemovable();
    }

    @Test
    void aFailedReadIsReportedAndRetried() {
        when(store.oldestRemovable()).thenThrow(new IllegalStateException("down"))
            .thenReturn(Optional.of(NOW.minus(400, ChronoUnit.DAYS)));
        assertEquals("unavailable", service.summary().get("status"));
        assertEquals("warn", service.summary().get("status"));
    }
}
