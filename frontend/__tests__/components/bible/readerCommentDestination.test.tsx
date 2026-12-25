import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { toast } from 'sonner';
import '@testing-library/jest-dom';

import { ReaderCommentDialog } from '@/components/bible/ReaderCommentDialog';
import { CommentDialog } from '@/components/CommentDialog';
import { layParagraphs } from '@/components/bible/commentParagraphs';
import { useVerseCopy } from '@/components/bible/verseCopy/useVerseCopy';
import { DataEngineProvider } from '@/data-engine/react.client';
import { passagesIn } from '@/utils/scriptureReferenceNumbering';
import { documentEngineHarness } from '@test-utils/documentEngineHarness';

import type { BrowserDataEngine } from '@/data-engine/browser.client';
import type { DocumentData } from '@/data-engine/types';
import type { RichMarkdownEditorProps } from '@/components/ui/RichMarkdownEditor';
import type { BookText } from '@/utils/bibleText';
import type { ScriptureReference, StudyNote } from '@/models/models';
import type { BibleId } from '@/utils/bibles';

let mockBrowser: BrowserDataEngine;
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: () => mockBrowser }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));

jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ language: 'en',
  t: (key: string, options?: { title?: string }) => options?.title ? key + ': ' + options.title : key,
}) }));
jest.mock('@/components/ui/RichMarkdownEditor', () => ({
  RichMarkdownEditor: ({ ownedBy, value, onChange, editable }: RichMarkdownEditorProps) =>
    <textarea aria-label="comment-editor" value={ownedBy?.live() ?? value} readOnly={!editable}
      onChange={event => (ownedBy?.emit ?? onChange)?.(event.target.value)} />,
}));
const mockEngine = { uid: 'owner', notes: [] as StudyNote[], commentCollectionReady: true };
jest.mock('@/hooks/useStudyNotesEngine', () => ({ ...jest.requireActual('@/hooks/useStudyNotesEngine'), useStudyNotesEngine: () => mockEngine }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
let mockTarget = { book: 'Romans', chapter: 1, verse: 7 };
jest.mock('@/components/bible/BiblePicker', () => ({
  BookNavigator: ({ onOpen }: { onOpen(book: string, place: { chapter: number; verse: number }): void }) =>
    <button type="button" onClick={() => onOpen(mockTarget.book, mockTarget)}>Choose target place</button>,
}));
const mockTexts = new Map<string, BookText>();
jest.mock('@/components/bible/useBookTexts', () => ({ useBookTexts: () => mockTexts }));

const ruth = JSON.parse(readFileSync(join(__dirname, '../../../public/bible-text/kjv/v1/ruth.json'), 'utf8')) as BookText;
const romans = JSON.parse(readFileSync(join(__dirname, '../../../public/bible-text/kjv/v1/romans.json'), 'utf8')) as BookText;
const originalWords = 'My preserved comment words';
const reference = (book: string, chapter: number, fromVerse: number, toVerse?: number, bible: BibleId = 'kjv'): ScriptureReference =>
  ({ id: 'reference', bible, book, chapter, fromVerse, ...(toVerse === undefined ? {} : { toVerse }) });
type Props = { existing?: ScriptureReference[]; source?: ScriptureReference; owner?: string; ready?: boolean; readerBible?: BibleId };
function Window({ existing = [reference('Romans', 1, 5, 8)], source = reference('Ruth', 1, 1, 3), owner = 'other', ready = true, readerBible = 'kjv' }: Props) {
  const textRef = useRef<HTMLDivElement>(null);
  const copy = useVerseCopy({ textRef, text: ruth, bookId: 'Ruth', bible: readerBible, enabled: true });
  const layout = (book: string) => {
    const laid = layParagraphs(existing.filter(ref => ref.book === book).flatMap((ref, index) =>
      passagesIn(ref, readerBible).map((passage, piece) => ({ id: `target-${index}-${piece}`, owner, passage })))).laid;
    return { laid, bodyOf: () => book === 'Ruth' ? originalWords : 'Target paragraph words' };
  };
  const paragraphs = { laid: layout('Ruth').laid, bodyOf: () => originalWords,
    paragraphsForBook: (book: string) => ready ? layout(book) : null };
  return <ReaderCommentDialog commenting={{ kind: 'edit', id: 'moving' }} setCommenting={jest.fn()} text={ruth}
    bookId="Ruth" bible={readerBible} locale="en" passageOf={() => passagesIn(source, readerBible)[0]}
    onClose={jest.fn()} copy={copy} wide {...paragraphs} />;
}
async function openWindow(props: Props = {}, recoveryReady?: Promise<void>) {
  const { id, ...stored } = mockEngine.notes[0];
  const harness = documentEngineHarness({
    resource: { collection: 'studyNotes', id }, value: stored as unknown as DocumentData,
    metadata: { protocol: 1, generation: 'original', revision: 4, deleted: false },
  });
  mockBrowser = harness.createBrowser();
  if (recoveryReady) {
    const listChoices = mockBrowser.engine.listRecoveryChoices.bind(mockBrowser.engine);
    jest.spyOn(mockBrowser.engine, 'listRecoveryChoices').mockImplementationOnce(async (...args) => {
      await recoveryReady;
      return listChoices(...args);
    });
  }
  render(<DataEngineProvider><Window {...props} /></DataEngineProvider>);
  await screen.findByLabelText('comment-editor');
  return harness;
}

async function moveAndSave() {
  const move = screen.getByRole('button', { name: 'comment.changeVerses' });
  await waitFor(() => expect(move).toBeEnabled());
  fireEvent.click(move);
  fireEvent.click(screen.getByRole('button', { name: 'comment.moveElsewhere' }));
  fireEvent.click(screen.getByRole('button', { name: 'Choose target place' }));
  fireEvent.click(screen.getByRole('button', { name: 'common.done' }));
}
beforeEach(() => {
  window.localStorage.clear(); jest.clearAllMocks();
  mockTarget = { book: 'Romans', chapter: 1, verse: 7 };
  mockTexts.clear(); mockTexts.set('Ruth', ruth); mockTexts.set('Romans', romans);
  mockEngine.notes = [{ id: 'moving', userId: 'owner', type: 'comment', content: originalWords,
    scriptureRefs: [reference('Ruth', 1, 1, 3)], tags: [], createdAt: '', updatedAt: '', isDraft: false, rev: { note: 4 } }];
});

it('refuses a moved paragraph crossing a paragraph in the destination book and retains its words', async () => {
  const harness = await openWindow();
  await moveAndSave();
  expect(toast.error).toHaveBeenCalledWith('comment.placeCrosses: Target paragraph words');
  expect(harness.transport.send).not.toHaveBeenCalled();
  expect(screen.getByLabelText('comment-editor')).toHaveValue(originalWords);
});
it('refuses a third paragraph level in another book', async () => {
  mockTarget.verse = 8;
  const harness = await openWindow({ existing: [reference('Romans', 1, 5, 14), reference('Romans', 1, 7, 12)] });
  await moveAndSave();
  expect(toast.error).toHaveBeenCalledWith('comment.pick.deep');
  expect(harness.transport.send).not.toHaveBeenCalled();
});
it('checks the destination pieces in the reader Bible while preserving the authored Bible', async () => {
  mockTarget = { book: 'Romans', chapter: 16, verse: 24 };
  const source = reference('Ruth', 1, 1, 4);
  mockEngine.notes[0].scriptureRefs = [source];
  const harness = await openWindow({ source, readerBible: 'rst', existing: [reference('Romans', 14, 23, 25, 'rst')] });
  await moveAndSave();
  expect(toast.error).toHaveBeenCalledWith('comment.placeCrosses: Target paragraph words');
  expect(harness.transport.send).not.toHaveBeenCalled();
  expect(harness.server.value?.scriptureRefs).toEqual([source]);
});
it('waits for a known comment collection before deciding that a destination paragraph is free', async () => {
  const harness = await openWindow({ ready: false });
  await moveAndSave();
  expect(toast.error).toHaveBeenCalledWith('comment.pick.unavailable');
  expect(harness.transport.send).not.toHaveBeenCalled();
});
it('keeps the existing same-book rule', async () => {
  mockTarget = { book: 'Ruth', chapter: 1, verse: 7 };
  const harness = await openWindow({ existing: [reference('Ruth', 1, 5, 8)] });
  await moveAndSave();
  expect(toast.error).toHaveBeenCalledWith('comment.placeCrosses: My preserved comment words');
  expect(harness.transport.send).not.toHaveBeenCalled();
});
it('allows a noncrossing paragraph in another book after checking for drafts', async () => {
  mockTarget.verse = 10;
  let releaseRecovery!: () => void;
  const recoveryReady = new Promise<void>(resolve => { releaseRecovery = resolve; });
  try {
    const harness = await openWindow({}, recoveryReady);
    expect(screen.getByRole('button', { name: 'comment.changeVerses' })).toBeDisabled();
    const saving = moveAndSave();
    releaseRecovery();
    await saving;
    await waitFor(() => expect(harness.server.value?.scriptureRefs).toEqual([
      expect.objectContaining({ book: mockTarget.book, chapter: mockTarget.chapter, fromVerse: mockTarget.verse }),
    ]));
    expect(harness.transport.send).toHaveBeenCalledTimes(1);
    expect(harness.server.value?.content).toBe(originalWords);
    expect(toast.error).not.toHaveBeenCalled();
  } finally { releaseRecovery(); }
});
it('excludes every destination piece owned by the comment being moved', async () => {
  const harness = await openWindow({ owner: 'moving' });
  await moveAndSave();
  await waitFor(() => expect(harness.server.value?.scriptureRefs).toEqual([
    expect.objectContaining({ book: mockTarget.book, chapter: mockTarget.chapter, fromVerse: mockTarget.verse }),
  ]));
  expect(harness.transport.send).toHaveBeenCalledTimes(1);
  expect(harness.server.value?.content).toBe(originalWords);
  expect(toast.error).not.toHaveBeenCalled();
});
it('allows a single verse even when the paragraph collection is not ready', async () => {
  const source = reference('Ruth', 1, 1);
  mockEngine.notes[0].scriptureRefs = [source];
  const harness = await openWindow({ source, ready: false });
  await moveAndSave();
  await waitFor(() => expect(harness.server.value?.scriptureRefs).toEqual([
    expect.objectContaining({ book: mockTarget.book, chapter: mockTarget.chapter, fromVerse: mockTarget.verse }),
  ]));
  expect(harness.transport.send).toHaveBeenCalledTimes(1);
  expect(harness.server.value?.content).toBe(originalWords);
  expect(toast.error).not.toHaveBeenCalled();
});
// Live check 2026-12-25: pulled back to its saved verses the draft was clean, older copies were looked for anew, and the
// ruler left from under the finger while they were — the next pull was lost.
it('keeps the ruler while older drafts are looked for again after the verses come back to their saved place', async () => {
  await openWindow();
  const pencil = screen.getByRole('button', { name: 'comment.changeVerses' });
  await waitFor(() => expect(pencil).toBeEnabled());
  fireEvent.click(pencil);
  const ruler = screen.getByTestId('verse-ruler');
  const looked = jest.spyOn(mockBrowser.engine, 'listRecoveryChoices').mockImplementation(() => new Promise(() => undefined));
  const last = () => screen.getByRole('slider', { name: 'comment.ruler.last' });
  fireEvent.keyDown(last(), { key: 'ArrowRight' });
  expect(screen.getByTestId('comment-moved')).toBeInTheDocument();
  fireEvent.keyDown(last(), { key: 'ArrowLeft' });
  await waitFor(() => expect(looked).toHaveBeenCalled());
  expect(screen.queryByTestId('comment-moved')).not.toBeInTheDocument();
  expect(ruler).toBeInTheDocument();
});

// Codex review, 2026-12-25: Studies' window has no switch «comment | paragraph», and a comment stretched there over another
// paragraph was saved: its kind, never chosen, counted as a comment's on save and as a paragraph's in the reader.
it('refuses in Studies too a comment stretched across another paragraph', async () => {
  mockEngine.notes.push({ ...mockEngine.notes[0], id: 'other', content: 'Other paragraph', scriptureRefs: [reference('Ruth', 1, 4, 8)] });
  const { id, ...stored } = mockEngine.notes[0];
  const harness = documentEngineHarness({
    resource: { collection: 'studyNotes', id }, value: stored as unknown as DocumentData,
    metadata: { protocol: 1, generation: 'original', revision: 4, deleted: false },
  });
  mockBrowser = harness.createBrowser();
  render(<DataEngineProvider><CommentDialog target={{ kind: 'edit', id }} place="Ruth 1:1-3" onClose={jest.fn()} /></DataEngineProvider>);
  await screen.findByLabelText('comment-editor');
  const pencil = screen.getByRole('button', { name: 'comment.changeVerses' });
  await waitFor(() => expect(pencil).toBeEnabled());
  fireEvent.click(pencil);
  const last = screen.getByRole('slider', { name: 'comment.ruler.last' });
  fireEvent.keyDown(last, { key: 'ArrowRight' });
  fireEvent.keyDown(last, { key: 'ArrowRight' });
  fireEvent.click(screen.getByRole('button', { name: 'common.done' }));
  expect(await screen.findByText('comment.placeCrosses: Other paragraph')).toBeInTheDocument();
  expect(harness.transport.send).not.toHaveBeenCalled();
});

// Codex review, 2026-12-25: «Готово» pressed by another finger saved the place before the one under the first.
it('does not save while the verses are under the finger', async () => {
  await openWindow();
  const pencil = screen.getByRole('button', { name: 'comment.changeVerses' });
  await waitFor(() => expect(pencil).toBeEnabled());
  fireEvent.click(pencil);
  const pointer = (type: string, clientX: number) => Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX }), { pointerId: 1 });
  fireEvent(screen.getByTestId('ruler-band'), pointer('pointerdown', 100));
  fireEvent(window, pointer('pointermove', 200));
  await waitFor(() => expect(screen.getByRole('button', { name: 'common.done' })).toBeDisabled());
  fireEvent(window, pointer('pointerup', 200));
  await waitFor(() => expect(screen.getByRole('button', { name: 'common.done' })).toBeEnabled());
});
