package com.cabin.orchestrator.mqtt;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.model.DeviceCapability;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceType;
import com.cabin.orchestrator.devices.model.DeviceStatus;
import com.cabin.orchestrator.events.CabinEvent;
import com.cabin.orchestrator.kafka.EventPublisher;
import org.eclipse.paho.client.mqttv3.MqttMessage;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

class MqttDeviceSourceTest {
    private final DeviceRegistry registry = new DeviceRegistry(List.of());
    private final List<CabinEvent> events = new ArrayList<>();
    private final MqttBridgeService bridge = bridgeFor(registry);

    private MqttBridgeService bridgeFor(DeviceRegistry devices) {
        return new MqttBridgeService(devices, new EventPublisher() {
            @Override public void publish(CabinEvent event) { events.add(event); }
        }, null, null, null, null, null);
    }

    private void report(String id, boolean alarm) throws Exception {
        var message = new MqttMessage(("{\"alarm\":" + alarm + "}").getBytes());
        message.setQos(1);
        bridge.messageArrived("cabin/device/" + id + "/state", message);
    }

    @Test
    void warnsOncePerRejectedDeviceAndAdapter() throws Exception {
        var logger = (ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(MqttBridgeService.class);
        var logs = new ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent>();
        logs.start();
        logger.addAppender(logs);
        try {
            for (String adapter : List.of("http_poll", "ha_rest")) {
                registry.registerConfiguredDevice(new DeviceDescriptor("fixture-log", "Fixture",
                    DeviceType.TEMPERATURE_SENSOR, Set.of(DeviceCapability.TELEMETRY),
                    adapter, "http://fixture.invalid", true, "cabin"));
                report("fixture-log", true);
                report("fixture-log", false);
            }
            var warnings = logs.list.stream()
                .filter(e -> e.getLevel() == ch.qos.logback.classic.Level.WARN)
                .map(ch.qos.logback.classic.spi.ILoggingEvent::getFormattedMessage)
                .filter(line -> line.contains("fixture-log")).toList();
            assertEquals(2, warnings.size());
            assertTrue(warnings.get(0).contains("http_poll"));
            assertTrue(warnings.get(1).contains("ha_rest"));
            assertTrue(events.isEmpty());
        } finally {
            logger.detachAppender(logs);
            logs.stop();
        }
    }

    @Test
    void unknownMqttCandidateStillReports() throws Exception {
        report("fixture-new", false);
        var candidate = registry.descriptor("fixture-new").orElseThrow();
        assertEquals("mqtt", candidate.protocolAdapter());
        assertFalse(candidate.enabled());
        assertEquals(false, registry.get("fixture-new").attributes().get("alarm"));
        assertEquals(1, events.size());
    }

    @Test
    void aMoveAfterStatusLookupCannotPublishTheOldSample() throws Exception {
        String id = "fixture-race";
        var racing = new DeviceRegistry(List.of()) {
            boolean move;
            DeviceStatus afterMove;
            @Override public DeviceStatus get(String key) {
                var before = super.get(key);
                if (move && id.equals(key)) {
                    move = false;
                    registerConfiguredDevice(new DeviceDescriptor(key, "Fixture", DeviceType.TEMPERATURE_SENSOR,
                        Set.of(DeviceCapability.TELEMETRY), "http_poll", "http://fixture.invalid", true, "cabin"));
                    afterMove = super.get(key);
                }
                return before;
            }
        };
        racing.registerConfiguredDevice(new DeviceDescriptor(id, "Fixture", DeviceType.TEMPERATURE_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "mqtt", "cabin/device/" + id, true, "cabin"));
        racing.move = true;
        bridgeFor(racing).messageArrived("cabin/device/" + id + "/state", new MqttMessage("{\"alarm\":true}".getBytes()));
        assertNotNull(racing.afterMove);
        assertEquals(racing.afterMove, racing.get(id));
        assertTrue(events.isEmpty());
    }

    @Test
    void oldTopicCannotRefreshOrAlertAfterMoveToHttp() throws Exception {
        String id = "fixture-sensor";
        registry.registerConfiguredDevice(new DeviceDescriptor(id, "Fixture", DeviceType.TEMPERATURE_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "mqtt", "cabin/device/" + id, true, "cabin"));
        report(id, false);
        assertEquals(1, events.size());
        events.clear();
        registry.registerConfiguredDevice(new DeviceDescriptor(id, "Fixture", DeviceType.TEMPERATURE_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "http_poll", "http://fixture.invalid", true, "cabin"));
        var moved = registry.get(id);
        report(id, true);
        assertAll(() -> assertEquals(moved, registry.get(id)),
            () -> assertEquals(0, events.size()));
    }
}
