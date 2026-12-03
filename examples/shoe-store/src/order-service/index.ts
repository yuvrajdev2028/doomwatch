import Fastify from 'fastify';
import Doomwatch from '@doomwatch/node';

export interface OrderServiceUrls {
  collectorUrl: string;
  inventoryUrl: string;
  pricingUrl: string;
  paymentUrl: string;
  fulfillmentUrl: string;
}

class MockOrderPgDb {
  private orders = new Map<string, any>();

  async query(sqlText: string, values?: any[]): Promise<{ rows: any[]; rowCount: number }> {
    await new Promise((resolve) => setTimeout(resolve, 6));
    if (/insert\s+into\s+orders/i.test(sqlText) && values?.[0]) {
      return { rows: [], rowCount: 1 };
    }
    if (/update\s+orders/i.test(sqlText)) {
      return { rows: [], rowCount: 1 };
    }
    return { rows: Array.from(this.orders.values()), rowCount: this.orders.size };
  }

  saveOrder(order: any): void {
    this.orders.set(order.orderId, order);
  }

  getOrder(orderId: string): any {
    return this.orders.get(orderId) || null;
  }

  listOrders(): any[] {
    return Array.from(this.orders.values()).sort((a, b) => b.createdAt - a.createdAt);
  }
}

class MockOrderRedis {
  private store = new Map<string, string>();

  async sendCommand(command: { name: string; args: any[] }): Promise<any> {
    await new Promise((resolve) => setTimeout(resolve, 2));
    const op = command.name.toUpperCase();
    const [key, val] = command.args;
    if (op === 'GET') {
      return this.store.has(key) ? this.store.get(key)! : null;
    }
    if (op === 'SET') {
      this.store.set(key, String(val));
      return 'OK';
    }
    return null;
  }
}

async function fetchJson(url: string, init?: RequestInit): Promise<{ status: number; ok: boolean; data: any }> {
  const res = await fetch(url, init);
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, ok: res.ok, data };
}

