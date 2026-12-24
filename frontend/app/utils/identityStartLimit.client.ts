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
 * A SIGN-OUT IN ANOTHER TAB IS LATER THAN THIS START. Until the library has named somebody it passes over the news that
 * the record of the person is gone, and then writes back the one it had read before: the sign-out was undone in both tabs
 * (BUG-20261223-start-undoes-sign-out-in-another-tab). So once an answer about identity has come, or failed to come, the
 * record is looked for again; when it is gone, the answer becomes the refusal of an ended session, and Firebase itself
 * finishes the start with nobody signed in.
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

/** The words Google itself uses for a session that is over; the library ends the start with nobody signed in. */
const sessionIsOver = () => new Response(JSON.stringify({ error: { code: 400, message: 'TOKEN_EXPIRED' } }), { status: 400 });

/**
 * Call before Auth is created; call the returned function once Auth has named the person.
 * `isPersonRecorded` says whether the device holds Firebase's record of a signed-in person right now.
 */
export function limitIdentityRequestsOfStart(isPersonRecorded: () => boolean, limitMs = IDENTITY_START_LIMIT_MS): () => void {
  const pageFetch = window.fetch;
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), limitMs);
  const startedWithPerson = isPersonRecorded();
  let starting = true;
  // A start that found nobody has nobody to sign out: a new sign-in made during it keeps its answers.
  const signedOutMeanwhile = () => startedWithPerson && !isPersonRecorded();

  const askAboutIdentity: typeof fetch = async (input, init) => {
    try {
      const answer = refuseServiceFailure(await pageFetch.call(window, input, { ...init, signal: limit.signal }));
      // Read to the end here: the library must have nothing left to wait for after the record is looked for.
      const body = JSON.stringify(await answer.json());
      return signedOutMeanwhile() ? sessionIsOver() : new Response(body, { status: answer.status });
    } catch (failure) {
      if (signedOutMeanwhile()) return sessionIsOver();
      throw failure;
    }
  };

  const startFetch: typeof fetch = (input, init) => starting && asksAboutIdentity(input)
    ? askAboutIdentity(input, init)
    : pageFetch.call(window, input, init);
  window.fetch = startFetch;

  return () => {
    starting = false;
    clearTimeout(timer);
    // Somebody may have wrapped fetch after us: theirs stays, and ours only passes requests on.
    if (window.fetch === startFetch) window.fetch = pageFetch;
  };
}
