import type { Auth, User } from 'firebase/auth';

/**
 * BUG-20261223-weak-signal-start-waits-for-google
 *
 * The installed Firebase Auth runs for real here: only the network is played. On a weak signal Google neither
 * answers nor refuses, and the application used to wait for it before it opened what the device already keeps.
 */
jest.unmock('firebase/auth');
jest.unmock('firebase/app');
jest.unmock('@/services/firebaseAuth.service');
jest.mock('@services/userSettings.service', () => ({ updateUserProfile: jest.fn() }));
jest.mock('@/config/firebaseConfig', () => {
  const { initializeApp } = jest.requireActual('firebase/app');
  return { __esModule: true, default: initializeApp({ apiKey: 'key', authDomain: 'app.example.com', projectId: 'p', appId: '1:1:web:1' }) };
});

const STORED = 'firebase:authUser:key:[DEFAULT]';
const PHONE = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36';
const HOUR = 3_600_000;

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const idToken = (expiresAt: number, name = 'stored') => {
  const exp = Math.floor(expiresAt / 1000);
  return `${encode({ alg: 'none' })}.${encode({ sub: 'preacher', user_id: 'preacher', name, auth_time: exp - 3600, iat: exp - 3600, exp })}.signature`;
};

function rememberPreacher(expiresAt: number) {
  localStorage.setItem(STORED, JSON.stringify({
    uid: 'preacher', email: 'preacher@example.com', emailVerified: true, isAnonymous: false, providerData: [],
    stsTokenManager: { refreshToken: 'refresh', accessToken: idToken(expiresAt), expirationTime: expiresAt },
    createdAt: '1', lastLoginAt: '1', apiKey: 'key', appName: '[DEFAULT]',
  }));
}

const json = (body: object, status = 200) => ({ ok: status < 400, status, json: async () => body }) as unknown as Response;
/** Neither answers nor fails; only the caller can stop waiting. */
const silence = (init?: RequestInit) => new Promise<never>((_, reject) => {
  const stop = () => reject(new DOMException('Aborted', 'AbortError'));
  if (init?.signal?.aborted) stop();
  init?.signal?.addEventListener('abort', stop);
});

const refreshed = () => json({ access_token: idToken(Date.now() + HOUR, 'fresh'), refresh_token: 'refresh', expires_in: '3600' });
const account = () => json({ users: [{ localId: 'preacher', email: 'preacher@example.com', emailVerified: true }] });
const isRefresh = (url: unknown) => String(url).includes('securetoken.googleapis.com');

const request = jest.fn<Promise<Response>, [unknown, RequestInit?]>();

/** Opens the application and reports whom the library names, and when. */
async function open() {
  let service!: typeof import('@/services/firebaseAuth.service');
  const named: Array<{ user: User | null; afterMs: number }> = [];
  jest.isolateModules(() => {
    service = jest.requireActual('@/services/firebaseAuth.service');
  });
  const auth: Auth = service.auth;
  const startedAt = Date.now();
  auth.onAuthStateChanged(user => named.push({ user, afterMs: Date.now() - startedAt }));
  return { auth, named, signInWithGoogle: service.signInWithGoogle };
}

