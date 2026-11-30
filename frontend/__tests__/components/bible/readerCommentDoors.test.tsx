import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';

import { useVerseCopy } from '@/components/bible/verseCopy/useVerseCopy';
import { DataEngineProvider } from '@/data-engine/react.client';
import type React from 'react';

import { ReaderCommentDialog, useCommentDoors, useReaderCommenting } from '@/components/bible/ReaderCommentDialog';
import { passageCovers } from '@/utils/scriptureUsage';
import { passagesIn, type Passage } from '@/utils/scriptureReferenceNumbering';
import { verseWords, type BookText } from '@/utils/bibleText';
import { documentEngineHarness } from '@test-utils/documentEngineHarness';

import type { BrowserDataEngine } from '@/data-engine/browser.client';
import type { DocumentData } from '@/data-engine/types';
import type { RichMarkdownEditorProps } from '@/components/ui/RichMarkdownEditor';
import type { ScriptureReference, StudyNote } from '@/models/models';
import type { BibleId } from '@/utils/bibles';
import type { MinePlace } from '@/components/bible/useBookUsage';

let mockBrowser: BrowserDataEngine;
jest.mock('idb-keyval', () => ({ createStore: jest.fn() }));
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: () => mockBrowser }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'qa-owner' }, loading: false }) }));

jest.mock('@/components/ui/RichMarkdownEditor', () => ({
  RichMarkdownEditor: ({ ownedBy, value, onChange, placeholder, editable = true }: RichMarkdownEditorProps) => (
    <textarea aria-label="comment-editor" placeholder={placeholder} value={ownedBy?.live() ?? value} readOnly={!editable}
      onChange={event => (ownedBy?.emit ?? onChange)?.(event.target.value)} />
  ),
}));

