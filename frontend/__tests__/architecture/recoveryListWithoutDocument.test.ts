import fs from 'node:fs';
import path from 'node:path';

import { applicationFiles } from './firestoreBoundary';

/**
 * A RECOVERY LIST WITHOUT A DOCUMENT IS FOR CREATIONS OF ONE COLLECTION ONLY.
 *
 * `engine.listRecoveryChoices()` called without a document does not wait for the delivery journal of any one
 * document: a library page must not hang on a council it is not about (`engine.test.ts`, «uses the durable journal
 * before suppressing a prepared council copy»). The price: such a list may still hold the copy of a document whose
 * save is already on its way, which the same call with the document would hide. The two list pages that call it pay
 * nothing — each keeps only unconfirmed creations of its own collection, and an existing document's copy never
 * reaches them. A new caller without a document would show copies that are already being sent
 * (BUG-20261204-council-reopened-queue-shows-superseded-title): name the document, or check which copies it shows
 * and add it here with the filter that makes it safe.
 */
const appRoot = path.join(__dirname, '..', '..', 'app');
const CALLERS: Record<string, string> = {
  '(pages)/(private)/groups/page.tsx': 'groups',
  '(pages)/(private)/series/page.tsx': 'series',
};
const WITHOUT_DOCUMENT = /\bengine\.listRecoveryChoices\(\s*\)/;

describe('the recovery list without a document', () => {
  const callers = applicationFiles(appRoot)
    .map(file => ({ file: path.relative(appRoot, file).split(path.sep).join('/'), text: fs.readFileSync(file, 'utf8') }))
    .filter(({ text }) => WITHOUT_DOCUMENT.test(text));

  it('is called only by the list pages that keep creations of their own collection', () => {
    expect(callers.map(({ file }) => file).sort()).toEqual(Object.keys(CALLERS).sort());
  });

  it.each(Object.entries(CALLERS))('%s keeps only unconfirmed creations of %s', (file, collection) => {
    const text = fs.readFileSync(path.join(appRoot, file), 'utf8');
    const filters = text.match(/listRecoveryChoices\(\s*\)\)\.filter\(entry =>[\s\S]*?\.map\(/g) ?? [];
    expect(filters).toHaveLength(1);
    expect(filters[0]).toContain(`entry.record.checkpoint.confirmed.resource.collection === '${collection}'`);
    expect(filters[0]).toContain('entry.record.checkpoint.confirmed.value === null');
    // The choice taken from the list is looked up again in the same collection.
    expect(text).toContain(`entry.id === id && entry.record.checkpoint.confirmed.resource.collection === '${collection}'`);
  });
});
