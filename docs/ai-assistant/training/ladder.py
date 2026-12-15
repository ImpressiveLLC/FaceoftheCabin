#!/usr/bin/env python3
"""Synthetic CPU length-ladder qualification: rung planner, stop rules and parent runner (design: Codex 7096272556,
Cowork ruling 7091727691, start permission 7123248463).

Invented rows only. No real data, no export, no Colab. Each rung is one child process (ladder_rung.py) so that one rung's
memory high-water, OOM counter and failure cannot leak into the next. The parent stops at the FIRST failed rung and
writes every later rung as NOT_RUN; it never retries and never continues to a longer rung after a failure.

  python ladder.py plan   --budget-bytes N [--rungs 128,256,512,1024,2048]
      Prints the rung list and the fixed stop thresholds. Runs nothing.
  python ladder.py run    --budget-bytes N --out DIR [--model pinned|synthetic] [--steps 3] [--rung-timeout 1200]
      Runs the ladder. `pinned` loads the pinned 3B base model (fp32, CPU); `synthetic` uses a tiny random model and is
      only for proving the mechanics. The summary says which one ran (`pinned_model`). No summary is a qualification
      decision: `complete` says only that every rung passed these rules.

Stop rules (any one stops the ladder at that rung): OOM (child killed by the kernel or memory.events oom/oom_kill > 0),
nonfinite loss or gradient norm, failed adapter save or reload, memory above 90 percent of the effective budget (the
lower of --budget-bytes and the container memory limit), any swap use
or major-fault paging above the allowed floor, 20 minutes per rung, or a child that wrote no record. The budget is fixed
before the run (the lower of the usable training budget and the container ceiling); it is never recomputed from the
shrinking free RAM. Host (Windows) available memory is not visible inside the container, so the operator records it
before and after each rung with --host-available-file (one integer of bytes per line, appended by the operator), and the
parent applies the host reserve rules to the numbers it is given.

`--evidence-mode` (off unless given; rule v1 only) changes one thing: a rung whose ONLY failing reason is the v1 paging
rule stays FAILURE but the ladder goes on to the next rung, to collect evidence. Every other failure stops it as above,
the ladder is still not complete, and the result is not a qualification.

`--paging-rule v2-stall` replaces the major-fault rule with the training-phase stall exposure rule ratified on #244
(7229666326): PSI `some` at most 1 percent of the training phase for memory and for IO, judged separately from the rung's
pressure-trace.csv, no anonymous-page refault, and any missing or invalid evidence is a failure. Load and save are reported,
not judged. The limit is fixed, and evidence mode is refused with it.

An OOM or any other stop is FAILURE EVIDENCE for that rung. It is never a pass and never a host qualification.
"""
import argparse
import json
import math
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEFAULT_RUNGS = (128, 256, 512, 1024, 2048)
CEILING_FRACTION = 0.90
STAGE2_PEAK_BYTES = round(14.21 * 1024 ** 3)   # measured Stage 2 peak; a real run must fit it under the ceiling
CEILING_POLICY = "90 percent of the lower of the fixed usable budget and the container memory limit (Codex 7096272556)"
CGROUP_MEMORY_MAX = Path("/sys/fs/cgroup/memory.max")
CGROUP_SWAP_MAX = Path("/sys/fs/cgroup/memory.swap.max")
HOST_WINDOW = "sampler lines added while the rung ran, plus the last one before it; chosen by position, not by clock"
EVIDENCE_MODE_ON = "evidence mode on; not a qualification"
EVIDENCE_MODE_CONTINUED = "evidence mode, paging-only failure continued; not a qualification"
NO_QUALIFICATION_DECISION = "none: this file records rung results; qualification is decided by review, never by this file"
CGROUP_PAGE_SLACK_BYTES = 64 * 1024   # the kernel rounds a memory limit down to a whole page
RUNG_TIMEOUT_SECONDS = 20 * 60
HOST_START_MIN_BYTES = 6 * 1024 ** 3     # Windows available before the first rung
HOST_STOP_BELOW_BYTES = 4 * 1024 ** 3    # stop if Windows available falls below this
MAJOR_FAULT_DELTA_LIMIT = 200            # paging rule v1 (set by Code, never ruled): whole-rung process major faults, cold reads included
PAGING_RULES = ("v1", "v2", "v2-stall")
# Paging rule v2-stall (D1 to D4 ratified by Nate, #244 7229666326): PSI `some` stall exposure in the training phase, at most
# 1 percent for memory and for IO, judged separately from pressure-trace.csv. The limit is fixed; nothing overrides it.
STALL_RULE = "v2-stall"
STALL_NS_PER_US_AT_LIMIT = 100_000       # pass only if numerator_us * this <= denominator_ns (1 percent, integers only)
STALL_MIN_TRAIN_NS = 5_000_000_000
STALL_MAX_GAP_NS = 5_000_000_000
STALL_TOTALS = ("memory_some_us", "memory_full_us", "io_some_us", "io_full_us")
STALL_TRACE_COLUMNS = ("read_start_ns", "phase", *STALL_TOTALS, "read_end_ns")
STALL_LABEL = ("paging rule v2-stall: training-phase PSI some at most 1 percent, memory and IO separately; one pass is recorded "
               "for this exact configuration and a repeat is required before anyone relies on it")
TRACE_COLUMNS_V2 = ("epoch", "current", "rss", "anon", "file", "shmem", "metric", "phase", "majflt", "pgmajfault", "refault_file", "refault_anon")
PAGING_COUNTERS = ("majflt", "pgmajfault", "refault_file", "refault_anon")
PAGING_WINDOW_SECONDS = 5.0
LENGTH_TOLERANCE = 3                     # tokens a built row may be below the target (never above)
CEILING_METRICS = {
    "original": "A-original: ceiling on the larger of cgroup memory.current and process RSS (counts page cache)",
    "anon_shmem": "B-anon-shmem: ceiling on cgroup anon plus shmem (non-reclaimable). NEW labelled configuration, not a retry of A",
}
CONTAINER_CAPS = ("fixed", "budget")
CHECKPOINTING_LABEL = ("C-gc: C plus gradient checkpointing in the ladder rung only (train_sft.py unchanged). NEW labelled "
                       "configuration, not a retry of C; says nothing about a trainer that does not use checkpointing")
