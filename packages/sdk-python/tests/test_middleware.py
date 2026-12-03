import asyncio
import io
import json
import sys
import types
import unittest

from doomwatch.context import get_active_trace_context
from doomwatch.exporter import DoomwatchExporter
from doomwatch.middleware.asgi import DoomwatchASGIMiddleware
from doomwatch.middleware.django import DoomwatchDjangoMiddleware
from doomwatch.middleware.wsgi import DoomwatchWSGIMiddleware


class TestMiddlewares(unittest.TestCase):
    def test_asgi_middleware(self):
        exporter = DoomwatchExporter(collector_url="http://localhost:4000")

        ambient_trace_id_in_handler = None

        async def dummy_app(scope, receive, send):
            nonlocal ambient_trace_id_in_handler
            ctx = get_active_trace_context()
            if ctx:
                ambient_trace_id_in_handler = ctx.trace_id

            await send({
                "type": "http.response.start",
                "status": 200,
                "headers": [(b"content-type", b"application/json")]
            })
            await send({
                "type": "http.response.body",
                "body": b'{"status": "ok"}'
            })

        middleware = DoomwatchASGIMiddleware(
            dummy_app,
            service_name="payment-service",
            exporter=exporter
        )

        incoming_traceparent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
        scope = {
            "type": "http",
            "method": "POST",
            "path": "/charge",
            "query_string": b"",
            "headers": [
                (b"traceparent", incoming_traceparent.encode("latin1")),
                (b"content-type", b"application/json")
            ]
        }

        sent_messages = []

        async def mock_receive():
            return {"type": "http.request", "body": b'{"amount": 100}'}

        async def mock_send(msg):
            sent_messages.append(msg)

        asyncio.run(middleware(scope, mock_receive, mock_send))

        self.assertEqual(ambient_trace_id_in_handler, "4bf92f3577b34da6a3ce929d0e0e4736")

        start_msg = next(m for m in sent_messages if m["type"] == "http.response.start")
        resp_headers = dict(start_msg["headers"])
        self.assertIn(b"traceparent", resp_headers)
        self.assertIn(b"x-tracing-id", resp_headers)
        self.assertEqual(
            resp_headers[b"x-tracing-id"].decode("latin1"),
            "4bf92f3577b34da6a3ce929d0e0e4736"
        )

        self.assertEqual(len(exporter._queue), 1)
        span = exporter._queue[0]
        self.assertEqual(span.span_kind, "SERVER")
        self.assertEqual(span.trace_id, "4bf92f3577b34da6a3ce929d0e0e4736")
        self.assertEqual(span.parent_span_id, "00f067aa0ba902b7")
        self.assertEqual(span.http.status_code, 200)
        self.assertEqual(span.service_name, "payment-service")

    def test_wsgi_middleware(self):
        exporter = DoomwatchExporter(collector_url="http://localhost:4000")

        seen_app_body = None

        def dummy_wsgi_app(environ, start_response):
            nonlocal seen_app_body
            length = int(environ.get("CONTENT_LENGTH") or 0)
            seen_app_body = environ["wsgi.input"].read(length).decode("utf-8") if length else ""
            headers = [("Content-Type", "application/json")]
            start_response("201 Created", headers)
            return [b'{"created": true, ', b'"token": "resp-secret"}']

        middleware = DoomwatchWSGIMiddleware(
            dummy_wsgi_app,
            service_name="order-service",
            exporter=exporter
        )

        req_payload = json.dumps({"item": "Air Stride", "password": "pw123"}).encode("utf-8")
        environ = {
            "REQUEST_METHOD": "POST",
            "PATH_INFO": "/orders",
            "QUERY_STRING": "",
            "HTTP_TRACEPARENT": "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
            "CONTENT_TYPE": "application/json",
            "CONTENT_LENGTH": str(len(req_payload)),
            "wsgi.input": io.BytesIO(req_payload),
        }

        captured_status = None
        captured_headers = []

        def mock_start_response(status, response_headers, exc_info=None):
            nonlocal captured_status
            captured_status = status
            captured_headers.extend(response_headers)

        body = middleware(environ, mock_start_response)
        self.assertEqual(list(body), [b'{"created": true, ', b'"token": "resp-secret"}'])
        body.close()
        self.assertEqual(json.loads(seen_app_body), {"item": "Air Stride", "password": "pw123"})
        self.assertEqual(captured_status, "201 Created")

        header_dict = dict(captured_headers)
        self.assertIn("traceparent", header_dict)
        self.assertIn("x-tracing-id", header_dict)
        self.assertEqual(header_dict["x-tracing-id"], "4bf92f3577b34da6a3ce929d0e0e4736")

        self.assertEqual(len(exporter._queue), 1)
        span = exporter._queue[0]
        self.assertEqual(span.span_kind, "SERVER")
        self.assertEqual(span.trace_id, "4bf92f3577b34da6a3ce929d0e0e4736")
        self.assertEqual(span.parent_span_id, "00f067aa0ba902b7")
        self.assertEqual(span.http.status_code, 201)
        self.assertEqual(span.service_name, "order-service")
        self.assertEqual(span.http.request_body, {"item": "Air Stride", "password": "[REDACTED]"})
        self.assertEqual(span.http.response_body, {"created": True, "token": "[REDACTED]"})

    def test_django_middleware_sync_and_async(self):
        exporter = DoomwatchExporter(collector_url="http://localhost:4000")

        class FakeResponse(dict):
            def __init__(self, status_code=200, content=b'{"ok": true}'):
                super().__init__()
                self.status_code = status_code
                self.content = content
                self.streaming = False

        class FakeRequest:
            def __init__(self, method="POST", path="/api/orders/42", headers=None, body=b""):
                self.method = method
                self.path = path
                self.headers = headers or {}
                self.META = {"QUERY_STRING": "expand=items"}
                self.body = body
                self.resolver_match = types.SimpleNamespace(route="api/orders/<int:id>")

            def get_full_path(self):
                return f"{self.path}?{self.META['QUERY_STRING']}"

        ambient_trace_sync = None

        def sync_get_response(request):
            nonlocal ambient_trace_sync
            ctx = get_active_trace_context()
            ambient_trace_sync = ctx.trace_id if ctx else None
            return FakeResponse(status_code=201, content=b'{"orderId": 42, "secret": "hidden"}')

        sync_mw = DoomwatchDjangoMiddleware(
            sync_get_response,
            service_name="django-orders",
            exporter=exporter,
        )

        req = FakeRequest(
            headers={
                "traceparent": "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
                "authorization": "Bearer super-secret",
            },
            body=b'{"item": "Keyboard", "password": "pw1"}',
        )
        resp = sync_mw(req)
        self.assertEqual(ambient_trace_sync, "4bf92f3577b34da6a3ce929d0e0e4736")
        self.assertEqual(resp["x-tracing-id"], "4bf92f3577b34da6a3ce929d0e0e4736")
        self.assertIn("traceparent", resp)

        self.assertEqual(len(exporter._queue), 1)
        sync_span = exporter._queue[0]
        self.assertEqual(sync_span.span_kind, "SERVER")
        self.assertEqual(sync_span.service_name, "django-orders")
        self.assertEqual(sync_span.name, "POST /api/orders/<int:id>")
        self.assertEqual(sync_span.http.route, "/api/orders/<int:id>")
        self.assertEqual(sync_span.http.status_code, 201)
        self.assertEqual(sync_span.http.request_headers["authorization"], "[REDACTED]")
        self.assertEqual(sync_span.http.request_body["password"], "[REDACTED]")
        self.assertEqual(sync_span.http.response_body["secret"], "[REDACTED]")

        # Now test async Django view + exception capture
        async def async_failing_view(request):
            await asyncio.sleep(0)
            raise RuntimeError("Database unavailable")

        async_mw = DoomwatchDjangoMiddleware(
            async_failing_view,
            service_name="django-orders",
            exporter=exporter,
        )

        async def run_async_fail():
            with self.assertRaises(RuntimeError):
                await async_mw(FakeRequest(method="GET", path="/api/orders/99"))

        asyncio.run(run_async_fail())
        self.assertEqual(len(exporter._queue), 2)
        err_span = exporter._queue[1]
        self.assertEqual(err_span.http.status_code, 500)
        self.assertIsNotNone(err_span.error)
        self.assertEqual(err_span.error.name, "RuntimeError")
        self.assertIn("Database unavailable", err_span.error.message)

    def test_django_middleware_reads_django_settings(self):
        fake_django = types.ModuleType("django")
        fake_conf = types.ModuleType("django.conf")
        fake_exporter = DoomwatchExporter(collector_url="http://localhost:4000")

        from doomwatch.sdk import Doomwatch
        prev_instance = Doomwatch._instance
        Doomwatch._instance = None

        fake_conf.settings = types.SimpleNamespace(
            configured=True,
            DOOMWATCH={
                "service_name": "django-settings-svc",
                "collector_url": "http://localhost:4000",
                "max_body_bytes": 1024,
            },
        )
        fake_django.conf = fake_conf

        prev_django = sys.modules.get("django")
        prev_django_conf = sys.modules.get("django.conf")
        sys.modules["django"] = fake_django
        sys.modules["django.conf"] = fake_conf

        try:
            mw = DoomwatchDjangoMiddleware(lambda req: None, exporter=fake_exporter)
            self.assertEqual(mw.service_name, "django-settings-svc")
            self.assertEqual(mw.max_body_bytes, 1024)
            if Doomwatch._instance:
                Doomwatch._instance.shutdown()
        finally:
            Doomwatch._instance = prev_instance
            if prev_django is not None:
                sys.modules["django"] = prev_django
            else:
                sys.modules.pop("django", None)
            if prev_django_conf is not None:
                sys.modules["django.conf"] = prev_django_conf
            else:
                sys.modules.pop("django.conf", None)


if __name__ == "__main__":
    unittest.main()
