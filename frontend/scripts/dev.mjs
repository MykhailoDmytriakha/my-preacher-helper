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
 * - Free ports are chosen for the emulator, so a stand or another copy of the repository may run beside this one. One
 *   `npm run dev` per copy: the second refuses, since both would save into the same frontend/.emulator-data.
 * - Ctrl+C stops `next dev`, then saves the data through THIS run's own emulator hub, then stops the emulator. Not
 *   `--export-on-exit`: emulator suites of one project share a hub locator, and the automatic export could save a
 *   stand's data instead of this one (Codex review 2026-12-17; .howto/run-a-demo-on-the-emulator.md). The emulator runs
 *   in its own process group, so the terminal's Ctrl+C reaches only the launcher and `next dev`, never an export
 *   midway.
 */
import { spawn, spawnSync } from 'node:child_process';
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

// ONE WRITER PER COPY (Codex review 2026-12-17, three rounds): two launchers of one checkout would each save over the
// other's data. The lock is created atomically (`wx`); a lock left by a launcher that died is taken over only when its
// pid no longer runs this launcher — a reused pid of another program does not count.
const LOCK = path.join(DATA, 'run.lock');
const isLauncher = pid => {
  try { process.kill(pid, 0); } catch { return false; }
  const command = spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout || '';
  return /^(\S*\/)?node\s.*scripts\/dev\.mjs/.test(command.trim()); // node running this launcher, not a shell that names it
};
function takeLock() {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try { fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); return; } catch (error) { if (error.code !== 'EEXIST') throw error; }
    const holder = Number(fs.readFileSync(LOCK, 'utf8').trim() || 0);
    if (holder && isLauncher(holder)) {
      console.error(`dev: another \`npm run dev\` of this copy is running (pid ${holder}); stop it first — both would save into frontend/.emulator-data`);
      process.exit(1);
    }
    fs.rmSync(LOCK, { force: true }); // left by a launcher that is gone
  }
  console.error('dev: could not take frontend/.emulator-data/run.lock; is another launcher starting right now?');
  process.exit(1);
}
takeLock();
process.on('exit', () => { try { if (fs.readFileSync(LOCK, 'utf8').trim() === String(process.pid)) fs.rmSync(LOCK); } catch { /* gone */ } });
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

const METADATA = 'firebase-export-metadata.json';
const FRESH = `${EXPORT}.new`;
const PREVIOUS = `${EXPORT}.old`;
const complete = dir => fs.existsSync(path.join(dir, METADATA));
// A save cut short: a complete export.new is the newest data (the export finished, the swap did not), so it wins over
// export; with no export at all, export.old is the last good one. Both found by Codex review 2026-12-17.
if (complete(FRESH)) {
  fs.rmSync(PREVIOUS, { recursive: true, force: true });
  if (fs.existsSync(EXPORT)) fs.renameSync(EXPORT, PREVIOUS);
  fs.renameSync(FRESH, EXPORT);
  fs.rmSync(PREVIOUS, { recursive: true, force: true });
  console.log('dev: recovered the newest emulator data from an interrupted save (export.new)');
} else if (!complete(EXPORT) && complete(PREVIOUS)) {
  fs.rmSync(EXPORT, { recursive: true, force: true });
  fs.renameSync(PREVIOUS, EXPORT);
  console.log('dev: recovered the emulator data from export.old');
}
const emulatorArgs = ['emulators:start', '--only', 'firestore', '--project', projectId, '--config', path.join(DATA, 'firebase.json'),
  ...(complete(EXPORT) ? ['--import', EXPORT] : [])];
const emulatorLog = fs.openSync(path.join(DATA, 'emulator.log'), 'w');
// Its own process group: the terminal's Ctrl+C must not reach the emulator while this launcher is saving its data.
const emulator = spawn(bin('firebase'), emulatorArgs, { cwd: DATA, stdio: ['ignore', emulatorLog, emulatorLog], detached: true });

const exited = (child, ms) => new Promise(resolve => {
  if (child.exitCode !== null || child.signalCode !== null) { resolve(true); return; }
  const timer = setTimeout(() => resolve(false), ms);
  child.once('exit', () => { clearTimeout(timer); resolve(true); });
});

/** Save the data through this run's own hub — after checking the hub serves this run's Firestore. True when saved. */
async function saveData() {
  try {
    const running = await (await fetch(`http://${LOCAL}:${hubPort}/emulators`)).json();
    if (running?.firestore?.port !== firestorePort) { console.error('dev: the emulator hub does not serve this run; data not saved'); return false; }
    fs.rmSync(FRESH, { recursive: true, force: true });
    const answer = await fetch(`http://${LOCAL}:${hubPort}/_admin/export`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: FRESH, initiatedBy: 'manual', targets: ['firestore'] }),
      signal: AbortSignal.timeout(120_000), // an export that never answers must not keep the emulator and the lock alive
    });
    if (!answer.ok || !complete(FRESH)) { console.error(`dev: saving the emulator data failed (${answer.status})`); return false; }
    fs.rmSync(PREVIOUS, { recursive: true, force: true });
    if (fs.existsSync(EXPORT)) fs.renameSync(EXPORT, PREVIOUS);
    try {
      fs.renameSync(FRESH, EXPORT);
    } catch (error) {
      // Put the previous data back, so the next start imports it rather than nothing.
      if (!fs.existsSync(EXPORT) && fs.existsSync(PREVIOUS)) fs.renameSync(PREVIOUS, EXPORT);
      throw error;
    }
    fs.rmSync(PREVIOUS, { recursive: true, force: true });
    console.log('dev: emulator data saved to frontend/.emulator-data/export');
    return true;
  } catch (error) {
    console.error(`dev: saving the emulator data failed: ${error instanceof Error ? error.message : error}`);
    return false;
  }
}

const stopEmulator = async () => {
  if (emulator.exitCode !== null || emulator.signalCode !== null) return;
  try { process.kill(-emulator.pid, 'SIGINT'); } catch { /* already gone */ }
  if (!(await exited(emulator, 15_000))) { try { process.kill(-emulator.pid, 'SIGKILL'); } catch { /* already gone */ } }
};

let next = null;
let stopping = false;
async function stop(code, { save = true } = {}) {
  if (stopping) return;
  stopping = true;
  if (next && next.exitCode === null && next.signalCode === null) {
    next.kill('SIGINT');
    if (!(await exited(next, 10_000))) next.kill('SIGKILL');
  }
  // A save that failed ends the run with an error, not a quiet exit 0.
  if (save) {
    const saved = (await answers(firestorePort)) ? await saveData() : (console.error('dev: the emulator no longer answers; this run\'s data was not saved'), false);
    if (!saved && code === 0) code = 1;
  }
  await stopEmulator();
  process.exit(code);
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { void stop(0); });
emulator.once('exit', status => {
  if (stopping) return;
  console.error(`dev: the Firestore emulator stopped (exit ${status}); see frontend/.emulator-data/emulator.log`);
  void stop(1, { save: false });
});

const started = Date.now();
while (!(await answers(firestorePort))) {
  if (emulator.exitCode !== null) process.exit(1);
  if (Date.now() - started > 90_000) {
    console.error('dev: the Firestore emulator did not answer within 90 s; see frontend/.emulator-data/emulator.log');
    void stop(1, { save: false });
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
next.once('exit', status => { void stop(status ?? 0); });
next.once('error', error => { console.error(`dev: next dev did not start: ${error.message}`); void stop(1); });
