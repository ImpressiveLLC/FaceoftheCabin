package com.cabin.orchestrator.api;

import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.JdbcDeviceDiscoveryStore;
import com.cabin.orchestrator.devices.model.DeviceCapability;
import com.cabin.orchestrator.devices.model.DeviceDescriptor;
import com.cabin.orchestrator.devices.model.DeviceDiscoveryResult;
import com.cabin.orchestrator.devices.model.DeviceLifecycleAction;
import com.cabin.orchestrator.devices.model.DeviceLifecycleState;
import com.cabin.orchestrator.devices.model.DeviceType;
import com.cabin.orchestrator.integrations.discovery.DiscoveryServiceClient;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.lang.management.ManagementFactory;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.anySet;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;

/**
 * W-222: two requests for one device that overlap. The first is held between reading the device and writing it;
 * the second then either finishes (not serialized) or waits on the device lock. No sleeps: the test asks the JVM
 * what the second thread is doing. One backend instance; a failed application mark is not covered.
 */
@Testcontainers
@Timeout(60)
class DeviceDiscoveryOverlapTest {

    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    private static final String ID = "test-1";
    private static final Map<String, Object> NAMED = Map.of("name", "Suggested");

    private JdbcTemplate jdbc;
    private JdbcDeviceDiscoveryStore store;
    private DeviceRegistry registry;
    private DeviceDiscoveryController controller;
    private final CountDownLatch held = new CountDownLatch(1);
    private final CountDownLatch release = new CountDownLatch(1);

    @BeforeEach
    void setUp() {
        jdbc = new JdbcTemplate(new SimpleDriverDataSource(
            new org.postgresql.Driver(), postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword()));
        jdbc.execute("DROP TABLE IF EXISTS device_discovery_result");
        store = new JdbcDeviceDiscoveryStore(jdbc, new ObjectMapper().findAndRegisterModules());
        registry = spy(new DeviceRegistry(List.of()));
        candidate(ID);
        store.save(completed("run-1", ID));
        store.save(completed("run-2", ID));
        controller = new DeviceDiscoveryController(registry, store, mock(DiscoveryServiceClient.class),
            new HomeAssistantAdapter());
    }

    @ParameterizedTest
    @ValueSource(strings = {"same run", "different runs", "manual"})
    void anOverlappingImportDoesNotUndoTheAssignment(String kind) throws Exception {
        holdFirstBeforeAccept();
        String firstRun = kind.equals("manual") ? null : "run-1";
        String secondRun = kind.equals("different runs") ? "run-2" : firstRun;
        var first = start("first", () -> apply(ID, firstRun, "new", NAMED));
        assertTrue(held.await(10, TimeUnit.SECONDS));
        var second = start("second", () -> apply(ID, secondRun, "new", NAMED));
        settle(second.thread());
        release.countDown();

        assertNull(first.result().get("error"));
        second.result();
        assertEquals(DeviceLifecycleState.ASSIGNED, registry.lifecycleState(ID));
        String expected = kind.equals("same run") ? DeviceDiscoveryController.ALREADY_APPLIED
            : "Device is already assigned -- use mode=replace to update its configuration";
        assertEquals(expected, second.result().get("error"));
        if (kind.equals("different runs")) assertFalse(store.wasApplied("run-2"));
    }

    @Test
    void oneRunIsNotAppliedTwiceWithDifferentSelections() throws Exception {
        assertNull(apply(ID, null, "new", Map.of()).get("error"));
        doAnswer(invocation -> {
            holdIfFirst();
            return invocation.callRealMethod();
        }).when(registry).replaceConfiguration(eq(ID), any(), anySet());
        var first = start("first", () -> apply(ID, "run-1", "replace", NAMED));
        assertTrue(held.await(10, TimeUnit.SECONDS));
        var second = start("second", () -> apply(ID, "run-1", "replace", Map.of("location", "home")));
        settle(second.thread());
        release.countDown();

        assertNull(first.result().get("error"));
        assertEquals(DeviceDiscoveryController.ALREADY_APPLIED, second.result().get("error"));
        assertEquals("cabin", registry.descriptor(ID).orElseThrow().location());
    }

