import { readFile, mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
export async function openStore({ url = '', directory = '.data/postgres' } = {}) {
  let db;
  if (url) {
    const dsn = new URL(url);
    if (!['postgresql:', 'postgres:'].includes(dsn.protocol))
      throw new Error('Expected a PostgreSQL connection string.');
    // Verify the server with the system CA list, including when a Neon URL specifies require.
    for (const k of ['sslmode', 'ssl', 'sslcert', 'sslkey', 'sslrootcert'])
      dsn.searchParams.delete(k);
    db = new pg.Pool({
      connectionString: dsn.toString(),
      ssl: { rejectUnauthorized: true },
      max: 5,
      connectionTimeoutMillis: 12000,
      enableChannelBinding: true,
    });
    db.on('error', () => console.error('An idle PostgreSQL connection was lost.'));
    await db.query(schema);
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    if (directory !== 'memory://') await mkdir(directory, { recursive: true });
    db = new PGlite(directory);
    await db.exec(schema);
  }
  const rows = async (sql, values) => (await db.query(sql, values)).rows;
  const first = async (...args) => (await rows(...args))[0];
  const record = 'id,spec,revision,updated_at AS "updatedAt"';
  const details = 'id,spec,result,created_at AS "createdAt"';
  return {
    label: url ? 'PostgreSQL · Neon' : 'Local PostgreSQL',
    close: () => (url ? db.end() : db.close()),
    async init(ws) {
      return Boolean(
        await first(
          'INSERT INTO tg_workspaces(id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id',
          [ws],
        ),
      );
    },
    connections: (ws) =>
      rows(
        'SELECT ' + record + ' FROM tg_connections WHERE workspace=$1 ORDER BY updated_at DESC',
        [ws],
      ),
    connection: (ws, id) =>
      first('SELECT ' + record + ' FROM tg_connections WHERE workspace=$1 AND id=$2', [ws, id]),
    createConnection: (ws, spec) =>
      first('INSERT INTO tg_connections(workspace,id,spec) VALUES ($1,$2,$3) RETURNING ' + record, [
        ws,
        randomUUID(),
        JSON.stringify(spec),
      ]),
    updateConnection: (ws, id, spec, revision) =>
      first(
        'UPDATE tg_connections SET spec=$3,revision=revision+1,updated_at=now() WHERE workspace=$1 AND id=$2 AND revision=$4 RETURNING ' +
          record,
        [ws, id, JSON.stringify(spec), revision],
      ),
    deleteConnection: (ws, id, revision) =>
      first(
        'DELETE FROM tg_connections WHERE workspace=$1 AND id=$2 AND revision=$3 RETURNING id',
        [ws, id, revision],
      ),
    suites: async (ws) =>
      (
        await rows(
          'SELECT ' + record + ' FROM tg_suites WHERE workspace=$1 ORDER BY updated_at DESC',
          [ws],
        )
      ).map(adaptSuite),
    suite: async (ws, id) =>
      adaptSuite(
        await first('SELECT ' + record + ' FROM tg_suites WHERE workspace=$1 AND id=$2', [ws, id]),
      ),
    createSuite: (ws, spec) =>
      first('INSERT INTO tg_suites(workspace,id,spec) VALUES ($1,$2,$3) RETURNING ' + record, [
        ws,
        randomUUID(),
        JSON.stringify(spec),
      ]),
    updateSuite: (ws, id, spec, revision) =>
      first(
        'UPDATE tg_suites SET spec=$3,revision=revision+1,updated_at=now() WHERE workspace=$1 AND id=$2 AND revision=$4 RETURNING ' +
          record,
        [ws, id, JSON.stringify(spec), revision],
      ),
    deleteSuite: (ws, id, revision) =>
      first('DELETE FROM tg_suites WHERE workspace=$1 AND id=$2 AND revision=$3 RETURNING id', [
        ws,
        id,
        revision,
      ]),
    async saveReport(ws, id, report) {
      const row = await first(
        'INSERT INTO tg_reports(workspace,suite_id,id,report) VALUES ($1,$2,$3,$4) RETURNING id,created_at AS "createdAt"',
        [ws, id, randomUUID(), JSON.stringify(report)],
      );
      await db.query(
        'DELETE FROM tg_reports WHERE workspace=$1 AND suite_id=$2 AND id IN (SELECT id FROM tg_reports WHERE workspace=$1 AND suite_id=$2 ORDER BY created_at DESC OFFSET 20)',
        [ws, id],
      );
      return row;
    },
    reports: (ws, id) =>
      rows(
        `SELECT id,created_at AS "createdAt",report->'summary' AS summary FROM tg_reports
        WHERE workspace=$1 AND suite_id=$2 ORDER BY created_at DESC LIMIT 20`,
        [ws, id],
      ),
    report: (ws, id) =>
      first(
        'SELECT id,report,created_at AS "createdAt" FROM tg_reports WHERE workspace=$1 AND id=$2',
        [ws, id],
      ),
    list: (ws) =>
      rows(
        'SELECT ' + record + ' FROM tg_checkpoints WHERE workspace=$1 ORDER BY updated_at DESC',
        [ws],
      ),
    create: (ws, spec) =>
      first('INSERT INTO tg_checkpoints(workspace,id,spec) VALUES ($1,$2,$3) RETURNING ' + record, [
        ws,
        randomUUID(),
        JSON.stringify(spec),
      ]),
    update: (ws, id, spec, revision) =>
      first(
        'UPDATE tg_checkpoints SET spec=$3,updated_at=now(),revision=revision+1 WHERE workspace=$1 AND id=$2 AND revision=$4 RETURNING ' +
          record,
        [ws, id, JSON.stringify(spec), revision],
      ),
    remove: (ws, id, revision) =>
      first(
        'DELETE FROM tg_checkpoints WHERE workspace=$1 AND id=$2 AND revision=$3 RETURNING id',
        [ws, id, revision],
      ),
    async saveRun(ws, spec, result) {
      const run = await first(
        `INSERT INTO tg_runs(workspace,id,spec,result,outcome,status,elapsed,passed,total)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${details}`,
        [
          ws,
          randomUUID(),
          JSON.stringify(spec),
          JSON.stringify(result),
          result.outcome,
          result.status ?? null,
          result.elapsed,
          result.checks.filter((c) => c.ok).length,
          spec.checks.length,
        ],
      );
      await db.query(
        `DELETE FROM tg_runs WHERE workspace=$1 AND id IN
        (SELECT id FROM tg_runs WHERE workspace=$1 ORDER BY created_at DESC OFFSET 100)`,
        [ws],
      );
      return run;
    },
    history: (ws) =>
      rows(
        `SELECT id,spec->>'name' AS name,spec->>'url' AS url,spec->>'method' AS method,spec->>'mode' AS mode,
      outcome,status,elapsed,passed,total,created_at AS "createdAt"
      FROM tg_runs WHERE workspace=$1 ORDER BY created_at DESC LIMIT 100`,
        [ws],
      ),
    getRun: (ws, id) =>
      first('SELECT ' + details + ' FROM tg_runs WHERE workspace=$1 AND id=$2', [ws, id]),
    deleteRun: (ws, id) =>
      first('DELETE FROM tg_runs WHERE workspace=$1 AND id=$2 RETURNING id', [ws, id]),
  };
}

// Preserve the cases of previously saved suites whose app-specific sign-in was retired.
// Fall back to a manual bearer token until the user explicitly chooses a new profile.
function adaptSuite(row) {
  if (row && !['none', 'bearer', 'apiKey', 'profile'].includes(row.spec.auth))
    row.spec.auth = 'bearer';
  return row;
}
