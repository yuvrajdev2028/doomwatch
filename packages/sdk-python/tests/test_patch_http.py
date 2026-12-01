import asyncio
import io
import json
import sys
import threading
import types
import unittest
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer

import aiohttp

from doomwatch.types import TraceContext
from doomwatch.context import run_in_trace_context
from doomwatch.exporter import DoomwatchExporter
from doomwatch.patch_http import patch_http_clients, unpatch_http_clients


class MockHttpResponse:
    def __init__(self, status=200, body=b"OK"):
        self.status = status
        self.code = status
        self._body = io.BytesIO(body)

    def read(self, *args):
        return self._body.read(*args)

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        pass


class TestPatchHttp(unittest.TestCase):
    def setUp(self):
        unpatch_http_clients()
        self.exporter = DoomwatchExporter(collector_url="http://localhost:4000")
        patch_http_clients(
            service_name="order-service",
            collector_url="http://localhost:4000",
            exporter=self.exporter
        )

    def tearDown(self):
        unpatch_http_clients()

    def test_outbound_http_header_injection_and_client_span(self):
        captured_req = None

        def mock_urlopen(req, *args, **kwargs):
            nonlocal captured_req
            captured_req = req
            return MockHttpResponse(status=200, body=b'{"charged": true}')

        import doomwatch.patch_http as ph
        orig_mock_fn = ph._ORIGINAL_URLOPEN
        ph._ORIGINAL_URLOPEN = mock_urlopen

        try:
            active_ctx = TraceContext(
                trace_id="4bf92f3577b34da6a3ce929d0e0e4736",
                span_id="00f067aa0ba902b7"
            )

            with run_in_trace_context(active_ctx):
                req = urllib.request.Request("http://payment-service:8080/charge", method="POST")
                urllib.request.urlopen(req)

            self.assertIsNotNone(captured_req)
            headers_lower = {k.lower(): v for k, v in captured_req.headers.items()}
            self.assertIn("traceparent", headers_lower)
            self.assertIn("x-tracing-id", headers_lower)
            self.assertEqual(
                headers_lower["x-tracing-id"],
                "4bf92f3577b34da6a3ce929d0e0e4736"
            )

            self.assertEqual(len(self.exporter._queue), 1)
            span = self.exporter._queue[0]
            self.assertEqual(span.span_kind, "CLIENT")
            self.assertEqual(span.trace_id, "4bf92f3577b34da6a3ce929d0e0e4736")
            self.assertEqual(span.parent_span_id, "00f067aa0ba902b7")
            self.assertEqual(span.http.status_code, 200)
            self.assertEqual(span.service_name, "order-service")

        finally:
            ph._ORIGINAL_URLOPEN = orig_mock_fn

    def test_httpx_sync_and_async_client_patching_and_unpatch(self):
        unpatch_http_clients()

        class FakeHttpxRequest:
            def __init__(self, method, url, headers=None, content=None):
                self.method = method
                self.url = url
                self.headers = headers or {}
                self.content = content

        class FakeHttpxResponse:
            def __init__(self, status_code=200):
                self.status_code = status_code

        class FakeHttpxClient:
            def send(self, request, *args, **kwargs):
                return FakeHttpxResponse(status_code=200)

        class FakeHttpxAsyncClient:
            async def send(self, request, *args, **kwargs):
                await asyncio.sleep(0)
                return FakeHttpxResponse(status_code=201)

        orig_sync_send = FakeHttpxClient.send
        orig_async_send = FakeHttpxAsyncClient.send

        fake_httpx = types.ModuleType("httpx")
        fake_httpx.Client = FakeHttpxClient
        fake_httpx.AsyncClient = FakeHttpxAsyncClient

        prev_httpx = sys.modules.get("httpx")
        sys.modules["httpx"] = fake_httpx

        try:
            exporter = DoomwatchExporter(collector_url="http://localhost:4000")
            patch_http_clients(
                service_name="checkout-service",
                collector_url="http://localhost:4000",
                exporter=exporter
            )

            self.assertIsNot(FakeHttpxClient.send, orig_sync_send)
            self.assertIsNot(FakeHttpxAsyncClient.send, orig_async_send)

            active_ctx = TraceContext(
                trace_id="11112222333344445555666677778888",
                span_id="aaaabbbbccccdddd"
            )

            sync_req = FakeHttpxRequest("GET", "http://inventory:3001/items")
            async_req = FakeHttpxRequest(
                "POST",
                "http://payment:3002/charge",
                content=b'{"amount": 42, "token": "secret-val"}'
            )

            async def run_async():
                with run_in_trace_context(active_ctx):
                    sync_resp = FakeHttpxClient().send(sync_req)
                    self.assertEqual(sync_resp.status_code, 200)
                    async_resp = await FakeHttpxAsyncClient().send(async_req)
                    self.assertEqual(async_resp.status_code, 201)

            asyncio.run(run_async())

            self.assertEqual(sync_req.headers["x-tracing-id"], active_ctx.trace_id)
            self.assertIn("traceparent", sync_req.headers)
            self.assertEqual(async_req.headers["x-tracing-id"], active_ctx.trace_id)
            self.assertIn("traceparent", async_req.headers)

            self.assertEqual(len(exporter._queue), 2)
            sync_span, async_span = exporter._queue[0], exporter._queue[1]
            self.assertEqual(sync_span.span_kind, "CLIENT")
            self.assertEqual(sync_span.http.status_code, 200)
            self.assertEqual(async_span.span_kind, "CLIENT")
            self.assertEqual(async_span.trace_id, active_ctx.trace_id)
            self.assertEqual(async_span.parent_span_id, active_ctx.span_id)
            self.assertEqual(async_span.http.status_code, 201)
            self.assertEqual(async_span.name, "POST /charge")
            self.assertEqual(async_span.http.request_body["token"], "[REDACTED]")

            unpatch_http_clients()
            self.assertIs(FakeHttpxClient.send, orig_sync_send)
            self.assertIs(FakeHttpxAsyncClient.send, orig_async_send)
        finally:
            unpatch_http_clients()
            if prev_httpx is not None:
                sys.modules["httpx"] = prev_httpx
            else:
                sys.modules.pop("httpx", None)

    def test_aiohttp_client_session_auto_patching(self):
        received_headers = {}

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                nonlocal received_headers
                length = int(self.headers.get("Content-Length", "0"))
                if length:
                    self.rfile.read(length)
                received_headers = {k.lower(): v for k, v in self.headers.items()}
                payload = json.dumps({"ok": True}).encode("utf-8")
                self.send_response(202)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def log_message(self, format, *args):
                pass

        server = HTTPServer(("127.0.0.1", 0), Handler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()

        try:
            active_ctx = TraceContext(
                trace_id="aaaa1111bbbb2222cccc3333dddd4444",
                span_id="1234567890abcdef"
            )

            async def make_request():
                with run_in_trace_context(active_ctx):
                    async with aiohttp.ClientSession(base_url=f"http://127.0.0.1:{port}") as session:
                        async with session.post("/reserve", json={"sku": "abc", "api_key": "secret123"}) as resp:
                            return resp.status, await resp.json()

            status, body = asyncio.run(make_request())
            self.assertEqual(status, 202)
            self.assertEqual(body, {"ok": True})

            self.assertIn("traceparent", received_headers)
            self.assertEqual(received_headers.get("x-tracing-id"), active_ctx.trace_id)

            self.assertEqual(len(self.exporter._queue), 1)
            span = self.exporter._queue[0]
            self.assertEqual(span.span_kind, "CLIENT")
            self.assertEqual(span.trace_id, active_ctx.trace_id)
            self.assertEqual(span.parent_span_id, active_ctx.span_id)
            self.assertEqual(span.name, "POST /reserve")
            self.assertEqual(span.http.status_code, 202)
            self.assertEqual(span.http.request_body["api_key"], "[REDACTED]")
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
