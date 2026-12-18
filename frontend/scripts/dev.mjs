#!/usr/bin/env node
/**
 * `npm run dev`: the local Firestore emulator first, then `next dev` pointed at it (the owner, 2026-12-17; the rule
 * and its reasons — scripts/devDatabase.cjs, BUG-20261019-dev-servers-share-prod-db).
 *
 * - The app opens at http://localhost:3100, not :3000. The browser keeps its local copies of the data per address,
 *   and :3000 holds copies of the production database from before; a separate address keeps the two worlds apart.
 *   `npm run dev:prod-db` stays on :3000. Pass `-p <port>` to choose another address.
 * - The emulator keeps its data between runs in frontend/.emulator-data/export (ignored by git): it starts empty once,
 *   and from then on holds what was written here. Sign-in stays real: the dev test account signs in as before.
 * - Saving is Firebase's own `--export-on-exit` (it writes to a temporary folder and swaps it in). The emulator gets a
 *   private TMPDIR, so the hub locator Firebase keeps per project there is this run's alone: the export can never
 *   reach a stand's emulator of the same project (Codex review 2026-12-17, four rounds — the hand-made save that
 *   replaced it kept growing edge cases, so it went).
 * - The emulator runs in its own process group: the terminal's Ctrl+C reaches only this launcher and `next dev`; the
 *   launcher then asks the emulator to stop exactly once and waits while it saves. A second Ctrl+C stops it at once,
 *   without saving.
 * - Free ports are chosen for the emulator, so a stand or another copy of the repository may run beside this one.
 *   One `npm run dev` per copy: the second refuses, since both would save into the same folder.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(FRONTEND, '.emulator-data');
const EXPORT = path.join(DATA, 'export');
const PRIVATE_TMP = path.join(DATA, 'tmp');
const LOCAL = '127.0.0.1';
const require = createRequire(import.meta.url);
const bin = name => path.join(FRONTEND, 'node_modules', '.bin', name);

function freeOn(port, host) {
  return new Promise(resolve => {
    const probe = net.createServer()
      // A machine without IPv6 has no such address to take: that is no one else's port.
      .once('error', error => resolve(error.code === 'EAFNOSUPPORT' || error.code === 'EADDRNOTAVAIL'))
      .once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, host);
  });
}
// A port is free only when it is free on both stacks: another program can hold it on IPv6 alone (`*:8080`, Safari's WebDriver
// service, 17.12), which the IPv4 probe does not see, while the emulator refuses it.
const free = async port => await freeOn(port, LOCAL) && await freeOn(port, '::');
async function firstFree(from, avoid = []) {
  for (let port = from; port < from + 50; port += 1) if (!avoid.includes(port) && await free(port)) return port;
  throw new Error(`no free port from ${from}`);
}
async function answers(port) {
  try { return (await fetch(`http://${LOCAL}:${port}/`)).ok; } catch { return false; }
}

fs.mkdirSync(PRIVATE_TMP, { recursive: true });

// ONE LAUNCHER PER COPY. The lock is created with its content in one step (a hard link of a finished file), so nobody
// ever reads it half-written. A lock is taken over only when its pid is no longer a launcher of THIS copy (a node
// process running scripts/dev.mjs with this folder as its working directory); the takeover renames it away first, so
// of two launchers seeing the same stale lock only one wins.
const LOCK = path.join(DATA, 'run.lock');
function launcherOfThisCopy(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); } catch { return false; }
  const command = (spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout || '').trim();
  if (!/^(\S*\/)?node\s.*scripts\/dev\.mjs/.test(command)) return false;
  const cwd = (spawnSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8' }).stdout || '')
    .split('\n').find(line => line.startsWith('n'))?.slice(1);
  return cwd === FRONTEND;
}
const lockHolder = file => { try { return Number(fs.readFileSync(file, 'utf8').trim()) || 0; } catch { return 0; } };
const refusal = holder =>
  `dev: another \`npm run dev\` of this copy is running (pid ${holder}); stop it first — both would save into frontend/.emulator-data`;
/** The lock, or why not: a holder pid (a launcher of this copy runs) or 0 (could not take it). */
function takeLock() {
  const mine = `${LOCK}.${process.pid}`;
  fs.writeFileSync(mine, String(process.pid));
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try { fs.linkSync(mine, LOCK); return { taken: true }; } catch (error) { if (error.code !== 'EEXIST') throw error; }
      const holder = lockHolder(LOCK);
      if (launcherOfThisCopy(holder)) return { taken: false, holder };
      const stale = `${LOCK}.stale.${process.pid}`;
      try { fs.renameSync(LOCK, stale); } catch { continue; } // someone else moved it first: look again
      const moved = lockHolder(stale);
      if (moved !== holder && launcherOfThisCopy(moved)) {
        // A live launcher's lock replaced the stale one just before the rename: put it back and give way.
        try { fs.linkSync(stale, LOCK); } catch { /* it took a new one */ }
        fs.rmSync(stale, { force: true });
        return { taken: false, holder: moved };
      }
      fs.rmSync(stale, { force: true });
    }
    return { taken: false, holder: 0 };
  } finally {
    fs.rmSync(mine, { force: true });
  }
}
const lock = takeLock();
if (!lock.taken) {
  console.error(lock.holder ? refusal(lock.holder)
    : 'dev: could not take frontend/.emulator-data/run.lock; is another launcher starting right now?');
  process.exit(1);
}
process.on('exit', () => { if (lockHolder(LOCK) === process.pid) fs.rmSync(LOCK, { force: true }); });
// Holding the lock, no emulator of this copy runs. Firebase exports into firebase-export-<time> next to its target and
// swaps it in by deleting the old export first: a stop cut inside that swap leaves the only complete data in the
// temporary folder, so it is taken back, never deleted (Codex review 2026-12-17, round 5). The private hub locator of a
// run that died is cleared too: a stale one could route this run's export to whatever answers on its old port.
const METADATA = 'firebase-export-metadata.json';
const complete = dir => fs.existsSync(path.join(dir, METADATA));
const leftovers = fs.readdirSync(DATA).filter(entry => entry.startsWith('firebase-export-')).map(entry => path.join(DATA, entry));
const newestComplete = leftovers.filter(complete).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
// A complete temporary export is always newer than export (it is made only after the last good one): take it even when
// export still has its metadata but lost its payload mid-swap (Codex review round 6).
if (newestComplete) {
  fs.rmSync(EXPORT, { recursive: true, force: true });
  fs.renameSync(newestComplete, EXPORT);
  console.log('dev: recovered the emulator data from an interrupted save');
}
for (const leftover of leftovers) fs.rmSync(leftover, { recursive: true, force: true });
for (const entry of fs.readdirSync(PRIVATE_TMP)) if (entry.startsWith('hub-')) fs.rmSync(path.join(PRIVATE_TMP, entry), { force: true });

