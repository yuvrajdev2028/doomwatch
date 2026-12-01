"""
SQL (SQLAlchemy, Psycopg, PyMySQL) Auto-Instrumentation for Doomwatch Python SDK.
"""

import functools
import sys
import time
import traceback
from typing import Any, Callable, List, Optional, Tuple

from ..context import get_active_span, get_active_trace_context
from ..db_sanitizer import sanitize_sql_query
from ..exporter import DoomwatchExporter
from ..types import DatabaseData, Span, SpanError
from ..w3c import generate_span_id, generate_trace_id

_SQLALCHEMY_LISTENERS: List[Tuple[Any, str, Callable]] = []
_PATCHED_MODULES: List[Tuple[Any, str, Any]] = []


def _detect_sql_system(dialect_or_dsn: Optional[str]) -> str:
    if not dialect_or_dsn:
        return "postgresql"
    lowered = str(dialect_or_dsn).lower()
    if "mysql" in lowered or "mariadb" in lowered:
        return "mysql"
    if "postgres" in lowered or "psycopg" in lowered:
        return "postgresql"
    return "postgresql"


def _record_sql_span(
    exporter: DoomwatchExporter,
    service_name: str,
    system: str,
    sql: str,
    start_time_ms: int,
    trace_id: str,
    parent_span_id: Optional[str],
    child_span_id: str,
    max_statement_bytes: int,
    rows_affected: Optional[int] = None,
    db_name: Optional[str] = None,
    error: Optional[BaseException] = None,
) -> None:
    try:
        end_time_ms = int(time.time() * 1000)
        duration_ms = max(0, end_time_ms - start_time_ms)
        sanitized = sanitize_sql_query(sql, max_statement_bytes)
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
            name=f"{system}: {sanitized.operation}"
            + (f" {sanitized.table}" if sanitized.table else ""),
            start_time_unix_ms=start_time_ms,
            end_time_unix_ms=end_time_ms,
            duration_ms=duration_ms,
            db=DatabaseData(
                system=system,
                name=db_name,
                operation=sanitized.operation,
                collection_or_table=sanitized.table,
                statement=sanitized.statement,
                rows_affected=rows_affected if isinstance(rows_affected, int) and rows_affected >= 0 else None,
            ),
            error=error_info,
        )
        exporter.enqueue(span)
    except Exception:
        # Fail-open
        pass


