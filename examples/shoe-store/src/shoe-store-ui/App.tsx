import React, { useState } from 'react';
import { DoomwatchProvider, useDoomwatch } from '@doomwatch/react';

export interface ShoeItem {
  id: string;
  name: string;
  brand: string;
  category: string;
  price: number;
  description: string;
}

export interface ShoeStoreAppProps {
  collectorUrl: string;
  bffUrl: string;
  initialProducts?: ShoeItem[];
}

function ShoeStoreContent({
  bffUrl,
  initialProducts = []
}: {
  bffUrl: string;
  initialProducts?: ShoeItem[];
}) {
  const { startInteraction, activeTraceId, flush } = useDoomwatch();
  const [status, setStatus] = useState<string>('Ready');

  async function checkoutShoe(shoe: ShoeItem) {
    const interaction = startInteraction(`Checkout ${shoe.name}`);
    setStatus(`Checking out ${shoe.name}...`);
    try {
      const res = await fetch(`${bffUrl}/api/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [{ shoeId: shoe.id, size: 'US 10', quantity: 1, unitPrice: shoe.price }],
          shippingTier: 'standard'
        })
      });
      interaction.end(res.ok ? undefined : new Error(`HTTP ${res.status}`));
      await flush();
      setStatus(res.ok ? `Order placed (trace ${interaction.traceId})` : `Failed (${res.status})`);
    } catch (err: any) {
      interaction.end(err);
      await flush();
      setStatus(`Error: ${err?.message || 'checkout failed'}`);
    }
  }

  return (
    <main>
      <p data-testid="trace-status">{activeTraceId ? `Tracing ${activeTraceId}` : status}</p>
      <ul>
        {initialProducts.map((shoe) => (
          <li key={shoe.id}>
            <span>{shoe.name}</span>
            <button type="button" onClick={() => checkoutShoe(shoe)}>
              Buy ${shoe.price}
            </button>
          </li>
        ))}
      </ul>
    </main>
  );
}

export function ShoeStoreApp({ collectorUrl, bffUrl, initialProducts = [] }: ShoeStoreAppProps) {
  return (
    <DoomwatchProvider
      serviceName="shoe-store-ui"
      collectorUrl={collectorUrl}
      batchIntervalMs={200}
      batchSize={5}
    >
      <ShoeStoreContent bffUrl={bffUrl} initialProducts={initialProducts} />
    </DoomwatchProvider>
  );
}
