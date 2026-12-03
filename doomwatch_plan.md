# Doomwatch: Step-by-Step Implementation Plan

This document outlines the phased roadmap and technical steps to build **Doomwatch** using the OpenTelemetry API for context propagation, an Ingestion Collector, and an MVP covering Node.js and React before expanding to Python and Spring Boot.

---

## 1. Architecture & Monorepo Layout

To manage multiple SDKs, the ingestion server, and the dashboard cleanly without multi-repo overhead, we organize Doomwatch as a **monorepo**:

```text
doomwatch/
├── packages/
│   ├── core/                  # Shared data models, types, W3C parser/serializer, DB sanitizers
│   ├── collector/             # Ingestion API (receives spans, buffers, persists to MongoDB/in-memory)
│   ├── sdk-node/              # @doomwatch/node (OTel context, Express/Fastify/HTTP + DB/cache auto-instrumentation)
│   ├── sdk-react/             # @doomwatch/react (fetch/XHR interceptor & session tracer)
│   ├── sdk-angular/           # @doomwatch/angular (HttpInterceptor, functional interceptor, NgModule/providers)
│   ├── sdk-python/            # doomwatch-python (ASGI/WSGI/Django middlewares, HTTP & DB/cache instrumentation)
│   ├── sdk-java/              # doomwatch-java + doomwatch-spring-boot-starter (Servlet/Spring/HTTP/DB instrumentation)
│   └── dashboard/             # Web UI (trace waterfall, DB badges, latency filters, payload inspector)
├── examples/
│   ├── service-a/             # Sample Node.js Express service (calls Service B & mock PostgreSQL)
│   ├── service-b/             # Sample Node.js service (mock Redis cache & PostgreSQL)
│   ├── sample-react-app/      # Standalone interactive React storefront wired to @doomwatch/react
│   └── e2e-test/              # Automated multi-service E2E demo and test suite
├── docs/                      # Architecture specs, DB instrumentation plan, v2 roadmap & deferred scope
├── docker-compose.yml         # Local MongoDB + Collector + Demo Services
├── package.json               # Root workspace configuration (npm workspaces)
├── doomwatch_architecture.md  # Architectural specification & DAG models
├── doomwatch_plan.md          # This implementation plan
└── DOOMWATCH_QUICKSTART.md    # Quickstart & testing guide
```

---

## 2. Phased Roadmap

```mermaid
flowchart TD
    Phase1["Phase 1: Workspace & Core Contracts<br/>(Monorepo setup, TypeScript types, W3C traceparent utils)"]
    Phase2["Phase 2: Ingestion Collector<br/>(Lightweight HTTP service, buffering, MongoDB indexing)"]
    Phase3["Phase 3: Node.js SDK with OTel API<br/>(Context propagation, HTTP/Express auto-instrumentation, payload capture)"]
    Phase4["Phase 4: React Frontend SDK<br/>(Fetch/XHR wrapper, trace header injection, batch telemetry)"]
    Phase5["Phase 5: Local E2E Validation<br/>(Service A -> Service B demo, verify complete DAG in DB)"]
    Phase6["Phase 6: Minimal Trace Dashboard<br/>(Waterfall timeline view, latency metrics, payload viewer)"]
    Phase7["Phase 7: Multi-Runtime Expansion<br/>(Python FastAPI/Flask, Java Spring Boot, Angular, Queue hooks)"]

    Phase1 --> Phase2 --> Phase3 --> Phase4 --> Phase5 --> Phase6 --> Phase7
```

---

## 3. Detailed Milestone Breakdown

### Milestone 1: Workspace Setup & Shared Data Contracts (`packages/core`) - **COMPLETED ✓**
* **Goal**: Establish the repository foundation and shared contracts so all SDKs and services speak the exact same language.
* **Deliverables**:
  1. Monorepo configuration (`package.json` with npm/pnpm workspaces, TypeScript, ESLint).
  2. `packages/core/src/types.ts`:
     * `Span`: `trace_id`, `span_id`, `parent_span_id`, `service_name`, `name`, `start_time_unix_ms`, `duration_ms`, `http` (url, method, status_code, headers, request_body, response_body), `error`.
     * `Trace`: Aggregated span collection for visualization.
  3. `packages/core/src/w3c.ts`:
     * Utilities to parse and generate W3C `traceparent` (`00-{trace_id}-{span_id}-{flags}`).
     * Fallback helper to extract legacy `x-tracing-id` or generate a new random 128-bit UUID.