def instrument_sqlalchemy_engine(
    engine_or_class: Any,
    service_name: str,
    exporter: DoomwatchExporter,
    max_statement_bytes: int = 2048,
) -> bool:
    """
    Attaches Doomwatch SQLAlchemy event hooks (`before_cursor_execute`,
    `after_cursor_execute`, `handle_error`) to an Engine instance or Engine class.
    """
    try:
        from sqlalchemy import event

        if getattr(engine_or_class, "_doomwatch_patched", False):
            return True

        def before_cursor_execute(conn, cursor, statement, parameters, context, executemany):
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
                start_time_ms = int(time.time() * 1000)

                dialect_name = getattr(getattr(conn, "dialect", None), "name", None)
                db_name = getattr(getattr(getattr(conn, "engine", None), "url", None), "database", None)

                info = getattr(conn, "info", None)
                if isinstance(info, dict):
                    stack = info.setdefault("_doomwatch_sql_stack", [])
                    stack.append(
                        (
                            start_time_ms,
                            trace_id,
                            parent_span_id,
                            child_span_id,
                            _detect_sql_system(dialect_name),
                            db_name,
                            statement,
                        )
                    )
            except Exception:
                pass

        def after_cursor_execute(conn, cursor, statement, parameters, context, executemany):
            try:
                info = getattr(conn, "info", None)
                if not isinstance(info, dict):
                    return
                stack = info.get("_doomwatch_sql_stack")
                if not stack:
                    return
                (
                    start_time_ms,
                    trace_id,
                    parent_span_id,
                    child_span_id,
                    system,
                    db_name,
                    stmt,
                ) = stack.pop()
                rows = getattr(cursor, "rowcount", None)
                _record_sql_span(
                    exporter=exporter,
                    service_name=service_name,
                    system=system,
                    sql=stmt or statement,
                    start_time_ms=start_time_ms,
                    trace_id=trace_id,
                    parent_span_id=parent_span_id,
                    child_span_id=child_span_id,
                    max_statement_bytes=max_statement_bytes,
                    rows_affected=rows,
                    db_name=db_name,
                )
            except Exception:
                pass

        def handle_error(exception_context):
            try:
                conn = getattr(exception_context, "connection", None)
                info = getattr(conn, "info", None) if conn is not None else None
                if not isinstance(info, dict):
                    return
                stack = info.get("_doomwatch_sql_stack")
                if not stack:
                    return
                (
                    start_time_ms,
                    trace_id,
                    parent_span_id,
                    child_span_id,
                    system,
                    db_name,
                    stmt,
                ) = stack.pop()
                err = getattr(exception_context, "original_exception", None) or getattr(
                    exception_context, "sqlalchemy_exception", None
                )
                _record_sql_span(
                    exporter=exporter,
                    service_name=service_name,
                    system=system,
                    sql=stmt or getattr(exception_context, "statement", "") or "",
                    start_time_ms=start_time_ms,
                    trace_id=trace_id,
                    parent_span_id=parent_span_id,
                    child_span_id=child_span_id,
                    max_statement_bytes=max_statement_bytes,
                    db_name=db_name,
                    error=err,
                )
            except Exception:
                pass

        event.listen(engine_or_class, "before_cursor_execute", before_cursor_execute)
        event.listen(engine_or_class, "after_cursor_execute", after_cursor_execute)
        event.listen(engine_or_class, "handle_error", handle_error)

        _SQLALCHEMY_LISTENERS.append(
            (engine_or_class, "before_cursor_execute", before_cursor_execute)
        )
        _SQLALCHEMY_LISTENERS.append(
            (engine_or_class, "after_cursor_execute", after_cursor_execute)
        )
        _SQLALCHEMY_LISTENERS.append((engine_or_class, "handle_error", handle_error))

        try:
            setattr(engine_or_class, "_doomwatch_patched", True)
        except Exception:
            pass
        return True
    except ImportError:
        return False
    except Exception:
        return False


class _DoomwatchCursorProxy:
    """Transparent proxy for read-only C-extension DB-API cursors (e.g. psycopg2, sqlite3)."""

    def __init__(
        self,
        cursor: Any,
        service_name: str,
        exporter: DoomwatchExporter,
        system: str,
        db_name: Optional[str],
        max_statement_bytes: int,
    ) -> None:
        self._cursor = cursor
        self._service_name = service_name
        self._exporter = exporter
        self._system = system
        self._db_name = db_name
        self._max_statement_bytes = max_statement_bytes
        self._doomwatch_cursor_patched = True

    def execute(self, sql: Any, *args: Any, **kwargs: Any) -> Any:
        return self._run("execute", sql, *args, **kwargs)

    def executemany(self, sql: Any, *args: Any, **kwargs: Any) -> Any:
        return self._run("executemany", sql, *args, **kwargs)

    def _run(self, method_name: str, sql: Any, *args: Any, **kwargs: Any) -> Any:
        sql_text = sql.decode("utf-8", errors="replace") if isinstance(sql, bytes) else str(sql)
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
        try:
            return getattr(self._cursor, method_name)(sql, *args, **kwargs)
        except BaseException as exc:
            caught_err = exc
            raise
        finally:
            rows = getattr(self._cursor, "rowcount", None)
            _record_sql_span(
                exporter=self._exporter,
                service_name=self._service_name,
                system=self._system,
                sql=sql_text,
                start_time_ms=start_time_ms,
                trace_id=trace_id,
                parent_span_id=parent_span_id,
                child_span_id=child_span_id,
                max_statement_bytes=self._max_statement_bytes,
                rows_affected=rows,
                db_name=self._db_name,
                error=caught_err,
            )

    def __iter__(self):
        return iter(self._cursor)

    def __enter__(self):
        self._cursor.__enter__()
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        return self._cursor.__exit__(exc_type, exc_val, exc_tb)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._cursor, name)


