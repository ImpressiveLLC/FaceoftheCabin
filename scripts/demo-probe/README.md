# W-218 demo-token probe (read only, nothing runs automatically)

Purpose: evidence that a demo-token caller is refused on denied routes however the path is spelled. Backlog W-218; board 656.

Nothing in this folder talks to any host unless a person runs `w218_probe.py` with their own token. Running it live needs the owner's explicit go on the board; tests and the harness need none.

| File | What it is |
|---|---|
| `w218_probe.py` | 47 GET requests (2 prerequisite, 8 A, 31 B, 6 C). Stops nonzero at the first unexpected result, no retry, no reconnect. Prints only row id, status, fixed verdict. Group A checks HTTP 200 only; redaction is NOT verified. `--dry` prints the plan. |
| `test_w218_probe.py` | 14 offline tests with a fake transport: timeout, malformed and non-object JSON, wrong denial body, non-200 prerequisite or A row all stop before the next request; valid run sends 47; missing id skips explicitly (exit 3); no token or body in output. Run: `python -m unittest scripts/demo-probe/test_w218_probe.py` from the repo root, or `python -m unittest test_w218_probe` in this folder. |
| `harness/run_harness.py` | Compiles the REAL `DemoAccessPolicy.java` with the REAL `normalisedPath` text extracted from `GoogleAuthInterceptor.java` (no hand copy) and classifies every probe row and the 26 historical route strings. Needs a JDK and the spring-core/spring-jcl 6.1.14 jars. |
| `harness/PINS.txt` | git blob hashes of the two pinned sources and the Spring version. The harness exits 1 if either source changed: re-review before trusting `results.txt`. |
| `harness/results.txt` | Output at the pinned sources: 73 table entries, 9 shadowed literals, 64 reachable, a row-to-first-match ledger, and the raw-versus-normalised decision per probe row. |

Exit codes of the probe: 0 all as expected; 2 stopped at the first unexpected result; 3 finished with skipped rows.

Limits: leaf coverage differs from pattern coverage (each wildcard row probes one leaf). Historical rows assume the policy at traffic time equals today's, except platform-info (ALLOW then, DENY since #709). No writes are probed: the storage trim route accepts POST, so no write probe is proven non-actuating independent of the filter under test.
