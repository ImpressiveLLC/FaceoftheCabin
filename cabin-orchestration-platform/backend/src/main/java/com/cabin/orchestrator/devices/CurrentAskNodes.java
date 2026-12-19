package com.cabin.orchestrator.devices;

import com.cabin.orchestrator.devices.model.DeviceStatus;
import com.cabin.orchestrator.devices.model.KnowledgeChunkType;
import com.cabin.orchestrator.devices.model.KnowledgeNode;
import com.cabin.orchestrator.devices.model.KnowledgeSource;
import com.cabin.orchestrator.helpdesk.AskNodeSource;
import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.stream.Collectors;

/** The nightly generator may leave old facts in storage. Validate before either Ask route uses them. */
@Component
public record CurrentAskNodes(KnowledgeNodeRepository nodes, DeviceRegistry registry,
                              DeviceReportingRelationshipRepository reporting,
                              DeviceRepository metadata) implements AskNodeSource {
    @Override
    public List<KnowledgeNode> loadAll() {
        var stored = nodes.loadAll();
        var devices = registry.inScope().stream()
            .collect(Collectors.toMap(DeviceStatus::deviceId, Function.identity()));
        var needed = stored.stream()
            .filter(node -> node.source() == KnowledgeSource.AUTO_GENERATED && devices.containsKey(node.entityRef()))
            .map(KnowledgeNode::chunkType).collect(Collectors.toSet());
        var descriptions = loadIfNeeded(needed.contains(KnowledgeChunkType.DESCRIPTION), metadata::loadAll);
        var fields = loadIfNeeded(needed.contains(KnowledgeChunkType.RELATIONSHIP), reporting::loadAll);
        return stored.stream().filter(node -> {
            if (node.source() != KnowledgeSource.AUTO_GENERATED) return true;
            var device = devices.get(node.entityRef());
            return switch (node.chunkType()) {
                case DESCRIPTION -> device != null && descriptions
                    .map(rows -> KbGeneratorService.descriptionText(device, rows.get(node.entityRef())))
                    .filter(text -> text.equals(node.content())).isPresent();
                case RELATIONSHIP -> device != null && fields
                    .map(rows -> KbGeneratorService.relationshipText(device, rows.getOrDefault(node.entityRef(), List.of())))
                    .filter(text -> text.equals(node.content())).isPresent();
                default -> true;
            };
        }).toList();
    }

    // A successful lookup with no metadata allows the location fallback. A failed read does not.
    private static <T> Optional<Map<String, T>> loadIfNeeded(boolean needed, Supplier<Map<String, T>> read) {
        if (!needed) return Optional.empty();
        try {
            return Optional.of(read.get());
        } catch (DataAccessException unavailable) {
            org.slf4j.LoggerFactory.getLogger(CurrentAskNodes.class).warn("Ask device verification unavailable");
            return Optional.empty();
        }
    }
}
