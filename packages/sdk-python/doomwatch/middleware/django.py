"""
Dedicated Django Middleware for Doomwatch (sync and async view support).
"""

import asyncio
import sys
import time
import traceback
from typing import Any, Callable, Dict, List, Optional

from ..context import run_in_trace_context
from ..exporter import DoomwatchExporter
from ..redact import redact_headers, sanitize_payload
from ..types import HttpData, Span, SpanError, TraceContext
from ..w3c import extract_or_generate_trace_context, format_traceparent


def _extract_django_headers(request: Any) -> Dict[str, str]:
    headers: Dict[str, str] = {}
    req_headers = getattr(request, "headers", None)
    if req_headers is not None and hasattr(req_headers, "items"):
        for k, v in req_headers.items():
            headers[str(k).lower()] = str(v)
        return headers

    meta = getattr(request, "META", None) or {}
    for k, v in meta.items():
        if k.startswith("HTTP_"):
            headers[k[5:].replace("_", "-").lower()] = str(v)
        elif k in ("CONTENT_TYPE", "CONTENT_LENGTH"):
            headers[k.replace("_", "-").lower()] = str(v)
    return headers


def _extract_django_route(request: Any, path: str) -> str:
    resolver_match = getattr(request, "resolver_match", None)
    route = getattr(resolver_match, "route", None) if resolver_match is not None else None
    if route:
        route_str = str(route)
        return route_str if route_str.startswith("/") else f"/{route_str}"
    return path


def _safe_request_body(request: Any) -> Optional[Any]:
    try:
        body = getattr(request, "body", None)
        return body if body else None
    except Exception:
        return None


def _inject_response_headers(response: Any, trace_ctx: TraceContext) -> None:
    if response is None:
        return
    tp_header = format_traceparent(trace_ctx.trace_id, trace_ctx.span_id)
    try:
        response["traceparent"] = tp_header
        response["x-tracing-id"] = trace_ctx.trace_id
    except Exception:
        headers = getattr(response, "headers", None)
        if headers is not None:
            headers["traceparent"] = tp_header
            headers["x-tracing-id"] = trace_ctx.trace_id


def _extract_response_headers(response: Any) -> Dict[str, str]:
    if response is None:
        return {}
    headers = getattr(response, "headers", None)
    if headers is not None and hasattr(headers, "items"):
        return {str(k).lower(): str(v) for k, v in headers.items()}
    if hasattr(response, "items"):
        try:
            return {str(k).lower(): str(v) for k, v in response.items()}
        except Exception:
            pass
    return {}


