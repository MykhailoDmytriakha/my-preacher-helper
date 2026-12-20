import { request } from '@test-utils/checkpointFixtures';
import { documentEngineHarness } from '@test-utils/documentEngineHarness';

import { StudyNoteListReplay } from '../collectionDraft';
import { collectionDocumentViews } from '../collectionView';
import { advanceResourceSnapshot } from '../protocol';
import { DataSession } from '../session';

import type { CommitRequest } from '../commits';
import type { ResourceSnapshot } from '../types';

jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));

const opening: ResourceSnapshot = {
  resource: { collection: 'studyNotes', id: 'note' },
  metadata: { protocol: 1, generation: 'g', revision: 1, deleted: false },
  value: { userId: 'owner', title: 'Opening', content: 'First', tags: [], scriptureRefs: [] },
};

function setup() {
  const h = documentEngineHarness(opening);
  const browser = h.createBrowser({ withCollections: true });
  const { engine } = browser;
  engine.setOnline(false);
  engine.setOwner('owner');
  const rows: CommitRequest[] = Array.from({ length: 24 }, (_, i) => {
    const value = { ...opening.value, content: 'words ' + i };
    return { ...request('edit-' + i, 'writer', i + 1), baseline: opening, working: opening,
      predecessor: i ? 'edit-' + (i - 1) : null, initialized: i === 0, value, intended: value };
  });
  const change = (i: number, fields: Partial<CommitRequest>) => {
    rows[i] = { ...rows[i], ...fields, revision: rows[i].revision + 1 };
  };
  // Isolate list notifications from the background queue's own delivery schedule.
  h.commits.listForCollection = async () => JSON.parse(JSON.stringify(rows));
  let snapshot = opening;
  const accept = (i: number, title = 'From phone') => {
    const { id, value } = rows[i];
    snapshot = advanceResourceSnapshot(snapshot, { ...value, title }, id, ['title', 'content']);
    change(i, { state: 'acknowledged', initialized: true, result: { kind: 'acknowledged', operationId: id, snapshot } });
  };
  const read = async () => (await engine.readCollection('studyNotes')).documents!;
  return { accept, read, rows, change, browser };
}

// BUG-20261213-long-offline-queue-reread-on-every-write. Count the words, including
// a copy of an individual document, not just calls that serialize an entire checkpoint.
it('does not copy an earlier text for each appended Save, even with another note in the list', () => {
  const { rows, change, browser } = setup();
  const replay = new StudyNoteListReplay();
  const other = { ...opening, resource: { ...opening.resource, id: 'another' } };
  const second = { ...request('other-save', 'another-editor'), baseline: other, working: other };
  const list = (length: number) => collectionDocumentViews('owner', 'studyNotes', [opening, other],
    [...rows.slice(0, length), second], [], replay);
  const marker = 'An older paragraph that has since been removed';
  change(3, { value: { ...opening.value, content: marker } });
  try {
    const [first] = list(12);
    first.value!.content = 'Changed by the reader';
    const stringify = JSON.stringify;
    let copies = 0;
    const spy = jest.spyOn(JSON, 'stringify').mockImplementation(((...args: Parameters<typeof stringify>) => {
      const text = stringify(...args);
      if (text?.includes(marker)) copies++;
      return text;
    }) as typeof stringify);
    try {
      for (let length = 13; length <= rows.length; length++) {
        const [note, another] = list(length);
        expect(note.value?.content).toBe('words ' + (length - 1));
        expect(another.value?.content).toBe('other-save');
      }
    } finally { spy.mockRestore(); }
    expect(copies).toBe(0);
  } finally { browser.dispose(); }
});

it('keeps new words from another tab under the same Save id and isolates the previous copy', () => {
  const { rows, change, browser } = setup();
  const replay = new StudyNoteListReplay();
  const read = () => replay.read('owner', opening.resource, rows.slice())!;
  try {
    const before = read();
    change(3, { value: { ...opening.value, content: 'From another tab' } });
    const after = read();
    expect(after.pending['edit-3'].value?.content).toBe('From another tab');
    expect(before.pending['edit-3'].value?.content).toBe('words 3');
    expect(Object.isFrozen(rows[3].value)).toBe(false);
    after.draft!.content = 'Changed by the reader';
    delete after.pending['edit-3'];
    expect(read().draft?.content).toBe('words 23');
    expect(read().pending['edit-3'].value?.content).toBe('From another tab');
  } finally { browser.dispose(); }
});

