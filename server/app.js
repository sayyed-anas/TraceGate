import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { execute as runPython } from './runner.js';
import { mountConnections } from './connections.js';
import { mountSuites } from './suites.js';
import { specSchema, runSchema } from './spec.js';

const digest = (s) => createHash('sha256').update(s).digest();
const problem = (status, message) => Object.assign(new Error(message), { status });
const revision = z.number().int().positive();
const update = z.object({ spec: specSchema, revision }).strict();

export function makeApp({
  store,
  execute = runPython,
  allowLocal = true,
  hosts = [],
  accessKey = '',
  origin = '',
  sample = null,
  dev = false,
}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: dev ? false : { directives: { 'upgrade-insecure-requests': null } },
      strictTransportSecurity: allowLocal ? false : undefined,
    }),
  );
  app.use((req, res, next) => {
    const host = req.headers.host ?? '';
    if (allowLocal && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host))
      return res.status(403).json({ error: 'Use the loopback host.' });
    if (req.headers.origin && req.headers.origin !== (origin || 'http://' + host))
      return res.status(403).json({ error: 'Unexpected origin.' });
    next();
  });
  app.get('/health', (_req, res) => res.json({ ok: true }));
  const api = express.Router();
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (accessKey && !timingSafeEqual(digest(req.get('X-Access-Key') || ''), digest(accessKey)))
      throw problem(401, 'A valid workspace access key is required.');
    const secret = req.get('X-Workspace') || '';
    if (!/^[a-f0-9]{64}$/.test(secret)) throw problem(401, 'Workspace key missing.');
    req.ws = digest(secret).toString('hex');
    if (req.method !== 'GET' && !req.is('application/json'))
      throw problem(415, 'Use JSON requests.');
    next();
  });
  api.use(express.json({ limit: '1200kb' }));
  api.param('id', (req, res, next, id) => {
    z.uuid().parse(id);
    next();
  });
  const connections = mountConnections(api, { store, allowLocal, hosts, execute, checkTarget });
  function checkTarget(spec) {
    if (spec.mode === 'local' && !allowLocal)
      throw problem(400, 'Start TraceGate on your computer to run localhost checks.');
    if (spec.mode === 'live' && hosts.length && !hosts.includes(new URL(spec.url).hostname))
      throw problem(400, 'This endpoint is outside the configured LIVE_HOSTS list.');
  }
  mountSuites(api, { store, connections, checkTarget, execute, allowLocal, hosts });
  api.post('/open', async (req, res) => {
    const fresh = await store.init(req.ws);
    // A first visit can only trigger the bundled loopback demonstration.
    if (fresh && sample) {
      await store.create(req.ws, sample);
      const result = await execute({ spec: sample, hosts: [], allowLocal: true });
      await store.saveRun(req.ws, sample, result);
    }
    const checkpoints = await store.list(req.ws),
      runs = await store.history(req.ws);
    const latest = runs.length ? await store.getRun(req.ws, runs[0].id) : null;
    res.json({
      checkpoints,
      runs,
      latest,
      suites: await store.suites(req.ws),
      connections: await store.connections(req.ws),
      config: {
        allowLocal,
        hosts,
        database: store.label,
        sample,
      },
    });
  });
  api.get('/checkpoints', async (req, res) => res.json(await store.list(req.ws)));
  api.post('/checkpoints', async (req, res) => {
    const spec = specSchema.parse(req.body);
    await connections.check(req.ws, spec);
    if ((await store.list(req.ws)).length >= 50)
      throw problem(409, 'Limit of 50 saved checkpoints. Remove one to continue.');
    res.status(201).json(await store.create(req.ws, spec));
  });
  api.put('/checkpoints/:id', async (req, res) => {
    const body = update.parse(req.body);
    await connections.check(req.ws, body.spec);
    const row = await store.update(req.ws, req.params.id, body.spec, body.revision);
    if (!row)
      throw problem(409, 'Checkpoint changed or was removed in another tab. Refresh to reload.');
    res.json(row);
  });
  api.delete('/checkpoints/:id', async (req, res) => {
    if (!(await store.remove(req.ws, req.params.id, revision.parse(req.body.revision))))
      throw problem(409, 'Checkpoint changed. Refresh and try again.');
    res.json({ ok: true });
  });
  api.get('/runs', async (req, res) => res.json(await store.history(req.ws)));
  api.get('/runs/:id', async (req, res) => {
    const run = await store.getRun(req.ws, req.params.id);
    if (!run) throw problem(404, 'Run not found.');
    res.json(run);
  });
  api.delete('/runs/:id', async (req, res) => {
    if (!(await store.deleteRun(req.ws, req.params.id))) throw problem(404, 'Run not found.');
    res.json({ ok: true });
  });
  const limits = rateLimit({
    windowMs: 60000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Run limit reached. Try again in a minute.' },
  });
  api.post('/runs', limits, async (req, res) => {
    const job = runSchema.parse(req.body);
    checkTarget(job.spec);
    const auth = await connections.resolve(req.ws, job.spec, job);
    const result = await execute({ spec: job.spec, ...auth, allowLocal, hosts });
    if (job.auth === 'profile' && [401, 403].includes(result.status))
      connections.forget(req.ws, job.session);
    const run = await store.saveRun(req.ws, job.spec, result);
    res.status(201).json(run);
  });
  api.use((_req, res) => res.status(404).json({ error: 'Route not found.' }));
  app.use('/api', api);
  app.use((error, _req, res, _next) => {
    if (error instanceof z.ZodError)
      return res.status(400).json({ error: error.issues[0].message });
    if (error.type === 'entity.parse.failed')
      return res.status(400).json({ error: 'Invalid JSON.' });
    if (error.status >= 400 && error.status < 500)
      return res.status(error.status).json({ error: error.message });
    console.error('Request failed:', error.code || error.name);
    res
      .status(500)
      .json({ error: 'The server could not complete the request. Check Python and PostgreSQL.' });
  });
  return app;
}