describe('opening the application on a weak signal', () => {
  const device = window.navigator.userAgent;
  const pageFetch = window.fetch;
  const authDomain = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN;

  beforeEach(() => {
    jest.useFakeTimers();
    localStorage.clear();
    sessionStorage.clear();
    document.head.innerHTML = '';
    Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: PHONE });
    request.mockReset();
    window.fetch = request as unknown as typeof fetch;
  });

  afterEach(() => {
    window.fetch = pageFetch;
    if (authDomain === undefined) delete process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN;
    else process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN = authDomain;
    Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: device });
    jest.useRealTimers();
  });

  it.each([
    ['whose session has to be renewed', -2 * HOUR],
    ['whose session is still fresh', HOUR / 2],
  ])('names the remembered person %s within seconds while Google is silent', async (_case, expiresIn) => {
    rememberPreacher(Date.now() + expiresIn);
    request.mockImplementation((_url, init) => silence(init));

    const { named } = await open();
    await jest.advanceTimersByTimeAsync(4_000);

    expect(named).toHaveLength(1);
    expect(named[0].user?.uid).toBe('preacher');
    expect(named[0].afterMs).toBeLessThanOrEqual(3_000);
    expect(localStorage.getItem(STORED)).not.toBeNull();
  });

  it('does not spend the limit twice when the renewal is slow and the account lookup is silent', async () => {
    rememberPreacher(Date.now() - 2 * HOUR);
    request.mockImplementation((url, init) => isRefresh(url)
      ? new Promise(resolve => setTimeout(() => resolve(refreshed()), 2_000))
      : silence(init));

    const { named } = await open();
    await jest.advanceTimersByTimeAsync(4_000);

    expect(named[0]?.user?.uid).toBe('preacher');
    expect(named[0].afterMs).toBeLessThanOrEqual(3_000);
  });

  it('does not wait for an answer whose beginning came and whose rest did not', async () => {
    rememberPreacher(Date.now() - 2 * HOUR);
    request.mockImplementation(async (_url, init) => ({ ok: true, status: 200, json: () => silence(init) }) as unknown as Response);

    const { named } = await open();
    await jest.advanceTimersByTimeAsync(4_000);

    expect(named[0]?.user?.uid).toBe('preacher');
  });

  it('asks nothing of the popup sign-in when nobody is signing in', async () => {
    rememberPreacher(Date.now() + HOUR / 2);
    request.mockImplementation(async () => account());

    await open();
    await jest.advanceTimersByTimeAsync(1_000);

    expect(document.querySelectorAll('script[src*="apis.google.com"]')).toHaveLength(0);
  });

  it('asks for the popup helper once a person signs in through the popup', async () => {
    process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN = 'app.example.com';
    const { signInWithGoogle } = await open();
    await jest.advanceTimersByTimeAsync(100);
    signInWithGoogle().catch(() => undefined);
    await jest.advanceTimersByTimeAsync(100);

    expect(document.querySelectorAll('script[src*="apis.google.com"]')).toHaveLength(1);
  });

  it('leaves the network to a new sign-in when the device remembers nobody it can read', async () => {
    localStorage.setItem(STORED, JSON.stringify({ uid: 'preacher', apiKey: 'key', appName: '[DEFAULT]' }));
    const { named } = await open();
    await jest.advanceTimersByTimeAsync(100);

    expect(named.map(({ user }) => user)).toEqual([null]);
    expect(window.fetch).toBe(request);
  });

  it('takes the renewed session when Google answers in time', async () => {
    rememberPreacher(Date.now() - 2 * HOUR);
    request.mockImplementation(async url => isRefresh(url) ? refreshed() : account());

    const { named } = await open();
    await jest.advanceTimersByTimeAsync(1_000);

    // Renewed by the start itself: reading the token now asks the network for nothing.
    const asked = request.mock.calls.length;
    await expect(named[0].user!.getIdTokenResult()).resolves.toMatchObject({ claims: { name: 'fresh' } });
    expect(request).toHaveBeenCalledTimes(asked);
  });

  it.each([
    [503, 'the renewal', -2 * HOUR],
    [429, 'the renewal', -2 * HOUR],
    [503, 'the account lookup', HOUR / 2],
  ])('keeps the person when the identity service itself fails with %i at %s', async (status, _request, expiresIn) => {
    rememberPreacher(Date.now() + expiresIn);
    request.mockImplementation(async () => json({ error: { message: 'INTERNAL_ERROR' } }, status));

    const { named } = await open();
    await jest.advanceTimersByTimeAsync(1_000);

    expect(named.map(({ user }) => user?.uid)).toEqual(['preacher']);
    expect(localStorage.getItem(STORED)).not.toBeNull();
  });

  it('still signs out a person whose session Google has revoked', async () => {
    rememberPreacher(Date.now() - 2 * HOUR);
    request.mockImplementation(async () => json({ error: { message: 'TOKEN_EXPIRED' } }, 400));

    const { named } = await open();
    await jest.advanceTimersByTimeAsync(1_000);

    expect(named).toEqual([{ user: null, afterMs: expect.any(Number) }]);
    expect(localStorage.getItem(STORED)).toBeNull();
  });

  it('signs out a disabled person with the first renewal after a start on the kept session', async () => {
    rememberPreacher(Date.now() - 2 * HOUR);
    request.mockImplementation((_url, init) => silence(init));
    const { auth, named } = await open();
    await jest.advanceTimersByTimeAsync(4_000);
    expect(named[0]?.user?.uid).toBe('preacher');

    request.mockImplementation(async () => json({ error: { message: 'USER_DISABLED' } }, 400));
    await expect(auth.currentUser!.getIdToken()).rejects.toMatchObject({ code: 'auth/user-disabled' });
    await jest.advanceTimersByTimeAsync(0);

    expect(auth.currentUser).toBeNull();
  });

  it('leaves every later request to Google its own time', async () => {
    rememberPreacher(Date.now() + HOUR / 2);
    request.mockImplementation(async () => account());
    const { named } = await open();
    await jest.advanceTimersByTimeAsync(500);

    request.mockImplementation((_url, init) => Promise.race([
      new Promise<Response>(resolve => setTimeout(() => resolve(refreshed()), 10_000)), silence(init),
    ]));
    const renewal = named[0].user!.getIdToken(true);
    await jest.advanceTimersByTimeAsync(10_000);

    await expect(renewal).resolves.toEqual(expect.any(String));
  });

  it('gives the page its own fetch back once the person is known', async () => {
    rememberPreacher(Date.now() + HOUR / 2);
    request.mockImplementation(async () => account());

    await open();
    await jest.advanceTimersByTimeAsync(500);

    expect(window.fetch).toBe(request);
  });

  it('does not limit a request of the page itself made during the start', async () => {
    rememberPreacher(Date.now() - 2 * HOUR);
    request.mockImplementation((_url, init) => silence(init));
    await open();
    const failed = jest.fn();
    window.fetch('/api/anything').catch(failed);
    await jest.advanceTimersByTimeAsync(4_000);

    expect(failed).not.toHaveBeenCalled();
  });

  /**
   * BUG-20261223-start-undoes-sign-out-in-another-tab
   *
   * The other tab removes the shared record while this one still waits for Google. The later sign-out wins:
   * nobody is named here, and the record does not come back for the other tab to read.
   */
  describe('while the person signs out in another tab', () => {
    const signOutInAnotherTab = () => {
      const oldValue = localStorage.getItem(STORED);
      localStorage.removeItem(STORED);
      window.dispatchEvent(new StorageEvent('storage', { key: STORED, oldValue, newValue: null, storageArea: localStorage }));
    };
    const after = (ms: number, answer: () => Response) => new Promise<Response>(resolve => setTimeout(() => resolve(answer()), ms));

    it.each<[string, number, (url: unknown, init?: RequestInit) => Promise<Response>]>([
      ['Google confirms a fresh session', HOUR / 2, () => after(2_000, account)],
      ['Google renews an expired session', -2 * HOUR, url => after(1_000, isRefresh(url) ? refreshed : account)],
      ['Google stays silent', HOUR / 2, (_url, init) => silence(init)],
      ['the rest of the answer never comes', HOUR / 2, async (_url, init) => ({ ok: true, status: 200, json: () => silence(init) }) as unknown as Response],
      ['the connection is lost', HOUR / 2, () => after(2_000, account).then(() => { throw new TypeError('Failed to fetch'); })],
      ['the identity service fails', HOUR / 2, () => after(2_000, () => json({ error: { message: 'INTERNAL_ERROR' } }, 503))],
    ])('names nobody when %s afterwards', async (_case, expiresIn, answer) => {
      rememberPreacher(Date.now() + expiresIn);
      request.mockImplementation(answer);
      const { auth, named } = await open();
      await jest.advanceTimersByTimeAsync(500);
      expect(named).toEqual([]);

      signOutInAnotherTab();
      await jest.advanceTimersByTimeAsync(5_000);

      expect(named.map(({ user }) => user?.uid ?? null)).toEqual([null]);
      expect(auth.currentUser?.uid).toBeUndefined();
      expect(localStorage.getItem(STORED)).toBeNull();
    });

    it('keeps a person who signed in again before Google answered', async () => {
      rememberPreacher(Date.now() + HOUR / 2);
      request.mockImplementation(() => after(2_000, account));
      const { auth } = await open();
      await jest.advanceTimersByTimeAsync(500);

      signOutInAnotherTab();
      rememberPreacher(Date.now() + HOUR);
      await jest.advanceTimersByTimeAsync(5_000);

      expect(auth.currentUser?.uid).toBe('preacher');
      expect(localStorage.getItem(STORED)).not.toBeNull();
    });

    it('does not take storage that refuses to be read for a sign-out', async () => {
      rememberPreacher(Date.now() + HOUR / 2);
      const read = jest.spyOn(Storage.prototype, 'getItem');
      request.mockImplementation(() => after(2_000, () => {
        read.mockImplementationOnce(() => { throw new DOMException('Denied', 'SecurityError'); });
        return account();
      }));
      const { auth } = await open();
      await jest.advanceTimersByTimeAsync(5_000);
      const refused = read.mock.results.filter(({ type }) => type === 'throw').length;
      read.mockRestore();

      expect(refused).toBe(1);
      expect(auth.currentUser?.uid).toBe('preacher');
      expect(localStorage.getItem(STORED)).not.toBeNull();
    });
  });
});
