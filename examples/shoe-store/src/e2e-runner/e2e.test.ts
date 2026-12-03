import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { Span, TraceDetails, generateTraceId, generateSpanId, formatTraceparent } from '@doomwatch/core';
import { allocateFreePorts, startShoeStoreCluster, ShoeStoreCluster } from '../orchestrator.js';

async function waitForTrace(
  collectorUrl: string,
  traceId: string,
  predicate: (trace: TraceDetails) => boolean,
  timeoutMs: number = 8000
): Promise<TraceDetails> {
  const deadline = Date.now() + timeoutMs;
  let lastTrace: TraceDetails | null = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${collectorUrl}/v1/traces/${traceId}`);
      if (res.ok) {
        const trace = (await res.json()) as TraceDetails;
        lastTrace = trace;
        if (predicate(trace)) {
          return trace;
        }
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(
    `Timed out waiting for trace ${traceId} condition. Last observed spans (${lastTrace?.spans?.length ?? 0}): ${JSON.stringify(
      lastTrace?.spans?.map((s) => `${s.service_name}:${s.name}`) || []
    )}`
  );
}

describe('SoleCraft Polyglot Shoe Store End-to-End Verification', () => {
  let cluster: ShoeStoreCluster;
  let collectorUrl: string;
  let bffUrl: string;
  let uiUrl: string;

  before(async () => {
    const ports = await allocateFreePorts();
    cluster = await startShoeStoreCluster({ ports, quiet: true });
    collectorUrl = `http://127.0.0.1:${ports.collector}`;
    bffUrl = `http://127.0.0.1:${ports.bff}`;
    uiUrl = `http://127.0.0.1:${ports.ui}`;
  });

  after(async () => {
    if (cluster) {
      await cluster.stop();
    }
  });

  it('serves the React storefront HTML and @doomwatch/react browser vendor scripts', async () => {
    const htmlRes = await fetch(uiUrl);
    assert.strictEqual(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('SoleCraft Sneaker Storefront'));
    assert.ok(html.includes('@doomwatch/react'));
    assert.ok(html.includes('"@doomwatch/react": "/vendor/@doomwatch/react/sdk.js"'));

    const vendorRes = await fetch(`${uiUrl}/vendor/@doomwatch/react/sdk.js`);
    assert.strictEqual(vendorRes.status, 200);
    const sdkSource = await vendorRes.text();
    assert.ok(!sdkSource.includes('react/jsx-runtime'));
  });

  it('correlates parallel fan-out across Node BFF, Python ASGI Catalog, Python WSGI Pricing & Redis', async () => {
    const traceId = generateTraceId();
    const rootSpanId = generateSpanId();

    const res = await fetch(`${bffUrl}/api/home?sessionId=test-home`, {
      headers: {
        traceparent: formatTraceparent(traceId, rootSpanId),
        'x-tracing-id': traceId
      }
    });
    assert.strictEqual(res.status, 200);
    const body = (await res.json()) as any;
    assert.ok(body.products.length >= 8);
    assert.ok(body.promotions.length >= 3);

    const trace = await waitForTrace(
      collectorUrl,
      traceId,
      (t) =>
        t.service_names.includes('storefront-bff') &&
        t.service_names.includes('catalog-service') &&
        t.service_names.includes('pricing-service') &&
        t.spans.some((s) => s.db?.system === 'postgresql') &&
        t.spans.some((s) => s.db?.system === 'redis')
    );

    assert.strictEqual(trace.has_error, false);
    const bffServer = trace.spans.find((s) => s.service_name === 'storefront-bff' && s.span_kind === 'SERVER');
    const catalogServer = trace.spans.find((s) => s.service_name === 'catalog-service' && s.span_kind === 'SERVER');
    const pricingServer = trace.spans.find((s) => s.service_name === 'pricing-service' && s.span_kind === 'SERVER');
    const pricingClient = trace.spans.find(
      (s) => s.service_name === 'storefront-bff' && s.span_kind === 'CLIENT' && s.name.includes('/promotions/active')
    );
    assert.ok(bffServer && catalogServer && pricingServer && pricingClient);
    assert.ok(Array.isArray((pricingServer.http?.response_body as any)?.promotions));
    assert.ok(Array.isArray((pricingClient.http?.response_body as any)?.promotions));
  });

  it('propagates a single trace across all 6 backend services including async fulfillment & Java payment', async () => {
    const traceId = generateTraceId();
    const rootSpanId = generateSpanId();

    const res = await fetch(`${bffUrl}/api/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        traceparent: formatTraceparent(traceId, rootSpanId),
        'x-tracing-id': traceId
      },
      body: JSON.stringify({
        sessionId: 'e2e-checkout',
        items: [{ shoeId: 'air-stride-pro', name: 'Air Stride Pro', size: 'US 10', quantity: 1, unitPrice: 165 }],
        promoCode: 'SAVE15',
        shippingTier: 'express',
        cardToken: 'tok_super_secret_card',
        asyncReceiptAudit: true
      })
    });
    assert.strictEqual(res.status, 201);
    const orderBody = (await res.json()) as any;
    assert.strictEqual(orderBody.status, 'PAID');
    assert.strictEqual(orderBody.activeTraceId, traceId);

    // Wait for async fulfillment + callback + async Java payment audit to complete and flush
    const trace = await waitForTrace(
      collectorUrl,
      traceId,
      (t) =>
        t.service_names.includes('storefront-bff') &&
        t.service_names.includes('order-service') &&
        t.service_names.includes('inventory-service') &&
        t.service_names.includes('pricing-service') &&
        t.service_names.includes('payment-service') &&
        t.service_names.includes('fulfillment-service') &&
        t.spans.some((s) => s.name === 'async_fulfillment_pipeline') &&
        t.spans.some((s) => s.name === 'notify_customer_email') &&
        t.spans.some((s) => s.service_name === 'order-service' && s.name.includes('/status')),
      12000
    );

    assert.strictEqual(trace.has_error, false);
    assert.ok(trace.span_count >= 15, `Expected >= 15 spans in full checkout DAG, got ${trace.span_count}`);

    // Verify order transitioned asynchronously to SHIPPED
    const orderStatusRes = await fetch(`${bffUrl}/api/orders/${orderBody.orderId}`);
    assert.strictEqual(orderStatusRes.status, 200);
    const updatedOrder = (await orderStatusRes.json()) as any;
    assert.strictEqual(updatedOrder.status, 'SHIPPED');
    assert.ok(updatedOrder.trackingNumber);

    // Verify sensitive cardToken was redacted on order-service / payment-service HTTP spans
    const orderServerSpan = trace.spans.find(
      (s) => s.service_name === 'order-service' && s.span_kind === 'SERVER' && s.name.includes('/orders')
    );
    assert.strictEqual((orderServerSpan?.http?.request_body as any)?.cardToken, '[REDACTED]');

    // Verify Memcached + Redis + SQL spans are all present
    const dbSystems = new Set(trace.spans.filter((s) => s.db).map((s) => s.db!.system));
    assert.ok(dbSystems.has('redis'));
    assert.ok(dbSystems.has('memcached'));
    assert.ok(dbSystems.has('postgresql'));
  });

  it('captures Redis idempotency cache HIT on duplicate checkout', async () => {
    const idemKey = `e2e-idem-${Date.now()}`;
    const payload = {
      sessionId: 'e2e-idem',
      items: [{ shoeId: 'cloud-runner-x', name: 'Cloud Runner X', size: 'US 9', quantity: 1, unitPrice: 140 }],
      idempotencyKey: idemKey
    };

    const first = await fetch(`${bffUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    assert.strictEqual(first.status, 201);

    const dupTraceId = generateTraceId();
    const dupRootId = generateSpanId();
    const second = await fetch(`${bffUrl}/api/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        traceparent: formatTraceparent(dupTraceId, dupRootId),
        'x-tracing-id': dupTraceId
      },
      body: JSON.stringify(payload)
    });
    assert.strictEqual(second.status, 200);
    const secondBody = (await second.json()) as any;
    assert.strictEqual(secondBody.cachedIdempotency, true);

    const trace = await waitForTrace(
      collectorUrl,
      dupTraceId,
      (t) => t.spans.some((s) => s.service_name === 'order-service' && s.db?.system === 'redis' && s.db?.cache_hit === true)
    );
    const hitSpan = trace.spans.find(
      (s) => s.service_name === 'order-service' && s.db?.system === 'redis' && s.db?.cache_hit === true
    );
    assert.ok(hitSpan);
  });

  it('records error and compensating inventory release saga on payment decline (402)', async () => {
    const traceId = generateTraceId();
    const rootId = generateSpanId();

    const res = await fetch(`${bffUrl}/api/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        traceparent: formatTraceparent(traceId, rootId),
        'x-tracing-id': traceId
      },
      body: JSON.stringify({
        sessionId: 'e2e-decline',
        items: [{ shoeId: 'terra-trail-gtx', name: 'Terra Trail GTX', size: 'US 10', quantity: 1, unitPrice: 185 }],
        simulateDecline: true
      })
    });
    assert.strictEqual(res.status, 402);
    const errBody = (await res.json()) as any;
    assert.strictEqual(errBody.sagaRolledBack, true);

    const trace = await waitForTrace(
      collectorUrl,
      traceId,
      (t) =>
        t.has_error === true &&
        t.spans.some((s) => s.service_name === 'payment-service' && s.http?.status_code === 402) &&
        t.spans.some((s) => s.service_name === 'inventory-service' && s.name.includes('/inventory/release'))
    );
    assert.strictEqual(trace.has_error, true);
  });

  it('detects slow Python catalog SQL queries via Collector min_db_duration_ms filter', async () => {
    const traceId = generateTraceId();
    const rootId = generateSpanId();

    const res = await fetch(`${bffUrl}/api/home?slow=true`, {
      headers: {
        traceparent: formatTraceparent(traceId, rootId),
        'x-tracing-id': traceId
      }
    });
    assert.strictEqual(res.status, 200);

    await waitForTrace(
      collectorUrl,
      traceId,
      (t) => t.spans.some((s) => s.service_name === 'catalog-service' && s.name === 'slow_catalog_scan' && s.duration_ms >= 100)
    );
  });

  it('isolates trace contexts across 8 concurrent polyglot requests with zero cross-contamination', async () => {
    const requests = Array.from({ length: 8 }, async (_, idx) => {
      const traceId = generateTraceId();
      const spanId = generateSpanId();
      const res = await fetch(`${bffUrl}/api/shoes/air-stride-pro?req=${idx}`, {
        headers: {
          traceparent: formatTraceparent(traceId, spanId),
          'x-tracing-id': traceId
        }
      });
      assert.strictEqual(res.status, 200);
      const data = (await res.json()) as any;
      assert.strictEqual(data.activeTraceId, traceId);
      return traceId;
    });

    const traceIds = await Promise.all(requests);
    await Promise.all(
      traceIds.map((id) =>
        waitForTrace(
          collectorUrl,
          id,
          (t) =>
            t.service_names.includes('storefront-bff') &&
            t.service_names.includes('catalog-service') &&
            t.service_names.includes('inventory-service')
        )
      )
    );
  });
});
