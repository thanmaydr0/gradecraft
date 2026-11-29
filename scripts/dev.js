import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const windows = process.platform === 'win32';
const python = path.join(root, 'venv', windows ? 'Scripts' : 'bin', windows ? 'python.exe' : 'python');
const vite = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');

for (const [name, file] of [['project virtual-environment Python', python], ['Vite', vite]]) {
  if (!existsSync(file)) {
    console.error(`${name} was not found at ${file}. Run the project setup steps in README.md first.`);
    process.exit(1);
  }
}

const children = [];
let stopping = false;

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode === null) child.kill('SIGTERM');
  }
  process.exitCode = code;
}

process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));

function launch(name, command, args) {
  console.log(`[${name}] Starting: ${command} ${args.join(' ')}`);
  const child = spawn(command, args, { cwd: root, stdio: 'inherit', windowsHide: false });
  children.push(child);
  child.once('error', error => {
    console.error(`[${name}] Could not start: ${error.message}`);
    stop(1);
  });
  child.once('exit', (code, signal) => {
    if (!stopping) {
      if (signal) console.error(`[${name}] Stopped (${signal}).`);
      else if (code) console.error(`[${name}] Exited with code ${code}.`);
      stop(code || (signal ? 1 : 0));
    }
  });
}

console.log('GradeCraft development mode starts the API and React frontend together. Press Ctrl+C to stop both.');
launch('api', python, ['-m', 'uvicorn', 'api:app', '--host', '127.0.0.1', '--port', '8000']);
launch('web', process.execPath, [vite, '--host', '127.0.0.1']);