HOST_OVERHEAD_MARGIN_BYTES = 2 * 1024 ** 3   # VM and host overhead kept out of the container cap
CONFIG_LABELS = {
    ("original", "fixed"): "A: first-run gate (ceiling on memory.current or RSS, container 22g)",
    ("anon_shmem", "fixed"): "B: ceiling on anon+shmem, container 22g (run 2 stopped by the host-floor watchdog)",
    ("anon_shmem", "budget"): "C: B plus a container memory cap taken from the fixed budget (page cache is reclaimed inside the "
                              "container, not left to starve Windows), a 1 s host watchdog and a per-second memory trace. NEW labelled configuration",
    ("original", "budget"): "D: A plus the budget-derived container cap. NEW labelled configuration",
}


def summarize_trace(path):
    """Peaks and last row of a rung's memory-trace.csv, so a rung killed before it could write its record still leaves
    evidence. None if there is no trace."""
    try:
        lines = Path(path).read_text(encoding="utf-8").splitlines()
    except OSError:
        return None
    cols = ("current", "rss", "anon", "file", "shmem", "metric")
    peaks = {c: None for c in cols}
    rows, last = 0, None
    for line in lines[1:]:
        parts = line.split(",")
        if len(parts) not in (7, 12):
            continue   # header, or a partly written last line
        rows += 1
        last = parts[0]
        for name, raw in zip(cols, parts[1:7]):
            try:
                value = int(raw)
            except ValueError:
                continue
            if peaks[name] is None or value > peaks[name]:
                peaks[name] = value
    return {"rows": rows, "last_epoch": last, **{f"{c}_peak_bytes": v for c, v in peaks.items()}} if rows else None


def worst_window_rate(rows, name="refault_file", window=PAGING_WINDOW_SECONDS):
    """Highest per-second rise of one cumulative counter over the shortest windows of at least `window` seconds: one such
    window starting at every sample and one ending at every sample, so no interval is left outside all of them. Rows with
    no reading of the counter are not window edges. Unrounded. None when no window of that length exists."""
    points = [(t, v[name]) for t, v in rows if v[name] is not None]
    best = None
    for i, (t0, a) in enumerate(points):
        starting = next(((t, b) for t, b in points[i + 1:] if t - t0 >= window), None)
        ending = next(((t, b) for t, b in reversed(points[:i]) if t0 - t >= window), None)
        pairs = ([((t0, a), starting)] if starting else []) + ([(ending, (t0, a))] if ending else [])
        for (ta, va), (tb, vb) in pairs:
            rate = (vb - va) / (tb - ta)
            best = rate if best is None or rate > best else best
    return best


def paging_from_trace(path):
    """Per-phase paging counters from a rung's memory-trace.csv (12-column rows: load, train, save). All four counters are
    cumulative, so a figure is last minus first. `refault_file` is the cgroup's workingset_refault_file: file pages that
    were evicted and read again, which is real cache pressure; cold reads of the weights on a fresh VM show up in `majflt`
    and `pgmajfault` but not in `refault_*`.

    `seconds` is the measured span including borrowed boundary samples; `own_seconds` is the span of the phase's own
    samples, which must itself reach one window.

    `train` is the phase a gate may judge, so it is measured from the last sample before it to the first sample after it:
    the intervals across its two boundaries count against training rather than being dropped. `load` and `save` cover their
    own samples; `boundaries` lists each interval between phases. `coverage_ok` is true only when the phases appear once
    each in order, training has a sample on both sides and at least two samples of its own spanning at least one window,
    sample times never go backwards and no gap is longer than the window. None if the trace has no 12-column rows."""
    try:
        lines = Path(path).read_text(encoding="utf-8").splitlines()
    except OSError:
        return None
    trace, resets, malformed, previous = [], {}, 0, {}
    for line in lines[1:]:
        parts = line.split(",")
        if len(parts) != 12:
            malformed += 1   # a cut or foreign line: the trace is incomplete
            continue
        try:
            epoch = float(parts[0])
        except ValueError:
            epoch = math.nan
        if not math.isfinite(epoch):
            malformed += 1
            continue
        values = {}
        for name, raw in zip(PAGING_COUNTERS, parts[8:12]):
            try:
                values[name] = int(raw)
            except ValueError:
                values[name] = None
            if values[name] is not None:
                if values[name] < 0 or values[name] < previous.get(name, 0):
                    resets.setdefault(parts[7], set()).add(name)
                previous[name] = values[name]
        trace.append((parts[7], epoch, values))
    if not trace:
        return None
    segments = []   # [phase, first index, last index] of each unbroken stretch
    for index, (phase, _, _) in enumerate(trace):
        if segments and segments[-1][0] == phase:
            segments[-1][2] = index
        else:
            segments.append([phase, index, index])
    order = [seg[0] for seg in segments]
    expected = [name for name in ("load", "train", "save") if name in order]
    in_order = order == expected

    def deltas(rows):
        found = {}
        for name in PAGING_COUNTERS:
            seen = [v[name] for _, v in rows if v[name] is not None]
            found[name + "_delta"] = seen[-1] - seen[0] if seen else None
        return found

    out = {}
    for phase in dict.fromkeys(order):
        own = [i for i, row in enumerate(trace) if row[0] == phase]
        first, last = own[0], own[-1]
        if phase == "train":
            first, last = max(first - 1, 0), min(last + 1, len(trace) - 1)
        rows = [(t, v) for _, t, v in trace[first:last + 1]]
        gaps = [b[0] - a[0] for a, b in zip(rows, rows[1:])]
        seconds = rows[-1][0] - rows[0][0]
        # the phase's own samples only: time borrowed from a neighbouring phase never counts toward the minimum window
        own_seconds = trace[own[-1]][1] - trace[own[0]][1]
        entry = {"rows": len(own), "seconds": seconds, "own_seconds": own_seconds, "reset": sorted(resets.get(phase, ())),
                 "invalid_samples": sum(any(v[name] is None for name in PAGING_COUNTERS) for _, v in rows) + malformed,
                 "max_gap_s": max(gaps) if gaps else None}
        entry.update(deltas(rows))
        entry["max_refault_file_per_s"] = worst_window_rate(rows)
        bounded = phase != "train" or (first < own[0] and last > own[-1])
        entry["coverage_ok"] = bool(in_order and bounded and gaps and len(own) >= 2
                                    and own_seconds >= PAGING_WINDOW_SECONDS
                                    and min(gaps) >= 0 and max(gaps) <= PAGING_WINDOW_SECONDS)
        out[phase] = entry
    boundaries = []
    for before, after in zip(segments, segments[1:]):
        a, b = trace[before[2]], trace[after[1]]
        boundaries.append({"from": a[0], "to": b[0], "seconds": b[1] - a[1], **deltas([(a[1], a[2]), (b[1], b[2])])})
    return {"window_seconds": PAGING_WINDOW_SECONDS, "phases": out, "boundaries": boundaries,
            "note": "counters are cumulative; train includes the intervals across both of its boundaries"}


