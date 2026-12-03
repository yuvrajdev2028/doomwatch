import { DEFAULT_PORTS, startShoeStoreCluster } from './orchestrator.js';

async function main() {
  console.log('============================================================');
  console.log('   SOLECRAFT POLYGLOT SHOE STORE — DOOMWATCH SHOWCASE');
  console.log('============================================================');

  const cluster = await startShoeStoreCluster({ ports: DEFAULT_PORTS, quiet: false });

  console.log('\nAll services healthy:');
  console.log(`  Storefront UI (React)     : http://localhost:${cluster.ports.ui}`);
  console.log(`  Doomwatch Dashboard       : http://localhost:${cluster.ports.collector}`);
  console.log(`  Storefront BFF (Express)  : http://localhost:${cluster.ports.bff}`);
  console.log(`  Catalog (Python ASGI)     : http://localhost:${cluster.ports.catalog}`);
  console.log(`  Inventory (Java Spring)   : http://localhost:${cluster.ports.inventory}`);
  console.log(`  Pricing (Python WSGI)     : http://localhost:${cluster.ports.pricing}`);
  console.log(`  Order (Node Fastify)      : http://localhost:${cluster.ports.order}`);
  console.log(`  Payment (Java Spring)     : http://localhost:${cluster.ports.payment}`);
  console.log(`  Fulfillment (Node Async)  : http://localhost:${cluster.ports.fulfillment}`);
  console.log('\nPress Ctrl+C to shut down all services.');

  const shutdown = async () => {
    console.log('\nShutting down SoleCraft Shoe Store cluster...');
    await cluster.stop();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start Shoe Store cluster:', err);
  process.exit(1);
});
