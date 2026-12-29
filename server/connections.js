import { randomBytes } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { specSchema } from './spec.js';

const problem = (message, status = 400) => Object.assign(new Error(message), { status });
const changeError = () => problem('Connection changed or was removed. Reload to continue.', 409);
const field = z
  .string()
  .trim()
  .regex(/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/, 'Use a simple JSON field name.');
const path = z
  .string()
  .trim()
  .regex(/^\/(?!\/)[A-Za-z0-9._\/-]{1,255}$/, 'Use a path beginning with / on the agent’s origin.');
const selector = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/, 'Use a dot-separated JSON path.')
  .max(160);
const key = z.string().regex(/^[a-f0-9]{64}$/);
const revision = z.number().int().positive();
const schema = z
  .object({
    name: z.string().trim().min(1, 'Name your connection.').max(64),
    url: z.string().trim().max(1024),
    kind: z.enum(['bearer', 'apiKey', 'basic', 'login', 'otp', 'cookie']),
    header: z
      .string()
      .trim()
      .regex(/^[a-zA-Z][a-zA-Z0-9-]{0,63}$/, 'Enter a valid API key header.')
      .default('X-API-Key'),
    loginPath: path.default('/api/login'),
    userKey: field.default('email'),
    passwordKey: field.default('password'),
    tokenPath: selector.default('token'),
    verifyPath: path.default('/api/verify'),
    challengePath: selector.default('challenge'),
    challengeKey: field.default('challenge'),
    codeKey: field.default('code'),
    cookieName: z
      .string()
      .regex(/^[\w.-]{1,80}$/)
      .default('session'),
  })
  .strict();
const access = z
  .object({
    revision,
    secret: z.string().min(1).max(4096),
    user: z.string().trim().min(1).max(320).optional(),
  })
  .strict();
const confirm = z
  .object({ attempt: key, code: z.string().trim().min(1).max(32), revision })
  .strict();
const methodFor = (url) => (url.startsWith('https:') ? 'live' : 'local');
const isLogin = (kind) => ['login', 'otp', 'cookie'].includes(kind);
const read = (object, path) =>
  path
    .split('.')
    .reduce(
      (item, p) =>
        item && typeof item === 'object' && Object.hasOwn(item, p) ? item[p] : undefined,
      object,
    );
