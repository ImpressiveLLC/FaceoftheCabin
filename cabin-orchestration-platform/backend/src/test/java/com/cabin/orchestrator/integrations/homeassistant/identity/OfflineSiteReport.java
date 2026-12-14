package com.cabin.orchestrator.integrations.homeassistant.identity;

import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter.DiscoveredEntity;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Poll;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Remembered;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Seen;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityReport.Finding;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityReport.Verdict;

import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * W-84 A1: one site's three reads, poll after poll, fed into {@link IdentityReport}. Report only, in test sources.
 * A record is called missing (absent, succeeded or ambiguous) only when this instance has seen it listed in a sound
 * poll, and two sound polls of consecutive scheduled runs list the same non-empty set of entity ids without it. A
 * sound poll has all three reads PARSED and Home Assistant not starting up. Otherwise a missing record is
 * POLL_INSUFFICIENT. What is known is held in memory, so a new instance, like a restart, has no baseline.
 *
 * <p>Two things nothing on main supplies, so the caller must: the scheduled run number and {@code starting}. A Home
 * Assistant restart that is not flagged and leaves the same partial set of entities for two runs reads as absence.
 * The Zigbee lookup counts only through its outcome: no record remembers an address to compare it with.
 */
final class OfflineSiteReport {

    record Observation(String site, long run, boolean starting, HomeAssistantAdapter.Poll states,
                       HomeAssistantAdapter.Lookup deviceIds, HomeAssistantAdapter.Lookup zigbee) {}

    /** The newest run seen, and the ids it listed; null ids when it was not sound. */
    private record Last(long run, Set<String> ids) {}

    private final Map<String, Last> lasts = new HashMap<>();
    private final Map<String, Set<String>> baselines = new HashMap<>();

    List<Finding> observe(List<Remembered> records, Observation o) {
        String site = o.site() == null || o.site().isBlank() ? null : o.site();
        List<DiscoveredEntity> entities = o.states().entities();
        boolean sound = site != null && !o.starting() && !entities.isEmpty()
            && o.states().outcome() == HomeAssistantAdapter.Outcome.PARSED
            && o.deviceIds().outcome() == HomeAssistantAdapter.Outcome.PARSED
            && o.zigbee().outcome() == HomeAssistantAdapter.Outcome.PARSED;
        Set<String> ids = entities.stream().map(DiscoveredEntity::entityId).collect(Collectors.toSet());
        Last last = lasts.get(site);
        boolean newRun = last == null || o.run() > last.run();
        boolean confirmed = sound && last != null && o.run() == last.run() + 1 && ids.equals(last.ids());
        Set<String> baseline = baselines.computeIfAbsent(site, s -> new HashSet<>());

        List<Finding> findings = IdentityReport.of(records, mapped(o, sound)).stream().map(f -> {
            boolean missing = f.verdict() == Verdict.ABSENT || f.verdict() == Verdict.POSSIBLE_SUCCESSOR
                || f.verdict() == Verdict.AMBIGUOUS && !ids.contains(f.entityId());
            return missing && !(confirmed && baseline.contains(f.entityId()))
                ? new Finding(f.entityId(), Verdict.POLL_INSUFFICIENT, List.of()) : f;
        }).toList();

        if (site == null) return findings;
        if (!sound) {
            // Even a repeat of the same run resets: its evidence went bad.
            lasts.put(site, new Last(newRun ? o.run() : last.run(), null));
        } else if (newRun) {
            lasts.put(site, new Last(o.run(), ids));
            baseline.addAll(ids);
        }
        return findings;
    }

    private static Poll mapped(Observation o, boolean sound) {
        HomeAssistantAdapter.Outcome states = o.states().outcome();
        boolean unread = states == HomeAssistantAdapter.Outcome.FAILED
            || states == HomeAssistantAdapter.Outcome.NOT_CONFIGURED;
        List<Seen> seen = o.states().entities().stream().map(e -> new Seen(e.entityId(),
            // The adapter renders a missing state as the text "null".
            "null".equals(e.state()) ? null : e.state(),
            o.deviceIds().byEntity().get(e.entityId()), text(e.attributes(), "device_class"),
            // Nothing read today says what a channel measures.
            text(e.attributes(), "unit_of_measurement"), null)).toList();
        return new Poll(o.site(), sound ? IdentityFixture.Outcome.COMPLETE
            : unread ? IdentityFixture.Outcome.FAILED : IdentityFixture.Outcome.PARTIAL, seen);
    }

    private static String text(Map<String, Object> attributes, String key) {
        return attributes.get(key) instanceof String value ? value : null;
    }
}
