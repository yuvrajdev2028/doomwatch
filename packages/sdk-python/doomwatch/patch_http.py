"""
Auto-patching for outgoing HTTP clients in Python.
Automatically injects W3C traceparent and legacy x-tracing-id headers
and records CLIENT spans across urllib.request, requests, httpx (sync & async),
and aiohttp.
"""

import sys
import time
import traceback
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urljoin, urlparse
import urllib.request

from .types import Span, HttpData, SpanError
from .w3c import (
    generate_trace_id,
    generate_span_id,
    format_traceparent,
)
from .context import get_active_trace_context, get_active_span
from .exporter import DoomwatchExporter
from .redact import redact_headers, sanitize_payload

_IS_PATCHED = False
_ORIGINAL_URLOPEN = None
_ORIGINAL_REQUESTS_SEND = None
_ORIGINAL_HTTPX_SEND = None
_ORIGINAL_HTTPX_ASYNC_SEND = None
_ORIGINAL_AIOHTTP_REQUEST = None


def _begin_client_call() -> Tuple[str, str, Optional[str], str, int]:
    """Resolves active trace context and creates trace/span IDs for an outgoing call."""
    active_ctx = get_active_trace_context()
    active_span = get_active_span()

    trace_id = active_ctx.trace_id if active_ctx else generate_trace_id()
    child_span_id = generate_span_id()
    parent_span_id = (
        active_span.span_id
        if active_span
        else (active_ctx.span_id if active_ctx else None)
    )
    tp_header = format_traceparent(trace_id, child_span_id)
    start_time = int(time.time() * 1000)
    return trace_id, child_span_id, parent_span_id, tp_header, start_time


def _inject_mapping_headers(headers: Any, tp_header: str, trace_id: str) -> None:
    """Case-insensitively injects traceparent and x-tracing-id into a mutable mapping."""
    existing_lower = {str(k).lower() for k in headers.keys()}
    if "traceparent" not in existing_lower:
        headers["traceparent"] = tp_header
    if "x-tracing-id" not in existing_lower:
        headers["x-tracing-id"] = trace_id


def _enqueue_client_span(
    exporter: DoomwatchExporter,
    service_name: str,
    runtime: str,
    trace_id: str,
    span_id: str,
    parent_span_id: Optional[str],
    method: str,
    raw_url: str,
    start_time: int,
    status_code: Optional[int],
    headers: Optional[Dict[str, Any]],
    body: Any,
    error_info: Optional[SpanError],
    max_body_bytes: int,
    redacted_keys: Optional[List[str]],
) -> None:
    """Constructs and enqueues a CLIENT HTTP span."""
    end_time = int(time.time() * 1000)
    upper_method = (method or "GET").upper()
    path = urlparse(raw_url).path or "/"
    sanitized_body = (
        sanitize_payload(body, max_body_bytes, redacted_keys)
        if body is not None
        else None
    )

    client_span = Span(
        trace_id=trace_id,
        span_id=span_id,
        parent_span_id=parent_span_id,
        service_name=service_name,
        runtime=runtime,
        span_kind="CLIENT",
        name=f"{upper_method} {path}",
        start_time_unix_ms=start_time,
        end_time_unix_ms=end_time,
        duration_ms=max(0, end_time - start_time),
        http=HttpData(
            method=upper_method,
            url=raw_url,
            route=path,
            status_code=status_code,
            request_headers=redact_headers(headers) if headers else None,
            request_body=sanitized_body,
        ),
        error=error_info,
    )
    exporter.enqueue(client_span)


def _extract_httpx_body(request: Any) -> Any:
    try:
        content = getattr(request, "content", None)
        return content if content else None
    except Exception:
        return None