# ---------------------------------------------------------------- kernel stall time (PSI): judged only by rule v2-stall
PRESSURE_RESOURCES = ("memory", "io")
PRESSURE_KINDS = ("some", "full")
PRESSURE_MEANING = ("total= stall time from the cgroup's pressure files. "
                    "'some' = at least one task stalled, 'full' = all non-idle tasks stalled at once. Stall time is not the "
                    "slowdown against an unconstrained run, and memory/io and some/full are never added together.")
PRESSURE_NOTE = "EVIDENCE ONLY: no verdict, gate or stop rule reads this. " + PRESSURE_MEANING
PRESSURE_NOTE_STALL = ("Rule v2-stall judges the training phase from pressure-trace.csv; the training start and end totals here "
                       "must agree with that file. Load, save and 'full' are reported, not judged. " + PRESSURE_MEANING)
PRESSURE_SCOPE = "the rung container's cgroup, which holds the ladder parent and the rung process"


def read_pressure(path):
    """({"some": total_us, "full": total_us}, None) from a cgroup v2 pressure file, or (None, reason). Never zero for
    something that could not be read."""
    try:
        text = Path(path).read_text(encoding="ascii")
    except FileNotFoundError:
        return None, "file absent"
    except (OSError, UnicodeError) as error:
        return None, f"read error: {type(error).__name__}"
    totals = {}
    for line in text.splitlines():
        words = line.split()
        if not words or words[0] not in PRESSURE_KINDS:
            continue
        found = [w[len("total="):] for w in words[1:] if w.startswith("total=")]
        if words[0] in totals or len(found) != 1 or not (found[0].isascii() and found[0].isdigit()):
            return None, f"malformed {words[0]} line"
        totals[words[0]] = int(found[0])
    missing = [kind for kind in PRESSURE_KINDS if kind not in totals]
    if missing:
        return None, f"malformed: no {' or '.join(missing)} line"
    return totals, None


def pressure_summary(samples, judged=False):
    """Per phase and resource, the cumulative totals at the phase's first and last sample and their difference, with the
    monotonic time between them. `samples` is [(phase, monotonic_seconds, {resource: (totals, reason)})] in order. A phase
    with an unreadable sample, a counter that went backwards, or only one sample is "unavailable" with the reason."""
    phases, previous, backwards = {}, {}, set()
    for phase, when, readings in samples:
        phases.setdefault(phase, []).append((when, readings))
        for resource in PRESSURE_RESOURCES:
            totals = readings[resource][0]
            if totals is None:
                continue
            if any(totals[k] < previous.get(resource, {}).get(k, 0) for k in PRESSURE_KINDS):
                backwards.add((phase, resource))
            previous[resource] = totals
    out = {}
    for phase in dict.fromkeys(("load", "train", "save", *phases)):
        rows = phases.get(phase, [])
        entry = {"samples": len(rows), "elapsed_s": rows[-1][0] - rows[0][0] if len(rows) > 1 else None}
        for resource in PRESSURE_RESOURCES:
            reason = next((r[resource][1] for _, r in rows if r[resource][0] is None), None)
            if not rows:
                reason = "phase not sampled"
            elif reason is None and (phase, resource) in backwards:
                reason = "counter went backwards"
            elif reason is None and len(rows) < 2:
                reason = "missing endpoint: only one sample"
            if reason:
                entry[resource] = {"status": "unavailable", "reason": reason}
                continue
            start, end = rows[0][1][resource][0], rows[-1][1][resource][0]
            entry[resource] = {"status": "ok", **{k: {"start_us": start[k], "end_us": end[k], "delta_us": end[k] - start[k]}
                                                  for k in PRESSURE_KINDS}}
        out[phase] = entry
    return {"evidence_only": not judged, "note": PRESSURE_NOTE_STALL if judged else PRESSURE_NOTE,
            "scope": PRESSURE_SCOPE, "unit": "microseconds", "phases": out}


# ---------------------------------------------------------------- rule v2-stall: the judged trace
def stall_from_trace(path):
    """The training phase of a rung's pressure-trace.csv, for rule v2-stall. Returns {"problems": [...], ...}; any problem
    means the evidence is invalid. Numerator and denominator come from the same two rows: S, the first row labelled train,
    and E, the last. The denominator is E's read_start_ns minus S's read_end_ns, the shortest the interval can have been,
    so reading time can only overstate the share. Every row of every phase must be well formed."""
    found = {"problems": [], "rows": 0, "train_rows": 0, "denominator_ns": None, "train": None}
    problems = found["problems"]
    try:
        text = Path(path).read_bytes().decode("ascii")
    except FileNotFoundError:
        problems.append("no pressure-trace.csv")
        return found
    except (OSError, UnicodeError) as error:
        problems.append(f"pressure-trace.csv not readable: {type(error).__name__}")
        return found
    lines = text.split("\n")
    if lines.pop() != "":
        problems.append("the last line is cut: no line end")
    if not lines or lines[0] != ",".join(STALL_TRACE_COLUMNS):
        problems.append("header is not the expected columns")
        return found
    rows = []
    for number, line in enumerate(lines[1:], start=2):
        parts = line.split(",")
        if len(parts) != len(STALL_TRACE_COLUMNS):
            problems.append(f"line {number}: {len(parts)} columns, not {len(STALL_TRACE_COLUMNS)}")
            continue
        row = dict(zip(STALL_TRACE_COLUMNS, parts))
        # plain ASCII digits only: no sign, point, exponent, NaN, infinity or blank (the length bound keeps int() safe)
        bad = [name for name in STALL_TRACE_COLUMNS if name != "phase" and not (row[name].isdigit() and len(row[name]) <= 20)]
        if bad:
            problems.append(f"line {number}: not a nonnegative whole number: {', '.join(bad)}")
            continue
        rows.append({name: value if name == "phase" else int(value) for name, value in row.items()})
    found["rows"] = len(rows)
    for previous, row in zip([None] + rows, rows):
        if row["read_end_ns"] < row["read_start_ns"]:
            problems.append("time runs backwards inside a row")
        if previous is None:
            continue
        if row["read_start_ns"] < previous["read_end_ns"]:
            problems.append("a row starts before the previous row ends")
        if row["read_end_ns"] - previous["read_start_ns"] > STALL_MAX_GAP_NS:
            problems.append(f"gap over {STALL_MAX_GAP_NS} ns between rows")
        lower = [name for name in STALL_TOTALS if row[name] < previous[name]]
        if lower:
            problems.append(f"a total went backwards: {', '.join(lower)}")
    order = [row["phase"] for previous, row in zip([None] + rows, rows) if previous is None or previous["phase"] != row["phase"]]
    if order != ["load", "train", "save"]:
        problems.append(f"phases are not load, train, save once each: {', '.join(order) or 'none'}")
    train = [row for row in rows if row["phase"] == "train"]
    found["train_rows"] = len(train)
    if len(train) < 2:
        problems.append("fewer than two training rows")
    else:
        first, last = train[0], train[-1]
        found["denominator_ns"] = last["read_start_ns"] - first["read_end_ns"]
        found["train"] = {name: {"start_us": first[name], "end_us": last[name], "delta_us": last[name] - first[name]}
                          for name in STALL_TOTALS}
        if found["denominator_ns"] < STALL_MIN_TRAIN_NS:
            problems.append(f"training interval {found['denominator_ns']} ns is under {STALL_MIN_TRAIN_NS} ns")
    found["problems"] = list(dict.fromkeys(problems))
    return found


