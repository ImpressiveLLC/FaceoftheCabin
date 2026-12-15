package com.cabin.orchestrator.events;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.mockito.ArgumentMatchers;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Pins what lastKnown does today (W245, Codex 7746804723 option A: tests first, behaviour unchanged). The query itself is not
 * exercised here; these cover how each kind of answer is read, including that a database failure is reported as "unknown".
 */
class JdbcOccupancyHistoryTest {

    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final JdbcOccupancyHistory history = new JdbcOccupancyHistory(jdbc);

    private void answers(List<String> rows) {
        when(jdbc.queryForList(ArgumentMatchers.anyString(), ArgumentMatchers.eq(String.class), ArgumentMatchers.<Object>any()))
            .thenReturn(rows);
    }

    @Test
    void trueIsKnownAsTrue() {
        answers(List.of("true"));
        assertEquals(Optional.of(true), history.lastKnown("sensor-1"));
    }

    @Test
    void falseIsKnownAsFalse() {
        answers(List.of("false"));
        assertEquals(Optional.of(false), history.lastKnown("sensor-1"));
    }

    @Test
    void noStoredRowIsUnknown() {
        answers(List.of());
        assertEquals(Optional.empty(), history.lastKnown("sensor-1"));
    }

    @Test
    void anyOtherStoredTextIsUnknownNotGuessed() {
        for (String text : List.of("TRUE", "1", "yes", "null", "")) {
            answers(List.of(text));
            assertEquals(Optional.empty(), history.lastKnown("sensor-1"), text);
        }
    }

    @Test
    void anSqlNullIsUnknownAndNeverLooksBackToAnOlderValue() {
        // an explicit JSON null in the payload passes jsonb_exists and ->> returns SQL NULL
        answers(java.util.Collections.singletonList(null));
        assertEquals(Optional.empty(), history.lastKnown("sensor-1"));
        answers(java.util.Arrays.asList(null, "true"));
        assertEquals(Optional.empty(), history.lastKnown("sensor-1"));
    }

    @Test
    void onlyTheNewestRowIsRead() {
        answers(List.of("false", "true"));
        assertEquals(Optional.of(false), history.lastKnown("sensor-1"));
    }

    @Test
    void aDatabaseFailureIsUnknownAndNeverThrows() {
        when(jdbc.queryForList(ArgumentMatchers.anyString(), ArgumentMatchers.eq(String.class), ArgumentMatchers.<Object>any()))
            .thenThrow(new DataAccessResourceFailureException("connection refused"));
        assertEquals(Optional.empty(), history.lastKnown("sensor-1"));
    }

    @Test
    void aRuntimeFailureIsUnknownAndNeverThrows() {
        when(jdbc.queryForList(ArgumentMatchers.anyString(), ArgumentMatchers.eq(String.class), ArgumentMatchers.<Object>any()))
            .thenThrow(new IllegalStateException("unexpected"));
        assertEquals(Optional.empty(), history.lastKnown("sensor-1"));
    }

    @Test
    void aFailureIsLoggedOnceWithTheDeviceAndExceptionClassOnly() {
        Logger logger = (Logger) LoggerFactory.getLogger(JdbcOccupancyHistory.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        try {
            when(jdbc.queryForList(ArgumentMatchers.anyString(), ArgumentMatchers.eq(String.class), ArgumentMatchers.<Object>any()))
                .thenThrow(new DataAccessResourceFailureException("password=hunter2 host=db.internal"));
            assertEquals(Optional.empty(), history.lastKnown("sensor-1"));
            assertEquals(1, appender.list.size());
            ILoggingEvent event = appender.list.get(0);
            assertEquals(Level.WARN, event.getLevel());
            assertEquals("occupancy history unavailable for sensor-1: DataAccessResourceFailureException", event.getFormattedMessage());
            assertEquals(null, event.getThrowableProxy());   // no stack trace, no exception message
        } finally {
            logger.detachAppender(appender);
        }
    }

    @Test
    void anSqlNullIsASuccessfulReadAndLogsNothing() {
        Logger logger = (Logger) LoggerFactory.getLogger(JdbcOccupancyHistory.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        try {
            answers(java.util.Collections.singletonList(null));
            assertEquals(Optional.empty(), history.lastKnown("sensor-1"));
            assertEquals(0, appender.list.size());
        } finally {
            logger.detachAppender(appender);
        }
    }

    @Test
    void nothingIsLoggedForAnAnswerOfAnyKind() {
        Logger logger = (Logger) LoggerFactory.getLogger(JdbcOccupancyHistory.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        try {
            for (List<String> rows : List.of(List.of("true"), List.of("false"), List.<String>of(), List.of("odd"), java.util.Collections.<String>singletonList(null))) {
                answers(rows);
                history.lastKnown("sensor-1");
            }
            assertEquals(0, appender.list.size());
        } finally {
            logger.detachAppender(appender);
        }
    }
}
