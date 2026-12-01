"""
PyMongo Command Monitoring Auto-Instrumentation for Doomwatch Python SDK.
"""

import sys
import threading
import time
from dataclasses import dataclass
from typing import Any, Dict, Optional

from ..context import get_active_span, get_active_trace_context
from ..db_sanitizer import sanitize_mongo_filter
from ..exporter import DoomwatchExporter
from ..types import DatabaseData, Span, SpanError
from ..w3c import generate_span_id, generate_trace_id

try:
    from pymongo.monitoring import CommandListener as _PyMongoCommandListenerBase
except ImportError:
    _PyMongoCommandListenerBase = object


@dataclass
class _InFlightMongoCommand:
    start_time_ms: int
    trace_id: str
    parent_span_id: Optional[str]
    child_span_id: str
    operation: str
    collection: str
    db_name: Optional[str]
    statement: str


class DoomwatchPyMongoListener(_PyMongoCommandListenerBase):
    """
    PyMongo CommandListener that captures MongoDB command spans with
    sanitized BSON filters and links them to the active ambient trace context.
    """

    def __init__(
        self,
        service_name: str,
        exporter: DoomwatchExporter,
        max_statement_bytes: int = 2048,
    ) -> None:
        self.service_name = service_name
        self.exporter = exporter
        self.max_statement_bytes = max_statement_bytes
        self.runtime = f"python-{sys.version.split()[0]}"
        self._lock = threading.Lock()
        self._in_flight: Dict[Any, _InFlightMongoCommand] = {}

    def started(self, event: Any) -> None:
        try:
            active_ctx = get_active_trace_context()
            parent_span = get_active_span()
            trace_id = active_ctx.trace_id if active_ctx else generate_trace_id()
            parent_span_id = (
                parent_span.span_id
                if parent_span
                else (active_ctx.span_id if active_ctx else None)
            )
            child_span_id = generate_span_id()

            operation = getattr(event, "command_name", None) or "command"
            command = getattr(event, "command", None) or {}
            db_name = getattr(event, "database_name", None)

            collection_raw = None
            if isinstance(command, dict):
                collection_raw = command.get(operation) or command.get("collection")
            collection = (
                collection_raw
                if isinstance(collection_raw, str) and collection_raw
                else (db_name or "unknown")
            )

            statement = sanitize_mongo_filter(command, self.max_statement_bytes)
            req_id = getattr(event, "request_id", id(event))

            with self._lock:
                self._in_flight[req_id] = _InFlightMongoCommand(
                    start_time_ms=int(time.time() * 1000),
                    trace_id=trace_id,
                    parent_span_id=parent_span_id,
                    child_span_id=child_span_id,
                    operation=operation,
                    collection=collection,
                    db_name=db_name,
                    statement=statement,
                )
        except Exception:
            # Fail-open: never break host database calls
            pass

    def succeeded(self, event: Any) -> None:
        try:
            req_id = getattr(event, "request_id", id(event))
            with self._lock:
                pending = self._in_flight.pop(req_id, None)
            if not pending:
                return

            end_time = int(time.time() * 1000)
            duration_micros = getattr(event, "duration_micros", None)
            duration_ms = (
                max(0, round(duration_micros / 1000.0))
                if duration_micros is not None
                else max(0, end_time - pending.start_time_ms)
            )

            reply = getattr(event, "reply", None)
            rows_affected = None
            if isinstance(reply, dict):
                n_val = reply.get("n")
                if n_val is None:
                    n_val = reply.get("nModified")
                if isinstance(n_val, int):
                    rows_affected = n_val
                elif reply.get("ok") == 1:
                    cursor = reply.get("cursor")
                    if isinstance(cursor, dict) and isinstance(
                        cursor.get("firstBatch"), list
                    ):
                        rows_affected = len(cursor["firstBatch"])

            span = Span(
                trace_id=pending.trace_id,
                span_id=pending.child_span_id,
                parent_span_id=pending.parent_span_id,
                service_name=self.service_name,
                runtime=self.runtime,
                span_kind="CLIENT",
                name=f"mongodb: {pending.operation} {pending.collection}",
                start_time_unix_ms=pending.start_time_ms,
                end_time_unix_ms=pending.start_time_ms + duration_ms,
                duration_ms=duration_ms,
                db=DatabaseData(
                    system="mongodb",
                    name=pending.db_name,
                    operation=pending.operation,
                    collection_or_table=pending.collection,
                    statement=pending.statement,
                    rows_affected=rows_affected,
                ),
            )
            self.exporter.enqueue(span)
        except Exception:
            pass

    def failed(self, event: Any) -> None:
        try:
            req_id = getattr(event, "request_id", id(event))
            with self._lock:
                pending = self._in_flight.pop(req_id, None)
            if not pending:
                return

            end_time = int(time.time() * 1000)
            duration_micros = getattr(event, "duration_micros", None)
            duration_ms = (
                max(0, round(duration_micros / 1000.0))
                if duration_micros is not None
                else max(0, end_time - pending.start_time_ms)
            )

            failure = getattr(event, "failure", None)
            error_info = None
            if failure is not None:
                if isinstance(failure, dict):
                    error_info = SpanError(
                        name=str(failure.get("codeName") or "MongoError"),
                        message=str(failure.get("errmsg") or failure),
                    )
                else:
                    error_info = SpanError(
                        name=type(failure).__name__,
                        message=str(failure),
                    )

            span = Span(
                trace_id=pending.trace_id,
                span_id=pending.child_span_id,
                parent_span_id=pending.parent_span_id,
                service_name=self.service_name,
                runtime=self.runtime,
                span_kind="CLIENT",
                name=f"mongodb: {pending.operation} {pending.collection}",
                start_time_unix_ms=pending.start_time_ms,
                end_time_unix_ms=pending.start_time_ms + duration_ms,
                duration_ms=duration_ms,
                db=DatabaseData(
                    system="mongodb",
                    name=pending.db_name,
                    operation=pending.operation,
                    collection_or_table=pending.collection,
                    statement=pending.statement,
                ),
                error=error_info,
            )
            self.exporter.enqueue(span)
        except Exception:
            pass


_REGISTERED_LISTENER: Optional[DoomwatchPyMongoListener] = None


def patch_pymongo(
    service_name: str,
    exporter: DoomwatchExporter,
    max_statement_bytes: int = 2048,
) -> Optional[DoomwatchPyMongoListener]:
    """Registers a global DoomwatchPyMongoListener if pymongo is installed."""
    global _REGISTERED_LISTENER
    if _REGISTERED_LISTENER is not None:
        return _REGISTERED_LISTENER
    try:
        import pymongo.monitoring

        listener = DoomwatchPyMongoListener(
            service_name=service_name,
            exporter=exporter,
            max_statement_bytes=max_statement_bytes,
        )
        pymongo.monitoring.register(listener)
        _REGISTERED_LISTENER = listener
        return listener
    except ImportError:
        return None
    except Exception:
        return None


def unpatch_pymongo() -> None:
    """Clears local listener reference (pymongo global registry is process-wide)."""
    global _REGISTERED_LISTENER
    _REGISTERED_LISTENER = None
