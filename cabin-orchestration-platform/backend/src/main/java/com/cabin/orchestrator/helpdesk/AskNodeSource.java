package com.cabin.orchestrator.helpdesk;

import com.cabin.orchestrator.devices.model.KnowledgeNode;
import java.util.List;

/** The eligible knowledge shared by category lookup and keyword ranking. */
@FunctionalInterface
public interface AskNodeSource {
    List<KnowledgeNode> loadAll();
}
