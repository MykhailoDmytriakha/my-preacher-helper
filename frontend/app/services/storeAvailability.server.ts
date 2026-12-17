import { NextResponse } from 'next/server';

import { RouteDeadlineError, withinDeadline } from '@/utils/withinDeadline';

/**
 * A ROUTE THE APP CALLS BY ITSELF ANSWERS BEFORE THE BROWSER GIVES UP
 * (BUG-20261019-quota-outage-burns-vercel-functions).
 *
 * The Firestore server SDK treats "Quota exceeded" (RESOURCE_EXHAUSTED) as passing: a read retries it for
 * minutes, a transaction waits a whole minute between attempts. A route that simply awaited it never
 * answered — Vercel killed it at 10 s and billed all 10 — while the browser stopped waiting at 8 s, took
 * that for a lost network, and on the next answer re-asked every list at once. On 2026-10-19 one open
 * screen held six functions every 7.6 s and spent most of the month's free function time in a day.
 *
 * So the routes the screen calls by itself (the engine's reads and commands, entitlement, settings, the
 * owner list, referral stats) wait for the store only a few seconds counted from the request's arrival.
 * A store timeout or an explicit quota error normally pauses reads for PAUSE_MS. A queued Data Engine
 * command can hit its own deadline while transactions contend on one document and reads can still succeed.
 * A write is always tried: otherwise a language choice with no journal would be lost (Codex review).
 * A 503 is an answer: the browser stays online and its own backoff spaces the next attempts.
 *
 * The work is not cancelled (`withinDeadline`): a late write may still land. A command is idempotent by
 * its operation id, so "unavailable" for a command means what a timeout always meant — deliver it again.
 */

/** Reads take well under a second; both deadlines stay under the browser's 5 s and 8 s, cold start included. */
const READ_DEADLINE_MS = 3_000;
const WRITE_DEADLINE_MS = 5_000;
/** Manual collection work may outlast a point read, still below admin client/function walls. */
const ADMINISTRATIVE_DEADLINE_MS = 5_000;
/** How long an instance stops asking a store that failed that way; the daily quota returns at midnight Pacific. */
const PAUSE_MS = 30_000;
/** gRPC status RESOURCE_EXHAUSTED, as the Firestore server SDK reports it on its errors. */
const RESOURCE_EXHAUSTED = 8;

export class StoreUnavailableError extends Error {
  readonly code = 'unavailable';
  readonly status = 503;

  /** `cause` — what the store itself said (a quota refusal, a silence), kept for the server log only. */
  constructor(readonly retryAfterSeconds?: number, options?: { cause?: unknown }) {
    super('Store unavailable', options);
    this.name = 'StoreUnavailableError';
  }
}

let pausedUntil = 0;
/** What the store said when it paused reads, so every refusal of the pause can tell the log why (Codex review 2026-12-17). */
let pauseCause: unknown;

const unavailable = (cause: unknown = pauseCause) =>
  new StoreUnavailableError(Math.max(1, Math.ceil((pausedUntil - Date.now()) / 1000)), cause === undefined ? undefined : { cause });
const quotaExceeded = (error: unknown) => (error as { code?: unknown } | null)?.code === RESOURCE_EXHAUSTED;

function pauseReads(cause: unknown): void {
  pausedUntil = Date.now() + PAUSE_MS;
  pauseCause = cause; // this pause's own reason; an older quota refusal does not explain a later silence (Codex round 3)
}

/**
 * `startedAt` is the `performance.now()` the route read when the request arrived: verifying the caller
 * and reading the body spend the same budget the browser is counting.
 */
export async function withStore<T>(
  work: () => Promise<T>,
  { write = false, startedAt = performance.now(), workload = 'interactive' }: {
    write?: boolean; startedAt?: number; workload?: 'interactive' | 'administrative' | 'queued-command';
  } = {}
): Promise<T> {
  const administrative = workload === 'administrative';
  const queuedCommand = workload === 'queued-command';
  const writing = write || queuedCommand;
  if (!writing && Date.now() < pausedUntil) throw unavailable();
  let asked = false;
  let silent: Error | undefined;
  const ask = () => {
    asked = true;
    const pending = work();
    if (!queuedCommand) return pending;
    return pending.catch(error => {
      // The route may have answered before Firestore reports the actual quota failure.
      if (silent && quotaExceeded(error)) pauseReads(error);
      throw error;
    });
  };
  try {
    return await withinDeadline(ask, startedAt + (administrative ? ADMINISTRATIVE_DEADLINE_MS : writing ? WRITE_DEADLINE_MS : READ_DEADLINE_MS),
      () => (silent = administrative ? new RouteDeadlineError('waiting for administrative store work') : new Error('Store silent')));
  } catch (error) {
    // A manual scan's own wall says nothing about the health of unrelated reads.
    if (error === silent && administrative) throw error;
    // The request ran out of time before reaching the store. A Retry-After would
    // tell the browser there is a store outage, so return only the route refusal.
    if (error === silent && !asked) throw new StoreUnavailableError(undefined, { cause: error });
    // A queued command can still commit after its deadline. This refusal belongs to that command.
    if (error === silent && queuedCommand) throw Date.now() < pausedUntil ? unavailable(error) : new StoreUnavailableError(undefined, { cause: error });
    if (error !== silent && !quotaExceeded(error)) throw error;
    pauseReads(error); // the quota refusal, or the silence that ran out the deadline
    throw unavailable(error);
  }
}

/** `Retry-After` for a refusal this module made; nothing for any other failure. */
export function storeRetryHeaders(error: unknown): Record<string, string> {
  const delay = error instanceof StoreUnavailableError ? error.retryAfterSeconds : undefined;
  return delay === undefined ? {} : { 'Retry-After': String(delay) };
}

/**
 * The answer of a route the PERSON calls — an AI step, an audio step, a public link — when the store
 * refused that way (BUG-20261019-routes-hang-when-store-refuses). Those routes waited for the store
 * without a bound: 30–40 s on 2026-10-19, and on Vercel until the wall (10 s, 60 s for AI) before a
 * generic error. Their first store touch goes through `withStore`; its refusal answers here, so the
 * browser hears "unavailable" within seconds and the app says it in one line (`utils/serverAvailability`).
 */
export function storeUnavailableResponse(error: StoreUnavailableError): NextResponse {
  return NextResponse.json({ code: error.code }, { status: error.status, headers: { 'Cache-Control': 'no-store', ...storeRetryHeaders(error) } });
}

/** Keep a request's own administrative deadline distinct from a Store outage in the browser. */
export function storeFailureResponse(error: unknown): NextResponse | undefined {
  if (error instanceof StoreUnavailableError) return storeUnavailableResponse(error);
  if (error instanceof RouteDeadlineError) {
    return NextResponse.json({ code: 'deadline-exceeded' }, { status: 504, headers: { 'Cache-Control': 'no-store' } });
  }
  return undefined;
}

export function __resetStoreAvailabilityForTests(): void {
  pausedUntil = 0;
  pauseCause = undefined;
}
