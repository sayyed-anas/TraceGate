import { useEffect, useState } from 'react';
export const modes = { local: 'Localhost', live: 'Live URL' };
export const labels = {
  status: 'HTTP status',
  latency: 'Response time',
  json: 'Valid JSON',
  contains: 'Contains',
  excludes: 'Does not contain',
  equals: 'Equals',
  exists: 'Field exists',
};
export const usesPath = (type) => ['contains', 'excludes', 'equals', 'exists'].includes(type);
export const defaults = (type) => ({
  type,
  value: type === 'status' ? '200' : type === 'latency' ? '2000' : '',
  path: '',
});
export function blank(mode) {
  return {
    name: 'Untitled checkpoint',
    mode,
    url: '',
    method: 'POST',
    timeout: 10000,
    body: JSON.stringify({ message: 'Hello!' }, null, 2),
    checks: [defaults('status'), defaults('latency')],
  };
}
// Object insertion order can change during schema validation or storage.
export function same(a, b) {
  if (a === b) return true;
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]))
  );
}
export const time = (iso) =>
  new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
export const pretty = (str) => {
  try {
    return JSON.stringify(JSON.parse(str), null, 2);
  } catch {
    return str;
  }
};
export const valid = (str) => {
  try {
    JSON.parse(str);
    return true;
  } catch {
    return false;
  }
};
export function describe(rule) {
  const { type, value, path } = rule;
  switch (type) {
    case 'status':
      return ['HTTP status', 'is ' + value];
    case 'latency':
      return ['Response time', '≤ ' + value + ' ms'];
    case 'json':
      return ['Response', 'is valid JSON'];
    case 'exists':
      return [path, 'exists'];
    default:
      return [path || 'Response', labels[type].toLowerCase() + ' “' + value + '”'];
  }
}
export function download(run) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(run, null, 2)], { type: 'application/json' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = 'tracegate-' + run.id.slice(0, 8) + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function workspace() {
  let key = localStorage.getItem('tg.workspace');
  if (!key) {
    key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join('');
    localStorage.setItem('tg.workspace', key);
  }
  return key;
}
export async function api(path, method = 'GET', data, onEvent) {
  const res = await fetch('/api/' + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Workspace': workspace(),
      'X-Access-Key': sessionStorage.getItem('tg.key') || '',
    },
    body: JSON.stringify(data),
  });
  if (onEvent && res.ok) {
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = '',
      saved;
    for (;;) {
      const { done, value } = await reader.read();
      pending += value || '';
      const events = pending.split('\n');
      pending = events.pop();
      for (const line of events) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.error) throw new Error(event.error);
        if (event.saved) saved = event.saved;
        onEvent(event);
      }
      if (done) break;
    }
    if (!saved)
      throw new Error(
        'The connection closed before the report was saved. Check reports before retrying.',
      );
    return saved;
  }
  const body = await res.json();
  if (!res.ok)
    throw Object.assign(new Error(body.error || 'Request failed.'), { status: res.status });
  return body;
}
export function useCopy() {
  const [copied, set] = useState(false);
  useEffect(() => {
    if (copied) {
      const timer = setTimeout(() => set(false), 1800);
      return () => clearTimeout(timer);
    }
  }, [copied]);
  return [
    copied,
    async (text) => {
      try {
        await navigator.clipboard.writeText(text);
        set(true);
      } catch {
        window.prompt('Copy this text', text);
      }
    },
  ];
}