class _DoomwatchConnectionProxy:
    """Transparent proxy for read-only C-extension DB-API connections."""

    def __init__(
        self,
        connection: Any,
        service_name: str,
        exporter: DoomwatchExporter,
        system: str,
        db_name: Optional[str],
        max_statement_bytes: int,
    ) -> None:
        self._connection = connection
        self._service_name = service_name
        self._exporter = exporter
        self._system = system
        self._db_name = db_name
        self._max_statement_bytes = max_statement_bytes
        self._doomwatch_conn_patched = True

    def cursor(self, *args: Any, **kwargs: Any) -> Any:
        cur = self._connection.cursor(*args, **kwargs)
        return instrument_sql_cursor(
            cur,
            service_name=self._service_name,
            exporter=self._exporter,
            system=self._system,
            db_name=self._db_name,
            max_statement_bytes=self._max_statement_bytes,
        )

    def execute(self, sql: Any, *args: Any, **kwargs: Any) -> Any:
        # Some DB-API connections (like sqlite3, psycopg3) expose conn.execute() directly
        cur = self.cursor()
        return cur.execute(sql, *args, **kwargs)

    def __enter__(self):
        self._connection.__enter__()
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        return self._connection.__exit__(exc_type, exc_val, exc_tb)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._connection, name)


def instrument_sql_cursor(
    cursor: Any,
    service_name: str,
    exporter: DoomwatchExporter,
    system: str = "postgresql",
    db_name: Optional[str] = None,
    max_statement_bytes: int = 2048,
) -> Any:
    """
    Wraps a DB-API 2.0 cursor (or cursor class) `execute` / `executemany` methods.
    Works with psycopg2, psycopg (v3), pymysql, sqlite3, or custom mock cursors.
    """
    if cursor is None or getattr(cursor, "_doomwatch_cursor_patched", False):
        return cursor

    for method_name in ("execute", "executemany"):
        orig_method = getattr(cursor, method_name, None)
        if not callable(orig_method):
            continue

        @functools.wraps(orig_method)
        def _wrapped(self_or_query, *args, __orig=orig_method, __is_bound=not isinstance(cursor, type), **kwargs):
            # Handle both bound instance methods and unbound class methods
            if __is_bound:
                query = self_or_query
                call_args = (query,) + args
                target_obj = cursor
            else:
                target_obj = self_or_query
                query = args[0] if args else ""
                call_args = (self_or_query,) + args

            sql_text = query.decode("utf-8", errors="replace") if isinstance(query, bytes) else str(query)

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
            try:
                return __orig(*call_args, **kwargs)
            except BaseException as exc:
                caught_err = exc
                raise
            finally:
                rows = getattr(target_obj, "rowcount", None)
                _record_sql_span(
                    exporter=exporter,
                    service_name=service_name,
                    system=system,
                    sql=sql_text,
                    start_time_ms=start_time_ms,
                    trace_id=trace_id,
                    parent_span_id=parent_span_id,
                    child_span_id=child_span_id,
                    max_statement_bytes=max_statement_bytes,
                    rows_affected=rows,
                    db_name=db_name,
                    error=caught_err,
                )

        try:
            setattr(cursor, method_name, _wrapped)
        except (AttributeError, TypeError):
            if not isinstance(cursor, type):
                return _DoomwatchCursorProxy(
                    cursor=cursor,
                    service_name=service_name,
                    exporter=exporter,
                    system=system,
                    db_name=db_name,
                    max_statement_bytes=max_statement_bytes,
                )
            return cursor

    try:
        setattr(cursor, "_doomwatch_cursor_patched", True)
    except Exception:
        pass
    return cursor


