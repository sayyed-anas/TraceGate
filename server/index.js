import { fileURLToPath } from 'node:url';
import express from 'express';
import { openStore } from './store.js';
import { makeApp } from './app.js';
import { startExample } from './runner.js';
import { exampleSpec } from './spec.js';

try {
  process.loadEnvFile();
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
}
const env = process.env;
const dev = process.argv.includes('--dev');
const host = env.HOST || '127.0.0.1',
  port = Number(env.PORT || 4100);
const allowLocal = host === '127.0.0.1';
const hosts = (env.LIVE_HOSTS || '')
  .toLowerCase()
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
if (
  !allowLocal &&
  (dev ||
    !env.DATABASE_URL ||
    env.ACCESS_KEY?.length < 32 ||
    !env.ACCESS_KEY ||
    !env.PUBLIC_ORIGIN?.startsWith('https://') ||
    new URL(env.PUBLIC_ORIGIN).origin !== env.PUBLIC_ORIGIN ||
    !hosts.length)
) {
  throw new Error(
    'Network mode requires npm start, DATABASE_URL, ACCESS_KEY (32+ characters), HTTPS PUBLIC_ORIGIN without a trailing slash and LIVE_HOSTS.',
  );
}
const store = await openStore({ url: env.DATABASE_URL, directory: env.DATA_DIR });
let agent, vite, server;
try {
  if (allowLocal && env.START_EXAMPLE !== 'false') agent = await startExample();
  const app = makeApp({
    store,
    allowLocal,
    hosts,
    accessKey: env.ACCESS_KEY,
    origin: env.PUBLIC_ORIGIN,
    sample: agent ? exampleSpec(Number(env.EXAMPLE_PORT || 8765)) : null,
    dev,
  });
  const root = fileURLToPath(new URL('../web', import.meta.url));
  if (dev) {
    const { createServer } = await import('vite');
    const http = await import('node:http');
    server = http.createServer(app);
    vite = await createServer({
      root,
      server: {
        middlewareMode: true,
        hmr: { server },
        cors: false,
        fs: {
          strict: true,
          allow: [root, fileURLToPath(new URL('../node_modules', import.meta.url))],
        },
      },
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(root + '/dist'));
  }
  server = server || (await import('node:http')).createServer(app);
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, host, resolve));
  console.log('TraceGate • http://' + host + ':' + port + ' • ' + store.label);
} catch (error) {
  agent?.kill();
  await vite?.close();
  await store.close();
  throw error;
}
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  agent?.kill();
  await vite?.close();
  server.close(async () => {
    await store.close();
    process.exit(0);
  });
}
process.on('exit', () => agent?.kill());
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
