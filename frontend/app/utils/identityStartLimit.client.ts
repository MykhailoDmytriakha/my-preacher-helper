/**
 * A START DOES NOT WAIT FOR GOOGLE TO NAME A PERSON THE DEVICE ALREADY REMEMBERS.
 *
 * Firebase Auth reads the signed-in person from the device, then renews the session and looks the account up in the
 * network, and only then says who it is. When the network refuses, it keeps the person from the device. On a weak signal
 * nobody refuses: the request stays silent for up to 30 s, and a body that stops half-way has no limit at all — while
 * the whole application stands behind that answer (BUG-20261223-weak-signal-start-waits-for-google).
 *
 * So for the start alone the requests about identity share one limit. Past it they end as a lost connection, and Firebase
 * takes its own offline path: the same person, the same stored session, nothing of ours to remember. The renewal
 * happens with the next request that needs it, and a revoked session ends there.
 *
 * The library takes no fetch of its own and reads the page's at every request, which is why the page's is wrapped here,
 * from the creation of Auth until it names the person. Everything else the page asks passes through untouched.
 */
export const IDENTITY_START_LIMIT_MS = 3_000;

/** Where the library renews a session, and where it looks an account up. */
const IDENTITY_ADDRESSES = ['https://securetoken.googleapis.com/', 'https://identitytoolkit.googleapis.com/'];

function asksAboutIdentity(input: RequestInfo | URL): boolean {
  const address = typeof input === 'string' ? input : 'url' in input ? input.url : input.href;
  return IDENTITY_ADDRESSES.some(identity => address.startsWith(identity));
}

/**
 * A failure of Google's service says nothing about the person. Its body reads to Firebase like a refused session, and a
 * start ends in a sign-out; a lost connection keeps the person, so that is what such an answer becomes.
 */
function refuseServiceFailure(answer: Response): Response {
  if (answer.status >= 500 || answer.status === 429) throw new TypeError(`Identity service failed: ${answer.status}`);
  return answer;
}

/** Call before Auth is created; call the returned function once Auth has named the person. */
export function limitIdentityRequestsOfStart(limitMs = IDENTITY_START_LIMIT_MS): () => void {
  const pageFetch = window.fetch;
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), limitMs);
  let starting = true;

  const startFetch: typeof fetch = (input, init) => starting && asksAboutIdentity(input)
    ? pageFetch.call(window, input, { ...init, signal: limit.signal }).then(refuseServiceFailure)
    : pageFetch.call(window, input, init);
  window.fetch = startFetch;

  return () => {
    starting = false;
    clearTimeout(timer);
    // Somebody may have wrapped fetch after us: theirs stays, and ours only passes requests on.
    if (window.fetch === startFetch) window.fetch = pageFetch;
  };
}
