import fs from 'fs';
import path from 'path';

import { applicationFiles } from './firestoreBoundary';

/**
 * FREEZE DIRECT-WRITE DEBT IN THE LEGACY PATH.
 *
 * New domain code uses the public DataEngine API (app/data-engine/README.md).
 * The engine boundary tests enforce that path. The helpers described below belong
 * to the remaining legacy implementation; this test does not authorize new callers.
 *
 * The bug this exists to stop has been fixed by hand five times in five places: a laptop
 * holding yesterday's copy writes over what a phone stored a minute ago, and the paragraph
 * is gone with nothing reported anywhere. Every fix was correct and none of them generalised,
 * because the next writer was written the same way as the last — by copying a neighbour.
 *
 * So the rule is structural rather than remembered:
 *
 *   `conflictSafeUpdate(...)` — compares what the caller started from, writes or REFUSES,
 *                              queues the intent when there is no connection.
 *
 * (Its unguarded siblings `revisionedUpdate` and `revisionedBatch` were removed on 2026-10-13
 * with the last legacy writers; collections on the data engine write through the engine.)
 *
 * A bare `updateDoc`/`setDoc` is neither, so it silently opts out of both. This test cannot
 * migrate the writers that predate the rule, and pretending otherwise would either fail from
 * day one or be deleted by the first person it inconvenienced. It does the one thing that
 * actually holds: it FREEZES the debt. Every remaining direct write is counted here, and the
 * numbers may only go down.
 *
 * Out of scope on purpose: `addDoc` and `deleteDoc`, which create and remove whole documents
 * rather than replacing fields inside one, and `app/api/**`, which is the server side running
 * the Admin SDK — a different module with a different concurrency story.
 *
 * ⚠️ WHAT THIS CANNOT SEE, and it matters that the limit is written down rather than assumed.
 * The check is textual, so a writer reached through an alias (`import { updateDoc as write }`)
 * or built at runtime slips past it. `writeBatch` and `runTransaction` are counted below for
 * exactly that reason — adversarial review found `seriesMembership.client.ts` writing through a
 * batch while this test stayed green, which is the failure mode of a guard nobody re-checks.
 */

const APP_ROOT = path.join(__dirname, '..', '..', 'app');

/**
 * Direct writes that predate the rule, by file. Lower a number when you migrate one; the
 * test tells you when a number is too high. Never raise one — a new direct write means the
 * writer has no answer to "what happens when the other device saved first".
 */
const FROZEN_DIRECT_WRITES: Record<string, number> = {
  // The interface itself: the guarded transaction and its offline fallback.
  'services/conflictSafeUpdate.client.ts': 2,
  // A cross-series move, deliberately all-or-nothing — and invisible to this test until
  // `writeBatch` was added to what it looks for.
  // Server-side counters, on documents no editor competes for.
  'services/rateLimit.server.ts': 2,
  'services/usageLimits.server.ts': 2,
  // The map of words, the server's own (README.md here, 2026-12-20): no person edits it, and an answer that comes after another
  // is joined to it inside the transaction.
  'services/bibleWordSenses.server.ts': 2,
};

/**
 * Counting `writeBatch(` and `runTransaction(` alone counts DOORS, not writes: adding one more
 * `batch.update(...)` inside a batch that already exists leaves the number unchanged and the
 * gate green, which is how a new last-write-wins writer would walk straight past it. The
 * mutations inside are counted too, so the budget moves whenever the number of document writes
 * moves — which is the thing the rule is actually about.
 */
const DIRECT_WRITE =
  /\b(?:updateDoc|setDoc|writeBatch|runTransaction)\s*\(|\b(?:batch|tx|transaction)\.(?:update|set)\s*\(/g;

function countDirectWrites(): Record<string, number> {
  const counts: Record<string, number> = {};
  applicationFiles(APP_ROOT).forEach((file) => {
    const relative = path.relative(APP_ROOT, file);
    if (relative.startsWith('api' + path.sep)) return;
    // The receipt transaction is the new canonical adapter; its boundary is type-checked
    // by dataEngineBoundary.test.ts and its atomic behavior by emulator.integration.test.ts.
    if (relative === 'data-engine/server.ts' || relative === 'data-engine/legacyBoundary.server.ts') return;
    const found = (fs.readFileSync(file, 'utf8').match(DIRECT_WRITE) ?? []).length;
    if (found > 0) counts[relative] = found;
  });
  return counts;
}

describe('every document write goes through the conflict-safe interface', () => {
  const counts = countDirectWrites();

  it('adds no new file that writes Firestore directly', () => {
    const newcomers = Object.keys(counts).filter((file) => !(file in FROZEN_DIRECT_WRITES));
    expect({
      newcomers,
      how: 'Write through the data engine (data-engine/react.client.tsx); a collection outside it uses conflictSafeUpdate in services/conflictSafeUpdate.client.ts.',
    }).toEqual({ newcomers: [], how: expect.any(String) });
  });

  it('adds no new direct write to a file that already has some', () => {
    const grown = Object.entries(counts)
      .filter(([file, found]) => file in FROZEN_DIRECT_WRITES && found > FROZEN_DIRECT_WRITES[file])
      .map(([file, found]) => `${file}: ${FROZEN_DIRECT_WRITES[file]} allowed, ${found} found`);
    expect(grown).toEqual([]);
  });

  /**
   * The budget has to shrink as writers migrate, or it stops meaning anything: a number left
   * standing above the truth is room for a new direct write that nobody would notice.
   */
  it('keeps the frozen numbers honest as writers migrate', () => {
    const stale = Object.entries(FROZEN_DIRECT_WRITES)
      .filter(([file, allowed]) => (counts[file] ?? 0) < allowed)
      .map(([file, allowed]) => `${file}: lower to ${counts[file] ?? 0} (was ${allowed})`);
    expect(stale).toEqual([]);
  });
});
