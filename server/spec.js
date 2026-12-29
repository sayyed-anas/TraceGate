import { z } from 'zod';

const rule = z
  .object({
    type: z.enum(['status', 'latency', 'json', 'contains', 'excludes', 'equals', 'exists']),
    value: z.string().max(500).default(''),
    path: z.string().trim().max(200).default(''),
  })
  .strict()
  .superRefine(({ type, value, path }, ctx) => {
    const issue = (message) => ctx.addIssue({ code: 'custom', message });
    if (type === 'status' && !/^[1-5]\d\d$/.test(value))
      issue('Enter an HTTP status from 100 to 599.');
    if (type === 'latency' && (!/^\d{1,5}$/.test(value) || Number(value) < 1))
      issue('Enter a positive duration in milliseconds.');
    if (['contains', 'equals', 'excludes'].includes(type) && !value.trim())
      issue('Fill in the expected response value.');
    if (type === 'exists' && !path) issue('Enter a JSON path, such as answer or items.0.name.');
    if (path && path.split('.').some((p) => !p)) issue('JSON paths use dot-separated keys.');
  });
export const specSchema = z
  .object({
    connectionId: z.uuid().optional(),
    name: z.string().trim().min(1, 'Give your checkpoint a name.').max(64),
    method: z.enum(['POST', 'GET']),
    mode: z.enum(['local', 'live']),
    url: z.string().trim().min(1, 'Enter an agent URL.').max(1024),
    timeout: z.number().int().min(500).max(60000),
    body: z.string().max(16384),
    checks: z.array(rule).min(1, 'Add at least one check.').max(12),
  })
  .strict()
  .superRefine((spec, ctx) => {
    const issue = (message) => ctx.addIssue({ code: 'custom', message });
    if (spec.method === 'POST') {
      try {
        JSON.parse(spec.body);
      } catch {
        issue('Fix the JSON request body before continuing.');
      }
    }
    if (spec.method === 'GET' && spec.body) issue('A GET request cannot include a body.');
    let url;
    try {
      url = new URL(spec.url);
    } catch {
      return issue('Enter a complete endpoint URL with a protocol.');
    }
    if (
      url.username ||
      url.password ||
      /[?#@\\\s]/.test(spec.url) ||
      url.href.replace(/\/$/, '') !== spec.url.replace(/\/$/, '')
    )
      return issue('Use a canonical URL without credentials, spaces, query strings or fragments.');
    if (
      spec.mode === 'local' &&
      (url.protocol !== 'http:' ||
        !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
        Number(url.port) < 1024)
    )
      issue('For localhost, use an HTTP loopback endpoint with a port of 1024 or higher.');
    if (
      spec.mode === 'live' &&
      (url.protocol !== 'https:' ||
        url.port ||
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
      issue('Use a public HTTPS endpoint on the default port for live checks.');
  });
export const credentials = z
  .object({
    token: z.string().max(4100).default(''),
    auth: z.enum(['none', 'bearer', 'apiKey', 'profile']).default('none'),
    session: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict();
export const runSchema = z
  .object({
    spec: specSchema,
    ...credentials.shape,
  })
  .strict();
export function exampleSpec(port) {
  return {
    name: 'Orbit Transit',
    mode: 'local',
    method: 'POST',
    url: 'http://localhost:' + port + '/chat',
    timeout: 10000,
    body: JSON.stringify({ message: 'When is the next train to Harbor?' }, null, 2),
    checks: [
      { type: 'status', value: '200', path: '' },
      { type: 'latency', value: '2000', path: '' },
      { type: 'contains', path: 'answer', value: '09:15' },
      { type: 'equals', path: 'tool', value: 'lookup_departure' },
    ],
  };
}

export const suiteSchema = z
  .object({
    name: z.string().trim().min(1, 'Name the suite.').max(64),
    mode: z.enum(['local', 'live']),
    url: z.string().trim().max(1024),
    timeout: z.number().int().min(500).max(60000),
    auth: z.enum(['none', 'bearer', 'apiKey', 'profile']),
    connectionId: z.uuid().optional(),
    promptKey: z
      .string()
      .regex(/^[a-zA-Z_][\w-]{0,63}$/)
      .optional(),
    cases: z
      .array(
        z
          .object({
            name: z.string().trim().min(1, 'Name every test case.').max(64),
            body: z.string().max(16384),
            checks: z.array(rule).min(1).max(12),
          })
          .strict(),
      )
      .max(20, 'A suite can hold up to 20 cases.'),
  })
  .strict()
  .superRefine((suite, ctx) => {
    if ((suite.auth === 'profile') !== Boolean(suite.connectionId)) {
      ctx.addIssue({ code: 'custom', message: 'Choose a project connection.' });
    }
    const specs = suite.cases.length
      ? suite.cases
      : [{ name: 'Draft', body: '{}', checks: [{ type: 'status', value: '200' }] }];
    for (const c of specs) {
      const check = specSchema.safeParse(caseSpec(suite, c));
      if (!check.success) {
        ctx.addIssue({ code: 'custom', message: c.name + ' · ' + check.error.issues[0].message });
        return;
      }
    }
  });
export function caseSpec(suite, c) {
  return {
    ...(suite.connectionId ? { connectionId: suite.connectionId } : {}),
    name: c.name,
    method: 'POST',
    url: suite.url,
    mode: suite.mode,
    timeout: suite.timeout,
    body: c.body,
    checks: c.checks,
  };
}
