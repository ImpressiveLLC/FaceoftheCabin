package com.cabin.orchestrator.ontology;

import org.junit.jupiter.api.Test;
import java.util.List;
import com.fasterxml.jackson.databind.JsonNode;
import static org.junit.jupiter.api.Assertions.*;

class ManifestFingerprintTest {
    private JsonNode row(String json) throws Exception { return ManifestFingerprint.JSON.readTree(json); }
    private String hash(JsonNode... rows) { return ManifestFingerprint.hash("test", List.of(rows)); }

    @Test void orderingIsStableButIdentityAndValuesMatter() throws Exception {
        var a = row("{\"id\":\"a\",\"minutes\":10}");
        var b = row("{\"id\":\"b\",\"minutes\":20}");
        assertEquals(hash(a,b), hash(b,row("{\"minutes\":10,\"id\":\"a\"}")));
        assertNotEquals(hash(a), hash(a,b), "insertion and deletion both change membership");
        assertNotEquals(hash(a,b), hash(a,row("{\"id\":\"b\",\"minutes\":21}")));
        assertNotEquals(hash(a), hash(row("{\"id\":\"c\",\"minutes\":10}")));
    }
    @Test void missingNullAndArrayOrderAreExplicit() throws Exception {
        assertNotEquals(hash(row("{}")), hash(row("{\"value\":null}")));
        assertEquals(hash(row("{\"value\":1.00}")), hash(row("{\"value\":1.0}")));
        assertNotEquals(hash(row("{\"value\":[1,2]}")), hash(row("{\"value\":[2,1]}")));
    }

    @Test void equivalentNumbersNormalizeAcrossJsonRepresentationsWithoutLosingPrecision() throws Exception {
        assertEquals(hash(row("{\"value\":100}")), hash(row("{\"value\":100.0}")));
        assertEquals(hash(row("{\"value\":100}")), hash(row("{\"value\":1e2}")));
        assertEquals(hash(row("{\"value\":0}")), hash(row("{\"value\":-0.00}")));
        assertEquals(hash(row("{\"value\":0.0000001}")), hash(row("{\"value\":1e-7}")));
        assertNotEquals(hash(row("{\"value\":1.00000000000000001}")), hash(row("{\"value\":1.00000000000000002}")));
        assertNotEquals(hash(row("{\"value\":100}")), hash(row("{\"value\":\"100\"}")));
    }
}