export function createOrderService(urls: OrderServiceUrls) {
  Doomwatch.init({
    serviceName: 'order-service',
    collectorUrl: urls.collectorUrl,
    batchIntervalMs: 200,
    batchSize: 5,
    redactedKeys: ['cardToken']
  });

  const db = new MockOrderPgDb();
  const cache = new MockOrderRedis();
  Doomwatch.instrumentPg(db, 'order-service');
  Doomwatch.instrumentRedis(cache, 'order-service');

  const fastify = Fastify({ logger: false });
  fastify.register(Doomwatch.fastifyPlugin('order-service'));

  fastify.get('/health', async () => {
    return { status: 'ok', service: 'order-service', runtime: 'node-fastify' };
  });

  fastify.post('/orders', async (request, reply) => {
    const body = (request.body || {}) as any;
    const items = Array.isArray(body.items) ? body.items : [];
    if (items.length === 0) {
      return reply.code(400).send({ error: 'Order must contain at least one shoe item' });
    }

    const idempotencyKey = body.idempotencyKey || `idem-${Date.now()}`;
    const existingRaw = await cache.sendCommand({
      name: 'GET',
      args: [`order_idem:${idempotencyKey}`]
    });
    if (existingRaw) {
      const cachedOrder = JSON.parse(existingRaw);
      return reply.code(200).send({
        ...cachedOrder,
        cachedIdempotency: true,
        activeTraceId: Doomwatch.getActiveTraceId()
      });
    }

    const orderId = `ord-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

    // 1. Parallel availability & dynamic quote checks across Java + Python services
    const [availRes, quoteRes] = await Promise.all([
      fetchJson(`${urls.inventoryUrl}/inventory/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items })
      }),
      fetchJson(`${urls.pricingUrl}/pricing/quote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items,
          promoCode: body.promoCode,
          shippingTier: body.shippingTier || 'standard',
          country: body.country || 'US'
        })
      })
    ]);

    if (!quoteRes.ok) {
      return reply.code(quoteRes.status).send({
        error: quoteRes.data?.error || 'Pricing calculation failed',
        orderId,
        activeTraceId: Doomwatch.getActiveTraceId()
      });
    }

    if (!availRes.ok || (!availRes.data?.allAvailable && !body.forceOutOfStock)) {
      return reply.code(409).send({
        error: 'One or more shoe sizes are out of stock',
        details: availRes.data,
        orderId,
        activeTraceId: Doomwatch.getActiveTraceId()
      });
    }

    // 2. Reserve inventory in Java Spring Boot inventory-service
    const reserveRes = await fetchJson(`${urls.inventoryUrl}/inventory/reserve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderId,
        items,
        forceOutOfStock: Boolean(body.forceOutOfStock)
      })
    });

    if (!reserveRes.ok) {
      return reply.code(reserveRes.status).send({
        error: reserveRes.data?.error || 'Inventory reservation failed',
        orderId,
        activeTraceId: Doomwatch.getActiveTraceId()
      });
    }

    // 3. Charge payment in Java Spring Boot payment-service
    const totalAmount = quoteRes.data.total;
    const payRes = await fetchJson(`${urls.paymentUrl}/payments/charge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderId,
        amount: totalAmount,
        currency: 'USD',
        cardToken: body.cardToken || 'tok_visa_4242',
        simulateDecline: Boolean(body.simulateDecline),
        simulateGatewayTimeout: Boolean(body.simulateGatewayTimeout),
        asyncReceiptAudit: Boolean(body.asyncReceiptAudit)
      })
    });

    if (!payRes.ok) {
      // Compensating Saga rollback: release reserved inventory
      await fetchJson(`${urls.inventoryUrl}/inventory/release`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, items })
      });

      await db.query(
        `INSERT INTO orders (order_id, total_amount, status) VALUES ('${orderId}', ${totalAmount}, 'PAYMENT_FAILED');`,
        [orderId]
      );

      return reply.code(payRes.status).send({
        error: payRes.data?.error || 'Payment authorization failed (inventory released)',
        sagaRolledBack: true,
        orderId,
        payment: payRes.data,
        activeTraceId: Doomwatch.getActiveTraceId()
      });
    }

    // 4. Persist confirmed order & cache idempotency record
    const orderRecord = {
      orderId,
      items,
      quote: quoteRes.data,
      payment: payRes.data,
      status: 'PAID',
      fulfillmentStatus: 'QUEUED',
      trackingNumber: null as string | null,
      timeline: [
        { stage: 'ORDER_CREATED', at: Date.now() },
        { stage: 'INVENTORY_RESERVED', at: Date.now() },
        { stage: 'PAYMENT_CAPTURED', at: Date.now() }
      ],
      createdAt: Date.now()
    };
    db.saveOrder(orderRecord);

    await db.query(
      `INSERT INTO orders (order_id, total_amount, status) VALUES ('${orderId}', ${totalAmount}, 'PAID');`,
      [orderId]
    );
    await cache.sendCommand({
      name: 'SET',
      args: [`order_idem:${idempotencyKey}`, JSON.stringify(orderRecord), 'EX', '3600']
    });

    const activeTraceId = Doomwatch.getActiveTraceId();

    // 5. Detached async background fulfillment dispatch (preserves AsyncLocalStorage trace context!)
    setTimeout(() => {
      Promise.resolve(
        Doomwatch.startSpan(
          'async_post_order_pipeline',
          { kind: 'INTERNAL', metadata: { orderId, itemCount: items.length } },
          async () => {
            await fetchJson(`${urls.fulfillmentUrl}/fulfillment/dispatch`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                orderId,
                items,
                customerEmail: body.customerEmail || 'sneakerhead@solecraft.dev',
                shippingTier: body.shippingTier || 'standard'
              })
            });
          }
        )
      ).catch(() => {});
    }, 120);

    return reply.code(201).send({
      ...orderRecord,
      cachedIdempotency: false,
      activeTraceId
    });
  });

  fastify.get('/orders', async () => {
    return { orders: db.listOrders() };
  });

  fastify.get('/orders/:orderId', async (request, reply) => {
    const { orderId } = request.params as { orderId: string };
    const order = db.getOrder(orderId);
    if (!order) {
      return reply.code(404).send({ error: `Order '${orderId}' not found` });
    }
    return order;
  });

  fastify.post('/orders/:orderId/status', async (request, reply) => {
    const { orderId } = request.params as { orderId: string };
    const body = (request.body || {}) as any;
    const order = db.getOrder(orderId);
    if (!order) {
      return reply.code(404).send({ error: `Order '${orderId}' not found` });
    }

    if (body.status) {
      order.status = body.status;
      order.fulfillmentStatus = body.status;
    }
    if (body.trackingNumber) {
      order.trackingNumber = body.trackingNumber;
    }
    order.timeline.push({ stage: body.status || 'UPDATED', at: Date.now() });

    await db.query(`UPDATE orders SET status = '${order.status}' WHERE order_id = '${orderId}';`);
    return reply.send(order);
  });

  fastify.post('/orders/:orderId/cancel', async (request, reply) => {
    const { orderId } = request.params as { orderId: string };
    const order = db.getOrder(orderId);
    if (!order) {
      return reply.code(404).send({ error: `Order '${orderId}' not found` });
    }

    await Promise.all([
      fetchJson(`${urls.paymentUrl}/payments/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId })
      }),
      fetchJson(`${urls.inventoryUrl}/inventory/release`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, items: order.items })
      })
    ]);

    order.status = 'CANCELLED';
    order.fulfillmentStatus = 'CANCELLED';
    order.timeline.push({ stage: 'ORDER_CANCELLED', at: Date.now() });
    await db.query(`UPDATE orders SET status = 'CANCELLED' WHERE order_id = '${orderId}';`);

    return reply.send({ ...order, activeTraceId: Doomwatch.getActiveTraceId() });
  });

  return fastify;
}

if (process.argv[1]?.endsWith('order-service/index.js')) {
  const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 4105;
  const app = createOrderService({
    collectorUrl: process.env.DOOMWATCH_COLLECTOR_URL || 'http://localhost:4000',
    inventoryUrl: process.env.INVENTORY_SERVICE_URL || 'http://localhost:4103',
    pricingUrl: process.env.PRICING_SERVICE_URL || 'http://localhost:4104',
    paymentUrl: process.env.PAYMENT_SERVICE_URL || 'http://localhost:4106',
    fulfillmentUrl: process.env.FULFILLMENT_SERVICE_URL || 'http://localhost:4107'
  });
  app.listen({ port, host: '0.0.0.0' }).then(() => {
    console.log(`[Order Service (Node Fastify)] Listening on http://localhost:${port}`);
  });
}
