/** Why the browser was asked to keep this site's storage: the app opened from its icon, or work whose only copy is on this device. */
export type AskedFor = 'launch' | 'work';
/** `already` — promised before, not asked again; `waiting` — it has not answered. */
export type StorageAnswer = 'already' | 'granted' | 'refused' | 'unsupported' | 'failed' | 'waiting';

/** The last request since the page was loaded (`keepStorage.ts`), for the technical report; null — none was made. */
let last: { for: AskedFor; at: string; answer: StorageAnswer } | null = null;

/** Notes a request; the returned function notes its answer. */
export function noteStorageRequest(reason: AskedFor): (answer: StorageAnswer) => void {
  const mine: NonNullable<typeof last> = { for: reason, at: new Date().toISOString(), answer: 'waiting' };
  last = mine;
  return (answer) => { mine.answer = answer; };
}

export const storagePromise = () => last && { ...last };
