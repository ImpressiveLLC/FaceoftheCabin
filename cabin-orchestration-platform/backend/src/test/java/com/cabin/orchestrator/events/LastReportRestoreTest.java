package com.cabin.orchestrator.events;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.model.DeviceCapability;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceStatus;
import com.cabin.orchestrator.devices.model.DeviceType;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** A restart must not leave a reporting device UNKNOWN, or present the start time as a report. */
class LastReportRestoreTest {

    private static final String AWAITING = DeviceRegistry.AWAITING_FIRST_REPORT;
    private final Instant reportedAt = Instant.now().minusSeconds(600);
    private final DeviceRegistry registry = new DeviceRegistry(List.of());
    private final CabinEventService events = mock(CabinEventService.class);
    private final LastReportRestore restore = new LastReportRestore(registry, events);

    private String device(String id, String adapter) {
        registry.registerDescriptor(new DeviceDescriptor(id, "Synthetic " + id, DeviceType.TEMPERATURE_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), adapter, "synthetic/" + id, true, "cabin"));
        return id;
    }

    private void logged(String id, Map<String, Object> payload) {
        when(events.latestTelemetryByDevice(any())).thenReturn(List.of(
            new CabinEvent("e-" + id, id, "TELEMETRY", "INFO", reportedAt, payload)));
    }

    @Test
    void aNewRowIsMarkedAsNotYetReported() {
        String id = device("z2m-synthetic", "mqtt");
        assertThat(registry.get(id).state()).isEqualTo("UNKNOWN");
        assertThat(registry.get(id).attributes()).containsEntry(AWAITING, true);
    }

    @Test
    void theLastReportComesBackWithItsOwnTime() {
        String id = device("z2m-synthetic", "mqtt");
        logged(id, Map.of("humidity", 44, "enabled", false));

        restore.restore();

        DeviceStatus status = registry.get(id);
        assertThat(status.state()).isEqualTo("ONLINE");
        assertThat(status.lastSeen()).isEqualTo(reportedAt);
        assertThat(status.attributes()).containsEntry("humidity", 44).containsEntry("enabled", true)
            .doesNotContainKey(AWAITING);
    }

    @Test
    void aLeakReportedBeforeTheRestartIsStillAnAlarm() {
        String id = device("z2m-synthetic-leak", "mqtt");
        logged(id, Map.of("water_leak", true));

        restore.restore();

        assertThat(registry.get(id).state()).isEqualTo("ALARM");
    }

    @Test
    void aLiveReportIsNeverOverwritten() {
        String id = device("z2m-synthetic", "mqtt");
        DeviceStatus before = registry.get(id);
        Instant live = before.lastSeen().plusSeconds(5);
        registry.update(new DeviceStatus(id, before.type(), before.name(), "ONLINE", live,
            Map.of("humidity", 51, AWAITING, true), before.location()));
        logged(id, Map.of("humidity", 44));

        restore.restore();

        assertThat(registry.get(id).lastSeen()).isEqualTo(live);
        assertThat(registry.get(id).attributes()).containsEntry("humidity", 51).doesNotContainKey(AWAITING);
    }

    @Test
    void aHomeAssistantRowIsLeftForTheNextPoll() {
        String id = device("ha-synthetic", "ha_rest");
        logged(id, Map.of("humidity", 44));

        restore.restore();

        assertThat(registry.get(id).state()).isEqualTo("UNKNOWN");
    }

    @Test
    void aFailedReadLeavesTheRegistryAsItWas() {
        String id = device("z2m-synthetic", "mqtt");
        when(events.latestTelemetryByDevice(any())).thenThrow(new IllegalStateException("synthetic"));

        restore.restore();

        assertThat(registry.get(id).state()).isEqualTo("UNKNOWN");
    }
}
