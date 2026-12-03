import { spawn, ChildProcess } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CollectorServer, MemoryStorageEngine } from '@doomwatch/collector';
import { startShoeStoreUiServer } from './shoe-store-ui/server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHOE_STORE_ROOT = path.resolve(__dirname, '..');

export interface ShoeStorePorts {
  collector: number;
  bff: number;
  catalog: number;
  inventory: number;
  pricing: number;
  order: number;
  payment: number;
  fulfillment: number;
  ui: number;
}

export const DEFAULT_PORTS: ShoeStorePorts = {
  collector: 4000,
  bff: 4101,
  catalog: 4102,
  inventory: 4103,
  pricing: 4104,
  order: 4105,
  payment: 4106,
  fulfillment: 4107,
  ui: 5174
};

export async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as net.AddressInfo;
      const port = addr.port;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
    srv.on('error', reject);
  });
}

export async function allocateFreePorts(): Promise<ShoeStorePorts> {
  const [collector, bff, catalog, inventory, pricing, order, payment, fulfillment, ui] = await Promise.all([
    getFreePort(),
    getFreePort(),
    getFreePort(),
    getFreePort(),
    getFreePort(),
    getFreePort(),
    getFreePort(),
    getFreePort(),
    getFreePort()
  ]);
  return { collector, bff, catalog, inventory, pricing, order, payment, fulfillment, ui };
}

async function waitForHealth(url: string, name: string, timeoutMs: number = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${name} health check at ${url}`);
}

export interface ShoeStoreCluster {
  ports: ShoeStorePorts;
  collectorServer: CollectorServer;
  uiServer: http.Server;
  stop: () => Promise<void>;
}

export async function startShoeStoreCluster(options: {
  ports?: ShoeStorePorts;
  quiet?: boolean;
} = {}): Promise<ShoeStoreCluster> {
  const ports = options.ports || DEFAULT_PORTS;
  const quiet = Boolean(options.quiet);
  const children: ChildProcess[] = [];

  const storage = new MemoryStorageEngine();
  const collectorServer = new CollectorServer(
    {
      port: ports.collector,
      mongoUri: '',
      mongoDbName: 'doomwatch',
      batchFlushIntervalMs: 100,
      batchSize: 5,
      corsOrigin: '*',
      useMemoryFallback: true,
      ttlDays: 0
    },
    storage
  );
  await collectorServer.start();

  const collectorUrl = `http://127.0.0.1:${ports.collector}`;
  const catalogUrl = `http://127.0.0.1:${ports.catalog}`;
  const inventoryUrl = `http://127.0.0.1:${ports.inventory}`;
  const pricingUrl = `http://127.0.0.1:${ports.pricing}`;
  const orderUrl = `http://127.0.0.1:${ports.order}`;
  const paymentUrl = `http://127.0.0.1:${ports.payment}`;
  const fulfillmentUrl = `http://127.0.0.1:${ports.fulfillment}`;
  const bffUrl = `http://127.0.0.1:${ports.bff}`;

  const spawnService = (name: string, cmd: string, args: string[], env: Record<string, string>) => {
    const child = spawn(cmd, args, {
      cwd: SHOE_STORE_ROOT,
      env: { ...process.env, ...env },
      stdio: quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit'
    });
    if (quiet) {
      child.stderr?.on('data', (chunk) => {
        const msg = chunk.toString();
        if (msg.includes('ERROR') || msg.includes('Traceback') || msg.includes('Exception')) {
          process.stderr.write(`[${name}] ${msg}`);
        }
      });
    }
    children.push(child);
    return child;
  };

  // Start Python services
  spawnService('catalog-service', 'python3', ['catalog-service/app.py'], {
    PORT: String(ports.catalog),
    DOOMWATCH_COLLECTOR_URL: collectorUrl
  });

  spawnService('pricing-service', 'python3', ['pricing-service/app.py'], {
    PORT: String(ports.pricing),
    DOOMWATCH_COLLECTOR_URL: collectorUrl,
    CATALOG_SERVICE_URL: catalogUrl
  });

  // Start Java Spring Boot services
  spawnService(
    'inventory-service',
    'java',
    ['-Xmx256m', '-jar', 'inventory-service/target/inventory-service-0.1.0.jar'],
    {
      PORT: String(ports.inventory),
      DOOMWATCH_COLLECTOR_URL: collectorUrl
    }
  );

  spawnService(
    'payment-service',
    'java',
    ['-Xmx256m', '-jar', 'payment-service/target/payment-service-0.1.0.jar'],
    {
      PORT: String(ports.payment),
      DOOMWATCH_COLLECTOR_URL: collectorUrl,
      ORDER_SERVICE_URL: orderUrl
    }
  );

  // Start Node.js services
  spawnService('fulfillment-service', 'node', ['dist/fulfillment-service/index.js'], {
    PORT: String(ports.fulfillment),
    DOOMWATCH_COLLECTOR_URL: collectorUrl,
    ORDER_SERVICE_URL: orderUrl
  });

  spawnService('order-service', 'node', ['dist/order-service/index.js'], {
    PORT: String(ports.order),
    DOOMWATCH_COLLECTOR_URL: collectorUrl,
    INVENTORY_SERVICE_URL: inventoryUrl,
    PRICING_SERVICE_URL: pricingUrl,
    PAYMENT_SERVICE_URL: paymentUrl,
    FULFILLMENT_SERVICE_URL: fulfillmentUrl
  });

  spawnService('storefront-bff', 'node', ['dist/storefront-bff/index.js'], {
    PORT: String(ports.bff),
    DOOMWATCH_COLLECTOR_URL: collectorUrl,
    CATALOG_SERVICE_URL: catalogUrl,
    INVENTORY_SERVICE_URL: inventoryUrl,
    PRICING_SERVICE_URL: pricingUrl,
    ORDER_SERVICE_URL: orderUrl,
    PAYMENT_SERVICE_URL: paymentUrl,
    FULFILLMENT_SERVICE_URL: fulfillmentUrl
  });

  const uiServer = await startShoeStoreUiServer({
    port: ports.ui,
    collectorUrl,
    bffUrl,
    dashboardUrl: collectorUrl
  });

  const stop = async () => {
    await new Promise<void>((resolve) => uiServer.close(() => resolve()));
    for (const child of children) {
      if (!child.killed) {
        child.kill('SIGTERM');
      }
    }
    await new Promise((r) => setTimeout(r, 300));
    for (const child of children) {
      if (child.exitCode === null) {
        child.kill('SIGKILL');
      }
    }
    await collectorServer.stop();
  };

  try {
    await Promise.all([
      waitForHealth(`${collectorUrl}/health`, 'collector'),
      waitForHealth(`${catalogUrl}/health`, 'catalog-service'),
      waitForHealth(`${pricingUrl}/health`, 'pricing-service'),
      waitForHealth(`${inventoryUrl}/health`, 'inventory-service', 45000),
      waitForHealth(`${paymentUrl}/health`, 'payment-service', 45000),
      waitForHealth(`${fulfillmentUrl}/health`, 'fulfillment-service'),
      waitForHealth(`${orderUrl}/health`, 'order-service'),
      waitForHealth(`${bffUrl}/api/health`, 'storefront-bff')
    ]);
  } catch (err) {
    await stop();
    throw err;
  }

  return { ports, collectorServer, uiServer, stop };
}
