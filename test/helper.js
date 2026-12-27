'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** Starts the real server on its own port with an empty database. */
async function start(port, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exp127-'));
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], {
    cwd: dir, // no .env here, so a developer's own settings never leak in
    env: { ...process.env, PORT: String(port), DB_PATH: path.join(dir, 'test.db'), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stderr.on('data', (d) => { output += d; });
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => { output += d; if (output.includes('listening')) resolve(); });
    child.on('exit', () => reject(new Error(output)));
  });

  return {
    get: (url, headers = {}) => fetch(`http://127.0.0.1:${port}${url}`, { redirect: 'manual', headers }),
    post: (url, body) => fetch(`http://127.0.0.1:${port}${url}`, { method: 'POST', redirect: 'manual', body: new URLSearchParams(body) }),
    output: () => output,
    stop: () => new Promise((resolve) => {
      child.removeAllListeners('exit');
      child.on('exit', () => { fs.rmSync(dir, { recursive: true, force: true }); resolve(); });
      child.kill();
    }),
  };
}

module.exports = { start };
