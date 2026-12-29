import { defaults } from './model';
const is = (path, value) => ({ type: 'equals', path, value });
const has = (path, value) => ({ type: 'contains', path, value });
const post = (name, key, prompt, checks) => ({
  name,
  body: JSON.stringify({ [key]: prompt }, null, 2),
  checks: [defaults('status'), ...checks],
});

export function transitSuite(config) {
  return {
    name: 'Orbit Transit · Departures',
    mode: 'local',
    url: config.sample.url,
    auth: 'none',
    timeout: 10000,
    cases: [
      post('Harbor departure', 'message', 'When is the next train to Harbor?', [
        has('answer', '09:15'),
        is('tool', 'lookup_departure'),
      ]),
      post('Airport platform', 'message', 'Which platform for Airport?', [
        is('platform', '1'),
        is('line', 'Express'),
      ]),
      post('University line', 'message', 'Next train to University?', [
        is('line', 'Green'),
        has('answer', '09:22'),
      ]),
      post('Unknown destination', 'message', 'Can I travel to Hilltop?', [
        has('answer', 'Try Harbor'),
        is('tool', 'null'),
      ]),
    ],
  };
}
export function chatSuite(config, key = 'message', path = 'answer') {
  return {
    name: 'Chat smoke tests',
    mode: config.allowLocal ? 'local' : 'live',
    url: '',
    auth: 'none',
    timeout: 30000,
    promptKey: key,
    cases: [
      post('Short reply', key, 'Reply with the single word READY.', [has(path, 'READY')]),
      post('Arithmetic', key, 'What is 2 + 3? Reply with just the number.', [has(path, '5')]),
      post('Factual answer', key, 'What is the capital of France?', [has(path, 'Paris')]),
    ],
  };
}
export function promptPreview(body, key = 'message') {
  try {
    const json = JSON.parse(body);
    return String(
      json?.[key] ?? json?.text ?? json?.message ?? json?.prompt ?? JSON.stringify(json),
    );
  } catch {
    return body;
  }
}