const mockEngine = { uid: 'qa-owner', notes: [] as StudyNote[], commentCollectionReady: true };
jest.mock('@/hooks/useStudyNotesEngine', () => ({ ...jest.requireActual('@/hooks/useStudyNotesEngine'), useStudyNotesEngine: () => mockEngine }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('@/components/bible/useBookTexts', () => ({
  useBookTexts: (books: string[], bible: BibleId) => books.includes('Romans')
    ? new Map([['Romans', bible === 'rst' ? rstRomans : kjvRomans]]) : new Map(),
}));
jest.mock('@/utils/bibleText', () => ({ ...jest.requireActual('@/utils/bibleText'), fetchBookText: jest.fn(() => new Promise(() => undefined)) }));
jest.mock('@/components/bible/search/BibleSearch', () => ({ BibleSearch: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
jest.mock('@locales/useTranslation', () => {
  const actual = jest.requireActual('@locales/useTranslation');
  const english = require('../../../locales/en/translation.json');
  return {
    ...actual,
    useTranslation: () => {
      const result = actual.useTranslation();
      return {
        ...result,
        t: (key: string, options?: { place?: string }) => (key === 'comment.title' || key === 'comment.titleParagraph'
          ? english.comment[key === 'comment.title' ? 'title' : 'titleParagraph'].replace('{{place}}', options?.place ?? '')
          : result.t(key, options)),
      };
    },
  };
});

const rstRomans = JSON.parse(readFileSync(join(__dirname, '../../../public/bible-text/rst/v1/romans.json'), 'utf8')) as BookText;
const kjvRomans = JSON.parse(readFileSync(join(__dirname, '../../../public/bible-text/kjv/v1/romans.json'), 'utf8')) as BookText;
const laterKjvReference = { id: 'romans-kjv-reference', bible: 'kjv' as const, book: 'Romans', chapter: 16, fromVerse: 24, toVerse: 27 };
const wholeChapterReference = { id: 'romans-whole-reference', bible: 'rst' as const, book: 'Romans', chapter: 14, toChapter: 14 };
const originalBody = 'QA223 retained comment words.';

const storedComment = (reference: ScriptureReference): StudyNote => ({
  id: 'qa223-comment', userId: 'qa-owner', type: 'comment', content: originalBody, scriptureRefs: [reference], tags: [],
  createdAt: '', updatedAt: '', isDraft: false, rev: { note: 7 },
});

function ReaderDoorsHarness({ wholeChapter = false, canSwitchBible = false }: { wholeChapter?: boolean; canSwitchBible?: boolean }) {
  const [bible, setBible] = useState<BibleId>('rst');
  const bookId = 'Romans';
  const reference = wholeChapter ? wholeChapterReference : laterKjvReference;
  const projected = passagesIn(reference, bible);
  const { commenting, setCommenting, close } = useReaderCommenting(bookId, bible);
  const commentOn = (chapter: number, verse: number | null) => projected.some((passage) => (verse === null
    ? passage.fromVerse === undefined && passage.chapter <= chapter && chapter <= passage.toChapter
    : passage.chapter === chapter && passage.fromVerse === verse)) ? 'qa223-comment' : undefined;
  const commentPassage = (id: string, at: MinePlace): Passage | undefined => (id === 'qa223-comment'
    ? projected.find((passage) => (at.verse === null
      ? passage.fromVerse === undefined && passage.chapter <= at.chapter && at.chapter <= passage.toChapter
      : passageCovers(passage, at.chapter, at.verse)))
    : undefined);
  const doors = useCommentDoors({ ready: true, commentOn, commentPassage, setCommenting, bookId, bible });
  const text = bible === 'rst' ? rstRomans : kjvRomans;
  const textRef = useRef<HTMLElement>(null);
  const copy = useVerseCopy({ textRef, text, bible, bookId, enabled: true });
  const passageOf = (id: string) => id === 'qa223-comment' ? projected[0] : undefined;

  return (
    <>
      {wholeChapter
        ? <button type="button" onClick={() => doors.chapter?.open(14)}>Open chapter comment</button>
        : <button type="button" onClick={() => doors.verse?.open({ chapter: 16, verse: 24 })}>Open verse comment</button>}
      {canSwitchBible ? <button type="button" onClick={() => setBible('kjv')}>Switch reader Bible</button> : null}
      <ReaderCommentDialog commenting={commenting} text={text} bookId={bookId} bible={bible} locale="en" passageOf={passageOf} onClose={close} setCommenting={setCommenting} copy={copy} wide paragraphsForBook={() => ({ laid: [], bodyOf: () => originalBody })} />
    </>
  );
}

function renderReader(props: React.ComponentProps<typeof ReaderDoorsHarness> = {}) {
  const { id, ...stored } = mockEngine.notes[0];
  const harness = documentEngineHarness({
    resource: { collection: 'studyNotes', id }, value: stored as unknown as DocumentData,
    metadata: { protocol: 1, generation: 'original', revision: 7, deleted: false },
  });
  mockBrowser = harness.createBrowser();
  render(<DataEngineProvider><ReaderDoorsHarness {...props} /></DataEngineProvider>);
  return harness;
}

beforeEach(() => {
  mockEngine.notes = [storedComment(laterKjvReference)];
  window.localStorage.clear();
});

describe('reader comment doors preserve the selected displayed passage', () => {
  it('opens an existing multi-piece comment at its later RST verse-menu occurrence', async () => {
    const user = userEvent.setup();
    const harness = renderReader();
    await user.click(screen.getByRole('button', { name: 'Open verse comment' }));

    const dialog = await screen.findByRole('dialog', { name: 'Comment · Rom 16:24' });
    expect(await screen.findByLabelText('comment-editor')).toHaveValue(originalBody);
    expect(dialog).toHaveTextContent(verseWords(rstRomans.chapters[15][23]));
    await user.click(screen.getByRole('button', { name: 'common.done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(harness.transport.send).not.toHaveBeenCalled();
  });

  it.each([laterKjvReference, { ...laterKjvReference, bible: undefined }])('keeps the opened fragment when taking stored words at the same split reference ($bible)', async (reference) => {
    mockEngine.notes = [storedComment(reference)];
    const user = userEvent.setup();
    const harness = renderReader();
    await user.click(screen.getByRole('button', { name: 'Open verse comment' }));
    await screen.findByRole('dialog', { name: 'Comment · Rom 16:24' });
    await user.type(await screen.findByLabelText('comment-editor'), ' Local edit.');
    await act(async () => { await harness.remote({ content: 'Accepted words at the same place.' }); });
    await user.click(await screen.findByRole('button', { name: 'freshness.conflictTakeTheirs' }));
    await waitFor(() => expect(screen.getByLabelText('comment-editor')).toHaveValue('Accepted words at the same place.'));
    expect(screen.getByRole('button', { name: 'comment.kind.comment' })).toHaveAttribute('aria-pressed', 'true');
    const originalOccurrence = screen.getByRole('dialog', { name: 'Comment · Rom 16:24' });
    expect(originalOccurrence).toHaveTextContent(verseWords(rstRomans.chapters[15][23]));
    expect(originalOccurrence).not.toHaveTextContent(verseWords(rstRomans.chapters[13][23]));
    await user.click(screen.getByRole('button', { name: 'common.done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(harness.transport.send).not.toHaveBeenCalled();
    expect(harness.server.value?.scriptureRefs).toEqual(JSON.parse(JSON.stringify([reference])));
  });

  it('shows the stored place and its quote when accepting a comment that actually moved', async () => {
    const user = userEvent.setup();
    const harness = renderReader();
    await user.click(screen.getByRole('button', { name: 'Open verse comment' }));
    await screen.findByRole('dialog', { name: 'Comment · Rom 16:24' });
    await user.type(await screen.findByLabelText('comment-editor'), ' Local edit.');
    const moved = { ...laterKjvReference, bible: 'rst', chapter: 8, fromVerse: 28, toVerse: 28 };
    await act(async () => {
      await harness.remote({ content: 'Stored words at the moved place.', scriptureRefs: [moved] });
    });
    await user.click(await screen.findByRole('button', { name: 'freshness.conflictTakeTheirs' }));
    const movedDialog = await screen.findByRole('dialog', { name: 'Comment · Rom 8:28' });
    expect(movedDialog).toHaveTextContent(verseWords(rstRomans.chapters[7][27]));
    expect(movedDialog).not.toHaveTextContent(verseWords(rstRomans.chapters[15][23]));
    expect(screen.getByLabelText('comment-editor')).toHaveValue('Stored words at the moved place.');
    expect(harness.server.value?.scriptureRefs).toEqual([moved]);
    expect(harness.transport.send).not.toHaveBeenCalled();
  });

  it('opens an existing whole-chapter comment from the chapter door with that chapter context', async () => {
    mockEngine.notes = [storedComment(wholeChapterReference)];
    const user = userEvent.setup();
    const harness = renderReader({ wholeChapter: true });
    await user.click(screen.getByRole('button', { name: 'Open chapter comment' }));

    const dialog = await screen.findByRole('dialog', { name: 'Comment · Rom 14' });
    expect(await screen.findByLabelText('comment-editor')).toHaveValue(originalBody);
    expect(dialog).toHaveTextContent('comment.wholeChapter');
    await user.click(screen.getByRole('button', { name: 'common.done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(harness.transport.send).not.toHaveBeenCalled();
  });

  it('ignores a reader opening place after the active Bible scope changes', async () => {
    const user = userEvent.setup();
    const harness = renderReader({ canSwitchBible: true });
    await user.click(screen.getByRole('button', { name: 'Open verse comment' }));
    await screen.findByRole('dialog', { name: 'Comment · Rom 16:24' });
    await user.click(screen.getByRole('button', { name: 'Switch reader Bible' }));

    const dialog = await screen.findByRole('dialog', { name: 'Paragraph · Rom 16:24–27' });
    expect(await screen.findByLabelText('comment-editor')).toHaveValue(originalBody);
    expect(dialog).toHaveTextContent(verseWords(kjvRomans.chapters[15][23]));
    expect(dialog).not.toHaveTextContent(verseWords(rstRomans.chapters[15][23]));
    await user.click(screen.getByRole('button', { name: 'common.done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(harness.transport.send).not.toHaveBeenCalled();
  });
});
