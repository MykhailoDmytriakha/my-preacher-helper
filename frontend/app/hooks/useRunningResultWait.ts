import { useCallback, useEffect, useRef, useState } from 'react';

/** How often a result the server is still writing is asked for. */
export const RUNNING_RESULT_CHECK_EVERY_MS = 5_000;
/** How many questions, and for how long at most, before the person is given the button. */
export const RUNNING_RESULT_CHECKS = 24;
export const RUNNING_RESULT_WAIT_MS = 120_000;

/** Questions counted, when the last was sent, and when the first counted one was. */
type Asked = { count: number; at: number; since?: number };
type Options = {
  /** A request this screen sent itself and lost: asked a turn later, not the moment its answer was lost. */
  sentHere?: (id: string) => boolean;
  /** Fewer questions for some results — one the server says it never got is asked only a few more times. */
  checks?: (id: string) => number;
};

/**
 * A RESULT LEFT RUNNING IS WAITED FOR BY THE SCREEN, NOT BY THE PERSON.
 *
 * A reload, a closed tab or a lost connection cuts the wait for an AI answer the server keeps writing and stores under
 * the request's identity. The screen asks for that stored answer by itself (`check` must only ask — never start a new
 * paid request) as soon as it opens, then every few seconds while the tab is visible and online, until the result
 * leaves `ids` (it came, failed, or the server says for good that it never got the request). The person used to read
 * «try to get it in a few seconds» beside a button and had to keep pressing it
 * (BUG-20261221-plan-result-left-running-asks-to-check-by-hand). One question per result at a time, also across
 * re-renders. `check` answers `false` when it did not ask (a check of the same result is already on its way): that
 * turn is not counted.
 *
 * After `RUNNING_RESULT_CHECKS` questions or `RUNNING_RESULT_WAIT_MS` — two minutes, well past the server's 60 s running
 * window, after which a check gets a final answer — a result still out of reach is `late`: the screen says so and
 * offers a button; `waitAgain` starts waiting anew. The limit is decided after a question, so a tab that comes back
 * after a long while asks once before giving the button. `waiting` is every result in `ids` that is not late.
 */
export function useRunningResultWait(ids: readonly string[], check: (id: string) => Promise<boolean | void>,
  options: Options = {}) {
  const [late, setLate] = useState<ReadonlySet<string>>(() => new Set());
  const latest = useRef({ check, options });
  latest.current = { check, options };
  /** How many times each result was asked for, when last and since when — kept across re-renders. */
  const asked = useRef(new Map<string, Asked>());
  /** Questions on their way — kept across re-renders, so a change elsewhere never sends a second one. */
  const asking = useRef(new Set<string>());
  const waiting = new Set([...ids].filter(id => !late.has(id)));
  // The effect is keyed by a value, not by a new array each render.
  const key = [...waiting].sort().join('\n');

  useEffect(() => {
    if (!key) return;
    const awaited = key.split('\n');
    let stopped = false;
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const canAsk = () => document.visibilityState !== 'hidden' && navigator.onLine !== false;
    const later = (id: string, delay: number) => {
      clearTimeout(timers.get(id));
      timers.set(id, setTimeout(() => { timers.delete(id); void ask(id); }, delay));
    };
    const ask = async (id: string) => {
      if (stopped || !canAsk()) return;
      // A question sent before this screen re-rendered is still on its way: its answer comes first.
      if (asking.current.has(id)) return later(id, RUNNING_RESULT_CHECK_EVERY_MS);
      const now = Date.now();
      const before = asked.current.get(id);
      asked.current.set(id, { count: (before?.count ?? 0) + 1, at: now, since: before?.since ?? now });
      asking.current.add(id);
      try {
        if (await latest.current.check(id) === false) {
          // Not asked: neither counted nor started on the clock.
          asked.current.set(id, { count: before?.count ?? 0, at: Date.now(), since: before?.since });
        }
      } catch {
        // Not an answer: the next turn asks again.
      } finally {
        asking.current.delete(id);
      }
      if (stopped) return;
      const after = asked.current.get(id);
      const waited = after?.since === undefined ? 0 : Date.now() - after.since;
      const limit = latest.current.options.checks?.(id) ?? RUNNING_RESULT_CHECKS;
      if (after && (after.count >= limit || (Number.isFinite(waited) && waited >= RUNNING_RESULT_WAIT_MS))) {
        setLate(previous => new Set(previous).add(id));
        return;
      }
      next(id);
    };
    const next = (id: string) => {
      const last = asked.current.get(id);
      // A full turn after the last question; a clock that says nothing sensible waits a full turn too.
      const elapsed = last ? Date.now() - last.at : 0;
      const delay = !last ? (latest.current.options.sentHere?.(id) ? RUNNING_RESULT_CHECK_EVERY_MS : 0)
        : Number.isFinite(elapsed) ? Math.max(0, RUNNING_RESULT_CHECK_EVERY_MS - elapsed) : RUNNING_RESULT_CHECK_EVERY_MS;
      clearTimeout(timers.get(id));
      timers.delete(id);
      // The first question about a result left from before goes at once, while the screen opens; later ones wait their turn.
      if (!delay) void ask(id);
      else later(id, delay);
    };
    awaited.forEach(next);
    // A hidden tab or a lost connection skips its turn; coming back asks at once.
    const wake = () => {
      if (canAsk()) awaited.forEach(id => { if (!timers.has(id) && !asking.current.has(id)) next(id); });
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      stopped = true;
      timers.forEach(clearTimeout);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    };
  }, [key]);

  const waitAgain = useCallback((id: string) => {
    asked.current.delete(id);
    setLate(previous => {
      if (!previous.has(id)) return previous;
      const rest = new Set(previous);
      rest.delete(id);
      return rest;
    });
  }, []);

  return { waiting, late, waitAgain };
}
