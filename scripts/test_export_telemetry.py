"""Offline tests for export_telemetry.py against a throwaway local HTTP server (no real backend, no real data)."""
import contextlib
import gzip
import hashlib
import http.server
import io
import json
import os
import tempfile
import threading
import unittest
from email.message import Message
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse

import export_telemetry as ex

GOOD_TOKEN = "test-token-not-real"


def gz_lines(n):
    return gzip.compress(b"".join(b'{"eventId":"e%d"}\n' % i for i in range(n)))


class Handler(http.server.BaseHTTPRequestHandler):
    log = []
    truncate_first = set()  # months whose first request is cut off mid-body
    seen = {}

    def log_message(self, *a):
        pass

    def do_GET(self):
        url = urlparse(self.path)
        q = parse_qs(url.query)
        Handler.log.append((self.headers.get("Authorization"), q))
        if self.headers.get("Authorization") != "CabinSession " + GOOD_TOKEN:
            self.send_response(401)
            self.end_headers()
            return
        month = q["from"][0][:7]
        body = gz_lines(3)
        Handler.seen[month] = Handler.seen.get(month, 0) + 1
        self.send_response(200)
        self.send_header("Content-Type", "application/gzip")
        if month in Handler.truncate_first and Handler.seen[month] == 1:
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body[: len(body) // 2])  # promise more than is sent: the client sees a short read
            self.wfile.flush()
            self.close_connection = True
            return
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class ExportTelemetryTest(unittest.TestCase):
    def setUp(self):
        Handler.log, Handler.truncate_first, Handler.seen = [], set(), {}
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = "http://127.0.0.1:%d" % self.server.server_port
        self.tmp = tempfile.TemporaryDirectory()
        os.environ["CABIN_SESSION_TOKEN"] = GOOD_TOKEN

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def run_export(self, *extra):
        return ex.main(["--base-url", self.base, "--out-dir", self.tmp.name, "--from", "2026-08-15", "--to", "2026-10-02",
                        "--retries", "2"] + list(extra))

    def test_month_chunks_cover_the_range_exactly_once(self):
        chunks = ex.month_chunks(ex.parse_day("2026-08-15"), ex.parse_day("2026-10-02"))
        self.assertEqual([c[0] for c in chunks], ["2026-08", "2026-09", "2026-10"])
        self.assertEqual(chunks[0][1].isoformat(), "2026-08-15T00:00:00+00:00")
        self.assertEqual(chunks[0][2], chunks[1][1])  # no gap, no overlap
        self.assertEqual(chunks[2][2].isoformat(), "2026-10-02T00:00:00+00:00")

    def test_downloads_one_file_per_month_with_a_manifest_and_sends_the_token_in_the_header_only(self):
        self.assertEqual(self.run_export(), 0)
        files = sorted(f for f in os.listdir(self.tmp.name) if f.startswith("telemetry-"))
        self.assertEqual(files, ["telemetry-2026-08.jsonl.gz", "telemetry-2026-09.jsonl.gz", "telemetry-2026-10.jsonl.gz"])
        manifest = open(os.path.join(self.tmp.name, "manifest.tsv")).read().splitlines()
        self.assertEqual(len(manifest), 4)
        month, rows, size, sha, name = manifest[1].split("\t")
        self.assertEqual((month, rows), ("2026-08", "3"))
        with open(os.path.join(self.tmp.name, name), "rb") as f:
            self.assertEqual(hashlib.sha256(f.read()).hexdigest(), sha)
        for auth, q in Handler.log:
            self.assertNotIn(GOOD_TOKEN, str(q), "the token must never be in the URL")

    @patch.object(ex.time, "time", lambda: 1893456000)  # 2030, after the fixture months
    def test_a_second_run_skips_finished_past_months_and_leaves_no_part_files(self):
        self.assertEqual(self.run_export(), 0)
        for month in list(Handler.seen):
            Handler.seen[month] = 0
        # A copied file can have an old mtime. Its verified request still covers a closed month.
        for f in os.listdir(self.tmp.name):
            if f.startswith("telemetry-"):
                os.utime(os.path.join(self.tmp.name, f), (978480000, 978480000))
        self.assertEqual(self.run_export(), 0)
        self.assertEqual(sum(Handler.seen.values()), 0, "no request on resume when every file is complete")
        self.assertEqual([f for f in os.listdir(self.tmp.name) if f.endswith(".part")], [])

    def test_a_cut_off_download_is_retried_and_never_saved_as_complete(self):
        Handler.truncate_first = {"2026-09"}
        self.assertEqual(self.run_export(), 0)
        self.assertEqual(Handler.seen["2026-09"], 2, "the cut-off response was fetched again")
        with gzip.open(os.path.join(self.tmp.name, "telemetry-2026-09.jsonl.gz"), "rb") as f:
            self.assertEqual(len(f.readlines()), 3)

    def test_a_refused_credential_stops_at_once_with_no_files(self):
        os.environ["CABIN_SESSION_TOKEN"] = "wrong"
        self.assertEqual(self.run_export(), 1)
        self.assertEqual(len(Handler.log), 1, "no retry on 401")
        self.assertEqual([f for f in os.listdir(self.tmp.name) if f.startswith("telemetry-")], [])

    def test_no_token_is_an_error_before_any_request(self):
        del os.environ["CABIN_SESSION_TOKEN"]
        self.assertEqual(self.run_export(), 2)
        self.assertEqual(Handler.log, [])

    def test_filters_are_sent_as_query_parameters(self):
        self.assertEqual(self.run_export("--device-id", "d1,d2", "--field", "temperature"), 0)
        q = Handler.log[0][1]
        self.assertEqual((q["deviceId"], q["field"], q["format"]), (["d1,d2"], ["temperature"], ["jsonl.gz"]))


class ResumeTest(unittest.TestCase):
    """Synthetic responses only. A late conflict must leave even the first month untouched."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.calls = []
        self.now = 1893456000  # 2030-01-01 UTC
        self.body = gz_lines(2)
        self.lengths = []
        for patcher in (patch.object(ex, "read_token", return_value=GOOD_TOKEN),
                        patch.object(ex.urllib.request, "urlopen", self.respond),
                        patch.object(ex.time, "time", lambda: self.now)):
            patcher.start()
            self.addCleanup(patcher.stop)

    def respond(self, req, **kwargs):
        self.calls.append(req.full_url)
        response = io.BytesIO(self.body)
        response.status = 200
        response.headers = Message()
        for value in self.lengths:
            response.headers["Content-Length"] = value
        return response

    def export(self, *extra):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()) as errors:
            result = ex.main(["--base-url", "https://synthetic.invalid/private-path", "--out-dir", str(self.root),
                              "--from", "2001-01-01", "--to", "2001-02-01", "--retries", "1"] + list(extra))
        self.errors = errors.getvalue()
        return result

    def snapshot(self):
        return {p.name: p.read_bytes() for p in self.root.iterdir()}

    def conflict(self, *args):
        before = self.snapshot()
        self.calls.clear()
        self.assertEqual(self.export(*args), 2)
        self.assertIn("--out-dir", self.errors)
        self.assertEqual(self.calls, [])
        self.assertEqual(self.snapshot(), before)

    def assert_unpublished(self):
        self.assertFalse([p for p in self.root.iterdir() if not p.name.endswith(".part")])

    def test_prior_draft_index_cannot_attest_to_complete_transfer(self):
        self.assertEqual(self.export(), 0)
        path = self.root / ".telemetry-resume.json"
        state = json.loads(path.read_text())
        old_scope = ["https://synthetic.invalid/private-path", "", ""]
        state["scope"] = hashlib.sha256(json.dumps(old_scope).encode()).hexdigest()
        path.write_text(json.dumps(state))
        self.conflict()

    def test_partial_http_response_even_with_matching_length_is_not_an_export(self):
        self.lengths = [str(len(self.body))]
        response = self.respond(ex.urllib.request.Request("https://synthetic.invalid"))
        response.status = 206
        with patch.object(ex.urllib.request, "urlopen", return_value=response):
            self.assertEqual(self.export(), 1)
        self.assertIn("HTTP 206", self.errors)
        self.assert_unpublished()

    def test_bad_declared_lengths_never_publish_even_parseable_content(self):
        base = self.root
        for i, values in enumerate([["9"], ["1"], ["-1"], ["+3"], ["3.0"], [""], ["3", "4"], ["3, 3"]]):
            with self.subTest(values=values):
                self.root = base / str(i)
                self.body = b"{}\n"
                self.lengths = values
                self.assertEqual(self.export("--format", "jsonl"), 1)
                self.assert_unpublished()

    def test_failed_length_check_preserves_open_month_and_resume_record(self):
        self.now = 978480000
        self.assertEqual(self.export(), 0)
        before = self.snapshot()
        self.body = gz_lines(1)
        self.lengths = [str(len(self.body) + 1)]
        self.assertEqual(self.export(), 1)
        for name, data in before.items():
            self.assertEqual((self.root / name).read_bytes(), data)
        self.lengths = [str(len(self.body))]
        self.assertEqual(self.export(), 0)
        self.assertEqual(next(self.root.glob("*.gz")).read_bytes(), self.body)

    def test_empty_gzip_transport_rejected_with_or_without_length(self):
        for fmt in ("jsonl.gz", "csv.gz"):
            for self.lengths in ([], ["0"]):
                with self.subTest(fmt=fmt, headers=self.lengths):
                    self.body = b""
                    self.assertEqual(self.export("--format", fmt), 1)
                    self.assert_unpublished()

    def test_valid_empty_downloads_with_and_without_length(self):
        base = self.root
        for fmt in ("jsonl", "csv", "jsonl.gz", "csv.gz"):
            for declared in (False, True):
                with self.subTest(fmt=fmt, declared=declared):
                    self.root = base / (fmt + str(declared))
                    self.body = gzip.compress(b"") if fmt.endswith(".gz") else b""
                    self.lengths = [str(len(self.body))] if declared else []
                    self.assertEqual(self.export("--format", fmt), 0)
                    self.assertEqual(self.export("--format", fmt), 0)
                    self.assertEqual((self.root / "manifest.tsv").read_text().splitlines()[1].split("\t")[1], "0")

    def test_http_error_status_only_and_no_trusted_output(self):
        for code in (400, 401, 403, 404, 429, 503):
            with self.subTest(code=code):
                error = ex.urllib.error.HTTPError("https://synthetic.invalid/private-path", code, GOOD_TOKEN,
                                                 {}, io.BytesIO(GOOD_TOKEN.encode()))
                with patch.object(ex.urllib.request, "urlopen", side_effect=error):
                    self.assertEqual(self.export(), 1)
                self.assertNotIn(GOOD_TOKEN, self.errors)
                self.assertNotIn("private-path", self.errors)
                self.assertIn("HTTP %d" % code, self.errors)
                self.assert_unpublished()

    def test_exception_messages_are_not_echoed(self):
        with patch.object(ex, "read_token", side_effect=OSError(GOOD_TOKEN)):
            self.assertEqual(self.export(), 2)
            self.assertNotIn(GOOD_TOKEN, self.errors)
        for error in (ex.urllib.error.URLError(GOOD_TOKEN), ValueError(GOOD_TOKEN), OSError(GOOD_TOKEN)):
            with patch.object(ex.urllib.request, "urlopen", side_effect=error):
                self.assertEqual(self.export(), 1)
                self.assertNotIn(GOOD_TOKEN, self.errors)
                self.assert_unpublished()

    def test_closed_range_filters_and_source_cannot_change(self):
        self.assertEqual(self.export(), 0)
        for option, value in [("--from", "2001-01-02"), ("--to", "2001-01-15"),
                              ("--device-id", "sensor"), ("--field", "x"), ("--base-url", "https://other.invalid")]:
            with self.subTest(option=option):
                self.conflict(option, value)

    def test_clipped_history_cannot_expand(self):
        self.assertEqual(self.export("--to", "2001-01-12"), 0)
        self.conflict()

    def test_later_conflict_precedes_new_month_and_manifest_writes(self):
        self.assertEqual(self.export("--device-id", "a"), 0)
        self.conflict("--from", "2000-12-01", "--device-id", "b")

    def test_corrupt_final_even_same_size_is_refused(self):
        self.assertEqual(self.export(), 0)
        p = next(self.root.glob("*.gz"))
        p.write_bytes(b"x" * p.stat().st_size)
        self.conflict()

    def test_legacy_export_survives_without_metadata(self):
        (self.root / "telemetry-2001-01.jsonl.gz").write_bytes(gz_lines(3))
        self.conflict()

    def test_open_month_can_advance_then_finish_once(self):
        self.now = 978480000  # January 2001
        self.assertEqual(self.export("--to", "2001-01-10"), 0)
        self.conflict("--to", "2001-01-09")
        self.conflict("--to", "2001-01-12", "--field", "x")
        self.body = gz_lines(4)
        self.assertEqual(self.export("--to", "2001-01-12"), 0)
        self.assertEqual(self.export("--to", "2001-01-12"), 0)
        self.now = 1893456000
        self.assertEqual(self.export(), 0)
        self.assertEqual(self.export(), 0)
        self.assertEqual(len(self.calls), 3)
        lines = (self.root / "manifest.tsv").read_text().splitlines()
        self.assertEqual(len(lines), 2)
        self.assertEqual(lines[1].split("\t")[1:4], ["4", str(len(self.body)), hashlib.sha256(self.body).hexdigest()])

    def test_compatible_history_skips_and_extension_fetches_only_new_month(self):
        args = ["--device-id", "synthetic-device", "--field", "synthetic-field"]
        self.assertEqual(self.export(*args), 0)
        self.assertEqual(self.export(*args, "--to", "2001-03-01"), 0)
        self.assertEqual(len(self.calls), 2)
        for content in self.snapshot().values():
            for raw in (GOOD_TOKEN, "synthetic.invalid", "private-path", "synthetic-device", "synthetic-field"):
                self.assertNotIn(raw.encode(), content)

    def test_failed_open_month_download_keeps_previous_final(self):
        self.now = 978480000
        self.assertEqual(self.export(), 0)
        before = self.snapshot()
        self.body = b"invalid gzip"
        self.assertEqual(self.export(), 1)
        for name, data in before.items():
            self.assertEqual((self.root / name).read_bytes(), data)

    def test_disjoint_months_cannot_mix_filters(self):
        self.assertEqual(self.export("--field", "x"), 0)
        self.conflict("--from", "2001-02-01", "--to", "2001-03-01", "--field", "y")

    def test_interrupted_publication_preserves_unverifiable_output(self):
        base = self.root
        for target in (".telemetry-resume.json", "manifest.tsv"):
            with self.subTest(target=target):
                self.root = base / ("interrupt-" + target)
                replace = os.replace

                def interrupt(src, dst):
                    if Path(dst).name == target:
                        raise OSError("synthetic interruption")
                    replace(src, dst)

                with patch.object(ex.os, "replace", interrupt):
                    self.assertEqual(self.export(), 1)
                self.assertEqual(next(self.root.glob("*.gz")).read_bytes(), self.body)
                self.conflict()

    def test_corrupt_metadata_cannot_mark_open_month_complete(self):
        self.now = 978480000
        self.assertEqual(self.export(), 0)
        p = self.root / ".telemetry-resume.json"
        p.write_text(p.read_text().replace('"closed": false', '"closed": true'))
        self.conflict()

    def test_partial_start_and_filters_stay_bound_while_open(self):
        self.now = 978480000
        args = ["--from", "2001-01-03", "--device-id", "a", "--field", "x"]
        self.assertEqual(self.export(*args), 0)
        self.conflict(*args, "--from", "2001-01-01")
        self.conflict(*args, "--device-id", "b")
        self.conflict(*args, "--field", "y")

    def test_formats_keep_distinct_filenames_and_manifest_rows(self):
        for fmt in ("csv", "csv.gz", "jsonl", "jsonl.gz"):
            raw = b"id\n1\n" if fmt.startswith("csv") else b'{"id":1}\n'
            self.body = gzip.compress(raw) if fmt.endswith(".gz") else raw
            self.assertEqual(self.export("--format", fmt), 0)
            self.assertEqual(self.export("--format", fmt), 0)
            self.assertEqual((self.root / ("telemetry-2001-01." + fmt)).read_bytes(), self.body)
        self.assertEqual(len(self.calls), 4)
        lines = (self.root / "manifest.tsv").read_text().splitlines()
        self.assertEqual(lines[0], "month\trows\tbytes\tsha256\tfile")
        self.assertEqual(len(lines), 5)
        self.assertTrue(all(line.split("\t")[1] == "1" for line in lines[1:]))

    def test_manifest_disagreement_is_preserved(self):
        self.assertEqual(self.export(), 0)
        (self.root / "manifest.tsv").write_text("incomplete")
        self.conflict()

    def test_recovery_from_interrupted_first_download(self):
        self.body = b"invalid gzip"
        self.assertEqual(self.export(), 1)
        self.body = gz_lines(4)
        self.assertEqual(self.export(), 0)
        self.assertEqual(next(self.root.glob("*.gz")).read_bytes(), self.body)

    def test_late_data_requires_fresh_directory(self):
        self.assertEqual(self.export(), 0)
        self.body = gz_lines(5)
        self.assertEqual(self.export(), 0)
        self.assertEqual(len(self.calls), 1)
        self.root = self.root / "recovery"
        self.assertEqual(self.export(), 0)
        self.assertEqual(next(self.root.glob("*.gz")).read_bytes(), self.body)


if __name__ == "__main__":
    unittest.main()
