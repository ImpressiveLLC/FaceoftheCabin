package com.cabin.orchestrator.api;

import com.cabin.orchestrator.ontology.SystemStateManifestService;
import com.cabin.orchestrator.security.GoogleAuthInterceptor;
import com.cabin.orchestrator.security.HouseholdRole;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** W-215: operator-only, computed provenance; never changes system state. */
@RestController
@RequestMapping("/api/system/state-manifest")
@CrossOrigin
public class SystemStateManifestController {
    private final SystemStateManifestService service;

    public SystemStateManifestController(SystemStateManifestService service) { this.service = service; }

    @GetMapping
    public ResponseEntity<SystemStateManifestService.Manifest> read(HttpServletRequest request) {
        if (request.getAttribute(GoogleAuthInterceptor.REQUEST_ATTR_HOUSEHOLD_ROLE) != HouseholdRole.ADMINISTRATOR)
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Administrator sign-in required");
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.capture());
    }
}
