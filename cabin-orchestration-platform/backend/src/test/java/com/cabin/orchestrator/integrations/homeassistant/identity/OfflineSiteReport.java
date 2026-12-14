package com.cabin.orchestrator.integrations.homeassistant.identity;

import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter;
import com.cabin.orchestrator.integrations.homeassistant.HomeAssistantAdapter.DiscoveredEntity;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Poll;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Remembered;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityFixture.Seen;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityReport.Finding;
import com.cabin.orchestrator.integrations.homeassistant.identity.IdentityReport.Verdict;

import java.time.Duration;
import java.time.Instant;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * W-84 A1: one site's three reads, poll after poll, fed into {@link IdentityReport}. Report only, in test sources, and
 * a conservative hypothesis: nothing here has been checked against a live Home Assistant.
 *
 * <p>A record is called missing (absent, succeeded or ambiguous) only when all of this holds. Each poll counted is
 * sound: Home Assistant known to be ready, all three reads PARSED, a non-empty inventory, and device ids for at least
 * one of the entities that had them before. The record was listed in an earlier sound poll. Consecutive scheduled runs
 * list the same entity ids without it, spanning at least {@link #SPAN} from the first of them. It is the only id
 * missing from everything listed in sound polls so far. Anything else is POLL_INSUFFICIENT, with the reasons.
 *
 * <p>A poll is also unsound when a listed entity has lost the device id it had, or when an entity with no device id
 * has appeared since a missing one was last listed. Such a poll updates nothing, so later ones are compared with the
 * same sighting. An entity that stays unmapped therefore blocks until the missing one returns or the baseline drops.
 *
 * <p>A repeat of a run never counts, and one that contradicts it, or is not sound, starts the sequence over. A failed
 * or unconfigured site read, a starting Home Assistant or a new instance forgets everything seen. Losing entities one
 * at a time does not shrink what was seen, so after one confirmed absence a second loss blocks both.
 *
 * <p>Nothing on main supplies the run number, the time or the readiness: the caller must. The Zigbee lookup counts
 * only through its outcome, as no record remembers an address.
 */
final class OfflineSiteReport {

    static final Duration SPAN = Duration.ofMinutes(15);

    /** What is known about Home Assistant having finished loading. Nothing on main reports it. */
    enum Readiness { READY, STARTING, UNKNOWN }

    /** Why a record was not judged missing. */
    enum Reason {
        SITE_UNNAMED, NOT_KNOWN_READY, STATES_NOT_PARSED, DEVICE_IDS_NOT_PARSED, ZIGBEE_NOT_PARSED, EMPTY_INVENTORY,
        DEVICE_ID_COVERAGE_LOST, DEVICE_ID_LOST, NEW_ENTITY_WITHOUT_DEVICE_ID, RUN_NOT_NEW, NO_BASELINE, SEVERAL_MISSING, NOT_YET_CONFIRMED
    }

    /** {@code why} holds, by entity id, the reasons each unlisted record of this site was not judged missing. */
    record Report(List<Finding> findings, Map<String, Set<Reason>> why) {}

    record Observation(String site, long run, Instant at, Readiness readiness, HomeAssistantAdapter.Poll states,
                       HomeAssistantAdapter.Lookup deviceIds, HomeAssistantAdapter.Lookup zigbee) {}

    /** What one run listed: the ids, and the device id of each that had one. */
    private record Listing(Set<String> ids, Map<String, String> devices) {}

    private static final class Site {
        long run = Long.MIN_VALUE;
        /** The newest run's listing; null when it was not sound or has since been contradicted. */
        Listing listing;
        Instant at;
        Instant since;
        int polls;
        final Set<String> listed = new HashSet<>();
        final Set<String> withDevice = new HashSet<>();
        /** For each id, what its last sound listing held: the yardstick for what is new since. */
        final Map<String, Set<String>> lastSeenWith = new HashMap<>();
    }

    private final Map<String, Site> sites = new HashMap<>();

    Report observe(List<Remembered> records, Observation o) {
        String name = o.site() == null || o.site().isBlank() ? null : o.site();
        Site site = name == null ? new Site() : sites.computeIfAbsent(name, n -> new Site());
        HomeAssistantAdapter.Outcome states = o.states().outcome();
        if (o.readiness() == Readiness.STARTING || states == HomeAssistantAdapter.Outcome.FAILED
                || states == HomeAssistantAdapter.Outcome.NOT_CONFIGURED) {
            site.listed.clear();
            site.withDevice.clear();
            site.lastSeenWith.clear();
        }

        Set<String> ids = o.states().entities().stream().map(DiscoveredEntity::entityId).collect(Collectors.toSet());
        Map<String, String> devices = new HashMap<>();
        for (String id : ids) {
            String device = o.deviceIds().byEntity().get(id);
            if (device != null && !device.isBlank()) devices.put(id, device);
        }
        Listing listing = new Listing(ids, devices);

        Set<Reason> flaws = EnumSet.noneOf(Reason.class);
        if (name == null) flaws.add(Reason.SITE_UNNAMED);
        if (o.readiness() != Readiness.READY) flaws.add(Reason.NOT_KNOWN_READY);
        if (states != HomeAssistantAdapter.Outcome.PARSED) flaws.add(Reason.STATES_NOT_PARSED);
        if (o.deviceIds().outcome() != HomeAssistantAdapter.Outcome.PARSED) flaws.add(Reason.DEVICE_IDS_NOT_PARSED);
        if (o.zigbee().outcome() != HomeAssistantAdapter.Outcome.PARSED) flaws.add(Reason.ZIGBEE_NOT_PARSED);
        if (ids.isEmpty()) flaws.add(Reason.EMPTY_INVENTORY);
        if (!site.withDevice.isEmpty() && devices.keySet().stream().noneMatch(site.withDevice::contains)) {
            flaws.add(Reason.DEVICE_ID_COVERAGE_LOST);
        }
        if (ids.stream().anyMatch(id -> site.withDevice.contains(id) && !devices.containsKey(id))) {
            flaws.add(Reason.DEVICE_ID_LOST);
        }
        // An entity new since a missing one was last seen, with no device id, could be that one renamed.
        if (site.listed.stream().filter(gone -> !ids.contains(gone)).anyMatch(gone -> ids.stream()
                .anyMatch(id -> !devices.containsKey(id) && !site.lastSeenWith.get(gone).contains(id)))) {
            flaws.add(Reason.NEW_ENTITY_WITHOUT_DEVICE_ID);
        }
        boolean sound = flaws.isEmpty();
        boolean newRun = o.run() > site.run;
        boolean follows = sound && newRun && site.listing != null && o.run() == site.run + 1
            && o.at().isAfter(site.at) && ids.equals(site.listing.ids());
        Instant since = follows ? site.since : o.at();
        int polls = follows ? site.polls + 1 : 1;
        boolean confirmed = polls >= 2 && Duration.between(since, o.at()).compareTo(SPAN) >= 0;
        long missing = site.listed.stream().filter(id -> !ids.contains(id)).count();

        Set<String> ofThisSite = records.stream().filter(r -> name != null && name.equals(r.site()))
            .map(Remembered::entityId).collect(Collectors.toSet());
        Map<String, Set<Reason>> why = new LinkedHashMap<>();
        List<Finding> findings = IdentityReport.of(records, mapped(o, sound)).stream().map(f -> {
            String id = f.entityId();
            if (!ofThisSite.contains(id) || ids.contains(id)) return f;
            Set<Reason> reasons = EnumSet.noneOf(Reason.class);
            reasons.addAll(flaws);
            if (!newRun) reasons.add(Reason.RUN_NOT_NEW);
            if (!site.listed.contains(id)) reasons.add(Reason.NO_BASELINE);
            if (missing >= 2) reasons.add(Reason.SEVERAL_MISSING);
            if (sound && newRun && !confirmed) reasons.add(Reason.NOT_YET_CONFIRMED);
            if (reasons.isEmpty()) return f;
            why.put(id, reasons);
            return new Finding(id, Verdict.POLL_INSUFFICIENT, List.of());
        }).toList();

        if (newRun) {
            site.run = o.run();
            site.at = o.at();
            site.listing = sound ? listing : null;
            site.since = since;
            site.polls = polls;
            if (sound) {
                site.listed.addAll(ids);
                site.withDevice.addAll(devices.keySet());
                ids.forEach(id -> site.lastSeenWith.put(id, ids));
            }
        } else if (!sound || !listing.equals(site.listing)) {
            site.listing = null;
        }
        return new Report(findings, why);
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
