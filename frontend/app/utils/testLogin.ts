/**
 * THE DEV TEST ACCOUNT, AND THE ONLY BUILDS ALLOWED TO CARRY IT.
 *
 * The test user exists so a developer, or an agent, can walk the app without a real account.
 * Its e-mail and password used to sit in the landing page's click handler, outside the
 * condition that hid the button — so every production bundle shipped them, and anyone could
 * sign in to the test account of the production project and spend its AI allowance
 * (BUG-20260919-test-account-password-in-production-bundle).
 *
 * Now the credentials live inside ONE condition that the build decides: Next replaces
 * `process.env.NODE_ENV` and `process.env.NEXT_PUBLIC_ENABLE_TEST_LOGIN` with their values,
 * the minifier folds the condition, and a build in which it is false carries neither the
 * button nor the strings. next.config.mjs always defines the flag, because an unset
 * NEXT_PUBLIC_ variable is left in the code as a runtime lookup and could not be folded.
 * The flag is meant only for a Vercel Preview, which Vercel's own sign-in already guards (not set there as of 2026-12-16).
 *
 * The password is not in the source either: a password in the repository's history stays
 * readable for good once the repository is public. It is the TEST_PASSWORD line of
 * frontend/.env.local; next.config.mjs hands it to the client as NEXT_PUBLIC_TEST_LOGIN_PASSWORD,
 * and only to a build allowed to carry the test login — never to a Production deployment. Without that line no build
 * offers the test sign-in: a button that cannot sign in is worse than none.
 *
 * Read at call time, never at import time: the component tests switch NODE_ENV between renders.
 */
export function testAccount(): { email: string; password: string } | null {
  if (!(process.env.NODE_ENV === 'development' || process.env.NEXT_PUBLIC_ENABLE_TEST_LOGIN === 'true')) return null;
  // Without TEST_PASSWORD in frontend/.env.local there is nothing to sign in with: the button is not offered, instead of
  // failing silently (Codex review 2026-12-17); next.config.mjs says so when the development server starts.
  const password = process.env.NEXT_PUBLIC_TEST_LOGIN_PASSWORD ?? '';
  return password ? { email: 'testuser@example.com', password } : null;
}

export function isTestLoginAvailable(): boolean {
  return testAccount() !== null;
}
