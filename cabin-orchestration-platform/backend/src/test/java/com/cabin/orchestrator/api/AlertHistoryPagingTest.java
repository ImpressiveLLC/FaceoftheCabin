package com.cabin.orchestrator.api;

import com.cabin.orchestrator.alerts.AlertHistoryEntry;
import com.cabin.orchestrator.alerts.AlertHistoryService;
import com.cabin.orchestrator.alerts.JdbcAlertHistoryStore;
import com.cabin.orchestrator.events.CabinEventService;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.List;
import java.util.stream.IntStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** W-64b: the history pages only the newest entries, and says so instead of returning an empty page. */
class AlertHistoryPagingTest {

    private static final int CAP = AlertHistoryService.PER_SOURCE_CAP;
    private static final Instant NOW = Instant.parse("2026-11-30T18:00:00Z");

    private final JdbcAlertHistoryStore store = mock(JdbcAlertHistoryStore.class);
    private final CabinEventService events = mock(CabinEventService.class);
    private final AlertHistoryService history = new AlertHistoryService(store, events);

    private void rows(int count) {
        List<AlertHistoryEntry> entries = IntStream.range(0, count)
            .mapToObj(i -> AlertHistoryEntry.ofAcknowledgment("device:d" + i + ":alarm", "IGNORED",
                "invented@example.com", null, NOW.minusSeconds(i)))
            .toList();
        when(store.since(any(), any(), anyInt())).thenAnswer(call ->
            entries.subList(0, Math.min(entries.size(), call.<Integer>getArgument(2))));
    }

    @Test
    void aPageThatCrossesTheCapStopsAtIt() {
        rows(CAP + 100);
        assertEquals(100, history.history(NOW.minusSeconds(86400), null, 200, CAP - 100).size());
        assertEquals(CAP, history.history(NOW.minusSeconds(86400), null, CAP, 0).size());
    }

    @Test
    void anOffsetAtTheCapIsRefusedWithoutReading() {
        AlertController controller = new AlertController(null, null, null, history, null);
        ResponseStatusException refused = assertThrows(ResponseStatusException.class,
            () -> controller.history("7d", 100, CAP, null));
        assertEquals(HttpStatus.BAD_REQUEST, refused.getStatusCode());
        verifyNoInteractions(store, events);
    }

    @Test
    void theLastOffsetBelowTheCapStillAnswers() {
        rows(CAP);
        AlertController controller = new AlertController(null, null, null, history, null);
        assertEquals(1, controller.history("7d", 100, CAP - 1, null).size());
    }
}
