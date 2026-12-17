/**
 * WHICH DATABASE A DEVELOPMENT SERVER MAY USE (BUG-20261019-dev-servers-share-prod-db; the owner, 2026-12-17:
 * «Да, эмулятор по умолчанию»).
 *
 * frontend/.env.local carries the production project's keys, so a bare `next dev` read and wrote the production
 * Firestore and spent its single daily quota — gone by 04:57 on 19.10 through night checks, 58 % on 15.12. Now a
 * development server runs on the local Firestore emulator (`npm run dev` starts both, scripts/dev.mjs) and refuses
 * to start on the production database unless that is said in words: `npm run dev:prod-db`.
 *
 * Only the database moves. Sign-in (Firebase Auth) and the AI and audio keys stay real in development.
 * The server reaches the emulator through FIRESTORE_EMULATOR_HOST (the Admin SDK reads it), the browser through
 * NEXT_PUBLIC_FIRESTORE_EMULATOR and NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT (app/config/firebaseClientDb.ts): both on
 * the same emulator, or neither — never one side on the emulator and the other on production.
 *
 * next.config.mjs asks this only in the development-server phase (by Next's own phase, not NODE_ENV): tests and builds
 * never reach it.
 */
const ALLOW_PRODUCTION_DATABASE = 'ALLOW_PRODUCTION_DATABASE';
const DEFAULT_BROWSER_PORT = '8080'; // firebaseClientDb.ts uses 8080 when no port is given

// IPv6 only in brackets: «::1:8081» is not a valid address for the Firestore SDK (Codex review 2026-12-17).
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

function developmentDatabaseProblem(env) {
  const serverHost = env.FIRESTORE_EMULATOR_HOST || '';
  const server = serverHost !== '';
  const browser = env.NEXT_PUBLIC_FIRESTORE_EMULATOR === 'true';
  if (server && browser) {
    // The browser always dials the emulator at localhost (app/config/firebaseClientDb.ts): a server pointed at another
    // machine would read a different database under the same port number.
    const host = serverHost.slice(0, serverHost.lastIndexOf(':'));
    if (!LOOPBACK.has(host)) {
      return `The server reaches the Firestore emulator at ${host}, while the browser always uses localhost: `
        + 'they would read two different databases. Run the emulator on this machine (`npm run dev`).';
    }
    const serverPort = serverHost.split(':').pop();
    const browserPort = env.NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT || DEFAULT_BROWSER_PORT;
    if (serverPort === browserPort) return null;
    return `The server reaches the Firestore emulator on port ${serverPort} and the browser on port ${browserPort}: `
      + 'they would read two different databases. Start with `npm run dev`, which sets both.';
  }
  if (server || browser) {
    return `Only the ${server ? 'server' : 'browser'} is pointed at the Firestore emulator; the ${server ? 'browser' : 'server'} `
      + 'would use the production database. Set FIRESTORE_EMULATOR_HOST together with NEXT_PUBLIC_FIRESTORE_EMULATOR=true '
      + 'and NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT, or start with `npm run dev`.';
  }
  if (env[ALLOW_PRODUCTION_DATABASE] === 'true') return null;
  return 'This development server would read and write the PRODUCTION Firestore and spend its daily quota. '
    + 'Start it with `npm run dev` (a local emulator, http://localhost:3100) or, only when the owner asks for it, '
    + '`npm run dev:prod-db`. Do not put ALLOW_PRODUCTION_DATABASE into .env.local.';
}

module.exports = { developmentDatabaseProblem, ALLOW_PRODUCTION_DATABASE };
