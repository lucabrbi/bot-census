import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { Collector } from './src/collector.mjs';
import { Store } from './src/store.mjs';

const PORT = Number(process.env.PORT || 4177);
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };
const FILES = new Set(['index.html', 'app.js', 'swarm.js', 'charts.js', 'views.js', 'style.css', 'icon.svg']);

const store = new Store(process.env.DB || here('./data/census.db'));
const collector = new Collector({ store });
const clients = new Set();

const server = createServer(async (req, res) => {
  // Refuse other hostnames, so a website cannot reach this server by pointing its own name at 127.0.0.1.
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')) return res.writeHead(403).end('Forbidden');
  const { pathname, searchParams } = new URL(req.url, 'http://localhost');
  if (pathname === '/stream') {
    flush(); // So nothing is both in this snapshot and in the next update.
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    res.write(`retry: 2000\nevent: snapshot\ndata: ${JSON.stringify(collector.snapshot())}\n\n`);
    clients.add(res);
    return req.on('close', () => clients.delete(res));
  }
  if (pathname.startsWith('/api/')) {
    const name = pathname.slice(5);
    if (!Object.hasOwn(collector.api, name)) return res.writeHead(404).end('Not found');
    try {
      return res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(collector.api[name](searchParams)));
    } catch (err) { console.error(`/api/${name}:`, err); return res.headersSent ? res.end() : res.writeHead(500).end('Could not build this data'); }
  }
  const file = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (!FILES.has(file)) return res.writeHead(404).end('Not found');
  try {
    const body = await readFile(here(`./public/${file}`));
    res.writeHead(200, {
      'content-type': `${TYPES[file.split('.').pop()]}; charset=utf-8`, 'cache-control': 'no-cache',
      'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'", 'x-content-type-options': 'nosniff',
    }).end(body);
  } catch { res.writeHead(500).end('Could not read file'); }
});

function flush() {
  const msg = collector.delta();
  if (!msg) return;
  const frame = `data: ${JSON.stringify(msg)}\n\n`;
  for (const res of clients) {
    // A stalled tab is dropped; it reconnects and gets a fresh snapshot.
    if (res.writableLength > 4_000_000) { res.destroy(); clients.delete(res); } else res.write(frame);
  }
}

server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE'
    ? `Port ${PORT} is in use. Bot Census may already be running at http://localhost:${PORT}. To use another port: PORT=4200 npm start`
    : err.message);
  process.exit(1);
});
// Only reachable from this computer.
server.listen(PORT, '127.0.0.1', () => {
  const url = `http://localhost:${PORT}`;
  console.log(`Bot Census is running at ${url}  (Ctrl+C to stop)`);
  collector.start();
  setInterval(flush, 250);
  if (process.env.OPEN && process.platform === 'darwin') spawn('open', [url]);
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { collector.stop(); store.close(); process.exit(0); });
