import { readFileSync } from 'fs';
import path from 'path';

import { isTestLoginAvailable, testAccount } from '@/utils/testLogin';

/**
 * The dev test account may exist only in builds that decide so at build time
 * (BUG-20260919-test-account-password-in-production-bundle). These cases pin the decision;
 * the proof that a production bundle carries no credentials is a real `next build` — see the
 * commit that introduced this file.
 */
describe('test account availability', () => {
  const env = process.env as Record<string, string | undefined>;
  const saved = {
    NODE_ENV: env.NODE_ENV,
    FLAG: env.NEXT_PUBLIC_ENABLE_TEST_LOGIN,
    PASSWORD: env.NEXT_PUBLIC_TEST_LOGIN_PASSWORD,
  };
  afterEach(() => {
    env.NODE_ENV = saved.NODE_ENV;
    if (saved.FLAG === undefined) delete env.NEXT_PUBLIC_ENABLE_TEST_LOGIN;
    else env.NEXT_PUBLIC_ENABLE_TEST_LOGIN = saved.FLAG;
    if (saved.PASSWORD === undefined) delete env.NEXT_PUBLIC_TEST_LOGIN_PASSWORD;
    else env.NEXT_PUBLIC_TEST_LOGIN_PASSWORD = saved.PASSWORD;
  });

  it('gives no credentials to a production build without the flag', () => {
    env.NODE_ENV = 'production';
    delete env.NEXT_PUBLIC_ENABLE_TEST_LOGIN;
    expect(testAccount()).toBeNull();
    expect(isTestLoginAvailable()).toBe(false);
    env.NEXT_PUBLIC_ENABLE_TEST_LOGIN = 'false';
    expect(testAccount()).toBeNull();
  });

  it('gives them to a development build', () => {
    env.NODE_ENV = 'development';
    delete env.NEXT_PUBLIC_ENABLE_TEST_LOGIN;
    env.NEXT_PUBLIC_TEST_LOGIN_PASSWORD = 'from-env-local';
    expect(testAccount()).toEqual({ email: 'testuser@example.com', password: 'from-env-local' });
    expect(isTestLoginAvailable()).toBe(true);
  });

  // Codex review 2026-12-17: without TEST_PASSWORD the button used to show and fail silently.
  it('offers no test sign-in in development when .env.local has no password', () => {
    env.NODE_ENV = 'development';
    delete env.NEXT_PUBLIC_TEST_LOGIN_PASSWORD;
    expect(testAccount()).toBeNull();
    expect(isTestLoginAvailable()).toBe(false);
    env.NEXT_PUBLIC_TEST_LOGIN_PASSWORD = '';
    expect(testAccount()).toBeNull();
  });

  it('gives them to a production build that opted in, and only for the exact word', () => {
    env.NODE_ENV = 'production';
    env.NEXT_PUBLIC_ENABLE_TEST_LOGIN = 'true';
    env.NEXT_PUBLIC_TEST_LOGIN_PASSWORD = 'from-env-local';
    expect(isTestLoginAvailable()).toBe(true);
    env.NEXT_PUBLIC_ENABLE_TEST_LOGIN = '1';
    expect(isTestLoginAvailable()).toBe(false);
  });

  // The repository may be public, and a password in its history stays readable for good:
  // the password comes from frontend/.env.local through the build, never from the source.
  it('takes the password from the build, never from the source', () => {
    env.NODE_ENV = 'development';
    env.NEXT_PUBLIC_TEST_LOGIN_PASSWORD = 'from-env-local';
    expect(testAccount()?.password).toBe('from-env-local');

    const source = readFileSync(path.join(__dirname, '../../app/utils/testLogin.ts'), 'utf8');
    expect(source).not.toMatch(/password:\s*['"`]/);
  });
});
