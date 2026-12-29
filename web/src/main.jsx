import React, { useEffect, useState, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  ChevronRight,
  CircleAlert,
  Database,
  History,
  Layers3,
  LoaderCircle,
  Menu,
  Plus,
  RefreshCw,
  Search,
  SquareTerminal,
  ListChecks,
  Link2,
  Trash2,
  X,
} from 'lucide-react';
import { api, time, same, blank, valid, pretty } from './model';
import { Mode, RunTable, Results, Modal, JsonView } from './ui';
import { RuleForm, AuthForm, NameForm, Guide, Endpoint, Request } from './forms';
import '@fontsource/ibm-plex-mono/latin-400.css';
import './style.css';
import { Suites } from './suites';
import { useConnections, ConnectionsView, ConnectionDialogs, ConnectionBar } from './connections';
import './suites.css';

const noAuth = { auth: 'none', token: '' };
function clean(spec) {
  const next = spec.method === 'GET' ? { ...spec, body: '' } : { ...spec };
  if (!next.connectionId) delete next.connectionId;
  return next;
}
const pages = [
  ['Test console', SquareTerminal, 'Send a request and verify your agent’s response.'],
  ['Checkpoints', Layers3, 'Open a saved request and its response checks.'],
  ['Run history', History, 'Review your latest 100 console runs, including unsaved tests.'],
  ['Test suites', ListChecks, 'Run multiple checks against one agent.'],
  ['Connections', Link2, 'Configure project authentication.'],
];

