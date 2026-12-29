import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { same } from '../web/src/model.js';
import { makeApp } from '../server/app.js';
import { openStore } from '../server/store.js';
import { exampleSpec } from '../server/spec.js';

let store, server, fixture, url;
const workspace = 'a'.repeat(64),
  another = 'b'.repeat(64);
const listen = async (s) => {
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  return 'http://127.0.0.1:' + s.address().port;
};
before(async () => {
  store = await openStore({ directory: 'memory://', url: process.env.TEST_DATABASE_URL });
  fixture = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        answer: 'Next train: 09:15',
        tool: 'lookup_departure',
        echo: req.headers.authorization || req.headers['x-api-key'],
      }),
    );
  });
  await listen(fixture);
  server = createServer(makeApp({ store, sample: exampleSpec(fixture.address().port) }));
  url = await listen(server);
});
after(async () => {
  server?.close();
  fixture?.close();
  await store?.close();
});
async function request(
  endpoint,
  method = 'GET',
  body,
  key = workspace,
  expected = 200,
  headers = {},
) {
  const r = await fetch(url + '/api/' + endpoint, {
    method,
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'X-Workspace': key, ...headers },
  });
  const json = await r.json();
  assert.equal(r.status, expected, JSON.stringify(json));
  return json;
}
test('first open executes a real request, stores results and does not reseed', async () => {
  const p = await request('open', 'POST', {});
  assert.equal(p.checkpoints.length, 1);
  assert.equal(p.latest.result.outcome, 'passed');
  assert.equal(p.latest.result.checks.length, 4);
  assert.equal((await request('open', 'POST', {})).runs.length, 1);
});
test('workspace isolation and optimistic updates', async () => {
  const p = await request('open', 'POST', {}, another);
  await request('runs/' + p.latest.id, 'GET', undefined, workspace, 404);
  await request('runs/' + p.latest.id, 'DELETE', {}, workspace, 404);
  const a = await request('checkpoints', 'POST', p.latest.spec, workspace, 201);
  const route = 'checkpoints/' + a.id;
  await request(route, 'DELETE', { revision: 1 }, another, 409);
  const next = await request(route, 'PUT', { revision: 1, spec: { ...a.spec, name: 'Renamed' } });
  assert.equal(next.revision, 2);
  await request(route, 'PUT', { revision: 1, spec: a.spec }, workspace, 409);
  await request(route, 'DELETE', { revision: 2 });
  assert.equal((await request('checkpoints')).length, 1);
});
test('secrets are excluded from snapshots and literal echoes are masked', async () => {
  const spec = exampleSpec(fixture.address().port);
  for (const auth of ['bearer', 'apiKey']) {
    const row = await request(
      'runs',
      'POST',
      { spec, auth, token: 'one-use-secret' },
      workspace,
      201,
    );
    const copy = await request('runs/' + row.id);
    assert.equal(copy.result.outcome, 'passed');
    assert.ok(!JSON.stringify(copy).includes('one-use-secret'));
    assert.ok(copy.result.text.includes('[redacted]'));
    await request('runs/' + row.id, 'DELETE', {});
    await request('runs/' + row.id, 'GET', undefined, workspace, 404);
  }
});
test('check failure is recorded separately from transport error', async () => {
  const spec = exampleSpec(fixture.address().port);
  spec.checks[2].value = '10:50';
  const { result } = await request('runs', 'POST', { spec }, workspace, 201);
  assert.equal(result.outcome, 'failed');
  assert.equal(result.status, 200);
  assert.equal(result.checks.filter((c) => !c.ok).length, 1);
});
test('invalid requests are rejected before execution', async () => {
  const spec = exampleSpec(8765);
  for (const bad of [
    { url: 'http://192.168.1.2:8080/' },
    { url: 'https://example.com?token=x', mode: 'live' },
    { checks: [] },
    { body: '{' },
    { timeout: 1 },
    { method: 'PUT' },
    { url: 'http://user@localhost:8000/' },
  ])
    await request('runs', 'POST', { spec: { ...spec, ...bad } }, workspace, 400);
  await request('open', 'POST', {}, workspace, 403, { Origin: 'https://invalid.example' });
  await request('open', 'POST', {}, 'wrong', 401);
});
test('hosted mode requires the deployment key and denies local checks', async () => {
  const remote = createServer(
    makeApp({ store, allowLocal: false, accessKey: 'private', hosts: ['allowed.test'] }),
  );
  const original = url;
  try {
    url = await listen(remote);
    await request('open', 'POST', {}, workspace, 401);
    const headers = { 'X-Access-Key': 'private' };
    const spec = exampleSpec(8765);
    await request('runs', 'POST', { spec }, workspace, 400, headers);
    await request(
      'runs',
      'POST',
      { spec: { ...spec, mode: 'live', url: 'https://other.test/chat' } },
      workspace,
      400,
      headers,
    );
  } finally {
    url = original;
    remote.close();
  }
});

