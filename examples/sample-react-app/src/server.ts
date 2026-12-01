import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSampleAppHtml } from './html.js';

export interface SampleReactAppServerOptions {
  port?: number;
  collectorUrl?: string;
  serviceAUrl?: string;
  dashboardUrl?: string;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MONOREPO_ROOT = path.resolve(__dirname, '..', '..', '..');

const VENDOR_ROOTS: Record<string, string> = {
  '/vendor/@doomwatch/core/': path.join(MONOREPO_ROOT, 'packages', 'core', 'dist'),
  '/vendor/@doomwatch/react/': path.join(MONOREPO_ROOT, 'packages', 'sdk-react', 'dist')
};

function serveVendorFile(reqPath: string, res: http.ServerResponse): boolean {
  for (const [prefix, rootDir] of Object.entries(VENDOR_ROOTS)) {
    if (reqPath.startsWith(prefix)) {
      const rel = reqPath.slice(prefix.length);
      if (!rel || rel.includes('..') || !rel.endsWith('.js')) {
        res.writeHead(404);
        res.end('Not Found');
        return true;
      }
      const absPath = path.resolve(rootDir, rel);
      if (!absPath.startsWith(rootDir + path.sep) || !fs.existsSync(absPath)) {
        res.writeHead(404);
        res.end('Not Found');
        return true;
      }
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(fs.readFileSync(absPath));
      return true;
    }
  }
  return false;
}

export function startSampleReactAppServer(
  options: SampleReactAppServerOptions = {}
): Promise<http.Server> {
  const port = options.port ?? 5173;
  const collectorUrl = options.collectorUrl || process.env.DOOMWATCH_COLLECTOR_URL || 'http://localhost:4000';
  const serviceAUrl = options.serviceAUrl || process.env.SERVICE_A_URL || 'http://localhost:3001';
  const dashboardUrl = options.dashboardUrl || process.env.DOOMWATCH_DASHBOARD_URL || collectorUrl;

  const html = buildSampleAppHtml({ collectorUrl, serviceAUrl, dashboardUrl });

  const server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (serveVendorFile(urlPath, res)) {
      return;
    }
    if (urlPath === '/' || urlPath === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
  });

  return new Promise((resolve) => {
    server.listen(port, () => {
      console.log(`[Doomwatch Sample React App] Storefront running on http://localhost:${port}`);
      resolve(server);
    });
  });
}

if (process.argv[1]?.endsWith('sample-react-app/dist/server.js')) {
  const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 5173;
  startSampleReactAppServer({ port }).catch(console.error);
}
