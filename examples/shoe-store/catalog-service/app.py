"""
SoleCraft Catalog Service (Python ASGI + uvicorn + SQLite/PostgreSQL-modeled DB + Redis Cache).
Instrumented with Doomwatch Python SDK (DoomwatchASGIMiddleware + SQL + Redis).
"""

import asyncio
import json
import os
import sqlite3
import sys
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import parse_qs

SDK_PYTHON_ROOT = str(Path(__file__).resolve().parents[3] / "packages" / "sdk-python")
if SDK_PYTHON_ROOT not in sys.path:
    sys.path.insert(0, SDK_PYTHON_ROOT)

import uvicorn
from doomwatch import (
    Doomwatch,
    DoomwatchASGIMiddleware,
    instrument_redis_client,
    instrument_sql_connection,
)


class InMemoryRedisCache:
    """Lightweight Redis-compatible client for cache-aside instrumentation."""

    def __init__(self) -> None:
        self._store: Dict[str, Any] = {}
        self._lock = threading.Lock()

    def execute_command(self, *args: Any, **kwargs: Any) -> Any:
        if not args:
            return None
        op = str(args[0]).upper()
        key = str(args[1]) if len(args) > 1 else ""
        with self._lock:
            if op == "GET":
                return self._store.get(key)
            if op == "SET":
                val = args[2] if len(args) > 2 else ""
                self._store[key] = val
                return True
            if op == "DEL":
                existed = key in self._store
                self._store.pop(key, None)
                return 1 if existed else 0
        return None


SHOES_SEED = [
    ("air-stride-pro", "Air Stride Pro", "SoleCraft", "running", 165.0, "Carbon-plated road racer with dual-density foam.", "#3b82f6"),
    ("cloud-runner-x", "Cloud Runner X", "AeroRun", "running", 140.0, "Breathable engineered mesh daily trainer.", "#06b6d4"),
    ("terra-trail-gtx", "Terra Trail GTX", "TerraStep", "trail", 185.0, "Waterproof lugged outsole built for alpine trails.", "#10b981"),
    ("velvet-court-88", "Velvet Court 88", "CourtLine", "lifestyle", 115.0, "Heritage low-top suede & leather court sneaker.", "#ec4899"),
    ("nitro-sprint-v2", "Nitro Sprint V2", "AeroRun", "running", 155.0, "Responsive tempo shoe with nitrogen-infused midsole.", "#8b5cf6"),
    ("urban-low-classic", "Urban Low Classic", "SoleCraft", "lifestyle", 98.0, "Minimalist everyday leather sneaker.", "#f59e0b"),
    ("apex-hoops-mid", "Apex Hoops Mid", "CourtLine", "basketball", 175.0, "High-traction hardwood shoe with lateral lockdown.", "#ef4444"),
    ("zen-slip-knit", "Zen Slip Knit", "TerraStep", "lifestyle", 89.0, "Ultra-lightweight recovery slip-on knit.", "#14b8a6"),
]

REVIEWS_SEED = [
    ("air-stride-pro", "Maya R.", 5, "Shaved 4 minutes off my half-marathon PR."),
    ("air-stride-pro", "Liam K.", 4, "Super snappy toe-off, runs half a size snug."),
    ("terra-trail-gtx", "Noah T.", 5, "Gripped wet granite effortlessly all weekend."),
    ("velvet-court-88", "Zoe P.", 5, "Clean silhouette and comfortable right out of the box."),
]


def init_database() -> sqlite3.Connection:
    conn = sqlite3.connect(":memory:", check_same_thread=False)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()
    cur.execute(
        """
        CREATE TABLE shoes (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            brand TEXT NOT NULL,
            category TEXT NOT NULL,
            price REAL NOT NULL,
            description TEXT NOT NULL,
            accent_color TEXT NOT NULL
        )
        """
    )
    cur.execute(
        """
        CREATE TABLE reviews (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            shoe_id TEXT NOT NULL,
            author TEXT NOT NULL,
            rating INTEGER NOT NULL,
            comment TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
        """
    )
    cur.executemany(
        "INSERT INTO shoes (id, name, brand, category, price, description, accent_color) VALUES (?, ?, ?, ?, ?, ?, ?)",
        SHOES_SEED,
    )
    cur.executemany(
        "INSERT INTO reviews (shoe_id, author, rating, comment) VALUES (?, ?, ?, ?)",
        REVIEWS_SEED,
    )
    conn.commit()
    return conn


