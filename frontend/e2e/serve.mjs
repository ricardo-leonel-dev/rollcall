#!/usr/bin/env node
/**
 * Static server for the Playwright runner (started by playwright.config.ts).
 *
 * Serves the production build in dist/frontend/browser with an SPA fallback
 * and proxies /api/* to the real backend (E2E_BACKEND, default
 * http://localhost:3000). Mocked specs intercept /api/* in the browser, so
 * the proxy is only reached by the `live` project.
 *
 * It serves the build that exists: run `pnpm build` first (or `pnpm e2e:build`).
 */
import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DIST = join(ROOT, 'dist', 'frontend', 'browser');
const PORT = Number(process.env.E2E_PORT || 4400);
const BACKEND = new URL(process.env.E2E_BACKEND || 'http://localhost:3000');

if (!existsSync(join(DIST, 'index.html'))) {
  console.error(`[e2e] No hay build en ${DIST}. Corre "pnpm build" antes de "pnpm e2e".`);
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function proxy(req, res) {
  const upstream = http.request(
    {
      hostname: BACKEND.hostname,
      port: BACKEND.port || 80,
      path: req.url,
      method: req.method,
      headers: { ...req.headers, host: BACKEND.host },
    },
    (up) => {
      res.writeHead(up.statusCode || 502, up.headers);
      up.pipe(res);
    },
  );
  upstream.on('error', (err) => {
    res.writeHead(502, { 'Content-Type': 'text/plain' });
    res.end(`[e2e] backend ${BACKEND.origin} no responde: ${err.message}`);
  });
  req.pipe(upstream);
}

http
  .createServer((req, res) => {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    if (url.pathname.startsWith('/api/')) return proxy(req, res);

    let file = join(DIST, decodeURIComponent(url.pathname));
    const isFile = existsSync(file) && statSync(file).isFile();
    if (!isFile) {
      const ext = extname(url.pathname);
      if (ext && ext !== '.html') {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('Not found');
      }
      file = join(DIST, 'index.html');
    }
    res.writeHead(200, {
      'Content-Type': MIME[extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    createReadStream(file).pipe(res);
  })
  .listen(PORT, '127.0.0.1', () =>
    console.log(`[e2e] serving ${DIST} on :${PORT}, /api -> ${BACKEND.origin}`),
  );
