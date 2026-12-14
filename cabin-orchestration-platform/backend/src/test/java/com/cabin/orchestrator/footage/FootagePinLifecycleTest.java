package com.cabin.orchestrator.footage;

import com.cabin.orchestrator.footage.FootageMediaProvider.Answer;
import com.cabin.orchestrator.footage.FootageMediaProvider.Receipt;
import com.cabin.orchestrator.footage.FootagePinLifecycle.Action;
import com.cabin.orchestrator.footage.FootagePinLifecycle.Actor;
import com.cabin.orchestrator.footage.FootagePinLifecycle.Pin;
import com.cabin.orchestrator.footage.FootagePinLifecycle.State;
import com.cabin.orchestrator.security.HouseholdRole;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.*;

class FootagePinLifecycleTest {

    private static final Instant NOW = Instant.parse("2026-12-14T08:00:00Z");
    private static final Instant START = NOW.minusSeconds(600);
    private static final Instant END = NOW.minusSeconds(480);
    private static final PinTarget RANGE = PinTarget.range("cam_a", START, END);

    private static final Actor ADMIN = new Actor("admin", HouseholdRole.ADMINISTRATOR, true);
    private static final Actor ADULT = new Actor("adult", HouseholdRole.ADULT_HOUSEHOLD_MEMBER, true);
    private static final Actor NO_CAMERA = new Actor("outsider", HouseholdRole.ADMINISTRATOR, false);

    /** Scripted provider: records what it was asked and answers as the test says. */
    private static final class Fake implements FootageMediaProvider {
        final List<PinTarget> asked = new ArrayList<>();
        Function<PinTarget, Receipt> onRetain = Receipt::confirmed;
        Receipt onCheck = Receipt.of(Answer.PENDING);

        @Override public Receipt retain(String pinId, PinTarget target) {
            asked.add(target);
            return onRetain.apply(target);
        }

        @Override public Receipt check(String pinId) { return onCheck; }
    }

    private final Fake provider = new Fake();
    private final FootagePinLifecycle pins = new FootagePinLifecycle(provider, Clock.fixed(NOW, ZoneOffset.UTC));

    private List<Action> actions(Pin pin) {
        return pins.log(pin.id()).stream().map(FootagePinLifecycle.Entry::action).toList();
    }

    @Test
    void aMatchingConfirmationRetainsAndNamesTheRequester() {
        Pin pin = pins.pin(ADULT, RANGE, "tree limb");

        assertEquals(State.RETAINED, pin.state());
        assertEquals("tree limb", pin.reason());
        assertEquals(List.of(Action.REQUESTED, Action.CONFIRMED), actions(pin));
        assertEquals("adult", pins.log(pin.id()).getFirst().actorId());
    }

    @Test
    void aConfirmationThatIsWiderThanAskedStillCounts() {
        provider.onRetain = t -> Receipt.confirmed(PinTarget.range("cam_a", START.minusSeconds(5), END.plusSeconds(5)));

        assertEquals(State.RETAINED, pins.pin(ADULT, RANGE, null).state());
    }

    @Test
    void aConfirmationForSomethingElseNeverReadsAsRetained() {
        List<PinTarget> wrong = new ArrayList<>();
        wrong.add(PinTarget.range("cam_b", START, END));
        wrong.add(PinTarget.range("cam_a", START.plusSeconds(1), END));
        wrong.add(PinTarget.range("cam_a", START, END.minusSeconds(1)));
        wrong.add(PinTarget.event("cam_a", "evt-1", START, END));
        wrong.add(null);
        for (PinTarget kept : wrong) {
            Fake fake = new Fake();
            fake.onRetain = t -> Receipt.confirmed(kept);
            Pin pin = new FootagePinLifecycle(fake, Clock.fixed(NOW, ZoneOffset.UTC)).pin(ADULT, RANGE, null);
            assertEquals(State.FAILED, pin.state(), String.valueOf(kept));
        }
    }

    @Test
    void anEventPinNeedsTheSameEventBack() {
        PinTarget event = PinTarget.event("cam_a", "evt-1", START, END);
        provider.onRetain = t -> Receipt.confirmed(PinTarget.event("cam_a", "evt-2", START, END));

        assertEquals(State.FAILED, pins.pin(ADULT, event, null).state());
    }

    @Test
    void aFailedOrExpiredAnswerIsKeptAsSuchAndCanBeAskedAgain() {
        for (Answer answer : List.of(Answer.FAILED, Answer.EXPIRED)) {
            Fake fake = new Fake();
            fake.onRetain = t -> Receipt.of(answer);
            FootagePinLifecycle lifecycle = new FootagePinLifecycle(fake, Clock.fixed(NOW, ZoneOffset.UTC));

            Pin first = lifecycle.pin(ADULT, RANGE, null);
            Pin second = lifecycle.pin(ADULT, RANGE, null);

            assertEquals(State.valueOf(answer.name()), first.state());
            assertNotEquals(first.id(), second.id());
            assertEquals(2, fake.asked.size());
        }
    }

