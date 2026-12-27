/**
 * Chrome and Safari decide by themselves, without a word to the person. Firefox asks them, in the middle of their work and
 * about something they did not do, so there the request is not made.
 */
const asksThePerson = () => /\bFirefox\//.test(navigator.userAgent);

async function ask(): Promise<void> {
  const storage = navigator.storage as StorageManager | undefined;
  if (typeof storage?.persist !== 'function' || asksThePerson()) return;
  if (await storage.persisted?.()) return;
  await storage.persist();
}

/** Asks the browser to promise it will not clear this site's storage; for work whose only copy is on this device. */
export function askToKeepStorage(): void {
  void ask().catch(() => undefined);
}