class DoomwatchDjangoMiddleware:
    """
    Native Django middleware supporting both synchronous and asynchronous views.

    Add to Django's MIDDLEWARE setting:
        MIDDLEWARE = [
            "doomwatch.DoomwatchDjangoMiddleware",
            ...
        ]

    Optional Django settings configuration:
        DOOMWATCH = {
            "service_name": "orders-django",
            "collector_url": "http://localhost:4000",
            "max_body_bytes": 4096,
            "redacted_keys": ["ssn"],
        }
    """

    sync_capable = True
    async_capable = True

    def __init__(
        self,
        get_response: Callable[[Any], Any],
        service_name: Optional[str] = None,
        exporter: Optional[DoomwatchExporter] = None,
        max_body_bytes: Optional[int] = None,
        redacted_keys: Optional[List[str]] = None,
    ):
        self.get_response = get_response
        self.runtime = f"python-{sys.version.split()[0]}"

        django_cfg: Dict[str, Any] = {}
        try:
            from django.conf import settings  # type: ignore

            if getattr(settings, "configured", False):
                cfg = getattr(settings, "DOOMWATCH", None)
                if isinstance(cfg, dict):
                    django_cfg = cfg
        except ImportError:
            pass

        from ..sdk import Doomwatch

        sdk = Doomwatch.get_instance()
        if sdk is None and django_cfg.get("service_name"):
            sdk = Doomwatch.init(
                service_name=django_cfg["service_name"],
                collector_url=django_cfg.get("collector_url"),
                environment=django_cfg.get("environment"),
                max_body_bytes=django_cfg.get("max_body_bytes", 4096),
                redacted_keys=django_cfg.get("redacted_keys"),
                debug=django_cfg.get("debug", False),
            )

        self.service_name = (
            service_name
            or django_cfg.get("service_name")
            or (sdk.config.service_name if sdk else "django-app")
        )
        self.exporter = exporter or (sdk.exporter if sdk else DoomwatchExporter())
        self.max_body_bytes = (
            max_body_bytes
            if max_body_bytes is not None
            else int(django_cfg.get("max_body_bytes", sdk.config.max_body_bytes if sdk else 4096))
        )
        self.redacted_keys = (
            redacted_keys
            if redacted_keys is not None
            else (django_cfg.get("redacted_keys") or (sdk.config.redacted_keys if sdk else None))
        )

        self._is_async = self._detect_async(get_response)
        if self._is_async:
            self._mark_async()

    @staticmethod
    def _detect_async(fn: Any) -> bool:
        if asyncio.iscoroutinefunction(fn):
            return True
        try:
            from asgiref.sync import iscoroutinefunction  # type: ignore

            return bool(iscoroutinefunction(fn))
        except ImportError:
            return False

    def _mark_async(self) -> None:
        try:
            from asgiref.sync import markcoroutinefunction  # type: ignore

            markcoroutinefunction(self)
        except ImportError:
            marker = getattr(getattr(asyncio, "coroutines", None), "_is_coroutine", None)
            if marker is not None:
                self._is_coroutine = marker

    def _build_span(self, request: Any) -> tuple[TraceContext, Span, int]:
        incoming_headers = _extract_django_headers(request)
        trace_ctx = extract_or_generate_trace_context(incoming_headers)

        method = str(getattr(request, "method", "GET") or "GET").upper()
        path = str(getattr(request, "path", "/") or "/")
        if hasattr(request, "get_full_path"):
            try:
                full_url = str(request.get_full_path())
            except Exception:
                full_url = path
        else:
            qs = (getattr(request, "META", None) or {}).get("QUERY_STRING", "")
            full_url = f"{path}?{qs}" if qs else path

        route = _extract_django_route(request, path)
        raw_req_body = _safe_request_body(request)
        start_time = int(time.time() * 1000)

        span = Span(
            trace_id=trace_ctx.trace_id,
            span_id=trace_ctx.span_id,
            parent_span_id=trace_ctx.parent_span_id,
            service_name=self.service_name,
            runtime=self.runtime,
            span_kind="SERVER",
            name=f"{method} {route}",
            start_time_unix_ms=start_time,
            end_time_unix_ms=0,
            duration_ms=0,
            http=HttpData(
                method=method,
                url=full_url,
                route=route,
                request_headers=redact_headers(incoming_headers),
                request_body=(
                    sanitize_payload(raw_req_body, self.max_body_bytes, self.redacted_keys)
                    if raw_req_body is not None
                    else None
                ),
            ),
        )
        return trace_ctx, span, start_time

    def _finalize_span(
        self,
        request: Any,
        response: Any,
        trace_ctx: TraceContext,
        span: Span,
        start_time: int,
        error_info: Optional[SpanError],
    ) -> None:
        end_time = int(time.time() * 1000)
        span.end_time_unix_ms = end_time
        span.duration_ms = max(0, end_time - start_time)

        status_code = 500 if error_info else getattr(response, "status_code", 200)
        if response is not None:
            _inject_response_headers(response, trace_ctx)

        if span.http:
            # Re-evaluate route after view resolution in case resolver_match was populated downstream
            resolved_route = _extract_django_route(request, span.http.route or "/")
            span.http.route = resolved_route
            span.name = f"{span.http.method} {resolved_route}"
            span.http.status_code = status_code

            resp_headers = _extract_response_headers(response)
            if resp_headers:
                span.http.response_headers = redact_headers(resp_headers)

            if response is not None and not getattr(response, "streaming", False):
                content = getattr(response, "content", None)
                if content:
                    span.http.response_body = sanitize_payload(
                        content, self.max_body_bytes, self.redacted_keys
                    )

        if error_info:
            span.error = error_info
        elif status_code >= 500:
            span.error = SpanError(
                name="HttpError",
                message=f"Request failed with HTTP status {status_code}",
            )

        self.exporter.enqueue(span)

    def __call__(self, request: Any) -> Any:
        if self._is_async:
            return self.__acall__(request)

        trace_ctx, span, start_time = self._build_span(request)
        response = None
        error_info: Optional[SpanError] = None
        try:
            with run_in_trace_context(trace_ctx, span):
                response = self.get_response(request)
                return response
        except Exception as exc:
            error_info = SpanError(
                name=type(exc).__name__,
                message=str(exc),
                stack=traceback.format_exc(),
            )
            raise
        finally:
            self._finalize_span(request, response, trace_ctx, span, start_time, error_info)

    async def __acall__(self, request: Any) -> Any:
        trace_ctx, span, start_time = self._build_span(request)
        response = None
        error_info: Optional[SpanError] = None
        try:
            with run_in_trace_context(trace_ctx, span):
                response = await self.get_response(request)
                return response
        except Exception as exc:
            error_info = SpanError(
                name=type(exc).__name__,
                message=str(exc),
                stack=traceback.format_exc(),
            )
            raise
        finally:
            self._finalize_span(request, response, trace_ctx, span, start_time, error_info)
