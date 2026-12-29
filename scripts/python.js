import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

let selected;
export function python(args, options = {}) {
  if (!selected) {
    const choices = process.env.PYTHON
      ? [[process.env.PYTHON]]
      : process.platform === 'win32'
        ? [['py', '-3'], ['python'], ['python3']]
        : [['python3'], ['python']];
    selected = choices.find(
      ([exe, ...prefix]) =>
        spawnSync(exe, [...prefix, '-c', 'import sys; sys.exit(sys.version_info < (3, 11))'], {
          stdio: 'ignore',
        }).status === 0,
    );
    if (!selected)
      throw new Error('Install Python 3.11+ or set PYTHON in .env to the executable path.');
  }
  const [exe, ...prefix] = selected;
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8' };
  delete env.DATABASE_URL;
  delete env.ACCESS_KEY;
  return spawn(exe, [...prefix, ...args], { env, windowsHide: true, ...options });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.loadEnvFile();
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  python(process.argv.slice(2), { stdio: 'inherit' }).on('exit', (code) => {
    process.exitCode = code ?? 1;
  });
}
