import { python } from '../scripts/python.js';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
const file = (name) => fileURLToPath(new URL('../python/' + name + '.py', import.meta.url));
export async function startExample() {
  const child = python([file('example')], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const [line] = await Promise.race([
      once(child.stdout, 'data'),
      once(child, 'exit').then(() => {
        throw new Error(
          'Example agent unavailable. Change EXAMPLE_PORT or set START_EXAMPLE=false.',
        );
      }),
    ]);
    console.log(String(line).trim());
    return child;
  } catch (e) {
    child.kill();
    throw e;
  }
}

let active = 0;
export async function execute(job) {
  if (active >= 6)
    throw Object.assign(new Error('All runners are busy. Retry shortly.'), { status: 429 });
  active++;
  try {
    return await new Promise((resolve, reject) => {
      const child = python([file('runner')], { stdio: ['pipe', 'pipe', 'ignore'] });
      let stdout = '',
        timedOut = false;
      const limit = setTimeout(() => {
        timedOut = true;
        child.kill();
      }, job.spec.timeout + 1700);
      child.on('error', reject);
      child.stdin.on('error', () => {});
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (data) => {
        stdout += data;
        if (stdout.length > 2_000_000) child.kill();
      });
      child.on('close', (code) => {
        clearTimeout(limit);
        if (timedOut)
          return resolve({
            outcome: 'error',
            error: 'Runner exceeded its total deadline.',
            elapsed: job.spec.timeout + 1700,
            checks: [],
            timeline: [],
          });
        if (code === 0) {
          try {
            return resolve(JSON.parse(stdout));
          } catch {}
        }
        reject(new Error('Runner stopped unexpectedly.'));
      });
      child.stdin.end(JSON.stringify(job));
    });
  } finally {
    active--;
  }
}