const { loadEnvConfig } = require('@next/env');
const { combinedEnv } = loadEnvConfig(FRONTEND, true, { info() {}, error: console.error });
const projectId = combinedEnv.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
if (!projectId) { console.error('dev: NEXT_PUBLIC_FIREBASE_PROJECT_ID is not set in frontend/.env.local'); process.exit(1); }

const firestorePort = process.env.FIRESTORE_EMULATOR_PORT ? Number(process.env.FIRESTORE_EMULATOR_PORT) : await firstFree(8080);
const hubPort = await firstFree(4400, [firestorePort]);
const loggingPort = await firstFree(4500, [firestorePort, hubPort]);
const websocketPort = await firstFree(9150, [firestorePort, hubPort, loggingPort]);

// The emulator reads rules only from inside its own folder: a fresh copy at every start keeps them current.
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
  '--export-on-exit', EXPORT, ...(complete(EXPORT) ? ['--import', EXPORT] : [])];
const emulatorLog = fs.openSync(path.join(DATA, 'emulator.log'), 'w');
const emulator = spawn(bin('firebase'), emulatorArgs, {
  cwd: DATA,
  stdio: ['ignore', emulatorLog, emulatorLog],
  detached: true,
  env: { ...process.env, TMPDIR: PRIVATE_TMP },
});

