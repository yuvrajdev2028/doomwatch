import { describe, it } from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import {
  Span,
  TraceContext,
  generateTraceId,
  generateSpanId,
  parseTraceparent
} from '@doomwatch/core';
import {
  initGlobalContextManager,
  runInTraceContext,
  getActiveTraceContext,
  getActiveSpan
} from './context.js';
import { DoomwatchExporter } from './exporter.js';
import { createDoomwatchMiddleware, createDoomwatchFastifyPlugin } from './middleware.js';
import { patchHttpClients } from './patch-http.js';
import { Doomwatch } from './sdk.js';

describe('OpenTelemetry Context Management', () => {
  it('should maintain ambient trace context across asynchronous Promise chains', async () => {
    initGlobalContextManager();

    const traceCtx: TraceContext = {
      trace_id: generateTraceId(),
      span_id: generateSpanId(),
      parent_span_id: null,
      trace_flags: '01'
    };

    const span: Span = {
      trace_id: traceCtx.trace_id,
      span_id: traceCtx.span_id,
      service_name: 'test-svc',
      runtime: 'node-test',
      span_kind: 'SERVER',
      name: 'GET /test',
      start_time_unix_ms: Date.now(),
      end_time_unix_ms: 0,
      duration_ms: 0
    };

    assert.strictEqual(getActiveTraceContext(), null);

    await runInTraceContext(traceCtx, span, async () => {
      // Step 1: Immediately active
      assert.strictEqual(getActiveTraceContext()?.trace_id, traceCtx.trace_id);
      assert.strictEqual(getActiveSpan()?.span_id, span.span_id);

      // Step 2: Across an async timer/microtask hop
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.strictEqual(getActiveTraceContext()?.trace_id, traceCtx.trace_id);
    });

    // Step 3: Outside context block, ambient context is safely cleaned up
    assert.strictEqual(getActiveTraceContext(), null);
  });
});

