package com.cabin.orchestrator.mqtt;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.events.EventPublisher;
import com.cabin.orchestrator.integrations.cameras.FrigateEventReconciliationService;
import com.cabin.orchestrator.integrations.cameras.BlinkLiveviewService;
import com.cabin.orchestrator.presence.PresenceService;
import com.cabin.orchestrator.presence.PresenceSignalRegistry;
import com.cabin.orchestrator.security.SecurityStateRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.lang.reflect.Method;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

/**
 * Verifies W-182: handleFrigateDetectionEvent must call eventPublisher.publish()
 * so Frigate detections reach AlertSeverityClassifier and NtfyAlertPublisher.
 * Same class of fix as the 2026-08-06 Zigbee2MqttAdapter correction.
 *
 * Uses reflection to invoke the private method directly; no MQTT broker needed.
 */
@ExtendWith(MockitoExtension.class)
class MqttBridgeServiceFrigateTest {

    @Mock private DeviceRegistry registry;
    @Mock private EventPublisher eventPublisher;
    @Mock private PresenceService presenceService;
    @Mock private PresenceSignalRegistry presenceSignalRegistry;
    @Mock private SecurityStateRegistry securityStateRegistry;
    @Mock private FrigateEventReconciliationService frigateReconciliation;
    @Mock private BlinkLiveviewService blinkLiveviewService;

    private MqttBridgeService service;
    private Method handleFrigateDetectionEvent;

    @BeforeEach
    void setUp() throws Exception {
        service = new MqttBridgeService(registry, eventPublisher, presenceService,
            presenceSignalRegistry, securityStateRegistry, frigateReconciliation,
            blinkLiveviewService);
        handleFrigateDetectionEvent = MqttBridgeService.class
            .getDeclaredMethod("handleFrigateDetectionEvent", String.class);
        handleFrigateDetectionEvent.setAccessible(true);
    }

    @Test
    void alarmPayloadPublishesCriticalEvent() throws Exception {
        // A detection where the "after" map has alarm:true must yield CRITICAL severity.
        String payload = """
            {
              "type": "update",
              "after": {
                "id": "evt-001",
                "camera": "front-door",
                "label": "person",
                "score": 0.85,
                "has_snapshot": true,
                "has_clip": false,
                "start_time": 1700000000.0,
                "alarm": true
              }
            }
            """;

        handleFrigateDetectionEvent.invoke(service, payload);

        ArgumentCaptor<CabinEvent> captor = ArgumentCaptor.forClass(CabinEvent.class);
        verify(eventPublisher).publish(captor.capture());
        assertThat(captor.getValue().severity()).isEqualTo("CRITICAL");
    }

    @Test
    void normalDetectionPayloadPublishesInfoEvent() throws Exception {
        // A routine person detection with no alarm/leak/smoke attrs yields INFO.
        String payload = """
            {
              "type": "update",
              "after": {
                "id": "evt-002",
                "camera": "back-porch",
                "label": "person",
                "score": 0.72,
                "has_snapshot": false,
                "has_clip": false,
                "start_time": 1700000001.0
              }
            }
            """;

        handleFrigateDetectionEvent.invoke(service, payload);

        ArgumentCaptor<CabinEvent> captor = ArgumentCaptor.forClass(CabinEvent.class);
        verify(eventPublisher).publish(captor.capture());
        assertThat(captor.getValue().severity()).isEqualTo("INFO");
    }

    @Test
    void publishedEventIdMatchesFrigateEventId() throws Exception {
        // The CabinEvent id must be "frigate:" + the Frigate event id from the payload,
        // matching the deterministic key upsertDetection uses for idempotent upserts.
        String payload = """
            {
              "type": "new",
              "after": {
                "id": "evt-001",
                "camera": "front-door",
                "label": "car",
                "score": 0.91,
                "has_snapshot": true,
                "has_clip": true,
                "start_time": 1700000002.0
              }
            }
            """;

        handleFrigateDetectionEvent.invoke(service, payload);

        ArgumentCaptor<CabinEvent> captor = ArgumentCaptor.forClass(CabinEvent.class);
        verify(eventPublisher).publish(captor.capture());
        assertThat(captor.getValue().eventId()).isEqualTo("frigate:evt-001");
    }

    @Test
    void missingFrigateIdSkipsPublish() throws Exception {
        // A message with no "id" in "after" is not useful to record (intermediate
        // Frigate "new" state) and must not call eventPublisher.publish().
        String payload = """
            {
              "type": "new",
              "after": {
                "camera": "back-porch",
                "label": "person",
                "score": 0.60,
                "start_time": 1700000003.0
              }
            }
            """;

        handleFrigateDetectionEvent.invoke(service, payload);

        verifyNoInteractions(eventPublisher);
    }
}
