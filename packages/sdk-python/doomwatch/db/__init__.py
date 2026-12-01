"""
Config-Driven Database & Cache Auto-Instrumentation Engine for Doomwatch Python SDK.
"""

import os
from typing import Any, Dict, Union

from ..exporter import DoomwatchExporter
from ..types import DatabaseInstrumentationConfig
from .patch_pymongo import DoomwatchPyMongoListener, patch_pymongo, unpatch_pymongo
from .patch_redis import instrument_redis_client, patch_redis, unpatch_redis
from .patch_memcached import instrument_memcached_client, patch_memcached, unpatch_memcached
from .patch_sql import (
    instrument_sql_connection,
    instrument_sql_cursor,
    instrument_sqlalchemy_engine,
    patch_sql_drivers,
    unpatch_sql_drivers,
)

_IS_DB_PATCHED = False


def resolve_db_config(
    config: Union[bool, DatabaseInstrumentationConfig, Dict[str, Any]]
) -> DatabaseInstrumentationConfig:
    env_override = os.environ.get("DOOMWATCH_INSTRUMENT_DATABASE")
    if env_override is not None and env_override.lower() in ("0", "false"):
        return DatabaseInstrumentationConfig(enabled=False)

    if isinstance(config, bool):
        return DatabaseInstrumentationConfig(enabled=config)
    if isinstance(config, DatabaseInstrumentationConfig):
        return config
    if isinstance(config, dict):
        return DatabaseInstrumentationConfig(
            enabled=config.get("enabled", True),
            mongodb=config.get("mongodb", True),
            postgres=config.get("postgres", True),
            mysql=config.get("mysql", True),
            redis=config.get("redis", True),
            memcached=config.get("memcached", True),
            max_statement_bytes=config.get("max_statement_bytes", 2048),
        )
    return DatabaseInstrumentationConfig(enabled=True)


def patch_database_drivers(
    service_name: str,
    exporter: DoomwatchExporter,
    config: Union[bool, DatabaseInstrumentationConfig, Dict[str, Any]] = True,
) -> None:
    """
    Installs auto-instrumentation hooks for PyMongo, SQLAlchemy/Psycopg/PyMySQL, and Redis.
    If disabled via config or DOOMWATCH_INSTRUMENT_DATABASE=false, returns immediately with zero overhead.
    """
    global _IS_DB_PATCHED
    resolved = resolve_db_config(config)
    if not resolved.enabled:
        return

    if _IS_DB_PATCHED:
        return
    _IS_DB_PATCHED = True

    if resolved.mongodb:
        patch_pymongo(
            service_name=service_name,
            exporter=exporter,
            max_statement_bytes=resolved.max_statement_bytes,
        )

    if resolved.postgres or resolved.mysql:
        patch_sql_drivers(
            service_name=service_name,
            exporter=exporter,
            postgres=resolved.postgres,
            mysql=resolved.mysql,
            max_statement_bytes=resolved.max_statement_bytes,
        )

    if resolved.redis:
        patch_redis(
            service_name=service_name,
            exporter=exporter,
            max_statement_bytes=resolved.max_statement_bytes,
        )

    if resolved.memcached:
        patch_memcached(
            service_name=service_name,
            exporter=exporter,
            max_statement_bytes=resolved.max_statement_bytes,
        )


def unpatch_database_drivers() -> None:
    global _IS_DB_PATCHED
    if not _IS_DB_PATCHED:
        return
    unpatch_pymongo()
    unpatch_sql_drivers()
    unpatch_redis()
    unpatch_memcached()
    _IS_DB_PATCHED = False


__all__ = [
    "DoomwatchPyMongoListener",
    "resolve_db_config",
    "patch_database_drivers",
    "unpatch_database_drivers",
    "instrument_sqlalchemy_engine",
    "instrument_sql_connection",
    "instrument_sql_cursor",
    "instrument_redis_client",
    "instrument_memcached_client",
]
