/**
 * @jest-environment node
 */
const { developmentDatabaseProblem } = require('../devDatabase.cjs')

// BUG-20261019-dev-servers-share-prod-db: a development server is on the local emulator, or on production only when
// that is said in words; the server and the browser never on two different databases.
describe('which database a development server may use', () => {
  const emulator = { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8081', NEXT_PUBLIC_FIRESTORE_EMULATOR: 'true', NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT: '8081' }

  it('refuses a bare development server, which would use the production database', () => {
    expect(developmentDatabaseProblem({ NODE_ENV: 'development' })).toMatch(/PRODUCTION Firestore.*npm run dev/)
  })

  it('lets the emulator through when the server and the browser point at the same one', () => {
    expect(developmentDatabaseProblem({ NODE_ENV: 'development', ...emulator })).toBeNull()
    expect(developmentDatabaseProblem({ NODE_ENV: 'development', FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080', NEXT_PUBLIC_FIRESTORE_EMULATOR: 'true' })).toBeNull()
  })

  it('lets the production database through only when it is asked for', () => {
    expect(developmentDatabaseProblem({ NODE_ENV: 'development', ALLOW_PRODUCTION_DATABASE: 'true' })).toBeNull()
    expect(developmentDatabaseProblem({ NODE_ENV: 'development', ALLOW_PRODUCTION_DATABASE: '1' })).toMatch(/PRODUCTION/)
  })

  it('refuses one side on the emulator and the other on production, whatever else is set', () => {
    for (const extra of [{}, { ALLOW_PRODUCTION_DATABASE: 'true' }]) {
      expect(developmentDatabaseProblem({ NODE_ENV: 'development', FIRESTORE_EMULATOR_HOST: '127.0.0.1:8081', ...extra })).toMatch(/Only the server/)
      expect(developmentDatabaseProblem({ NODE_ENV: 'development', NEXT_PUBLIC_FIRESTORE_EMULATOR: 'true', ...extra })).toMatch(/Only the browser/)
    }
  })

  it('refuses the server and the browser on two different emulators', () => {
    expect(developmentDatabaseProblem({ NODE_ENV: 'development', ...emulator, NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT: '8196' })).toMatch(/port 8081.*port 8196/)
  })

  it('leaves tests and production builds alone', () => {
    expect(developmentDatabaseProblem({ NODE_ENV: 'test' })).toBeNull()
    expect(developmentDatabaseProblem({ NODE_ENV: 'production' })).toBeNull()
  })
})