it('keeps a deletion addressable until confirmed and then drops the previously listed words', () => {
  const { rows, change, accept, browser } = setup();
  const replay = new StudyNoteListReplay();
  const read = () => collectionDocumentViews('owner', 'studyNotes', [opening], rows.slice(0, 2), [], replay)[0];
  try {
    expect(read().value?.content).toBe('words 1');
    change(1, { value: null, intended: null, madeAfter: [rows[0].id] });
    expect(read()).toMatchObject({ pending: true, deleting: true });
    accept(0);
    const deleted = { ...opening, metadata: { ...opening.metadata!, revision: 3, deleted: true }, value: null };
    change(1, { state: 'acknowledged', result: { kind: 'acknowledged', operationId: rows[1].id, snapshot: deleted } });
    expect(read()).toMatchObject({ pending: false, deleting: false, value: null });
  } finally { browser.dispose(); }
});

// BUG-20261219-long-note-queue-slow-after-reconnect. The list refreshes for the
// collection feed as well as for each local Save and its receipt.
it('applies each accepted edit once across list refreshes and the next receipts', async () => {
  const { accept, read, browser, rows } = setup();
  const apply = jest.spyOn(DataSession.prototype, 'applyCommit');
  try {
    for (let i = 0; i < 16; i++) {
      accept(i);
      const [row] = await read();
      expect(row.value).toMatchObject({ title: 'From phone', content: 'words 23' });
      expect(row.pending).toBe(true);
      // A list consumer cannot mutate a later projection.
      row.value!.content = 'Changed by the reader';
      const next = await browser.engine.peekCollectionCached('studyNotes');
      expect(next.documents![0].value?.content).toBe('words 23');
    }
    expect(apply.mock.calls.filter(([item]) => item.state === 'acknowledged')).toHaveLength(16);
    // New replies must not replay the whole waiting suffix on every refresh.
    expect(apply.mock.calls.filter(([item]) => item.state === 'queued')).toHaveLength(0);
    expect(await read()).toEqual(collectionDocumentViews('owner', 'studyNotes', [opening], rows));
  } finally { apply.mockRestore(); browser.dispose(); }
});

// BUG-20261219-long-note-queue-slow-after-reconnect. Queue delivery writes each
// answer and later retires its journal entry in another request revision.
it('does not replay the accepted prefix to retire each journal entry', async () => {
  const { accept, read, browser, rows, change } = setup();
  const apply = jest.spyOn(DataSession.prototype, 'applyCommit');
  try {
    for (let i = 0; i < 16; i++) {
      accept(i);
      change(i, { unfinalized: [rows[i].id] });
      const before = await read();
      change(i, { unfinalized: [] });
      expect(await read()).toEqual(before);
    }
    expect(apply.mock.calls.filter(([row]) => row.state === 'acknowledged')).toHaveLength(16);
    expect(await read()).toEqual(collectionDocumentViews('owner', 'studyNotes', [opening], rows));
  } finally { apply.mockRestore(); browser.dispose(); }
});

it('rebuilds the note if finalization also brings a newer confirmed title', async () => {
  const { accept, read, browser, rows, change } = setup();
  try {
    accept(0);
    change(0, { unfinalized: [rows[0].id] });
    expect((await read())[0].value?.title).toBe('From phone');
    const saved = rows[0].result!;
    if (saved.kind !== 'acknowledged') throw new Error('Missing note receipt');
    const snapshot = advanceResourceSnapshot(saved.snapshot, { ...saved.snapshot.value, title: 'Changed later' }, 'phone', ['title']);
    change(0, { unfinalized: [], result: { ...saved, snapshot } });
    const listed = await read();
    expect(listed[0].value).toMatchObject({ title: 'Changed later', content: 'words 23' });
    expect(listed).toEqual(collectionDocumentViews('owner', 'studyNotes', [opening], rows));
  } finally { browser.dispose(); }
});

