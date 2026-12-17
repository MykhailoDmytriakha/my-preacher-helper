/**
 * @jest-environment node
 */
const { developmentDatabaseProblem } = require('../devDatabase.cjs')

// BUG-20261019-dev-servers-share-prod-db: a development server is on the local emulator, or on production only when
// that is said in words; the server and the browser never on two different databases. next.config.mjs asks this only
// in Next's development-server phase.
describe('which database a development server may use', () => {
  const emulator = { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8081', NEXT_PUBLIC_FIRESTORE_EMULATOR: 'true', NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT: '8081' }

  it('refuses a bare development server, which would use the production database', () => {
    expect(developmentDatabaseProblem({})).toMatch(/PRODUCTION Firestore.*npm run dev/)
    // A shell's NODE_ENV does not decide it: Next runs a development server with NODE_ENV=production too.
    expect(developmentDatabaseProblem({ NODE_ENV: 'production' })).toMatch(/PRODUCTION Firestore/)
  })

  it('lets the emulator through when the server and the browser point at the same one', () => {
    expect(developmentDatabaseProblem(emulator)).toBeNull()
    expect(developmentDatabaseProblem({ FIRESTORE_EMULATOR_HOST: 'localhost:8080', NEXT_PUBLIC_FIRESTORE_EMULATOR: 'true' })).toBeNull()
  })

  it('lets the production database through only when it is asked for', () => {
    expect(developmentDatabaseProblem({ ALLOW_PRODUCTION_DATABASE: 'true' })).toBeNull()
    expect(developmentDatabaseProblem({ ALLOW_PRODUCTION_DATABASE: '1' })).toMatch(/PRODUCTION/)
  })

  it('refuses one side on the emulator and the other on production, whatever else is set', () => {
    for (const extra of [{}, { ALLOW_PRODUCTION_DATABASE: 'true' }]) {
      expect(developmentDatabaseProblem({ FIRESTORE_EMULATOR_HOST: '127.0.0.1:8081', ...extra })).toMatch(/Only the server/)
      expect(developmentDatabaseProblem({ NEXT_PUBLIC_FIRESTORE_EMULATOR: 'true', ...extra })).toMatch(/Only the browser/)
    }
  })

  it('refuses the server and the browser on two different emulators', () => {
    expect(developmentDatabaseProblem({ ...emulator, NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT: '8196' })).toMatch(/port 8081.*port 8196/)
    // Codex review 2026-12-17: the browser always dials localhost, so a server on another machine is another database.
    expect(developmentDatabaseProblem({ ...emulator, FIRESTORE_EMULATOR_HOST: '10.0.0.5:8081' })).toMatch(/at 10\.0\.0\.5.*localhost/)
    // IPv6 only in brackets: the Firestore SDK cannot parse «::1:8081».
    expect(developmentDatabaseProblem({ ...emulator, FIRESTORE_EMULATOR_HOST: '::1:8081' })).toMatch(/at ::1/)
    expect(developmentDatabaseProblem({ ...emulator, FIRESTORE_EMULATOR_HOST: '[::1]:8081' })).toBeNull()
  })
})
