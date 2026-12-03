"""
SoleCraft Pricing & Promotions Service (Python WSGI + Memcached Cache + Outgoing requests).
Instrumented with Doomwatch Python SDK (DoomwatchWSGIMiddleware + Memcached + requests).
"""

import json
import os
import sys
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import parse_qs
from wsgiref.simple_server import WSGIServer, make_server
from socketserver import ThreadingMixIn

SDK_PYTHON_ROOT = str(Path(__file__).resolve().parents[3] / "packages" / "sdk-python")
if SDK_PYTHON_ROOT not in sys.path:
    sys.path.insert(0, SDK_PYTHON_ROOT)

import requests
from doomwatch import (
    Doomwatch,
    DoomwatchWSGIMiddleware,
    instrument_memcached_client,
)


class InMemoryMemcachedClient:
    """Lightweight Memcached-compatible client for promo lookup caching."""

    def __init__(self) -> None:
        self._store: Dict[str, Any] = {}
        self._lock = threading.Lock()

    def get(self, key: str, default: Any = None) -> Any:
        with self._lock:
            return self._store.get(key, default)

    def set(self, key: str, value: Any, expire: int = 0) -> bool:
        with self._lock:
            self._store[key] = value
            return True


class ThreadedWSGIServer(ThreadingMixIn, WSGIServer):
    daemon_threads = True


COLLECTOR_URL = os.environ.get("DOOMWATCH_COLLECTOR_URL", "http://localhost:4000")
CATALOG_URL = os.environ.get("CATALOG_SERVICE_URL", "http://localhost:4102")
SERVICE_NAME = "pricing-service"

sdk = Doomwatch.init(
    service_name=SERVICE_NAME,
    collector_url=COLLECTOR_URL,
    batch_interval_ms=200,
    batch_size=5,
)

mc_client = instrument_memcached_client(
    InMemoryMemcachedClient(),
    service_name=SERVICE_NAME,
    exporter=sdk.exporter,
)

PROMOTIONS = {
    "SAVE15": {"code": "SAVE15", "type": "percent", "value": 15, "description": "15% off your entire sneaker order"},
    "VIP30": {"code": "VIP30", "type": "percent", "value": 30, "description": "30% VIP sneakerhead discount"},
    "FREESHIP": {"code": "FREESHIP", "type": "free_shipping", "value": 0, "description": "Free express shipping"},
}


def compute_shipping(country: str, weight_kg: float, tier: str) -> Dict[str, Any]:
    base = 12.0 if tier == "express" else 5.0
    intl_surcharge = 0.0 if country.upper() in ("US", "USA") else 9.0
    weight_fee = round(max(0.0, weight_kg - 1.0) * 2.5, 2)
    cost = round(base + intl_surcharge + weight_fee, 2)
    eta_days = 2 if tier == "express" else 5
    return {"country": country.upper(), "tier": tier, "cost": cost, "etaDays": eta_days}


def validate_promo_code(code: Optional[str]) -> Dict[str, Any]:
    if not code:
        return {"valid": False, "code": None}
    normalized = code.strip().upper()
    if normalized == "PROMO_ERR":
        raise RuntimeError("Simulated promo rules engine outage (PROMO_ERR)")

    cache_key = f"promo:{normalized}"
    cached = mc_client.get(cache_key)
    if cached is not None:
        return json.loads(cached)

    promo = PROMOTIONS.get(normalized)
    result = (
        {"valid": True, **promo}
        if promo
        else {"valid": False, "code": normalized, "reason": "Promo code expired or unknown"}
    )
    mc_client.set(cache_key, json.dumps(result))
    return result


def read_json(environ: Dict[str, Any]) -> Dict[str, Any]:
    try:
        length = int(environ.get("CONTENT_LENGTH") or 0)
    except ValueError:
        length = 0
    if length <= 0:
        return {}
    raw = environ["wsgi.input"].read(length).decode("utf-8", errors="replace").strip()
    return json.loads(raw) if raw else {}