---

### Milestone 2: Doomwatch Ingestion Collector (`packages/collector`) - **COMPLETED ✓**
* **Goal**: High-throughput, non-blocking ingestion service that validates spans and writes them in batches to MongoDB.
* **Key Components**:
  1. **Endpoints**:
     * `POST /v1/traces`: Accepts array of spans from SDKs (`application/json`).
     * `GET /v1/traces`: Query traces with filters (`service`, `statusCode`, `minDuration`, `hasError`, `limit`).
     * `GET /v1/traces/:traceId`: Returns complete DAG (all spans for a given trace).
     * `GET /health`: Health check endpoint.
  2. **Batch Queue & Flusher**:
     * Ingested spans are pushed to an in-memory ring buffer (e.g. 1,000 capacity).
     * Flushed to MongoDB via `insertMany` every 500ms or when batch size hits 50.
  3. **MongoDB Schema & Indexes**:
     * Collection: `spans`
     * Indexes: `{ trace_id: 1 }`, `{ service_name: 1, start_time_unix_ms: -1 }`, `{ "http.status_code": 1 }`.

---

### Milestone 3: Node.js SDK (`packages/sdk-node`) - **COMPLETED ✓**
* **Goal**: 2-line initialization in user services with zero modification to business logic.
* **Key Components**:
  1. **OpenTelemetry API Integration**:
     * Dependency: `@opentelemetry/api` (pure context API, <15kb).
     * Uses OpenTelemetry's standard `context.with()` and `trace.setSpanContext()`, which wraps Node's native `AsyncLocalStorage`.
  2. **Incoming Request Interceptor (Express / Node HTTP)**:
     * Middleware that extracts `traceparent` (or `x-tracing-id`). If none exists, creates a fresh `trace_id`.
     * Starts a new server span and binds it to the current async context.
     * Hooks `res.end()` to calculate latency, record status code, and capture response body.
  3. **Outgoing Request Interceptor (`http.request` / `fetch` / `axios`)**:
     * Automatically wraps Node's native `http.request` and global `fetch`.
     * Checks if an ambient span is active in the async context.
     * If active: injects `traceparent` with current `trace_id` and new child `span_id`.
     * If inactive: generates a new root trace ID.
  4. **Payload Capture & Redaction**:
     * Body truncation (default limit: 4KB).
     * Redaction of sensitive fields (`password`, `authorization`, `token`, `secret`).
  5. **Background Batch Exporter**:
     * Queues spans in memory and flushes to the Collector asynchronously every 1 second (fail-open: never slows down or crashes the host service).

---

### Milestone 4: React Frontend SDK (`packages/sdk-react`) - **COMPLETED ✓**
* **Goal**: Track user API requests from the browser and attach initial `traceparent` headers to backend calls.
* **Key Components**:
  1. **Window `fetch` & `XMLHttpRequest` Patch**:
     * Automatically injects `traceparent` header into all outgoing requests.
     * Records client-side latency and HTTP status code.
  2. **Security Safeguard**:
     * Frontend SDK points **only** to the Doomwatch Collector endpoint (or backend proxy) with no database credentials.
  3. **React Provider / Hook**:
     * `<DoomwatchProvider collectorUrl="..." appName="web-store">` wrapper for painless React integration.

---

### Milestone 5: Local E2E Verification & Testing (`examples/`) - **COMPLETED ✓**
* **Goal**: Prove end-to-end trace correlation across multiple services without manual parameter passing.
* **Setup**:
  * Run local MongoDB via `docker-compose.yml`.
  * Start `packages/collector` on port 4000.
  * Start `examples/service-a` (Order Service) on port 3001 with `@doomwatch/node`.
  * Start `examples/service-b` (Payment Service) on port 3002 with `@doomwatch/node`.
  * Start `examples/sample-react-app` on port 5173 with `@doomwatch/react`.
