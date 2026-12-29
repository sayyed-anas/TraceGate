import { ConnectionPicker } from './connections';
import React, { useState } from 'react';
import {
  KeyRound,
  ChevronRight,
  Plus,
  Trash2,
  Database,
  Settings2,
  Laptop,
  Globe2,
  Braces,
  ListChecks,
  Save,
  Play,
  Pencil,
  Bot,
  LoaderCircle,
  SquareCode,
} from 'lucide-react';
import { modes, pretty, labels, usesPath, defaults, valid } from './model';
import { Modal, CopyButton, Checks, Editor, Mode } from './ui';

export function RuleForm({ checks, set, close }) {
  const [draft, change] = useState(checks);
  const update = (i, data) => change(draft.map((r, j) => (i === j ? { ...r, ...data } : r)));
  return (
    <Modal title="Edit checks" close={close} wide>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          set(draft);
          close();
        }}
      >
        <p className="hint">
          All checks must pass. A blank path checks the entire response. Use a path like{' '}
          <code>data.items.0.name</code> for nested JSON.
        </p>
        <div className="ruleList">
          {draft.map((rule, i) => (
            <div key={i} className="rule">
              <label>
                Check
                <select value={rule.type} onChange={(e) => update(i, defaults(e.target.value))}>
                  {Object.entries(labels).map(([k, l]) => (
                    <option value={k} key={k}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              {usesPath(rule.type) && (
                <label>
                  JSON path
                  <input
                    maxLength={200}
                    required={rule.type === 'exists'}
                    placeholder="e.g. answer"
                    value={rule.path}
                    onChange={(e) => update(i, { path: e.target.value })}
                  />
                </label>
              )}
              {!['exists', 'json'].includes(rule.type) && (
                <label>
                  {rule.type === 'latency' ? 'Maximum (ms)' : 'Expected value'}
                  <input
                    required
                    maxLength={500}
                    type={['latency', 'status'].includes(rule.type) ? 'number' : 'text'}
                    min={rule.type === 'status' ? 100 : 1}
                    max={rule.type === 'status' ? 599 : 99999}
                    value={rule.value}
                    onChange={(e) => update(i, { value: e.target.value })}
                  />
                </label>
              )}
              <button
                type="button"
                aria-label={'Remove check ' + (i + 1)}
                className="icon danger"
                disabled={draft.length === 1}
                onClick={() => change(draft.filter((_, j) => j !== i))}
              >
                <Trash2 />
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="link"
          disabled={draft.length >= 12}
          onClick={() => change([...draft, defaults('contains')])}
        >
          <Plus />
          Add check
        </button>
        <div className="actions">
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary">Apply checks</button>
        </div>
      </form>
    </Modal>
  );
}
export function AuthForm({ credentials, set, close, timeout, connection, url }) {
  const [auth, change] = useState(credentials);
  const [ms, setMs] = useState(timeout);
  return (
    <Modal title="Request settings" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          set(auth, Number(ms));
          close();
        }}
      >
        <ConnectionPicker
          connection={connection}
          url={url}
          value={auth.connectionId || auth.auth}
          select={(value) =>
            change(
              ['none', 'bearer', 'apiKey'].includes(value)
                ? { auth: value, token: '' }
                : { auth: 'profile', connectionId: value },
            )
          }
        />
        {['bearer', 'apiKey'].includes(auth.auth) && (
          <label>
            Secret
            <input
              autoComplete="off"
              required
              maxLength={4096}
              type="password"
              value={auth.token}
              placeholder={
                auth.auth === 'bearer' ? 'Token with or without Bearer prefix' : 'Paste the API key'
              }
              onChange={(e) => change({ ...auth, token: e.target.value.trim() })}
            />
          </label>
        )}
        <p className="hint">
          Temporary credentials clear when you change the URL. Connect a saved profile once per
          session. Keep secrets out of test bodies and URLs.
        </p>
        <label>
          Timeout (ms)
          <input
            type="number"
            value={ms}
            required
            min={500}
            max={60000}
            onChange={(e) => setMs(e.target.value)}
          />
        </label>
        <div className="actions">
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary">Apply settings</button>
        </div>
      </form>
    </Modal>
  );
}
export function NameForm({ title, initial = '', submit, close, action = 'Apply' }) {
  const [name, set] = useState(initial);
  return (
    <Modal title={title} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) submit(name.trim());
        }}
      >
        <label>
          Checkpoint name
          <input
            autoFocus
            required
            maxLength={64}
            value={name}
            placeholder="e.g. Support agent"
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <div className="actions">
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button disabled={!name.trim()} className="btn primary">
            {action}
          </button>
        </div>
      </form>
    </Modal>
  );
}
export function Endpoint({ spec, edit, config, busy, save, run, show, dirty, id }) {
  return (
    <section className="card endpoint">
      <div className="between row endpointTop">
        <div className="row identity">
          <span className="agentIcon">
            <Bot />
          </span>
          <button className="rename" onClick={() => show('name')} title="Rename checkpoint">
            {spec.name}
            <Pencil />
          </button>
          {config.sample?.url === spec.url && <span className="pill example">Example</span>}
          {dirty && <span className="dirty" title="Unsaved changes" />}
        </div>
        <div className="segment">
          {Object.keys(modes).map((m) => (
            <button
              key={m}
              aria-pressed={spec.mode === m}
              onClick={() => {
                if (m !== spec.mode) edit({ mode: m, url: '' });
              }}
            >
              <Mode mode={m} />
            </button>
          ))}
        </div>
      </div>
      <div className="target">
        <div className="urlField">
          <select
            aria-label="HTTP method"
            value={spec.method}
            onChange={(e) => edit({ method: e.target.value })}
          >
            <option>POST</option>
            <option>GET</option>
          </select>
          <input
            type="url"
            spellCheck={false}
            value={spec.url}
            maxLength={1024}
            onChange={(e) => edit({ url: e.target.value })}
            aria-label="Agent endpoint"
            placeholder={
              spec.mode === 'local'
                ? 'http://localhost:8000/chat'
                : 'https://your-agent.example.com/chat'
            }
          />
        </div>
        <button
          className="btn save"
          onClick={save}
          disabled={busy}
          title={id ? 'Update saved checkpoint' : 'Save checkpoint'}
        >
          <Save />
          Save
        </button>
        <button
          className="btn primary run"
          onClick={run}
          disabled={busy || (spec.mode === 'local' && !config.allowLocal)}
          title="Run test (Ctrl or ⌘ + Enter)"
        >
          {busy ? <LoaderCircle className="spin" /> : <Play fill="currentColor" />}
          {busy ? 'Running…' : 'Run test'}
        </button>
      </div>
      {spec.mode === 'local' && !config.allowLocal && (
        <p className="hint">
          Start TraceGate with <code>npm run dev</code> on the machine running the agent. Hosted
          servers cannot reach your localhost.
        </p>
      )}
      {spec.mode === 'live' && (
        <p className="hint">
          Send a real request to an HTTPS endpoint you control.{' '}
          {config.hosts.length
            ? 'Allowed hosts: ' + config.hosts.join(', ')
            : 'Use the complete API path, without query parameters.'}
        </p>
      )}
    </section>
  );
}
export function Request({ spec, edit, show, auth, results }) {
  return (
    <section className="card panel">
      <div className="panelHead">
        <h2>
          <SquareCode />
          Request
        </h2>
        <button
          className="link neutral"
          title="Authentication and timeout"
          onClick={() => show('auth')}
        >
          <KeyRound />
          {auth === 'none'
            ? 'No auth'
            : auth === 'profile'
              ? 'Connection'
              : auth === 'bearer'
                ? 'Bearer token'
                : 'X-API-Key'}
          <Settings2 />
        </button>
      </div>
      <div className="bodySection">
        <div className="between row slim">
          <b>JSON body</b>
          {spec.method === 'POST' && (
            <div className="row">
              <button
                className="link neutral"
                disabled={!valid(spec.body)}
                onClick={() => edit({ body: pretty(spec.body) })}
              >
                <Braces />
                Format
              </button>
              <CopyButton label="Copy request" text={spec.body} />
            </div>
          )}
        </div>
        {spec.method === 'POST' ? (
          <Editor text={spec.body} change={(body) => edit({ body })} />
        ) : (
          <div className="noBody">GET requests have no body.</div>
        )}
      </div>
      <div className="checkSection">
        <div className="row between">
          <h3>
            Checks <span className="count">{spec.checks.length}</span>
          </h3>
          <button className="link" onClick={() => show('checks')}>
            <Settings2 />
            Edit checks
          </button>
        </div>
        <Checks checks={spec.checks} results={results} />
      </div>
    </section>
  );
}
export function Guide({ config, close, load }) {
  return (
    <Modal title="Quick guide" close={close}>
      <article className="guide">
        {config.sample && (
          <>
            <h3>
              <Bot />
              Try Orbit Transit
            </h3>
            <p>
              Ask for the next train to Harbor, Airport or University. The bundled Python agent
              reads a fictional timetable. Change Harbor to Airport and run again to see the time
              check fail.
            </p>
            <button className="link" onClick={load}>
              Load example <ChevronRight />
            </button>
          </>
        )}
        <h3>
          <Laptop />
          Localhost
        </h3>
        <p>
          Run TraceGate on the same computer as your agent. Choose <b>Localhost</b> and enter the
          full route, such as <code>http://localhost:8000/chat</code>. For an IPv6 listener, use{' '}
          <code>http://[::1]:8000/chat</code>.
        </p>
        <h3>
          <Globe2 />
          Live URL
        </h3>
        <p>
          Choose <b>Live URL</b> and paste your public HTTPS endpoint. Use <b>No auth</b> to
          configure a bearer token, an API key or the request timeout. Only test agents you control.
          Each run sends a real HTTP request.
        </p>
        <h3>
          <ListChecks />
          Verify the answer
        </h3>
        <p>
          Match your agent’s expected JSON body and choose <b>Edit checks</b>. Contains and Does not
          contain ignore case. Equals matches exact text. Select a returned check to see its actual
          value. Run with Ctrl / ⌘ + Enter.
        </p>
        <h3>
          <ListChecks />
          Test suites
        </h3>
        <p>
          Use a starter suite or create your own. Each case has a JSON request and independent
          checks. Run all sends requests sequentially. Past reports keep snapshots even after
          editing a case. Use a test account for agents that change data.
        </p>
        <p>
          Use Connections to configure the exact API endpoint and authentication method. For JSON
          login, enter your account field names and the response path of the token. For a finite
          NDJSON or SSE stream, inspect the combined answer and the Raw tab.
        </p>
        <h3>
          <Database />
          {config.database}
        </h3>
        <p>
          Save stores your configuration. The latest 100 runs keep their request and response,
          including unsaved changes. Keep sensitive data out of requests and responses. Your
          workspace key lives in this browser at this address. Clearing site data removes your
          access.
        </p>
      </article>
    </Modal>
  );
}
