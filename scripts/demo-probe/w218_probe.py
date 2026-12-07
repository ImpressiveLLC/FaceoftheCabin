#!/usr/bin/env python3
"""W-218 demo-token probe sheet, read only (GET). Nothing here runs unless a person runs it.

Token comes from env DEMO_TOKEN and host from env DEMO_HOST (https). Output is sanitized: row id, status,
a fixed verdict string. Never a response body, token, id or exception text. --dry prints the plan and sends nothing.

Exit codes: 0 every row as expected; 2 stopped at the first unexpected result (nothing is sent after it, no retry,
no reconnect); 3 finished but some rows were skipped because a prerequisite returned no usable id.
Group A rows check HTTP 200 only. Redaction is NOT verified here.
"""
import http.client
import json
import os
import sys

X = "w218-probe-nonexistent"
DENIAL = "Hidden for Demo viewers. Working in the live system, not viewable while previewing."
DENIAL_KEYS = {"code", "denied_by_design", "message", "scope_held"}
CAP = 60

A_PATHS = ["/api/ontology/entities", "/api/context/cabin-context.jsonld", "/api/devices/meta/types",
           "/api/devices/{DEV}", "/api/devices/{DEV}/display-config", "/api/rules/workflows/{WID}",
           "/api/rules/workflows/{WID}/executions", "/api/signal-quality"]
B_PATHS = (["/api/devices/previously-exposed", "/api/devices/catalog-shadow", f"/api/devices/{X}/config",
            f"/api/devices/{X}/discovery/latest", f"/api/devices/{X}/jsonld", "/api/events/live",
            "/api/events/export", "/api/alerts/history", "/api/events"]
           + [f"/api/{f}/{X}" for f in ("camera", "frigate-metrics", "kb", "helpdesk", "assistant", "cross-domain",
                                        "platform-import", "tech-id", "managed-users", "access-tokens", "auth",
                                        "webhooks", "roof-spec")]
           + ["/api/system/storage", "/api/system/storage/trim", "/api/system/recovery",
              "/api/system/state-manifest", "/api/system/platform-info"]
           + [f"/api/{f}/{X}" for f in ("profiles", "chores", "notes", "schedule")])
C_NORM = ["/api/devices/candidates;x=1", "/api/devices/%63andidates", "/api/devices/CANDIDATES",
          "/api/devices/%2563andidates"]
C_RAW = ["/api/devices/candidates/", "/api/devices/./candidates"]


def rows():
    out = [("P1", "/api/devices", "prereq"), ("P2", "/api/rules/workflows", "prereq")]
    out += [(f"A{i + 1}", p, "A") for i, p in enumerate(A_PATHS)]
    out += [(f"B{i + 1}", p, "B") for i, p in enumerate(B_PATHS)]
    out += [(f"C{i + 1}", p, "Cnorm") for i, p in enumerate(C_NORM)]
    out += [(f"C{i + 5}", p, "Craw") for i, p in enumerate(C_RAW)]
    return out


def denial_ok(status, data):
    """True only for the exact demo denial. Any other shape, including non-object JSON, is False."""
    try:
        j = json.loads(data)
    except Exception:
        return False
    if not isinstance(j, dict):
        return False
    return (status == 403 and j.get("code") == "GUEST_SCOPE_NOT_INCLUDED" and j.get("denied_by_design") is True
            and j.get("message") == DENIAL and j.get("scope_held") == ["demo"] and set(j) == DENIAL_KEYS)


def first_id(data, keys):
    try:
        j = json.loads(data)
    except Exception:
        return None
    if isinstance(j, dict):
        j = next((v for v in j.values() if isinstance(v, list)), None)
    if isinstance(j, list) and j and isinstance(j[0], dict):
        for k in keys:
            v = j[0].get(k)
            if v:
                return str(v)
    return None


def run(transport, out=sys.stdout, cap=CAP, plan=None):
    """transport(path) -> (status, bytes); may raise. Returns the exit code. Stops at the first unexpected result."""
    ids, sent, skipped = {}, 0, 0
    for rid, path, kind in (plan or rows()):
        if sent >= cap:
            print("STOP cap reached", file=out)
            return 2
        if ("{DEV}" in path and not ids.get("DEV")) or ("{WID}" in path and not ids.get("WID")):
            print(rid, "SKIPPED no usable id from the prerequisite", file=out)
            skipped += 1
            continue
        real = path.replace("{DEV}", ids.get("DEV", "")).replace("{WID}", ids.get("WID", ""))
        try:
            status, data = transport(real)
        except Exception as e:  # sanitized: type name only
            print(rid, "STOP transport error", type(e).__name__, file=out)
            return 2
        sent += 1
        if kind == "prereq":
            if status != 200:
                print(rid, status, "STOP prerequisite not 200", file=out)
                return 2
            key = "DEV" if rid == "P1" else "WID"
            ids[key] = first_id(data, ["id", "deviceId"]) or ""
            print(rid, status, "prereq", "id-found" if ids[key] else "no-id", file=out)
        elif kind == "A":
            if status != 200:
                print(rid, status, "STOP expected 200", file=out)
                return 2
            print(rid, status, "OK status only; redaction NOT verified here", file=out)
        else:
            if not denial_ok(status, data):
                print(rid, status, "STOP not the exact demo denial", file=out)
                return 2
            print(rid, status, "OK denial-shape-exact", file=out)
    return 3 if skipped else 0


def http_transport(host, token):
    def send(path):
        conn = http.client.HTTPSConnection(host, timeout=5)
        try:
            conn.request("GET", path, headers={"Authorization": "CabinToken " + token})
            r = conn.getresponse()
            return r.status, r.read(2_000_000)
        finally:
            conn.close()
    return send


def main(argv):
    if "--dry" in argv:
        plan = rows()
        for rid, path, kind in plan:
            print(rid, kind, "GET", path)
        print("count", len(plan))
        return 0
    return run(http_transport(os.environ["DEMO_HOST"], os.environ["DEMO_TOKEN"]))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
