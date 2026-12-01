import asyncio
import os
import sqlite3
import unittest
from types import SimpleNamespace

from doomwatch import (
    DatabaseInstrumentationConfig,
    Doomwatch,
    DoomwatchPyMongoListener,
    instrument_memcached_client,
    instrument_redis_client,
    instrument_sql_connection,
    instrument_sql_cursor,
    sanitize_memcached_command,
    sanitize_mongo_filter,
    sanitize_redis_command,
    sanitize_sql_query,
)
from doomwatch.exporter import DoomwatchExporter


class _MockExporter(DoomwatchExporter):
    def __init__(self):
        super().__init__(collector_url="http://localhost:4000")
        self.recorded_spans = []

    def start(self) -> None:
        pass

    def shutdown(self) -> None:
        pass

    def enqueue(self, span) -> None:
        self.recorded_spans.append(span)


class TestPythonDbSanitizers(unittest.TestCase):
    def test_sql_sanitization_and_truncation(self):
        raw_sql = (
            "/* fetch user */ SELECT id, email FROM users "
            "WHERE email = 'alice@example.com' AND age > 21 -- filter\n"
            "AND uuid = 550e8400-e29b-41d4-a716-446655440000 AND flags = 0x1a2b;"
        )
        res = sanitize_sql_query(raw_sql)
        self.assertEqual(res.operation, "SELECT")
        self.assertEqual(res.table, "users")
        self.assertNotIn("alice@example.com", res.statement)
        self.assertNotIn("21", res.statement)
        self.assertNotIn("550e8400", res.statement)
        self.assertNotIn("0x1a2b", res.statement)
        self.assertNotIn("fetch user", res.statement)
        self.assertNotIn("-- filter", res.statement)
        self.assertIn("email = ?", res.statement)
        self.assertIn("age > ?", res.statement)

        long_sql = "SELECT * FROM items WHERE name = 'abc' " + ("AND x = 1 " * 300)
        truncated = sanitize_sql_query(long_sql, max_bytes=128)
        self.assertTrue(truncated.statement.endswith("... [TRUNCATED]"))

    def test_mongo_filter_sanitization(self):
        query = {
            "find": "orders",
            "filter": {
                "account_id": "acc-9921",
                "status": "active",
                "balance": {"$gt": 500},
                "tags": ["vip", "priority"],
            },
        }
        sanitized = sanitize_mongo_filter(query)
        self.assertNotIn("acc-9921", sanitized)
        self.assertNotIn("active", sanitized)
        self.assertNotIn("500", sanitized)
        self.assertNotIn("vip", sanitized)
        self.assertIn('"$gt":"?"', sanitized)
        self.assertIn('"account_id":"?"', sanitized)

    def test_redis_command_sanitization(self):
        set_res = sanitize_redis_command("SET", ["session:99", "super-secret-token", "EX", 3600])
        self.assertEqual(set_res.operation, "SET")
        self.assertEqual(set_res.key, "session:99")
        self.assertNotIn("super-secret-token", set_res.statement)
        self.assertEqual(set_res.statement, "SET session:99 [REDACTED] EX 3600")

        hset_res = sanitize_redis_command("HSET", ["user:1", "password", "hunter2", "role", "admin"])
        self.assertNotIn("hunter2", hset_res.statement)
        self.assertNotIn("admin", hset_res.statement)
        self.assertEqual(hset_res.statement, "HSET user:1 password [REDACTED] role [REDACTED]")

        auth_res = sanitize_redis_command("AUTH", ["my-redis-pass"])
        self.assertNotIn("my-redis-pass", auth_res.statement)
        self.assertEqual(auth_res.statement, "AUTH [REDACTED]")

        get_res = sanitize_redis_command("GET", ["session:99"])
        self.assertEqual(get_res.statement, "GET session:99")

    def test_memcached_command_sanitization(self):
        set_res = sanitize_memcached_command("set", "profile:42")
        self.assertEqual(set_res.operation, "SET")
        self.assertEqual(set_res.key, "profile:42")
        self.assertEqual(set_res.statement, "SET profile:42 [REDACTED]")

        get_res = sanitize_memcached_command("get", "profile:42")
        self.assertEqual(get_res.statement, "GET profile:42")