describe('Zero-Touch Outgoing HTTP Interception & Continuation', () => {
  const sharedExportedSpans: Span[] = [];
  const sharedMockExporter = {
    enqueue: (s: Span) => sharedExportedSpans.push(s),
    flush: async () => {},
    stop: async () => {}
  } as unknown as DoomwatchExporter;

  it('should automatically attach continuation trace headers to outbound HTTP calls', async () => {
    sharedExportedSpans.length = 0;

    // Auto-patch HTTP client
    patchHttpClients({
      serviceName: 'order-service',
      collectorUrl: 'http://localhost:9999',
      exporter: sharedMockExporter
    });

    // 1. Setup a Mock Downstream HTTP Target Server (Service B)
    let receivedHeaders: http.IncomingHttpHeaders = {};
    const downstreamServer = http.createServer((req, res) => {
      receivedHeaders = req.headers;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
    });

    await new Promise<void>((resolve) => downstreamServer.listen(0, resolve));
    const targetPort = (downstreamServer.address() as any).port;

    // 2. Simulate Incoming Request to Service A with an existing trace ID
    const incomingTraceId = '5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d';
    const incomingParentSpanId = '1122334455667788';
    const middleware = createDoomwatchMiddleware({
      serviceName: 'order-service',
      exporter: sharedMockExporter
    });

    // Mock incoming req & res
    const mockReq = {
      method: 'POST',
      url: '/orders',
      headers: {
        'x-tracing-id': incomingTraceId,
        'x-parent-id': incomingParentSpanId
      }
    } as any;

    const mockResHeaders: Record<string, string> = {};
    const mockRes = {
      statusCode: 200,
      setHeader: (k: string, v: string) => {
        mockResHeaders[k.toLowerCase()] = v;
      },
      getHeaders: () => mockResHeaders,
      write: () => true,
      end: (chunk: any) => chunk
    } as any;

    // Execute middleware and fire an outbound HTTP request inside it
    await new Promise<void>((resolve) => {
      middleware(mockReq, mockRes, async () => {
        // Here user runs their normal code without touching trace parameters!
        // Calling downstream Service B via native http.request
        http.get(`http://localhost:${targetPort}/inventory`, (res) => {
          res.resume();
          res.on('end', () => {
            mockRes.end('done');
            resolve();
          });
        });
      });
    });

    downstreamServer.close();

    // Verify continuation headers received by downstream server:
    assert.strictEqual(receivedHeaders['x-tracing-id'], incomingTraceId);
    assert.ok(receivedHeaders['traceparent']);

    const parsedTraceparent = parseTraceparent(receivedHeaders['traceparent'] as string);
    assert.ok(parsedTraceparent);
    assert.strictEqual(parsedTraceparent.trace_id, incomingTraceId);

    // Verify that parent_span_id received downstream matches Service A's server span
    const serverSpan = sharedExportedSpans.find((s) => s.span_kind === 'SERVER');
    const clientSpan = sharedExportedSpans.find((s) => s.span_kind === 'CLIENT');

    assert.ok(serverSpan, 'Server span should be recorded');
    assert.ok(clientSpan, 'Client span should be recorded');

    assert.strictEqual(clientSpan.trace_id, incomingTraceId);
    assert.strictEqual(clientSpan.parent_span_id, serverSpan.span_id);
  });

  it('should generate a fresh root trace ID for independent outbound requests', async () => {
    let capturedHeaders: http.IncomingHttpHeaders = {};
    const downstreamServer = http.createServer((req, res) => {
      capturedHeaders = req.headers;
      res.writeHead(200);
      res.end('ok');
    });

    await new Promise<void>((resolve) => downstreamServer.listen(0, resolve));
    const port = (downstreamServer.address() as any).port;

    // Outbound request made with NO active ambient context (e.g. background job)
    await new Promise<void>((resolve) => {
      http.get(`http://localhost:${port}/background-task`, (res) => {
        res.resume();
        res.on('end', () => resolve());
      });
    });

    downstreamServer.close();

    // Verify a fresh trace ID was automatically generated
    assert.ok(capturedHeaders['x-tracing-id']);
    assert.ok(capturedHeaders['traceparent']);
    assert.strictEqual((capturedHeaders['x-tracing-id'] as string).length, 32);
    assert.strictEqual(capturedHeaders['x-parent-id'], undefined);
  });

  it('should support global fetch with ambient trace continuation and capture redacted bodies', async () => {
    sharedExportedSpans.length = 0;
    let receivedHeaders: http.IncomingHttpHeaders = {};
    const server = http.createServer((req, res) => {
      receivedHeaders = req.headers;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, token: 'resp-tok' }));
    });

    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as any).port;

    const mockTraceCtx: TraceContext = {
      trace_id: 'abcdef0123456789abcdef0123456789',
      span_id: '9876543210fedcba',
      parent_span_id: null,
      trace_flags: '01'
    };

    const mockSpan: Span = {
      trace_id: mockTraceCtx.trace_id,
      span_id: mockTraceCtx.span_id,
      service_name: 'test-fetch',
      runtime: 'node-test',
      span_kind: 'SERVER',
      name: 'GET /mock',
      start_time_unix_ms: Date.now(),
      end_time_unix_ms: 0,
      duration_ms: 0
    };

    await runInTraceContext(mockTraceCtx, mockSpan, async () => {
      const resp = await fetch(`http://localhost:${port}/api/data`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-hdr' },
        body: JSON.stringify({ query: 'shoes', password: 'pw1' })
      });
      assert.strictEqual(resp.status, 200);
      const data = (await resp.json()) as any;
      assert.strictEqual(data.ok, true);
    });

    server.close();

    assert.strictEqual(receivedHeaders['x-tracing-id'], mockTraceCtx.trace_id);
    assert.strictEqual(receivedHeaders['x-parent-id'], mockTraceCtx.span_id);

    const fetchSpan = sharedExportedSpans.find(
      (s) => s.span_kind === 'CLIENT' && s.name === 'POST /api/data'
    );
    assert.ok(fetchSpan);
    assert.strictEqual((fetchSpan.http?.request_headers as any)?.authorization, '[REDACTED]');
    assert.strictEqual((fetchSpan.http?.request_body as any)?.password, '[REDACTED]');
    assert.strictEqual((fetchSpan.http?.request_body as any)?.query, 'shoes');
    assert.strictEqual((fetchSpan.http?.response_body as any)?.ok, true);
    assert.strictEqual((fetchSpan.http?.response_body as any)?.token, '[REDACTED]');
  });
});