const gone = child => child.exitCode !== null || child.signalCode !== null;
const exited = child => new Promise(resolve => { if (gone(child)) resolve(); else child.once('exit', () => resolve()); });
const signalEmulator = signal => { try { process.kill(-emulator.pid, signal); } catch { /* already gone */ } };
/**
 * Firebase starts the Java emulator in a process group of its own, so stopping without saving must also stop it. Only
 * this copy's emulator: a process whose working directory is this .emulator-data — never whatever holds a port.
 */
const cwdOf = pid => (spawnSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8' }).stdout || '')
  .split('\n').find(line => line.startsWith('n'))?.slice(1);
const killOwnEmulatorProcesses = () => {
  const pids = (spawnSync('pgrep', ['-f', 'cloud-firestore-emulator'], { encoding: 'utf8' }).stdout || '').split('\n').map(Number).filter(Boolean);
  for (const pid of pids) if (cwdOf(pid) === DATA) { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } }
};
const forceStopEmulator = () => { signalEmulator('SIGKILL'); killOwnEmulatorProcesses(); };

let next = null;
let ready = false;
let stopping = false;
let stopAt = 0;
let exitCode = 0;
const within = (promise, ms) => Promise.race([promise.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), ms))]);
async function stop(code) {
  exitCode = Math.max(exitCode, code);
  if (stopping) return;
  stopping = true;
  stopAt = Date.now();
  if (next && !gone(next)) {
    next.kill('SIGINT');
    if (!(await within(exited(next), 10_000))) { next.kill('SIGKILL'); await exited(next); }
  }
  if (!gone(emulator)) {
    if (!ready) {
      // Stopped while starting: nothing was written in this run, and Firebase may not hear SIGINT yet. The saved data stays.
      forceStopEmulator();
      await exited(emulator);
    } else {
      console.log('dev: saving the emulator data (Ctrl+C again to stop without saving)…');
      signalEmulator('SIGINT');
      await exited(emulator);
      // Firebase exits 0 even when its export failed: trust only a save written after this stop began.
      const fresh = complete(EXPORT) && fs.statSync(path.join(EXPORT, METADATA)).mtimeMs >= stopAt;
      if (emulator.exitCode === 0 && fresh) console.log('dev: emulator data saved to frontend/.emulator-data/export');
      else {
        console.error('dev: the emulator data of this run was NOT saved; see frontend/.emulator-data/emulator.log');
        exitCode = Math.max(exitCode, 1);
      }
    }
  }
  process.exit(exitCode);
}
let firstSignalAt = 0;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    if (!stopping) { firstSignalAt = Date.now(); void stop(0); return; }
    // One Ctrl+C in a terminal can arrive twice — from the group and through the npm/cross-env wrapper (Codex review
    // 2026-12-17, round 5: it skipped the save). Only a press well after the first one means «do not wait for the save».
    if (Date.now() - firstSignalAt < 1500) return;
    console.error('dev: stopping the emulator without saving');
    forceStopEmulator();
  });
}
emulator.once('exit', status => {
  if (stopping) return;
  console.error(`dev: the Firestore emulator stopped (exit ${status}); see frontend/.emulator-data/emulator.log`);
  void stop(1);
});

const started = Date.now();
while (!(await answers(firestorePort))) {
  if (gone(emulator)) process.exit(1);
  if (Date.now() - started > 90_000) {
    console.error('dev: the Firestore emulator did not answer within 90 s; see frontend/.emulator-data/emulator.log');
    await stop(1);
  }
  await new Promise(resolve => setTimeout(resolve, 500));
}

ready = true;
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