def stall_reasons(record: dict, stall) -> list:
    """Why a rung fails the paging rule v2-stall ([] when it passes). Written as conditions to pass, so a missing or
    unusable value cannot pass. `stall` is stall_from_trace's result."""
    if not isinstance(stall, dict) or stall.get("problems") != []:
        problems = stall.get("problems") if isinstance(stall, dict) else None
        return [f"stall evidence invalid (v2-stall): {'; '.join(problems) if problems else 'no trace was judged'}"]
    reasons = []
    summary = record.get("pressure")
    try:
        reported = summary["phases"]["train"]
        agrees = all(reported[resource]["status"] == "ok" and all(
            type(reported[resource][kind][end]) is int
            and reported[resource][kind][end] == stall["train"][f"{resource}_{kind}_us"][end]
            for kind in PRESSURE_KINDS for end in ("start_us", "end_us")) for resource in PRESSURE_RESOURCES)
    except (KeyError, TypeError):
        agrees = False
    if not agrees:
        reasons.append("stall evidence invalid (v2-stall): the training totals in rung.json do not agree with pressure-trace.csv")
    for resource in PRESSURE_RESOURCES:
        numerator, denominator = stall["train"][f"{resource}_some_us"]["delta_us"], stall["denominator_ns"]
        if not (is_count(numerator) and is_count(denominator) and denominator >= STALL_MIN_TRAIN_NS
                and numerator * STALL_NS_PER_US_AT_LIMIT <= denominator):
            reasons.append(f"sustained paging (v2-stall): {resource} stall {numerator} us is over 1 percent of the "
                           f"{denominator} ns training interval")
    train = ((record.get("paging") or {}).get("phases") or {}).get("train")
    if not train:
        return reasons + ["paging evidence missing: no training-phase counters in the rung record"]
    if train.get("invalid_samples") != 0 or train.get("reset") != []:
        reasons.append("paging evidence incomplete: unreadable or reset counter samples in the training phase")
    if train.get("coverage_ok") is not True:
        reasons.append("paging evidence incomplete: the samples do not cover the training phase (both boundaries, "
                       f"two training samples spanning at least {PAGING_WINDOW_SECONDS} s, no gap longer than that)")
    anon = train.get("refault_anon_delta")
    if not is_count(anon):
        reasons.append("paging evidence missing: no valid anonymous-page refault count in the training phase")
    elif anon > 0:
        reasons.append(f"sustained paging (v2-stall): {anon} anonymous-page refaults in training (swap-ins)")
    return reasons


FILLER = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel"]


# ---------------------------------------------------------------- row synthesis
def filler_text(word_count: int) -> str:
    return " ".join(FILLER[i % len(FILLER)] for i in range(word_count))


def build_row(row_index: int, target_tokens: int, encode, bos_id: int, build_example):
    """An invented conversation whose tokenized length is within LENGTH_TOLERANCE below target_tokens (never above it, so
    the 2048 cap never truncates it). `build_example(messages, encode, bos_id, max_length)` is sft_tokenize's, passed in so
    tests can use a stand-in. Returns (messages, actual_length). Fails loudly if the target cannot be hit."""
    def make(words):
        return [
            {"role": "system", "content": "You classify synthetic requests. This is an invented qualification row."},
            {"role": "user", "content": f"Synthetic request {row_index}: " + filler_text(words)},
            {"role": "assistant", "content": json.dumps({"intent": "synthetic_test", "row": row_index})},
        ]

    def length(words):
        return len(build_example(make(words), encode, bos_id, target_tokens + 4096)["input_ids"])

    if length(0) > target_tokens:
        raise ValueError(f"target {target_tokens} is shorter than the empty row ({length(0)})")
    low, high = 0, 1
    while length(high) <= target_tokens:
        low, high = high, high * 2
        if high > 1_000_000:
            raise ValueError("filler grows without reaching the target; check the encoder")
    # largest word count whose length does not exceed the target
    while high - low > 1:
        mid = (low + high) // 2
        if length(mid) <= target_tokens:
            low = mid
        else:
            high = mid
    actual = length(low)
    if target_tokens - actual > LENGTH_TOLERANCE:
        raise ValueError(f"cannot reach target {target_tokens}: closest row is {actual} tokens")
    return make(low), actual


# ---------------------------------------------------------------- stop rules
def effective_budget(*limits):
    """The one ceiling denominator: the lowest of the limits that are known (usable budget, declared container limit, actual
    cgroup memory.max). Startup admission, the child watcher and the parent verdict all use this."""
    known = [v for v in limits if v]
    return min(known) if known else 0


def ceiling_bytes(effective):
    return effective * 9 // 10


def read_cgroup_max(path=CGROUP_MEMORY_MAX):
    """The cgroup's memory limit in bytes, or None when it is unreadable or unlimited ("max")."""
    try:
        return int(Path(path).read_text().strip())
    except (OSError, ValueError):
        return None


def is_count(value):
    """A usable measurement: a finite number, zero or more. None, NaN, infinity, negatives and booleans are not evidence."""
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value >= 0


def read_swap_limit(path=CGROUP_SWAP_MAX) -> dict:
    """One reading of the container cgroup's memory.swap.max, taken here in the parent before any rung is started. The text is kept
    as read ("0", "max" or a number). An unreadable file is `readable: False` with no value: it is never taken as zero. Evidence
    only: no gate or stop rule reads it, and what the file holds here says nothing about limits set on an ancestor cgroup."""
    try:
        text = Path(path).read_text(encoding="utf-8").strip()
    except OSError:
        return {"readable": False, "read": None}
    return {"readable": bool(text), "read": text or None}


