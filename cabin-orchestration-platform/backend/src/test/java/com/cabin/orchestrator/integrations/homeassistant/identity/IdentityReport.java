package com.cabin.orchestrator.integrations.homeassistant.identity;

import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Outcome;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Poll;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Remembered;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Seen;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * W-84: what one site's poll can honestly say about each existing record. Report only, in test sources: it links,
 * assigns, retires and stores nothing. Names and entity id spellings are never compared for likeness; an entity id is
 * only matched exactly.
 */
final class IdentityReport {

    private IdentityReport() {}

    enum Verdict {
        /** Same entity id, same device, class and unit, and nothing contradicts it. */
        PRESENT,
        /** Listed but reporting no value: present, with no proof of health. */
        PRESENT_UNAVAILABLE,
        /** Listed, but evidence is missing or only the unit differs. */
        PRESENT_UNVERIFIED,
        /** Same entity id, and the device, class or quantity is different. */
        IDENTITY_CHANGED,
        /** The poll cannot speak for this record: it failed, was partial, or was of another site. */
        POLL_INSUFFICIENT,
        /** Not in a complete poll, and nothing could be its successor. */
        ABSENT,
        /** Not in a complete poll; exactly one entity matches it, quantity included. For a person to confirm. */
        POSSIBLE_SUCCESSOR,
        /** Not in a complete poll; something might be its successor, and the evidence cannot say which or whether. */
        AMBIGUOUS
    }

    record Finding(String entityId, Verdict verdict, List<String> candidates) {}

    private static final Set<String> NO_VALUE = Set.of("unavailable", "unknown");

    static List<Finding> of(List<Remembered> records, Poll poll) {
        Map<String, Seen> listed = poll.outcome() == Outcome.FAILED ? Map.of() : poll.entities().stream()
            .collect(Collectors.toMap(Seen::entityId, Function.identity(), (first, second) -> first));
        Set<String> recorded = records.stream().filter(r -> r.site().equals(poll.site()))
            .map(Remembered::entityId).collect(Collectors.toSet());
        // What each record that is gone could have become: only entities no record already holds.
        Map<Remembered, List<Seen>> possible = records.stream()
            .filter(r -> r.site().equals(poll.site()) && poll.outcome() == Outcome.COMPLETE
                && !listed.containsKey(r.entityId()))
            .distinct()
            .collect(Collectors.toMap(Function.identity(), r -> listed.values().stream()
                .filter(s -> !recorded.contains(s.entityId()) && couldSucceed(r, s))
                .toList()));

        return records.stream().map(r -> {
            if (!r.site().equals(poll.site())) return finding(r, Verdict.POLL_INSUFFICIENT);
            Seen same = listed.get(r.entityId());
            if (same != null) return finding(r, present(r, same));
            if (poll.outcome() != Outcome.COMPLETE) return finding(r, Verdict.POLL_INSUFFICIENT);
            List<Seen> candidates = possible.get(r);
            if (candidates.isEmpty()) return finding(r, Verdict.ABSENT);
            boolean only = candidates.size() == 1 && proven(r, candidates.getFirst())
                && possible.values().stream().filter(c -> c.contains(candidates.getFirst())).count() == 1;
            return new Finding(r.entityId(), only ? Verdict.POSSIBLE_SUCCESSOR : Verdict.AMBIGUOUS,
                candidates.stream().map(Seen::entityId).sorted().toList());
        }).toList();
    }

    private static Finding finding(Remembered r, Verdict verdict) {
        return new Finding(r.entityId(), verdict, List.of());
    }

    private static Verdict present(Remembered r, Seen s) {
        if (contradicts(r.haDeviceId(), s.haDeviceId()) || contradicts(r.deviceClass(), s.deviceClass())
                || contradicts(r.quantity(), s.quantity())) return Verdict.IDENTITY_CHANGED;
        if (NO_VALUE.contains(s.state())) return Verdict.PRESENT_UNAVAILABLE;
        boolean whole = r.haDeviceId() != null && s.haDeviceId() != null
            && r.deviceClass() != null && s.deviceClass() != null && Objects.equals(r.unit(), s.unit());
        return whole ? Verdict.PRESENT : Verdict.PRESENT_UNVERIFIED;
    }

    /** Same device, and nothing known rules it out. Missing evidence leaves it possible, never proven. */
    private static boolean couldSucceed(Remembered r, Seen s) {
        return r.haDeviceId() != null && r.haDeviceId().equals(s.haDeviceId())
            && !contradicts(r.deviceClass(), s.deviceClass()) && !contradicts(r.unit(), s.unit())
            && !contradicts(r.quantity(), s.quantity());
    }

    private static boolean proven(Remembered r, Seen s) {
        return r.deviceClass() != null && r.deviceClass().equals(s.deviceClass())
            && r.unit() != null && r.unit().equals(s.unit())
            && r.quantity() != null && r.quantity() == s.quantity();
    }

    private static boolean contradicts(Object known, Object seen) {
        return known != null && seen != null && !known.equals(seen);
    }
}
