import React, { useRef, useEffect, useState } from 'react';
import {
  Check,
  X,
  Copy,
  CircleCheck,
  CircleAlert,
  CircleX,
  Laptop,
  Globe2,
  ArrowUpRight,
  Download,
  ChevronRight,
  History,
  CheckCheck,
  Activity,
  Radio,
  LoaderCircle,
} from 'lucide-react';
import { valid, pretty, time, describe, modes, useCopy, download } from './model';

export function Modal({ title, children, close, wide = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      onCancel={(e) => {
        e.stopPropagation();
        e.preventDefault();
        close();
      }}
      aria-label={title}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <section>
        <div className="modalTitle">
          <h2>{title}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </section>
    </dialog>
  );
}
export function Badge({ outcome }) {
  const Icon = { passed: CircleCheck, failed: CircleX, error: CircleAlert, skipped: History }[
    outcome
  ];
  return (
    <span className={'badge ' + outcome}>
      <Icon />
      {outcome === 'passed'
        ? 'Passed'
        : outcome === 'failed'
          ? 'Failed'
          : outcome === 'skipped'
            ? 'Skipped'
            : 'Error'}
    </span>
  );
}
export function Mode({ mode }) {
  return (
    <span className="mode">
      {mode === 'local' ? <Laptop /> : <Globe2 />}
      {modes[mode]}
    </span>
  );
}
export function CopyButton({ text, label = 'Copy JSON' }) {
  const [copied, copy] = useCopy();
  return (
    <button
      className="icon"
      aria-label={copied ? 'Copied' : label}
      title={copied ? 'Copied' : label}
      onClick={() => copy(text)}
    >
      {copied ? <Check /> : <Copy />}
    </button>
  );
}

