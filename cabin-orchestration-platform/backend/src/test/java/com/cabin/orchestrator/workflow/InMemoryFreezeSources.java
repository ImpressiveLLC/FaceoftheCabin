package com.cabin.orchestrator.workflow;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

/** Test double for tests that stand the stores in. The ordering rules are covered on real Postgres elsewhere. */
public class InMemoryFreezeSources implements FreezeSources {

    private record State(boolean cold, Instant observedAt, String eventId) {}

    private final Map<String, State> states = new LinkedHashMap<>();

    @Override public synchronized <T> T locked(Supplier<T> work) {
        return work.get();
    }

    @Override public boolean apply(String source, Boolean cold, Instant observedAt, String eventId) {
        State old = states.get(source);
        if (old != null && (old.eventId().equals(eventId) || observedAt.isBefore(old.observedAt())
                || observedAt.equals(old.observedAt()) && old.cold() && !Boolean.TRUE.equals(cold))) return false;
        states.put(source, new State(cold != null ? cold : old != null && old.cold(), observedAt, eventId));
        return true;
    }

    @Override public boolean isCold(String source) {
        return states.containsKey(source) && states.get(source).cold();
    }

    @Override public boolean anyCold() {
        return !coldSources().isEmpty();
    }

    @Override public List<String> coldSources() {
        return states.entrySet().stream().filter(e -> e.getValue().cold()).map(Map.Entry::getKey).toList();
    }

    @Override public void forget(String source) {
        states.remove(source);
    }
}
