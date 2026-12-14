package com.cabin.orchestrator.footage;

import com.cabin.orchestrator.footage.FootageMediaProvider.Receipt;
import com.cabin.orchestrator.security.HouseholdRole;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * The life of a pin (W-9, UC-8), offline: held in memory, wired to no route and no real provider. A pin reads as
 * RETAINED only after the provider confirms the requested camera and interval. Release records a decision and removes
 * no media.
 *
 * <p>Who has camera access is decided by the caller from the existing camera authorization and passed in on the
 * {@link Actor}; which roles that should be for pinning is not decided here. Release additionally needs an
 * administrator.
 */
public class FootagePinLifecycle {

    public enum State { PENDING, RETAINED, FAILED, EXPIRED, RELEASED }

    public enum Action { REQUESTED, REPEATED, CONFIRMED, FAILED, EXPIRED, RELEASED, RELEASE_REFUSED }

    public record Actor(String id, HouseholdRole role, boolean cameraAccess) {}

    public record Pin(String id, PinTarget target, String reason, State state) {}

    /** {@code actorId} is null for what the provider reported rather than a person did. */
    public record Entry(String pinId, Action action, String actorId, Instant at) {}

    private final FootageMediaProvider provider;
    private final Clock clock;
    private final Map<String, Pin> pins = new LinkedHashMap<>();
    private final List<Entry> log = new ArrayList<>();

    public FootagePinLifecycle(FootageMediaProvider provider, Clock clock) {
        this.provider = provider;
        this.clock = clock;
    }

    public synchronized Pin pin(Actor actor, PinTarget target, String reason) {
        requireCameraAccess(actor);
        if (target.end().isAfter(clock.instant())) {
            throw new IllegalArgumentException("only footage that already exists can be pinned");
        }
        for (Pin existing : pins.values()) {
            boolean live = existing.state() == State.PENDING || existing.state() == State.RETAINED;
            if (live && existing.target().equals(target)) {
                record(existing.id(), Action.REPEATED, actor.id());
                return existing;
            }
        }
        Pin pin = new Pin(UUID.randomUUID().toString(), target, reason, State.PENDING);
        pins.put(pin.id(), pin);
        record(pin.id(), Action.REQUESTED, actor.id());
        Receipt receipt;
        try {
            receipt = provider.retain(pin.id(), target);
        } catch (RuntimeException e) {
            return pin; // the request may or may not have landed: unknown is PENDING, never RETAINED
        }
        return apply(pin, receipt);
    }

    /** Ask the provider again about a pending pin. Any other state is left as it is. */
    public synchronized Pin refresh(String pinId) {
        Pin pin = get(pinId);
        if (pin.state() != State.PENDING) return pin;
        Receipt receipt;
        try {
            receipt = provider.check(pinId);
        } catch (RuntimeException e) {
            return pin;
        }
        return apply(pin, receipt);
    }

    public synchronized Pin release(Actor actor, String pinId) {
        requireCameraAccess(actor);
        Pin pin = get(pinId);
        if (actor.role() != HouseholdRole.ADMINISTRATOR) {
            record(pinId, Action.RELEASE_REFUSED, actor.id());
            throw new SecurityException("only an administrator can release a pin");
        }
        if (pin.state() != State.PENDING && pin.state() != State.RETAINED) {
            throw new IllegalStateException("pin is " + pin.state() + " and cannot be released");
        }
        record(pinId, Action.RELEASED, actor.id());
        return move(pin, State.RELEASED);
    }

    public synchronized Pin get(String pinId) {
        Pin pin = pins.get(pinId);
        if (pin == null) throw new IllegalArgumentException("unknown pin");
        return pin;
    }

    public synchronized List<Entry> log(String pinId) {
        return log.stream().filter(e -> e.pinId().equals(pinId)).toList();
    }

    private Pin apply(Pin pin, Receipt receipt) {
        if (receipt == null) return pin;
        return switch (receipt.answer()) {
            case PENDING -> pin;
            case FAILED -> settle(pin, State.FAILED, Action.FAILED);
            case EXPIRED -> settle(pin, State.EXPIRED, Action.EXPIRED);
            case CONFIRMED -> pin.target().isCoveredBy(receipt.kept())
                ? settle(pin, State.RETAINED, Action.CONFIRMED)
                : settle(pin, State.FAILED, Action.FAILED);
        };
    }

    private Pin settle(Pin pin, State state, Action action) {
        record(pin.id(), action, null);
        return move(pin, state);
    }

    private Pin move(Pin pin, State state) {
        Pin next = new Pin(pin.id(), pin.target(), pin.reason(), state);
        pins.put(pin.id(), next);
        return next;
    }

    private void record(String pinId, Action action, String actorId) {
        log.add(new Entry(pinId, action, actorId, clock.instant()));
    }

    private static void requireCameraAccess(Actor actor) {
        Objects.requireNonNull(actor, "actor");
        if (actor.id() == null || actor.id().isBlank()) throw new SecurityException("an actor id is required");
        if (!actor.cameraAccess()) throw new SecurityException("camera access is required");
    }
}
