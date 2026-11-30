package com.cabin.orchestrator.devices;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Instant;
import java.time.temporal.ChronoUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

@Testcontainers
class JdbcCheckinDeclarationStoreIntegrationTest {

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine");

    @Test
    void aDeclarationIsStoredReplacedSurvivesARestartAndIsRemoved() {
        JdbcTemplate jdbc = new JdbcTemplate(new DriverManagerDataSource(
            POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword()));
        JdbcCheckinDeclarationStore store = new JdbcCheckinDeclarationStore(jdbc);
        Instant at = Instant.now().truncatedTo(ChronoUnit.MILLIS);

        store.put(new CheckinDeclarations.Declaration("d1", 60, "a@example.test", at));
        store.put(new CheckinDeclarations.Declaration("d1", 90, "b@example.test", at));

        CheckinDeclarations.Declaration saved = new JdbcCheckinDeclarationStore(jdbc).all().get("d1");
        assertEquals(new CheckinDeclarations.Declaration("d1", 90, "b@example.test", at), saved);

        store.remove("d1");
        assertTrue(store.all().isEmpty());
    }
}