function tokenValue(value, bearer = false) {
  let token = typeof value === 'string' ? value.trim() : '';
  if (bearer) token = token.replace(/^Bearer\s+/i, '');
  if (!/^[\x21-\x7e]{1,4096}$/.test(token))
    throw problem('Expected a nonempty token without spaces. Check the token field.');
  return token;
}
function validate(data, checkTarget) {
  const p = schema.parse(data);
  const spec = specSchema.parse({
    name: p.name,
    method: 'GET',
    url: p.url,
    mode: methodFor(p.url),
    body: '',
    timeout: 10000,
    checks: [{ type: 'status', value: '200' }],
  });
  checkTarget(spec);
  if (
    /^(host|cookie|authorization|proxy-.*|connection|content-.*|upgrade|expect|trailer|transfer-encoding|te|forwarded|via|accept.*|x-forwarded-.*|x-real-ip|x-http-method-override|referer|origin|user-agent|sec-.*)$/i.test(
      p.header,
    )
  )
    throw problem('Choose an API key header such as X-API-Key.');
  const { origin, pathname } = new URL(p.url);
  for (const value of [p.loginPath, p.verifyPath]) {
    const route = new URL(value, origin);
    if (route.origin !== origin || route.pathname !== value)
      throw problem('Authentication paths must stay on the selected origin.');
  }
  if (p.userKey === p.passwordKey || p.challengeKey === p.codeKey)
    throw problem('Use different JSON keys for each field.');
  if (
    isLogin(p.kind) &&
    [p.loginPath, ...(p.kind === 'otp' ? [p.verifyPath] : [])].includes(pathname)
  )
    throw problem('The agent endpoint must be different from the sign-in endpoint.');
  return p;
}
export function mountConnections(api, { store, allowLocal, hosts, execute, checkTarget }) {
  const sessions = new Map(),
    pending = new Map();
  function put(map, ws, row, data, ttl) {
    const id = randomBytes(32).toString('hex');
    map.set(id, { ws, profile: row.id, version: row.revision, data, expires: Date.now() + ttl });
    setTimeout(() => map.delete(id), ttl).unref();
    return id;
  }
  function find(map, ws, row, id) {
    const saved = map.get(id);
    if (
      !saved ||
      saved.ws !== ws ||
      saved.profile !== row.id ||
      saved.version !== row.revision ||
      saved.expires <= Date.now()
    )
      throw problem('Connection expired. Connect again.', 409);
    return saved.data;
  }
  function clear(ws, id) {
    for (const map of [sessions, pending])
      for (const [key, v] of map) if (v.ws === ws && v.profile === id) map.delete(key);
  }
  async function get(ws, id, version) {
    const row = await store.connection(ws, id);
    if (!row || (version !== undefined && version !== row.revision)) throw changeError();
    validate(row.spec, checkTarget);
    return row;
  }
  async function check(ws, spec) {
    if (!spec.connectionId) return;
    const row = await get(ws, spec.connectionId);
    if (row.spec.url !== spec.url) throw problem('Choose a connection for this exact endpoint.');
    return row;
  }
  const limits = rateLimit({
    windowMs: 60000,
    limit: 8,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Pause for a minute before connecting again.' },
  });
  api.get('/connections', async (req, res) => res.json(await store.connections(req.ws)));
  api.post('/connections', async (req, res) => {
    const spec = validate(req.body, checkTarget);
    if ((await store.connections(req.ws)).length >= 50)
      throw problem('Connection limit reached.', 409);
    res.status(201).json(await store.createConnection(req.ws, spec));
  });
  api.put('/connections/:id', async (req, res) => {
    const { spec, revision: version } = z
      .object({ spec: schema, revision })
      .strict()
      .parse(req.body);
    const previous = await get(req.ws, req.params.id, version);
    if (previous.spec.url !== spec.url)
      throw problem('Create a new connection for a different destination.');
    const row = await store.updateConnection(
      req.ws,
      req.params.id,
      validate(spec, checkTarget),
      version,
    );
    if (!row) throw changeError();
    clear(req.ws, row.id);
    res.json(row);
  });
  api.delete('/connections/:id', async (req, res) => {
    const id = req.params.id;
    if (!(await store.deleteConnection(req.ws, id, revision.parse(req.body.revision))))
      throw changeError();
    clear(req.ws, id);
    res.json({ ok: true });
  });

  // Each form submission makes at most one sign-in or verification request. Auth traffic
  // uses the ordinary network checks and never enters the run/history pipeline.
  async function send(p, path, data) {
    const url = new URL(path, p.url);
    if (url.origin !== new URL(p.url).origin) throw problem('Invalid sign-in destination.');
    const spec = {
      method: 'POST',
      url: url.href,
      mode: methodFor(p.url),
      body: JSON.stringify(data),
      timeout: 60000,
      checks: [],
    };
    checkTarget(spec);
    const response = await execute({
      spec,
      hosts,
      allowLocal,
      ...(p.kind === 'cookie' ? { captureCookie: p.cookieName, cookieTarget: p.url } : {}),
    });
    if (response.error)
      throw problem('Could not reach the authentication endpoint. Check the URL and network.', 424);
    if (response.status < 200 || response.status >= 300) {
      throw problem(
        'Sign-in returned HTTP ' +
          response.status +
          '. Check the configured path, account and field names.',
        424,
      );
    }
    if (p.kind === 'cookie') return response;
    try {
      return JSON.parse(response.text);
    } catch {
      throw problem('The authentication endpoint did not return JSON.', 424);
    }
  }
  const session = (ws, row, data) => ({
    session: put(sessions, ws, row, data, Math.min(data.life || 3600, 3600) * 1000),
  });
  function fromLogin(p, reply) {
    if (p.kind === 'cookie') {
      if (!reply.cookie)
        throw problem('No matching session cookie for this endpoint. Check its name and scope.');
      return { auth: 'cookie', token: tokenValue(reply.cookie), life: reply.life };
    }
    const value = read(reply, p.tokenPath);
    if (typeof value !== 'string') throw problem('Token missing. Check the token response path.');
    return { auth: 'bearer', token: tokenValue(value, true) };
  }
  api.post('/connections/:id/connect', limits, async (req, res) => {
    const { secret, user, revision: version } = access.parse(req.body);
    const row = await get(req.ws, req.params.id, version);
    const p = row.spec;
    let auth;
    if (p.kind === 'bearer') auth = { auth: 'bearer', token: tokenValue(secret, true) };
    else if (p.kind === 'apiKey')
      auth = { auth: 'apiKey', token: tokenValue(secret), header: p.header };
    else {
      if (!user) throw problem('Enter the account name.');
      if (p.kind === 'basic') {
        if (user.includes(':')) throw problem('A Basic username cannot contain a colon.');
        auth = { auth: 'basic', token: Buffer.from(user + ':' + secret).toString('base64') };
      } else {
        const reply = await send(p, p.loginPath, { [p.userKey]: user, [p.passwordKey]: secret });
        if (p.kind === 'otp') {
          const challenge = read(reply, p.challengePath);
          if (typeof challenge !== 'string' || !challenge || challenge.length > 4096)
            throw problem('Challenge missing. Check the challenge response path.');
          return res.json({ attempt: put(pending, req.ws, row, challenge, 300000) });
        }
        auth = fromLogin(p, reply);
      }
    }
    res.json(session(req.ws, row, auth));
  });
  api.post('/connections/:id/verify', limits, async (req, res) => {
    const { attempt, code, revision: version } = confirm.parse(req.body);
    const row = await get(req.ws, req.params.id, version);
    const p = row.spec;
    if (p.kind !== 'otp') throw problem('This connection does not use a verification code.');
    const challenge = find(pending, req.ws, row, attempt);
    const reply = await send(p, p.verifyPath, { [p.challengeKey]: challenge, [p.codeKey]: code });
    pending.delete(attempt);
    res.json(session(req.ws, row, fromLogin(p, reply)));
  });
  function forget(ws, key) {
    if (sessions.get(key)?.ws === ws) sessions.delete(key);
  }
  api.post('/connections/disconnect', async (req, res) => {
    forget(req.ws, key.parse(req.body.session));
    res.json({ ok: true });
  });
  async function resolve(ws, spec, credentials) {
    const { auth, session, token } = credentials;
    if (auth === 'profile' || spec.connectionId) {
      if (!spec.connectionId || auth !== 'profile' || token)
        throw problem('Select the saved connection and connect first.');
      const row = await check(ws, spec);
      return find(sessions, ws, row, session);
    }
    if (auth === 'none') {
      if (session || token) throw problem('Select a method before entering credentials.');
      return {};
    }
    return { auth, token: tokenValue(token, auth === 'bearer') };
  }
  return { resolve, check, forget };
}