COLLECTOR_URL = os.environ.get("DOOMWATCH_COLLECTOR_URL", "http://localhost:4000")
SERVICE_NAME = "catalog-service"

sdk = Doomwatch.init(
    service_name=SERVICE_NAME,
    collector_url=COLLECTOR_URL,
    batch_interval_ms=200,
    batch_size=5,
)

raw_conn = init_database()
db_lock = threading.Lock()
db_conn = instrument_sql_connection(
    raw_conn,
    service_name=SERVICE_NAME,
    exporter=sdk.exporter,
    system="postgresql",
    db_name="solecraft_catalog",
)

cache_client = instrument_redis_client(
    InMemoryRedisCache(),
    service_name=SERVICE_NAME,
    exporter=sdk.exporter,
)


async def read_json_body(receive: Any) -> Dict[str, Any]:
    chunks: List[bytes] = []
    while True:
        message = await receive()
        if message["type"] == "http.request":
            body = message.get("body", b"")
            if body:
                chunks.append(body)
            if not message.get("more_body", False):
                break
        elif message["type"] == "http.disconnect":
            break
    raw = b"".join(chunks).decode("utf-8", errors="replace").strip()
    if not raw:
        return {}
    return json.loads(raw)


async def send_json(send: Any, status: int, payload: Any) -> None:
    body = json.dumps(payload).encode("utf-8")
    await send(
        {
            "type": "http.response.start",
            "status": status,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(body)).encode("latin1")),
                (b"access-control-allow-origin", b"*"),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body})


def row_to_shoe(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "brand": row["brand"],
        "category": row["category"],
        "price": row["price"],
        "description": row["description"],
        "accentColor": row["accent_color"],
    }


