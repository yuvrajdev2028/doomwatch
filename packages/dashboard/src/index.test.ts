import { describe, it } from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import vm from 'node:vm';
import { startDashboardServer, DASHBOARD_HTML } from './index.js';

describe('Doomwatch Web Dashboard', () => {
  it('should serve HTML dashboard with 200 OK', async () => {
    const server = await startDashboardServer({ port: 0 });
    const port = (server.address() as any).port;

    const res = await new Promise<{ status: number; contentType?: string; body: string }>((resolve, reject) => {
      http.get(`http://localhost:${port}/`, (response) => {
        let data = '';
        response.on('data', (chunk) => (data += chunk));
        response.on('end', () => {
          resolve({
            status: response.statusCode || 0,
            contentType: response.headers['content-type'],
            body: data
          });
        });
      }).on('error', reject);
    });

    assert.strictEqual(res.status, 200);
    assert.ok(res.contentType?.includes('text/html'));
    assert.ok(res.body.includes('DOOMWATCH'));
    assert.ok(res.body.includes('waterfall-container'));
    assert.ok(res.body.includes('db-select'));
    assert.ok(res.body.includes('min-db-duration-select'));
    assert.ok(res.body.includes('Slow DB'));
    assert.ok(res.body.includes('service-summary-strip'));
    assert.ok(res.body.includes('refreshActiveTrace'));
    assert.ok(res.body.includes('Span Metadata'));
    assert.ok(res.body.includes('width: 50vw;'));
    assert.ok(res.body.includes('drawer-copy-curl-btn'));
    assert.ok(res.body.includes('Copy cURL'));
    assert.ok(res.body.includes('copy-icon-btn'));
    assert.ok(res.body.includes('wf-graph-stage'));
    assert.ok(res.body.includes('wf-svg-layer'));
    assert.ok(res.body.includes('call-flow-list'));

    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('should contain valid client-side JavaScript and build workflow & cURL accurately', () => {
    const scriptMatch = DASHBOARD_HTML.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch, 'Expected <script> tag in DASHBOARD_HTML');

    const noopEl = () => ({
      value: '',
      checked: false,
      innerText: '',
      innerHTML: '',
      style: {},
      classList: { add: () => {}, remove: () => {}, toggle: () => {} },
      addEventListener: () => {},
      appendChild: () => {},
      querySelectorAll: () => []
    });

    const sandbox: any = {
      console,
      Map,
      Set,
      URL,
      URLSearchParams,
      Math,
      Date,
      JSON,
      Infinity,
      Promise,
      setTimeout: () => 0,
      clearTimeout: () => {},
      setInterval: () => 0,
      clearInterval: () => {},
      requestAnimationFrame: () => 0,
      navigator: { clipboard: { writeText: async () => {} } },
      fetch: async () => ({ ok: false, json: async () => ({}) }),
      window: { location: { search: '' } },
      document: {
        getElementById: noopEl,
        createElement: noopEl,
        querySelectorAll: () => [],
        addEventListener: () => {},
        body: { appendChild: () => {}, removeChild: () => {} }
      }
    };

    const script = new vm.Script(scriptMatch[1]);
    const context = vm.createContext(sandbox);
    script.runInContext(context);

    // Verify buildCurlCommand for SERVER span with relative URL + host header + JSON payload
    const curlCmd = context.buildCurlCommand(
      {
        http: {
          method: 'POST',
          url: '/orders',
          request_headers: {
            host: '127.0.0.1:4105',
            'content-type': 'application/json',
            'x-tracing-id': 'abc123',
            'content-length': ''
          },
          request_body: { shoeId: 'air-stride-pro', qty: 1 }
        }
      },
      null
    );
    assert.ok(curlCmd.includes("curl -X POST 'http://127.0.0.1:4105/orders'"));
    assert.ok(curlCmd.includes("-H 'x-tracing-id: abc123'"));
    assert.ok(curlCmd.includes(`-d '{"shoeId":"air-stride-pro","qty":1}'`));

    // Verify workflow graph & paired hop merging across services + DB
    const sampleTrace = {
      trace_id: 't1',
      start_time_unix_ms: 1000,
      total_duration_ms: 50,
      spans: [
        {
          trace_id: 't1',
          span_id: 's1',
          parent_span_id: null,
          service_name: 'shoe-store-ui',
          runtime: 'browser',
          span_kind: 'INTERNAL',
          name: 'UI: Browse',
          start_time_unix_ms: 1000,
          end_time_unix_ms: 1050,
          duration_ms: 50
        },
        {
          trace_id: 't1',
          span_id: 's2',
          parent_span_id: 's1',
          service_name: 'shoe-store-ui',
          runtime: 'browser',
          span_kind: 'CLIENT',
          name: 'GET /api/home',
          start_time_unix_ms: 1002,
          end_time_unix_ms: 1048,
          duration_ms: 46,
          http: { method: 'GET', url: 'http://127.0.0.1:4101/api/home', status_code: 200 }
        },
        {
          trace_id: 't1',
          span_id: 's3',
          parent_span_id: 's2',
          service_name: 'storefront-bff',
          runtime: 'node-v24',
          span_kind: 'SERVER',
          name: 'GET /api/home',
          start_time_unix_ms: 1005,
          end_time_unix_ms: 1045,
          duration_ms: 40,
          http: { method: 'GET', url: '/api/home', route: '/api/home', status_code: 200, response_body: { count: 8 } }
        },
        {
          trace_id: 't1',
          span_id: 's4',
          parent_span_id: 's3',
          service_name: 'storefront-bff',
          runtime: 'node-v24',
          span_kind: 'CLIENT',
          name: 'GET cart:web-1',
          start_time_unix_ms: 1010,
          end_time_unix_ms: 1014,
          duration_ms: 4,
          db: { system: 'redis', operation: 'GET', collection_or_table: 'cart:web-1', cache_hit: false }
        }
      ]
    };

    const { spanMap, roots } = context.buildSpanTree(sampleTrace.spans);
    const graph = context.buildWorkflowGraphModel(sampleTrace, spanMap, roots);
    assert.strictEqual(graph.columns.length, 3);
    assert.strictEqual(graph.edges.length, 2);
    assert.strictEqual(graph.edges[0].from, 'svc:shoe-store-ui');
    assert.strictEqual(graph.edges[0].to, 'svc:storefront-bff');
    assert.strictEqual(graph.edges[1].from, 'svc:storefront-bff');
    assert.strictEqual(graph.edges[1].to, 'db:redis');
    assert.strictEqual(graph.flowRoots[0].children[0].kind, 'http-hop');
    assert.strictEqual(graph.flowRoots[0].children[0].callerService, 'shoe-store-ui');
    assert.strictEqual(graph.flowRoots[0].children[0].targetService, 'storefront-bff');
  });
});
