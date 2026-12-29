import { z } from 'zod';
import { rateLimit } from 'express-rate-limit';
import { caseSpec, credentials, suiteSchema } from './spec.js';

const problem = (status, message) => Object.assign(new Error(message), { status });
const revision = z.number().int().positive();
const runInput = credentials.extend({
  revision,
  index: z.number().int().min(0).max(19).optional(),
});
const changed = () => problem(409, 'Suite changed in another tab. Reload before continuing.');
export function mountSuites(api, { store, connections, checkTarget, execute, allowLocal, hosts }) {
  const busy = new Set();
  const validate = async (ws, raw) => {
    const spec = suiteSchema.parse(raw);
    await connections.check(ws, spec);
    return spec;
  };
  const limits = rateLimit({
    windowMs: 60000,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Wait before starting another suite.' },
  });
  api.get('/suites', async (req, res) => res.json(await store.suites(req.ws)));
  api.post('/suites', async (req, res) => {
    const suite = await validate(req.ws, req.body);
    if ((await store.suites(req.ws)).length >= 30)
      throw problem(409, 'Limit of 30 suites reached.');
    res.status(201).json(await store.createSuite(req.ws, suite));
  });
  api.put('/suites/:id', async (req, res) => {
    if (busy.has(req.ws)) throw problem(409, 'Wait for the current run to finish.');
    const row = await store.updateSuite(
      req.ws,
      req.params.id,
      await validate(req.ws, req.body.spec),
      revision.parse(req.body.revision),
    );
    if (!row) throw changed();
    res.json(row);
  });
  api.delete('/suites/:id', async (req, res) => {
    if (busy.has(req.ws)) throw problem(409, 'Wait for the current run to finish.');
    if (!(await store.deleteSuite(req.ws, req.params.id, revision.parse(req.body.revision))))
      throw changed();
    res.json({ ok: true });
  });
  api.get('/suites/:id/reports', async (req, res) =>
    res.json(await store.reports(req.ws, req.params.id)),
  );
  api.get('/reports/:id', async (req, res) => {
    const row = await store.report(req.ws, req.params.id);
    if (!row) throw problem(404, 'Report not found.');
    res.json(row);
  });
  // The saved revision pins both the destination and the cases. Stream progress
  // after each response, in order, without replaying requests on disconnects.
  api.post('/suites/:id/run', limits, async (req, res) => {
    const input = runInput.parse(req.body);
    const { ws } = req;
    if (busy.has(ws)) throw problem(409, 'A suite is already running in this workspace.');
    busy.add(ws);
    try {
      const row = await store.suite(ws, req.params.id);
      if (!row || row.revision !== input.revision) throw changed();
      const suite = await validate(ws, row.spec);
      const indices = input.index === undefined ? suite.cases.map((_, i) => i) : [input.index];
      if (!indices.length || !suite.cases[indices[0]]) throw problem(400, 'Add a test case first.');
      if (input.auth !== suite.auth)
        throw problem(400, 'Connect using the saved authentication method.');
      const first = caseSpec(suite, suite.cases[indices[0]]);
      checkTarget(first);
      const auth = await connections.resolve(ws, first, input);
      res.set({ 'Content-Type': 'application/x-ndjson', 'X-Accel-Buffering': 'no' });
      const emit = (event) => {
        if (!res.destroyed) res.write(JSON.stringify(event) + '\n');
      };
      const summary = {
        total: indices.length,
        passed: 0,
        failed: 0,
        error: 0,
        skipped: 0,
        elapsed: 0,
      };
      const report = {
        name: suite.name,
        revision: row.revision,
        suiteId: row.id,
        startedAt: new Date().toISOString(),
        summary,
        rows: [],
      };
      let stop = '';
      for (const index of indices) {
        const spec = caseSpec(suite, suite.cases[index]);
        if (res.destroyed && !stop) stop = 'Client disconnected.';
        let result;
        if (stop)
          result = { outcome: 'skipped', error: stop, elapsed: 0, checks: [], timeline: [] };
        else {
          emit({ start: index });
          try {
            result = await execute({ spec, ...auth, hosts, allowLocal });
          } catch {
            result = {
              outcome: 'error',
              error: 'The Python runner was unavailable.',
              elapsed: 0,
              checks: [],
              timeline: [],
            };
          }
          if ([401, 403].includes(result.status)) {
            stop = 'Authentication failed. Reconnect before running this case.';
            if (input.auth === 'profile') connections.forget(ws, input.session);
          }
        }
        summary[result.outcome]++;
        summary.elapsed += result.elapsed;
        const record = { index, spec, result };
        report.rows.push(record);
        emit({ row: record, summary });
      }
      const saved = await store.saveReport(ws, row.id, report);
      emit({ saved, summary });
      res.end();
    } catch (err) {
      if (!res.headersSent) throw err;
      if (!res.destroyed)
        res.end(JSON.stringify({ error: 'Report could not be saved. Check the database.' }) + '\n');
    } finally {
      busy.delete(ws);
    }
  });
}
