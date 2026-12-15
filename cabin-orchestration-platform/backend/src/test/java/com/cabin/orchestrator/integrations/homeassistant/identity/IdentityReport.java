package com.cabin.orchestrator.integrations.homeassistant.identity;

import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Outcome;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Poll;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Remembered;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Seen;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.stream.Collectors;

/**
 * W-84: what one site's poll can honestly say about each existing record. Report only, in test sources: it links,
 * assigns, retires and stores nothing. Names and entity id spellings are never compared for likeness; an entity id is
 * only matched exactly. A blank value is a missing one, and a missing value never matches anything, including another
 * missing value.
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
        /**
         * The poll cannot speak for this record: it failed, was partial, was of another site or of no named one, held
         * a row with no entity id, or the record has no entity id.
         */
        POLL_INSUFFICIENT,
        /** Not in a complete poll, and nothing could be its successor. */
        ABSENT,
        /** Not in a complete poll; exactly one entity matches it, quantity included. For a person to confirm. */
        POSSIBLE_SUCCESSOR,
        /**
         * Listed in rows that disagree; or not in a complete poll while something might be its successor and the
         * evidence cannot say which or whether.
         */
        AMBIGUOUS
    }

    record Finding(String entityId, Verdict verdict, List<String> candidates) {}

    private static final Set<String> NO_VALUE = Set.of("unavailable", "unknown");

    static List<Finding> of(List<Remembered> records, Poll poll) {
        List<Seen> rows = poll.outcome() == Outcome.FAILED ? List.of()
            : poll.entities().stream().map(IdentityReport::cleaned).toList();
        // Every distinct row under its id: rows that disagree stay together, so their order decides nothing.
        Map<String, Set<Seen>> listed = rows.stream().filter(s -> s.entityId() != null)
            .collect(Collectors.groupingBy(Seen::entityId, Collectors.toSet()));
        String site = known(poll.site());
        // A row nobody can name could be any of the missing ones.
        boolean complete = poll.outcome() == Outcome.COMPLETE && rows.stream().allMatch(s -> s.entityId() != null);
        List<Remembered> known = records.stream().map(IdentityReport::cleaned).toList();
        Predicate<Remembered> here = r -> site != null && site.equals(r.site()) && r.entityId() != null;
        Set<String> recorded = known.stream().filter(here).map(Remembered::entityId).collect(Collectors.toSet());
        // What each record that is gone could have become: only entities no record already holds.
        Function<Remembered, List<String>> possible = r -> listed.entrySet().stream()
            .filter(e -> !recorded.contains(e.getKey()) && e.getValue().stream().anyMatch(s -> couldSucceed(r, s)))
            .map(Map.Entry::getKey).sorted().toList();
        // Counted per record, so a repeated record competes with itself.
        Map<String, Long> claims = known.stream().filter(here.and(r -> complete && !listed.containsKey(r.entityId())))
            .flatMap(r -> possible.apply(r).stream())
            .collect(Collectors.groupingBy(Function.identity(), Collectors.counting()));

        return known.stream().map(r -> {
            if (!here.test(r)) return finding(r, Verdict.POLL_INSUFFICIENT);
            Set<Seen> same = listed.get(r.entityId());
            if (same != null) {
                return finding(r, same.size() == 1 ? present(r, same.iterator().next()) : Verdict.AMBIGUOUS);
            }
            if (!complete) return finding(r, Verdict.POLL_INSUFFICIENT);
            List<String> candidates = possible.apply(r);
            if (candidates.isEmpty()) return finding(r, Verdict.ABSENT);
            Set<Seen> first = listed.get(candidates.getFirst());
            boolean only = candidates.size() == 1 && claims.get(candidates.getFirst()) == 1
                && first.size() == 1 && proven(r, first.iterator().next());
            return new Finding(r.entityId(), only ? Verdict.POSSIBLE_SUCCESSOR : Verdict.AMBIGUOUS, candidates);
        }).toList();
    }

    private static String known(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    private static Seen cleaned(Seen s) {
        return new Seen(known(s.entityId()), known(s.state()), known(s.haDeviceId()), known(s.deviceClass()),
            known(s.unit()), s.quantity());
    }

    private static Remembered cleaned(Remembered r) {
        return new Remembered(known(r.entityId()), known(r.site()), known(r.haDeviceId()), known(r.deviceClass()),
            known(r.unit()), r.quantity());
    }

    private static Finding finding(Remembered r, Verdict verdict) {
        return new Finding(r.entityId(), verdict, List.of());
    }

    private static Verdict present(Remembered r, Seen s) {
        if (contradicts(r.haDeviceId(), s.haDeviceId()) || contradicts(r.deviceClass(), s.deviceClass())
                || contradicts(r.quantity(), s.quantity())) return Verdict.IDENTITY_CHANGED;
        if (s.state() == null || NO_VALUE.contains(s.state())) return Verdict.PRESENT_UNAVAILABLE;
        boolean whole = r.haDeviceId() != null && s.haDeviceId() != null
            && r.deviceClass() != null && s.deviceClass() != null && r.unit() != null && r.unit().equals(s.unit());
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