describe('Native Fastify Plugin Adapter', () => {
  it('should propagate ambient trace context, enrich routes, redact bodies, and capture errors', async () => {
    initGlobalContextManager();

    const exportedSpans: Span[] = [];
    const mockExporter = {
      enqueue: (s: Span) => exportedSpans.push(s),
      flush: async () => {},
      stop: async () => {}
    } as unknown as DoomwatchExporter;

    const plugin = createDoomwatchFastifyPlugin({
      serviceName: 'fastify-gateway',
      exporter: mockExporter
    });

    assert.strictEqual(plugin[Symbol.for('skip-override')], true);

    const hooks: Record<string, Array<(...args: any[]) => any>> = {};
    const fakeFastify = {
      addHook(name: string, fn: (...args: any[]) => any) {
        hooks[name] = hooks[name] || [];
        hooks[name].push(fn);
      }
    };

    await plugin(fakeFastify);
    assert.ok(hooks['onRequest']?.length === 1);
    assert.ok(hooks['preHandler']?.length === 1);
    assert.ok(hooks['onSend']?.length === 1);
    assert.ok(hooks['onError']?.length === 1);
    assert.ok(hooks['onResponse']?.length === 1);

    const runHook = (name: string, ...args: any[]) =>
      new Promise<void>((resolve, reject) => {
        hooks[name][0](...args, (err?: Error) => {
          if (err) reject(err);
          else resolve();
        });
      });

    // 1. Successful request with ambient context continuation & body redaction
    const incomingTraceId = '11223344556677889900aabbccddeeff';
    const incomingParentId = 'aabbccddeeff0011';
    const replyHeaders: Record<string, string> = {};
    const request: any = {
      method: 'POST',
      url: '/api/orders/42?expand=true',
      routeOptions: { url: '/api/orders/:id' },
      headers: {
        traceparent: `00-${incomingTraceId}-${incomingParentId}-01`,
        authorization: 'Bearer top-secret'
      },
      body: { item: 'Laptop', password: 'secret-password' }
    };
    const reply: any = {
      statusCode: 201,
      header(k: string, v: string) {
        replyHeaders[k.toLowerCase()] = v;
      },
      getHeaders() {
        return replyHeaders;
      }
    };

    let activeTraceInsideHandler: string | null = null;
    await new Promise<void>((resolve, reject) => {
      hooks['onRequest'][0](request, reply, async () => {
        try {
          await runHook('preHandler', request, reply);
          activeTraceInsideHandler = getActiveTraceContext()?.trace_id ?? null;
          await runHook('onSend', request, reply, JSON.stringify({ orderId: 42, token: 'tok-999' }));
          await runHook('onResponse', request, reply);
          resolve();
        } catch (err) {
          reject(err);
        }
      });
    });

    assert.strictEqual(activeTraceInsideHandler, incomingTraceId);
    assert.strictEqual(replyHeaders['x-tracing-id'], incomingTraceId);
    assert.ok(replyHeaders['traceparent']);

    assert.strictEqual(exportedSpans.length, 1);
    const okSpan = exportedSpans[0];
    assert.strictEqual(okSpan.span_kind, 'SERVER');
    assert.strictEqual(okSpan.service_name, 'fastify-gateway');
    assert.strictEqual(okSpan.trace_id, incomingTraceId);
    assert.strictEqual(okSpan.parent_span_id, incomingParentId);
    assert.strictEqual(okSpan.name, 'POST /api/orders/:id');
    assert.strictEqual(okSpan.http?.route, '/api/orders/:id');
    assert.strictEqual(okSpan.http?.status_code, 201);
    assert.strictEqual((okSpan.http?.request_body as any)?.password, '[REDACTED]');
    assert.strictEqual((okSpan.http?.response_body as any)?.token, '[REDACTED]');

    // 2. Error request lifecycle
    const errRequest: any = {
      method: 'GET',
      url: '/api/boom',
      headers: {}
    };
    const errReply: any = {
      statusCode: 500,
      header() {},
      getHeaders: () => ({})
    };

    await new Promise<void>((resolve, reject) => {
      hooks['onRequest'][0](errRequest, errReply, async () => {
        try {
          await runHook('onError', errRequest, errReply, new Error('Fastify route exploded'));
          await runHook('onResponse', errRequest, errReply);
          resolve();
        } catch (err) {
          reject(err);
        }
      });
    });

    assert.strictEqual(exportedSpans.length, 2);
    const errSpan = exportedSpans[1];
    assert.strictEqual(errSpan.http?.status_code, 500);
    assert.strictEqual(errSpan.error?.message, 'Fastify route exploded');
  });

  it('exposes fastifyPlugin and startSpan on the exported Doomwatch namespace', async () => {
    Doomwatch.resetInstance();
    const sdk = Doomwatch.init({
      serviceName: 'node-start-span-test',
      collectorUrl: 'http://localhost:4999',
      autoPatchHttp: false,
      instrumentDatabase: false
    });

    assert.strictEqual(typeof Doomwatch.fastifyPlugin, 'function');
    const captured: Span[] = [];
    (sdk.getExporter() as any).enqueue = (s: Span) => captured.push(s);

    const value = await Doomwatch.startSpan(
      'async_worker_job',
      { kind: 'INTERNAL', metadata: { jobId: 'job-1' } },
      async () => {
        const traceId = Doomwatch.getActiveTraceId();
        const parentSpanId = Doomwatch.getActiveSpanId();
        assert.ok(traceId);
        assert.ok(parentSpanId);
        await Doomwatch.startSpan('nested_step', async () => 'done');
        return 'ok';
      }
    );

    assert.strictEqual(value, 'ok');
    assert.strictEqual(captured.length, 2);
    const nested = captured.find((s) => s.name === 'nested_step');
    const parent = captured.find((s) => s.name === 'async_worker_job');
    assert.ok(nested && parent);
    assert.strictEqual(nested.trace_id, parent.trace_id);
    assert.strictEqual(nested.parent_span_id, parent.span_id);
    assert.deepStrictEqual(parent.metadata, { jobId: 'job-1' });
    Doomwatch.resetInstance();
  });
});
