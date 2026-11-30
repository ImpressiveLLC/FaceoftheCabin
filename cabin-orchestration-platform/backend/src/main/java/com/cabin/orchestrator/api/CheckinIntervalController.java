package com.cabin.orchestrator.api;

import com.cabin.orchestrator.devices.CheckinDeclarations;
import com.cabin.orchestrator.devices.DeviceHealthMonitor;
import com.cabin.orchestrator.devices.DeviceRegistry;
import com.cabin.orchestrator.devices.model.DeviceStatus;
import com.cabin.orchestrator.security.GoogleAuthInterceptor;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

/**
 * W-181: declare or clear how often a device is expected to report. Writes under /api/devices need a signed-in session
 * that may write (GoogleAuthInterceptor, W-31). The answer never carries who declared it.
 */
@RestController
@RequestMapping("/api/devices")
@CrossOrigin
public class CheckinIntervalController {

    static final int MAX_MINUTES = 10080;

    private final DeviceRegistry registry;
    private final DeviceHealthMonitor healthMonitor;
    private final CheckinDeclarations declarations;

    public CheckinIntervalController(DeviceRegistry registry, DeviceHealthMonitor healthMonitor,
                                     CheckinDeclarations declarations) {
        this.registry = registry;
        this.healthMonitor = healthMonitor;
        this.declarations = declarations;
    }

    @PutMapping("/{deviceId}/checkin-interval")
    public ResponseEntity<Map<String, Object>> declare(@PathVariable String deviceId,
                                                       @RequestBody Map<String, Object> body,
                                                       HttpServletRequest request) {
        Object who = request.getAttribute(GoogleAuthInterceptor.REQUEST_ATTR_EMAIL);
        if (!(who instanceof String email) || email.isBlank()) {
            return error(HttpStatus.FORBIDDEN, "Sign in to set a report interval.");
        }
        Optional<DeviceStatus> device = find(deviceId);
        if (device.isEmpty()) return error(HttpStatus.NOT_FOUND, "Device not found.");
        Integer minutes = wholeMinutes(body.get("minutes"));
        if (minutes == null) {
            return error(HttpStatus.BAD_REQUEST, "minutes must be a whole number from 1 to " + MAX_MINUTES + ".");
        }
        Optional<Long> cap = healthMonitor.declarationCapMinutes(device.get());
        if (cap.isPresent() && minutes > cap.get()) {
            return error(HttpStatus.BAD_REQUEST, "For this safety device the interval cannot be longer than its "
                + "check-in window of " + cap.get() + " minutes.");
        }
        declarations.put(new CheckinDeclarations.Declaration(deviceId, minutes, email, Instant.now()));
        return ResponseEntity.ok(answer(device.get()));
    }

    /** Removes the declaration; the device falls back to the next source. */
    @DeleteMapping("/{deviceId}/checkin-interval")
    public ResponseEntity<Map<String, Object>> clear(@PathVariable String deviceId) {
        Optional<DeviceStatus> device = find(deviceId);
        if (device.isEmpty()) return error(HttpStatus.NOT_FOUND, "Device not found.");
        declarations.remove(deviceId);
        return ResponseEntity.ok(answer(device.get()));
    }

    private Optional<DeviceStatus> find(String deviceId) {
        return registry.visible().stream().filter(d -> d.deviceId().equals(deviceId)).findFirst();
    }

    private Map<String, Object> answer(DeviceStatus device) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("deviceId", device.deviceId());
        out.putAll(healthMonitor.intervalSource(device));
        return out;
    }

    private static Integer wholeMinutes(Object value) {
        if (!(value instanceof Integer || value instanceof Long)) return null;
        long n = ((Number) value).longValue();
        return n >= 1 && n <= MAX_MINUTES ? (int) n : null;
    }

    private static ResponseEntity<Map<String, Object>> error(HttpStatus status, String message) {
        return ResponseEntity.status(status).body(Map.of("error", message));
    }
}