def respond_json(start_response: Any, status_str: str, payload: Any) -> List[bytes]:
    body = json.dumps(payload).encode("utf-8")
    start_response(
        status_str,
        [
            ("Content-Type", "application/json"),
            ("Content-Length", str(len(body))),
            ("Access-Control-Allow-Origin", "*"),
        ],
    )
    return [body]


def wsgi_router(environ: Dict[str, Any], start_response: Any) -> List[bytes]:
    method = environ.get("REQUEST_METHOD", "GET").upper()
    path = environ.get("PATH_INFO", "/")
    params = parse_qs(environ.get("QUERY_STRING", ""))

    if method == "GET" and path == "/health":
        return respond_json(start_response, "200 OK", {"status": "ok", "service": SERVICE_NAME, "runtime": "python-wsgi"})

    if method == "GET" and path == "/promotions/active":
        return respond_json(start_response, "200 OK", {"promotions": list(PROMOTIONS.values())})

    if method == "GET" and path == "/shipping/rates":
        country = params.get("country", ["US"])[0]
        weight = float(params.get("weight", ["1.4"])[0])
        tier = params.get("tier", ["standard"])[0]
        return respond_json(start_response, "200 OK", compute_shipping(country, weight, tier))

    if method == "POST" and path == "/pricing/validate-coupon":
        try:
            body = read_json(environ)
            result = validate_promo_code(body.get("code"))
            status = "200 OK" if result.get("valid") else "404 Not Found"
            return respond_json(start_response, status, result)
        except Exception as exc:
            return respond_json(start_response, "500 Internal Server Error", {"error": str(exc)})

    if method == "POST" and path == "/pricing/quote":
        try:
            body = read_json(environ)
            items = body.get("items") or []
            promo_code = body.get("promoCode")
            shipping_tier = body.get("shippingTier", "standard")
            country = body.get("country", "US")

            subtotal = 0.0
            total_qty = 0
            for item in items:
                qty = int(item.get("quantity", 1))
                total_qty += qty
                unit_price = item.get("unitPrice")
                if unit_price is None and item.get("shoeId"):
                    # Fetch canonical price from Python catalog-service via auto-patched requests
                    resp = requests.get(f"{CATALOG_URL}/products/{item['shoeId']}", timeout=3)
                    if resp.ok:
                        unit_price = resp.json().get("product", {}).get("price", 0.0)
                    else:
                        unit_price = 0.0
                subtotal += float(unit_price or 0.0) * qty

            subtotal = round(subtotal, 2)
            promo_info = validate_promo_code(promo_code) if promo_code else {"valid": False}
            discount = 0.0
            shipping_info = compute_shipping(country, max(0.8, total_qty * 0.9), shipping_tier)
            shipping_cost = shipping_info["cost"]

            if promo_info.get("valid"):
                if promo_info.get("type") == "percent":
                    discount = round(subtotal * (float(promo_info["value"]) / 100.0), 2)
                elif promo_info.get("type") == "free_shipping":
                    shipping_cost = 0.0

            taxable = max(0.0, subtotal - discount)
            tax = round(taxable * 0.08, 2)
            total = round(taxable + tax + shipping_cost, 2)

            return respond_json(
                start_response,
                "200 OK",
                {
                    "subtotal": subtotal,
                    "discount": discount,
                    "tax": tax,
                    "shipping": shipping_cost,
                    "total": total,
                    "promoApplied": promo_info if promo_info.get("valid") else None,
                    "currency": "USD",
                },
            )
        except Exception as exc:
            return respond_json(start_response, "500 Internal Server Error", {"error": str(exc)})

    return respond_json(start_response, "404 Not Found", {"error": f"Route not found: {method} {path}"})


app = DoomwatchWSGIMiddleware(
    wsgi_router,
    service_name=SERVICE_NAME,
    exporter=sdk.exporter,
)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "4104"))
    server = make_server("0.0.0.0", port, app, server_class=ThreadedWSGIServer)
    print(f"[Pricing Service (Python WSGI)] Listening on http://localhost:{port}")
    server.serve_forever()
