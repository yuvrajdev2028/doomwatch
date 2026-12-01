export interface SampleAppHtmlOptions {
  collectorUrl: string;
  serviceAUrl: string;
  dashboardUrl: string;
}

export function buildSampleAppHtml(options: SampleAppHtmlOptions): string {
  const { collectorUrl, serviceAUrl, dashboardUrl } = options;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Doomwatch Storefront — @doomwatch/react Demo</title>
  <style>
    :root {
      --bg: #0b1020;
      --panel: #141b33;
      --border: #253055;
      --text: #eef2ff;
      --muted: #9aa7c7;
      --accent: #6366f1;
      --accent-hover: #818cf8;
      --ok: #10b981;
      --err: #ef4444;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: Inter, system-ui, -apple-system, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    .container { max-width: 1080px; margin: 0 auto; padding: 28px 20px 64px; }
    header {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      padding-bottom: 20px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 24px;
    }
    h1 { margin: 0; font-size: 1.65rem; }
    .subtitle { color: var(--muted); font-size: 0.92rem; margin-top: 4px; }
    .actions { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .btn {
      background: var(--accent);
      color: #fff;
      border: none;
      border-radius: 8px;
      padding: 9px 14px;
      font-weight: 600;
      cursor: pointer;
      text-decoration: none;
      font-size: 0.9rem;
    }
    .btn:hover:not(:disabled) { background: var(--accent-hover); }
    .btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn-secondary {
      background: transparent;
      border: 1px solid var(--border);
      color: var(--text);
    }
    .config-bar {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 12px;
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px;
      margin-bottom: 24px;
    }
    .field label { display: block; font-size: 0.78rem; color: var(--muted); margin-bottom: 4px; }
    .field input {
      width: 100%;
      background: #0d1326;
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 8px 10px;
      font-size: 0.88rem;
    }
    .status-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 0.78rem;
      background: #101935;
      border: 1px solid var(--border);
    }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
    .dot.ok { background: var(--ok); }
    .dot.err { background: var(--err); }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
      gap: 16px;
      margin-bottom: 28px;
    }
    .card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 18px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      gap: 12px;
    }
    .card h2 { margin: 0; font-size: 1.1rem; }
    .price { font-size: 1.25rem; font-weight: 700; color: #a5b4fc; }
    .trace-list { display: flex; flex-direction: column; gap: 12px; }
    .trace-item {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px 16px;
    }
    .trace-top {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
    }
    code {
      background: #0d1326;
      padding: 2px 7px;
      border-radius: 5px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.84rem;
      color: #c7d2fe;
    }
    pre {
      margin: 10px 0 0;
      padding: 10px;
      background: #0d1326;
      border-radius: 8px;
      overflow-x: auto;
      font-size: 0.8rem;
      color: #cbd5e1;
    }
  </style>
  <script type="importmap">
    {
      "imports": {
        "@doomwatch/core": "/vendor/@doomwatch/core/index.js",
        "@doomwatch/react": "/vendor/@doomwatch/react/sdk.js"
      }
    }
  </script>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>Doomwatch Storefront Demo</h1>
        <div class="subtitle">
          Wired to <code>@doomwatch/react</code> &rarr; calls <code>examples/service-a</code> &rarr; <code>examples/service-b</code>
        </div>
      </div>
      <div class="actions">
        <span class="status-pill"><span id="collector-dot" class="dot"></span>Collector</span>
        <span class="status-pill"><span id="service-a-dot" class="dot"></span>Service A</span>
        <button id="check-health-btn" class="btn btn-secondary" type="button">Check Health</button>
        <a id="dashboard-link" class="btn" href="${dashboardUrl}" target="_blank" rel="noreferrer">Open Dashboard</a>
      </div>
    </header>

    <section class="config-bar">
      <div class="field">
        <label for="service-a-url">Service A URL (Order Service)</label>
        <input id="service-a-url" value="${serviceAUrl}" />
      </div>
      <div class="field">
        <label for="collector-url">Doomwatch Collector URL</label>
        <input id="collector-url" value="${collectorUrl}" />
      </div>
      <div class="field">
        <label for="dashboard-url">Doomwatch Dashboard URL</label>
        <input id="dashboard-url" value="${dashboardUrl}" />
      </div>
    </section>

    <section class="grid" id="catalog"></section>

    <section>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <h2 style="margin:0;font-size:1.15rem;">Captured Frontend &rarr; Backend Traces</h2>
        <span id="active-trace" class="subtitle">Active Interaction Trace: idle</span>
      </div>
      <div id="traces" class="trace-list">
        <div class="trace-item subtitle">Click <strong>Purchase</strong> on any product above to generate a live end-to-end distributed trace.</div>
      </div>
    </section>
  </div>

  <script type="module">
    import { DoomwatchBrowser, DoomwatchBrowserSdk } from '@doomwatch/react';

    const PRODUCTS = [
      { id: 'sku-keyboard', name: 'Mechanical Keyboard', price: 149, description: 'Hot-swappable tactile switches with aluminum frame' },
      { id: 'sku-mouse', name: 'Precision Wireless Mouse', price: 79, description: 'Ultra-lightweight sensor with multi-host pairing' },
      { id: 'sku-hoodie', name: 'Doomwatch Trace Hoodie', price: 65, description: 'Heavyweight fleece embroidered with W3C span glyphs' }
    ];

    const serviceAInput = document.getElementById('service-a-url');
    const collectorInput = document.getElementById('collector-url');
    const dashboardInput = document.getElementById('dashboard-url');
    const dashboardLink = document.getElementById('dashboard-link');
    const activeTraceEl = document.getElementById('active-trace');
    const catalogEl = document.getElementById('catalog');
    const tracesEl = document.getElementById('traces');
    const collectorDot = document.getElementById('collector-dot');
    const serviceADot = document.getElementById('service-a-dot');

    function ensureSdk() {
      DoomwatchBrowserSdk.init({
        serviceName: 'sample-react-app',
        collectorUrl: collectorInput.value.trim(),
        propagateToUrls: [serviceAInput.value.trim()],
        batchIntervalMs: 300,
        batchSize: 2,
        debug: true
      });
    }

    ensureSdk();

    async function checkHealth() {
      const check = async (url, dot) => {
        try {
          const r = await fetch(url);
          dot.className = 'dot ' + (r.ok ? 'ok' : 'err');
        } catch {
          dot.className = 'dot err';
        }
      };
      await Promise.all([
        check(collectorInput.value.replace(/\\/+$/, '') + '/health', collectorDot),
        check(serviceAInput.value.replace(/\\/+$/, '') + '/health', serviceADot)
      ]);
    }

    document.getElementById('check-health-btn').addEventListener('click', checkHealth);
    dashboardInput.addEventListener('input', () => {
      dashboardLink.href = dashboardInput.value;
    });

    function renderTraceCard(entry) {
      if (tracesEl.firstElementChild?.textContent?.includes('Click Purchase')) {
        tracesEl.innerHTML = '';
      }
      const dashBase = dashboardInput.value.replace(/\\/+$/, '');
      const card = document.createElement('div');
      card.className = 'trace-item';
      card.innerHTML = \`
        <div class="trace-top">
          <div>
            <strong>\${entry.item}</strong> ($\${entry.price}) &mdash;
            <span style="color:\${entry.ok ? '#34d399' : '#f87171'};">HTTP \${entry.status}</span>
            &middot; \${entry.durationMs}ms
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <code>trace_id: \${entry.traceId}</code>
            <a class="btn btn-secondary" href="\${dashBase}/?trace_id=\${entry.traceId}" target="_blank" rel="noreferrer">View Trace</a>
          </div>
        </div>
        <pre>\${JSON.stringify(entry.payload, null, 2)}</pre>
      \`;
      tracesEl.prepend(card);
    }

    async function purchase(product, btn) {
      ensureSdk();
      btn.disabled = true;
      btn.textContent = 'Purchasing...';
      const interaction = DoomwatchBrowser.startUserInteraction('Purchase ' + product.name);
      activeTraceEl.textContent = 'Active Interaction Trace: ' + interaction.traceId;
      const start = Date.now();
      try {
        const target = serviceAInput.value.replace(/\\/+$/, '') + '/orders';
        const res = await window.fetch(target, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ item: product.name, price: product.price })
        });
        const payload = await res.json();
        interaction.end(res.ok ? undefined : new Error('HTTP ' + res.status));
        await DoomwatchBrowser.flush();
        renderTraceCard({
          traceId: interaction.traceId,
          item: product.name,
          price: product.price,
          status: res.status,
          ok: res.ok,
          durationMs: Date.now() - start,
          payload
        });
      } catch (err) {
        interaction.end(err);
        await DoomwatchBrowser.flush();
        renderTraceCard({
          traceId: interaction.traceId,
          item: product.name,
          price: product.price,
          status: 0,
          ok: false,
          durationMs: Date.now() - start,
          payload: { error: err?.message || 'Request failed' }
        });
      } finally {
        activeTraceEl.textContent = 'Active Interaction Trace: idle';
        btn.disabled = false;
        btn.textContent = 'Purchase';
      }
    }

    for (const product of PRODUCTS) {
      const card = document.createElement('div');
      card.className = 'card';
      card.innerHTML = \`
        <div>
          <h2>\${product.name}</h2>
          <p class="subtitle">\${product.description}</p>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span class="price">$\${product.price}</span>
          <button class="btn" type="button">Purchase</button>
        </div>
      \`;
      const btn = card.querySelector('button');
      btn.addEventListener('click', () => purchase(product, btn));
      catalogEl.appendChild(card);
    }

    checkHealth();
  </script>
</body>
</html>`;
}