def swap_limit_boundary(container_start, rung_record) -> dict:
    """Joins the parent's reading from before the rung with what the rung's own watcher saw, so a change before the watcher's first
    sample (the boundary) is told apart from changes between samples (the rung's change_count)."""
    sampled = (rung_record or {}).get("swap_limit")
    start = (container_start or {}).get("read")
    first = (sampled or {}).get("first_read")
    return {"container_start": container_start, "sampled": sampled,
            "changed_before_first_sample": None if start is None or first is None else start != first,
            "note": "container_start is read once by the parent before any rung. changed_before_first_sample compares it with the "
                    "watcher's first read (null when either is unreadable); sampled.change_count counts changes between samples. "
                    "Observed values only: a changed finite limit does not mean swap was unlimited, and a value read here does not "
                    "establish limits on an ancestor cgroup."}


def cap_gate(budget_bytes, container_memory_bytes, cgroup_memory_max) -> list:
    """Admission for a real run: the container limit is declared, matches what the kernel enforces, and the ceiling under
    the effective budget still holds the measured Stage 2 peak."""
    reasons = []
    if not container_memory_bytes:
        reasons.append("container memory limit not declared (--container-memory-bytes)")
    if cgroup_memory_max is None:
        reasons.append("cgroup memory.max not readable or unlimited; the container limit cannot be shown to apply")
    elif container_memory_bytes and not 0 <= container_memory_bytes - cgroup_memory_max < CGROUP_PAGE_SLACK_BYTES:
        reasons.append(f"cgroup memory.max {cgroup_memory_max} does not match the declared container limit {container_memory_bytes}")
    effective = effective_budget(budget_bytes, container_memory_bytes, cgroup_memory_max)
    if ceiling_bytes(effective) < STAGE2_PEAK_BYTES:
        reasons.append(f"ceiling {ceiling_bytes(effective)} under effective budget {effective} is below the Stage 2 peak {STAGE2_PEAK_BYTES}")
    return reasons


def v1_paging_reason(faults) -> str:
    return f"sustained paging: {faults} major faults"


def only_v1_paging_failed(record: dict, reasons: list) -> bool:
    """True when the single reason a rung failed is a valid major-fault count over the v1 limit. Missing or invalid
    paging evidence is a different reason and never matches."""
    faults = record.get("major_fault_delta") if isinstance(record, dict) else None
    return is_count(faults) and faults > MAJOR_FAULT_DELTA_LIMIT and reasons == [v1_paging_reason(faults)]


def checkpointing_config_problem(ceiling_metric, container_cap, paging_rule) -> str:
    """Why gradient checkpointing cannot be requested with this configuration ('' when it can): it is C plus one change."""
    if (ceiling_metric, container_cap) == ("anon_shmem", "budget") and paging_rule in ("v1", STALL_RULE):
        return ""
    return ("gradient checkpointing is configuration C plus one change: use it with ceiling metric anon_shmem, "
            "container cap budget and paging rule v1 or v2-stall")


def checkpointing_reason(record) -> str:
    """The failure reason when checkpointing was requested and the rung record does not show it active ('' when it does)."""
    seen = record.get("gradient_checkpointing")
    seen = seen if isinstance(seen, dict) else {}
    calls, expected = seen.get("calls"), seen.get("expected_calls")
    if seen.get("active") is True and is_count(calls) and is_count(expected) and calls == expected and expected > 0:
        return ""
    return f"gradient checkpointing requested but not shown active (layer calls {calls} of {expected})"