* **Verification Scenario**:
  1. Click "Purchase" in the React app.
  2. React calls Service A (`/order`).
  3. Service A internally calls Service B (`/payment`).
  4. Inspect MongoDB to verify:
     * Exactly 1 `trace_id` links all 3 steps.
     * `Service A` span points to `Frontend` span as parent.
     * `Service B` span points to `Service A` span as parent.
     * Status codes, latencies, and sanitized payloads are captured accurately.

---

### Milestone 6: Web Dashboard (`packages/dashboard`) - **COMPLETED ✓**
* **Goal**: Visual interface to explore traces, inspect errors, and analyze performance.
* **Key Features**:
  1. **Trace Explorer**: Filterable list (Search by Trace ID, Service, Status Code $4xx/5xx$, Latency range, auto-refresh every 2 seconds).
  2. **Waterfall Flame Chart**: Shows the DAG hierarchy with branch connectors, start offset, and duration of every span.
  3. **Span Detail Drawer**: Slide-out panel displaying request URL, sanitized headers, sanitized & truncated request/response JSON payloads, and error stack traces.
  4. **Dual-Mode Deployment**: Served directly on `http://localhost:4000/` by the Collector, or standalone on `http://localhost:5000/` via `@doomwatch/dashboard`.

---

### Milestone 7: Multi-Runtime Expansion & v2 Continuation
* **Python SDK (`packages/sdk-python`) — COMPLETED ✓**:
  * FastAPI/ASGI middleware, Flask/WSGI extension, and sync/async Django middleware using `contextvars`.
  * Auto-instrumentation for `urllib.request`, `requests`, `httpx` (sync & async), and `aiohttp`.
  * Config-driven database & cache auto-instrumentation for PyMongo, SQLAlchemy, Psycopg, PyMySQL, Redis, and Memcached.
* **Java SDK & Spring Boot Starter (`packages/sdk-java`) — COMPLETED ✓**:
  * `doomwatch-java` with `DoomwatchServletFilter`, `DoomwatchHandlerInterceptor`, `DoomwatchRestTemplateInterceptor`, `DoomwatchWebClientFilter`, `DoomwatchApacheHttpClientInterceptor`, and `DoomwatchHttpClientHelper` backed by `ThreadLocal`.
  * `doomwatch-spring-boot-starter` for zero-code Spring Boot 3 auto-configuration and JDBC/MongoDB/Redis/Memcached helpers.
* **Angular SDK (`packages/sdk-angular`) — COMPLETED ✓**:
  * `DoomwatchHttpInterceptor`, functional `doomwatchInterceptor`, `DoomwatchAngularModule`, and `provideDoomwatch(...)` standalone providers.
* **Database & Cache Auto-Instrumentation + MongoDB TTL Retention — COMPLETED ✓**:
  * Config-driven DB/cache tracing (`pg`, `mysql2`, Prisma, MongoDB/Mongoose, `ioredis`/`redis`, Memcached) across Node, Python, and Java SDKs, collector filters (`db_system`, `min_db_duration_ms`), dashboard badges, and configurable `DOOMWATCH_TTL_DAYS` retention.
* **Queue Tracing — DEFERRED TO v2**:
  * Helper wrappers and span links for Kafka, RabbitMQ, AWS SQS/SNS, Redis Streams, BullMQ, and Celery (see [docs/deferred-v2-features.md](docs/deferred-v2-features.md)).

---

## 4. Next Steps (v2 Roadmap)

With **Doomwatch v1** completed across all core, collector, dashboard, and polyglot SDK milestones, upcoming work moves to the v2 roadmap documented in [docs/enhancements-v2.md](docs/enhancements-v2.md) and [docs/deferred-v2-features.md](docs/deferred-v2-features.md):
1. **Async Messaging & Queue Instrumentation** (Kafka, RabbitMQ, SQS/SNS, BullMQ, Celery, Span Links).
2. **Go SDK (`doomwatch-go`)** (`net/http`, `gin`, `fiber`, `echo`).
3. **Collector Sampling, Rate Limiting & Dual-Key Ingestion Auth**.
4. **High-Scale Storage & Dashboard Enhancements** (time-partitioned collections, ClickHouse/Elasticsearch drivers, SSE/WebSocket live tail, service topology graph, $p50$/$p90$/$p95$/$p99$ latency analytics).
