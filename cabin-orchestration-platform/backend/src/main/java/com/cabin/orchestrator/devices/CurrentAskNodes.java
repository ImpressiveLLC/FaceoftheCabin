package com.cabin.orchestrator.devices;

import com.cabin.orchestrator.devices.model.DeviceReportingRelationship;
import com.cabin.orchestrator.devices.model.DeviceStatus;
import com.cabin.orchestrator.devices.model.KnowledgeChunkType;
import com.cabin.orchestrator.devices.model.KnowledgeNode;
import com.cabin.orchestrator.devices.model.KnowledgeSource;
import com.cabin.orchestrator.helpdesk.AskNodeSource;
import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

/** The nightly generator may leave old facts in storage. Validate before either Ask route uses them. */
@Component
public record CurrentAskNodes(KnowledgeNodeRepository nodes, DeviceRegistry registry,
                              DeviceReportingRelationshipRepository reporting) implements AskNodeSource {
    @Override
    public List<KnowledgeNode> loadAll() {
        var stored = nodes.loadAll();
        var devices = registry.inScope().stream()
            .collect(Collectors.toMap(DeviceStatus::deviceId, Function.identity()));
        boolean needsFields = stored.stream().anyMatch(node -> node.source() == KnowledgeSource.AUTO_GENERATED
            && node.chunkType() == KnowledgeChunkType.RELATIONSHIP && devices.containsKey(node.entityRef()));
        Map<String, List<DeviceReportingRelationship>> fields = needsFields ? currentFields() : Map.of();
        return stored.stream().filter(node -> {
            if (node.source() != KnowledgeSource.AUTO_GENERATED) return true;
            var device = devices.get(node.entityRef());
            if (node.chunkType() == KnowledgeChunkType.DESCRIPTION) return device != null;
            if (node.chunkType() != KnowledgeChunkType.RELATIONSHIP) return true;
            if (device == null) return false;
            String claim = KbGeneratorService.relationshipText(device, fields.getOrDefault(node.entityRef(), List.of()));
            return claim != null && claim.equals(node.content());
        }).toList();
    }

    private Map<String, List<DeviceReportingRelationship>> currentFields() {
        try {
            return reporting.loadAll();
        } catch (DataAccessException unavailable) {
            // Suppress unverified claims while keeping curated help available.
            org.slf4j.LoggerFactory.getLogger(CurrentAskNodes.class).warn("Ask relationship verification unavailable");
            return Map.of();
        }
    }
}
