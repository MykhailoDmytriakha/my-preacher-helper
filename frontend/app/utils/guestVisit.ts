/*
 * A VISIT WITHOUT AN ACCOUNT (the owner, 2026-12-26: a link to a verse opens the Bible for anyone, «только все защищено»).
 * The pages a guest may open are named in one place (`isOpenToGuests`); every other private page still asks to sign in.
 *
 * While a visit lasts, what belongs to a person on this device — the trail of places, the search history, the last place
 * read — is neither shown nor written: the guest may sit at a computer somebody has signed out of. The visit has its own
 * copy in the page's memory, gone with it. A screen asks `hooks/useGuestVisit.ts` to leave out the doors that need an account;
 * the server refuses those requests by itself (`api/auth/requireAuthenticatedUid.server.ts`).
 *
 * No React here: the root layout, drawn on the server, reaches this module through `components/bible/beside/frame.ts`.
 */
const OPEN_TO_GUESTS: ReadonlySet<string> = new Set(['/bible']);

export const isOpenToGuests = (pathname: string | null | undefined): boolean =>
  OPEN_TO_GUESTS.has((pathname ?? '').replace(/(.)\/$/, '$1'));

let visiting = false;
const listeners = new Set<() => void>();
const forgetters = new Set<() => void>();

const turn = (on: boolean): void => {
  if (visiting === on) return;
  visiting = on;
  // Nothing in the page's memory passes between a guest and the person signed in before or after.
  forgetters.forEach((forget) => forget());
  listeners.forEach((listener) => listener());
};

/** Starts the visit; returns its end. */
export function beginGuestVisit(): () => void {
  turn(true);
  return () => turn(false);
}

export const isGuestVisit = (): boolean => visiting;

/** A store of the page's memory that holds something of the person's: cleared as a visit starts and as it ends. */
export function forgetBetweenVisits(forget: () => void): void {
  forgetters.add(forget);
}

/** Hears a visit start and end (`hooks/useGuestVisit.ts`). */
export const subscribeGuestVisit = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