class TestPythonDbConfigAndInstrumentation(unittest.TestCase):
    def tearDown(self):
        Doomwatch.shutdown()
        os.environ.pop("DOOMWATCH_INSTRUMENT_DATABASE", None)

    def test_opt_out_disables_instrumentation(self):
        sdk = Doomwatch.init(
            service_name="py-optout",
            auto_patch_http=False,
            instrument_database=False,
        )
        self.assertFalse(sdk.config.instrument_database.enabled)

        mock_cursor = SimpleNamespace(execute=lambda sql: None, rowcount=0)
        returned = Doomwatch.instrument_sql_cursor(mock_cursor)
        self.assertIs(returned, mock_cursor)
        self.assertFalse(hasattr(mock_cursor, "_doomwatch_cursor_patched"))

    def test_env_override_disables_instrumentation(self):
        os.environ["DOOMWATCH_INSTRUMENT_DATABASE"] = "false"
        sdk = Doomwatch.init(
            service_name="py-env-optout",
            auto_patch_http=False,
            instrument_database=True,
        )
        self.assertFalse(sdk.config.instrument_database.enabled)

        mock_redis = SimpleNamespace(execute_command=lambda *a: "OK")
        Doomwatch.instrument_redis_client(mock_redis)
        self.assertFalse(hasattr(mock_redis, "_doomwatch_redis_patched"))

    def test_granular_driver_config(self):
        Doomwatch.init(
            service_name="py-granular",
            auto_patch_http=False,
            instrument_database=DatabaseInstrumentationConfig(
                enabled=True, postgres=False, mysql=True, redis=False
            ),
        )
        pg_cursor = SimpleNamespace(execute=lambda sql: None, rowcount=1)
        mysql_cursor = SimpleNamespace(execute=lambda sql: None, rowcount=1)
        redis_client = SimpleNamespace(execute_command=lambda *a: "OK")

        Doomwatch.instrument_sql_cursor(pg_cursor, system="postgresql")
        Doomwatch.instrument_sql_cursor(mysql_cursor, system="mysql")
        Doomwatch.instrument_redis_client(redis_client)

        self.assertFalse(hasattr(pg_cursor, "_doomwatch_cursor_patched"))
        self.assertTrue(getattr(mysql_cursor, "_doomwatch_cursor_patched", False))
        self.assertFalse(hasattr(redis_client, "_doomwatch_redis_patched"))

    def test_sql_connection_and_cursor_instrumentation_with_sqlite(self):
        exporter = _MockExporter()
        sdk = Doomwatch.init(
            service_name="order-py",
            auto_patch_http=False,
            instrument_database=False,
        )
        sdk.exporter = exporter

        conn = sqlite3.connect(":memory:")
        conn = instrument_sql_connection(
            conn, "order-py", exporter, system="postgresql", db_name="orders_db"
        )

        with Doomwatch.start_span("POST /orders", span_kind="SERVER") as parent_span:
            cur = conn.cursor()
            cur.execute("CREATE TABLE orders (id INTEGER PRIMARY KEY, total INTEGER)")
            cur.execute("INSERT INTO orders (id, total) VALUES (1, 250)")
            cur.execute("SELECT * FROM orders WHERE total > 100")
            rows = cur.fetchall()
            self.assertEqual(len(rows), 1)

            with self.assertRaises(sqlite3.OperationalError):
                cur.execute("SELECT * FROM nonexistent_table")

        # 4 SQL spans + 1 parent span
        self.assertEqual(len(exporter.recorded_spans), 5)
        insert_span = exporter.recorded_spans[1]
        self.assertEqual(insert_span.trace_id, parent_span.trace_id)
        self.assertEqual(insert_span.parent_span_id, parent_span.span_id)
        self.assertEqual(insert_span.span_kind, "CLIENT")
        self.assertEqual(insert_span.db.system, "postgresql")
        self.assertEqual(insert_span.db.name, "orders_db")
        self.assertEqual(insert_span.db.operation, "INSERT")
        self.assertEqual(insert_span.db.collection_or_table, "orders")
        self.assertNotIn("250", insert_span.db.statement)
        self.assertIsNone(insert_span.error)

        err_span = exporter.recorded_spans[3]
        self.assertIsNotNone(err_span.error)
        self.assertEqual(err_span.error.name, "OperationalError")
        conn.close()

    def test_redis_sync_and_async_instrumentation(self):
        exporter = _MockExporter()
        sdk = Doomwatch.init(
            service_name="auth-py",
            auto_patch_http=False,
            instrument_database=False,
        )
        sdk.exporter = exporter

        class FakeRedis:
            def execute_command(self, *args):
                if args[0] == "GET" and args[1] == "session:hit":
                    return "token-xyz"
                if args[0] == "GET":
                    return None
                if args[0] == "DEL":
                    raise RuntimeError("Redis connection lost")
                return "OK"

        client = FakeRedis()
        instrument_redis_client(client, "auth-py", exporter)

        with Doomwatch.start_span("GET /profile", span_kind="SERVER") as parent_span:
            self.assertEqual(client.execute_command("GET", "session:hit"), "token-xyz")
            self.assertIsNone(client.execute_command("GET", "session:miss"))
            self.assertEqual(client.execute_command("SET", "session:1", "secret-val", "EX", 60), "OK")
            with self.assertRaises(RuntimeError):
                client.execute_command("DEL", "session:1")

        self.assertEqual(len(exporter.recorded_spans), 5)
        hit_span, miss_span, set_span, err_span, _ = exporter.recorded_spans

        self.assertEqual(hit_span.trace_id, parent_span.trace_id)
        self.assertEqual(hit_span.parent_span_id, parent_span.span_id)
        self.assertEqual(hit_span.db.system, "redis")
        self.assertTrue(hit_span.db.cache_hit)

        self.assertFalse(miss_span.db.cache_hit)

        self.assertNotIn("secret-val", set_span.db.statement)
        self.assertEqual(set_span.db.statement, "SET session:1 [REDACTED] EX 60")

        self.assertIsNotNone(err_span.error)
        self.assertEqual(err_span.error.message, "Redis connection lost")

        # Async Redis test
        class FakeAsyncRedis:
            async def execute_command(self, *args):
                return "async-val"

        async_client = FakeAsyncRedis()
        instrument_redis_client(async_client, "auth-py", exporter, is_async=True)
        res = asyncio.run(async_client.execute_command("GET", "async:key"))
        self.assertEqual(res, "async-val")
        self.assertEqual(len(exporter.recorded_spans), 6)
        self.assertTrue(exporter.recorded_spans[5].db.cache_hit)

    def test_pymongo_command_listener(self):
        exporter = _MockExporter()
        sdk = Doomwatch.init(
            service_name="catalog-py",
            auto_patch_http=False,
            instrument_database=False,
        )
        sdk.exporter = exporter

        listener = DoomwatchPyMongoListener("catalog-py", exporter)

        with Doomwatch.start_span("GET /products", span_kind="SERVER") as parent_span:
            listener.started(
                SimpleNamespace(
                    request_id=77,
                    command_name="find",
                    database_name="shop_db",
                    command={
                        "find": "products",
                        "filter": {"category": "laptops", "price": {"$lt": 2000}},
                    },
                )
            )
            listener.succeeded(
                SimpleNamespace(
                    request_id=77,
                    duration_micros=14500,
                    reply={"ok": 1, "cursor": {"firstBatch": [{"_id": "1"}, {"_id": "2"}]}},
                )
            )

            listener.started(
                SimpleNamespace(
                    request_id=78,
                    command_name="insert",
                    database_name="shop_db",
                    command={"insert": "products", "documents": [{"sku": "SKU-1"}]},
                )
            )
            listener.failed(
                SimpleNamespace(
                    request_id=78,
                    duration_micros=3000,
                    failure={"codeName": "DuplicateKey", "errmsg": "E11000 duplicate key"},
                )
            )

        self.assertEqual(len(exporter.recorded_spans), 3)
        find_span, fail_span, _ = exporter.recorded_spans

        self.assertEqual(find_span.trace_id, parent_span.trace_id)
        self.assertEqual(find_span.parent_span_id, parent_span.span_id)
        self.assertEqual(find_span.db.system, "mongodb")
        self.assertEqual(find_span.db.name, "shop_db")
        self.assertEqual(find_span.db.collection_or_table, "products")
        self.assertEqual(find_span.db.rows_affected, 2)
        self.assertEqual(find_span.duration_ms, 14)
        self.assertNotIn("laptops", find_span.db.statement)
        self.assertNotIn("2000", find_span.db.statement)
        self.assertIn('"$lt":"?"', find_span.db.statement)

        self.assertIsNotNone(fail_span.error)
        self.assertEqual(fail_span.error.name, "DuplicateKey")

    def test_memcached_instrumentation(self):
        exporter = _MockExporter()
        sdk = Doomwatch.init(
            service_name="session-py",
            auto_patch_http=False,
            instrument_database=False,
        )
        sdk.exporter = exporter

        class FakeMemcached:
            def get(self, key):
                return '{"user":"alice"}' if key == "user:hit" else None

            def set(self, key, value, expire=0):
                return True

        mc = FakeMemcached()
        instrument_memcached_client(mc, "session-py", exporter)

        with Doomwatch.start_span("GET /me", span_kind="SERVER") as parent_span:
            self.assertIsNotNone(mc.get("user:hit"))
            self.assertIsNone(mc.get("user:miss"))
            self.assertTrue(mc.set("user:1", "secret-pii", expire=60))

        self.assertEqual(len(exporter.recorded_spans), 4)
        hit_span, miss_span, set_span, _ = exporter.recorded_spans
        self.assertEqual(hit_span.trace_id, parent_span.trace_id)
        self.assertEqual(hit_span.parent_span_id, parent_span.span_id)
        self.assertEqual(hit_span.db.system, "memcached")
        self.assertTrue(hit_span.db.cache_hit)
        self.assertFalse(miss_span.db.cache_hit)
        self.assertEqual(set_span.db.statement, "SET user:1 [REDACTED]")
        self.assertNotIn("secret-pii", set_span.db.statement)


if __name__ == "__main__":
    unittest.main()