def patch_http_clients(
    service_name: str,
    collector_url: str,
    exporter: DoomwatchExporter,
    max_body_bytes: int = 4096,
    redacted_keys: Optional[List[str]] = None
) -> None:
    """
    Patches urllib.request, requests, httpx (sync & async), and aiohttp to
    automatically inject trace headers and record CLIENT spans.
    """
    global _IS_PATCHED, _ORIGINAL_URLOPEN, _ORIGINAL_REQUESTS_SEND
    global _ORIGINAL_HTTPX_SEND, _ORIGINAL_HTTPX_ASYNC_SEND, _ORIGINAL_AIOHTTP_REQUEST

    if _IS_PATCHED:
        return
    _IS_PATCHED = True

    collector_parsed = urlparse(collector_url)
    collector_host = collector_parsed.netloc or collector_parsed.path
    runtime = f"python-{sys.version.split()[0]}"

    def _should_skip(url: str) -> bool:
        if not url:
            return True
        if "/v1/traces" in url or "/v1/telemetry" in url:
            return True
        parsed = urlparse(url)
        if collector_host and parsed.netloc and collector_host in parsed.netloc:
            return True
        return False

    # -------------------------------------------------------------
    # 1. Patch urllib.request.urlopen (Standard Library)
    # -------------------------------------------------------------
    _ORIGINAL_URLOPEN = urllib.request.urlopen

    def patched_urlopen(url_or_req, *args, **kwargs):
        if isinstance(url_or_req, urllib.request.Request):
            raw_url = url_or_req.full_url
            method = url_or_req.get_method()
            headers = dict(url_or_req.headers)
            body = url_or_req.data
        else:
            raw_url = str(url_or_req)
            method = kwargs.get("method") or "GET"
            headers = kwargs.get("headers") or {}
            body = kwargs.get("data")

        if _should_skip(raw_url):
            return _ORIGINAL_URLOPEN(url_or_req, *args, **kwargs)

        trace_id, child_span_id, parent_span_id, tp_header, start_time = _begin_client_call()

        if isinstance(url_or_req, urllib.request.Request):
            existing_headers_lower = {k.lower() for k in url_or_req.headers.keys()}
            if "traceparent" not in existing_headers_lower:
                url_or_req.add_header("traceparent", tp_header)
            if "x-tracing-id" not in existing_headers_lower:
                url_or_req.add_header("x-tracing-id", trace_id)
            headers = dict(url_or_req.headers)
        else:
            headers = dict(headers)
            _inject_mapping_headers(headers, tp_header, trace_id)
            kwargs["headers"] = headers

        status_code = None
        error_info: Optional[SpanError] = None

        try:
            resp = _ORIGINAL_URLOPEN(url_or_req, *args, **kwargs)
            status_code = getattr(resp, "status", getattr(resp, "code", 200))
            return resp
        except urllib.error.HTTPError as http_err:
            status_code = http_err.code
            error_info = SpanError(
                name="HTTPError",
                message=str(http_err),
                stack=traceback.format_exc()
            )
            raise
        except Exception as exc:
            error_info = SpanError(
                name=type(exc).__name__,
                message=str(exc),
                stack=traceback.format_exc()
            )
            raise
        finally:
            _enqueue_client_span(
                exporter=exporter,
                service_name=service_name,
                runtime=runtime,
                trace_id=trace_id,
                span_id=child_span_id,
                parent_span_id=parent_span_id,
                method=method,
                raw_url=raw_url,
                start_time=start_time,
                status_code=status_code,
                headers=headers,
                body=body,
                error_info=error_info,
                max_body_bytes=max_body_bytes,
                redacted_keys=redacted_keys,
            )

    urllib.request.urlopen = patched_urlopen

    # -------------------------------------------------------------
    # 2. Patch requests.Session.send (if requests is installed)
    # -------------------------------------------------------------
    try:
        import requests.sessions
        _ORIGINAL_REQUESTS_SEND = requests.sessions.Session.send

        def patched_requests_send(session, request, *args, **kwargs):
            raw_url = request.url
            if _should_skip(raw_url):
                return _ORIGINAL_REQUESTS_SEND(session, request, *args, **kwargs)

            trace_id, child_span_id, parent_span_id, tp_header, start_time = _begin_client_call()
            _inject_mapping_headers(request.headers, tp_header, trace_id)

            status_code = None
            error_info: Optional[SpanError] = None

            try:
                resp = _ORIGINAL_REQUESTS_SEND(session, request, *args, **kwargs)
                status_code = resp.status_code
                return resp
            except Exception as exc:
                error_info = SpanError(
                    name=type(exc).__name__,
                    message=str(exc),
                    stack=traceback.format_exc()
                )
                raise
            finally:
                _enqueue_client_span(
                    exporter=exporter,
                    service_name=service_name,
                    runtime=runtime,
                    trace_id=trace_id,
                    span_id=child_span_id,
                    parent_span_id=parent_span_id,
                    method=request.method,
                    raw_url=raw_url,
                    start_time=start_time,
                    status_code=status_code,
                    headers=dict(request.headers),
                    body=request.body,
                    error_info=error_info,
                    max_body_bytes=max_body_bytes,
                    redacted_keys=redacted_keys,
                )

        requests.sessions.Session.send = patched_requests_send
    except ImportError:
        pass

    # -------------------------------------------------------------
    # 3. Patch httpx.Client.send & httpx.AsyncClient.send (if installed)
    # -------------------------------------------------------------
    try:
        import httpx
        _ORIGINAL_HTTPX_SEND = httpx.Client.send

        def patched_httpx_send(client, request, *args, **kwargs):
            raw_url = str(request.url)
            if _should_skip(raw_url):
                return _ORIGINAL_HTTPX_SEND(client, request, *args, **kwargs)

            trace_id, child_span_id, parent_span_id, tp_header, start_time = _begin_client_call()
            _inject_mapping_headers(request.headers, tp_header, trace_id)

            status_code = None
            error_info: Optional[SpanError] = None

            try:
                resp = _ORIGINAL_HTTPX_SEND(client, request, *args, **kwargs)
                status_code = resp.status_code
                return resp
            except Exception as exc:
                error_info = SpanError(
                    name=type(exc).__name__,
                    message=str(exc),
                    stack=traceback.format_exc()
                )
                raise
            finally:
                _enqueue_client_span(
                    exporter=exporter,
                    service_name=service_name,
                    runtime=runtime,
                    trace_id=trace_id,
                    span_id=child_span_id,
                    parent_span_id=parent_span_id,
                    method=request.method,
                    raw_url=raw_url,
                    start_time=start_time,
                    status_code=status_code,
                    headers=dict(request.headers),
                    body=_extract_httpx_body(request),
                    error_info=error_info,
                    max_body_bytes=max_body_bytes,
                    redacted_keys=redacted_keys,
                )

        httpx.Client.send = patched_httpx_send

        if hasattr(httpx, "AsyncClient") and hasattr(httpx.AsyncClient, "send"):
            _ORIGINAL_HTTPX_ASYNC_SEND = httpx.AsyncClient.send

            async def patched_httpx_async_send(client, request, *args, **kwargs):
                raw_url = str(request.url)
                if _should_skip(raw_url):
                    return await _ORIGINAL_HTTPX_ASYNC_SEND(client, request, *args, **kwargs)

                trace_id, child_span_id, parent_span_id, tp_header, start_time = _begin_client_call()
                _inject_mapping_headers(request.headers, tp_header, trace_id)

                status_code = None
                error_info: Optional[SpanError] = None

                try:
                    resp = await _ORIGINAL_HTTPX_ASYNC_SEND(client, request, *args, **kwargs)
                    status_code = resp.status_code
                    return resp
                except Exception as exc:
                    error_info = SpanError(
                        name=type(exc).__name__,
                        message=str(exc),
                        stack=traceback.format_exc()
                    )
                    raise
                finally:
                    _enqueue_client_span(
                        exporter=exporter,
                        service_name=service_name,
                        runtime=runtime,
                        trace_id=trace_id,
                        span_id=child_span_id,
                        parent_span_id=parent_span_id,
                        method=request.method,
                        raw_url=raw_url,
                        start_time=start_time,
                        status_code=status_code,
                        headers=dict(request.headers),
                        body=_extract_httpx_body(request),
                        error_info=error_info,
                        max_body_bytes=max_body_bytes,
                        redacted_keys=redacted_keys,
                    )

            httpx.AsyncClient.send = patched_httpx_async_send
    except ImportError:
        pass

    # -------------------------------------------------------------
    # 4. Patch aiohttp.ClientSession._request (if aiohttp is installed)
    # -------------------------------------------------------------
    try:
        import aiohttp
        _ORIGINAL_AIOHTTP_REQUEST = aiohttp.ClientSession._request

        async def patched_aiohttp_request(session, method, str_or_url, *args, **kwargs):
            try:
                if hasattr(session, "_build_url"):
                    raw_url = str(session._build_url(str_or_url))
                else:
                    base = getattr(session, "_base_url", None)
                    raw_url = urljoin(str(base), str(str_or_url)) if base else str(str_or_url)
            except Exception:
                raw_url = str(str_or_url)

            if _should_skip(raw_url):
                return await _ORIGINAL_AIOHTTP_REQUEST(session, method, str_or_url, *args, **kwargs)

            trace_id, child_span_id, parent_span_id, tp_header, start_time = _begin_client_call()

            # Combine session-level and per-request headers without mutating caller dicts
            merged_headers: Dict[str, Any] = {}
            session_headers = getattr(session, "headers", None)
            if session_headers:
                for k, v in session_headers.items():
                    merged_headers[str(k)] = v

            req_headers = kwargs.get("headers")
            if req_headers:
                if isinstance(req_headers, dict) or hasattr(req_headers, "items"):
                    for k, v in req_headers.items():
                        merged_headers[str(k)] = v
                else:
                    for k, v in req_headers:
                        merged_headers[str(k)] = v

            _inject_mapping_headers(merged_headers, tp_header, trace_id)
            kwargs["headers"] = merged_headers

            req_body = kwargs["json"] if "json" in kwargs and kwargs["json"] is not None else kwargs.get("data")
            status_code = None
            error_info: Optional[SpanError] = None

            try:
                resp = await _ORIGINAL_AIOHTTP_REQUEST(session, method, str_or_url, *args, **kwargs)
                status_code = getattr(resp, "status", None)
                return resp
            except Exception as exc:
                error_info = SpanError(
                    name=type(exc).__name__,
                    message=str(exc),
                    stack=traceback.format_exc()
                )
                raise
            finally:
                _enqueue_client_span(
                    exporter=exporter,
                    service_name=service_name,
                    runtime=runtime,
                    trace_id=trace_id,
                    span_id=child_span_id,
                    parent_span_id=parent_span_id,
                    method=method,
                    raw_url=raw_url,
                    start_time=start_time,
                    status_code=status_code,
                    headers=merged_headers,
                    body=req_body,
                    error_info=error_info,
                    max_body_bytes=max_body_bytes,
                    redacted_keys=redacted_keys,
                )

        aiohttp.ClientSession._request = patched_aiohttp_request
    except ImportError:
        pass


