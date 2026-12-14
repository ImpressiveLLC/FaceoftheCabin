package com.cabin.orchestrator.security;

/**
 * Who did something is an email address. The reads under /api/alerts/** and /api/rules/** answer without a sign-in
 * (see GoogleAuthInterceptor), so their responses carry the kind of actor only. Stored rows are unchanged, and the
 * signed-in alert history still names the actor.
 */
public final class ActorRedaction {

    private ActorRedaction() {}

    /** "AUTO", "HUMAN:someone" or "MANUAL:someone" without the someone; any other value is withheld. */
    public static String actorKind(String actor) {
        if (actor == null) return null;
        if (actor.equals("AUTO")) return actor;
        if (actor.startsWith("HUMAN:")) return "HUMAN";
        if (actor.startsWith("MANUAL:")) return "MANUAL";
        return null;
    }
}
