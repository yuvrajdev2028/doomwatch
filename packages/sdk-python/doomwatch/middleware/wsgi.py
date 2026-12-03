"""
WSGI Middleware & Flask Extension for Doomwatch
"""

import io
import sys
import time
import traceback
from typing import Optional, List, Dict, Any, Callable

from ..types import Span, HttpData, SpanError
from ..w3c import (
    extract_or_generate_trace_context,
    format_traceparent,
    TraceContext
)
from ..context import run_in_trace_context
from ..exporter import DoomwatchExporter
from ..redact import redact_headers, sanitize_payload


class _TracedWSGIResponse:
    """
    Wraps a WSGI response iterable to capture response body chunks up to
    max_body_bytes and finalize the server span when iteration completes or closes.
    """

    def __init__(
        self,
        iterable: Any,
        max_body_bytes: int,
        on_finish: Callable[[List[bytes], Optional[Exception]], None],
    ):
        self._iterable = iterable
        self._max_body_bytes = max_body_bytes
        self._on_finish = on_finish
        self._chunks: List[bytes] = []
        self._captured_bytes = 0
        self._finished = False
        self._error: Optional[Exception] = None

    def _finish(self) -> None:
        if not self._finished:
            self._finished = True
            self._on_finish(self._chunks, self._error)

    def __iter__(self):
        capture_cap = self._max_body_bytes + 1
        try:
            for chunk in self._iterable:
                if chunk and self._captured_bytes < capture_cap:
                    raw = (
                        bytes(chunk)
                        if isinstance(chunk, (bytes, bytearray, memoryview))
                        else str(chunk).encode("utf-8", errors="replace")
                    )
                    remaining = capture_cap - self._captured_bytes
                    piece = raw[:remaining]
                    self._chunks.append(piece)
                    self._captured_bytes += len(piece)
                yield chunk
        except Exception as exc:
            self._error = exc
            raise
        finally:
            self._finish()

    def close(self) -> None:
        try:
            close_fn = getattr(self._iterable, "close", None)
            if callable(close_fn):
                close_fn()
        finally:
            self._finish()


