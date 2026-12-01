"""
Memcached (pymemcache / python-memcached) Auto-Instrumentation for Doomwatch Python SDK.
"""

import functools
import sys
import time
import traceback
from typing import Any, List, Optional, Tuple

from ..context import get_active_span, get_active_trace_context
from ..db_sanitizer import sanitize_memcached_command
from ..exporter import DoomwatchExporter
from ..types import DatabaseData, Span, SpanError
from ..w3c import generate_span_id, generate_trace_id

_PATCHED_MEMCACHED_METHODS: List[Tuple[Any, str, Any]] = []

_MEMCACHED_METHODS = (
    "get",
    "get_many",
    "get_multi",
    "gets",
    "set",
    "add",
    "replace",
    "append",
    "prepend",
    "cas",
    "delete",
    "incr",
    "decr",
    "touch",
)


def _evaluate_cache_hit(operation: str, result: Any) -> Optional[bool]:
    if operation in ("GET", "GETS"):
        return result is not None
    if operation in ("GET_MANY", "GET_MULTI"):
        return bool(isinstance(result, dict) and len(result) > 0)
    return None


def instrument_memcached_client(
    target: Any,
    service_name: str,
    exporter: DoomwatchExporter,
    max_statement_bytes: int = 2048,
) -> Any:
    """
    Wraps Memcached command methods on a pymemcache / python-memcached
    client class or instance.
    """
    if target is None or getattr(target, "_doomwatch_memcached_patched", False):
        return target

    is_bound = not isinstance(target, type)
    wrapped_any = False

    for method_name in _MEMCACHED_METHODS:
        orig_method = getattr(target, method_name, None)
        if not callable(orig_method):
            continue

        @functools.wraps(orig_method)
        def _wrapped(*args, __orig=orig_method, __op=method_name, __bound=is_bound, **kwargs):
            cmd_args = args if __bound else args[1:]
            key_arg = cmd_args[0] if cmd_args else kwargs.get("key") or kwargs.get("keys")
            sanitized = sanitize_memcached_command(__op, key_arg, max_statement_bytes)

            active_ctx = get_active_trace_context()
            parent_span = get_active_span()
            trace_id = active_ctx.trace_id if active_ctx else generate_trace_id()
            parent_span_id = (
                parent_span.span_id
                if parent_span
                else (active_ctx.span_id if active_ctx else None)
            )
            child_span_id = generate_span_id()
            start_time_ms = int(time.time() * 1000)

            caught_err: Optional[BaseException] = None
            res: Any = None
            try:
                res = __orig(*args, **kwargs)
                return res
            except BaseException as exc:
                caught_err = exc
                raise
            finally:
                try:
                    end_time_ms = int(time.time() * 1000)
                    duration_ms = max(0, end_time_ms - start_time_ms)
                    err_info = (
                        SpanError(
                            name=type(caught_err).__name__,
                            message=str(caught_err),
                            stack=traceback.format_exc(),
                        )
                        if caught_err is not None
                        else None
                    )
                    span = Span(
                        trace_id=trace_id,
                        span_id=child_span_id,
                        parent_span_id=parent_span_id,
                        service_name=service_name,
                        runtime=f"python-{sys.version.split()[0]}",
                        span_kind="CLIENT",
                        name=f"memcached: {sanitized.operation}"
                        + (f" {sanitized.key}" if sanitized.key else ""),
                        start_time_unix_ms=start_time_ms,
                        end_time_unix_ms=end_time_ms,
                        duration_ms=duration_ms,
                        db=DatabaseData(
                            system="memcached",
                            operation=sanitized.operation,
                            collection_or_table=sanitized.key,
                            statement=sanitized.statement,
                            cache_hit=(
                                _evaluate_cache_hit(sanitized.operation, res)
                                if caught_err is None
                                else None
                            ),
                        ),
                        error=err_info,
                    )
                    exporter.enqueue(span)
                except Exception:
                    pass

        try:
            setattr(target, method_name, _wrapped)
            _PATCHED_MEMCACHED_METHODS.append((target, method_name, orig_method))
            wrapped_any = True
        except Exception:
            pass

    if wrapped_any:
        try:
            setattr(target, "_doomwatch_memcached_patched", True)
        except Exception:
            pass
    return target


def patch_memcached(
    service_name: str,
    exporter: DoomwatchExporter,
    max_statement_bytes: int = 2048,
) -> None:
    """Auto-patches installed pymemcache and python-memcached client classes."""
    try:
        from pymemcache.client.base import Client as PymemcacheClient

        instrument_memcached_client(
            PymemcacheClient,
            service_name=service_name,
            exporter=exporter,
            max_statement_bytes=max_statement_bytes,
        )
    except ImportError:
        pass
    except Exception:
        pass

    try:
        import memcache

        if hasattr(memcache, "Client"):
            instrument_memcached_client(
                memcache.Client,
                service_name=service_name,
                exporter=exporter,
                max_statement_bytes=max_statement_bytes,
            )
    except ImportError:
        pass
    except Exception:
        pass


def unpatch_memcached() -> None:
    """Restores original methods on patched Memcached targets."""
    for target, method_name, orig in _PATCHED_MEMCACHED_METHODS:
        try:
            setattr(target, method_name, orig)
            if hasattr(target, "_doomwatch_memcached_patched"):
                delattr(target, "_doomwatch_memcached_patched")
        except Exception:
            pass
    _PATCHED_MEMCACHED_METHODS.clear()