def instrument_sql_connection(
    connection: Any,
    service_name: str,
    exporter: DoomwatchExporter,
    system: str = "postgresql",
    db_name: Optional[str] = None,
    max_statement_bytes: int = 2048,
) -> Any:
    """
    Wraps a DB-API 2.0 connection's `cursor()` factory so every cursor created
    from the connection is automatically instrumented.
    """
    if connection is None or getattr(connection, "_doomwatch_conn_patched", False):
        return connection

    orig_cursor = getattr(connection, "cursor", None)
    if callable(orig_cursor):
        @functools.wraps(orig_cursor)
        def wrapped_cursor(*args, **kwargs):
            cur = orig_cursor(*args, **kwargs)
            return instrument_sql_cursor(
                cur,
                service_name=service_name,
                exporter=exporter,
                system=system,
                db_name=db_name,
                max_statement_bytes=max_statement_bytes,
            )

        try:
            setattr(connection, "cursor", wrapped_cursor)
        except (AttributeError, TypeError):
            return _DoomwatchConnectionProxy(
                connection=connection,
                service_name=service_name,
                exporter=exporter,
                system=system,
                db_name=db_name,
                max_statement_bytes=max_statement_bytes,
            )
        try:
            setattr(connection, "_doomwatch_conn_patched", True)
        except Exception:
            pass
    return connection


def patch_sql_drivers(
    service_name: str,
    exporter: DoomwatchExporter,
    postgres: bool = True,
    mysql: bool = True,
    max_statement_bytes: int = 2048,
) -> None:
    """
    Automatically patches installed SQLAlchemy, Psycopg (psycopg2 / psycopg),
    and PyMySQL drivers.
    """
    # 1. SQLAlchemy Engine global listener
    if postgres or mysql:
        try:
            from sqlalchemy.engine import Engine

            instrument_sqlalchemy_engine(
                Engine,
                service_name=service_name,
                exporter=exporter,
                max_statement_bytes=max_statement_bytes,
            )
        except ImportError:
            pass
        except Exception:
            pass

    # 2. Psycopg2 / Psycopg (v3)
    if postgres:
        for mod_name in ("psycopg2", "psycopg"):
            try:
                mod = __import__(mod_name)
                if hasattr(mod, "connect") and not getattr(mod, "_doomwatch_patched", False):
                    orig_connect = mod.connect

                    @functools.wraps(orig_connect)
                    def patched_pg_connect(*args, __orig=orig_connect, **kwargs):
                        conn = __orig(*args, **kwargs)
                        db_name = kwargs.get("dbname") or kwargs.get("database")
                        return instrument_sql_connection(
                            conn,
                            service_name=service_name,
                            exporter=exporter,
                            system="postgresql",
                            db_name=db_name,
                            max_statement_bytes=max_statement_bytes,
                        )

                    _PATCHED_MODULES.append((mod, "connect", orig_connect))
                    mod.connect = patched_pg_connect
                    mod._doomwatch_patched = True
            except ImportError:
                pass
            except Exception:
                pass

    # 3. PyMySQL
    if mysql:
        try:
            import pymysql

            if hasattr(pymysql, "connect") and not getattr(pymysql, "_doomwatch_patched", False):
                orig_connect = pymysql.connect

                @functools.wraps(orig_connect)
                def patched_mysql_connect(*args, __orig=orig_connect, **kwargs):
                    conn = __orig(*args, **kwargs)
                    db_name = kwargs.get("db") or kwargs.get("database")
                    return instrument_sql_connection(
                        conn,
                        service_name=service_name,
                        exporter=exporter,
                        system="mysql",
                        db_name=db_name,
                        max_statement_bytes=max_statement_bytes,
                    )

                _PATCHED_MODULES.append((pymysql, "connect", orig_connect))
                pymysql.connect = patched_mysql_connect
                pymysql._doomwatch_patched = True
        except ImportError:
            pass
        except Exception:
            pass


def unpatch_sql_drivers() -> None:
    """Restores monkey-patched DB-API connect functions and removes SQLAlchemy listeners."""
    for mod, attr, orig in _PATCHED_MODULES:
        try:
            setattr(mod, attr, orig)
            if hasattr(mod, "_doomwatch_patched"):
                delattr(mod, "_doomwatch_patched")
        except Exception:
            pass
    _PATCHED_MODULES.clear()

    try:
        from sqlalchemy import event

        for target, identifier, fn in _SQLALCHEMY_LISTENERS:
            try:
                if event.contains(target, identifier, fn):
                    event.remove(target, identifier, fn)
                if hasattr(target, "_doomwatch_patched"):
                    delattr(target, "_doomwatch_patched")
            except Exception:
                pass
    except ImportError:
        pass
    _SQLALCHEMY_LISTENERS.clear()
