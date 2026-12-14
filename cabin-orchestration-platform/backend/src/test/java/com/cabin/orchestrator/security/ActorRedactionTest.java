package com.cabin.orchestrator.security;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

class ActorRedactionTest {

    @Test
    void keepsTheKindOfActorAndDropsWhoItWas() {
        assertEquals("AUTO", ActorRedaction.actorKind("AUTO"));
        assertEquals("HUMAN", ActorRedaction.actorKind("HUMAN:someone@example.com"));
        assertEquals("MANUAL", ActorRedaction.actorKind("MANUAL:someone@example.com"));
        assertNull(ActorRedaction.actorKind("someone@example.com"), "an unrecognised value is withheld");
        assertNull(ActorRedaction.actorKind(null));
    }
}
