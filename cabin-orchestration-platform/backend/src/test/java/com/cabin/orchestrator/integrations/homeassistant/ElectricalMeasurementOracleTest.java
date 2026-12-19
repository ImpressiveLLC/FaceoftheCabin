package com.cabin.orchestrator.integrations.homeassistant;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

/** W-105: exercise the HA source adapter against the independent power and energy examples. */
class ElectricalMeasurementOracleTest {
    @Test
    void normalizesPowerAndEnergyWithoutClaimingFreshness() throws IOException {
        var fixture = Path.of("../../docs/governance/verification/measurement-attention/oracle-cases.json");
        var required = Set.of("unit-watts", "unit-kw", "unit-wh", "unit-kwh", "unit-zero-watts");
        var seen = new HashSet<String>();
        for (JsonNode example : new ObjectMapper().readTree(fixture.toFile()).required("cases")) {
            String id = example.required("id").asText();
            if (!required.contains(id)) continue;
            assertTrue(seen.add(id), id);
            assertEquals("normalization", example.required("group").asText(), id);
            var input = example.required("input");
            var expected = example.required("expected");
            var attributes = new HashMap<String, Object>();
            attributes.put("device_class", input.required("deviceClass").asText());
            attributes.put("unit_of_measurement", input.required("unit").asText());

            ElectricalMeasurement.normalize("sensor.meter", input.required("value").asText(), attributes);

            String field = expected.required("field").asText();
            assertEquals(List.of(field), attributes.get("sourceReportedFields"), id);
            assertTrue(expected.required("value").isNumber(), id);
            assertEquals(expected.required("value").doubleValue(), attributes.get(field), id);
            // The adapter emits canonical field values and preserves the source unit as metadata.
            assertEquals(expected.required("unit").asText(), Map.of("power", "W", "energy", "kWh").get(field), id);
            assertEquals(input.required("unit").asText(), attributes.get("unit_of_measurement"), id);
            assertEquals(false, attributes.get("acquisitionTimeKnown"), id);
        }
        assertEquals(required, seen);
    }
}