function colored(line) {
  const regex =
    /("(?:\\.|[^"\\])*"\s*:|"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?)/g;
  return line.split(regex).map((s, i) =>
    i % 2 === 0 ? (
      s
    ) : (
      <span key={i} className={s.endsWith(':') ? 'prop' : s.startsWith('"') ? 'string' : 'number'}>
        {s}
      </span>
    ),
  );
}
export function JsonView({ text }) {
  const snippet = text.slice(0, 12000);
  return (
    <div className="jsonView" tabIndex={0}>
      {text ? (
        snippet.split('\n').map((line, i) => (
          <div className="codeLine" key={i}>
            <i>{i + 1}</i>
            <code>{colored(line)}</code>
          </div>
        ))
      ) : (
        <span className="muted">Empty response body</span>
      )}
      {text.length > snippet.length && (
        <p className="hint">Preview shortened. Export this run for the full response.</p>
      )}
    </div>
  );
}
export function Editor({ text, change }) {
  const input = useRef(),
    pre = useRef();
  const lines = text.split('\n');
  const bad = !valid(text);
  const sync = () => {
    pre.current.scrollTop = input.current.scrollTop;
    pre.current.scrollLeft = input.current.scrollLeft;
  };
  useEffect(sync, [text]);
  return (
    <div className={'editor' + (bad ? ' invalid' : '')}>
      <pre ref={pre} aria-hidden="true">
        {lines.map((line, i) => (
          <React.Fragment key={i}>
            {colored(line)}
            {'\n'}
          </React.Fragment>
        ))}
      </pre>
      <textarea
        spellCheck={false}
        ref={input}
        wrap="soft"
        aria-label="JSON request body"
        value={text}
        onScroll={sync}
        onChange={(e) => change(e.target.value)}
      />
      {bad && <span className="badJson">Invalid JSON</span>}
    </div>
  );
}
export function Checks({ checks, results }) {
  const [open, set] = useState({});
  useEffect(() => set({}), [checks, results]);
  return (
    <div className="assertions">
      {checks.map((c, i) => {
        const [name, desc] = describe(c),
          result = results?.[i];
        const expanded = open[i] ?? Boolean(result && !result.ok);
        const Icon = result ? (result.ok ? CircleCheck : CircleX) : CheckCheck;
        return (
          <React.Fragment key={i}>
            <button
              disabled={!result}
              className={'assertion ' + (result ? (result.ok ? 'ok' : 'fail') : '')}
              onClick={() => set({ ...open, [i]: !expanded })}
              aria-expanded={expanded}
            >
              <Icon />
              <span title={name}>{name}</span>
              <span title={desc}>{desc}</span>
              {result && <ChevronRight className={expanded ? 'down' : ''} />}
            </button>
            {result && expanded && (
              <div className="actual">
                <b>Actual</b> {result.actual || '(empty)'}
              </div>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}
const phases = ['#6756eb', '#33b8bb', '#7666f0', '#f4ae52'];
export function Trace({ result }) {
  const { timeline, elapsed } = result;
  const steps = timeline.map(({ name, endMs }, i) => {
    const start = timeline[i - 1]?.endMs || 0;
    return { name, start, duration: endMs - start };
  });
  return (
    <div className="trace">
      <div className="row between">
        <b>Request timeline</b>
        <code>{elapsed} ms</code>
      </div>
      <div className="track">
        {steps.map((s, i) => (
          <div key={s.name} style={{ background: phases[i], flexGrow: s.duration }} />
        ))}
      </div>
      {steps.map((s, i) => (
        <div className="phase" key={s.name}>
          <span style={{ background: phases[i] }} />
          {s.name}
          <code>{s.duration.toFixed(2)} ms</code>
        </div>
      ))}
      <p className="hint">
        Times include the network round trip. The agent's internal steps appear only if it returns
        them.
      </p>
    </div>
  );
}

export function Results({ run, running = false, stale = false }) {
  const [tab, setTab] = useState('Response');
  const r = run?.result;
  useEffect(() => {
    setTab(r?.outcome === 'failed' ? 'Checks' : 'Response');
  }, [run?.id]);
  const passed = r?.checks.filter((c) => c.ok).length;
  const prettyText = pretty(r?.text || '');
  return (
    <section className="card results panel" aria-live="polite">
      <div className="panelHead">
        <h2>
          <Activity />
          Results
        </h2>
        <div className="row">
          {running ? (
            <span className="muted">Running…</span>
          ) : stale ? (
            <span className="pill warn">Previous run</span>
          ) : (
            r && <Badge outcome={r.outcome} />
          )}
          {r && !running && (
            <button
              className="icon"
              aria-label="Export this run"
              title="Export run as JSON"
              onClick={() => download(run)}
            >
              <Download />
            </button>
          )}
        </div>
      </div>
      {running || !r ? (
        <div className="waiting">
          {running ? <LoaderCircle className="spin" /> : <Radio />}
          <b>{running ? 'Waiting for the agent…' : 'Ready for a test'}</b>
          <span>
            {running
              ? 'Checking the response against your rules.'
              : 'Run a test to see the response and checks.'}
          </span>
        </div>
      ) : (
        <>
          <div className="metrics">
            <div>
              <span>Status</span>
              <b className={r.status >= 200 && r.status < 300 ? 'green' : ''}>
                {r.status ?? '—'}
                {r.status === 200 ? ' OK' : ''}
              </b>
            </div>
            <div>
              <span>Duration</span>
              <b>
                {r.elapsed} <small>ms</small>
              </b>
            </div>
            <div>
              <span>Checks passed</span>
              <b>
                {passed}
                <small> / {run.spec.checks.length}</small>
              </b>
            </div>
          </div>
          <div className="tabs">
            {['Response', 'Checks', 'Trace', ...(r.raw ? ['Raw'] : [])].map((t) => (
              <button
                key={t}
                className={t === tab ? 'tab active' : 'tab'}
                onClick={() => setTab(t)}
              >
                {t}
              </button>
            ))}
          </div>
          {tab === 'Raw' && (
            <div className="response">
              <div className="row between slim">
                {r.stream} <CopyButton text={r.raw} label="Copy raw events" />
              </div>
              <JsonView text={r.raw} />
            </div>
          )}
          {[401, 403].includes(r.status) && (
            <div className="errorBox">
              <CircleAlert />
              {r.status === 401
                ? 'Sign-in required or expired. Check the agent credentials.'
                : 'Access denied. Check the permissions for this endpoint.'}
            </div>
          )}
          {r.error && (
            <div className="errorBox">
              <CircleAlert />
              {r.error}
            </div>
          )}
          {tab === 'Response' && !r.error && (
            <div className="response">
              <div className="row between slim">
                <span>
                  {r.stream ? r.stream + ' → JSON' : valid(r.text) ? 'JSON' : 'Text'} · {r.bytes} B
                </span>
                <CopyButton text={prettyText} label="Copy response" />
              </div>
              <JsonView text={prettyText} />
            </div>
          )}
          {tab === 'Checks' && r.checks.length > 0 && (
            <div className="resultChecks">
              <Checks checks={r.checks} results={r.checks} />
              <p className="hint">Select a check to inspect the returned value.</p>
            </div>
          )}
          {tab === 'Trace' && <Trace result={r} />}
        </>
      )}
    </section>
  );
}
export function RunTable({ runs, open, all }) {
  return (
    <section className="card runTable">
      {all && (
        <div className="panelHead">
          <h2>
            <History />
            Recent runs
          </h2>
          <button className="link" onClick={all}>
            View history <ArrowUpRight />
          </button>
        </div>
      )}
      {!runs.length ? (
        <p className="empty">No runs to show.</p>
      ) : (
        <div className="tableWrap">
          <table>
            <thead>
              <tr>
                {['Checkpoint', 'Target', 'Result', 'Checks', 'Duration', 'Time', ''].map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.id} onClick={() => open(run.id)}>
                  <td>
                    <button
                      className="nameButton"
                      onClick={(e) => {
                        e.stopPropagation();
                        open(run.id);
                      }}
                    >
                      {run.name}
                    </button>
                  </td>
                  <td>
                    <Mode mode={run.mode} />
                  </td>
                  <td>
                    <Badge outcome={run.outcome} />
                  </td>
                  <td>
                    {run.passed} / {run.total}
                  </td>
                  <td>{run.elapsed} ms</td>
                  <td>{time(run.createdAt)}</td>
                  <td>
                    <ChevronRight />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
