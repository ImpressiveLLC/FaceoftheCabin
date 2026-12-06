#!/usr/bin/env python3
"""Offline classification harness for the W-218 probe sheet. No network, no token, no host.

It pins the real sources by git blob hash, extracts the REAL normalisedPath method text from
GoogleAuthInterceptor.java (no hand copy), compiles the real DemoAccessPolicy.java with it, and prints, for every
probe row: first-match table index, raw class, normalised path, normalised class and the filter decision. It also
reports which table entries can never be the first match (shadowed by an earlier wildcard).

Usage (from the repo root):  python scripts/demo-probe/harness/run_harness.py [--update-pins]
Needs a JDK (javac, java) and spring-core and spring-jcl jars (env SPRING_CORE_JAR, SPRING_JCL_JAR, or the local
Maven repository for the version in backend/pom.xml). Exit 1 if a pinned source changed: re-review before trusting
the checked-in results.
"""
import hashlib
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
BACKEND = ROOT / "cabin-orchestration-platform/backend/src/main/java/com/cabin/orchestrator/security"
POLICY = BACKEND / "demo/DemoAccessPolicy.java"
INTERCEPTOR = BACKEND / "GoogleAuthInterceptor.java"
PINS = Path(__file__).with_name("PINS.txt")
SPRING_VERSION = "6.1.14"  # Spring Boot 3.3.5 (backend/pom.xml spring.boot.version)

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import w218_probe as probe  # noqa: E402


# The 26 route strings recorded in the live demo-token access table (board 656 comment 7454351795), for the
# row-to-first-match ledger. platform-info was classified ALLOW when that traffic ran (before #709).
HISTORICAL = ["/api/dashboard/config", "/api/devices/display-config", "/api/devices/meta/lifecycle",
              "/api/devices/monitoring-preferences", "/api/locations", "/api/rules/vocabulary/actions",
              "/api/rules/vocabulary/triggers", "/api/system/health", "/api/weather/outdoor-history",
              "/api/system/platform-info", "/api/alerts/acknowledgments", "/api/alerts/active", "/api/alerts/rules",
              "/api/devices", "/api/devices/checkin-details", "/api/devices/checkin-status",
              "/api/devices/reporting-relationships", "/api/events/reported-fields", "/api/events/telemetry-history",
              "/api/rules/executions/recent", "/api/rules/workflows", "/api/devices/candidates",
              "/api/events/status-checks", "/api/opportunities", "/api/presence", "/api/security"]


def blob_sha(path):
    data = path.read_bytes().replace(b"
", b"
")  # line endings differ by checkout; git stores LF
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def extract_method(src, signature):
    start = src.index(signature)
    open_brace = src.index("{", start)
    depth, i = 0, open_brace
    while True:
        c = src[i]
        depth += c == "{"
        depth -= c == "}"
        i += 1
        if depth == 0:
            return src[start:i]


JAVA = """import com.cabin.orchestrator.security.demo.DemoAccessPolicy;
import org.springframework.util.AntPathMatcher;
import java.lang.reflect.Field;
import java.util.*;

public class Gen {
    // BEGIN real method text from GoogleAuthInterceptor.java
    %(method)s
    // END real method text

    @SuppressWarnings("unchecked")
    public static void main(String[] a) throws Exception {
        Field f = DemoAccessPolicy.class.getDeclaredField("TABLE");
        f.setAccessible(true);
        Map<String, DemoAccessPolicy.RouteClass> table = (Map<String, DemoAccessPolicy.RouteClass>) f.get(null);
        List<String> keys = new ArrayList<>(table.keySet());
        AntPathMatcher m = new AntPathMatcher();
        System.out.println("TABLE size=" + keys.size());
        int shadowed = 0;
        for (int i = 0; i < keys.size(); i++) {
            String k = keys.get(i);
            if (k.endsWith("/**")) continue;
            String lit = k.replaceAll("[{][^}]+[}]", "x1");
            int first = -1;
            for (int j = 0; j < keys.size(); j++) if (m.match(keys.get(j), lit)) { first = j; break; }
            if (first != i) { shadowed++; System.out.println("SHADOWED entry#" + i + " " + k + " first match is #" + first + " " + keys.get(first)); }
        }
        System.out.println("shadowed literals=" + shadowed + " reachable=" + (keys.size() - shadowed));
        System.out.println("ROW | path | firstMatchIdx | pattern | rawClass | normalised | normClass | filterDecision");
        try (Scanner sc = new Scanner(new java.io.File(a[0]))) {
            while (sc.hasNextLine()) {
                String l = sc.nextLine().trim();
                if (l.isEmpty()) continue;
                String[] parts = l.split("\\t");
                String id = parts[0], p = parts[1];
                int fi = -1;
                for (int j = 0; j < keys.size(); j++) if (m.match(keys.get(j), p)) { fi = j; break; }
                DemoAccessPolicy.RouteClass raw = DemoAccessPolicy.classify(p);
                String norm = normalisedPath(p, "");
                DemoAccessPolicy.RouteClass nc = norm == null ? null : DemoAccessPolicy.classify(norm);
                boolean deny = raw == DemoAccessPolicy.RouteClass.DENY || norm == null || nc == DemoAccessPolicy.RouteClass.DENY;
                String why = raw == DemoAccessPolicy.RouteClass.DENY ? "DENY-by-raw" : (deny ? "DENY-by-normalised-only" : "PASS-to-handler");
                System.out.println(id + " | " + p + " | " + fi + " | " + (fi < 0 ? "(fallthrough)" : keys.get(fi)) + " | " + raw + " | " + norm + " | " + nc + " | " + why);
            }
        }
    }
}
"""


def jar(env, group, name):
    if os.environ.get(env):
        return os.environ[env]
    return str(Path.home() / f".m2/repository/org/springframework/{group}/{SPRING_VERSION}/{group}-{SPRING_VERSION}.jar")


def main(argv):
    pins_now = f"DemoAccessPolicy.java {blob_sha(POLICY)}\nGoogleAuthInterceptor.java {blob_sha(INTERCEPTOR)}\nspring {SPRING_VERSION}\n"
    if "--update-pins" in argv:
        PINS.write_text(pins_now)
    elif PINS.read_text() != pins_now:
        print("PINNED SOURCE CHANGED; re-review before trusting the checked-in results.\nnow:\n" + pins_now)
        return 1
    method = extract_method(INTERCEPTOR.read_text(encoding="utf-8"), "public static String normalisedPath(")
    rows = [(rid, path.replace("{DEV}", "devid").replace("{WID}", "wid")) for rid, path, kind in probe.rows()
            if kind != "prereq"]
    rows = [(f"H{i + 1}", path) for i, path in enumerate(HISTORICAL)] + rows
    cp = os.pathsep.join([jar("SPRING_CORE_JAR", "spring-core", ""), jar("SPRING_JCL_JAR", "spring-jcl", "")])
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        (tmp / "Gen.java").write_text(JAVA % {"method": method}, encoding="utf-8")
        (tmp / "rows.tsv").write_text("".join(f"{r}\t{p}\n" for r, p in rows), encoding="utf-8")
        out = tmp / "out"
        out.mkdir()
        subprocess.run(["javac", "-cp", cp, "-d", str(out), str(POLICY), str(tmp / "Gen.java")], check=True)
        res = subprocess.run(["java", "-cp", os.pathsep.join([str(out), cp]), "Gen", str(tmp / "rows.tsv")],
                             check=True, capture_output=True, text=True)
    sys.stdout.write("PINS\n" + pins_now + res.stdout)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
