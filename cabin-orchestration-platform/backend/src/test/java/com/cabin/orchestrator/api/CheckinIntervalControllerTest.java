package com.cabin.orchestrator.api;

import com.cabin.orchestrator.devices.CheckinDeclarations;
import com.cabin.orchestrator.devices.DeviceHealthMonitor;
import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.model.DeviceCapability;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceType;
import com.cabin.orchestrator.ontology.DeviceCatalogService;
import com.cabin.orchestrator.security.GoogleAuthInterceptor;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;

import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;

class CheckinIntervalControllerTest {

    private final Map<String, CheckinDeclarations.Declaration> rows = new HashMap<>();
    private final CheckinDeclarations declarations = new CheckinDeclarations() {
        @Override public Map<String, Declaration> all() { return rows; }
        @Override public void put(Declaration d) { rows.put(d.deviceId(), d); }
        @Override public void remove(String id) { rows.remove(id); }
    };
    private final DeviceRegistry registry = new DeviceRegistry(List.of());
    private final CheckinIntervalController controller = new CheckinIntervalController(registry,
        new DeviceHealthMonitor(registry, null, (id, prefix, since) -> false, declarations), declarations);

    @BeforeEach
    void devices() {
        register("ha-cabin-temp", DeviceType.TEMPERATURE_SENSOR);
        register("ha-cabin-lock", DeviceType.LOCK);
    }

    private void register(String id, DeviceType type) {
        registry.registerCandidate(new DeviceDescriptor(id, id, type, Set.of(DeviceCapability.TELEMETRY),
            "ha_rest", id, true, "cabin"), Map.of());
    }

    private static MockHttpServletRequest signedIn() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setAttribute(GoogleAuthInterceptor.REQUEST_ATTR_EMAIL, "someone@example.test");
        return request;
    }

    private ResponseEntity<Map<String, Object>> put(String id, Object minutes) {
        Map<String, Object> body = new HashMap<>();
        body.put("minutes", minutes);
        return controller.declare(id, body, signedIn());
    }

    @Test
    void aSignedInPersonDeclaresAndClearsWithoutTheirAddressComingBack() {
        ResponseEntity<Map<String, Object>> set = put("ha-cabin-temp", 90);
        assertEquals(HttpStatus.OK, set.getStatusCode());
        assertEquals("declared", set.getBody().get("source"));
        assertEquals(90L, set.getBody().get("freshnessMinutes"));
        assertFalse(set.getBody().toString().contains("someone@example.test"));
        assertEquals("someone@example.test", rows.get("ha-cabin-temp").setBy());
        assertNotNull(rows.get("ha-cabin-temp").setAt());

        ResponseEntity<Map<String, Object>> cleared = controller.clear("ha-cabin-temp");
        assertEquals("unknown", cleared.getBody().get("source"));
        assertFalse(cleared.getBody().containsKey("freshnessMinutes"));
        assertTrue(rows.isEmpty());
    }

    @Test
    void withoutASignedInAddressNothingIsStored() {
        ResponseEntity<Map<String, Object>> result =
            controller.declare("ha-cabin-temp", Map.of("minutes", 90), new MockHttpServletRequest());
        assertEquals(HttpStatus.FORBIDDEN, result.getStatusCode());
        assertTrue(rows.isEmpty());
    }

    @Test
    void onlyWholeMinutesFromOneToSevenDaysAreAccepted() {
        for (Object bad : Arrays.asList(null, 0, -5, 10081, "60", 5.5, true)) {
            assertEquals(HttpStatus.BAD_REQUEST, put("ha-cabin-temp", bad).getStatusCode(), String.valueOf(bad));
        }
        assertEquals(HttpStatus.OK, put("ha-cabin-temp", 1).getStatusCode());
        assertEquals(HttpStatus.OK, put("ha-cabin-temp", 10080).getStatusCode());
    }

    @Test
    void aSafetyDeviceCannotBeGivenALongerInterval() {
        ResponseEntity<Map<String, Object>> longer = put("ha-cabin-lock", 16);
        assertEquals(HttpStatus.BAD_REQUEST, longer.getStatusCode());
        assertTrue(String.valueOf(longer.getBody().get("error")).contains("15 minutes"));
        assertTrue(rows.isEmpty());
        assertEquals(HttpStatus.OK, put("ha-cabin-lock", 15).getStatusCode());
    }

    @Test
    void everySafetyTypeIsCappedAtItsWindowOnPut() {
        Map<DeviceType, Integer> windows = Map.of(DeviceType.WATER_LEAK_SENSOR, 30, DeviceType.WATER_VALVE, 30,
            DeviceType.LOCK, 15, DeviceType.CO_ALARM, 15, DeviceType.CO_SENSOR, 30, DeviceType.SMOKE_ALARM, 15);
        windows.forEach((type, window) -> {
            String id = "ha-cabin-cap-" + type.name().toLowerCase();
            register(id, type);
            assertEquals(HttpStatus.BAD_REQUEST, put(id, window + 1).getStatusCode(), type.name());
            assertEquals(HttpStatus.OK, put(id, window).getStatusCode(), type.name());
        });
    }

    @Test
    void anUnknownDeviceIsNotFound() {
        assertEquals(HttpStatus.NOT_FOUND, put("nope", 60).getStatusCode());
        assertEquals(HttpStatus.NOT_FOUND, controller.clear("nope").getStatusCode());
    }

    /** Spring has to be able to build the new beans: a constructor it cannot choose once rolled back a deploy. */
    @Test
    void springBuildsTheStoreMonitorAndController() {
        try (AnnotationConfigApplicationContext context = new AnnotationConfigApplicationContext()) {
            context.registerBean(JdbcTemplate.class, () -> mock(JdbcTemplate.class));
            context.registerBean(DeviceRegistry.class, () -> registry);
            context.registerBean(com.cabin.orchestrator.integrations.zigbee.Zigbee2MqttAdapter.class,
                () -> mock(com.cabin.orchestrator.integrations.zigbee.Zigbee2MqttAdapter.class));
            context.registerBean(com.cabin.orchestrator.devices.DeviceEventLookup.class,
                () -> (id, prefix, since) -> false);
            context.register(com.cabin.orchestrator.devices.JdbcCheckinDeclarationStore.class,
                DeviceCatalogService.class, DeviceHealthMonitor.class, CheckinIntervalController.class);
            context.refresh();
            assertNotNull(context.getBean(CheckinIntervalController.class));
            var detail = context.getBean(DeviceHealthMonitor.class).getCheckinDetails().get("ha-cabin-temp");
            assertEquals(30L, detail.get("expectedMinutes"));
            assertEquals("catalog_default", detail.get("source"));
            assertFalse(detail.containsKey("freshnessMinutes"));
        }
    }
}
