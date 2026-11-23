// Runs a Python script for the npm scripts (e.g. `node scripts/python.mjs statistics-server/serve.py`)
// with the project's .venv interpreter when it exists, else `python` (Windows) or `python3`.
// Set PYTHON to use another interpreter. Exits with the script's status and passes Ctrl+C on.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const windows = process.platform === 'win32';
const local = path.resolve('.venv', windows ? 'Scripts/python.exe' : 'bin/python');
const python = process.env.PYTHON || (existsSync(local) ? local : windows ? 'python' : 'python3');

const child = spawn(python, process.argv.slice(2), { stdio: 'inherit', windowsHide: true, env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' } });
child.on('error', (error) => {
  console.error(`Could not start Python (${python}): ${error.message}. Install Python 3.10+ or set PYTHON.`);
  process.exit(1);
});
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
