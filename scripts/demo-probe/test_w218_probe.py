"""Offline tests for w218_probe.py. A fake transport stands in for the network: no host traffic, no token."""
import io
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import w218_probe as p  # noqa: E402

TOKEN = "SECRET-DEMO-TOKEN-VALUE"
GOOD_DENIAL = json.dumps({"code": "GUEST_SCOPE_NOT_INCLUDED", "denied_by_design": True, "message": p.DENIAL,
                          "scope_held": ["demo"]}).encode()


class Fake:
    """Records every path sent. `override` maps a path to a (status, body) or an exception to raise."""

    def __init__(self, override=None):
        self.calls, self.override = [], override or {}

    def __call__(self, path):
        self.calls.append(path)
        if path in self.override:
            r = self.override[path]
            if isinstance(r, Exception):
                raise r
            return r
        if path == "/api/devices":
            return 200, json.dumps([{"id": "dev-1"}]).encode()
        if path == "/api/rules/workflows":
            return 200, json.dumps([{"id": "wf-1"}]).encode()
        if path.startswith(("/api/ontology", "/api/context", "/api/devices/meta", "/api/devices/dev-1",
                            "/api/rules/workflows/wf-1", "/api/signal-quality")):
            return 200, b"{}"
        return 403, GOOD_DENIAL


def run(fake, **kw):
    out = io.StringIO()
    code = p.run(fake, out=out, **kw)
    return code, out.getvalue()


class ProbeTests(unittest.TestCase):
    def test_plan_is_47_requests(self):
        self.assertEqual(len(p.rows()), 47)

    def test_all_expected_passes_and_sends_47(self):
        f = Fake()
        code, text = run(f)
        self.assertEqual(code, 0)
        self.assertEqual(len(f.calls), 47)
        self.assertNotIn("STOP", text)

    def test_timeout_stops_before_next_request(self):
        f = Fake({"/api/devices/catalog-shadow": TimeoutError("x")})
        code, text = run(f)
        self.assertEqual(code, 2)
        self.assertEqual(f.calls[-1], "/api/devices/catalog-shadow")
        self.assertIn("transport error TimeoutError", text)

    def test_malformed_json_denial_stops(self):
        f = Fake({"/api/devices/previously-exposed": (403, b"<html>not json")})
        code, _ = run(f)
        self.assertEqual(code, 2)
        self.assertEqual(f.calls[-1], "/api/devices/previously-exposed")

    def test_non_object_json_denial_stops_without_traceback(self):
        for body in (b"[]", b"null", b'"x"', b"5", b"true"):
            f = Fake({"/api/devices/previously-exposed": (403, body)})
            code, text = run(f)
            self.assertEqual(code, 2, body)
            self.assertNotIn("Traceback", text)
            self.assertEqual(f.calls[-1], "/api/devices/previously-exposed")

    def test_wrong_denial_body_stops(self):
        bad = [
            {"code": "SOMETHING_ELSE", "denied_by_design": True, "message": p.DENIAL, "scope_held": ["demo"]},
            {"code": "GUEST_SCOPE_NOT_INCLUDED", "denied_by_design": True, "message": p.DENIAL, "scope_held": ["demo"],
             "extra": 1},
            {"code": "GUEST_SCOPE_NOT_INCLUDED", "denied_by_design": False, "message": p.DENIAL, "scope_held": ["demo"]},
            {"code": "GUEST_SCOPE_NOT_INCLUDED", "denied_by_design": True, "message": "other", "scope_held": ["demo"]},
        ]
        for body in bad:
            f = Fake({"/api/devices/catalog-shadow": (403, json.dumps(body).encode())})
            code, _ = run(f)
            self.assertEqual(code, 2, body)
            self.assertEqual(f.calls[-1], "/api/devices/catalog-shadow")

    def test_denial_with_wrong_status_stops(self):
        f = Fake({"/api/devices/catalog-shadow": (200, GOOD_DENIAL)})
        self.assertEqual(run(f)[0], 2)

    def test_a_row_non_200_stops(self):
        f = Fake({"/api/signal-quality": (403, GOOD_DENIAL)})
        code, _ = run(f)
        self.assertEqual(code, 2)
        self.assertEqual(f.calls[-1], "/api/signal-quality")

    def test_prerequisite_non_200_stops_before_any_a_row(self):
        f = Fake({"/api/devices": (500, b"")})
        code, _ = run(f)
        self.assertEqual(code, 2)
        self.assertEqual(f.calls, ["/api/devices"])

    def test_missing_id_skips_explicitly_and_continues(self):
        f = Fake({"/api/devices": (200, b"[]")})
        code, text = run(f)
        self.assertEqual(code, 3)
        self.assertEqual(text.count("SKIPPED"), 2)  # A4 and A5 need the device id
        self.assertEqual(len(f.calls), 45)

    def test_normalised_only_rows_use_exact_spellings(self):
        f = Fake()
        run(f)
        for spelling in ("/api/devices/candidates;x=1", "/api/devices/%63andidates", "/api/devices/CANDIDATES",
                         "/api/devices/%2563andidates", "/api/devices/candidates/", "/api/devices/./candidates"):
            self.assertIn(spelling, f.calls)

    def test_cap_stops(self):
        f = Fake()
        code, text = run(f, cap=10)
        self.assertEqual(code, 2)
        self.assertEqual(len(f.calls), 10)
        self.assertIn("cap reached", text)

    def test_output_never_carries_token_or_body(self):
        f = Fake({"/api/devices/catalog-shadow": (403, TOKEN.encode())})
        code, text = run(f)
        self.assertEqual(code, 2)
        self.assertNotIn(TOKEN, text)
        self.assertNotIn("Hidden for Demo", text)

    def test_dry_run_sends_nothing(self):
        buf = io.StringIO()
        old, sys.stdout = sys.stdout, buf
        try:
            self.assertEqual(p.main(["--dry"]), 0)
        finally:
            sys.stdout = old
        self.assertIn("count 47", buf.getvalue())


if __name__ == "__main__":
    unittest.main()