async def asgi_router(scope: Dict[str, Any], receive: Any, send: Any) -> None:
    if scope.get("type") != "http":
        return

    method = scope.get("method", "GET").upper()
    path = scope.get("path", "/")
    query_str = scope.get("query_string", b"").decode("latin1")
    params = parse_qs(query_str)

    if method == "OPTIONS":
        await send({"type": "http.response.start", "status": 204, "headers": [(b"access-control-allow-origin", b"*")]})
        await send({"type": "http.response.body", "body": b""})
        return

    if method == "GET" and path == "/health":
        await send_json(send, 200, {"status": "ok", "service": SERVICE_NAME, "runtime": "python-asgi"})
        return

    if method == "GET" and path == "/products":
        slow = params.get("slow", ["false"])[0].lower() == "true"
        brand = params.get("brand", [None])[0]
        category = params.get("category", [None])[0]
        q = params.get("q", [None])[0]
        max_price_raw = params.get("maxPrice", [None])[0]

        clauses: List[str] = []
        sql_args: List[Any] = []
        if brand:
            clauses.append("LOWER(brand) = LOWER(?)")
            sql_args.append(brand)
        if category:
            clauses.append("LOWER(category) = LOWER(?)")
            sql_args.append(category)
        if q:
            clauses.append("(LOWER(name) LIKE LOWER(?) OR LOWER(description) LIKE LOWER(?))")
            sql_args.extend([f"%{q}%", f"%{q}%"])
        if max_price_raw:
            clauses.append("price <= ?")
            sql_args.append(float(max_price_raw))

        where_sql = f" WHERE {' AND '.join(clauses)}" if clauses else ""
        sql = f"SELECT id, name, brand, category, price, description, accent_color FROM shoes{where_sql} ORDER BY name ASC"

        if slow:
            # Simulate a slow database query inside an instrumented DB span (>100ms triggers Slow DB badge)
            with Doomwatch.start_span("slow_catalog_scan", metadata={"slow_query_simulated": True}):
                await asyncio.sleep(0.14)
                with db_lock:
                    cur = db_conn.cursor()
                    cur.execute(sql, tuple(sql_args))
                    rows = cur.fetchall()
        else:
            with db_lock:
                cur = db_conn.cursor()
                cur.execute(sql, tuple(sql_args))
                rows = cur.fetchall()

        products = [row_to_shoe(r) for r in rows]
        await send_json(send, 200, {"products": products, "count": len(products)})
        return

    if path.startswith("/products/"):
        parts = [p for p in path.split("/") if p]
        if len(parts) == 2 and method == "GET":
            shoe_id = parts[1]
            cache_key = f"shoe:{shoe_id}"
            cached = cache_client.execute_command("GET", cache_key)
            if cached:
                shoe = json.loads(cached)
                await send_json(send, 200, {"product": shoe, "cacheHit": True})
                return

            with db_lock:
                cur = db_conn.cursor()
                cur.execute(
                    "SELECT id, name, brand, category, price, description, accent_color FROM shoes WHERE id = ?",
                    (shoe_id,),
                )
                row = cur.fetchone()

            if not row:
                await send_json(send, 404, {"error": f"Shoe '{shoe_id}' not found"})
                return

            shoe = row_to_shoe(row)
            cache_client.execute_command("SET", cache_key, json.dumps(shoe))
            await send_json(send, 200, {"product": shoe, "cacheHit": False})
            return

        if len(parts) == 3 and parts[2] == "reviews":
            shoe_id = parts[1]
            if method == "GET":
                with db_lock:
                    cur = db_conn.cursor()
                    cur.execute(
                        "SELECT id, shoe_id, author, rating, comment, created_at FROM reviews WHERE shoe_id = ? ORDER BY id DESC",
                        (shoe_id,),
                    )
                    rows = cur.fetchall()
                reviews = [
                    {
                        "id": r["id"],
                        "shoeId": r["shoe_id"],
                        "author": r["author"],
                        "rating": r["rating"],
                        "comment": r["comment"],
                        "createdAt": r["created_at"],
                    }
                    for r in rows
                ]
                await send_json(send, 200, {"reviews": reviews, "count": len(reviews)})
                return

            if method == "POST":
                body = await read_json_body(receive)
                author = str(body.get("author") or "Anonymous Runner")
                rating = max(1, min(5, int(body.get("rating") or 5)))
                comment = str(body.get("comment") or "").strip()
                if not comment:
                    await send_json(send, 400, {"error": "Review comment is required"})
                    return

                with db_lock:
                    cur = db_conn.cursor()
                    cur.execute(
                        "INSERT INTO reviews (shoe_id, author, rating, comment) VALUES (?, ?, ?, ?)",
                        (shoe_id, author, rating, comment),
                    )
                    db_conn.commit()
                    review_id = cur.lastrowid

                cache_client.execute_command("DEL", f"shoe:{shoe_id}")
                await send_json(
                    send,
                    201,
                    {"id": review_id, "shoeId": shoe_id, "author": author, "rating": rating, "comment": comment},
                )
                return

        if len(parts) == 3 and parts[2] == "recommendations" and method == "GET":
            shoe_id = parts[1]
            with Doomwatch.start_span("rank_recommendations", metadata={"shoeId": shoe_id}):
                with db_lock:
                    cur = db_conn.cursor()
                    cur.execute("SELECT category FROM shoes WHERE id = ?", (shoe_id,))
                    base = cur.fetchone()
                    target_cat = base["category"] if base else "running"
                    cur.execute(
                        "SELECT id, name, brand, category, price, description, accent_color FROM shoes WHERE id != ? ORDER BY CASE WHEN category = ? THEN 0 ELSE 1 END, price ASC LIMIT 3",
                        (shoe_id, target_cat),
                    )
                    rows = cur.fetchall()
            await send_json(send, 200, {"recommendations": [row_to_shoe(r) for r in rows]})
            return

    await send_json(send, 404, {"error": f"Route not found: {method} {path}"})


app = DoomwatchASGIMiddleware(
    asgi_router,
    service_name=SERVICE_NAME,
    exporter=sdk.exporter,
)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "4102"))
    print(f"[Catalog Service (Python ASGI)] Listening on http://localhost:{port}")
    uvicorn.run(app, host="0.0.0.0", port=port, log_level="warning")