def unpatch_http_clients() -> None:
    """Restores original HTTP client implementations."""
    global _IS_PATCHED, _ORIGINAL_URLOPEN, _ORIGINAL_REQUESTS_SEND
    global _ORIGINAL_HTTPX_SEND, _ORIGINAL_HTTPX_ASYNC_SEND, _ORIGINAL_AIOHTTP_REQUEST

    if not _IS_PATCHED:
        return

    if _ORIGINAL_URLOPEN:
        urllib.request.urlopen = _ORIGINAL_URLOPEN
        _ORIGINAL_URLOPEN = None

    try:
        import requests.sessions
        if _ORIGINAL_REQUESTS_SEND:
            requests.sessions.Session.send = _ORIGINAL_REQUESTS_SEND
            _ORIGINAL_REQUESTS_SEND = None
    except ImportError:
        pass

    try:
        import httpx
        if _ORIGINAL_HTTPX_SEND:
            httpx.Client.send = _ORIGINAL_HTTPX_SEND
            _ORIGINAL_HTTPX_SEND = None
        if _ORIGINAL_HTTPX_ASYNC_SEND and hasattr(httpx, "AsyncClient"):
            httpx.AsyncClient.send = _ORIGINAL_HTTPX_ASYNC_SEND
            _ORIGINAL_HTTPX_ASYNC_SEND = None
    except ImportError:
        pass

    try:
        import aiohttp
        if _ORIGINAL_AIOHTTP_REQUEST:
            aiohttp.ClientSession._request = _ORIGINAL_AIOHTTP_REQUEST
            _ORIGINAL_AIOHTTP_REQUEST = None
    except ImportError:
        pass

    _IS_PATCHED = False
