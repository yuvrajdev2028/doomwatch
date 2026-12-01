import React, { useState } from 'react';
import { DoomwatchProvider, useDoomwatch } from '@doomwatch/react';

export interface CatalogItem {
  id: string;
  name: string;
  price: number;
  description: string;
}

export const SAMPLE_CATALOG: CatalogItem[] = [
  {
    id: 'sku-keyboard',
    name: 'Mechanical Keyboard',
    price: 149,
    description: 'Hot-swappable tactile switches with aluminum frame'
  },
  {
    id: 'sku-mouse',
    name: 'Precision Wireless Mouse',
    price: 79,
    description: 'Ultra-lightweight sensor with multi-host pairing'
  },
  {
    id: 'sku-hoodie',
    name: 'Doomwatch Trace Hoodie',
    price: 65,
    description: 'Heavyweight fleece embroidered with W3C span glyphs'
  }
];

export interface OrderTraceRecord {
  traceId: string;
  item: string;
  price: number;
  status: number;
  durationMs: number;
  response: unknown;
  error?: string;
}

export interface StorefrontProps {
  serviceAUrl?: string;
  collectorUrl?: string;
  dashboardUrl?: string;
}

export function StorefrontContent({
  serviceAUrl = 'http://localhost:3001',
  dashboardUrl = 'http://localhost:4000'
}: StorefrontProps) {
  const { startInteraction, activeTraceId, flush } = useDoomwatch();
  const [traces, setTraces] = useState<OrderTraceRecord[]>([]);
  const [busySku, setBusySku] = useState<string | null>(null);

  async function handlePurchase(item: CatalogItem) {
    setBusySku(item.id);
    const interaction = startInteraction(`Purchase ${item.name}`);
    const started = Date.now();
    try {
      const res = await fetch(`${serviceAUrl}/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item: item.name, price: item.price })
      });
      const payload = await res.json();
      interaction.end(res.ok ? undefined : new Error(`HTTP ${res.status}`));
      await flush();

      setTraces((prev) => [
        {
          traceId: interaction.traceId,
          item: item.name,
          price: item.price,
          status: res.status,
          durationMs: Date.now() - started,
          response: payload
        },
        ...prev
      ]);
    } catch (err: any) {
      interaction.end(err);
      await flush();
      setTraces((prev) => [
        {
          traceId: interaction.traceId,
          item: item.name,
          price: item.price,
          status: 0,
          durationMs: Date.now() - started,
          response: null,
          error: err?.message || 'Network request failed'
        },
        ...prev
      ]);
    } finally {
      setBusySku(null);
    }
  }

  return (
    <main>
      <header>
        <h1>Doomwatch Storefront</h1>
        <p>Active Trace: {activeTraceId ?? 'idle'}</p>
        <a href={dashboardUrl} target="_blank" rel="noreferrer">
          Open Doomwatch Dashboard
        </a>
      </header>

      <section aria-label="Product Catalog">
        {SAMPLE_CATALOG.map((item) => (
          <article key={item.id}>
            <h2>{item.name}</h2>
            <p>{item.description}</p>
            <strong>${item.price}</strong>
            <button
              type="button"
              disabled={busySku !== null}
              onClick={() => handlePurchase(item)}
            >
              {busySku === item.id ? 'Purchasing...' : 'Purchase'}
            </button>
          </article>
        ))}
      </section>

      <section aria-label="Captured Traces">
        <h2>Recent Distributed Traces</h2>
        {traces.map((t) => (
          <div key={t.traceId}>
            <code>{t.traceId}</code> — {t.item} (HTTP {t.status}, {t.durationMs}ms){' '}
            <a href={`${dashboardUrl}/?trace_id=${t.traceId}`} target="_blank" rel="noreferrer">
              Inspect in Dashboard
            </a>
          </div>
        ))}
      </section>
    </main>
  );
}

export function SampleStorefrontApp({
  serviceAUrl = 'http://localhost:3001',
  collectorUrl = 'http://localhost:4000',
  dashboardUrl = 'http://localhost:4000'
}: StorefrontProps) {
  return (
    <DoomwatchProvider
      serviceName="sample-react-app"
      collectorUrl={collectorUrl}
      propagateToUrls={[serviceAUrl]}
      batchIntervalMs={500}
      batchSize={2}
    >
      <StorefrontContent
        serviceAUrl={serviceAUrl}
        collectorUrl={collectorUrl}
        dashboardUrl={dashboardUrl}
      />
    </DoomwatchProvider>
  );
}

export default SampleStorefrontApp;
