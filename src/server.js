// Minimal zero-dependency static server for the Ballast demo.
// The browser imports /src/ballast.js, the same file that the Node tests use.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

// Read-only routes for generated results and shared source.
const EXTRA_ROUTES = new Map([
  ['/src/ballast.js', path.join(ROOT, 'src', 'ballast.js')],
  ['/results/results.json', path.join(ROOT, 'results', 'results.json')],
  ['/results/tables.md', path.join(ROOT, 'results', 'tables.md')],
  ['/PAPER.md', path.join(ROOT, 'PAPER.md')],
  ['/README.md', path.join(ROOT, 'README.md')],
  ['/LICENSE', path.join(ROOT, 'LICENSE')],
]);

function send(res, status, body, type = 'text/plain; charset=utf-8', method = 'GET') {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  if (method === 'HEAD') res.end();
  else res.end(body);
}

function resolveFile(pathname) {
  if (EXTRA_ROUTES.has(pathname)) return EXTRA_ROUTES.get(pathname);
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) return null;
  return filePath;
}

export function createServer() {
  return http.createServer((req, res) => {
    const method = req.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      send(res, 405, 'Method not allowed\n', 'text/plain; charset=utf-8', method);
      return;
    }

    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname);
    } catch {
      send(res, 400, 'Bad request\n', 'text/plain; charset=utf-8', method);
      return;
    }

    const filePath = resolveFile(pathname);
    if (!filePath) {
      send(res, 403, 'Forbidden\n', 'text/plain; charset=utf-8', method);
      return;
    }

    fs.readFile(filePath, (error, buffer) => {
      if (error) {
        if (error.code === 'ENOENT') {
          send(res, 404, 'Not found\n', 'text/plain; charset=utf-8', method);
        } else {
          send(res, 500, 'Internal server error\n', 'text/plain; charset=utf-8', method);
        }
        return;
      }
      const type = CONTENT_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': buffer.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      if (method === 'HEAD') res.end();
      else res.end(buffer);
    });
  });
}

export function startServer({ port = Number(process.env.DEMO_PORT || 4350), host = '127.0.0.1' } = {}) {
  const server = createServer();
  server.listen(port, host, () => {
    const address = server.address();
    const actualPort = typeof address === 'object' && address ? address.port : port;
    console.log(`Ballast Load Lab: http://${host}:${actualPort}`);
    console.log('Press Ctrl+C to stop.');
  });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer();
}
