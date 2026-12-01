"""
Redis (redis-py) Auto-Instrumentation for Doomwatch Python SDK.
"""

import functools
import sys
import time
import traceback
from typing import Any, List, Optional, Tuple

from ..context import get_active_span, get_active_trace_context
from ..db_sanitizer import sanitize_redis_command
from ..exporter import DoomwatchExporter
from ..types import DatabaseData, Span, SpanError
from ..w3c import generate_span_id, generate_trace_id

_PATCHED_REDIS_TARGETS: List[Tuple[Any, Any]] = []


def _evaluate_cache_hit(command: str, result: Any) -> Optional[bool]:
    op = (command or "").upper()
    if op in ("GET", "HGET"):
        return result is not None
    if op in ("EXISTS", "HEXISTS"):
        return result == 1 or result is True
    return None


def _enqueue_redis_span(
    exporter: DoomwatchExporter,
    service_name: str,
    cmd_name: str,
    cmd_args: Tuple[Any, ...],
    start_time_ms: int,
    trace_id: str,
    parent_span_id: Optional[str],
    child_span_id: str,
    max_statement_bytes: int,
    result: Any = None,
    error: Optional[BaseException] = None,
) -> None:
    try:
        end_time_ms = int(time.time() * 1000)
        duration_ms = max(0, end_time_ms - start_time_ms)
        sanitized = sanitize_redis_command(cmd_name, cmd_args, max_statement_bytes)
        runtime = f"python-{sys.version.split()[0]}"

        error_info = None
        if error is not None:
            error_info = SpanError(
                name=type(error).__name__,
                message=str(error),
                stack=traceback.format_exc(),
            )

        span = Span(
            trace_id=trace_id,
            span_id=child_span_id,
            parent_span_id=parent_span_id,
            service_name=service_name,
            runtime=runtime,
            span_kind="CLIENT",
            name=f"redis: {sanitized.operation}"
            + (f" {sanitized.key}" if sanitized.key else ""),
            start_time_unix_ms=start_time_ms,
            end_time_unix_ms=end_time_ms,
            duration_ms=duration_ms,
            db=DatabaseData(
                system="redis",
                operation=sanitized.operation,
                collection_or_table=sanitized.key,
                statement=sanitized.statement,
                cache_hit=_evaluate_cache_hit(cmd_name, result) if error is None else None,
            ),
            error=error_info,
        )
        exporter.enqueue(span)
    except Exception:
        pass


def instrument_redis_client(
    target: Any,
    service_name: str,
    exporter: DoomwatchExporter,
    max_statement_bytes: int = 2048,
    is_async: bool = False,
) -> Any:
    """
    Wraps `execute_command` on a redis-py `Redis` / `StrictRedis` / `asyncio.Redis`
    class or client instance (or compatible mock).
    """
    if target is None or getattr(target, "_doomwatch_redis_patched", False):
        return target

    orig_execute = getattr(target, "execute_command", None)
    if not callable(orig_execute):
        return target

    is_bound = not isinstance(target, type)

    if is_async:
        @functools.wraps(orig_execute)
        async def async_wrapped(*args, **kwargs):
            if is_bound:
                cmd_args = args
            else:
                cmd_args = args[1:] if len(args) > 1 else ()
            cmd_name = str(cmd_args[0]) if cmd_args else "COMMAND"
            rest = cmd_args[1:] if len(cmd_args) > 1 else ()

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

            try:
                res = await orig_execute(*args, **kwargs)
                _enqueue_redis_span(
                    exporter=exporter,
                    service_name=service_name,
                    cmd_name=cmd_name,
                    cmd_args=rest,
                    start_time_ms=start_time_ms,
                    trace_id=trace_id,
                    parent_span_id=parent_span_id,
                    child_span_id=child_span_id,
                    max_statement_bytes=max_statement_bytes,
                    result=res,
                )
                return res
            except BaseException as exc:
                _enqueue_redis_span(
                    exporter=exporter,
                    service_name=service_name,
                    cmd_name=cmd_name,
                    cmd_args=rest,
                    start_time_ms=start_time_ms,
                    trace_id=trace_id,
                    parent_span_id=parent_span_id,
                    child_span_id=child_span_id,
                    max_statement_bytes=max_statement_bytes,
                    error=exc,
                )
                raise

        target.execute_command = async_wrapped
    else:
        @functools.wraps(orig_execute)
        def sync_wrapped(*args, **kwargs):
            if is_bound:
                cmd_args = args
            else:
                cmd_args = args[1:] if len(args) > 1 else ()
            cmd_name = str(cmd_args[0]) if cmd_args else "COMMAND"
            rest = cmd_args[1:] if len(cmd_args) > 1 else ()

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

            try:
                res = orig_execute(*args, **kwargs)
                _enqueue_redis_span(
                    exporter=exporter,
                    service_name=service_name,
                    cmd_name=cmd_name,
                    cmd_args=rest,
                    start_time_ms=start_time_ms,
                    trace_id=trace_id,
                    parent_span_id=parent_span_id,
                    child_span_id=child_span_id,
                    max_statement_bytes=max_statement_bytes,
                    result=res,
                )
                return res
            except BaseException as exc:
                _enqueue_redis_span(
                    exporter=exporter,
                    service_name=service_name,
                    cmd_name=cmd_name,
                    cmd_args=rest,
                    start_time_ms=start_time_ms,
                    trace_id=trace_id,
                    parent_span_id=parent_span_id,
                    child_span_id=child_span_id,
                    max_statement_bytes=max_statement_bytes,
                    error=exc,
                )
                raise

        target.execute_command = sync_wrapped

    _PATCHED_REDIS_TARGETS.append((target, orig_execute))
    try:
        setattr(target, "_doomwatch_redis_patched", True)
    except Exception:
        pass
    return target


def patch_redis(
    service_name: str,
    exporter: DoomwatchExporter,
    max_statement_bytes: int = 2048,
) -> None:
    """Auto-patches installed `redis` (sync and asyncio) client classes."""
    try:
        import redis

        instrument_redis_client(
            redis.Redis,
            service_name=service_name,
            exporter=exporter,
            max_statement_bytes=max_statement_bytes,
            is_async=False,
        )
    except ImportError:
        pass
    except Exception:
        pass

    try:
        import redis.asyncio

        instrument_redis_client(
            redis.asyncio.Redis,
            service_name=service_name,
            exporter=exporter,
            max_statement_bytes=max_statement_bytes,
            is_async=True,
        )
    except ImportError:
        pass
    except Exception:
        pass


def unpatch_redis() -> None:
    """Restores original `execute_command` on patched Redis targets."""
    for target, orig in _PATCHED_REDIS_TARGETS:
        try:
            target.execute_command = orig
            if hasattr(target, "_doomwatch_redis_patched"):
                delattr(target, "_doomwatch_redis_patched")
        except Exception:
            pass
    _PATCHED_REDIS_TARGETS.clear()