it('tracks the exact pending rename through later typing and preparation, then retires it on receipt', async () => {
  const { rows, accept, read, change, browser } = setup();
  try {
    for (let i = 1; i < rows.length; i++) {
      const value = { ...rows[i].value, title: 'New title' };
      change(i, { value, intended: value });
    }
    const rename = { before: { exists: true as const, value: 'Opening' },
      after: { exists: true as const, value: 'New title' }, observedRevision: 1, time: null };
    change(1, { studyNoteTitleAction: rename });
    expect((await read())[0].submittedTitle).toEqual({ title: 'New title', generation: 'g', requestId: 'edit-1', revision: 1 });
    accept(0, 'Opening');
    await read();
    change(1, { state: 'prepared', studyNoteTitleAction: { ...rename, observedRevision: 2 } });
    const listed = await read();
    expect(listed).toEqual(collectionDocumentViews('owner', 'studyNotes', [opening], rows));
    expect(listed[0].submittedTitle).toMatchObject({ requestId: 'edit-1', revision: 2 });
    accept(1, 'New title');
    const [saved] = await read();
    expect(saved.submittedTitle).toBeUndefined();
    expect(saved.value).toMatchObject({ title: 'New title', content: 'words 23' });
  } finally { browser.dispose(); }
});

it('agrees with a fresh replay when an earlier receipt, later words or an answer changes', async () => {
  const { rows, accept, read, change, browser } = setup();
  const compare = async () => {
    const listed = await read();
    expect(listed).toEqual(collectionDocumentViews('owner', 'studyNotes', [opening], rows));
  };
  try {
    // A single independent title change arrives with a newer revision of the last receipt.
    for (let i = 0; i < 8; i++) { accept(i, 'Opening'); await compare(); }
    accept(7, 'Newer answer');
    await compare();
    expect((await read())[0].value?.title).toBe('Newer answer');
    change(23, { value: { ...rows[23].value, content: 'Typed after reopening' } });
    await compare();
    expect((await read())[0].value?.content).toBe('Typed after reopening');
    change(9, { predecessor: rows[7].id });
    await compare();
    expect((await read())[0].needsAttention).toBe(true);
    change(9, { predecessor: rows[8].id });
    await compare();
    change(8, { state: 'refused', result: { kind: 'refused', operationId: rows[8].id, code: 'decision-changed' } });
    await compare();
    expect((await read())[0].needsAttention).toBe(true);
  } finally { browser.dispose(); }
});

it('publishes a fresh list after leaving the account and after the last reply', async () => {
  const { accept, read, browser, rows } = setup();
  try {
    accept(0);
    expect((await read())[0].pending).toBe(true);
    browser.engine.setOwner('another');
    expect((await browser.engine.peekCollectionCached('studyNotes')).documents).toEqual([]);
    browser.engine.setOwner('owner');
    expect((await read())[0].value?.content).toBe('words 23');
    for (let i = 1; i < rows.length; i++) accept(i);
    const [saved] = await read();
    expect(saved.pending).toBe(false);
    expect(saved.value).toMatchObject({ content: 'words 23', title: 'From phone' });
  } finally { browser.dispose(); }
});

it('preserves the comparison when two different titles arrive during a chain of body edits', async () => {
  const { accept, read, browser, rows } = setup();
  try {
    for (let i = 0; i < 8; i++) { accept(i); await read(); }
    accept(7, 'Another title');
    const listed = await read();
    expect(listed).toEqual(collectionDocumentViews('owner', 'studyNotes', [opening], rows));
    expect(listed[0].acknowledged?.value?.title).toBe('Another title');
    expect(listed[0].value).toMatchObject({ content: 'words 23', title: 'From phone' });
    expect(listed[0].needsAttention).toBe(true);
  } finally { browser.dispose(); }
});
