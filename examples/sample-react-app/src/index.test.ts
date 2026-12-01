import { describe, it, after } from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import React from 'react';
import { CollectorServer, MemoryStorageEngine } from '@doomwatch/collector';
import { DoomwatchNodeSdk } from '@doomwatch/node';
import { DoomwatchBrowserSdk, resetBrowserHttpPatch } from '@doomwatch/react';
import { createServiceA } from 'example-service-a';
import { createServiceB } from 'example-service-b';
import { SampleStorefrontApp, SAMPLE_CATALOG } from './App.js';
import { startSampleReactAppServer } from './server.js';

describe('Sample React Storefront App', () => {
  let appServer: http.Server | null = null;
  let serviceAServer: http.Server | null = null;
  let serviceBServer: http.Server | null = null;
  let collector: CollectorServer | null = null;

  after(async () => {
    DoomwatchBrowserSdk.resetInstance();
    DoomwatchNodeSdk.resetInstance();
    resetBrowserHttpPatch();
    if (appServer) await new Promise<void>((r) => appServer!.close(() => r()));
    if (serviceAServer) await new Promise<void>((r) => serviceAServer!.close(() => r()));
    if (serviceBServer) await new Promise<void>((r) => serviceBServer!.close(() => r()));
    if (collector) await collector.stop();
  });

  it('exports typed React SampleStorefrontApp component and serves HTML + @doomwatch/react modules', async () => {
    const element = React.createElement(SampleStorefrontApp, {
      serviceAUrl: 'http://localhost:3001',
      collectorUrl: 'http://localhost:4000'
    });
    assert.ok(element);
    assert.ok(SAMPLE_CATALOG.length >= 3);

    appServer = await startSampleReactAppServer({
      port: 0,
      collectorUrl: 'http://localhost:4000',
      serviceAUrl: 'http://localhost:3001'
    });
    const appPort = (appServer.address() as any).port;

    const htmlRes = await fetch(`http://localhost:${appPort}/`);
    assert.strictEqual(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('Doomwatch Storefront Demo'));
    assert.ok(html.includes('/vendor/@doomwatch/react/sdk.js'));

    const sdkJsRes = await fetch(`http://localhost:${appPort}/vendor/@doomwatch/react/sdk.js`);
    assert.strictEqual(sdkJsRes.status, 200);
    const sdkJs = await sdkJsRes.text();
    assert.ok(sdkJs.includes('DoomwatchBrowserSdk'));

    const coreJsRes = await fetch(`http://localhost:${appPort}/vendor/@doomwatch/core/index.js`);
    assert.strictEqual(coreJsRes.status, 200);
  });

  it('executes end-to-end browser SDK interaction -> Service A -> Service B -> Collector', async () => {
    const storage = new MemoryStorageEngine();
    collector = new CollectorServer(
      {
        port: 0,
        mongoUri: '',
        mongoDbName: 'doomwatch',
        useMemoryFallback: true,
        batchFlushIntervalMs: 50,
        batchSize: 5,
        corsOrigin: '*',
        ttlDays: 0
      },
      storage
    );
    await collector.start();
    const collectorPort = (collector.getHttpServer().address() as any).port;
    const collectorUrl = `http://localhost:${collectorPort}`;

    const serviceBApp = createServiceB(collectorUrl);
    serviceBServer = await new Promise<http.Server>((resolve) => {
      const s = serviceBApp.listen(0, () => resolve(s));
    });
    const serviceBPort = (serviceBServer.address() as any).port;

    const serviceAApp = createServiceA(collectorUrl, `http://localhost:${serviceBPort}`);
    serviceAServer = await new Promise<http.Server>((resolve) => {
      const s = serviceAApp.listen(0, () => resolve(s));
    });
    const serviceAPort = (serviceAServer.address() as any).port;

    // Verify CORS preflight from browser origin 5173 to Service A
    const preflightRes = await fetch(`http://localhost:${serviceAPort}/orders`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type,traceparent,x-tracing-id'
      }
    });
    assert.strictEqual(preflightRes.status, 204);
    assert.strictEqual(preflightRes.headers.get('access-control-allow-origin'), '*');

    // Simulate browser global window & @doomwatch/react purchase interaction
    (globalThis as any).window = {
      location: { href: 'http://localhost:5173' },
      fetch: globalThis.fetch,
      addEventListener: () => {},
      removeEventListener: () => {}
    };
    (globalThis as any).document = { visibilityState: 'visible' };

    const sdk = DoomwatchBrowserSdk.init({
      serviceName: 'sample-react-app',
      collectorUrl,
      propagateToUrls: [`localhost:${serviceAPort}`],
      batchIntervalMs: 50,
      batchSize: 1
    });

    const interaction = sdk.startUserInteraction('Purchase Mechanical Keyboard');
    const orderRes = await (globalThis as any).window.fetch(`http://localhost:${serviceAPort}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ item: 'Mechanical Keyboard', price: 149 })
    });
    assert.strictEqual(orderRes.status, 201);
    const orderJson = (await orderRes.json()) as any;
    assert.strictEqual(orderJson.activeTraceId, interaction.traceId);
    interaction.end();
    await sdk.flush();

    // Give backend exporters + collector buffer a moment to flush
    await new Promise((r) => setTimeout(r, 350));

    const traceDetails = await storage.getTraceById(interaction.traceId);
    assert.ok(traceDetails, 'Trace should be stored in collector');
    assert.ok(
      traceDetails.service_names.includes('sample-react-app'),
      'Should include sample-react-app frontend span'
    );
    assert.ok(
      traceDetails.service_names.includes('order-service'),
      'Should include order-service (Service A) span'
    );
    assert.ok(
      traceDetails.service_names.includes('payment-service'),
      'Should include payment-service (Service B) span'
    );
  });
});
