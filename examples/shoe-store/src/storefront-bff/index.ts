import express from 'express';
import Doomwatch from '@doomwatch/node';

export interface ServiceUrls {
  collectorUrl: string;
  catalogUrl: string;
  inventoryUrl: string;
  pricingUrl: string;
  orderUrl: string;
  paymentUrl: string;
  fulfillmentUrl: string;
}

class InMemoryRedisCart {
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
    if (op === 'DEL') {
      const existed = this.store.delete(key);
      return existed ? 1 : 0;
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

export function createStorefrontBff(urls: ServiceUrls) {
  Doomwatch.init({
    serviceName: 'storefront-bff',
    collectorUrl: urls.collectorUrl,
    batchIntervalMs: 200,
    batchSize: 5
  });

  const cartCache = new InMemoryRedisCart();
  Doomwatch.instrumentRedis(cartCache, 'storefront-bff');

  const app = express();
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, traceparent, x-tracing-id, x-parent-id'
    );
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json());
  app.use(Doomwatch.middleware('storefront-bff'));

  app.get('/api/health', async (_req, res) => {
    const targets: Array<[string, string]> = [
      ['catalog-service', `${urls.catalogUrl}/health`],
      ['inventory-service', `${urls.inventoryUrl}/health`],
      ['pricing-service', `${urls.pricingUrl}/health`],
      ['order-service', `${urls.orderUrl}/health`],
      ['payment-service', `${urls.paymentUrl}/health`],
      ['fulfillment-service', `${urls.fulfillmentUrl}/health`]
    ];
    const results = await Promise.allSettled(targets.map(([, u]) => fetchJson(u)));
    const services: Record<string, any> = {};
    targets.forEach(([name], idx) => {
      const r = results[idx];
      services[name] =
        r.status === 'fulfilled' && r.value.ok
          ? { ok: true, ...(r.value.data || {}) }
          : { ok: false };
    });
    res.json({ status: 'ok', service: 'storefront-bff', downstream: services });
  });

  app.get('/api/home', async (req, res) => {
    const sessionId = String(req.query.sessionId || 'guest');
    const q = req.query.q ? `&q=${encodeURIComponent(String(req.query.q))}` : '';
    const category = req.query.category ? `&category=${encodeURIComponent(String(req.query.category))}` : '';
    const slow = req.query.slow === 'true' ? '&slow=true' : '';
    const queryStr = `?t=1${q}${category}${slow}`;

    try {
      const [catalogRes, promosRes, rawCart] = await Promise.all([
        fetchJson(`${urls.catalogUrl}/products${queryStr}`),
        fetchJson(`${urls.pricingUrl}/promotions/active`),
        cartCache.sendCommand({ name: 'GET', args: [`cart:${sessionId}`] })
      ]);

      res.json({
        products: catalogRes.data?.products || [],
        promotions: promosRes.data?.promotions || [],
        cart: rawCart ? JSON.parse(rawCart) : { items: [], promoCode: null },
        activeTraceId: Doomwatch.getActiveTraceId()
      });
    } catch (err: any) {
      res.status(502).json({ error: 'Failed to load storefront home', message: err.message });
    }
  });

  app.get('/api/shoes/:id', async (req, res) => {
    const shoeId = req.params.id;
    try {
      const [productRes, stockRes, reviewsRes, recRes] = await Promise.all([
        fetchJson(`${urls.catalogUrl}/products/${shoeId}`),
        fetchJson(`${urls.inventoryUrl}/inventory/${shoeId}`),
        fetchJson(`${urls.catalogUrl}/products/${shoeId}/reviews`),
        fetchJson(`${urls.catalogUrl}/products/${shoeId}/recommendations`)
      ]);

      if (!productRes.ok) {
        return res.status(productRes.status).json(productRes.data);
      }

      return res.json({
        product: productRes.data.product,
        cacheHit: productRes.data.cacheHit,
        sizes: stockRes.data?.sizes || [],
        reviews: reviewsRes.data?.reviews || [],
        recommendations: recRes.data?.recommendations || [],
        activeTraceId: Doomwatch.getActiveTraceId()
      });
    } catch (err: any) {
      return res.status(502).json({ error: 'Failed to fetch shoe details', message: err.message });
    }
  });

