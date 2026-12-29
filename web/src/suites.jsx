import React, { useEffect, useRef, useState } from 'react';
import {
  Layers3,
  TrainFront,
  Globe2,
  Plus,
  Play,
  Pencil,
  Trash2,
  Copy,
  Clock3,
  Download,
  ChevronRight,
  LoaderCircle,
  CheckCheck,
  KeyRound,
  Settings2,
  FileBarChart2,
  SquareTerminal,
} from 'lucide-react';
import { api, defaults, describe, download, pretty, time, valid } from './model';
import { transitSuite, chatSuite, promptPreview } from './presets';
import { RuleForm } from './forms';
import { ConnectionBar, ConnectionPicker } from './connections';
import { Modal, Results, JsonView, Checks, Editor, Mode, Badge } from './ui';

const methods = {
  none: 'No authentication',
  bearer: 'Bearer token',
  apiKey: 'X-API-Key',
  profile: 'Saved connection',
};
function blankSuite(config) {
  return {
    name: '',
    url: '',
    mode: config.allowLocal ? 'local' : 'live',
    timeout: 30000,
    auth: 'none',
    cases: [],
  };
}
function SuiteForm({ existing, initial, config, close, save, consoleSpec, connection }) {
  const [value, change] = useState(initial);
  const [err, fail] = useState(''),
    [busy, wait] = useState(false);
  const patch = (fields) => change({ ...value, ...fields });
  const [template, templateMode] = useState(!existing && initial.name === 'Chat smoke tests');
  const [responsePath, setResponsePath] = useState('answer');
  function chooseTemplate(newValue, isChat = false) {
    change(newValue);
    templateMode(isChat);
    setResponsePath('answer');
  }
  async function submit(e) {
    e.preventDefault();
    wait(true);
    fail('');
    try {
      const send = template
        ? { ...value, cases: chatSuite(config, value.promptKey, responsePath.trim()).cases }
        : value;
      await save(send);
    } catch (e) {
      fail(e.message);
      wait(false);
    }
  }
  function fromConsole() {
    const { url, mode, timeout, checks, name, body } = consoleSpec;
    templateMode(false);
    change({
      url,
      mode,
      timeout,
      name,
      auth: consoleSpec.connectionId ? 'profile' : 'none',
      connectionId: consoleSpec.connectionId,
      cases: [{ name, body, checks }],
    });
  }
  return (
    <Modal title={existing ? 'Suite settings' : 'New suite'} close={close}>
      <form onSubmit={submit} className="suiteForm">
        {!existing && (
          <div className="choices">
            {config.sample && (
              <button
                type="button"
                className="btn"
                onClick={() => chooseTemplate(transitSuite(config))}
              >
                <TrainFront />
                Orbit Transit
              </button>
            )}
            <button
              type="button"
              className="btn"
              onClick={() => chooseTemplate(chatSuite(config), true)}
            >
              <Globe2 />
              Chat template
            </button>
            {consoleSpec.method === 'POST' && consoleSpec.url && (
              <button type="button" className="btn" onClick={fromConsole}>
                <SquareTerminal />
                From console
              </button>
            )}
          </div>
        )}
        <label>
          Suite name
          <input
            autoFocus
            required
            maxLength={64}
            value={value.name}
            onChange={(e) => patch({ name: e.target.value })}
            placeholder="Customer support"
          />
        </label>
        <label>
          POST endpoint
          <input
            type="url"
            required
            maxLength={1024}
            placeholder="https://your-agent.example.com/chat"
            value={value.url}
            onChange={(e) => {
              const url = e.target.value.trim();
              patch({
                url,
                mode: url.startsWith('https:') ? 'live' : 'local',
                auth: value.auth === 'profile' ? 'none' : value.auth,
                connectionId: undefined,
              });
            }}
          />
        </label>
        <ConnectionPicker
          connection={connection}
          url={value.url}
          value={value.connectionId || value.auth}
          select={(choice) =>
            patch(
              ['none', 'apiKey', 'bearer'].includes(choice)
                ? { auth: choice, connectionId: undefined }
                : { auth: 'profile', connectionId: choice },
            )
          }
        />
        <div className="pair">
          <label>
            Prompt field
            <input
              value={value.promptKey ?? 'message'}
              maxLength={64}
              required
              placeholder="message, text, prompt…"
              onChange={(e) => patch({ promptKey: e.target.value })}
            />
          </label>
          {template && (
            <label>
              Answer JSON path
              <input
                value={responsePath}
                placeholder="Blank for full response"
                onChange={(e) => setResponsePath(e.target.value)}
              />
            </label>
          )}
        </div>
        <p className="hint">
          {template
            ? 'The template uses these fields for all three requests. Change them to match your API.'
            : 'The prompt field applies to new cases. Each case also accepts a complete JSON body.'}
        </p>
        <label>
          Timeout per case (ms)
          <input
            value={value.timeout}
            onChange={(e) => patch({ timeout: Number(e.target.value) })}
            type="number"
            min={500}
            max={60000}
            required
          />
        </label>
        <p className="hint">
          {value.cases.length} cases included. Each case sends a real POST request. Enter
          credentials separately after saving.
        </p>
        {err && (
          <div role="alert" className="errorBox">
            {err}
          </div>
        )}
        <div className="actions">
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button disabled={busy || !value.name.trim()} className="btn primary">
            {existing ? 'Save settings' : 'Create suite'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CaseForm({ initial, editing, close, save, field }) {
  const [item, set] = useState(initial),
    [rules, editRules] = useState(false);
  const [err, fail] = useState(''),
    [busy, wait] = useState(false);
  const patch = (data) => set({ ...item, ...data });
  const parsed = valid(item.body) ? JSON.parse(item.body) : null;
  const promptKey = [field || 'message', 'text', 'message', 'prompt', 'query', 'input'].find(
    (key) => typeof parsed?.[key] === 'string',
  );
  async function submit(e) {
    e.preventDefault();
    fail('');
    wait(true);
    try {
      await save(item);
    } catch (e) {
      fail(e.message);
      wait(false);
    }
  }
  return (
    <Modal title={editing ? 'Edit test case' : 'Add test case'} close={close} wide>
      <form onSubmit={submit} className="suiteForm">
        <label>
          Case name
          <input
            autoFocus
            required
            maxLength={64}
            placeholder="Answers a pricing question"
            value={item.name}
            onChange={(e) => patch({ name: e.target.value })}
          />
        </label>
        {promptKey && (
          <label>
            Prompt
            <textarea
              aria-label="Prompt"
              rows={2}
              value={parsed[promptKey]}
              onChange={(e) =>
                patch({ body: JSON.stringify({ ...parsed, [promptKey]: e.target.value }, null, 2) })
              }
            />
          </label>
        )}
        <div className="row between">
          <h3>JSON request</h3>
          <button type="button" className="link" onClick={() => patch({ body: pretty(item.body) })}>
            Format
          </button>
        </div>
        <Editor text={item.body} change={(body) => patch({ body })} />
        <div>
          <div className="row between">
            <h3>Expected results</h3>
            <button type="button" className="link" onClick={() => editRules(true)}>
              <Settings2 />
              Edit checks
            </button>
          </div>
          <Checks checks={item.checks} />
        </div>
        <p className="hint">
          Use Contains or Equals for the expected reply. Enter the JSON path your API returns, such
          as data.reply, or leave it blank to check the entire response.
        </p>
        {err && (
          <div className="errorBox" role="alert">
            {err}
          </div>
        )}
        <div className="actions">
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !valid(item.body) || !item.name.trim()}>
            Save case
          </button>
        </div>
      </form>
      {rules && (
        <RuleForm
          checks={item.checks}
          set={(checks) => patch({ checks })}
          close={() => editRules(false)}
        />
      )}
    </Modal>
  );
}

function Summary({ summary: s, running }) {
  const completed = s.passed + s.failed + s.error + s.skipped;
  return (
    <div className="suiteStats" aria-live="polite">
      <div className="suiteTotals">
        <strong>
          {running
            ? completed + ' / ' + s.total + ' complete'
            : s.passed + ' / ' + s.total + ' passed'}
        </strong>
        <span className="green">
          {running ? s.passed + ' passed' : Math.round((100 * s.passed) / s.total) + '% pass rate'}
        </span>
        <span className="danger">{s.failed} failed</span>
        <span>{s.error} errors</span>
        <span>{s.skipped} skipped</span>
        <span className="elapsed">
          <Clock3 />
          {s.elapsed} ms
        </span>
      </div>
      <div className="outcomeBar">
        {['passed', 'failed', 'error', 'skipped'].map((k) => (
          <span key={k} className={k} style={{ width: (s[k] / s.total) * 100 + '%' }} />
        ))}
      </div>
    </div>
  );
}

function Snapshot({ record, id, close }) {
  return (
    <Modal title={record.spec.name} close={close} wide>
      <div className="detail">
        <p>
          POST <code>{record.spec.url}</code>
        </p>
        <details>
          <summary>Request body and expected results</summary>
          <JsonView text={pretty(record.spec.body)} />
          <Checks checks={record.spec.checks} />
        </details>
        {record.result.outcome === 'skipped' ? (
          <div className="errorBox">{record.result.error}</div>
        ) : (
          <Results run={{ ...record, id: id + '-' + record.index }} />
        )}
      </div>
    </Modal>
  );
}
function Report({ record, close }) {
  const [active, select] = useState(null);
  const { report, id, createdAt } = record;
  return (
    <Modal title={report.name} close={close} wide>
      <div className="row between reportTop">
        <span>
          {time(createdAt)} · Version {report.revision}
        </span>
        <button className="link" onClick={() => download(record)}>
          <Download />
          Export JSON
        </button>
      </div>
      <Summary summary={report.summary} />
      {report.rows.map((row) => (
        <button key={row.index} className="reportLine" onClick={() => select(row)}>
          <b>{row.spec.name}</b>
          <span>{row.result.elapsed} ms</span>
          <Badge outcome={row.result.outcome} />
          <ChevronRight />
        </button>
      ))}
      {active && <Snapshot record={active} id={id} close={() => select(null)} />}
    </Modal>
  );
}
function Starter({ config, start }) {
  return (
    <div className="starters">
      {config.sample && (
        <button className="card" onClick={() => start(transitSuite(config))}>
          <span className="starterArt">
            <TrainFront />
          </span>
          <h2>Orbit Transit</h2>
          <p>
            Check departure times, platforms and unknown destinations on the bundled local agent.
          </p>
          <span className="link">
            Use 4 local cases <ChevronRight />
          </span>
        </button>
      )}
      <button className="card" onClick={() => start(chatSuite(config))}>
        <span className="starterArt mint">
          <Globe2 />
        </span>
        <h2>Chat endpoint</h2>
        <p>Set the prompt field and answer path for your local or live chat API.</p>
        <span className="link">
          Use 3 sample cases <ChevronRight />
        </span>
      </button>
      <button className="card" onClick={() => start(blankSuite(config))}>
        <span className="starterArt gray">
          <Layers3 />
        </span>
        <h2>Custom suite</h2>
        <p>Choose a POST endpoint, then add JSON prompts and checks for your own agent.</p>
        <span className="link">
          Start from scratch <ChevronRight />
        </span>
      </button>
    </div>
  );
}

export function Suites({ config, initial, consoleSpec, connection, info, visible }) {
  const [items, setItems] = useState(initial),
    [id, choose] = useState(initial[0]?.id);
  const current = items.find((s) => s.id === id),
    spec = current?.spec;
  const [dialog, show] = useState(null),
    [reports, setReports] = useState([]),
    [latest, setLatest] = useState(null);
  const [step, progress] = useState(null),
    [busy, wait] = useState(false),
    [err, fail] = useState(''),
    [secret, enter] = useState('');
  const version = useRef(0);
  const active = useRef(false);
  const close = () => show(null);
  const manual = ['apiKey', 'bearer'].includes(spec?.auth);
  const signed = spec?.auth === 'profile' && Boolean(connection.session(spec?.connectionId));
  function start(value) {
    show({ kind: 'suite', value, create: true });
  }
  function switchSuite(newId) {
    choose(newId);
    enter('');
    fail('');
    setLatest(null);
    setReports([]);
    version.current++;
  }
  async function refresh(suiteId) {
    const v = ++version.current;
    try {
      const list = await api('suites/' + suiteId + '/reports');
      const recent = list.length ? await api('reports/' + list[0].id) : null;
      if (version.current === v) {
        setReports(list);
        setLatest(recent);
      }
    } catch (e) {
      if (version.current === v) fail(e.message);
    }
  }
  useEffect(() => {
    if (id) refresh(id);
    return () => {
      version.current++;
    };
  }, [id]);
  useEffect(() => {
    const leave = (e) => {
      if (active.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', leave);
    return () => window.removeEventListener('beforeunload', leave);
  }, []);
  async function save(value, create = false) {
    const row = create
      ? await api('suites', 'POST', value)
      : await api('suites/' + id, 'PUT', { spec: value, revision: current.revision });
    setItems([row, ...items.filter((r) => r.id !== row.id)]);
    if (create) switchSuite(row.id);
    else if (spec.url !== value.url || spec.auth !== value.auth) enter('');
    close();
    fail('');
    info(create ? 'Suite created.' : 'Changes saved.');
  }
  async function remove(index) {
    try {
      if (index === undefined) {
        await api('suites/' + id, 'DELETE', { revision: current.revision });
        const rest = items.filter((r) => r.id !== id);
        setItems(rest);
        switchSuite(rest[0]?.id);
      } else await save({ ...spec, cases: spec.cases.filter((_, i) => i !== index) });
    } catch (e) {
      fail(e.message);
    }
    close();
  }
  function caseEditor(index, duplicate = false) {
    const copy = spec.cases[index];
    const key = spec.promptKey || 'message';
    const draft = copy
      ? { ...copy, name: duplicate ? copy.name.slice(0, 57) + ' · Copy' : copy.name }
      : {
          name: '',
          body: JSON.stringify({ [key]: '' }, null, 2),
          checks: [defaults('status')],
        };
    show({ kind: 'case', index: duplicate ? undefined : index, value: draft });
  }
  async function launch(index) {
    if (active.current) return;
    if (spec.auth === 'profile' && !signed) {
      connection.connect(spec.connectionId);
      return;
    }
    if (manual && !secret.trim()) {
      fail('Enter the agent credential first.');
      return;
    }
    version.current++;
    active.current = true;
    wait(true);
    fail('');
    const total = index === undefined ? spec.cases.length : 1;
    progress({
      rows: [],
      summary: { total, passed: 0, failed: 0, error: 0, skipped: 0, elapsed: 0 },
    });
    let denied = false;
    try {
      await api(
        'suites/' + id + '/run',
        'POST',
        {
          revision: current.revision,
          index,
          auth: spec.auth,
          ...(manual
            ? { token: secret.trim() }
            : signed
              ? { session: connection.session(spec.connectionId) }
              : {}),
        },
        (event) => {
          if (event.start !== undefined) progress((prev) => ({ ...prev, index: event.start }));
          if (event.row) {
            if ([401, 403].includes(event.row.result.status)) denied = true;
            progress((prev) => ({ rows: [...prev.rows, event.row], summary: event.summary }));
          }
        },
      );
      if (denied) {
        if (signed) connection.clear(spec.connectionId);
        fail(
          'The agent denied access. Check the authentication settings and reconnect. Remaining requests were skipped.',
        );
      } else info('Report saved.');
      await refresh(id);
    } catch (e) {
      if (signed && e.message.includes('expired')) connection.clear(spec.connectionId);
      fail(e.message);
    } finally {
      active.current = false;
      wait(false);
      progress(null);
    }
  }
  async function view(reportId) {
    try {
      show({ kind: 'report', record: await api('reports/' + reportId) });
    } catch (e) {
      fail(e.message);
    }
  }
  const last = latest?.report?.revision === current?.revision ? latest?.report : null;
  const display = step || last;
  return (
    <div hidden={!visible}>
      <div className="suitePage">
        <header>
          <div>
            <h1>Test suites</h1>
            <p>Run multiple prompts against one agent and inspect every result.</p>
          </div>
          <button className="btn primary" onClick={() => start(blankSuite(config))} disabled={busy}>
            <Plus />
            New suite
          </button>
        </header>
        {err && (
          <div className="errorBox" role="alert">
            {err}
          </div>
        )}
        {!current ? (
          <Starter start={start} config={config} />
        ) : (
          <>
            <div className="suiteNav">
              <div>
                <Layers3 />
                <select
                  aria-label="Choose suite"
                  disabled={busy}
                  value={id}
                  onChange={(e) => switchSuite(e.target.value)}
                >
                  {items.map((i) => (
                    <option value={i.id} key={i.id}>
                      {i.spec.name}
                    </option>
                  ))}
                </select>
              </div>
              <button
                className="btn"
                disabled={busy}
                onClick={() => show({ kind: 'suite', value: spec })}
              >
                <Settings2 />
                Settings
              </button>
              <button
                className="icon danger"
                title="Delete suite"
                aria-label="Delete suite"
                disabled={busy}
                onClick={() => show({ kind: 'delete' })}
              >
                <Trash2 />
              </button>
            </div>
            <section className="card suiteTarget">
              <div className="suiteTargetTop">
                <div>
                  <div className="row">
                    <Mode mode={spec.mode} />
                    <span>·</span>
                    <span>{spec.timeout / 1000}s timeout</span>
                    <span>·</span>
                    <span>{methods[spec.auth]}</span>
                  </div>
                  <div className="suiteAddress">
                    <b>POST</b>
                    <code>{spec.url}</code>
                  </div>
                </div>
                <button
                  className="btn primary"
                  disabled={
                    busy || !spec.cases.length || (!config.allowLocal && spec.mode === 'local')
                  }
                  onClick={() => launch()}
                >
                  {busy ? <LoaderCircle className="spin" /> : <Play fill="currentColor" />}
                  {busy ? 'Running…' : 'Run all'}
                </button>
              </div>
              {!config.allowLocal && spec.mode === 'local' && (
                <p className="hint">
                  Start TraceGate on your computer to run this localhost suite.
                </p>
              )}
              {spec.auth === 'profile' && (
                <ConnectionBar
                  connection={connection}
                  id={spec.connectionId}
                  busy={busy}
                  settings={() => show({ kind: 'suite', value: spec })}
                />
              )}
              {manual && (
                <div className="suiteSecret">
                  <KeyRound />
                  <input
                    type="password"
                    disabled={busy}
                    autoComplete="off"
                    aria-label="Agent credential"
                    maxLength={4100}
                    placeholder={methods[spec.auth] + ' · kept in this tab only'}
                    value={secret}
                    onChange={(e) => enter(e.target.value)}
                  />
                </div>
              )}
              {display && <Summary summary={display.summary} running={busy} />}
            </section>
            <section className="card casesCard">
              <div className="panelHead">
                <h2>
                  <CheckCheck />
                  Test cases <span className="count">{spec.cases.length}</span>
                </h2>
                <button
                  disabled={busy || spec.cases.length >= 20}
                  className="link"
                  onClick={() => caseEditor()}
                >
                  <Plus />
                  Add case
                </button>
              </div>
              {!spec.cases.length && (
                <div className="empty">Add a case with a prompt and an expected response.</div>
              )}
              {spec.cases.map((c, i) => {
                const row = display?.rows.find((r) => r.index === i);
                const expecting =
                  c.checks.find((rule) => !['status', 'latency'].includes(rule.type)) ||
                  c.checks[0];
                return (
                  <div key={i} className="caseLine">
                    <button
                      className="caseMain"
                      onClick={() =>
                        row ? show({ kind: 'snapshot', record: row }) : caseEditor(i)
                      }
                      disabled={busy && !row}
                    >
                      <span className="caseNumber">{String(i + 1).padStart(2, '0')}</span>
                      <span className="caseText">
                        <b>{c.name}</b>
                        <span>{promptPreview(c.body, spec.promptKey)}</span>
                      </span>
                      <span className="caseExpect">
                        <b>
                          {c.checks.length} check{c.checks.length === 1 ? '' : 's'}
                        </b>
                        <span>{describe(expecting).join(' ')}</span>
                      </span>
                      <span className="caseResult">
                        {row ? (
                          <>
                            <Badge outcome={row.result.outcome} />
                            <ChevronRight />
                          </>
                        ) : step?.index === i ? (
                          <LoaderCircle className="spin" />
                        ) : (
                          <span className="muted">{busy ? 'Waiting' : 'Not run'}</span>
                        )}
                      </span>
                    </button>
                    <div className="caseTools">
                      <button
                        className="icon"
                        aria-label={'Run ' + c.name}
                        title="Run case"
                        disabled={busy || (!config.allowLocal && spec.mode === 'local')}
                        onClick={() => launch(i)}
                      >
                        <Play />
                      </button>
                      <button
                        className="icon"
                        aria-label={'Edit ' + c.name}
                        title="Edit case"
                        disabled={busy}
                        onClick={() => caseEditor(i)}
                      >
                        <Pencil />
                      </button>
                      <button
                        className="icon"
                        aria-label={'Duplicate ' + c.name}
                        title="Duplicate case"
                        disabled={busy || spec.cases.length >= 20}
                        onClick={() => caseEditor(i, true)}
                      >
                        <Copy />
                      </button>
                      <button
                        className="icon danger"
                        aria-label={'Delete ' + c.name}
                        title="Delete case"
                        disabled={busy}
                        onClick={() => show({ kind: 'delete', index: i })}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
            <section className="card suiteReports">
              <div className="panelHead">
                <h2>
                  <FileBarChart2 />
                  Run reports
                </h2>
                <span className="muted">Latest 20</span>
              </div>
              {!reports.length && <div className="empty">Reports appear here after a run.</div>}
              {reports.map((r) => (
                <button key={r.id} className="reportLine" onClick={() => view(r.id)}>
                  <b>{time(r.createdAt)}</b>
                  <span>{r.summary.elapsed} ms</span>
                  <span>
                    {r.summary.passed} / {r.summary.total} passed
                  </span>
                  <Badge
                    outcome={
                      r.summary.passed === r.summary.total
                        ? 'passed'
                        : r.summary.error
                          ? 'error'
                          : 'failed'
                    }
                  />
                  <ChevronRight />
                </button>
              ))}
            </section>
          </>
        )}
      </div>
      {dialog?.kind === 'suite' && (
        <SuiteForm
          initial={dialog.value}
          config={config}
          existing={!dialog.create}
          connection={connection}
          consoleSpec={consoleSpec}
          close={close}
          save={(value) => save(value, dialog.create)}
        />
      )}
      {dialog?.kind === 'case' && (
        <CaseForm
          field={spec?.promptKey}
          initial={dialog.value}
          editing={dialog.index !== undefined}
          close={close}
          save={(item) => {
            const cases = spec.cases.slice();
            cases[dialog.index ?? cases.length] = item;
            return save({ ...spec, cases });
          }}
        />
      )}
      {dialog?.kind === 'report' && <Report record={dialog.record} close={close} />}
      {dialog?.kind === 'snapshot' && (
        <Snapshot id={latest?.id || 'current-run'} record={dialog.record} close={close} />
      )}
      {dialog?.kind === 'delete' && (
        <Modal
          title={dialog.index === undefined ? 'Delete suite?' : 'Delete test case?'}
          close={close}
        >
          <p>
            {dialog.index === undefined
              ? 'This deletes “' + spec.name + '” and all its run reports.'
              : 'Remove “' +
                spec.cases[dialog.index].name +
                '”? Saved reports will keep the original case.'}
          </p>
          <div className="actions">
            <button className="btn" onClick={close}>
              Cancel
            </button>
            <button className="btn destructive" onClick={() => remove(dialog.index)}>
              Delete
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
