"""
Query Sanitization and PII Masking Utilities for Databases and Caches (Python SDK).
Mirrors @doomwatch/core db-sanitizer.ts.
"""

import json
import re
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Optional, Sequence


@dataclass
class SqlSanitizeResult:
    statement: str
    operation: str
    table: Optional[str] = None


@dataclass
class RedisSanitizeResult:
    statement: str
    operation: str
    key: Optional[str] = None


@dataclass
class MemcachedSanitizeResult:
    statement: str
    operation: str
    key: Optional[str] = None


_UUID_RE = re.compile(
    r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b"
)
_HEX_RE = re.compile(r"\b0x[0-9a-fA-F]+\b")
_SINGLE_QUOTE_RE = re.compile(r"'(?:[^'\\]|\\.)*'")
_DOUBLE_QUOTE_RE = re.compile(r'"(?:[^"\\]|\\.)*"')
_NUM_RE = re.compile(r"(?<=[=<>!,\s(])\b\d+(?:\.\d+)?\b(?=[,\s);]|$)")
_BLOCK_COMMENT_RE = re.compile(r"/\*[\s\S]*?\*/")
_LINE_COMMENT_RE = re.compile(r"--[^\r\n]*")


def _truncate_utf8(text: str, max_bytes: int) -> str:
    encoded = text.encode("utf-8", errors="replace")
    if len(encoded) <= max_bytes:
        return text
    truncated = encoded[:max_bytes].decode("utf-8", errors="ignore")
    return truncated + "... [TRUNCATED]"


def sanitize_sql_query(sql: str, max_bytes: int = 2048) -> SqlSanitizeResult:
    """
    Strips comments, parameterizes literals (strings, numbers, UUIDs, hex),
    normalizes whitespace, and truncates SQL statements.
    """
    if not sql or not isinstance(sql, str):
        return SqlSanitizeResult(statement="", operation="UNKNOWN")

    text = sql[: max_bytes * 2] if len(sql) > max_bytes * 2 else sql

    # 1. Strip SQL comments
    text = _BLOCK_COMMENT_RE.sub(" ", text)
    text = _LINE_COMMENT_RE.sub(" ", text)

    # 2. Extract operation & table before parameterization
    trimmed = text.strip()
    first_word = re.match(r"^([a-zA-Z]+)", trimmed)
    operation = first_word.group(1).upper() if first_word else "SQL"

    table: Optional[str] = None
    if re.match(r"^SELECT\b", trimmed, re.IGNORECASE):
        m = re.search(r'\bFROM\s+["`]?([a-zA-Z0-9_$.]+)["`]?', trimmed, re.IGNORECASE)
        if m:
            table = m.group(1)
    elif re.match(r"^INSERT\s+INTO\b", trimmed, re.IGNORECASE):
        m = re.search(
            r'\bINSERT\s+INTO\s+["`]?([a-zA-Z0-9_$.]+)["`]?', trimmed, re.IGNORECASE
        )
        if m:
            table = m.group(1)
    elif re.match(r"^UPDATE\b", trimmed, re.IGNORECASE):
        m = re.search(r'\bUPDATE\s+["`]?([a-zA-Z0-9_$.]+)["`]?', trimmed, re.IGNORECASE)
        if m:
            table = m.group(1)
    elif re.match(r"^DELETE\s+FROM\b", trimmed, re.IGNORECASE):
        m = re.search(
            r'\bDELETE\s+FROM\s+["`]?([a-zA-Z0-9_$.]+)["`]?', trimmed, re.IGNORECASE
        )
        if m:
            table = m.group(1)
    elif re.match(r"^(?:CREATE|DROP|ALTER|TRUNCATE)\s+TABLE\b", trimmed, re.IGNORECASE):
        m = re.search(r'\bTABLE\s+["`]?([a-zA-Z0-9_$.]+)["`]?', trimmed, re.IGNORECASE)
        if m:
            table = m.group(1)

    # 3. Parameterize UUIDs, string literals, hex values, numbers
    text = _UUID_RE.sub("?", text)
    text = _SINGLE_QUOTE_RE.sub("?", text)
    text = _DOUBLE_QUOTE_RE.sub("?", text)
    text = _HEX_RE.sub("?", text)
    text = _NUM_RE.sub("?", text)

    # 4. Collapse whitespace & truncate
    text = re.sub(r"\s+", " ", text).strip()
    text = _truncate_utf8(text, max_bytes)

    return SqlSanitizeResult(statement=text, operation=operation, table=table)