function Sidebar({ page, go, checkpoints, open, config, show, selected }) {
  return (
    <>
      <div className="brand">
        <img src="/gate.svg" alt="" />
        TraceGate
      </div>
      <div className="navLabel">Workspace</div>
      <nav>
        {pages.map(([label, Icon], i) => (
          <button className={i === page ? 'selected' : ''} onClick={() => go(i)} key={label}>
            <Icon />
            {label}
            {i === 1 && <span>{checkpoints.length}</span>}
          </button>
        ))}
      </nav>
      <div className="saved">
        <div className="navLabel">
          Saved checkpoints
          <button onClick={() => show('new')} aria-label="New checkpoint">
            <Plus />
          </button>
        </div>
        {checkpoints.slice(0, 7).map((row) => (
          <button
            key={row.id}
            title={row.spec.name}
            className={selected === row.id ? 'current' : ''}
            onClick={() => open(row)}
          >
            <Bot />
            <span>{row.spec.name}</span>
          </button>
        ))}
        {!checkpoints.length && <p>Save a test to find it here.</p>}
        {checkpoints.length > 7 && (
          <button onClick={() => go(1)}>
            View all {checkpoints.length} <ChevronRight />
          </button>
        )}
      </div>
      <div className="sideBottom">
        <button onClick={() => show('guide')}>
          <BookOpen />
          Quick guide
        </button>
        <div className="db">
          <div className="dbIcon">
            <Database />
          </div>
          <div>
            <b>{config.database}</b>
            <span>Workspace storage</span>
          </div>
        </div>
      </div>
    </>
  );
}
function HistoryView({ runs, inspect }) {
  const [q, setQ] = useState(''),
    [filter, set] = useState('all'),
    [mode, choose] = useState('all');
  const filtered = runs.filter(
    (r) =>
      (filter === 'all' || r.outcome === filter) &&
      (mode === 'all' || r.mode === mode) &&
      (r.name + ' ' + r.url).toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <>
      <div className="filters">
        <div className="search">
          <Search />
          <input
            type="search"
            aria-label="Search history"
            placeholder="Search by name or URL"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <select aria-label="Filter by target" value={mode} onChange={(e) => choose(e.target.value)}>
          <option value="all">All targets</option>
          <option value="local">Localhost</option>
          <option value="live">Live URL</option>
        </select>
        <select aria-label="Filter by result" value={filter} onChange={(e) => set(e.target.value)}>
          <option value="all">All results</option>
          <option value="passed">Passed</option>
          <option value="failed">Failed</option>
          <option value="error">Error</option>
        </select>
      </div>
      <RunTable runs={filtered} open={inspect} />
    </>
  );
}
function PickView({ checkpoints, open, remove }) {
  const [q, set] = useState('');
  const filtered = checkpoints.filter((r) =>
    (r.spec.name + ' ' + r.spec.url).toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <>
      <div className="filters">
        <div className="search">
          <Search />
          <input
            aria-label="Search checkpoints"
            type="search"
            placeholder="Search by name or URL"
            value={q}
            onChange={(e) => set(e.target.value)}
          />
        </div>
      </div>
      <div className="card pickList">
        {filtered.map((row) => (
          <div className="pick" key={row.id}>
            <button className="pickName" onClick={() => open(row)}>
              <span className="agentIcon">
                <Bot />
              </span>
              <div>
                <b>{row.spec.name}</b>
                <code>
                  {row.spec.method} {row.spec.url}
                </code>
              </div>
            </button>
            <Mode mode={row.spec.mode} />
            <span>{row.spec.checks.length} checks</span>
            <button
              className="icon danger"
              aria-label={'Delete ' + row.spec.name}
              onClick={() => remove(row)}
            >
              <Trash2 />
            </button>
            <button className="btn" onClick={() => open(row)}>
              Open <ArrowRight />
            </button>
          </div>
        ))}
        {!filtered.length && (
          <p className="empty">
            {q ? 'No matching checkpoints.' : 'Save a test in the console to reuse it here.'}
          </p>
        )}
      </div>
    </>
  );
}
function Workspace({ data }) {
  const { config } = data;
  const [items, setItems] = useState(data.checkpoints),
    [runs, setRuns] = useState(data.runs);
  const initial =
    data.checkpoints.find((r) => same(r.spec, data.latest?.spec)) || data.checkpoints[0];
  const [spec, setSpec] = useState(
    initial?.spec || data.latest?.spec || blank(config.allowLocal ? 'local' : 'live'),
  );
  const [selected, select] = useState(initial?.id || null);
  const [original, setOriginal] = useState(spec);
  const urlMemory = useRef({ local: '', live: '' });
  const [result, setResult] = useState(same(data.latest?.spec, spec) ? data.latest : null);
  const [credentials, setCredentials] = useState(noAuth);
  const connection = useConnections(data.connections, (msg) => notify({ msg }));
  const session = connection.session(spec.connectionId);
  const usingSession = !!spec.connectionId;
  const [busy, setBusy] = useState(false),
    [saving, setSaving] = useState(false);
  const [page, setPage] = useState(0),
    [mobile, setMobile] = useState(false);
  const [modal, show] = useState(''),
    [toast, notify] = useState(null),
    [issue, error] = useState('');
  const [detail, setDetail] = useState(null),
    [confirm, setConfirm] = useState(null);
  const dirty = !same(clean(spec), clean(original)),
    stale = !!result && !same(result.spec, clean(spec));
  const close = () => show('');
  const fail = (e) => {
    error(e.message);
    if (modal) close();
  };
  const info = (msg) => notify({ msg });
  const go = (n) => {
    setPage(n);
    setMobile(false);
    error('');
    window.scrollTo(0, 0);
  };
  function ask(title, message, action, ok = 'Delete') {
    setConfirm({ title, message, action, ok });
    show('confirm');
  }
  function load(next, id = null, latest = null) {
    if (busy || saving) return info('Wait for the current operation to finish.');
    const apply = () => {
      urlMemory.current = { local: '', live: '' };
      setOriginal(next);
      setSpec(next);
      select(id);
      setResult(latest);
      setCredentials(noAuth);
      go(0);
      close();
    };
    if (dirty)
      ask(
        'Discard changes?',
        'Your current checkpoint has unsaved changes.',
        apply,
        'Discard and open',
      );
    else apply();
  }
  async function open(row) {
    const last = runs.find((r) => r.name === row.spec.name && r.url === row.spec.url);
    try {
      load(row.spec, row.id, last ? await api('runs/' + last.id) : null);
    } catch (e) {
      fail(e);
    }
  }
  function edit(part) {
    if (part.url !== undefined || part.mode !== undefined) setCredentials(noAuth);
    if (part.mode && part.mode !== spec.mode) {
      urlMemory.current[spec.mode] = spec.url;
      part = { ...part, url: urlMemory.current[part.mode] };
    }
    if (part.url !== undefined && part.url !== spec.url) {
      part = { ...part, connectionId: undefined };
      // The bundled demo's assertions only apply to its own address.
      if (spec.url === config.sample?.url && same(spec.checks, config.sample.checks)) {
        const fresh = blank(part.mode || spec.mode);
        part = {
          ...part,
          checks: [{ type: 'status', value: '200', path: '' }],
          timeout: 30000,
          name: 'New agent',
          body: spec.body === config.sample.body ? fresh.body : spec.body,
        };
        select(null);
      }
    }
    setSpec((prev) => ({ ...prev, ...part }));
    error('');
  }
  async function inspect(id) {
    try {
      setDetail(await api('runs/' + id));
      show('detail');
    } catch (e) {
      fail(e);
    }
  }
  async function removeCheckpoint(row) {
    try {
      await api('checkpoints/' + row.id, 'DELETE', { revision: row.revision });
      setItems(items.filter((x) => x.id !== row.id));
      if (selected === row.id) select(null);
      info('Checkpoint deleted. Run history kept.');
    } catch (e) {
      fail(e);
    }
  }
  async function removeRun(row) {
    try {
      await api('runs/' + row.id, 'DELETE', {});
      setRuns(runs.filter((x) => x.id !== row.id));
      if (result?.id === row.id) setResult(null);
      info('Run deleted.');
    } catch (e) {
      fail(e);
    }
  }
  function validate() {
    if (!spec.url.trim()) throw new Error('Enter your agent’s endpoint URL.');
    if (spec.method === 'POST' && !valid(spec.body))
      throw new Error('Fix the JSON body before continuing.');
  }
  async function save() {
    if (busy || saving) return;
    try {
      validate();
      setSaving(true);
      error('');
      const current = items.find((i) => i.id === selected);
      const row = current
        ? await api('checkpoints/' + current.id, 'PUT', {
            revision: current.revision,
            spec: clean(spec),
          })
        : await api('checkpoints', 'POST', clean(spec));
      select(row.id);
      setOriginal(row.spec);
      setItems([row, ...items.filter((i) => i.id !== row.id)]);
      info('Checkpoint saved.');
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
  }
  async function run() {
    if (busy || saving) return;
    try {
      validate();
      error('');
      setBusy(true);
      if (usingSession && !session) {
        if (connection.get(spec.connectionId)) connection.connect(spec.connectionId);
        else show('auth');
        return;
      }
      const row = await api('runs', 'POST', {
        spec: clean(spec),
        ...(usingSession
          ? { auth: 'profile', session }
          : credentials.auth === 'none'
            ? {}
            : credentials),
      });
      setResult(row);
      if (usingSession && [401, 403].includes(row.result.status))
        connection.clear(spec.connectionId);
      if (
        window.matchMedia('(max-width:760px)').matches &&
        !document.querySelector('dialog[open]')
      ) {
        document
          .querySelector('.columns .results')
          ?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }
      setRuns(await api('runs'));
    } catch (e) {
      if (usingSession && e.message.includes('expired')) connection.clear(spec.connectionId);
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => notify(null), 3000);
      return () => clearTimeout(t);
    }
  }, [toast]);
  useEffect(() => {
    const key = (e) => {
      if (e.key === 'Escape') setMobile(false);
      if (
        e.key === 'Enter' &&
        (e.ctrlKey || e.metaKey) &&
        !modal &&
        !connection.dialog &&
        page === 0
      ) {
        e.preventDefault();
        run();
      }
    };
    const leave = (e) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('keydown', key);
    window.addEventListener('beforeunload', leave);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('beforeunload', leave);
    };
  });
  const menu = (m) => {
    setMobile(false);
    show(m);
  };
  return (
    <div className="shell">
      {mobile && (
        <button className="shade" aria-label="Close sidebar" onClick={() => setMobile(false)} />
      )}
      <aside className={mobile ? 'visible' : ''}>
        <Sidebar
          page={page}
          go={go}
          checkpoints={items}
          open={open}
          config={config}
          selected={selected}
          show={menu}
        />
      </aside>
      <main>
        <div className="mobileBar">
          <button aria-label="Open navigation" className="icon" onClick={() => setMobile(true)}>
            <Menu />
          </button>
          <img alt="" src="/gate.svg" />
          TraceGate
          <button className="icon" aria-label="Quick guide" onClick={() => show('guide')}>
            <BookOpen />
          </button>
        </div>
        <div className="content">
          {page !== 3 && page !== 4 && (
            <header>
              <div>
                <h1>{pages[page][0]}</h1>
                <p>{pages[page][2]}</p>
              </div>
              <button className="btn" onClick={() => show('new')} disabled={busy}>
                <Plus />
                New checkpoint
              </button>
            </header>
          )}
          {issue && (
            <div className="errorBox" role="alert">
              <CircleAlert />
              {issue}
              <button className="icon" aria-label="Dismiss" onClick={() => error('')}>
                <X />
              </button>
            </div>
          )}
          {page === 0 && (
            <>
              <Endpoint
                spec={spec}
                edit={edit}
                config={config}
                busy={busy}
                save={save}
                run={run}
                show={show}
                dirty={dirty}
                id={selected}
              />
              {usingSession && (
                <div className="card liveSettings">
                  <ConnectionBar
                    id={spec.connectionId}
                    connection={connection}
                    busy={busy}
                    settings={() => show('auth')}
                  />
                </div>
              )}
              {!usingSession && spec.mode === 'live' && (
                <section className="card liveSettings">
                  <div className="row between">
                    <div>
                      <b>Agent authentication</b>
                      <p className="hint">
                        {credentials.auth === 'none'
                          ? 'Public endpoint · no credentials attached'
                          : 'Temporary credentials set for this request'}
                      </p>
                    </div>
                    <button className="link" disabled={busy} onClick={() => show('auth')}>
                      <Link2 />
                      Choose connection
                    </button>
                  </div>
                </section>
              )}
              {!stale && !busy && [401, 403].includes(result?.result.status) && (
                <div className="card liveSettings">
                  <div className="row between">
                    <p>Access denied. Choose the authentication method accepted by your agent.</p>
                    <button className="link" onClick={() => show('auth')}>
                      Authentication settings
                    </button>
                  </div>
                </div>
              )}
              <div className="columns">
                <Request
                  spec={spec}
                  edit={edit}
                  show={show}
                  auth={usingSession ? 'profile' : credentials.auth}
                  results={stale || busy ? null : result?.result.checks}
                />
                <Results run={result} stale={stale} running={busy} />
              </div>
              <RunTable runs={runs.slice(0, 3)} open={inspect} all={() => go(2)} />
            </>
          )}
          {page === 1 && (
            <PickView
              checkpoints={items}
              open={open}
              remove={(r) =>
                ask(
                  'Delete checkpoint?',
                  '“' + r.spec.name + '” will be removed. Existing runs will stay in history.',
                  () => removeCheckpoint(r),
                )
              }
            />
          )}
          {page === 4 && (
            <ConnectionsView
              connection={connection}
              useInConsole={(row) => {
                const mode = row.spec.url.startsWith('https:') ? 'live' : 'local';
                load({
                  ...blank(mode),
                  name: row.spec.name,
                  url: row.spec.url,
                  timeout: 30000,
                  checks: [{ type: 'status', value: '200', path: '' }],
                  connectionId: row.id,
                });
              }}
            />
          )}
          <Suites
            config={config}
            initial={data.suites}
            consoleSpec={spec}
            connection={connection}
            info={info}
            visible={page === 3}
          />
          {page === 2 && <HistoryView runs={runs} inspect={inspect} />}
        </div>
      </main>
      <ConnectionDialogs connection={connection} />
      {modal === 'auth' && (
        <AuthForm
          credentials={
            usingSession ? { auth: 'profile', connectionId: spec.connectionId } : credentials
          }
          url={spec.url}
          connection={connection}
          timeout={spec.timeout}
          set={(c, timeout) => {
            setCredentials(c.auth === 'profile' ? noAuth : c);
            edit({ timeout, connectionId: c.auth === 'profile' ? c.connectionId : undefined });
          }}
          close={close}
        />
      )}
      {modal === 'checks' && (
        <RuleForm checks={spec.checks} set={(checks) => edit({ checks })} close={close} />
      )}
      {modal === 'name' && (
        <NameForm
          title="Rename checkpoint"
          initial={spec.name}
          close={close}
          submit={(name) => {
            edit({ name });
            close();
          }}
        />
      )}
      {modal === 'new' && (
        <NameForm
          title="New checkpoint"
          close={close}
          action="Open in console"
          submit={(name) => load({ ...blank(config.allowLocal ? 'local' : 'live'), name })}
        />
      )}
      {modal === 'guide' && (
        <Guide config={config} close={close} load={() => load(config.sample)} />
      )}
      {modal === 'confirm' && (
        <Modal title={confirm.title} close={close}>
          <p>{confirm.message}</p>
          <div className="actions">
            <button className="btn" onClick={close}>
              Cancel
            </button>
            <button
              className="btn destructive"
              onClick={() => {
                close();
                confirm.action();
              }}
            >
              {confirm.ok}
            </button>
          </div>
        </Modal>
      )}
      {modal === 'detail' && (
        <Modal title={detail.spec.name} close={close} wide>
          <div className="detail">
            <p>
              {time(detail.createdAt)} · {detail.spec.method} <code>{detail.spec.url}</code>
            </p>
            <details>
              <summary>Request snapshot</summary>
              <JsonView text={pretty(JSON.stringify(detail.spec))} />
            </details>
            <Results run={detail} />
            <div className="actions">
              <button
                className="btn danger"
                onClick={() =>
                  ask('Delete run?', 'This request and response will be removed permanently.', () =>
                    removeRun(detail),
                  )
                }
              >
                <Trash2 />
                Delete
              </button>
              <button className="btn primary" onClick={() => load(detail.spec, null, detail)}>
                Open as copy <ArrowRight />
              </button>
            </div>
          </div>
        </Modal>
      )}
      {toast && (
        <div className="toast" role="status">
          <Check />
          {toast.msg}
        </div>
      )}
    </div>
  );
}
function App() {
  const [data, set] = useState(null),
    [error, setError] = useState(null),
    [key, enter] = useState('');
  async function init() {
    try {
      setError(null);
      set(await api('open', 'POST', {}));
    } catch (e) {
      setError(e);
    }
  }
  useEffect(() => {
    init();
  }, []);
  if (data) return <Workspace data={data} />;
  return (
    <div className="startup">
      <img src="/gate.svg" alt="" />
      <h1>TraceGate</h1>
      {!error ? (
        <p>
          <LoaderCircle className="spin" />
          Opening workspace…
        </p>
      ) : error.status === 401 ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sessionStorage.setItem('tg.key', key);
            init();
          }}
        >
          <label>
            Access key
            <input
              required
              type="password"
              autoComplete="off"
              value={key}
              onChange={(e) => enter(e.target.value)}
            />
          </label>
          <p>{error.message}</p>
          <button className="btn primary">Open workspace</button>
        </form>
      ) : (
        <>
          <p role="alert">{error.message}</p>
          <button className="btn" onClick={init}>
            <RefreshCw />
            Retry
          </button>
        </>
      )}
    </div>
  );
}
createRoot(document.getElementById('root')).render(<App />);
