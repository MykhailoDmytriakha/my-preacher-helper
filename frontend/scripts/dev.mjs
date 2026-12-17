#!/usr/bin/env node
/**
 * `npm run dev`: the local Firestore emulator first, then `next dev` pointed at it (the owner, 2026-12-17; the rule
 * and its reasons — scripts/devDatabase.cjs, BUG-20261019-dev-servers-share-prod-db).
 *
 * - The app opens at http://localhost:3100, not :3000. The browser keeps its local copies of the data per address,
 *   and :3000 holds copies of the production database from before; a separate address keeps the two worlds apart.
 *   `npm run dev:prod-db` stays on :3000. Pass `-p <port>` to choose another address.
 * - The emulator keeps its data between runs in frontend/.emulator-data (ignored by git): it starts empty once, and
 *   from then on holds what was written here. Sign-in stays real: the dev test account signs in as before.
 * - Free ports are chosen for the emulator, so a stand or another copy of the repository may run beside this one.
 * - Ctrl+C stops `next dev`, then the emulator, which saves its data on the way out.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(FRONTEND, '.emulator-data');
const LOCAL = '127.0.0.1';
const EXPORT = path.join(DATA, 'export');
const require = createRequire(import.meta.url);
const bin = name => path.join(FRONTEND, 'node_modules', '.bin', name);

function free(port) {
  return new Promise(resolve => {
    const probe = net.createServer().once('error', () => resolve(false)).once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, LOCAL);
  });
}
async function firstFree(from, avoid = []) {
  for (let port = from; port < from + 50; port += 1) if (!avoid.includes(port) && await free(port)) return port;
  throw new Error(`no free port from ${from}`);
}
async function answers(port) {
  try { return (await fetch(`http://${LOCAL}:${port}/`)).ok; } catch { return false; }
}

const { loadEnvConfig } = require('@next/env');
const { combinedEnv } = loadEnvConfig(FRONTEND, true, { info() {}, error: console.error });
const projectId = combinedEnv.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
if (!projectId) { console.error('dev: NEXT_PUBLIC_FIREBASE_PROJECT_ID is not set in frontend/.env.local'); process.exit(1); }

const firestorePort = process.env.FIRESTORE_EMULATOR_PORT ? Number(process.env.FIRESTORE_EMULATOR_PORT) : await firstFree(8080);
const hubPort = await firstFree(4400, [firestorePort]);
const loggingPort = await firstFree(4500, [firestorePort, hubPort]);
const websocketPort = await firstFree(9150, [firestorePort, hubPort, loggingPort]);

// The emulator reads rules only from inside its own folder: a fresh copy at every start keeps them current.
fs.mkdirSync(DATA, { recursive: true });
const RULES = 'firestore.rules';
fs.copyFileSync(path.join(FRONTEND, RULES), path.join(DATA, RULES));
fs.writeFileSync(path.join(DATA, 'firebase.json'), JSON.stringify({
  firestore: { rules: RULES },
  emulators: {
    firestore: { host: LOCAL, port: firestorePort, websocketPort },
    hub: { host: LOCAL, port: hubPort },
    logging: { host: LOCAL, port: loggingPort },
    ui: { enabled: false },
    singleProjectMode: true,
  },
}, null, 2));

const emulatorArgs = ['emulators:start', '--only', 'firestore', '--project', projectId, '--config', path.join(DATA, 'firebase.json'),
  '--export-on-exit', EXPORT, ...(fs.existsSync(path.join(EXPORT, 'firebase-export-metadata.json')) ? ['--import', EXPORT] : [])];
const emulatorLog = fs.openSync(path.join(DATA, 'emulator.log'), 'w');
const emulator = spawn(bin('firebase'), emulatorArgs, { cwd: DATA, stdio: ['ignore', emulatorLog, emulatorLog] });

let next = null;
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  const end = () => { if (emulator.exitCode === null) emulator.kill('SIGINT'); };
  if (next && next.exitCode === null) { next.once('exit', end); next.kill('SIGINT'); } else end();
  const timer = setTimeout(() => { if (emulator.exitCode === null) emulator.kill('SIGKILL'); process.exit(code); }, 20_000);
  emulator.once('exit', () => { clearTimeout(timer); process.exit(code); });
  if (emulator.exitCode !== null) { clearTimeout(timer); process.exit(code); }
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stop(0));
emulator.once('exit', status => {
  if (stopping) return;
  console.error(`dev: the Firestore emulator stopped (exit ${status}); see frontend/.emulator-data/emulator.log`);
  stop(1);
});

const started = Date.now();
while (!(await answers(firestorePort))) {
  if (emulator.exitCode !== null) process.exit(1);
  if (Date.now() - started > 90_000) {
    console.error('dev: the Firestore emulator did not answer within 90 s; see frontend/.emulator-data/emulator.log');
    stop(1);
    await new Promise(() => {});
  }
  await new Promise(resolve => setTimeout(resolve, 500));
}

const args = process.argv.slice(2);
const hasPort = args.some(arg => arg === '-p' || arg === '--port' || arg.startsWith('--port='));
console.log(`dev: Firestore on the local emulator ${LOCAL}:${firestorePort} (data in frontend/.emulator-data); `
  + 'the production database is not touched. Sign-in, AI and audio keys stay real.');
next = spawn(bin('next'), ['dev', ...(hasPort ? [] : ['-p', '3100']), ...args], {
  cwd: FRONTEND,
  stdio: 'inherit',
  env: {
    ...process.env,
    FIRESTORE_EMULATOR_HOST: `${LOCAL}:${firestorePort}`,
    NEXT_PUBLIC_FIRESTORE_EMULATOR: 'true',
    NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT: String(firestorePort),
  },
});
next.once('exit', status => stop(status ?? 0));