    @Test
    void aManualEditMadeDuringAnApplyIsKept() throws Exception {
        holdFirstBeforeAccept();
        var first = start("first", () -> apply(ID, "run-1", "new", NAMED));
        assertTrue(held.await(10, TimeUnit.SECONDS));
        var second = start("second", () -> {
            registry.saveConfiguration(ID, "Chosen by hand", true);
            return Map.of();
        });
        settle(second.thread());
        release.countDown();
        first.result();
        second.result();

        assertEquals("Chosen by hand", registry.descriptor(ID).orElseThrow().name());
    }

    @Test
    void anotherDeviceDoesNotWait() throws Exception {
        candidate("test-2");
        holdFirstBeforeAccept();
        var first = start("first", () -> apply(ID, "run-1", "new", NAMED));
        assertTrue(held.await(10, TimeUnit.SECONDS));

        var second = start("second", () -> apply("test-2", null, "new", NAMED));

        assertNull(second.result().get("error"));
        release.countDown();
        assertNull(first.result().get("error"));
    }

    @Test
    void anUnknownDeviceIsRefusedWithoutTakingALock() {
        assertEquals("not found", apply("never-registered", null, "new", NAMED).get("error"));

        verify(registry, never()).withDeviceLock(anyString(), any());
    }

    @Test
    void aRefusedFirstUseLeavesTheRunUsable() {
        assertNotNull(apply(ID, "run-1", "new", Map.of("name", " ")).get("error"));
        assertFalse(store.wasApplied("run-1"));

        assertNull(apply(ID, "run-1", "new", NAMED).get("error"));
    }

    private void candidate(String id) {
        registry.registerCandidate(new DeviceDescriptor(id, "Invented device", DeviceType.CONTACT_SENSOR,
            Set.of(DeviceCapability.TELEMETRY), "mqtt", "zigbee2mqtt/" + id, false, "cabin"), Map.of());
    }

    private void holdFirstBeforeAccept() {
        doAnswer(invocation -> {
            holdIfFirst();
            return invocation.callRealMethod();
        }).when(registry).applyLifecycleAction(eq(ID), eq(DeviceLifecycleAction.ACCEPT));
    }

    private void holdIfFirst() throws InterruptedException {
        if (!Thread.currentThread().getName().equals("first")) return;
        held.countDown();
        assertTrue(release.await(20, TimeUnit.SECONDS));
    }

    private record Running(Thread thread, FutureTask<Map<String, Object>> task) {
        Map<String, Object> result() throws Exception { return task.get(20, TimeUnit.SECONDS); }
    }

    private static Running start(String name, java.util.concurrent.Callable<Map<String, Object>> call) {
        var task = new FutureTask<>(call);
        var thread = new Thread(task, name);
        thread.setDaemon(true);
        thread.start();
        return new Running(thread, task);
    }

    /** Returns once the thread has finished, or is waiting to enter a device lock (a plain Object monitor). */
    private static void settle(Thread thread) {
        var threads = ManagementFactory.getThreadMXBean();
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
        while (thread.getState() != Thread.State.TERMINATED) {
            var info = threads.getThreadInfo(thread.threadId());
            if (info != null && info.getThreadState() == Thread.State.BLOCKED
                    && info.getLockName() != null && info.getLockName().startsWith("java.lang.Object@")) return;
            assertTrue(System.nanoTime() < deadline, "second request neither finished nor waited");
            Thread.onSpinWait();
        }
    }

    private Map<String, Object> apply(String deviceId, String runId, String mode, Map<String, Object> fields) {
        Map<String, Object> body = runId == null
            ? Map.of("mode", mode, "fields", fields)
            : Map.of("runId", runId, "mode", mode, "fields", fields);
        return controller.applyDiscovery(deviceId, body);
    }

    private static DeviceDiscoveryResult completed(String runId, String deviceId) {
        var match = new DeviceDiscoveryResult.Match("Invented sensor", "high", "Suggested",
            DeviceType.CONTACT_SENSOR, Set.of(DeviceCapability.TELEMETRY), List.of(), null, null, List.of());
        return new DeviceDiscoveryResult(runId, deviceId, Instant.parse("2026-12-01T10:00:00Z"), null, List.of(match));
    }
}