def judge_rung(record: dict, *, budget_bytes: int, host_before=None, host_after=None, host_min_seen=None,
               paging_rule="v1", paging_limit=None, container_memory_bytes=None, stall=None) -> dict:
    """Applies the stop rules to one rung's record. Returns {"status": "PASS"|"FAILURE", "reasons": [...]}.
    Missing evidence is a failure, never a pass. The record keys are those ladder_rung.py writes. `stall` is
    stall_from_trace's result and is read only under rule v2-stall."""
    reasons = []
    if not isinstance(record, dict) or not record:
        return {"status": "FAILURE", "reasons": ["no rung record was written"]}
    if record.get("completed") is not True:
        reasons.append(f"rung did not complete ({record.get('failure') or 'no reason recorded'})")
    if not is_count(record.get("oom_events")):
        reasons.append("OOM counter not recorded or not a valid count")
    elif record["oom_events"] > 0:
        reasons.append(f"memory.events oom/oom_kill count {record['oom_events']}")
    for key in ("losses", "grad_norms"):
        values = record.get(key)
        if not values:
            reasons.append(f"{key} missing")
        elif not all(isinstance(v, (int, float)) and math.isfinite(v) for v in values):
            reasons.append(f"nonfinite value in {key}")
    if record.get("adapter_saved") is not True:
        reasons.append("adapter save not confirmed")
    if record.get("adapter_reload_equal") is not True:
        reasons.append("adapter reload did not reproduce the saved tensors")
    # The ceiling is judged on the metric the rung ran under; records without one are the original configuration.
    metric = record.get("ceiling_metric") or "original"
    # The original metric is the larger of memory.current and RSS. Samples miss short excursions, so the kernel's own
    # high-water of memory.current (memory.peak) is part of it, and is required. It also applies when anon_shmem fell back to
    # the original figure. memory.peak is container-wide (parent and earlier rungs included); the ladder stops at the first
    # failure, so an excursion is charged to the first rung whose record shows it. anon plus shmem has no kernel high-water.
    original = metric == "original" or record.get("ceiling_metric_fallback_to_original") is True
    peak = record.get("ceiling_metric_peak_bytes")
    if peak is None and metric == "original":
        peak = record.get("memory_peak_bytes")
    if not is_count(peak):
        reasons.append("memory high-water not recorded or not a valid byte count")
        peak = None
    if original:
        kernel = record.get("kernel_memory_peak_bytes")
        if not is_count(kernel):
            reasons.append("kernel memory.peak not recorded; excursions between samples cannot be ruled out")
        else:
            peak = max(kernel, peak or 0)
    effective = effective_budget(budget_bytes, container_memory_bytes, record.get("cgroup_memory_max"))
    if peak is not None and peak > ceiling_bytes(effective):
        reasons.append(f"memory high-water {peak} ({metric}) above {int(CEILING_FRACTION * 100)} percent of the effective budget {effective}")
    if record.get("effective_budget_bytes") not in (None, effective):
        reasons.append(f"the rung ran under effective budget {record['effective_budget_bytes']}, the verdict uses {effective}")
    swap = record.get("swap_peak_bytes")
    if not is_count(swap) or record.get("swap_missing_samples") != 0:
        reasons.append("swap evidence missing or incomplete (swap_peak_bytes, swap_missing_samples)")
    if is_count(swap) and swap > 0:
        reasons.append(f"swap used ({swap} bytes); no swap-dependent qualification")
    phases = (record.get("paging") or {}).get("phases") or {}
    for name, entry in phases.items():
        if entry.get("reset"):
            reasons.append(f"paging evidence invalid: counter went backwards in the {name} phase ({', '.join(entry['reset'])})")
    if paging_rule == STALL_RULE:
        reasons += stall_reasons(record, stall)
    elif paging_rule == "v2":
        # v2 judges file-page refaults in the TRAINING phase only (cold reads while loading are not paging pressure). The
        # limit is explicit: nobody has ruled a number, so there is no default.
        if paging_limit is None:
            reasons.append("paging rule v2 needs an explicit --paging-max-train-refaults-per-s")
        elif not is_count(paging_limit):
            reasons.append(f"paging rule v2 limit {paging_limit} is not a finite number of zero or more")
        else:
            train = phases.get("train")
            if not train:
                reasons.append("paging evidence missing: no training-phase counters in the rung record")
            else:
                if train.get("invalid_samples") != 0 or train.get("reset") != []:
                    reasons.append("paging evidence incomplete: unreadable or reset counter samples in the training phase")
                if train.get("coverage_ok") is not True:
                    reasons.append("paging evidence incomplete: the samples do not cover the training phase (both boundaries, "
                                   f"two training samples spanning at least {PAGING_WINDOW_SECONDS} s, no gap longer than that)")
                rate = train.get("max_refault_file_per_s")
                if not is_count(rate):
                    reasons.append("paging evidence missing: no valid refault_file rate in the training phase")
                elif rate > paging_limit:
                    reasons.append(f"sustained paging (v2): {rate} file-page refaults per second in training, over {paging_limit}")
                anon = train.get("refault_anon_delta")
                if not is_count(anon):
                    reasons.append("paging evidence missing: no valid anonymous-page refault count in the training phase")
                elif anon > 0:
                    reasons.append(f"sustained paging (v2): {anon} anonymous-page refaults in training (swap-ins)")
    elif paging_rule != "v1":
        reasons.append(f"unknown paging rule {paging_rule}")
    else:
        faults = record.get("major_fault_delta")
        if not is_count(faults):
            reasons.append("paging evidence missing or invalid: major_fault_delta")
        elif faults > MAJOR_FAULT_DELTA_LIMIT:
            reasons.append(v1_paging_reason(faults))
    if record.get("wall_seconds") is not None and record["wall_seconds"] > RUNG_TIMEOUT_SECONDS:
        reasons.append(f"rung took {record['wall_seconds']:.0f}s, over {RUNG_TIMEOUT_SECONDS}s")
    seen = [v for v in (host_before, host_after, host_min_seen) if v is not None]
    if seen and min(seen) < HOST_STOP_BELOW_BYTES:
        reasons.append(f"Windows available fell to {min(seen)} bytes, below the {HOST_STOP_BELOW_BYTES} stop floor")
    return {"status": "FAILURE" if reasons else "PASS", "reasons": reasons}


def host_start_gate(host_available_bytes) -> list:
    if host_available_bytes is None:
        return ["Windows available memory not provided; the start gate cannot be shown to pass"]
    if host_available_bytes < HOST_START_MIN_BYTES:
        return [f"Windows available {host_available_bytes} bytes is below the {HOST_START_MIN_BYTES} start minimum"]
    return []