def sanitize_mongo_filter(obj: Any, max_bytes: int = 2048) -> str:
    """
    Recursively masks sensitive leaf values in MongoDB filter/command objects
    while preserving query operators ($in, $gt, $and, etc.) and schema keys.
    """
    if obj is None:
        return "{}"

    if isinstance(obj, str):
        try:
            obj = json.loads(obj)
        except Exception:
            return _truncate_utf8(obj, max_bytes)

    def _mask(val: Any) -> Any:
        if val is None:
            return None
        if isinstance(val, (str, int, float, bool)):
            return "?"
        if isinstance(val, (date, datetime, bytes, bytearray)):
            return "?"
        if type(val).__name__ == "ObjectId":
            return "?"
        if isinstance(val, (list, tuple)):
            return [_mask(item) for item in val]
        if isinstance(val, dict):
            sanitized = {}
            for key, value in val.items():
                k_str = str(key)
                if k_str.startswith("$"):
                    sanitized[k_str] = _mask(value)
                elif isinstance(value, dict):
                    sanitized[k_str] = _mask(value)
                elif isinstance(value, (list, tuple)):
                    sanitized[k_str] = [_mask(item) for item in value]
                else:
                    sanitized[k_str] = "?"
            return sanitized
        return "?"

    try:
        masked = _mask(obj)
        serialized = json.dumps(masked, separators=(",", ":"))
        return _truncate_utf8(serialized, max_bytes)
    except Exception:
        return '{ "?" }'


def sanitize_redis_command(
    command: str, args: Sequence[Any] = (), max_bytes: int = 2048
) -> RedisSanitizeResult:
    """
    Sanitizes Redis commands by retaining command names and keys while
    redacting sensitive payload values (SET, HSET, LPUSH, AUTH, etc.).
    """
    operation = (command or "COMMAND").upper()

    def _to_str(arg: Any) -> str:
        if isinstance(arg, (bytes, bytearray)):
            try:
                return arg.decode("utf-8")
            except Exception:
                return "<Buffer>"
        if isinstance(arg, (dict, list, tuple)):
            try:
                return json.dumps(arg)
            except Exception:
                return "[Object]"
        return str(arg)

    str_args = [_to_str(a) for a in args]
    key = str_args[0] if str_args else None
    safe_args = []

    if operation == "AUTH":
        safe_args.append("[REDACTED]")
    elif operation in ("SET", "SETNX", "SETEX", "PSETEX"):
        if len(str_args) > 0:
            safe_args.append(str_args[0])
        if len(str_args) > 1:
            safe_args.append("[REDACTED]")
        i = 2
        while i < len(str_args):
            arg = str_args[i]
            if arg.upper() in ("EX", "PX", "NX", "XX", "KEEPTTL"):
                safe_args.append(arg)
                if i + 1 < len(str_args):
                    i += 1
                    safe_args.append(str_args[i])
            i += 1
    elif operation in ("HSET", "HMSET"):
        if len(str_args) > 0:
            safe_args.append(str_args[0])
        for i in range(1, len(str_args), 2):
            safe_args.append(str_args[i])
            if i + 1 < len(str_args):
                safe_args.append("[REDACTED]")
    elif operation in ("LPUSH", "RPUSH", "SADD", "ZADD"):
        if len(str_args) > 0:
            safe_args.append(str_args[0])
        for _ in range(1, len(str_args)):
            safe_args.append("[REDACTED]")
    else:
        safe_args.extend(str_args)

    statement = f"{operation} {' '.join(safe_args)}".strip()
    statement = _truncate_utf8(statement, max_bytes)
    return RedisSanitizeResult(statement=statement, operation=operation, key=key)


def sanitize_memcached_command(
    command: str, key_or_keys: Any = None, max_bytes: int = 2048
) -> MemcachedSanitizeResult:
    """
    Sanitizes Memcached commands by retaining command names and keys
    while redacting cached values (SET, ADD, REPLACE, APPEND, PREPEND, CAS).
    """
    operation = (command or "COMMAND").upper()
    if isinstance(key_or_keys, (list, tuple)):
        keys = [
            k.decode("utf-8", errors="replace") if isinstance(k, (bytes, bytearray)) else str(k)
            for k in key_or_keys
        ]
    elif key_or_keys is not None:
        keys = [
            key_or_keys.decode("utf-8", errors="replace")
            if isinstance(key_or_keys, (bytes, bytearray))
            else str(key_or_keys)
        ]
    else:
        keys = []

    primary_key = keys[0] if keys else None
    write_ops = {"SET", "ADD", "REPLACE", "APPEND", "PREPEND", "CAS"}
    if operation in write_ops:
        statement = (
            f"{operation} {primary_key} [REDACTED]"
            if primary_key
            else f"{operation} [REDACTED]"
        )
    else:
        statement = f"{operation} {' '.join(keys)}".strip() if keys else operation

    statement = _truncate_utf8(statement, max_bytes)
    return MemcachedSanitizeResult(
        statement=statement, operation=operation, key=primary_key
    )