    @Test
    void pendingStaysPendingUntilTheProviderConfirms() {
        provider.onRetain = t -> Receipt.of(Answer.PENDING);
        Pin pin = pins.pin(ADULT, RANGE, null);
        assertEquals(State.PENDING, pin.state());
        assertEquals(State.PENDING, pins.refresh(pin.id()).state());

        provider.onCheck = Receipt.confirmed(RANGE);

        assertEquals(State.RETAINED, pins.refresh(pin.id()).state());
        assertEquals(List.of(Action.REQUESTED, Action.CONFIRMED), actions(pin));
    }

    @Test
    void aProviderThatThrowsLeavesTheOutcomeUnknownNotRetained() {
        provider.onRetain = t -> { throw new IllegalStateException("timeout"); };

        assertEquals(State.PENDING, pins.pin(ADULT, RANGE, null).state());
    }

    @Test
    void aRepeatOfALivePinIsLoggedAndNotSentTwice() {
        provider.onRetain = t -> Receipt.of(Answer.PENDING);
        Pin first = pins.pin(ADULT, RANGE, null);
        Pin whilePending = pins.pin(ADMIN, RANGE, null);
        provider.onCheck = Receipt.confirmed(RANGE);
        pins.refresh(first.id());
        Pin whileRetained = pins.pin(ADMIN, RANGE, null);

        assertEquals(first.id(), whilePending.id());
        assertEquals(first.id(), whileRetained.id());
        assertEquals(1, provider.asked.size());
        assertEquals(List.of(Action.REQUESTED, Action.REPEATED, Action.CONFIRMED, Action.REPEATED), actions(first));
    }

    @Test
    void anEventAndARangeOverTheSameTimeAreTwoPins() {
        Pin range = pins.pin(ADULT, RANGE, null);
        Pin event = pins.pin(ADULT, PinTarget.event("cam_a", "evt-1", START, END), null);

        assertNotEquals(range.id(), event.id());
        assertEquals(2, provider.asked.size());
    }

    @Test
    void onlyAnAdministratorReleasesAndTheRefusalIsLogged() {
        Pin pin = pins.pin(ADULT, RANGE, null);

        assertThrows(SecurityException.class, () -> pins.release(ADULT, pin.id()));
        assertEquals(State.RETAINED, pins.get(pin.id()).state());

        assertEquals(State.RELEASED, pins.release(ADMIN, pin.id()).state());
        assertEquals(List.of(Action.REQUESTED, Action.CONFIRMED, Action.RELEASE_REFUSED, Action.RELEASED), actions(pin));
        assertEquals(1, provider.asked.size(), "release records only; the provider cannot be asked to remove anything");
    }

    @Test
    void aReleasedPinIsNotReleasedAgainAndTheFootageCanBePinnedAnew() {
        Pin pin = pins.pin(ADULT, RANGE, null);
        pins.release(ADMIN, pin.id());

        assertThrows(IllegalStateException.class, () -> pins.release(ADMIN, pin.id()));
        assertNotEquals(pin.id(), pins.pin(ADULT, RANGE, null).id());
    }

    @Test
    void cameraAccessIsNeededToPinOrRelease() {
        assertThrows(SecurityException.class, () -> pins.pin(NO_CAMERA, RANGE, null));
        assertTrue(provider.asked.isEmpty());

        Pin pin = pins.pin(ADULT, RANGE, null);
        assertThrows(SecurityException.class, () -> pins.release(NO_CAMERA, pin.id()));
        assertEquals(State.RETAINED, pins.get(pin.id()).state());
    }

    @Test
    void aPersonWithoutAnIdCanNeitherPinNorRelease() {
        Pin pin = pins.pin(ADULT, RANGE, null);
        List<Action> before = actions(pin);
        PinTarget other = PinTarget.range("cam_b", START, END);

        for (String id : java.util.Arrays.asList(null, "", "  ")) {
            Actor nameless = new Actor(id, HouseholdRole.ADMINISTRATOR, true);
            assertThrows(SecurityException.class, () -> pins.pin(nameless, other, null));
            assertThrows(SecurityException.class, () -> pins.pin(nameless, RANGE, null));
            assertThrows(SecurityException.class, () -> pins.release(nameless, pin.id()));
        }

        assertEquals(1, provider.asked.size());
        assertEquals(State.RETAINED, pins.get(pin.id()).state());
        assertEquals(before, actions(pin));
    }

    @Test
    void badTargetsAreRefused() {
        assertThrows(IllegalArgumentException.class, () -> PinTarget.range("cam_a", END, START));
        assertThrows(IllegalArgumentException.class, () -> PinTarget.range(" ", START, END));
        assertThrows(IllegalArgumentException.class, () -> PinTarget.event("cam_a", "", START, END));
        assertThrows(IllegalArgumentException.class,
            () -> pins.pin(ADULT, PinTarget.range("cam_a", START, NOW.plusSeconds(60)), null));
        assertTrue(provider.asked.isEmpty());
    }
}