# ---------------------------------------------------------------- parent runner
def run_ladder(*, rungs, budget_bytes, out_dir: Path, model="pinned", steps=3, rung_timeout=RUNG_TIMEOUT_SECONDS,
               host_available_start=None, host_available_end_of_rung=None, host_log=None, ceiling_metric="original", container_cap="fixed", container_memory_bytes=None, paging_rule="v1", paging_limit=None, cgroup_memory_max=None, require_cgroup_evidence=False, swap_limit_reader=None,
               child_command=None, evidence_mode=False, gradient_checkpointing=False) -> dict:
    """Runs rungs in order in separate processes. `child_command(rung, rung_dir)` -> argv list (tests inject a stub).
    `host_available_end_of_rung(rung)` -> bytes or None, supplied by the operator's host reader.
    `host_log()` -> the Windows-available readings the launcher's sampler has written so far (see read_host_log). A rung is
    judged on the readings appended while it ran, plus the last one before it, chosen by their position in the file. No
    clock is used: the WSL wall clock is ahead of Windows and steps (seen: 65 s ahead; one sample 61 s early). With a
    `host_log`, no new reading during a rung, an unreadable one or a file that shrank is a failure, never a pass."""
    if evidence_mode and paging_rule != "v1":
        raise ValueError("evidence mode continues past a v1 paging failure only; it cannot be used with another paging rule")
    problem = checkpointing_config_problem(ceiling_metric, container_cap, paging_rule) if gradient_checkpointing else ""
    if problem:
        raise ValueError(problem)
    if paging_rule not in PAGING_RULES:
        raise ValueError(f"unknown paging rule {paging_rule}")
    stall_rule = paging_rule == STALL_RULE
    if stall_rule and paging_limit is not None:
        raise ValueError("paging rule v2-stall has a fixed limit; it takes no limit argument")
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    effective = effective_budget(budget_bytes, container_memory_bytes, cgroup_memory_max)
    summary = {"kind": "length_ladder", "model": model, "synthetic_only": True, "pinned_model": model == "pinned",
               "qualification_decision": NO_QUALIFICATION_DECISION,
               "budget_bytes": budget_bytes, "effective_budget_bytes": effective, "ceiling_bytes": ceiling_bytes(effective),
               "ceiling_policy": CEILING_POLICY, "cgroup_memory_max_bytes": cgroup_memory_max, "steps": steps,
               "configuration": {"ceiling_metric": ceiling_metric, "container_cap": container_cap,
                                 "paging_rule": paging_rule, "paging_max_train_refaults_per_s": paging_limit,
                                 "container_memory_bytes": container_memory_bytes,
                                 "label": CONFIG_LABELS[(ceiling_metric, container_cap)], "metric_label": CEILING_METRICS[ceiling_metric]},
               "rungs": [], "stopped_at": None, "host_window": HOST_WINDOW if host_log else None, "host_start_gate": host_start_gate(host_available_start),
               "host_available_start": host_available_start}
    continued = []
    if gradient_checkpointing:
        summary["configuration"].update(label=CHECKPOINTING_LABEL, gradient_checkpointing=True)
    if stall_rule:
        summary["configuration"].update(label=f"{summary['configuration']['label']}; {STALL_LABEL}",
                                        paging_max_train_stall_percent={resource: 1 for resource in PRESSURE_RESOURCES})
    if evidence_mode:
        summary["evidence_mode"] = {"enabled": True, "notice": EVIDENCE_MODE_ON, "continued_rungs": continued}
    if require_cgroup_evidence:
        summary["host_start_gate"] += cap_gate(budget_bytes, container_memory_bytes, cgroup_memory_max)
    if model != "pinned":
        summary["note"] = "synthetic tiny model: mechanics only, never host qualification"
    container_swap_limit = (swap_limit_reader or read_swap_limit)()   # once, before any rung is started
    summary["container_swap_limit_at_start"] = container_swap_limit
    stopped = bool(summary["host_start_gate"])
    if stopped:
        summary["stopped_at"] = "start gate"
    for rung in rungs:
        entry = {"rung": rung}
        if stopped:
            entry.update(status="NOT_RUN", reasons=["an earlier gate or rung failed; no longer rung is attempted"])
            summary["rungs"].append(entry)
            continue
        rung_dir = out_dir / f"rung-{rung}"
        rung_dir.mkdir(parents=True, exist_ok=True)
        argv = (child_command or (lambda r, d: default_child_command(r, d, model, steps, budget_bytes, ceiling_metric, effective,
                                                                    *((True,) if gradient_checkpointing else ()),
                                                                    **({"pressure_trace": True} if stall_rule else {}))))(rung, rung_dir)
        started = time.monotonic()
        host_rows_before = len(host_log()) if host_log else 0
        reasons = []
        try:
            proc = subprocess.run(argv, cwd=str(HERE), timeout=rung_timeout, capture_output=True, text=True)
            entry["returncode"] = proc.returncode
            (rung_dir / "child.log").write_text((proc.stdout or "") + "\n--- stderr ---\n" + (proc.stderr or ""), encoding="utf-8")
            if proc.returncode in (-9, 137):
                reasons.append("child killed (SIGKILL; treated as OOM)")
            elif proc.returncode != 0:
                reasons.append(f"child exited {proc.returncode}")
        except subprocess.TimeoutExpired:
            reasons.append(f"rung exceeded {rung_timeout}s and was killed")
        wall = time.monotonic() - started
        record = {}
        record_path = rung_dir / "rung.json"
        if record_path.exists():
            try:
                record = json.loads(record_path.read_text(encoding="utf-8"))
            except ValueError:
                reasons.append("rung.json is not valid JSON")
        record.setdefault("wall_seconds", wall)
        host_after = host_available_end_of_rung(rung) if host_available_end_of_rung else None
        host_min, host_problems = host_window(host_rows_before, host_log()) if host_log else (None, [])
        stall = stall_from_trace(rung_dir / "pressure-trace.csv") if stall_rule else None
        verdict = judge_rung(record, budget_bytes=budget_bytes, host_after=host_after, host_min_seen=host_min,
                             paging_rule=paging_rule, paging_limit=paging_limit, stall=stall,
                             container_memory_bytes=effective_budget(container_memory_bytes, cgroup_memory_max) or None)
        if require_cgroup_evidence and record.get("cgroup_memory_max") is None:
            verdict["reasons"].append("the rung record has no cgroup memory.max reading")
        if gradient_checkpointing and checkpointing_reason(record):
            verdict["reasons"].append(checkpointing_reason(record))
        verdict["reasons"] += host_problems
        verdict["reasons"] = reasons + verdict["reasons"]
        if verdict["reasons"]:
            verdict["status"] = "FAILURE"
        entry.update(status=verdict["status"], reasons=verdict["reasons"], host_available_after=host_after, host_available_min_during=host_min,
                     actual_token_lengths=record.get("actual_token_lengths"), memory_peak_bytes=record.get("memory_peak_bytes"),
                     wall_seconds=round(record.get("wall_seconds", wall), 1),
                     memory_trace=summarize_trace(rung_dir / "memory-trace.csv"),
                     paging=record.get("paging") or paging_from_trace(rung_dir / "memory-trace.csv"),
                     pressure=record.get("pressure"),   # recorded after the verdict above is already decided
                     swap_limit=swap_limit_boundary(container_swap_limit, record))
        if stall_rule:
            entry["paging_stall"] = stall
        if gradient_checkpointing:
            entry["gradient_checkpointing"] = record.get("gradient_checkpointing")
        if continued:
            # a later rung runs on a warm page cache after an earlier failure: its result is not comparable to a first rung
            entry["after_continued_failure"] = True
        summary["rungs"].append(entry)
        if verdict["status"] != "PASS":
            if evidence_mode and only_v1_paging_failed(record, verdict["reasons"]):
                entry["continued_in_evidence_mode"] = True
                continued.append(rung)
                summary["evidence_mode"]["notice"] = EVIDENCE_MODE_CONTINUED
                print(f"rung {rung}: FAILURE (v1 paging only). {EVIDENCE_MODE_CONTINUED}", flush=True)
            else:
                summary["stopped_at"] = rung
                stopped = True
    summary["complete"] = all(r["status"] == "PASS" for r in summary["rungs"])
    (out_dir / "summary.json").write_text(json.dumps(summary, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return summary


def read_host_log(csv_path) -> list:
    """The sampler file's readings in order: one entry per complete `epoch_seconds,windows_available_bytes` line after the
    header, the bytes as an int or None for a line that cannot be read. A last line still being written is left out. Empty
    when there is no file."""
    try:
        text = Path(csv_path).read_text(encoding="utf-8-sig", errors="replace")
    except OSError:
        return []
    lines = text.split("\n")[:-1]   # what follows the last newline is unfinished (or empty)
    if lines and lines[0].startswith("epoch"):
        lines = lines[1:]
    readings = []
    for line in lines:
        parts = line.strip().split(",")
        complete = len(parts) == 2 and all(part.isascii() and part.isdigit() for part in parts)
        readings.append(int(parts[1]) if complete else None)
    return readings


def host_window(rows_before: int, readings: list):
    """(lowest reading, problems) for a rung that began when the file held `rows_before` readings."""
    if len(readings) < rows_before:
        return None, ["host reading file shrank during the rung"]
    window = readings[max(rows_before - 1, 0):]
    values = [v for v in window if v is not None]
    problems = []
    if all(v is None for v in readings[rows_before:]):
        problems.append("no Windows-available reading was taken during the rung")
    if len(values) < len(window):
        problems.append("unreadable Windows-available reading during the rung")
    return (min(values) if values else None), problems


def default_child_command(rung, rung_dir, model="pinned", steps=3, budget_bytes=0, ceiling_metric="original",
                          effective_budget_bytes=0, gradient_checkpointing=False, pressure_trace=False):
    return [sys.executable, str(HERE / "ladder_rung.py"), "--rung", str(rung), "--out", str(rung_dir),
            "--model", model, "--steps", str(steps), "--budget-bytes", str(budget_bytes),
            "--effective-budget-bytes", str(effective_budget_bytes or budget_bytes), "--ceiling-metric", ceiling_metric] + (
                ["--gradient-checkpointing"] if gradient_checkpointing else []) + (["--pressure-trace"] if pressure_trace else [])


def paging_limit_arg(text):
    value = float(text)
    if not is_count(value):
        raise argparse.ArgumentTypeError(f"must be a finite number of zero or more, not {text}")
    return value


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("plan", "run"):
        p = sub.add_parser(name)
        p.add_argument("--budget-bytes", type=int, required=True, help="fixed pre-run usable training budget, bytes")
        p.add_argument("--rungs", default=",".join(str(r) for r in DEFAULT_RUNGS))
        p.add_argument("--paging-rule", choices=PAGING_RULES, default="v1",
                       help="v1 = whole-rung process major faults (as run 3); v2 = training-phase file-page refaults per second; "
                            "v2-stall = training-phase PSI some at most 1 percent, memory and IO separately (fixed limit)")
        p.add_argument("--paging-max-train-refaults-per-s", type=paging_limit_arg, default=None,
                       help="the limit for paging rule v2; there is no default because none has been ruled")
        p.add_argument("--container-cap", choices=CONTAINER_CAPS, default="fixed",
                       help="how the container memory limit was set (the launcher sets it); budget = from the fixed budget")
        p.add_argument("--container-memory-bytes", type=int, default=None, help="the container memory limit actually used, bytes; lowers the ceiling when below the budget")
        p.add_argument("--ceiling-metric", choices=sorted(CEILING_METRICS), default="original",
                       help="what the 90 percent ceiling is measured on; anon_shmem is a new labelled configuration")
    run = sub.choices["run"]
    run.add_argument("--out", type=Path, required=True)
    run.add_argument("--model", choices=("pinned", "synthetic"), default="pinned")
    run.add_argument("--steps", type=int, default=3)
    run.add_argument("--evidence-mode", action="store_true",
                     help="continue past a rung whose only failure is the v1 paging rule (it stays FAILURE); not a qualification")
    run.add_argument("--gradient-checkpointing", action="store_true",
                     help="configuration C-gc: the rung trains with gradient checkpointing; requested but inactive is FAILURE")
    run.add_argument("--rung-timeout", type=int, default=RUNG_TIMEOUT_SECONDS)
    run.add_argument("--host-available-start", type=int, default=None, help="Windows available bytes, measured just before")
    run.add_argument("--host-csv", type=Path, default=None,
                     help="sampler file of `epoch_seconds,windows_available_bytes` lines; each rung is judged on the lines added while it ran")
    run.add_argument("--host-available-file", type=Path, default=None,
                     help="file the operator appends Windows available bytes to after each rung (one integer per line)")
    args = parser.parse_args(argv)
    if args.command == "run" and args.paging_rule == "v2" and args.paging_max_train_refaults_per_s is None:
        parser.error("--paging-rule v2 needs --paging-max-train-refaults-per-s (no limit has been ruled, so there is no default)")
    if args.command == "run" and args.paging_rule == STALL_RULE and args.paging_max_train_refaults_per_s is not None:
        parser.error("--paging-rule v2-stall has a fixed limit; --paging-max-train-refaults-per-s does not apply to it")
    if args.command == "run" and args.evidence_mode and args.paging_rule != "v1":
        parser.error("--evidence-mode continues past a v1 paging failure only; use it with --paging-rule v1")
    if args.command == "run" and args.gradient_checkpointing:
        problem = checkpointing_config_problem(args.ceiling_metric, args.container_cap, args.paging_rule)
        if problem:
            parser.error(problem)
    rungs = [int(r) for r in args.rungs.split(",")]
    if args.command == "plan":
        effective = effective_budget(args.budget_bytes, args.container_memory_bytes)
        print(json.dumps({"rungs": rungs, "budget_bytes": args.budget_bytes, "effective_budget_bytes": effective,
                          "ceiling_bytes": ceiling_bytes(effective),
                          "host_start_min_bytes": HOST_START_MIN_BYTES, "host_stop_below_bytes": HOST_STOP_BELOW_BYTES,
                          "rung_timeout_seconds": RUNG_TIMEOUT_SECONDS}, indent=2))
        return 0

    def host_reader(rung):
        if not args.host_available_file or not args.host_available_file.exists():
            return None
        lines = [l.strip() for l in args.host_available_file.read_text().splitlines() if l.strip()]
        return int(lines[-1]) if lines else None

    summary = run_ladder(
        rungs=rungs, budget_bytes=args.budget_bytes, out_dir=args.out, model=args.model, steps=args.steps,
        rung_timeout=args.rung_timeout, host_available_start=args.host_available_start,
        host_available_end_of_rung=host_reader,
        host_log=(lambda: read_host_log(args.host_csv)) if args.host_csv else None, ceiling_metric=args.ceiling_metric,
        container_cap=args.container_cap, container_memory_bytes=args.container_memory_bytes,
        paging_rule=args.paging_rule, paging_limit=args.paging_max_train_refaults_per_s,
        cgroup_memory_max=read_cgroup_max(), require_cgroup_evidence=args.model == "pinned", evidence_mode=args.evidence_mode,
        gradient_checkpointing=args.gradient_checkpointing)
    shown = ("model", "pinned_model", "qualification_decision", "configuration", "stopped_at", "complete", "evidence_mode")
    print(json.dumps({k: summary[k] for k in shown if k in summary}, indent=2))
    return 0 if summary["complete"] else 1


if __name__ == "__main__":
    sys.exit(main())
