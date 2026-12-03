# SoleCraft Polyglot Shoe Store Showcase

An end-to-end distributed tracing showcase for **Doomwatch** featuring a React Storefront and 7 polyglot backend microservices across **Node.js (Express & Fastify)**, **Python (ASGI & WSGI)**, and **Java (Spring Boot 3)**.

## Services & Ports

| Service | Runtime / Framework | Port | Role & Key APIs |
| :--- | :--- | :--- | :--- |
| `shoe-store-ui` | React + `@doomwatch/react` | `5174` | Storefront UI, cart, checkout, chaos triggers |
| `storefront-bff` | Node.js Express + `@doomwatch/node` | `4101` | API Gateway, Redis cart, parallel `Promise.all` fan-out (`/api/home`, `/api/shoes/:id`, `/api/cart/*`, `/api/checkout`, `/api/orders/*`) |
| `catalog-service` | Python ASGI (`uvicorn`) + `doomwatch` | `4102` | Sneaker catalog, search, reviews, recommendations, SQLite/PostgreSQL-modeled DB + Redis cache-aside (`/products`, `/products/{id}`, `/reviews`, `/recommendations`) |
| `inventory-service` | Java Spring Boot 3 + `doomwatch-spring-boot-starter` | `4103` | Warehouse SKU stock, check, reserve (`409` on out-of-stock), saga release, restock (`/inventory/*`) |
| `pricing-service` | Python WSGI (`wsgiref`) + `doomwatch` | `4104` | Promotions, coupon validation (Memcached cache), tax, shipping quotes (`/promotions/active`, `/pricing/quote`, `/pricing/validate-coupon`, `/shipping/rates`) |
| `order-service` | Node.js Fastify + `@doomwatch/node` | `4105` | Order orchestrator, Redis idempotency, saga rollback, detached async fulfillment trigger (`/orders`, `/orders/:id`, `/orders/:id/status`, `/orders/:id/cancel`) |
| `payment-service` | Java Spring Boot 3 + `doomwatch-spring-boot-starter` | `4106` | Fraud scoring (`Doomwatch.startSpan`), charge (`402`/`504` fault modes), refund, async receipt audit (`/payments/*`) |
| `fulfillment-service` | Node.js Express Async Worker + `@doomwatch/node` | `4107` | Returns `202 Accepted`, runs delayed async shipping label/email spans, calls back `order-service` (`/fulfillment/dispatch`, `/fulfillment/shipments/*`) |
| Collector + Dashboard | `@doomwatch/collector` + `@doomwatch/dashboard` | `4000` | Trace ingestion & waterfall UI |

## Prerequisites

1. Build TypeScript workspaces:
   ```bash
   npm run build
   ```
2. Install Java SDK & Spring Boot Starter into your local Maven repository and package the Spring Boot services (once):
   ```bash
   mvn -f packages/sdk-java/reactor-pom.xml install -DskipTests
   mvn -f examples/shoe-store/inventory-service/pom.xml package -DskipTests
   mvn -f examples/shoe-store/payment-service/pom.xml package -DskipTests
   ```

## Running the Storefront & All Services

From the repo root:

```bash
npm run shoe-store
```

Then open:
* **SoleCraft Shoe Storefront**: `http://localhost:5174`
* **Doomwatch Dashboard**: `http://localhost:4000`

## Running the Automated Polyglot E2E Suite

```bash
npm test --workspace=example-shoe-store
```
