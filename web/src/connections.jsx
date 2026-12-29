import React, { useState } from 'react';
import {
  KeyRound,
  ShieldCheck,
  Plus,
  ArrowRight,
  Pencil,
  Trash2,
  Link2,
  LogIn,
  Mail,
  LockKeyhole,
  Braces,
  ArrowUpRight,
  LoaderCircle,
} from 'lucide-react';
import { Modal } from './ui';
import { api } from './model';

const kinds = {
  bearer: ['Bearer token', KeyRound, 'Use an access token from your project or identity provider.'],
  apiKey: ['API key', Braces, 'Set the HTTP header name your API expects.'],
  basic: ['HTTP Basic', LockKeyhole, 'Use a test username and password for HTTP Basic.'],
  login: ['JSON sign-in', LogIn, 'Read a bearer token from a login response.'],
  otp: ['JSON sign-in + OTP', Mail, 'Verify a code after your first sign-in request.'],
  cookie: ['Session cookie', ShieldCheck, 'Sign in and use one named cookie returned by your API.'],
};
const defaults = {
  name: '',
  url: '',
  kind: 'bearer',
  header: 'X-API-Key',
  loginPath: '/api/login',
  verifyPath: '/api/verify',
  userKey: 'email',
  passwordKey: 'password',
  tokenPath: 'token',
  challengePath: 'challenge',
  challengeKey: 'challenge',
  codeKey: 'code',
  cookieName: 'session',
};
const loginKind = (p) => ['login', 'otp', 'cookie'].includes(p.kind);
const originOf = (url) => {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
};
const initialName = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

export function useConnections(initial, info) {
  const [list, update] = useState(initial),
    [sessions, setSessions] = useState({}),
    [dialog, show] = useState(null);
  const get = (id) => list.find((row) => row.id === id);
  const clear = (id) =>
    setSessions((before) => {
      const next = { ...before };
      delete next[id];
      return next;
    });
  const session = (id) => sessions[id];
  const close = () => show(null);
  const connect = (id) => {
    const row = get(id);
    if (row) show({ type: 'connect', row });
    else info('Select a connection for this endpoint first.');
  };
  async function disconnect(id) {
    const handle = session(id);
    clear(id);
    try {
      if (handle) await api('connections/disconnect', 'POST', { session: handle });
      info('Disconnected.');
    } catch {
      info('Local connection cleared. The server session will expire automatically.');
    }
  }
  async function save(spec) {
    const row = dialog.row;
    const next = row
      ? await api('connections/' + row.id, 'PUT', { spec, revision: row.revision })
      : await api('connections', 'POST', spec);
    update([next, ...list.filter((r) => r.id !== next.id)]);
    clear(next.id);
    close();
    dialog.pick?.(next);
    info('Connection settings saved.');
  }
  async function remove() {
    const row = dialog.row;
    await api('connections/' + row.id, 'DELETE', { revision: row.revision });
    clear(row.id);
    update(list.filter((r) => r.id !== row.id));
    close();
    info('Connection deleted.');
  }
  return {
    list,
    get,
    show,
    dialog,
    session,
    close,
    clear,
    connect,
    disconnect,
    save,
    remove,
    add: (url = '', pick, kind = 'bearer') => show({ type: 'editor', url, pick, kind }),
    remember: (row, session) => {
      setSessions((s) => ({ ...s, [row.id]: session }));
      close();
      info('Credentials ready. Run a test to check access.');
    },
  };
}

