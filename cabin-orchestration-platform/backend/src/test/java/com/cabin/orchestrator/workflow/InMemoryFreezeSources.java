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
    private final Map<String, Instant> pending = new LinkedHashMap<>();

    @Override public synchronized <T> T locked(Supplier<T> work) {
        return work.get();
    }

    @Override public boolean apply(String source, Boolean cold, Instant observedAt, String eventId) {
        State old = states.get(source);
        if (old != null && (old.eventId().equals(eventId) || observedAt.isBefore(old.observedAt())
                || observedAt.equals(old.observedAt()) && old.cold())) return false;
        states.put(source, new State(cold != null ? cold : old != null && old.cold(), observedAt, eventId));
        return true;
    }

    @Override public synchronized void pend(String source, Instant observedAt, String eventId) {
        State old = states.get(source);
        if (old != null && (old.eventId().equals(eventId) || old.observedAt().isAfter(observedAt)
                || old.cold() && old.observedAt().equals(observedAt))) return;
        pending.merge(source, observedAt, (a, b) -> a.isAfter(b) ? a : b);
    }

    @Override public synchronized void resolve(String source, boolean cold) {
        State state = states.get(source);
        if (state != null) pending.computeIfPresent(source, (s, at) ->
            state.observedAt().isAfter(at) || cold && state.observedAt().equals(at) ? null : at);
    }

    @Override public synchronized boolean held() {
        return !heldSources().isEmpty();
    }

    @Override public synchronized List<String> heldSources() {
        return java.util.stream.Stream.concat(
            states.entrySet().stream().filter(e -> e.getValue().cold()).map(Map.Entry::getKey),
            pending.keySet().stream()).distinct().sorted().toList();
    }

    @Override public synchronized void retire(String source) {
        State state = states.get(source);
        if (state != null) states.put(source, new State(false, state.observedAt().plusNanos(1_000), state.eventId()));
        pending.remove(source);
    }
}