test('the console compares a returned specification by value, independent of key order', () => {
  const spec = exampleSpec(8765);
  const reordered = { method: spec.method, checks: spec.checks, ...spec };
  assert.ok(same(spec, reordered));
  assert.ok(!same(spec, { ...spec, body: '{}' }));
});
test('local PostgreSQL persists a checkpoint across restarts', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tracegate-test-'));
  let db;
  try {
    db = await openStore({ directory });
    await db.init(workspace);
    const row = await db.create(workspace, exampleSpec(8765));
    await db.close();
    db = await openStore({ directory });
    assert.equal(await db.init(workspace), false);
    const [saved] = await db.list(workspace);
    assert.equal(saved.id, row.id);
    assert.deepEqual(saved.spec, row.spec);
  } finally {
    await db?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('suite revisions, individual cases, user separation and reports', async () => {
  const { name, mode, url: target, body, checks, timeout } = exampleSpec(fixture.address().port);
  const spec = {
    name,
    mode,
    url: target,
    timeout,
    auth: 'bearer',
    cases: [
      { name: 'Works', body, checks },
      { name: 'Fails', body, checks: [{ type: 'contains', value: 'zzz' }] },
    ],
  };
  const row = await request('suites', 'POST', spec, workspace, 201);
  assert.equal((await request('suites', 'GET', undefined, another)).length, 0);
  const path = 'suites/' + row.id;
  const changed = await request(path, 'PUT', { spec, revision: 1 });
  assert.equal(changed.revision, 2);
  const args = { auth: 'bearer', token: 'Bearer test-secret-value', revision: 2 };
  await request(path + '/run', 'POST', { ...args, revision: 1 }, workspace, 409);
  await request(path + '/run', 'POST', args, another, 409);
  await request(path + '/run', 'POST', { ...args, token: '' }, workspace, 400);
  await request(path, 'PUT', { spec, revision: 2 }, another, 409);
  const stream = async (extra) => {
    const r = await fetch(url + '/api/' + path + '/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Workspace': workspace },
      body: JSON.stringify({ ...args, ...extra }),
    });
    assert.equal(r.status, 200);
    const text = await r.text();
    assert.ok(!text.includes('test-secret-value'));
    return text
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  };
  const events = await stream({});
  assert.deepEqual(
    events.filter((e) => e.row).map((x) => x.row.result.outcome),
    ['passed', 'failed'],
  );
  assert.equal(events.at(-1).summary.passed, 1);
  const ref = 'reports/' + events.at(-1).saved.id;
  await request(ref, 'GET', undefined, another, 404);
  const saved = await request(ref);
  assert.ok(!JSON.stringify(saved).includes('test-secret-value'));
  assert.equal(saved.report.rows[1].spec.name, 'Fails');
  assert.equal((await stream({ index: 1 })).at(-1).summary.failed, 1);
  assert.equal((await request(path + '/reports')).length, 2);
  await request(path, 'DELETE', { revision: 2 }, another, 409);
  await request(path, 'DELETE', { revision: 2 });
  await request(ref, 'GET', undefined, workspace, 404);
});
test('workspace-bound sign-in supports other routes, nested fields and one-time verification', async () => {
  const host = 'https://support.example.test';
  let rejected = false,
    calls = 0;
  const mock = async (job) => {
    assert.equal(job.hosts.length, 0);
    if (job.spec.url === host + '/v2/sign-in') {
      assert.deepEqual(JSON.parse(job.spec.body), { user: 'fixture', passcode: 'test-password' });
      return { status: 201, text: JSON.stringify({ data: { nonce: 'demo-id' } }) };
    }
    if (job.spec.url === host + '/v2/confirm') {
      assert.deepEqual(JSON.parse(job.spec.body), { id: 'demo-id', otp: '1234' });
      return {
        status: 200,
        text: JSON.stringify({ data: { access_token: 'test-session-value' } }),
      };
    }
    assert.equal(job.spec.url, host + '/respond');
    assert.equal(job.token, 'test-session-value');
    calls++;
    return {
      status: rejected ? 401 : 200,
      outcome: rejected ? 'failed' : 'passed',
      elapsed: 100,
      text: '{}',
      checks: [],
      timeline: [],
    };
  };
  const tmp = createServer(makeApp({ store, execute: mock }));
  const old = url;
  try {
    url = await listen(tmp);
    const count = (await request('runs')).length;
    const p = await request(
      'connections',
      'POST',
      {
        name: 'Test project',
        url: host + '/respond',
        kind: 'otp',
        loginPath: '/v2/sign-in',
        verifyPath: '/v2/confirm',
        userKey: 'user',
        passwordKey: 'passcode',
        challengePath: 'data.nonce',
        challengeKey: 'id',
        codeKey: 'otp',
        tokenPath: 'data.access_token',
      },
      workspace,
      201,
    );
    const route = 'connections/' + p.id;
    const { attempt } = await request(route + '/connect', 'POST', {
      revision: 1,
      user: 'fixture',
      secret: 'test-password',
    });
    const body = { attempt, code: '1234', revision: 1 };
    await request(route + '/verify', 'POST', body, another, 409);
    const connection = await request(route + '/verify', 'POST', body);
    assert.deepEqual(Object.keys(connection), ['session']);
    await request(route + '/verify', 'POST', body, workspace, 409);
    assert.equal((await request('runs')).length, count);
    const spec = {
      ...exampleSpec(8765),
      mode: 'live',
      url: p.spec.url,
      body: '{"input":"hello"}',
      connectionId: p.id,
    };
    const auth = { auth: 'profile', session: connection.session };
    await request('runs', 'POST', { spec, ...auth }, another, 409);
    await request(
      'runs',
      'POST',
      { spec: { ...spec, url: 'https://agent.test/chat' }, ...auth },
      workspace,
      400,
    );
    await request(
      'runs',
      'POST',
      { spec: { ...spec, url: host + '/other' }, ...auth },
      workspace,
      400,
    );
    const snapshot = await request('runs', 'POST', { spec, ...auth }, workspace, 201);
    assert.ok(!JSON.stringify(snapshot).includes('test-session-value'));
    const c = { name: 'hello', body: spec.body, checks: spec.checks };
    const row = await request(
      'suites',
      'POST',
      {
        name: 'Question answering',
        mode: 'live',
        url: spec.url,
        timeout: 30000,
        auth: 'profile',
        connectionId: p.id,
        cases: [c, c, c],
      },
      workspace,
      201,
    );
    rejected = true;
    const r = await fetch(url + '/api/suites/' + row.id + '/run', {
      method: 'POST',
      headers: { 'X-Workspace': workspace, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...auth, revision: 1 }),
    });
    const messages = (await r.text())
      .trim()
      .split('\n')
      .map((x) => JSON.parse(x));
    assert.equal(messages.at(-1).summary.skipped, 2);
    assert.equal(calls, 2);
    await request('runs', 'POST', { spec, ...auth }, workspace, 409);
    await request('suites/' + row.id, 'DELETE', { revision: 1 });
    await request(route, 'DELETE', { revision: 1 });
  } finally {
    tmp.close();
    url = old;
  }
});
test('configuration rejects redirected sign-ins, credentials and reserved headers', async () => {
  const fields = { name: 'Test project', url: 'https://support.example.test/agent', kind: 'login' };
  for (const bad of [
    { token: 'secret' },
    { loginPath: 'https://other.test/login' },
    { verifyPath: '//other.test' },
    { header: 'Host' },
    { header: 'Content-Length' },
    { url: 'https://x:y@host.test/chat' },
    { loginPath: '/../auth' },
    { header: 'foo\r\nbar' },
  ]) {
    await request('connections', 'POST', { ...fields, ...bad }, workspace, 400);
  }
});
test('multiple APIs share an interface while keeping projects and authentication separate', async () => {
  const agent = createServer(async (req, res) => {
    let text = '';
    for await (const part of req) text += part;
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/auth/start') {
      if (JSON.parse(text).email !== 'tester') res.statusCode = 403;
      res.setHeader('Set-Cookie', 'sid=mysession; Path=/; HttpOnly; SameSite=Strict');
      return res.end(JSON.stringify({ access: { value: 'nested-value' } }));
    }
    const match = {
      '/apiKey': req.headers['x-service-key'] === 'my-key',
      '/basic':
        req.headers.authorization ===
        'Basic ' + Buffer.from('tester:sample-password').toString('base64'),
      '/bearer': req.headers.authorization === 'Bearer bearer-value',
      '/login': req.headers.authorization === 'Bearer nested-value',
      '/cookie': req.headers.cookie === 'sid=mysession',
    }[req.url];
    res.statusCode = match ? 200 : 401;
    res.end(
      JSON.stringify({
        echo: req.headers['x-service-key'] || req.headers.authorization || req.headers.cookie,
      }),
    );
  });
  const host = await listen(agent);
  try {
    for (const kind of ['bearer', 'basic', 'apiKey', 'login', 'cookie']) {
      const settings = {
        kind,
        name: 'Agent ' + kind,
        url: host + '/' + kind,
        loginPath: '/auth/start',
        header: 'X-Service-Key',
        tokenPath: 'access.value',
        cookieName: 'sid',
      };
      const profile = await request('connections', 'POST', settings, workspace, 201);
      const route = 'connections/' + profile.id;
      const secret =
        kind === 'bearer'
          ? 'Bearer bearer-value'
          : kind === 'apiKey'
            ? 'my-key'
            : 'sample-password';
      const { session } = await request(route + '/connect', 'POST', {
        revision: 1,
        user: 'tester',
        secret,
      });
      const job = {
        auth: 'profile',
        session,
        spec: {
          ...exampleSpec(agent.address().port),
          url: settings.url,
          connectionId: profile.id,
          checks: [{ type: 'status', value: '200' }],
        },
      };
      const snapshot = await request('runs', 'POST', job, workspace, 201);
      assert.equal(snapshot.result.status, 200, kind);
      assert.ok(snapshot.result.text.includes('[redacted]'));
      const records = JSON.stringify([snapshot, await request('connections')]);
      for (const block of [
        'my-key',
        'bearer-value',
        'nested-value',
        'sample-password',
        'mysession',
        session,
      ])
        assert.ok(!records.includes(block));
      await request(route, 'PUT', { spec: { ...settings, name: 'Renamed' }, revision: 1 });
      await request('runs', 'POST', job, workspace, 409);
      await request(route, 'DELETE', { revision: 2 });
    }
  } finally {
    agent.close();
  }
});