export function ConnectionPicker({ connection, url, value, select, shortcuts = true }) {
  const matches = connection.list.filter((row) => row.spec.url === url);
  return (
    <div className="picker">
      <label>
        Authentication
        <select aria-label="Authentication" value={value} onChange={(e) => select(e.target.value)}>
          <option value="none">No authentication</option>
          {shortcuts && (
            <>
              <option value="bearer">Bearer token</option>
              <option value="apiKey">X-API-Key</option>
            </>
          )}
          {matches.map(({ id, spec }) => (
            <option key={id} value={id}>
              {spec.name} · {kinds[spec.kind][0]}
            </option>
          ))}
          {value &&
            !['none', 'bearer', 'apiKey'].includes(value) &&
            !matches.some((row) => row.id === value) && (
              <option value={value}>Select a new connection</option>
            )}
        </select>
      </label>
      <button
        type="button"
        className="link"
        disabled={!originOf(url)}
        onClick={() => connection.add(url, (row) => select(row.id))}
      >
        <Plus />
        New connection
      </button>
      <p>Use a saved connection for this URL or create one for a different sign-in method.</p>
    </div>
  );
}
export function ConnectionBar({ connection, id, busy = false, settings }) {
  const row = connection.get(id),
    ready = Boolean(connection.session(id));
  if (!row)
    return (
      <div className="authBar">
        <span>This connection was removed.</span>
        <button className="link" onClick={settings}>
          Select another
        </button>
      </div>
    );
  return (
    <div className={'authBar' + (ready ? ' ready' : '')}>
      <div>
        <ShieldCheck />
        <span>
          {row.spec.name} · {ready ? 'Credentials ready' : kinds[row.spec.kind][0]}
        </span>
      </div>
      <button
        disabled={busy}
        className="link"
        onClick={() => (ready ? connection.disconnect(id) : connection.connect(id))}
      >
        {ready ? 'Disconnect' : 'Connect'}
      </button>
    </div>
  );
}
function Editor({ connection }) {
  const { row, url, kind, pick } = connection.dialog;
  const [p, set] = useState(row?.spec || { ...defaults, url, kind, name: initialName(url) });
  const [busy, wait] = useState(false),
    [err, fail] = useState('');
  const origin = originOf(p.url);
  const field = (name, label, props = {}) => (
    <label>
      {label}
      <input
        required
        value={p[name]}
        onChange={(e) => set({ ...p, [name]: e.target.value })}
        {...props}
      />
    </label>
  );
  const submit = async (e) => {
    e.preventDefault();
    wait(true);
    fail('');
    try {
      await connection.save({ ...p, url: p.url.trim() });
    } catch (e) {
      wait(false);
      fail(e.message);
    }
  };
  return (
    <Modal title={row ? 'Edit connection' : 'New connection'} close={connection.close} wide>
      <form className="profileForm" onSubmit={submit}>
        <div className="pair">
          {field('name', 'Connection name', {
            maxLength: 64,
            placeholder: 'Development API',
            autoFocus: true,
          })}
          <label>
            Method
            <select value={p.kind} onChange={(e) => set({ ...p, kind: e.target.value })}>
              {Object.entries(kinds).map(([k, [label]]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {field('url', 'Agent endpoint', {
          maxLength: 1024,
          type: 'url',
          readOnly: Boolean(row || pick),
          placeholder: 'https://agent.example.com/chat',
        })}
        {p.kind === 'apiKey' && field('header', 'API key header', { placeholder: 'X-API-Key' })}
        {loginKind(p) && (
          <div className="profileFields">
            <b>Login request</b>
            <p>
              Use JSON POST routes on {origin || 'the agent’s origin'}. Enter field names here.
              You’ll enter private values when you connect.
            </p>
            {field('loginPath', 'Login path')}
            <div className="pair">
              {field('userKey', 'User field')}
              {field('passwordKey', 'Password field')}
            </div>
            {p.kind === 'otp' && (
              <>
                <b>Code verification</b>
                <div className="pair">
                  {field('verifyPath', 'Verification path')}
                  {field('challengePath', 'Challenge response path')}
                </div>
                <div className="pair">
                  {field('challengeKey', 'Challenge request field')}
                  {field('codeKey', 'Code field')}
                </div>
              </>
            )}
            {p.kind === 'cookie'
              ? field('cookieName', 'Session cookie name')
              : field('tokenPath', 'Token response path', { placeholder: 'data.access_token' })}
            {p.kind !== 'cookie' && (
              <p>
                For a nested reply like <code>{'{"data":{"access_token":"…"}}'}</code>, enter{' '}
                <code>data.access_token</code>.
              </p>
            )}
          </div>
        )}
        <p className="hint">
          Only settings are saved. This connection can send credentials to the exact agent endpoint
          above.
        </p>
        {err && (
          <div className="errorBox" role="alert">
            {err}
          </div>
        )}
        <div className="actions">
          <button type="button" className="btn" onClick={connection.close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy}>
            Save connection
          </button>
        </div>
      </form>
    </Modal>
  );
}
function SignIn({ connection, row }) {
  const { spec: p } = row;
  const [user, identify] = useState(''),
    [secret, setSecret] = useState(''),
    [code, setCode] = useState(''),
    [attempt, setAttempt] = useState('');
  const [busy, wait] = useState(false),
    [err, fail] = useState('');
  const pwd = loginKind(p) || p.kind === 'basic';
  const dest = loginKind(p) ? originOf(p.url) + (attempt ? p.verifyPath : p.loginPath) : p.url;
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    wait(true);
    fail('');
    try {
      const body = attempt ? { attempt, code } : { user: pwd ? user : undefined, secret };
      const reply = await api(
        'connections/' + row.id + (attempt ? '/verify' : '/connect'),
        'POST',
        { ...body, revision: row.revision },
      );
      if (reply.attempt) {
        setAttempt(reply.attempt);
        setSecret('');
      } else connection.remember(row, reply.session);
    } catch (e) {
      fail(e.message);
      setCode('');
    } finally {
      wait(false);
    }
  }
  return (
    <Modal
      title={attempt ? 'Enter verification code' : 'Connect to ' + p.name}
      close={() => {
        if (!busy) connection.close();
      }}
    >
      <form onSubmit={submit} className="connectForm">
        <div className="connectionHost">
          <Link2 />
          <code>{dest}</code>
        </div>
        <p>
          {kinds[p.kind][0]} · Use a test account for an API you manage. Confirm this destination
          before continuing.
        </p>
        {attempt ? (
          <>
            <label>
              Verification code
              <input
                autoFocus
                required
                maxLength={32}
                value={code}
                autoComplete="one-time-code"
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
            <button
              type="button"
              disabled={busy}
              className="link"
              onClick={() => {
                setAttempt('');
                setCode('');
                fail('');
              }}
            >
              Back to sign-in
            </button>
          </>
        ) : (
          <>
            {pwd && (
              <label>
                Username or email
                <input
                  required
                  autoComplete="off"
                  value={user}
                  maxLength={320}
                  onChange={(e) => identify(e.target.value)}
                />
              </label>
            )}
            <label>
              {pwd ? 'Password' : p.kind === 'bearer' ? 'Access token' : 'API key'}
              <input
                type="password"
                autoComplete="off"
                required
                value={secret}
                maxLength={4096}
                onChange={(e) => setSecret(e.target.value)}
              />
            </label>
          </>
        )}
        <p>
          The TraceGate server uses this credential in memory for up to an hour. Run a test to
          confirm the agent accepts it.
        </p>
        {err && (
          <div role="alert" className="errorBox">
            {err}
          </div>
        )}
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={connection.close}>
            Cancel
          </button>
          <button disabled={busy} className="btn primary">
            {busy ? <LoaderCircle className="spin" /> : <KeyRound />}
            {attempt
              ? 'Verify code'
              : p.kind === 'otp'
                ? 'Request code'
                : loginKind(p)
                  ? 'Sign in'
                  : 'Use credential'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function ConnectionDialogs({ connection }) {
  const [error, fail] = useState('');
  const d = connection.dialog;
  if (!d) return null;
  if (d.type === 'editor') return <Editor connection={connection} />;
  if (d.type === 'connect') return <SignIn row={d.row} connection={connection} />;
  return (
    <Modal title="Delete connection?" close={connection.close}>
      <p>
        Remove {d.row.spec.name} and disconnect its session. Existing tests will need another
        connection.
      </p>
      {error && <p className="danger">{error}</p>}
      <div className="actions">
        <button className="btn" onClick={connection.close}>
          Cancel
        </button>
        <button
          className="btn destructive"
          onClick={() => connection.remove().catch((e) => fail(e.message))}
        >
          Delete
        </button>
      </div>
    </Modal>
  );
}
export function ConnectionsView({ connection, useInConsole }) {
  return (
    <div className="suitePage">
      <header>
        <div>
          <h1>Connections</h1>
          <p>Reuse one sign-in across a project’s checkpoints and test suites.</p>
        </div>
        <button className="btn primary" onClick={() => connection.add()}>
          <Plus />
          New connection
        </button>
      </header>
      {connection.list.length > 0 && (
        <section className="card connectionsList">
          <div className="panelHead">
            <h2>
              <Link2 />
              Saved connections <span className="count">{connection.list.length}</span>
            </h2>
          </div>
          {connection.list.map((row) => {
            const [label, Icon] = kinds[row.spec.kind];
            const connected = connection.session(row.id);
            return (
              <div className="projectLine" key={row.id}>
                <span className="agentIcon">
                  <Icon />
                </span>
                <div>
                  <b>{row.spec.name}</b>
                  <span>{label}</span>
                  <code>{row.spec.url}</code>
                </div>
                <button className="link" onClick={() => useInConsole(row)}>
                  Open console
                  <ArrowUpRight />
                </button>
                <button
                  className="btn"
                  onClick={() =>
                    connected ? connection.disconnect(row.id) : connection.connect(row.id)
                  }
                >
                  {connected ? 'Disconnect' : 'Connect'}
                </button>
                <button
                  className="icon"
                  title="Edit"
                  aria-label={'Edit ' + row.spec.name}
                  onClick={() => connection.show({ type: 'editor', row })}
                >
                  <Pencil />
                </button>
                <button
                  className="icon danger"
                  title="Delete"
                  aria-label={'Delete ' + row.spec.name}
                  onClick={() => connection.show({ type: 'delete', row })}
                >
                  <Trash2 />
                </button>
              </div>
            );
          })}
        </section>
      )}
      <div className="methodIntro">
        <h2>Choose a sign-in method</h2>
        <p>For a public API, choose No authentication in the console.</p>
      </div>
      <div className="starters methodGrid">
        {Object.entries(kinds).map(([kind, [label, Icon, desc]], i) => (
          <button className="card" key={kind} onClick={() => connection.add('', null, kind)}>
            <div className="between row">
              <span className={'starterArt ' + ['', 'mint', 'gray'][i % 3]}>
                <Icon />
              </span>
              <ArrowRight />
            </div>
            <h2>{label}</h2>
            <p>{desc}</p>
          </button>
        ))}
      </div>
    </div>
  );
}