class DoomwatchWSGIMiddleware:
    """
    Standard WSGI middleware for tracing incoming requests across Flask, Django, etc.
    """
    def __init__(
        self,
        app: Any,
        service_name: str,
        exporter: DoomwatchExporter,
        max_body_bytes: int = 4096,
        redacted_keys: Optional[List[str]] = None
    ):
        self.app = app
        self.service_name = service_name
        self.exporter = exporter
        self.max_body_bytes = max_body_bytes
        self.redacted_keys = redacted_keys
        self.runtime = f"python-{sys.version.split()[0]}"

    def __call__(self, environ: Dict[str, Any], start_response: Callable) -> Any:
        # Extract headers from WSGI environ (HTTP_* keys)
        incoming_headers: Dict[str, str] = {}
        for k, v in environ.items():
            if k.startswith("HTTP_"):
                header_name = k[5:].replace("_", "-").lower()
                incoming_headers[header_name] = str(v)
            elif k in ("CONTENT_TYPE", "CONTENT_LENGTH"):
                header_name = k.replace("_", "-").lower()
                incoming_headers[header_name] = str(v)

        trace_ctx = extract_or_generate_trace_context(incoming_headers)

        method = environ.get("REQUEST_METHOD", "GET").upper()
        path = environ.get("PATH_INFO", "/")
        query_string = environ.get("QUERY_STRING", "")
        full_url = f"{path}?{query_string}" if query_string else path

        request_body: Any = None
        try:
            content_length = int(environ.get("CONTENT_LENGTH") or 0)
        except (ValueError, TypeError):
            content_length = 0

        wsgi_input = environ.get("wsgi.input")
        max_read_bytes = max(self.max_body_bytes * 16, 65536)
        if content_length > 0 and wsgi_input is not None and content_length <= max_read_bytes:
            try:
                raw_req_bytes = wsgi_input.read(content_length)
                environ["wsgi.input"] = io.BytesIO(raw_req_bytes)
                if raw_req_bytes:
                    decoded_req = raw_req_bytes.decode("utf-8", errors="replace")
                    if decoded_req.strip():
                        request_body = sanitize_payload(
                            decoded_req, self.max_body_bytes, self.redacted_keys
                        )
            except Exception:
                pass

        start_time = int(time.time() * 1000)
        status_code = 500
        captured_headers: Dict[str, str] = {}
        error_info: Optional[SpanError] = None

        span = Span(
            trace_id=trace_ctx.trace_id,
            span_id=trace_ctx.span_id,
            parent_span_id=trace_ctx.parent_span_id,
            service_name=self.service_name,
            runtime=self.runtime,
            span_kind="SERVER",
            name=f"{method} {path}",
            start_time_unix_ms=start_time,
            end_time_unix_ms=0,
            duration_ms=0,
            http=HttpData(
                method=method,
                url=full_url,
                route=path,
                request_headers=redact_headers(incoming_headers),
                request_body=request_body,
            )
        )

        def custom_start_response(status: str, response_headers: List[tuple], exc_info=None):
            nonlocal status_code
            try:
                status_code = int(status.split()[0])
            except Exception:
                status_code = 200

            for h_k, h_v in response_headers:
                captured_headers[str(h_k).lower()] = str(h_v)

            tp_header = format_traceparent(trace_ctx.trace_id, trace_ctx.span_id)
            response_headers.append(("traceparent", tp_header))
            response_headers.append(("x-tracing-id", trace_ctx.trace_id))

            return start_response(status, response_headers, exc_info)

        def finalize_span(chunks: List[bytes], iter_error: Optional[Exception] = None) -> None:
            end_time = int(time.time() * 1000)
            span.end_time_unix_ms = end_time
            span.duration_ms = max(0, end_time - start_time)
            if span.http:
                span.http.status_code = status_code
                span.http.response_headers = redact_headers(captured_headers)
                if chunks:
                    all_bytes = b"".join(chunks)
                    try:
                        decoded = all_bytes.decode("utf-8", errors="replace")
                        if decoded:
                            span.http.response_body = sanitize_payload(
                                decoded, self.max_body_bytes, self.redacted_keys
                            )
                    except Exception:
                        pass
            if iter_error is not None:
                span.error = SpanError(
                    name=type(iter_error).__name__,
                    message=str(iter_error),
                    stack="".join(
                        traceback.format_exception(
                            type(iter_error), iter_error, iter_error.__traceback__
                        )
                    )
                )
            elif error_info is not None:
                span.error = error_info

            self.exporter.enqueue(span)

        try:
            with run_in_trace_context(trace_ctx, span):
                response_iterable = self.app(environ, custom_start_response)
        except Exception as exc:
            error_info = SpanError(
                name=type(exc).__name__,
                message=str(exc),
                stack=traceback.format_exc()
            )
            finalize_span([])
            raise

        return _TracedWSGIResponse(response_iterable, self.max_body_bytes, finalize_span)


class DoomwatchFlask:
    """Flask extension wrapper for DoomwatchWSGIMiddleware."""
    def __init__(
        self,
        app: Any = None,
        service_name: Optional[str] = None,
        exporter: Optional[DoomwatchExporter] = None,
        **kwargs
    ):
        if app is not None:
            self.init_app(app, service_name=service_name, exporter=exporter, **kwargs)

    def init_app(
        self,
        app: Any,
        service_name: Optional[str] = None,
        exporter: Optional[DoomwatchExporter] = None,
        **kwargs
    ) -> None:
        from ..sdk import Doomwatch
        sdk = Doomwatch.get_instance()
        svc = service_name or (sdk.config.service_name if sdk else "flask-app")
        exp = exporter or (sdk.exporter if sdk else DoomwatchExporter())
        app.wsgi_app = DoomwatchWSGIMiddleware(
            app.wsgi_app,
            service_name=svc,
            exporter=exp,
            **kwargs
        )
