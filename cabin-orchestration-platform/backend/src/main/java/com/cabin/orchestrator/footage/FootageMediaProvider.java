package com.cabin.orchestrator.footage;


/**
 * What keeps the media. There is deliberately no delete, expire or un-retain operation here: nothing built on this
 * interface can remove footage. No implementation talks to Frigate yet (W-9 offline slice).
 */
public interface FootageMediaProvider {

    /** Ask for the target to be kept. The pin id lets a later {@link #check} find the same request. */
    Receipt retain(String pinId, PinTarget target);

    /** The current answer for an earlier request. */
    Receipt check(String pinId);

    enum Answer { CONFIRMED, PENDING, FAILED, EXPIRED }

    /** {@code kept} is what the provider says it holds; required for CONFIRMED, otherwise null. */
    record Receipt(Answer answer, PinTarget kept) {
        public static Receipt confirmed(PinTarget kept) { return new Receipt(Answer.CONFIRMED, kept); }
        public static Receipt of(Answer answer) { return new Receipt(answer, null); }
    }
}
