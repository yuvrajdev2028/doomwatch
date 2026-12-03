import express from 'express';
import Doomwatch from '@doomwatch/node';

class MockShipmentPgDb {
  private shipmentsByOrder = new Map<string, any>();

  async query(sqlText: string): Promise<{ rows: any[]; rowCount: number }> {
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (/insert|update/i.test(sqlText)) {
      return { rows: [], rowCount: 1 };
    }
    return { rows: Array.from(this.shipmentsByOrder.values()), rowCount: this.shipmentsByOrder.size };
  }

  save(shipment: any): void {
    this.shipmentsByOrder.set(shipment.orderId, shipment);
  }

  getByOrder(orderId: string): any {
    return this.shipmentsByOrder.get(orderId) || null;
  }

  getById(shipmentId: string): any {
    return Array.from(this.shipmentsByOrder.values()).find((s) => s.shipmentId === shipmentId) || null;
  }
}

export function createFulfillmentService(collectorUrl: string, orderServiceUrl: string) {
  Doomwatch.init({
    serviceName: 'fulfillment-service',
    collectorUrl,
    batchIntervalMs: 200,
    batchSize: 5
  });

  const db = new MockShipmentPgDb();
  Doomwatch.instrumentPg(db, 'fulfillment-service');

  const app = express();
  app.use(express.json());
  app.use(Doomwatch.middleware('fulfillment-service'));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'fulfillment-service', runtime: 'node-express-async' });
  });

  app.post('/fulfillment/dispatch', async (req, res) => {
    const { orderId = 'ord-unknown', customerEmail = 'buyer@solecraft.dev', shippingTier = 'standard' } = req.body || {};
    const shipmentId = `shp-${Date.now()}`;
    const trackingNumber = `SC-${Math.floor(100000 + Math.random() * 900000)}`;

    const shipment = {
      shipmentId,
      orderId,
      trackingNumber,
      shippingTier,
      status: 'QUEUED',
      createdAt: Date.now()
    };
    db.save(shipment);
    await db.query(`INSERT INTO shipments (shipment_id, order_id, status) VALUES ('${shipmentId}', '${orderId}', 'QUEUED');`);

    const activeTraceId = Doomwatch.getActiveTraceId();

    // Detached asynchronous multi-step fulfillment pipeline continuing the same distributed trace
    Promise.resolve(
      Doomwatch.startSpan(
        'async_fulfillment_pipeline',
        { kind: 'INTERNAL', metadata: { shipmentId, orderId, shippingTier } },
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 140));
          await Doomwatch.startSpan(
            'generate_shipping_label',
            { kind: 'INTERNAL', metadata: { carrier: shippingTier === 'express' ? 'SoleAir' : 'SoleGround', trackingNumber } },
            async () => {
              shipment.status = 'LABEL_CREATED';
              await db.query(
                `UPDATE shipments SET status = 'LABEL_CREATED', tracking = '${trackingNumber}' WHERE shipment_id = '${shipmentId}';`
              );
            }
          );

          await Doomwatch.startSpan(
            'notify_customer_email',
            { kind: 'INTERNAL', metadata: { recipient: customerEmail, template: 'order_shipped' } },
            async () => {
              await new Promise((resolve) => setTimeout(resolve, 60));
              shipment.status = 'SHIPPED';
            }
          );

          // Callback to Order Service to mark order SHIPPED
          await fetch(`${orderServiceUrl}/orders/${orderId}/status`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'SHIPPED', trackingNumber })
          });
        }
      )
    ).catch(() => {});

    res.status(202).json({
      accepted: true,
      shipmentId,
      trackingNumber,
      status: 'QUEUED',
      activeTraceId
    });
  });

  app.get('/fulfillment/shipments/:orderId', (req, res) => {
    const shipment = db.getByOrder(req.params.orderId);
    if (!shipment) {
      return res.status(404).json({ error: 'Shipment not found' });
    }
    return res.json(shipment);
  });

  app.post('/fulfillment/shipments/:shipmentId/advance', async (req, res) => {
    const shipment = db.getById(req.params.shipmentId);
    if (!shipment) {
      return res.status(404).send({ error: 'Shipment not found' });
    }
    shipment.status = req.body?.status || 'DELIVERED';
    await db.query(`UPDATE shipments SET status = '${shipment.status}' WHERE shipment_id = '${shipment.shipmentId}';`);
    return res.json(shipment);
  });

  return app;
}

if (process.argv[1]?.endsWith('fulfillment-service/index.js')) {
  const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 4107;
  const collectorUrl = process.env.DOOMWATCH_COLLECTOR_URL || 'http://localhost:4000';
  const orderServiceUrl = process.env.ORDER_SERVICE_URL || 'http://localhost:4105';
  const app = createFulfillmentService(collectorUrl, orderServiceUrl);
  app.listen(port, () => {
    console.log(`[Fulfillment Service (Node Async)] Listening on http://localhost:${port}`);
  });
}