  app.post('/api/shoes/:id/reviews', async (req, res) => {
    const result = await fetchJson(`${urls.catalogUrl}/products/${req.params.id}/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {})
    });
    res.status(result.status).json(result.data);
  });

  app.get('/api/cart/:sessionId', async (req, res) => {
    const raw = await cartCache.sendCommand({ name: 'GET', args: [`cart:${req.params.sessionId}`] });
    const cart = raw ? JSON.parse(raw) : { items: [], promoCode: null };
    let quote = null;
    if (cart.items.length > 0) {
      const qRes = await fetchJson(`${urls.pricingUrl}/pricing/quote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: cart.items, promoCode: cart.promoCode })
      });
      if (!qRes.ok) {
        return res.status(qRes.status).json(qRes.data);
      }
      quote = qRes.data;
    }
    return res.json({ ...cart, quote, activeTraceId: Doomwatch.getActiveTraceId() });
  });

  app.post('/api/cart/:sessionId/items', async (req, res) => {
    const key = `cart:${req.params.sessionId}`;
    const raw = await cartCache.sendCommand({ name: 'GET', args: [key] });
    const cart: { items: any[]; promoCode?: string | null } = raw ? JSON.parse(raw) : { items: [], promoCode: null };
    const { shoeId, name, size = 'US 10', quantity = 1, unitPrice, promoCode } = req.body || {};

    if (shoeId) {
      const existing = cart.items.find((i) => i.shoeId === shoeId && i.size === size);
      if (existing) {
        existing.quantity += Number(quantity);
      } else {
        cart.items.push({ shoeId, name, size, quantity: Number(quantity), unitPrice });
      }
    }
    if (promoCode !== undefined) {
      cart.promoCode = promoCode;
    }

    await cartCache.sendCommand({ name: 'SET', args: [key, JSON.stringify(cart)] });
    const qRes = cart.items.length
      ? await fetchJson(`${urls.pricingUrl}/pricing/quote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: cart.items, promoCode: cart.promoCode })
        })
      : { ok: true, status: 200, data: null };

    if (!qRes.ok) {
      return res.status(qRes.status).json(qRes.data);
    }
    return res.status(200).json({ ...cart, quote: qRes.data, activeTraceId: Doomwatch.getActiveTraceId() });
  });

  app.delete('/api/cart/:sessionId/items/:shoeId', async (req, res) => {
    const key = `cart:${req.params.sessionId}`;
    const raw = await cartCache.sendCommand({ name: 'GET', args: [key] });
    const cart: { items: any[]; promoCode?: string | null } = raw ? JSON.parse(raw) : { items: [], promoCode: null };
    const size = req.query.size ? String(req.query.size) : null;
    cart.items = cart.items.filter((i) => !(i.shoeId === req.params.shoeId && (!size || i.size === size)));
    await cartCache.sendCommand({ name: 'SET', args: [key, JSON.stringify(cart)] });
    res.json({ ...cart, activeTraceId: Doomwatch.getActiveTraceId() });
  });

  app.post('/api/checkout', async (req, res) => {
    const body = req.body || {};
    const sessionId = body.sessionId || 'guest';

    const orderRes = await fetchJson(`${urls.orderUrl}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    if (orderRes.ok) {
      await cartCache.sendCommand({ name: 'DEL', args: [`cart:${sessionId}`] });
    }

    res.status(orderRes.status).json({
      ...(orderRes.data || {}),
      activeTraceId: Doomwatch.getActiveTraceId()
    });
  });

  app.get('/api/orders', async (_req, res) => {
    const result = await fetchJson(`${urls.orderUrl}/orders`);
    res.status(result.status).json(result.data);
  });

  app.get('/api/orders/:orderId', async (req, res) => {
    const result = await fetchJson(`${urls.orderUrl}/orders/${req.params.orderId}`);
    res.status(result.status).json(result.data);
  });

  app.post('/api/orders/:orderId/cancel', async (req, res) => {
    const result = await fetchJson(`${urls.orderUrl}/orders/${req.params.orderId}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {})
    });
    res.status(result.status).json(result.data);
  });

  return app;
}

if (process.argv[1]?.endsWith('storefront-bff/index.js')) {
  const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 4101;
  const app = createStorefrontBff({
    collectorUrl: process.env.DOOMWATCH_COLLECTOR_URL || 'http://localhost:4000',
    catalogUrl: process.env.CATALOG_SERVICE_URL || 'http://localhost:4102',
    inventoryUrl: process.env.INVENTORY_SERVICE_URL || 'http://localhost:4103',
    pricingUrl: process.env.PRICING_SERVICE_URL || 'http://localhost:4104',
    orderUrl: process.env.ORDER_SERVICE_URL || 'http://localhost:4105',
    paymentUrl: process.env.PAYMENT_SERVICE_URL || 'http://localhost:4106',
    fulfillmentUrl: process.env.FULFILLMENT_SERVICE_URL || 'http://localhost:4107'
  });
  app.listen(port, () => {
    console.log(`[Storefront BFF (Node Express)] Listening on http://localhost:${port}`);
  });
}
