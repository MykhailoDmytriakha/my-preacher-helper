import { markdown, mountedEditor, undo } from '@test-utils/richMarkdownHistory';
import { render, screen, fireEvent, within, waitFor, act } from '@testing-library/react';
import { useStudyNotes } from '@/hooks/useStudyNotes';
import type { RecordPresence } from '@/data-engine/recordPresence';
import { useTags } from '@/hooks/useTags';
import { useStudyNoteShareLinks } from '@/hooks/useStudyNoteShareLinks';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import RouteLoading from '../loading';
import StudyNoteEditorPage from '../page';
import { StudyNote } from '@/models/models';
import { persistedWrite } from '@/utils/recoverableWrite';
import { draftKey, findDraftCopies, readDraft, saveDraft } from '@/utils/durableDraft';
import { findNewNoteDrafts } from '@/utils/newNoteDrafts';
import { Toaster, toast } from 'sonner';
import enTranslations from '@locales/en/translation.json';
import hoverActions from '@/components/ui/HoverActions.module.css';

let mockAiFeedbackText: string | undefined;

const mockRecordingRows = new Map<string, unknown>();
const mockAuthState: { user: { uid: string } | null; loading: boolean } = { user: { uid: 'user-1' }, loading: false };
let mockRealEditor = false;
let mockMarkdownParagraphs = false;
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => mockAuthState }));
jest.mock('idb-keyval', () => ({
  createStore: jest.fn(() => ({})),
  get: jest.fn(async (id: string) => mockRecordingRows.get(id)),
  entries: jest.fn(async () => Array.from(mockRecordingRows.entries())),
  update: jest.fn(async (id: string, transform: (row: unknown) => unknown) => { mockRecordingRows.set(id, transform(mockRecordingRows.get(id))); }),
}));
beforeEach(() => {
  mockAiFeedbackText = undefined;
  mockAuthState.user = { uid: 'user-1' };
  mockAuthState.loading = false;
  localStorage.clear();
  mockRecordingRows.clear();
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {} });
});

function enterNoteEditing(expectedValue: string) {
    const current = screen.queryByTestId('rich-markdown-editor') as HTMLTextAreaElement | null;
    if (current) {
        expect(current).toHaveValue(expectedValue);
        return current;
    }
    const editButton = screen.getByTitle('common.edit');
    expect(editButton).toBeEnabled();
    fireEvent.click(editButton);
    const editor = screen.getByTestId('rich-markdown-editor') as HTMLTextAreaElement;
    expect(editor).toHaveValue(expectedValue);
    return editor;
}

// Mock next/navigation
jest.mock('next/navigation', () => ({
    useRouter: jest.fn(),
    useParams: jest.fn(),
    useSearchParams: jest.fn(),
}));

jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string) => key === 'studiesWorkspace.aiAnalyze.success' && mockAiFeedbackText
            ? mockAiFeedbackText : key,
        i18n: { language: 'en' },
    }),
}));

// Mock hooks
// The page decides its layout in JS, not in CSS, so the breakpoint bands are testable.
// `mock` prefix is required: jest hoists the factory above this declaration.
const mockViewport = { wide: true, roomy: true };
jest.mock('@/hooks/useWideViewport', () => ({
    useWideViewport: () => mockViewport.wide,
    useRoomyHeader: () => mockViewport.roomy,
}));
jest.mock('@/hooks/useStudyNotes');
const mockStageNote = jest.fn();
const mockLensSnapshots = jest.fn<{ confirmed?: StudyNote; remote?: StudyNote; observed?: { note: StudyNote; revision: number } } | undefined, [string]>();
const mockImportCopy = jest.fn();
jest.mock('../useStudyNoteEditingSession', () => {
    const React = jest.requireActual<typeof import('react')>('react');
    type Session = typeof import('../useStudyNoteEditingSession').useStudyNoteEditingSession;
    type Value = import('@/data-engine/types').DocumentData;
    const studyNotes = jest.requireMock<typeof import('@/hooks/useStudyNotes')>('@/hooks/useStudyNotes');
    return {
        useStudyNoteEditingSession: ({ uid, noteId, isNew, creationId, existingNote, initialFields }: Parameters<Session>[0]) => {
            const id = isNew ? creationId : noteId;
            const [draft, setDraft] = React.useState<StudyNote | null>(null);
            const [capturedCreation, setCapturedCreation] = React.useState(false);
            const openingId = React.useRef<string | null>(null);
            if (isNew && !openingId.current) openingId.current = id;
            const future = openingId.current;
            const active = Boolean(uid && (future || existingNote && (existingNote.type === 'note' || existingNote.type === 'question')));
            React.useEffect(() => {
                if (!future || !draft || capturedCreation || !draft.content.trim() && !draft.title?.trim()) return;
                const timer = setTimeout(() => setCapturedCreation(true), 750);
                return () => clearTimeout(timer);
            }, [future, draft, capturedCreation]);
            const visible = draft ?? existingNote ?? null;
            const live = React.useRef(visible);
            live.current = visible;
            const recoveryIdentity = React.useMemo(() => ({ uid, id }), [uid, id]);
            const delivery = studyNotes.useStudyNotes().noteDelivery?.get(id);
            const pending = delivery?.pending === true;
            const waiting = Boolean(draft && ['content', 'title', 'type', 'tags', 'scriptureRefs'].some(field => {
                const key = field as 'content' | 'title' | 'type' | 'tags' | 'scriptureRefs';
                return JSON.stringify(draft[key]) !== JSON.stringify(existingNote?.[key]);
            }));
            const lensSnapshots = mockLensSnapshots(id);
            const confirmed = { resource: { collection: 'studyNotes', id }, value: lensSnapshots?.confirmed ?? (delivery?.pending === false ? existingNote ?? null : null),
                metadata: existingNote ? { generation: 'shown', revision: 1 } : null };
            const stage = (edit: (current: Value) => Value, options?: unknown, canCreate = true) => {
                const before = live.current ?? (canCreate && isNew ? {
                    id, userId: uid, title: '', content: '', tags: [], scriptureRefs: [], type: 'note', isDraft: true, createdAt: '2026-11-20', updatedAt: '2026-11-20', ...initialFields(),
                } as StudyNote : null);
                if (!before) return Promise.resolve();
                const changed = edit(before as unknown as Value) as unknown as StudyNote;
                mockStageNote(changed, options);
                live.current = changed;
                setDraft(changed);
                return Promise.resolve();
            };
            return { active, id, projected: visible, stage,
                changeTags: (edit: (tags: string[]) => string[]) => stage(value => ({ ...value, tags: edit((value.tags ?? []) as string[]) })),
                changeReferences: (edit: (refs: StudyNote['scriptureRefs']) => StudyNote['scriptureRefs']) => stage(value => ({
                    ...value, scriptureRefs: edit(value.scriptureRefs as unknown as StudyNote['scriptureRefs']) as unknown as Value['scriptureRefs'],
                })),
                document: {
                    data: active ? visible : null, confirmed, recoveryIdentity,
                    remote: lensSnapshots?.remote ? { ...confirmed, value: lensSnapshots.remote } : null,
                    presence: lensSnapshots?.observed ? {
                        kind: 'present', source: 'server', snapshot: {
                            ...confirmed, value: lensSnapshots.observed.note,
                            metadata: { generation: 'shown', revision: lensSnapshots.observed.revision },
                        },
                    } : { kind: 'unknown' },
                    status: { phase: delivery?.needsAttention ? 'refused' : pending ? 'sending' : waiting || delivery?.pending !== false ? 'draft' : 'saved', canSave: waiting },
                    state: active ? { durable: true, checkpoint: { confirmed, dirty: waiting, pending: capturedCreation ? { local: true } : {} } } : null,
                    save: async () => undefined, listRecoverable: async () => [], retry: async () => undefined,
                    remove: async () => { await studyNotes.useStudyNotes().deleteNote(id); },
                    importLegacyStudyNote: (edits: Array<{ field: string; value: { exists: boolean; value?: Value[string] } }>) => {
                        mockImportCopy(edits);
                        return stage(value => ({ ...value, ...Object.fromEntries(edits.map(edit => [edit.field, edit.value.value ?? null])) }));
                    },
                },
            };
        },
    };
});
const mockSubscribeNoteVersionTaken = () => () => undefined;
jest.mock('@/hooks/useTags');
jest.mock('@/hooks/useStudyNoteShareLinks');
// The page asks this to decide whether the collapsed rail shows its "a sermon uses
// this note" dot. It reaches React Query, which this suite does not stand up.
jest.mock('@/hooks/useSermonNoteLinks', () => ({
  useSermonsBuiltOnNote: () => ({ sermons: [] }),
}));

jest.mock('@/services/firebaseAuth.service', () => ({
    auth: {
        currentUser: {
            getIdToken: jest.fn().mockResolvedValue('firebase-token'),
        },
    },
}));

// Mock components to avoid deep rendering issues in this test
jest.mock('@components/MarkdownDisplay', () => ({
    __esModule: true,
    default: ({ content }: { content: string }) => <div data-testid="markdown-display">{mockMarkdownParagraphs
        ? content.split('\n\n').map((paragraph, index) => <p key={index}>{paragraph}</p>) : content}</div>,
}));

jest.mock('react-textarea-autosize', () => ({
    __esModule: true,
    default: (props: any) => <textarea {...props} />,
}));

/**
 * The "sermons built on this note" block reads the sermon cache, which this suite provides no
 * QueryClient for. Stubbed like the editor above, and it ECHOES the note id it was handed, so
 * the wiring stays visible here while its own rendering is proven in its component test.
 */
const mockSermonDialog = { open: false };
jest.mock('../../components/SermonsBuiltOnNote', () => ({
    __esModule: true,
    default: ({ noteId }: { noteId?: string }) => (
        <div data-testid="sermons-built-on-note-stub">{noteId ?? ''}</div>
    ),
    // The page holds the new-sermon dialog: a test may set it open and see where the page puts it.
    useCreateSermonFromNote: () => ({
        open: () => undefined,
        dialog: mockSermonDialog.open ? <div data-testid="sermon-dialog-stub" /> : null,
    }),
    // The narrow screens' capsule echoes its note and its form, so where it stands is visible here.
    SermonsBuiltOnNoteMenu: ({ noteId, compact, align }: { noteId?: string; compact?: boolean; align?: string }) => (
        <div data-testid="sermons-built-on-note-menu-stub" data-compact={String(Boolean(compact))} data-align={align}>{noteId ?? ''}</div>
    ),
}));

jest.mock('@/components/ui/RichMarkdownEditor', () => ({
    __esModule: true,
    RichMarkdownEditor: (props: import('@/components/ui/RichMarkdownEditor').RichMarkdownEditorProps) => {
      if (mockRealEditor) {
        const { RichMarkdownEditor } = jest.requireActual('@/components/ui/RichMarkdownEditor');
        return <RichMarkdownEditor {...props} />;
      }
      const { value, onChange, ownedBy, placeholder } = props;
      return (
        <textarea
            data-testid="rich-markdown-editor"
            value={ownedBy ? ownedBy.live() : value}
            onChange={(e) => ownedBy ? ownedBy.emit(e.target.value) : onChange!(e.target.value)}
            placeholder={placeholder}
        />
    );
    },
}));

// The comment's window has its own suite (CommentDialog.test.tsx); here only whether it is open matters.
jest.mock('@/components/CommentDialog', () => ({
    __esModule: true,
    CommentDialog: () => <div data-testid="comment-window" />,
}));

jest.mock('@/components/FocusRecorderButton', () => ({
    __esModule: true,
    FocusRecorderButton: ({ onRecordingComplete, onRecordingStateChange, transcriptionError, failedAudio, onRetry }: any) => (
        <>
        <button aria-label="Start dictation capture" onClick={() => onRecordingStateChange?.(true)}>Start capture</button>
        <button
            title="studiesWorkspace.voiceRecord"
            onClick={() => { onRecordingStateChange?.(false); onRecordingComplete(new Blob(['completed speech'], { type: 'audio/webm' })); }}
        >
            Mic
        </button>
        {transcriptionError && failedAudio && <button onClick={onRetry}>Retry the failed take</button>}
        </>
    ),
}));

const mockRouter = {
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
};

const mockParams = { id: 'note-1' };
const mockSearchParams = new URLSearchParams('tag=tag1'); // Matches all mock notes

const createMockNote = (id: string, title: string): StudyNote => ({
    id,
    title,
    content: `Content for ${title}`,
    tags: ['tag1'],
    scriptureRefs: [],
    userId: 'user-1',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    isDraft: false,
    type: 'note',
});

const mockNotes: StudyNote[] = [
    { ...createMockNote('note-0', 'Prev Note'), updatedAt: '2024-01-03T00:00:00.000Z' },
    { ...createMockNote('note-1', 'Current Note'), updatedAt: '2024-01-02T00:00:00.000Z' },
    { ...createMockNote('note-2', 'Next Note'), updatedAt: '2024-01-01T00:00:00.000Z' },
];

const acceptedNoteDelivery = () => new Map(mockNotes.map(note => [note.id, { pending: false, needsAttention: false }]));

describe('StudyNoteEditorPage Pagination', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.useRealTimers();
        // Each test opens on a clean device: words typed in an earlier test were left in its storage, and the page
        // offers them back as unsaved text — an offer that, unanswered, holds the page from writing.
        window.localStorage.clear();
        (useRouter as jest.Mock).mockReturnValue(mockRouter);
        (useParams as jest.Mock).mockReturnValue(mockParams);
        (useSearchParams as jest.Mock).mockReturnValue(mockSearchParams);

        (useStudyNotes as jest.Mock).mockReturnValue({
            uid: 'user-1',
            subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: mockNotes, noteDelivery: acceptedNoteDelivery(),
            loading: false,
            createNote: jest.fn(),
            updateNote: jest.fn(),
            deleteNote: jest.fn(),
        });

        (useTags as jest.Mock).mockReturnValue({
            tags: { requiredTags: [], customTags: [] },
        });

        (useStudyNoteShareLinks as jest.Mock).mockReturnValue({
            shareLinks: [],
            loading: false,
            deleteShareLink: jest.fn(),
        });
    });

    it('opens a heading-free note in reading mode at the paragraph already at the reading line', () => {
        const paragraphs = ['First paragraph', 'Middle paragraph', 'Last paragraph'];
        const previous = (useStudyNotes as jest.Mock)();
        (useStudyNotes as jest.Mock).mockReturnValue({
            ...previous,
            notes: mockNotes.map(note => note.id === 'note-1' ? { ...note, content: paragraphs.join('\n\n') } : note),
        });
        const geometry = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
            const reading = this.closest('[data-testid="note-reading-view"]');
            const index = this.tagName === 'P' ? paragraphs.indexOf(this.textContent ?? '') : -1;
            const top = index >= 0
                ? (reading ? 450 + index * 280 : [-24, 108, 184][index])
                : reading ? 56 : 100;
            const height = index >= 0 ? 40 : 800;
            return { x: 0, y: top, top, bottom: top + height, left: 0, right: 500, width: 500, height, toJSON: () => ({}) };
        });
        mockMarkdownParagraphs = true;
        try {
            render(<StudyNoteEditorPage />);
            fireEvent.click(screen.getByRole('button', { name: 'notePanel.readingMode' }));
            const reader = screen.getByTestId('note-reading-view');
            const scroll = reader.querySelector('article')!.parentElement!.parentElement!;
            expect(scroll.scrollTop).toBeGreaterThan(600);
            expect(scroll.scrollTop).toBeLessThan(700);
        } finally {
            mockMarkdownParagraphs = false;
            geometry.mockRestore();
        }
    });

    it.each([false, true])('keeps the departing owners last keystroke without replacing a different stored draft: otherDraft=%s', otherDraft => {
        jest.useFakeTimers(); localStorage.clear();
        const key = draftKey('user-1', 'note-1', 'note');
        const view = render(<StudyNoteEditorPage />);
        try {
            fireEvent.click(screen.getByTitle('common.edit'));
            fireEvent.change(screen.getByTestId('rich-markdown-editor'), { target: { value: 'Last quarter-second words' } });
            expect(readDraft(key)).toBeNull();
            const other = { title: 'Current Note', content: 'Later words from another opening', tags: [], scriptureRefs: [], type: 'note' };
            if (otherDraft) localStorage.setItem(key, JSON.stringify({ value: other, savedAt: Date.now() + 1 }));
            mockAuthState.user = { uid: 'user-2' };
            (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-2', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false,
                notePresence: () => ({ kind: 'absent', source: 'server', snapshot: { resource: { collection: 'studyNotes', id: 'note-1' }, value: null, metadata: null } }),
                createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn() });
            view.rerender(<StudyNoteEditorPage />);
            act(() => { jest.advanceTimersByTime(300); });
            expect(mockStageNote).toHaveBeenCalledWith(expect.objectContaining({
                id: 'note-1', userId: 'user-1', content: 'Last quarter-second words',
            }), expect.any(Object));
            const copies = findDraftCopies<{ content: string }>('user-1', 'note-1', 'note');
            expect(copies.map(copy => copy.value)).toEqual(otherDraft ? [other] : []);
            const newOwnersCopies = findDraftCopies<{ content: string }>('user-2', 'note-1', 'note');
            expect(newOwnersCopies.some(copy => copy?.value.content === 'Last quarter-second words')).toBe(false);
        } finally { view.unmount(); localStorage.clear(); jest.clearAllTimers(); jest.useRealTimers(); }
    });


    it('regression pin: keeps a second requested note draft replacement undoable in the mounted editor', async () => {
        mockRealEditor = true;
        localStorage.clear();
        try {
            const first = { title: 'First', content: 'First requested words.', tags: [], scriptureRefs: [], type: 'note' };
            const second = { ...first, title: 'Second', content: 'Second requested words.' };
            saveDraft(draftKey('user-1', 'note-1', 'note', 'first'), first, undefined, false, 1);
            saveDraft(draftKey('user-1', 'note-1', 'note', 'second'), second, undefined, false, 2);
            const view = render(<StudyNoteEditorPage />);
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'unsavedDraft.restore' })); });
            const editor = mountedEditor(view.container);
            const before = markdown(editor);
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'unsavedDraft.restore' })); });
            expect(markdown(editor)).not.toBe(before);
            expect(mountedEditor(view.container)).toBe(editor);
            expect(undo(editor)).toBe(true);
            expect(markdown(editor)).toBe(before);
            view.unmount();
        } finally { mockRealEditor = false; localStorage.clear(); }
    });

    it('lets the owner choose and restore each unfinished copy of the same note', async () => {
        jest.useFakeTimers(); localStorage.clear();
        const first = { title: 'Copy A', content: 'Draft A words', tags: [], scriptureRefs: [], type: 'note' };
        const second = { title: 'Copy B', content: 'Draft B words', tags: [], scriptureRefs: [], type: 'question' };
        const firstKey = draftKey('user-1', 'note-1', 'note');
        const secondKey = draftKey('user-1', 'note-1', 'note', 'previous-opening-b');
        localStorage.setItem(firstKey, JSON.stringify({ value: first, savedAt: 1 }));
        localStorage.setItem(secondKey, JSON.stringify({ value: second, savedAt: 2 }));
        const view = render(<StudyNoteEditorPage />);
        try {
            // Recovery is a question while editing is held. Read the offer before choosing a physical copy.
            expect(screen.getByRole('status')).toHaveTextContent(/Draft [AB] words/);
            const choices = screen.getByRole('combobox', { name: 'unsavedDraft.chooseCopy' });
            expect(within(choices).getByRole('option', { name: /Copy A/ })).toBeInTheDocument();
            expect(within(choices).getByRole('option', { name: /Copy B/ })).toBeInTheDocument();
            fireEvent.change(choices, { target: { value: secondKey } });
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'unsavedDraft.restore' })); });
            // A still exists byte-for-byte as a distinct physical copy. If this selected restore
            // cannot enter B while A remains offered, that is the product regression under test.
            enterNoteEditing('Draft B words');
            expect(readDraft(firstKey)?.value).toEqual(first);
            act(() => { jest.advanceTimersByTime(300); });
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'unsavedDraft.restore' })); });
            enterNoteEditing('Draft A words');
            expect(readDraft(secondKey)).toBeNull();
            expect(findDraftCopies('user-2', 'note-1', 'note')).toEqual([]);
        } finally { view.unmount(); localStorage.clear(); jest.clearAllTimers(); jest.useRealTimers(); }
    });

    it('restores the linked physical precreate copy and leaves its sibling untouched', async () => {
        jest.useFakeTimers(); localStorage.clear();
        const value = (title: string, content: string, type: string) => ({ title, content, tags: [title], scriptureRefs: [], type });
        const legacyKey = draftKey('user-1', 'new~A', 'note');
        const scopedKey = draftKey('user-1', 'new~A', 'note', 'opening-b');
        const legacy = value('Legacy A', 'Unselected A words', 'note');
        const scoped = value('Selected B', 'Linked B words', 'question');
        localStorage.setItem(legacyKey, JSON.stringify({ value: legacy, savedAt: 1, creationTargetId: 'A' }));
        localStorage.setItem(scopedKey, JSON.stringify({ value: scoped, savedAt: 2, creationTargetId: 'A' }));
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', `/studies/new?draft=new~A&draftOwner=user-1&draftCopy=${encodeURIComponent(scopedKey)}`);
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams(`draft=new~A&draftOwner=user-1&draftCopy=${encodeURIComponent(scopedKey)}`));
        const createNote = jest.fn(() => ({ acceptance: Promise.resolve({ kind: 'queued', receipt: 'A' }), persistence: new Promise<void>(() => undefined), note: { id: 'A' } }));
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false, confirmedCreationIds: new Set(), createNote, updateNote: jest.fn(), deleteNote: jest.fn() });
        const view = render(<StudyNoteEditorPage />);
        try {
            expect(screen.getByRole('status')).toHaveTextContent(scoped.content);
            expect(screen.queryByTestId('rich-markdown-editor')).not.toBeInTheDocument();
            const choices = screen.getByRole('combobox', { name: 'unsavedDraft.chooseCopy' });
            expect(choices).toHaveValue(scopedKey);
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'unsavedDraft.restore' })); });
            enterNoteEditing(scoped.content);
            expect(screen.getByPlaceholderText('studiesWorkspace.titlePlaceholder')).toHaveValue(scoped.title);
            expect(readDraft(legacyKey)?.value).toEqual(legacy);
            await act(async () => { jest.advanceTimersByTime(1800); });
            expect(mockStageNote).toHaveBeenCalledWith(expect.objectContaining({ id: 'A', ...scoped }), undefined);
            expect(readDraft(legacyKey)?.value).toEqual(legacy);
        } finally { view.unmount(); localStorage.clear(); jest.clearAllTimers(); jest.useRealTimers(); }
    });

    it('opens a canonically created precreate resume source as read-only retained text when absent', () => {
        jest.useFakeTimers(); localStorage.clear();
        const key = draftKey('user-1', 'new~A', 'note');
        const kept = { title: 'Kept question', content: 'Still unsent words', tags: ['kept-tag'], scriptureRefs: [], type: 'question' };
        localStorage.setItem(key, JSON.stringify({ value: kept, savedAt: 1, creationTargetId: 'A' }));
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', '/studies/new?draft=new~A&draftOwner=user-1');
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('draft=new~A&draftOwner=user-1'));
        const createNote = jest.fn();
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false, confirmedCreationIds: new Set(['A']),
            notePresence: () => ({ kind: 'absent', source: 'server', snapshot: { resource: { collection: 'studyNotes', id: 'A' }, value: null, metadata: null } }),
            createNote, updateNote: jest.fn(), deleteNote: jest.fn() });
        const view = render(<StudyNoteEditorPage />);
        try {
            expect(screen.getByText(kept.title)).toBeVisible();
            expect(screen.getByText(kept.content)).toBeVisible();
            expect(screen.queryByTestId('rich-markdown-editor')).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: 'unsavedDraft.restore' })).not.toBeInTheDocument();
            act(() => { jest.advanceTimersByTime(2000); });
            expect(createNote).not.toHaveBeenCalled();
            expect(localStorage.getItem(key)).toEqual(JSON.stringify({ value: kept, savedAt: 1, creationTargetId: 'A' }));
        } finally { view.unmount(); localStorage.clear(); jest.clearAllTimers(); jest.useRealTimers(); }
    });

    it('keeps an unsubmitted precreate copy after another opening has created its note', async () => {
        jest.useFakeTimers();
        const source = draftKey('user-1', 'new~note-1', 'note');
        const copy = { title: 'Still unfinished', content: 'Unsent words from a resumed opening', tags: [], scriptureRefs: [], type: 'note' };
        localStorage.setItem(source, JSON.stringify({ value: copy, savedAt: 1, creationTargetId: 'note-1' }));
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: mockNotes, noteDelivery: acceptedNoteDelivery(),
            confirmedCreationIds: new Set(['note-1']), loading: false, createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn() });
        const view = render(<StudyNoteEditorPage />);
        try {
            expect(readDraft(source)?.value).toEqual(copy);
            expect(screen.getByRole('status')).toHaveTextContent(copy.content);
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'unsavedDraft.restore' })); });
            enterNoteEditing(copy.content);
            expect(readDraft(source)).toBeNull();
        } finally { view.unmount(); localStorage.clear(); jest.clearAllTimers(); jest.useRealTimers(); }
    });

    it.each(['existing', 'new'].flatMap(route => [undefined, 'old-opening'].flatMap(writerId => ['reference', 'tag'].map(bad => ({ route, writerId, bad })))))('keeps a malformed $bad copy readable without applying it: route=$route writer=$writerId', ({ route, writerId, bad }) => {
        localStorage.clear();
        const documentId = route === 'new' ? 'new~A' : 'note-1';
        const key = draftKey('user-1', documentId, 'note', writerId);
        const value = { title: 'Kept malformed title', content: 'Kept malformed words', tags: bad === 'tag' ? [{}] : [],
            scriptureRefs: bad === 'reference' ? [null] : [], type: 'note' };
        const raw = JSON.stringify({ value, savedAt: 1, ...(route === 'new' ? { creationTargetId: 'A' } : {}) });
        localStorage.setItem(key, raw);
        if (route === 'new') {
            (useParams as jest.Mock).mockReturnValue({ id: 'new' });
            window.history.replaceState(null, '', '/studies/new?draft=new~A&draftOwner=user-1');
            (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('draft=new~A&draftOwner=user-1'));
            (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false,
                createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn() });
        }
        let view: ReturnType<typeof render> | undefined;
        try {
            view = render(<StudyNoteEditorPage />);
            const preview = screen.queryByText('unsavedDraft.preview');
            if (preview) {
                const details = preview.closest('details')!;
                details.open = true;
                fireEvent(details, new Event('toggle'));
            }
            expect(screen.getByText('unsavedDraft.unreadableTitle')).toBeVisible();
            expect(screen.getByText(value.content)).toBeVisible();
            expect(screen.queryByRole('button', { name: 'unsavedDraft.restore' })).not.toBeInTheDocument();
            expect(localStorage.getItem(key)).toBe(raw);
        } finally { view?.unmount(); localStorage.clear(); }
    });

    it('waits for the owner collection before exposing a new note editor', async () => {
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
        const collection = { uid: undefined, subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: true, createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn() };
        (useStudyNotes as jest.Mock).mockReturnValue(collection);
        const view = render(<StudyNoteEditorPage />);
        expect(screen.queryByTestId('rich-markdown-editor')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'common.back' })).toBeEnabled();
        expect(screen.getByTestId('note-detail-skeleton')).toBeInTheDocument();
        expect(view.container.querySelector('.animate-spin')).toBeNull();
        expect(view.container.querySelector('[data-page-loading]')).not.toBeNull();
        (useStudyNotes as jest.Mock).mockReturnValue({ ...collection, uid: 'user-1', loading: false });
        view.rerender(<StudyNoteEditorPage />);
        expect(await screen.findByTestId('rich-markdown-editor')).toBeVisible();
        expect(view.container.querySelector('[data-page-loading]')).toBeNull();
    });

    it('keeps an already opened note readable while the collection checks again', () => {
        const view = render(<StudyNoteEditorPage />);
        expect(screen.getByText('Current Note')).toBeVisible();
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: mockNotes,
            noteDelivery: acceptedNoteDelivery(), loading: true, createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn() });
        view.rerender(<StudyNoteEditorPage />);
        expect(screen.getByText('Current Note')).toBeVisible();
        expect(screen.queryByTestId('note-detail-skeleton')).not.toBeInTheDocument();
        expect(view.container.querySelector('[data-page-loading]')).toBeNull();
    });

    it('keeps confirmed absence visible even during another collection check', () => {
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: true,
            notePresence: () => ({ kind: 'absent', source: 'server', snapshot: { resource: { collection: 'studyNotes', id: 'note-1' }, value: null, metadata: null } }),
            refetch: jest.fn(), createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn() });
        render(<StudyNoteEditorPage />);
        expect(screen.getByText('recordAvailability.notFound')).toBeVisible();
        expect(screen.queryByTestId('note-detail-skeleton')).not.toBeInTheDocument();
    });

    it('names a server-confirmed missing note and offers a route back', async () => {
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false,
            notePresence: () => ({ kind: 'absent', source: 'server', snapshot: { resource: { collection: 'studyNotes', id: 'note-1' }, value: null, metadata: null } }),
            refetch: jest.fn(), createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn() });
        render(<StudyNoteEditorPage />);
        expect(await screen.findByText('recordAvailability.notFound')).toBeVisible();
        expect(screen.getByRole('button', { name: 'common.back' })).toBeEnabled();
    });

    it.each([false, true])('keeps a prior missing-note draft visible while its read is waiting: metadataOnly=%s', async metadataOnly => {
        localStorage.clear();
        const kept = { title: metadataOnly ? '' : 'Kept missing title', content: metadataOnly ? '' : 'Kept missing words', tags: ['kept-missing-tag'],
            scriptureRefs: [{ id: 'kept-reference', book: 'John', chapter: 3, fromVerse: 16, bible: 'kjv' }], type: 'note' };
        const key = draftKey('user-1', 'note-1', 'note');
        localStorage.setItem(key, JSON.stringify({ value: kept, savedAt: Date.now() - 1000 }));
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: true,
            notePresence: () => ({ kind: 'unknown', source: null, snapshot: null }),
            refetch: jest.fn(), createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn() });
        const view = render(<StudyNoteEditorPage />);
        try {
            expect(await screen.findByText('kept-missing-tag')).toBeVisible();
            expect(view.container.querySelector('[data-page-loading]')).toBeNull();
            expect(screen.getByText(/3:16/)).toBeVisible();
            if (!metadataOnly) {
                expect(screen.getByText('Kept missing title')).toBeVisible();
                expect(screen.getByText('Kept missing words')).toBeVisible();
            }
            expect(screen.queryByText('recordAvailability.notFound')).not.toBeInTheDocument();
            expect(screen.getByRole('button', { name: 'common.back' })).toBeEnabled();
            view.unmount();
            expect(readDraft(key)?.value).toEqual(kept);
        } finally { view.unmount(); localStorage.clear(); }
    });

    it.each([['Only A', 'Only B'], ['Same words', 'Same words']])(
        'keeps independent precreate drafts %s and %s after sequential editor departures',
        (first, second) => {
            jest.useFakeTimers();
            localStorage.clear();
            const createNote = jest.fn();
            (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', '/studies/new');
            (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
            (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false,
                createNote, updateNote: jest.fn(), deleteNote: jest.fn() });
            try {
                for (const content of [first, second]) {
                    const view = render(<StudyNoteEditorPage />);
                    fireEvent.change(screen.getByTestId('rich-markdown-editor'), { target: { value: content } });
                    view.unmount();
                }
                const staged = mockStageNote.mock.calls.map(([value]) => value);
                expect(staged).toHaveLength(2);
                expect(staged.map(note => note.content)).toEqual([first, second]);
                expect(new Set(staged.map(note => note.id)).size).toBe(2);
                expect(findNewNoteDrafts('user-1', new Set(), new Set())).toEqual([]);
            } finally { localStorage.clear(); jest.clearAllTimers(); jest.useRealTimers(); }
        },
    );

    it.each([true, false])('keeps new words independent from a missing-source deleted bookmark with canonical metadata initially %s', initiallyKnown => {
        jest.useFakeTimers(); localStorage.clear();
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', '/studies/new');
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('draft=new~deleted-note&draftOwner=user-1'));
        const createNote = jest.fn();
        const collection = { uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false, confirmedCreationIds: new Set(initiallyKnown ? ['deleted-note'] : []), createNote, updateNote: jest.fn(), deleteNote: jest.fn() };
        (useStudyNotes as jest.Mock).mockReturnValue(collection);
        const view = render(<StudyNoteEditorPage />);
        try {
            fireEvent.change(screen.getByTestId('rich-markdown-editor'), { target: { value: 'New independent words' } });
            act(() => { jest.advanceTimersByTime(400); });
            collection.confirmedCreationIds = new Set(['deleted-note']);
            view.rerender(<StudyNoteEditorPage />);
            view.unmount();
            const [[staged]] = mockStageNote.mock.calls;
            expect(staged.content).toBe('New independent words');
            expect(staged.id).not.toBe('deleted-note');
            expect(findNewNoteDrafts('user-1', new Set(), new Set())).toEqual([]);
        } finally { view.unmount(); localStorage.clear(); jest.clearAllTimers(); jest.useRealTimers(); }
    });

    it('keeps the current opening when its reserved address is reflected into the URL before backup persistence', () => {
        jest.useFakeTimers(); localStorage.clear();
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', '/studies/new');
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false, createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn() });
        const view = render(<StudyNoteEditorPage />);
        try {
            const address = new URL(window.location.href).searchParams;
            expect(address.get('draft')).toMatch(/^new~/);
            fireEvent.change(screen.getByTestId('rich-markdown-editor'), { target: { value: 'Words before backup' } });
            expect(findNewNoteDrafts('user-1', new Set(), new Set())).toEqual([]);
            (useSearchParams as jest.Mock).mockReturnValue(address);
            view.rerender(<StudyNoteEditorPage />);
            expect(screen.getByTestId('rich-markdown-editor')).toHaveValue('Words before backup');
            view.unmount();
            expect(mockStageNote).toHaveBeenCalledWith(expect.objectContaining({
                id: address.get('draft')!.slice(4), content: 'Words before backup',
            }), expect.any(Object));
        } finally { view.unmount(); localStorage.clear(); jest.clearAllTimers(); jest.useRealTimers(); }
    });

    it('a blank new visit does not replace or offer another unfinished note', () => {
        jest.useFakeTimers(); localStorage.clear();
        const kept = { title: '', content: 'Kept A', tags: [], scriptureRefs: [], type: 'note' };
        const key = draftKey('user-1', 'new~A', 'note');
        localStorage.setItem(key, JSON.stringify({ value: kept, savedAt: 1, creationTargetId: 'A' }));
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', '/studies/new');
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false, createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn() });
        const view = render(<StudyNoteEditorPage />);
        try {
            act(() => { jest.advanceTimersByTime(400); });
            expect(screen.queryByRole('button', { name: 'unsavedDraft.restore' })).not.toBeInTheDocument();
            expect(readDraft(key)?.value).toEqual(kept);
            view.unmount();
            expect(Object.keys(localStorage).filter(key => key.startsWith('draft:v1:user-1:'))).toEqual([key]);
        } finally { view.unmount(); localStorage.clear(); jest.clearAllTimers(); jest.useRealTimers(); }
    });

    it('resumes the chosen new note with all fields and its original creation identity', async () => {
        jest.useFakeTimers(); localStorage.clear();
        const kept = { title: 'Chosen title', content: 'Chosen words', tags: ['chosen-tag'], scriptureRefs: [], type: 'question', dictationSourceIds: ['dictated-A'], recordingSourceIds: ['recorded-A'] };
        const key = draftKey('user-1', 'new~A', 'note');
        localStorage.setItem(key, JSON.stringify({ value: kept, savedAt: 1, creationTargetId: 'A' }));
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', '/studies/new');
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('draft=new~A'));
        const createNote = jest.fn(() => ({ acceptance: Promise.resolve({ kind: 'queued', receipt: 'A' }), persistence: new Promise<void>(() => undefined), note: { id: 'A' } }));
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false, createNote, updateNote: jest.fn(), deleteNote: jest.fn() });
        const view = render(<StudyNoteEditorPage />);
        try {
            act(() => { jest.advanceTimersByTime(400); });
            expect(readDraft(key)?.value).toEqual(kept);
            expect(screen.getByRole('status')).toHaveTextContent('Chosen words');
            expect(screen.queryByTestId('rich-markdown-editor')).not.toBeInTheDocument();
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'unsavedDraft.restore' })); });
            enterNoteEditing('Chosen words');
            expect(screen.getByPlaceholderText('studiesWorkspace.titlePlaceholder')).toHaveValue('Chosen title');
            await act(async () => { jest.advanceTimersByTime(1600); });
            expect(mockStageNote).toHaveBeenCalledWith(expect.objectContaining({ id: 'A', ...kept }), undefined);
        } finally { view.unmount(); localStorage.clear(); jest.clearAllTimers(); jest.useRealTimers(); }
    });

    it('changing only the selected draft resets the editor and leaves each backup at its own address', async () => {
        jest.useFakeTimers(); localStorage.clear();
        const value = (content: string) => ({ title: '', content, tags: [], scriptureRefs: [], type: 'note' });
        for (const id of ['A', 'B']) localStorage.setItem(draftKey('user-1', `new~${id}`, 'note'), JSON.stringify({ value: value(`Only ${id}`), savedAt: 1, creationTargetId: id }));
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', '/studies/new');
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('draft=new~A'));
        const createNote = jest.fn();
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false, createNote, updateNote: jest.fn(), deleteNote: jest.fn() });
        const view = render(<StudyNoteEditorPage />);
        try {
            expect(screen.getByRole('status')).toHaveTextContent('Only A');
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'unsavedDraft.restore' })); });
            const editor = enterNoteEditing('Only A');
            fireEvent.change(editor, { target: { value: 'Later A' } });
            (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('draft=new~B'));
            view.rerender(<StudyNoteEditorPage />);
            expect(screen.queryByTestId('rich-markdown-editor')).not.toBeInTheDocument();
            expect(screen.getByRole('status')).toHaveTextContent('Only B');
            act(() => { jest.advanceTimersByTime(400); });
            expect(mockStageNote).toHaveBeenCalledWith(expect.objectContaining({ id: 'A', content: 'Later A' }), expect.any(Object));
            expect(readDraft(draftKey('user-1', 'new~B', 'note'))?.value).toEqual(value('Only B'));
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'unsavedDraft.restore' })); });
            enterNoteEditing('Only B');
            expect(createNote).not.toHaveBeenCalled();
        } finally { view.unmount(); localStorage.clear(); jest.clearAllTimers(); jest.useRealTimers(); }
    });

    it('a surviving resume source opens its already represented note without creating it again', () => {
        jest.useFakeTimers(); localStorage.clear();
        const note = createMockNote('A', 'Already captured');
        localStorage.setItem(draftKey('user-1', 'new~A', 'note'), JSON.stringify({ value: { title: '', content: 'Already captured', tags: [], scriptureRefs: [], type: 'note' }, savedAt: 1, creationTargetId: 'A' }));
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', '/studies/new');
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('draft=new~A&draftOwner=user-1'));
        const createNote = jest.fn();
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [note], loading: false, createNote, updateNote: jest.fn(), deleteNote: jest.fn(), noteDelivery: new Map([['A', { pending: true, needsAttention: false }]]) });
        const view = render(<StudyNoteEditorPage />);
        try {
            expect(screen.getByText(note.content)).toBeInTheDocument();
            act(() => { jest.advanceTimersByTime(2000); });
            expect(createNote).not.toHaveBeenCalled();
            expect(screen.queryByText('common.saved')).not.toBeInTheDocument();
        } finally { view.unmount(); localStorage.clear(); jest.clearAllTimers(); jest.useRealTimers(); }
    });

    it.each([undefined, 'legacy-target'])('resumes the legacy new copy with target %s without blanking it before Restore', async target => {
        jest.useFakeTimers(); localStorage.clear();
        const kept = { title: '', content: 'Legacy words', tags: [], scriptureRefs: [], type: 'note' };
        const key = draftKey('user-1', 'new', 'note');
        localStorage.setItem(key, JSON.stringify({ value: kept, savedAt: 1, ...(target ? { creationTargetId: target } : {}) }));
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', '/studies/new');
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('draft=new'));
        const createNote = jest.fn((_input, options: { id: string }) => ({ ...persistedWrite(Promise.resolve()), note: { id: options.id } }));
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false, createNote, updateNote: jest.fn(), deleteNote: jest.fn() });
        const view = render(<StudyNoteEditorPage />);
        try {
            act(() => { jest.advanceTimersByTime(400); });
            expect(readDraft(key)?.value).toEqual(kept);
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'unsavedDraft.restore' })); });
            expect(screen.getByTestId('rich-markdown-editor')).toHaveValue('Legacy words');
            await act(async () => { jest.advanceTimersByTime(1600); });
            expect(mockStageNote).toHaveBeenCalledWith(expect.objectContaining({ id: target ?? expect.any(String), content: 'Legacy words' }), undefined);
            expect(readDraft(key)).toBeNull();
        } finally { view.unmount(); localStorage.clear(); jest.clearAllTimers(); jest.useRealTimers(); }
    });

    it('does not reserve another accounts resource identity from its resume URL', () => {
        jest.useFakeTimers(); localStorage.clear();
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', '/studies/new');
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('draft=new~foreign-target&draftOwner=another-owner'));
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false, createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn() });
        const view = render(<StudyNoteEditorPage />);
        try {
            fireEvent.change(screen.getByTestId('rich-markdown-editor'), { target: { value: 'My independent words' } });
            view.unmount();
            const [[staged]] = mockStageNote.mock.calls;
            expect(staged.id).not.toBe('foreign-target');
            expect(staged).toMatchObject({ userId: 'user-1', content: 'My independent words' });
        } finally { view.unmount(); localStorage.clear(); jest.clearAllTimers(); jest.useRealTimers(); }
    });

    it('keeps the active words when native creation clears the query before route params change', async () => {
        jest.useFakeTimers(); localStorage.clear();
        localStorage.setItem(draftKey('user-1', 'new~A', 'note'), JSON.stringify({ value: { title: '', content: 'Before creation', tags: [], scriptureRefs: [], type: 'note' }, savedAt: 1, creationTargetId: 'A' }));
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', '/studies/new');
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('draft=new~A&draftOwner=user-1'));
        const createNote = jest.fn(() => ({ acceptance: Promise.resolve({ kind: 'queued', receipt: 'A' }), persistence: new Promise<void>(() => undefined), note: { id: 'A' } }));
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false, createNote, updateNote: jest.fn(), deleteNote: jest.fn() });
        const view = render(<StudyNoteEditorPage />);
        try {
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'unsavedDraft.restore' })); });
            fireEvent.change(screen.getByTestId('rich-markdown-editor'), { target: { value: 'Words during creation' } });
            await act(async () => { jest.advanceTimersByTime(1600); });
            expect(mockStageNote).toHaveBeenCalledTimes(2);
            expect(window.location.pathname).toBe('/studies/A');
            // Native Next history changes search params while keeping the existing route tree.
            (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
            view.rerender(<StudyNoteEditorPage />);
            expect(screen.getByTestId('rich-markdown-editor')).toHaveValue('Words during creation');
            expect(mockStageNote).toHaveBeenCalledTimes(2);
            expect(window.location.pathname).toBe('/studies/A');
        } finally { view.unmount(); localStorage.clear(); jest.clearAllTimers(); jest.useRealTimers(); }
    });

    it('keeps the same focused editor while the first autosave waits for its new row', async () => {
        jest.useFakeTimers();
        localStorage.clear();
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', '/studies/new');
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
        const createNote = jest.fn((_, options: { id: string }) => ({
            acceptance: Promise.resolve({ kind: 'queued', receipt: options.id }),
            persistence: new Promise<void>(() => undefined),
            note: { id: options.id },
        }));
        const updateNote = jest.fn();
        const collection = {
            uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false, createNote, updateNote, deleteNote: jest.fn(),
            confirmedCreationIds: new Set<string>(),
            notePresence: jest.fn((id: string): RecordPresence => ({
                kind: 'absent', source: 'server',
                snapshot: { resource: { collection: 'studyNotes', id }, value: null, metadata: null },
            })),
        };
        (useStudyNotes as jest.Mock).mockReturnValue(collection);
        const view = render(<StudyNoteEditorPage />);
        try {
            const editor = screen.getByTestId('rich-markdown-editor');
            act(() => editor.focus());
            fireEvent.change(editor, { target: { value: 'First words' } });
            await act(async () => { jest.advanceTimersByTime(1600); });

            expect(mockStageNote).toHaveBeenCalledTimes(1);
            const id = mockStageNote.mock.calls[0][0].id;
            expect(window.location.pathname).toBe(`/studies/${id}`);
            expect(screen.queryByText('recordAvailability.notFound')).not.toBeInTheDocument();
            expect(screen.getByTestId('rich-markdown-editor')).toBe(editor);
            expect(editor).toHaveFocus();
            fireEvent.change(editor, { target: { value: 'First words and more' } });
            await act(async () => { jest.advanceTimersByTime(1600); });
            expect(editor).toHaveValue('First words and more');
            expect(mockStageNote.mock.calls[1][0].id).toBe(id);

            collection.notePresence.mockReturnValue({
                kind: 'absent', source: 'server',
                snapshot: { resource: { collection: 'studyNotes', id }, value: null,
                    metadata: { protocol: 1, generation: 'deleted-note', revision: 2, deleted: true } },
            });
            view.rerender(<StudyNoteEditorPage />);
            expect(screen.getByText('recordAvailability.notFound')).toBeVisible();
            expect(screen.queryByTestId('rich-markdown-editor')).not.toBeInTheDocument();
        } finally {
            view.unmount();
            localStorage.clear();
            jest.clearAllTimers();
            jest.useRealTimers();
        }
    });

    it('reopens the selected draft for the same guest owner resolved by the note reader', async () => {
        jest.useFakeTimers(); localStorage.clear(); mockAuthState.user = { uid: 'guest-owner' };
        const kept = { title: '', content: 'Guest unfinished words', tags: [], scriptureRefs: [], type: 'note' };
        const key = draftKey('guest-owner', 'new~guest-note', 'note');
        localStorage.setItem(key, JSON.stringify({ value: kept, savedAt: 1, creationTargetId: 'guest-note' }));
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', '/studies/new');
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('draft=new~guest-note&draftOwner=guest-owner'));
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'guest-owner', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false, createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn() });
        const view = render(<StudyNoteEditorPage />);
        try {
            expect(screen.getByRole('button', { name: 'unsavedDraft.restore' })).toBeInTheDocument();
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'unsavedDraft.restore' })); });
            expect(screen.getByTestId('rich-markdown-editor')).toHaveValue('Guest unfinished words');
            expect(readDraft(key)).toBeNull();
        } finally { view.unmount(); localStorage.clear(); jest.clearAllTimers(); jest.useRealTimers(); }
    });

    it.each([
        ['tags', 'tags'], ['tags', 'scriptureRefs'],
        ['scriptureRefs', 'tags'], ['scriptureRefs', 'scriptureRefs'],
    ] as const)('keeps both proposals when %s starts first and %s finishes first', async (start, first) => {
        const finish: Record<string, (value: unknown) => void> = {};
        (global.fetch as jest.Mock) = jest.fn((_url, init) => new Promise(resolve => {
            const target = JSON.parse(init.body).analysisType;
            finish[target] = resolve;
        }));
        render(<StudyNoteEditorPage />);
        fireEvent.click(screen.getByTitle('common.edit'));
        const refs = screen.getByTitle('studiesWorkspace.aiAnalyze.findRefs');
        const tags = screen.getByTitle('studiesWorkspace.aiAnalyze.generateTags');
        const buttons = { scriptureRefs: refs, tags };
        const other = start === 'tags' ? 'scriptureRefs' : 'tags';
        fireEvent.click(buttons[start]);
        await waitFor(() => expect(finish[start]).toBeDefined());
        expect(buttons[other]).toBeEnabled();
        fireEvent.click(buttons[other]);
        await waitFor(() => expect(finish[other]).toBeDefined());
        expect(refs).toHaveAttribute('aria-busy', 'true');
        expect(tags).toHaveAttribute('aria-busy', 'true');

        const results = {
            tags: { tags: ['parallel-tag'] },
            scriptureRefs: { scriptureRefs: [{ id: 'parallel-ref', book: 'John', chapter: 3, fromVerse: 16 }] },
        };
        const resolve = async (target: keyof typeof results) => {
            await act(async () => finish[target]({ ok: true, json: async () => ({ success: true, data: results[target] }) }));
        };
        const second = first === 'tags' ? 'scriptureRefs' : 'tags';
        await resolve(first);
        const apply = await screen.findByText('studiesWorkspace.aiAnalyze.applySelected');
        const firstResult = first === 'tags' ? 'parallel-tag' : 'John 3:16';
        expect(screen.getByText(firstResult)).toBeInTheDocument();
        expect(second === 'tags' ? tags : refs).toHaveAttribute('aria-busy', 'true');
        await resolve(second);
        expect(screen.getByText(firstResult)).toBeInTheDocument();
        fireEvent.click(apply);
        const nextApply = await screen.findByText('studiesWorkspace.aiAnalyze.applySelected');
        fireEvent.click(nextApply);
        expect(screen.queryByText('studiesWorkspace.aiAnalyze.applySelected')).not.toBeInTheDocument();
        expect(screen.getByText('parallel-tag')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'John 3:16' })).toBeInTheDocument();
    });

    it('reveals the references and tags helpers with the shared hover rule, and keeps a running one in sight', async () => {
        (global.fetch as jest.Mock) = jest.fn(() => new Promise(() => undefined));
        render(<StudyNoteEditorPage />);
        fireEvent.click(screen.getByTitle('common.edit'));
        const refs = screen.getByTitle('studiesWorkspace.aiAnalyze.findRefs');
        const tags = screen.getByTitle('studiesWorkspace.aiAnalyze.generateTags');
        for (const button of [refs, tags]) {
            expect(button).toHaveClass(hoverActions.actions);
            expect(button.closest('.' + hoverActions.row)).not.toBeNull();
            expect(button.className).not.toMatch(/opacity-0|group-hover/);
            button.focus();
            expect(button).toHaveFocus();
        }
        expect(refs.closest('.' + hoverActions.row)).not.toBe(tags.closest('.' + hoverActions.row));
        fireEvent.click(refs);
        await waitFor(() => expect(refs).toHaveAttribute('aria-busy', 'true'));
        expect(refs).not.toHaveClass(hoverActions.actions);
        expect(tags).toHaveClass(hoverActions.actions);
    });

    it('blocks overlapping menu actions while an independent request survives a failure', async () => {
        const requests: Record<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }> = {};
        (global.fetch as jest.Mock) = jest.fn((_url, init) => new Promise((resolve, reject) => {
            requests[JSON.parse(init.body).analysisType] = { resolve, reject };
        }));
        render(<StudyNoteEditorPage />);
        fireEvent.click(screen.getByTitle('common.edit'));
        const refs = screen.getByTitle('studiesWorkspace.aiAnalyze.findRefs');
        fireEvent.click(refs);
        fireEvent.click(refs);
        await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
        fireEvent.click(screen.getByRole('button', { name: 'studiesWorkspace.aiAnalyze.button' }));
        expect(screen.getByText('studiesWorkspace.aiAnalyze.full')).toBeDisabled();
        expect(screen.getByText('studiesWorkspace.aiAnalyze.findRefs')).toBeDisabled();
        expect(screen.getByText('studiesWorkspace.aiAnalyze.generateTitle')).toBeEnabled();
        fireEvent.click(screen.getByText('studiesWorkspace.aiAnalyze.generateTags'));
        await waitFor(() => expect(requests.tags).toBeDefined());
        await act(async () => requests.scriptureRefs.reject(new Error('Reference analysis failed')));
        expect(refs).toHaveAttribute('aria-busy', 'false');
        expect(screen.getByRole('button', { name: 'studiesWorkspace.aiAnalyze.button' })).toHaveAttribute('aria-busy', 'true');
        await act(async () => requests.tags.resolve({ ok: true, json: async () => ({
            success: true, data: { tags: ['surviving-tag'], title: 'Unrequested title' },
        }) }));
        expect(screen.queryByText('Unrequested title')).not.toBeInTheDocument();
        fireEvent.click(await screen.findByText('studiesWorkspace.aiAnalyze.applySelected'));
        expect(screen.getByText('surviving-tag')).toBeInTheDocument();
        expect(screen.getByDisplayValue('Current Note')).toBeInTheDocument();
    });

    // BUG-20261021-note-opens-with-spinner: a spinning green arrow read as "refreshing" while a note opened.
    it('shows the note\'s silhouette, not a spinner, while the notes come and while the route loads', () => {
        (useParams as jest.Mock).mockReturnValue({ id: 'silhouette-loading-note' });
        window.history.replaceState(null, '', '/studies/silhouette-loading-note');
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: true, createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn() });
        const { container, unmount } = render(<StudyNoteEditorPage />);
        expect(screen.getByTestId('note-detail-skeleton')).toHaveAttribute('aria-busy', 'true');
        expect(container.querySelector('.animate-spin')).toBeNull();
        unmount();

        const route = render(<RouteLoading />);
        expect(screen.getByTestId('note-detail-skeleton')).toBeInTheDocument();
        expect(route.container.querySelector('.animate-spin')).toBeNull();
    });

    it('renders correctly and identifies prev/next notes based on search params', () => {
        render(<StudyNoteEditorPage />);

        // Check if the current note content is rendered
        expect(screen.getByText('Content for Current Note')).toBeInTheDocument();

        // The header should contain the navigation chevrons for prev and next
        // because note-1 is in the middle of our mockNotes and matches the tag 'tag1'
        const prevButton = screen.getByTitle('common.previous');
        const nextButton = screen.getByTitle('common.next');

        expect(prevButton).toBeInTheDocument();
        expect(nextButton).toBeInTheDocument();

        // Check the counter (Note 2 of 3 -> "2 / 3")
        expect(screen.getByText('2 / 3')).toBeInTheDocument();

        // The reverse side of the sermon↔note link must be MOUNTED with THIS note's id.
        // Asserting it here is what stops the block being deleted from the page while its own
        // component test keeps passing.
        expect(screen.getByTestId('sermons-built-on-note-stub')).toHaveTextContent('note-1');
    });

    it.each(['pending', 'needs-attention', 'unknown'] as const)('does not call a restored %s row Saved from its timestamp', async delivery => {
        const queued = { ...mockNotes[1], content: 'Words retained locally before reload' };
        const updateNote = jest.fn();
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [queued], loading: false,
            noteDelivery: delivery === 'unknown' ? new Map() : new Map([[queued.id, { pending: true, needsAttention: delivery === 'needs-attention' }]]),
            createNote: jest.fn(), updateNote, deleteNote: jest.fn() });
        render(<StudyNoteEditorPage />);
        fireEvent.click(screen.getByTitle('common.edit'));
        expect(screen.getByTestId('rich-markdown-editor')).toHaveValue(queued.content);
        expect(screen.queryByText('common.saved')).not.toBeInTheDocument();
        expect(updateNote).not.toHaveBeenCalled();
    });

    it('shows Saved after the restored row has no outstanding request without resubmitting its words', async () => {
        let pending = true;
        const queued = { ...mockNotes[1], content: 'Restored queued words' };
        const updateNote = jest.fn();
        (useStudyNotes as jest.Mock).mockImplementation(() => ({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [queued], loading: false,
            noteDelivery: new Map([[queued.id, { pending, needsAttention: false }]]),
            createNote: jest.fn(), updateNote, deleteNote: jest.fn() }));
        const view = render(<StudyNoteEditorPage />);
        fireEvent.click(screen.getByTitle('common.edit'));
        expect(screen.queryByText('common.saved')).not.toBeInTheDocument();
        pending = false;
        view.rerender(<StudyNoteEditorPage />);
        await waitFor(() => expect(screen.getByText('common.saved')).toBeInTheDocument());
        expect(screen.getByTestId('rich-markdown-editor')).toHaveValue(queued.content);
        expect(updateNote).not.toHaveBeenCalled();
    });

    it('keeps an accepted current note Saved while a different note waits', async () => {
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: mockNotes, loading: false,
            noteDelivery: new Map(mockNotes.map(note => [note.id, { pending: note.id === 'note-2', needsAttention: false }])),
            createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn() });
        render(<StudyNoteEditorPage />);
        fireEvent.click(screen.getByTitle('common.edit'));
        expect(screen.getByText('common.saved')).toBeInTheDocument();
    });

    it('shows the local text while the engine still waits for its acknowledgement', () => {
        const noteDelivery = new Map(acceptedNoteDelivery()).set('note-1', { pending: true, needsAttention: false });
        const useNotes = jest.mocked(useStudyNotes);
        useNotes.mockReturnValue({ ...useNotes(), noteDelivery });
        render(<StudyNoteEditorPage />);
        fireEvent.click(screen.getByTitle('common.edit'));
        const editor = screen.getByTestId('rich-markdown-editor');
        fireEvent.change(editor, { target: { value: 'Waiting for a real acknowledgement' } });
        expect(editor).toHaveValue('Waiting for a real acknowledgement');
        expect(screen.queryByText('common.saved')).not.toBeInTheDocument();
    });

    it('drops the "saved" tick as soon as the text differs from what the server has', async () => {
        /**
         * Found in the browser, not by a test: the green "Saved" stayed up while newer
         * keystrokes sat unsent. "Saved" is a claim about THIS text, not a memory that a
         * save happened at some point — and an app that says it while the server has
         * something else is making exactly the claim this migration exists to stop.
         */
        render(<StudyNoteEditorPage />);
        fireEvent.click(screen.getByTitle('common.edit'));

        await waitFor(() => expect(screen.getByText('common.saved')).toBeInTheDocument());

        const editor = screen.getByTestId('rich-markdown-editor');
        fireEvent.change(editor, { target: { value: 'Текст, которого ещё нет на сервере' } });

        await waitFor(() => expect(screen.queryByText('common.saved')).not.toBeInTheDocument());
    });

    it('brings the tick back once the save lands', () => {
        const useNotes = jest.mocked(useStudyNotes);
        const collection = useNotes();
        const view = render(<StudyNoteEditorPage />);
        fireEvent.click(screen.getByTitle('common.edit'));
        expect(screen.getByText('common.saved')).toBeVisible();

        const content = 'Newly saved words';
        fireEvent.change(screen.getByTestId('rich-markdown-editor'), { target: { value: content } });
        expect(screen.queryByText('common.saved')).not.toBeInTheDocument();

        useNotes.mockReturnValue({ ...collection, notes: mockNotes.map(note => note.id === 'note-1' ? { ...note, content } : note) });
        view.rerender(<StudyNoteEditorPage />);
        expect(screen.getByText('common.saved')).toBeVisible();
    });

    it('does not offer pre-dictation words again after a new note adopts its created address', async () => {
        jest.useFakeTimers();
        const id = 'first-voice-target';
        const original = { title: '', content: 'Earlier typed words', tags: [], scriptureRefs: [], type: 'note' } as const;
        localStorage.setItem(draftKey('user-1', 'new~' + id, 'note'), JSON.stringify({ value: original, savedAt: 1, creationTargetId: id }));
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams(`draft=new~${id}&draftOwner=user-1`));
        window.history.replaceState(null, '', `/studies/new?draft=new~${id}&draftOwner=user-1`);
        const useNotes = jest.mocked(useStudyNotes);
        const collection = { ...useNotes(), notes: [], noteDelivery: new Map([[id, { pending: true, needsAttention: false }]]) };
        useNotes.mockReturnValue(collection);
        global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, polishedText: 'New dictated sentence' }) });
        const view = render(<StudyNoteEditorPage />);
        try {
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'unsavedDraft.restore' })); });
            fireEvent.click(screen.getByTitle('studiesWorkspace.voiceRecord'));
            await act(async () => { await jest.advanceTimersByTimeAsync(1500); });

            const expected = 'Earlier typed words\n\nNew dictated sentence';
            const saved = mockStageNote.mock.lastCall?.[0] as StudyNote;
            expect(saved).toMatchObject({ id, content: expected });
            expect(window.location.pathname).toBe('/studies/' + id);

            useNotes.mockReturnValue({ ...collection, notes: [saved], noteDelivery: new Map([[id, { pending: false, needsAttention: false }]]) });
            view.rerender(<StudyNoteEditorPage />);
            expect(screen.getByText('common.saved')).toBeInTheDocument();
            expect(screen.queryByRole('button', { name: 'unsavedDraft.restore' })).not.toBeInTheDocument();
            expect(readDraft(draftKey('user-1', id, 'note'))).toBeNull();
            expect(screen.getByTestId('rich-markdown-editor')).toHaveValue(expected);
        } finally { view.unmount(); window.localStorage.clear(); jest.useRealTimers(); }
    });

    it('saves dictated text at once, not after the typing pause', async () => {
        // Seen on screen means on its way: the preacher may lock the phone the moment the text
        // appears, and a locked iPhone freezes the device storage (BUG-20261006-hidden-tab-holds-last-edit).
        jest.useFakeTimers();
        (global.fetch as jest.Mock) = jest.fn().mockResolvedValue({
            ok: true,
            json: jest.fn().mockResolvedValue({ success: true, polishedText: 'Надиктованная мысль' }),
        });
        (useStudyNotes as jest.Mock).mockReturnValue({
            uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: mockNotes, noteDelivery: acceptedNoteDelivery(), loading: false, createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn(),
        });

        render(<StudyNoteEditorPage />);
        fireEvent.click(screen.getByTitle('common.edit'));
        fireEvent.click(screen.getAllByTitle('studiesWorkspace.voiceRecord')[0]);
        // The recording is kept on the device before it is transcribed; wait for the text to land.
        const editorText = () => (screen.getByTestId('rich-markdown-editor') as HTMLTextAreaElement).value;
        for (let step = 0; step < 100 && !editorText().includes('Надиктованная мысль'); step += 1) {
            await act(async () => { await jest.advanceTimersByTimeAsync(10); });
        }
        expect(editorText()).toContain('Надиктованная мысль');
        // From the moment it is on screen: well inside the 1.5 s typing pause.
        await act(async () => { await jest.advanceTimersByTimeAsync(100); });

        expect(mockStageNote).toHaveBeenCalledWith(
            expect.objectContaining({ content: expect.stringContaining('Надиктованная мысль'), dictationSourceIds: [expect.any(String)] }),
            { action: expect.objectContaining({ kind: 'study-note-field', field: 'content', saveImmediately: true }) },
        );
        jest.useRealTimers();
    });

    it('navigates to the previous note when the left chevron is clicked', () => {
        render(<StudyNoteEditorPage />);

        const prevButton = screen.getByTitle('common.previous');
        fireEvent.click(prevButton);

        expect(mockRouter.push).toHaveBeenCalledWith('/studies/note-0?tag=tag1');
    });

    it('navigates to the next note when the right chevron is clicked', () => {
        render(<StudyNoteEditorPage />);

        const nextButton = screen.getByTitle('common.next');
        fireEvent.click(nextButton);

        expect(mockRouter.push).toHaveBeenCalledWith('/studies/note-2?tag=tag1');
    });

    it('responds to ArrowLeft and ArrowRight keyboard events when not editing', () => {
        render(<StudyNoteEditorPage />);

        // Trigger ArrowLeft
        fireEvent.keyDown(document, { key: 'ArrowLeft' });
        expect(mockRouter.push).toHaveBeenCalledWith('/studies/note-0?tag=tag1');

        // Trigger ArrowRight
        fireEvent.keyDown(document, { key: 'ArrowRight' });
        expect(mockRouter.push).toHaveBeenCalledWith('/studies/note-2?tag=tag1');
    });

    it('keeps arrows on the current note while a nonmodal panel is open, then resumes paging', () => {
        const { rerender } = render(
            <><StudyNoteEditorPage /><section data-keyboard-overlay><button>Open sermon</button></section></>
        );
        const menuItem = screen.getByRole('button', { name: 'Open sermon' });
        fireEvent.keyDown(menuItem, { key: 'ArrowLeft' });
        fireEvent.keyDown(menuItem, { key: 'ArrowRight' });
        expect(mockRouter.push).not.toHaveBeenCalled();

        rerender(<><StudyNoteEditorPage /><section data-keyboard-overlay hidden /></>);
        fireEvent.keyDown(document, { key: 'ArrowRight' });
        expect(mockRouter.push).toHaveBeenCalledWith('/studies/note-2?tag=tag1');
    });

    it('does NOT respond to keyboard navigation when in editing mode', () => {
        render(<StudyNoteEditorPage />);

        // Switch to editing mode
        const editButton = screen.getByTitle('common.edit');
        fireEvent.click(editButton);

        // Try ArrowLeft
        fireEvent.keyDown(document, { key: 'ArrowLeft' });
        expect(mockRouter.push).not.toHaveBeenCalled();
    });

    it('leaves an arrow typed into a field to the field, and keeps the arrows while the comment\'s window is open', () => {
        const comment: StudyNote = { ...mockNotes[1], type: 'comment' };
        (useStudyNotes as jest.Mock).mockReturnValue({
            uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [mockNotes[0], comment, mockNotes[2]], loading: false, createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn(),
        });
        render(<StudyNoteEditorPage />);

        const field = document.createElement('input');
        document.body.appendChild(field);
        fireEvent.keyDown(field, { key: 'ArrowLeft' });
        expect(mockRouter.push).not.toHaveBeenCalled();
        field.remove();

        // Leaving now would close the window with its words unasked.
        fireEvent.click(screen.getByTitle('common.edit'));
        expect(screen.getByTestId('comment-window')).toBeInTheDocument();
        fireEvent.keyDown(document, { key: 'ArrowRight' });
        expect(mockRouter.push).not.toHaveBeenCalled();
    });

    it('names a comment\'s page by its place, not «untitled», and shows it no tags or outline to fill', () => {
        const comment: StudyNote = { ...mockNotes[1], type: 'comment', title: '', tags: [], scriptureRefs: [{ id: 'r', bible: 'rst', book: 'Isaiah', chapter: 40, fromVerse: 31 }] };
        (useStudyNotes as jest.Mock).mockReturnValue({
            uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [mockNotes[0], comment, mockNotes[2]], loading: false, createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn(),
        });
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
        render(<StudyNoteEditorPage />);
        expect(screen.getAllByRole('heading', { level: 1 })[0]).toHaveTextContent(/40:31/);
        expect(screen.queryByText('studiesWorkspace.untitled')).not.toBeInTheDocument();
        expect(screen.queryByText('studiesWorkspace.tags')).not.toBeInTheDocument();
        expect(screen.queryByText('notePanel.outlineEmpty')).not.toBeInTheDocument();
    });

    it('renders disabled buttons when at the boundaries of a list', () => {
        // Search 'Note' matches all 3: note-0, note-1, note-2
        const searchNoteParams = new URLSearchParams('search=Note');
        (useSearchParams as jest.Mock).mockReturnValue(searchNoteParams);

        // At the start (note-0)
        (useParams as jest.Mock).mockReturnValue({ id: 'note-0' });
        const { rerender } = render(<StudyNoteEditorPage />);

        expect(screen.getByTitle('common.previous')).toBeDisabled();
        expect(screen.getByTitle('common.next')).toBeEnabled();
        expect(screen.getByText('1 / 3')).toBeInTheDocument();

        // At the end (note-2)
        (useParams as jest.Mock).mockReturnValue({ id: 'note-2' });
        rerender(<StudyNoteEditorPage />);

        expect(screen.getByTitle('common.previous')).toBeEnabled();
        expect(screen.getByTitle('common.next')).toBeDisabled();
        expect(screen.getByText('3 / 3')).toBeInTheDocument();
    });

    it('hides navigation when only one note matches the filter', () => {
        const singleNoteParams = new URLSearchParams('search=Next');
        (useSearchParams as jest.Mock).mockReturnValue(singleNoteParams);
        (useParams as jest.Mock).mockReturnValue({ id: 'note-2' });

        render(<StudyNoteEditorPage />);

        expect(screen.queryByTitle('common.previous')).not.toBeInTheDocument();
        expect(screen.queryByText('1 / 1')).not.toBeInTheDocument();
    });

    describe('Note / Question Mode Toggle', () => {
        it('toggles between Note and Question in edit mode, the note green, a comment not offered', () => {
            render(<StudyNoteEditorPage />);
            expect(screen.getByText('Current Note')).toBeInTheDocument();

            // Enter edit mode
            fireEvent.click(screen.getByTitle('common.edit'));

            const noteBtn = screen.getByRole('button', { name: 'studiesWorkspace.type.note' });
            const qBtn = screen.getByRole('button', { name: 'studiesWorkspace.type.question' });

            fireEvent.click(qBtn);
            expect(qBtn).toHaveClass('bg-amber-100'); // the selected class for question

            // A comment is not chosen on the page: it is written and edited only in its window.
            expect(screen.queryByRole('button', { name: 'studiesWorkspace.type.comment' })).not.toBeInTheDocument();

            fireEvent.click(noteBtn);
            expect(noteBtn).toHaveClass('bg-emerald-100'); // the selected class for note
        });

        it('displays badges for Note and Question type in read-only mode', () => {
            render(<StudyNoteEditorPage />);

            // By default, it's a note. In read-only mode, check if note badge is shown.
            // The badge is a chip, so the plate is on the chip, not on the label inside it.
            const noteChip = screen.getByText('studiesWorkspace.type.note').closest('span.rounded-full');
            expect(noteChip?.className).toMatch(/bg-emerald-\d+/);

            // Switch to edit mode, change to question, then switch back to read-only
            fireEvent.click(screen.getByTitle('common.edit'));
            fireEvent.click(screen.getByRole('button', { name: 'studiesWorkspace.type.question' }));
            fireEvent.click(screen.getByTitle('common.done')); // exit edit mode

            // Check if question badge is shown in amber
            const questionChip = screen.getByText('studiesWorkspace.type.question').closest('span.rounded-full');
            expect(questionChip?.className).toMatch(/text-amber-\d+/);
        });
    });

    it('adds and toggles tags correctly', async () => {
        render(<StudyNoteEditorPage />);

        // The tag on the note, and the plate by the arrows naming it: this address came from the list filtered by it.
        expect(screen.getAllByText('tag1')).toHaveLength(2);
        // Enter edit mode
        fireEvent.click(screen.getByTitle('common.edit'));

        // Toggle off tag1 (click the X button)
        const tag1Container = screen.getByText('tag1').parentElement;
        const xButton = within(tag1Container!).getByRole('button');
        fireEvent.click(xButton);
        await waitFor(() => {
            expect(screen.queryByText('tag1')).not.toBeInTheDocument();
        });

        // Add a new tag
        const tagInput = screen.getByPlaceholderText('studiesWorkspace.addTag');
        fireEvent.change(tagInput, { target: { value: 'new-tag' } });
        fireEvent.keyDown(tagInput, { key: 'Enter' });

        expect(screen.getByText('new-tag')).toBeInTheDocument();
    });

    describe('where else a tag is (the tags overview)', () => {
        const taggedNotes: StudyNote[] = [
            { ...mockNotes[0], tags: ['tag1', 'shared'] },
            { ...mockNotes[1], tags: ['tag1', 'shared', 'solo'] },
            { ...mockNotes[2], tags: ['tag1'] },
        ];
        const tagChip = (tag: string) => screen.getAllByText(tag).map(label => label.closest('.rounded-xl')).find(chip => chip?.closest('header') === null) as HTMLElement;

        beforeEach(() => {
            mockLensSnapshots.mockReset();
            (useStudyNotes as jest.Mock).mockReturnValue({
                uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: taggedNotes, noteDelivery: acceptedNoteDelivery(),
                loading: false, createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn(),
            });
        });

        afterEach(() => { mockLensSnapshots.mockReset(); });

        it('shows how many other notes carry a tag, and outlines a tag of this note only', () => {
            render(<StudyNoteEditorPage />);

            expect(within(tagChip('tag1')).getByText('2')).toBeInTheDocument();
            expect(within(tagChip('shared')).getByText('1')).toBeInTheDocument();
            expect(tagChip('solo')).toHaveClass('bg-transparent', 'ring-1');
            expect(tagChip('solo')).toHaveAttribute('aria-label', 'studiesWorkspace.tagOverview.onlyHere');
        });

        it('draws no tag as this note\'s only one while the notes are still being read', () => {
            (useStudyNotes as jest.Mock).mockReturnValue({ ...(useStudyNotes as jest.Mock)(), loading: true });
            render(<StudyNoteEditorPage />);

            expect(tagChip('solo')).not.toHaveClass('bg-transparent');
            expect(tagChip('solo')).not.toHaveAttribute('aria-label');
        });

        it('opens the overview with the pressed tag chosen, and a listed note inside that tag', () => {
            render(<StudyNoteEditorPage />);

            fireEvent.click(tagChip('shared'));
            const overview = screen.getByRole('dialog', { name: 'studiesWorkspace.tags' });
            expect(within(overview).getByText('shared').closest('[role="button"]')).toHaveAttribute('aria-pressed', 'true');

            fireEvent.click(within(overview).getByRole('button', { name: /Prev Note/ }));
            expect(mockRouter.push).toHaveBeenCalledWith('/studies/note-0?tag=shared');
            expect(screen.queryByRole('dialog', { name: 'studiesWorkspace.tags' })).not.toBeInTheDocument();
        });

        it('keeps a tag a plain chip with its ✕ while the note is edited', () => {
            render(<StudyNoteEditorPage />);
            fireEvent.click(screen.getByTitle('common.edit'));

            expect(tagChip('shared')).not.toHaveAttribute('role', 'button');
            fireEvent.click(tagChip('shared'));
            expect(screen.queryByRole('dialog', { name: 'studiesWorkspace.tags' })).not.toBeInTheDocument();
            expect(within(tagChip('shared')).getByRole('button', { name: 'studiesWorkspace.removeTag' })).toBeInTheDocument();
        });

        it('goes through the notes with every tag of the address, or with any of them', () => {
            (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('tag=tag1&tag=shared'));
            const { unmount } = render(<StudyNoteEditorPage />);
            expect(screen.getByText('2 / 2')).toBeInTheDocument();
            unmount();

            (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('tag=solo&tag=shared&tagMatch=any'));
            render(<StudyNoteEditorPage />);
            expect(screen.getByText('2 / 2')).toBeInTheDocument();
            expect(screen.getByText('solo studiesWorkspace.tagOverview.joinAny shared')).toBeInTheDocument();
        });

        it('names the tag the arrows go by, and its ✕ gives them every note back', () => {
            (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('tag=shared&search=x'));
            (useStudyNotes as jest.Mock).mockReturnValue({ ...(useStudyNotes as jest.Mock)(), notes: taggedNotes.map(note => ({ ...note, content: `${note.content} x` })) });
            render(<StudyNoteEditorPage />);

            const plate = screen.getAllByText('shared').map(label => label.closest('header')).find(Boolean) as HTMLElement;
            expect(within(plate).getByTitle('studiesWorkspace.tagOverview.browsingBy')).toBeInTheDocument();
            fireEvent.click(within(plate).getByRole('button', { name: 'studiesWorkspace.tagOverview.browseAll' }));
            // Every note: no filter of the list stays behind in the address either.
            expect(window.location.pathname + window.location.search).toBe('/studies/note-1');
            expect(mockRouter.replace).not.toHaveBeenCalled();
        });

        it('opens a note from the overview inside the chosen tags only, leaving the list\'s tab, book and search behind', () => {
            (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('tab=questions&book=John&search=x&tag=tag1'));
            render(<StudyNoteEditorPage />);

            fireEvent.click(tagChip('shared'));
            fireEvent.click(within(screen.getByRole('dialog', { name: 'studiesWorkspace.tags' })).getByRole('button', { name: 'Prev Note' }));
            expect(mockRouter.push).toHaveBeenCalledWith('/studies/note-0?tag=shared');
        });

        it('lets no arrow key leave the note while a window lies over it', () => {
            render(<StudyNoteEditorPage />);
            fireEvent.click(tagChip('shared'));
            fireEvent.keyDown(document, { key: 'ArrowRight' });
            fireEvent.keyDown(document, { key: 'ArrowLeft' });
            expect(mockRouter.push).not.toHaveBeenCalled();

            // Closed, the arrows walk again.
            fireEvent.click(within(screen.getByRole('dialog', { name: 'studiesWorkspace.tags' })).getByRole('button', { name: 'common.close' }));
            fireEvent.keyDown(document, { key: 'ArrowRight' });
            expect(mockRouter.push).toHaveBeenCalledWith('/studies/note-2?tag=tag1');
        });

        it('lets no arrow key leave the note over a phone\'s open properties sheet', () => {
            mockViewport.wide = false;
            mockViewport.roomy = false;
            try {
                render(<StudyNoteEditorPage />);
                // With the sheet closed the arrows walk.
                fireEvent.keyDown(document, { key: 'ArrowRight' });
                expect(mockRouter.push).toHaveBeenCalledWith('/studies/note-2?tag=tag1');
                mockRouter.push.mockClear();

                fireEvent.click(screen.getAllByRole('button').find(button => button.getAttribute('aria-haspopup') === 'dialog' && button.closest('header')) as HTMLElement);
                fireEvent.keyDown(document, { key: 'ArrowRight' });
                expect(mockRouter.push).not.toHaveBeenCalled();
            } finally {
                mockViewport.wide = true;
                mockViewport.roomy = true;
            }
        });

        it('keeps the tag lens when a confirmed removal is reversed before finishing the same edit', async () => {
            (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('tag=shared'));
            const initial = (useStudyNotes as jest.Mock)();
            const page = render(<StudyNoteEditorPage />);
            fireEvent.click(screen.getByTitle('common.edit'));
            fireEvent.click(within(tagChip('shared')).getByRole('button', { name: 'studiesWorkspace.removeTag' }));
            const removed = taggedNotes.map(note => note.id === 'note-1' ? { ...note, tags: ['tag1', 'solo'] } : note);
            (useStudyNotes as jest.Mock).mockReturnValue({ ...initial, notes: removed });
            page.rerender(<StudyNoteEditorPage />);
            expect(mockRouter.replace).not.toHaveBeenCalled();

            const input = screen.getByPlaceholderText('studiesWorkspace.addTag');
            fireEvent.change(input, { target: { value: 'shared' } });
            fireEvent.keyDown(input, { key: 'Enter' });
            (useStudyNotes as jest.Mock).mockReturnValue({ ...initial, notes: taggedNotes });
            page.rerender(<StudyNoteEditorPage />);
            fireEvent.click(screen.getByTitle('common.done'));

            await waitFor(() => expect(screen.getByText('2 / 2')).toBeInTheDocument());
            expect(mockRouter.replace).not.toHaveBeenCalled();
            fireEvent.keyDown(document, { key: 'ArrowLeft' });
            expect(mockRouter.push).toHaveBeenCalledWith('/studies/note-0?tag=shared');
        });

        it('drops the tag lens once a lasting removal is confirmed after editing', () => {
            (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('tag=shared&view=detail'));
            const initial = (useStudyNotes as jest.Mock)();
            const page = render(<StudyNoteEditorPage />);
            fireEvent.click(screen.getByTitle('common.edit'));
            fireEvent.click(within(tagChip('shared')).getByRole('button', { name: 'studiesWorkspace.removeTag' }));
            const removed = taggedNotes.map(note => note.id === 'note-1' ? { ...note, tags: ['tag1', 'solo'] } : note);
            const pending = new Map(initial.noteDelivery);
            pending.set('note-1', { pending: true, needsAttention: false });
            (useStudyNotes as jest.Mock).mockReturnValue({ ...initial, notes: removed, noteDelivery: pending });
            page.rerender(<StudyNoteEditorPage />);
            fireEvent.click(screen.getByTitle('common.done'));
            expect(mockRouter.replace).not.toHaveBeenCalled();

            (useStudyNotes as jest.Mock).mockReturnValue({ ...initial, notes: removed });
            page.rerender(<StudyNoteEditorPage />);
            expect(mockRouter.replace).toHaveBeenCalledTimes(1);
            expect(mockRouter.replace).toHaveBeenCalledWith('/studies/note-1?view=detail');
        });

        it('drops the lens after the tag is removed even while the edited title waits to save', () => {
            (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('tag=shared'));
            const initial = (useStudyNotes as jest.Mock)();
            const page = render(<StudyNoteEditorPage />);
            fireEvent.click(screen.getByTitle('common.edit'));
            fireEvent.click(within(tagChip('shared')).getByRole('button', { name: 'studiesWorkspace.removeTag' }));
            const removed = { ...taggedNotes[1], tags: ['tag1', 'solo'] };
            mockLensSnapshots.mockReturnValue({ confirmed: removed });
            const pending = new Map(initial.noteDelivery);
            pending.set('note-1', { pending: true, needsAttention: false });
            (useStudyNotes as jest.Mock).mockReturnValue({ ...initial, notes: [taggedNotes[0], removed, taggedNotes[2]], noteDelivery: pending });
            page.rerender(<StudyNoteEditorPage />);
            fireEvent.change(screen.getByDisplayValue('Current Note'), { target: { value: 'Title waiting to save' } });
            fireEvent.click(screen.getByTitle('common.done'));
            expect(mockRouter.replace).toHaveBeenCalledWith('/studies/note-1');
        });

        it('holds the lens while a newer observed note still carries it', () => {
            (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('tag=shared'));
            const initial = (useStudyNotes as jest.Mock)();
            const removed = { ...taggedNotes[1], tags: ['tag1', 'solo'] };
            (useStudyNotes as jest.Mock).mockReturnValue({ ...initial, notes: [taggedNotes[0], removed, taggedNotes[2]] });
            mockLensSnapshots.mockReturnValue({ confirmed: removed, remote: taggedNotes[1] });
            const page = render(<StudyNoteEditorPage />);
            expect(mockRouter.replace).not.toHaveBeenCalled();

            mockLensSnapshots.mockReturnValue({ confirmed: removed });
            page.rerender(<StudyNoteEditorPage />);
            expect(mockRouter.replace).toHaveBeenCalledWith('/studies/note-1');
        });

        it('holds the lens from a newer server observation before the editor has adopted it', () => {
            (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('tag=shared'));
            const initial = (useStudyNotes as jest.Mock)();
            const removed = { ...taggedNotes[1], tags: ['tag1', 'solo'] };
            (useStudyNotes as jest.Mock).mockReturnValue({ ...initial, notes: [taggedNotes[0], removed, taggedNotes[2]] });
            mockLensSnapshots.mockReturnValue({ confirmed: removed, observed: { note: taggedNotes[1], revision: 2 } });
            const page = render(<StudyNoteEditorPage />);
            expect(mockRouter.replace).not.toHaveBeenCalled();

            mockLensSnapshots.mockReturnValue({ confirmed: removed, observed: { note: taggedNotes[1], revision: 0 } });
            page.rerender(<StudyNoteEditorPage />);
            expect(mockRouter.replace).toHaveBeenCalledWith('/studies/note-1');
        });

        it('holds the lens when the collection sees the newer saved tag before the open note', () => {
            (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('tag=shared'));
            const initial = (useStudyNotes as jest.Mock)();
            const page = render(<StudyNoteEditorPage />);
            fireEvent.click(screen.getByTitle('common.edit'));
            fireEvent.click(within(tagChip('shared')).getByRole('button', { name: 'studiesWorkspace.removeTag' }));
            const removed = { ...taggedNotes[1], tags: ['tag1', 'solo'] };
            mockLensSnapshots.mockReturnValue({ confirmed: removed });
            const withObservation = (revision: number) => ({
                ...initial,
                notePresence: (id: string) => ({
                    kind: 'present', source: 'server',
                    snapshot: { resource: { collection: 'studyNotes', id }, value: taggedNotes[1], metadata: { generation: 'shown', revision } },
                }),
            });
            (useStudyNotes as jest.Mock).mockReturnValue(withObservation(2));
            page.rerender(<StudyNoteEditorPage />);
            fireEvent.click(screen.getByTitle('common.done'));
            expect(mockRouter.replace).not.toHaveBeenCalled();

            (useStudyNotes as jest.Mock).mockReturnValue(withObservation(0));
            page.rerender(<StudyNoteEditorPage />);
            expect(mockRouter.replace).toHaveBeenCalledWith('/studies/note-1');
        });

        it('drops a lens the note is not in, rather than name it beside arrows with nowhere to go', () => {
            (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams('tag=absent&search=x'));
            render(<StudyNoteEditorPage />);

            expect(mockRouter.replace).toHaveBeenCalledWith('/studies/note-1?search=x');
            expect(within(screen.getByRole('banner')).queryByText('absent')).not.toBeInTheDocument();
        });

        it('draws plain chips from a read that failed or is incomplete, and while the note is edited', () => {
            const collection = (useStudyNotes as jest.Mock)();
            for (const read of [{ complete: false }, { error: new Error('offline') }]) {
                (useStudyNotes as jest.Mock).mockReturnValue({ ...collection, ...read });
                const { unmount } = render(<StudyNoteEditorPage />);
                expect(tagChip('solo')).not.toHaveClass('bg-transparent');
                expect(within(tagChip('tag1')).queryByText('2')).not.toBeInTheDocument();
                unmount();
            }

            (useStudyNotes as jest.Mock).mockReturnValue(collection);
            render(<StudyNoteEditorPage />);
            fireEvent.click(screen.getByTitle('common.edit'));
            expect(tagChip('solo')).not.toHaveClass('bg-transparent');
            expect(tagChip('solo')).not.toHaveAttribute('aria-label');
            expect(within(tagChip('tag1')).queryByText('2')).not.toBeInTheDocument();
        });

        it('keeps the phone tag line outside the controls that change height', () => {
            mockViewport.wide = false;
            mockViewport.roomy = false;
            try {
                render(<StudyNoteEditorPage />);
                const plate = within(screen.getByRole('banner')).getByText('tag1');
                const arrows = screen.getByTitle('common.next').closest('.h-11') as HTMLElement;
                const folding = arrows.parentElement as HTMLElement;
                const tagRow = plate.closest('.h-7') as HTMLElement;
                expect(folding).not.toContainElement(plate);
                expect(folding).toHaveClass('h-11');
                expect(folding.nextElementSibling).toBe(tagRow);
                expect(tagRow).toHaveClass('overflow-hidden');
            } finally {
                mockViewport.wide = true;
                mockViewport.roomy = true;
            }
        });
    });

    it('announces suggestions ready for review and preserves the note until explicit application', async () => {
        mockAiFeedbackText = enTranslations.studiesWorkspace.aiAnalyze.success;
        const originalMatchMedia = window.matchMedia;
        window.matchMedia = jest.fn().mockImplementation((media: string) => ({
            media, matches: false, onchange: null,
            addEventListener: jest.fn(), removeEventListener: jest.fn(),
            addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn(),
        }));
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ success: true, data: { title: 'Suggested title', tags: ['suggested-tag'] } }),
        });
        const view = render(<><Toaster /><StudyNoteEditorPage /></>);
        try {
            fireEvent.click(screen.getByTitle('common.edit'));
            const title = screen.getByPlaceholderText('studiesWorkspace.titlePlaceholder');
            const editor = screen.getByTestId('rich-markdown-editor');
            const originalContent = (editor as HTMLTextAreaElement).value;
            const analyze = async () => {
                fireEvent.click(screen.getByTitle('studiesWorkspace.aiAnalyze.button'));
                fireEvent.click(await screen.findByText('studiesWorkspace.aiAnalyze.full'));
                return screen.findByRole('button', { name: 'studiesWorkspace.aiAnalyze.applySelected' });
            };

            await analyze();
            expect(await screen.findByText(mockAiFeedbackText)).toHaveTextContent('Suggestions are ready to review.');
            expect(title).toHaveValue('Current Note');
            expect(editor).toHaveValue(originalContent);
            fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }));
            await waitFor(() => expect(screen.queryByRole('button', { name: 'studiesWorkspace.aiAnalyze.applySelected' })).not.toBeInTheDocument());
            expect(title).toHaveValue('Current Note');
            expect(editor).toHaveValue(originalContent);
            expect(screen.queryByText('suggested-tag')).not.toBeInTheDocument();

            fireEvent.click(await analyze());
            await waitFor(() => expect(title).toHaveValue('Suggested title'));
            expect(screen.getByText('suggested-tag')).toBeInTheDocument();
            expect(editor).toHaveValue(originalContent);
        } finally {
            act(() => toast.dismiss());
            view.unmount();
            window.matchMedia = originalMatchMedia;
        }
    });

    it('triggers AI analysis and applies results', async () => {
        // Mock fetch for AI analysis
        const mockAIResponse = {
            success: true,
            data: {
                title: 'AI Title',
                tags: ['ai-tag'],
                scriptureRefs: [{ book: 'John', chapter: 3, fromVerse: 16 }]
            }
        };
        (global.fetch as jest.Mock) = jest.fn().mockResolvedValue({
            ok: true,
            json: jest.fn().mockResolvedValue(mockAIResponse)
        });

        render(<StudyNoteEditorPage />);

        // Enter edit mode
        fireEvent.click(screen.getByTitle('common.edit'));

        // Clear the title first (AI only sets title if it's empty)
        const titleInput = screen.getByPlaceholderText('studiesWorkspace.titlePlaceholder');
        fireEvent.change(titleInput, { target: { value: '' } });

        // Trigger AI Analyze
        const aiButton = screen.getByTitle('studiesWorkspace.aiAnalyze.button');
        fireEvent.click(aiButton);

        const fullOption = await screen.findByText('studiesWorkspace.aiAnalyze.full');
        fireEvent.click(fullOption);

        await waitFor(() => {
            expect(global.fetch).toHaveBeenCalledWith('/api/studies/analyze', expect.any(Object));
        });

        // Apply results from modal
        const applyBtn = await screen.findByText('studiesWorkspace.aiAnalyze.applySelected');
        fireEvent.click(applyBtn);

        // Wait for AI results to be applied
        await waitFor(() => {
            expect(screen.getByDisplayValue('AI Title')).toBeInTheDocument();
        });

        expect(screen.getByText('ai-tag')).toBeInTheDocument();
    });


    it('offers a linked legacy recording only in its own unfinished note after another editor opens', async () => {
        localStorage.clear();
        const sourceId = 'only-first-note-audio';
        const blob = new Blob(['first note voice'], { type: 'audio/webm' });
        mockRecordingRows.set(sourceId, { id: sourceId, ownerId: 'user-1', context: 'study', contextId: 'new',
            blob, mimeType: blob.type, sizeBytes: blob.size, createdAt: 1, transcript: 'First note words' });
        localStorage.setItem(draftKey('user-1', 'new~first-audio-note', 'note'), JSON.stringify({ savedAt: 1, creationTargetId: 'first-audio-note',
            value: { title: '', content: '', tags: [], scriptureRefs: [], type: 'note', recordingSourceIds: [sourceId] } }));
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', '/studies/new?draft=new~first-audio-note&draftOwner=user-1');
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams(window.location.search));
        const createNote = jest.fn();
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false, createNote, updateNote: jest.fn(), deleteNote: jest.fn() });
        global.fetch = jest.fn();
        const first = render(<StudyNoteEditorPage />);
        try {
            expect(await screen.findByRole('button', { name: 'audio.draft.resend' })).toBeVisible();
            expect(screen.queryByRole('button', { name: 'unsavedDraft.restore' })).not.toBeInTheDocument();
            expect(screen.getByTestId('rich-markdown-editor')).toHaveValue('');
        } finally { first.unmount(); }
        window.history.replaceState(null, '', '/studies/new');
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
        const second = render(<StudyNoteEditorPage />);
        try {
            await act(async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); });
            expect(screen.queryByRole('button', { name: 'audio.draft.resend' })).not.toBeInTheDocument();
            expect(screen.getByTestId('rich-markdown-editor')).toHaveValue('');
            expect((mockRecordingRows.get(sourceId) as { blob: Blob }).blob).toBe(blob);
            expect(createNote).not.toHaveBeenCalled();
            expect(global.fetch).not.toHaveBeenCalled();
        } finally { second.unmount(); localStorage.clear(); }
    });

    it('keeps an authored variant held after automatically adopting another audio-only copy', async () => {
        localStorage.clear();
        const docId = 'new~audio-with-other-words';
        const authoredKey = draftKey('user-1', docId, 'note', 'authored-opening');
        const audioKey = draftKey('user-1', docId, 'note', 'audio-opening');
        const common = { title: '', tags: [], scriptureRefs: [], type: 'note' };
        localStorage.setItem(authoredKey, JSON.stringify({ savedAt: 10, creationTargetId: 'audio-with-other-words', value: { ...common, content: 'Other authored words' } }));
        localStorage.setItem(audioKey, JSON.stringify({ savedAt: 20, creationTargetId: 'audio-with-other-words', value: { ...common, content: '', recordingSourceIds: ['audio-only-source'] } }));
        const original = localStorage.getItem(authoredKey);
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', `/studies/new?draft=${docId}&draftOwner=user-1`);
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams(window.location.search));
        const createNote = jest.fn();
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false, createNote, updateNote: jest.fn(), deleteNote: jest.fn() });
        const view = render(<StudyNoteEditorPage />);
        try {
            expect(await screen.findByRole('button', { name: 'unsavedDraft.restore' })).toBeVisible();
            expect(screen.getAllByText('Other authored words').length).toBeGreaterThan(0);
            expect(screen.queryByTestId('rich-markdown-editor')).not.toBeInTheDocument();
            expect(localStorage.getItem(authoredKey)).toBe(original);
            expect(createNote).not.toHaveBeenCalled();
        } finally { view.unmount(); localStorage.clear(); }
    });

    it('keeps a raw-only question draft explicit so restoring preserves its chosen type', async () => {
        localStorage.clear();
        localStorage.setItem(draftKey('user-1', 'new~audio-question', 'note'), JSON.stringify({ savedAt: 1, creationTargetId: 'audio-question',
            value: { title: '', content: '', tags: [], scriptureRefs: [], type: 'question', recordingSourceIds: ['question-source'] } }));
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', '/studies/new?draft=new~audio-question&draftOwner=user-1');
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams(window.location.search));
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false, createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn() });
        const view = render(<StudyNoteEditorPage />);
        try {
            expect(await screen.findByRole('button', { name: 'unsavedDraft.restore' })).toBeVisible();
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'unsavedDraft.restore' })); });
            fireEvent.change(screen.getByTestId('rich-markdown-editor'), { target: { value: 'Question words' } });
            view.unmount();
            expect(mockStageNote).toHaveBeenLastCalledWith(expect.objectContaining({
                id: 'audio-question', type: 'question', content: 'Question words', recordingSourceIds: ['question-source'],
            }), expect.any(Object));
        } finally { view.unmount(); localStorage.clear(); }
    });

    it('parks fresh new-note audio at its reserved note identity before any create', async () => {
        localStorage.clear();
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', '/studies/new');
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
        const createNote = jest.fn();
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false, createNote, updateNote: jest.fn(), deleteNote: jest.fn() });
        global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 503, statusText: 'Unavailable', json: async () => ({ error: 'QA refusal', retryable: false }) });
        const view = render(<StudyNoteEditorPage />);
        try {
            const reserved = new URLSearchParams(window.location.search).get('draft')!.slice(4);
            fireEvent.click(screen.getByTitle('studiesWorkspace.voiceRecord'));
            await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
            const source = Array.from(mockRecordingRows.values()).find((row: any) => row?.blob) as { contextId: string };
            expect(source.contextId).toBe(reserved);
            expect(createNote).not.toHaveBeenCalled();
        } finally { view.unmount(); localStorage.clear(); }
    });

    it('keeps one reserved destination when typing starts before the recording is saved', async () => {
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
        window.history.replaceState(null, '', '/studies/new');
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', notes: [], loading: false, deleteNote: jest.fn() });
        global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 503, statusText: 'Unavailable', json: async () => ({ error: 'QA refusal', retryable: false }) });
        let finishPark!: () => void;
        const parked = new Promise<void>(resolve => { finishPark = resolve; });
        const idb = await import('idb-keyval');
        jest.mocked(idb.update).mockImplementationOnce(async (id, change) => {
            await parked;
            mockRecordingRows.set(String(id), change(mockRecordingRows.get(String(id))));
        });
        const view = render(<StudyNoteEditorPage />);
        try {
            const reserved = new URLSearchParams(window.location.search).get('draft')!.slice(4);
            fireEvent.change(screen.getByPlaceholderText('studiesWorkspace.titlePlaceholder'), { target: { value: 'Title while recording' } });
            fireEvent.click(screen.getByTitle('studiesWorkspace.voiceRecord'));
            await act(async () => { await Promise.resolve(); });
            expect(global.fetch).not.toHaveBeenCalled();
            expect(mockStageNote).toHaveBeenCalledWith(expect.objectContaining({ id: reserved, title: 'Title while recording' }), expect.any(Object));
            await act(async () => { finishPark(); await parked; });
            await waitFor(() => expect(global.fetch).toHaveBeenCalled());
            const source = Array.from(mockRecordingRows.values()).find((row: any) => row?.blob) as { id: string; contextId: string };
            expect(source.contextId).toBe(reserved);
            expect(mockStageNote).toHaveBeenLastCalledWith(expect.objectContaining({ id: reserved, recordingSourceIds: [source.id] }), undefined);
        } finally { finishPark(); view.unmount(); }
    });

    it('keeps the new-note destination while its microphone capture is active', async () => {
        window.localStorage.clear();
        const createNote = jest.fn((_note: Partial<StudyNote>, options?: { id: string }) => ({ acceptance: Promise.resolve({ kind: 'queued', receipt: 'active-note' }), persistence: new Promise<void>(() => undefined), note: { id: options?.id ?? 'active-note' } as StudyNote }));
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', '/studies/new');
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false, createNote, updateNote: jest.fn(), deleteNote: jest.fn() });
        global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 503, statusText: 'Unavailable', json: async () => ({ error: 'QA refusal', retryable: false }) });
        const view = render(<StudyNoteEditorPage />);
        try {
            const reserved = new URLSearchParams(window.location.search).get('draft')!.slice(4);
            fireEvent.change(screen.getByPlaceholderText('studiesWorkspace.titlePlaceholder'), { target: { value: 'Title during capture' } });
            fireEvent.click(screen.getByRole('button', { name: 'Start dictation capture' }));
            await act(async () => { await new Promise(resolve => setTimeout(resolve, 850)); });
            expect(window.location.pathname).toBe('/studies/' + reserved);
            fireEvent.click(screen.getByTitle('studiesWorkspace.voiceRecord'));
            await waitFor(() => expect(mockStageNote).toHaveBeenLastCalledWith(expect.objectContaining({
                id: reserved, recordingSourceIds: [expect.any(String)],
            }), undefined));
        } finally { view.unmount(); window.localStorage.clear(); }
    });

    it('keeps raw audio at the reserved address and attaches its transcript only after retry', async () => {
        window.localStorage.clear();
        const createNote = jest.fn((_note: Partial<StudyNote>, options?: { id: string }) => ({ acceptance: Promise.resolve({ kind: 'queued', receipt: 'new-raw-note' }), persistence: new Promise<void>(() => undefined), note: { id: options?.id ?? 'created-raw-note' } as StudyNote }));
        (useParams as jest.Mock).mockReturnValue({ id: 'new' });
        window.history.replaceState(null, '', '/studies/new');
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false, createNote, updateNote: jest.fn(() => ({ acceptance: Promise.resolve({ kind: 'queued', receipt: 'raw-words' }), persistence: new Promise<void>(() => undefined), result: new Promise(() => undefined) })), deleteNote: jest.fn() });
        global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 503, statusText: 'Unavailable', json: async () => ({ error: 'QA transcription refused', retryable: false }) });
        const view = render(<StudyNoteEditorPage />);
        fireEvent.click(screen.getByTitle('studiesWorkspace.voiceRecord'));
        await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
        const source = Array.from(mockRecordingRows.values()).find((row: any) => row?.blob) as { id: string };
        expect(source).toBeDefined();
        fireEvent.change(screen.getByPlaceholderText('studiesWorkspace.titlePlaceholder'), { target: { value: 'Typed after failed dictation' } });
        const destination = (mockRecordingRows.get(source.id) as { contextId: string }).contextId;
        expect(mockStageNote).toHaveBeenLastCalledWith(expect.objectContaining({ id: destination, recordingSourceIds: [source.id] }), expect.any(Object));
        expect(mockStageNote.mock.lastCall?.[0]).not.toHaveProperty('dictationSourceIds');
        // The circle offers the take that has just failed; the list of unfinished recordings does not repeat it.
        const retry = await screen.findByRole('button', { name: 'Retry the failed take' });
        expect(screen.queryByRole('button', { name: 'audio.draft.resend' })).not.toBeInTheDocument();
        (global.fetch as jest.Mock).mockResolvedValueOnce({ ok: true, json: async () => ({ success: true, polishedText: 'Recovered unrecognized words' }) });
        fireEvent.click(retry);
        await waitFor(() => expect(screen.getByPlaceholderText('studiesWorkspace.contentPlaceholder')).toHaveValue('Recovered unrecognized words'));
        expect(global.fetch).toHaveBeenCalledTimes(2);
        expect(mockStageNote.mock.lastCall?.[0]).toMatchObject({ id: destination, dictationSourceIds: [source.id] });
        view.unmount(); window.localStorage.clear();
    });

    it('does not append a cached recording whose source is already part of the restored note', async () => {
        const note = Object.assign({ ...mockNotes[1], content: 'Already dictated words' }, { dictationSourceIds: ['source-restored'] });
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [note], noteDelivery: acceptedNoteDelivery(), confirmedDictationSources: new Map([['note-1', ['source-restored']]]), loading: false,
            createNote: jest.fn(), updateNote: jest.fn(() => persistedWrite(Promise.resolve())), deleteNote: jest.fn() });
        const blob = new Blob(['original voice'], { type: 'audio/webm' });
        mockRecordingRows.set('source-restored', { id: 'source-restored', ownerId: 'user-1', context: 'study', contextId: 'note-1',
            blob, mimeType: blob.type, sizeBytes: blob.size, createdAt: 1, transcript: 'Already dictated words' });
        global.fetch = jest.fn() as jest.Mock;
        render(<StudyNoteEditorPage />);
        fireEvent.click(screen.getByTitle('common.edit'));
        await waitFor(() => expect((mockRecordingRows.get('source-restored') as { discarded?: boolean }).discarded).toBe(true));
        expect(screen.queryByRole('button', { name: 'audio.draft.resend' })).not.toBeInTheDocument();
        expect(screen.getByPlaceholderText('studiesWorkspace.contentPlaceholder')).toHaveValue('Already dictated words');
        expect(global.fetch).not.toHaveBeenCalled();
    });


    it('keeps cached audio when its transcript identity is only projected by a pending note', async () => {
        const note = Object.assign({ ...mockNotes[1], content: 'Already dictated words' }, { dictationSourceIds: ['source-restored'] });
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [note], noteDelivery: new Map([['note-1', { pending: true, needsAttention: false }]]), confirmedDictationSources: new Map(), loading: false,
            createNote: jest.fn(), updateNote: jest.fn(() => persistedWrite(Promise.resolve())), deleteNote: jest.fn() });
        const blob = new Blob(['original voice'], { type: 'audio/webm' });
        mockRecordingRows.set('source-restored', { id: 'source-restored', ownerId: 'user-1', context: 'study', contextId: 'note-1',
            blob, mimeType: blob.type, sizeBytes: blob.size, createdAt: 1, transcript: 'Already dictated words' });
        global.fetch = jest.fn() as jest.Mock;
        render(<StudyNoteEditorPage />);
        fireEvent.click(screen.getByTitle('common.edit'));
        const resend = await screen.findByRole('button', { name: 'audio.draft.resend' });
        await act(async () => { fireEvent.click(resend); for (let i = 0; i < 150; i++) await Promise.resolve(); });
        expect((mockRecordingRows.get('source-restored') as { blob?: Blob }).blob).toBe(blob);
        // Applied sources are hidden from the retry list; their raw audio must still remain durable.
        expect(screen.getByPlaceholderText('studiesWorkspace.contentPlaceholder')).toHaveValue('Already dictated words');
        expect(global.fetch).not.toHaveBeenCalled();
    });


    it('retires a restored legacy draft after saving content without dropping existing recording receipts', async () => {
        jest.useFakeTimers();
        window.localStorage.clear();
        let stored = { ...mockNotes[1], dictationSourceIds: ['old-dictation'], recordingSourceIds: ['old-recording'] };
        const key = 'draft:v1:user-1:note-1:note';
        window.localStorage.setItem(key, JSON.stringify({ savedAt: Date.now() - 60000, value: {
            title: stored.title, content: 'Recovered older words', tags: stored.tags,
            scriptureRefs: stored.scriptureRefs, type: stored.type,
        } }));
        const updateNote = jest.fn(({ updates }: { updates: Partial<StudyNote> }) => {
            stored = { ...stored, ...updates };
            return persistedWrite(Promise.resolve({ id: stored.id, revision: 5 }));
        });
        (useStudyNotes as jest.Mock).mockImplementation(() => ({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [stored], noteDelivery: new Map([[stored.id, { pending: false, needsAttention: false }]]), loading: false,
            createNote: jest.fn(), updateNote, deleteNote: jest.fn() }));
        const view = render(<StudyNoteEditorPage />);
        try {
            expect(screen.getByRole('status')).toHaveTextContent('Recovered older words');
            await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'unsavedDraft.restore' })); });
            enterNoteEditing('Recovered older words');
            await act(async () => { await jest.advanceTimersByTimeAsync(2500); });
            expect(mockImportCopy).toHaveBeenCalledWith([expect.objectContaining({ field: 'content' })]);
            expect(mockStageNote.mock.lastCall?.[0]).toMatchObject({
                content: 'Recovered older words', dictationSourceIds: ['old-dictation'], recordingSourceIds: ['old-recording'],
            });
            expect(window.localStorage.getItem(key)).toBeNull();
        } finally {
            view.unmount(); window.localStorage.clear(); jest.useRealTimers();
        }
    });

    it('keeps two different takes with identical words as two deliberate fragments', async () => {
        window.localStorage.clear();
        const updateNote = jest.fn(() => ({ acceptance: Promise.resolve({ kind: 'queued', receipt: 'voice-save' }),
            persistence: new Promise<void>(() => undefined), result: new Promise(() => undefined) }));
        (useStudyNotes as jest.Mock).mockReturnValue({ uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: mockNotes, noteDelivery: acceptedNoteDelivery(), loading: false,
            createNote: jest.fn(), updateNote, deleteNote: jest.fn() });
        global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, polishedText: 'Same words' }) });
        const view = render(<StudyNoteEditorPage />);
        fireEvent.click(screen.getByTitle('common.edit'));
        fireEvent.click(screen.getByTitle('studiesWorkspace.voiceRecord'));
        await waitFor(() => expect(screen.getByPlaceholderText('studiesWorkspace.contentPlaceholder')).toHaveValue('Content for Current Note\n\nSame words'));
        await act(async () => { await Promise.resolve(); });
        fireEvent.click(screen.getByTitle('studiesWorkspace.voiceRecord'));
        await waitFor(() => expect(screen.getByPlaceholderText('studiesWorkspace.contentPlaceholder')).toHaveValue('Content for Current Note\n\nSame words\n\nSame words'));
        expect(global.fetch).toHaveBeenCalledTimes(2);
        view.unmount(); window.localStorage.clear();
    });

    it('handles voice recording completion', async () => {
        const mockVoiceResponse = {
            success: true,
            polishedText: 'Transcribed text',
        };
        (global.fetch as jest.Mock) = jest.fn().mockResolvedValue({
            ok: true,
            json: jest.fn().mockResolvedValue(mockVoiceResponse)
        });

        render(<StudyNoteEditorPage />);

        // Enter edit mode
        fireEvent.click(screen.getByTitle('common.edit'));

        // Trigger recording completion via the mocked button
        const micButton = screen.getByTitle('studiesWorkspace.voiceRecord');
        fireEvent.click(micButton);

        // Wait for transcription to appear in content
        await waitFor(() => {
            expect(screen.getByPlaceholderText('studiesWorkspace.contentPlaceholder')).toHaveValue('Content for Current Note\n\nTranscribed text');
        });
    });

    it('navigates back using the back button', () => {
        render(<StudyNoteEditorPage />);

        const backButton = screen.getByTitle('common.back');
        fireEvent.click(backButton);

        expect(mockRouter.push).toHaveBeenCalledWith('/studies?tag=tag1');
    });

    it('renders a copy button in read-only mode and copies formatted note content', async () => {
        const mockWriteText = jest.fn().mockResolvedValue(undefined);
        Object.assign(navigator, {
            clipboard: { writeText: mockWriteText },
        });
        Object.defineProperty(window, 'isSecureContext', {
            writable: true,
            value: true,
        });

        render(<StudyNoteEditorPage />);

        const copyButton = screen.getByRole('button', { name: 'common.copy' });
        fireEvent.click(copyButton);

        await waitFor(() => {
            expect(mockWriteText).toHaveBeenCalledWith('# Current Note\n\nContent for Current Note');
        });
    });

    describe('Missing Coverage Tests', () => {
        it('stages a typed title at the reserved note address', () => {
            (useParams as jest.Mock).mockReturnValue({ id: 'new' });
            window.history.replaceState(null, '', '/studies/new');
            render(<StudyNoteEditorPage />);
            const id = new URLSearchParams(window.location.search).get('draft')!.slice(4);
            fireEvent.change(screen.getByPlaceholderText('studiesWorkspace.titlePlaceholder'), { target: { value: 'New Note' } });
            expect(mockStageNote).toHaveBeenLastCalledWith(expect.objectContaining({ id, title: 'New Note' }),
                { action: { kind: 'study-note-field', field: 'title', opening: '' } });
        });

        it('shows a refused creation and keeps the title in the editor', () => {
            (useParams as jest.Mock).mockReturnValue({ id: 'new' });
            window.history.replaceState(null, '', '/studies/new');
            const useNotes = jest.mocked(useStudyNotes);
            const collection = useNotes();
            const view = render(<StudyNoteEditorPage />);
            const id = new URLSearchParams(window.location.search).get('draft')!.slice(4);
            const input = screen.getByPlaceholderText('studiesWorkspace.titlePlaceholder');
            fireEvent.change(input, { target: { value: 'New Note' } });
            useNotes.mockReturnValue({ ...collection, noteDelivery: new Map([[id, { pending: false, needsAttention: true }]]) });
            view.rerender(<StudyNoteEditorPage />);
            expect(screen.getByText('dataSync.phase.refused')).toBeInTheDocument();
            expect(input).toHaveValue('New Note');
        });

        it('handles delete note click correctly', async () => {
            const mockDeleteNote = jest.fn(() => persistedWrite(Promise.resolve()));
            const mockDeleteShareLink = jest.fn(() => persistedWrite(Promise.resolve()));
            (useStudyNotes as jest.Mock).mockReturnValue({
                uid: 'user-1',
                subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: mockNotes, noteDelivery: acceptedNoteDelivery(),
                loading: false,
                createNote: jest.fn(),
                updateNote: jest.fn(),
                deleteNote: mockDeleteNote,
            });
            (useStudyNoteShareLinks as jest.Mock).mockReturnValue({
                shareLinks: [{ noteId: 'note-1', id: 'link-1' }],
                loading: false,
                deleteShareLink: mockDeleteShareLink,
            });
            (global.fetch as jest.Mock) = jest.fn().mockResolvedValue({
                ok: true,
                json: jest.fn().mockResolvedValue([{ noteId: 'note-1', id: 'link-1' }])
            });

            render(<StudyNoteEditorPage />);

            // Open ⋯ menu first, then click Delete
            const moreButton = screen.getByTitle('common.more');
            fireEvent.click(moreButton);
            const deleteButton = screen.getByText('common.delete');
            fireEvent.click(deleteButton);

            // The app asks in its own window; nothing is removed before the answer.
            const question = await screen.findByRole('dialog', { name: 'studiesWorkspace.deleteConfirm' });
            expect(mockDeleteNote).not.toHaveBeenCalled();
            fireEvent.click(within(question).getByRole('button', { name: 'common.delete' }));

            await waitFor(() => {
                expect(mockDeleteNote).toHaveBeenCalledWith('note-1');
                expect(mockDeleteShareLink).not.toHaveBeenCalled();
                // replace, not push: the note we are leaving has just been deleted, so it
                // must not stay one Back away — BUG-20260905.
                expect(mockRouter.replace).toHaveBeenCalledWith('/studies');
            });
        });

        it('handles AI analysis validation error (empty content)', async () => {
            render(<StudyNoteEditorPage />);
            fireEvent.click(screen.getByTitle('common.edit'));
            const contentInput = screen.getByTestId('rich-markdown-editor');
            fireEvent.change(contentInput, { target: { value: '   ' } });
            fireEvent.click(screen.getByTitle('studiesWorkspace.aiAnalyze.button'));
            expect(screen.getByTitle('studiesWorkspace.aiAnalyze.button')).toBeDisabled();
            // Whitespace-only content leaves nothing to analyze, so the button stays off.
        });

        it('handles AI analysis API failure response', async () => {
            const toastError = jest.spyOn(toast, 'error').mockImplementation(() => 'toast');
            try {
                render(<StudyNoteEditorPage />);
                fireEvent.click(screen.getByTitle('common.edit'));
                const contentInput = screen.getByTestId('rich-markdown-editor');
                fireEvent.change(contentInput, { target: { value: 'Something' } });
                (global.fetch as jest.Mock) = jest.fn().mockResolvedValue({
                    ok: true,
                    json: jest.fn().mockResolvedValue({ success: false, error: 'AI Error' })
                });
                fireEvent.click(screen.getByTitle('studiesWorkspace.aiAnalyze.button'));
                const fullOption = await screen.findByText('studiesWorkspace.aiAnalyze.full');
                fireEvent.click(fullOption);
                await waitFor(() => expect(toastError).toHaveBeenCalledWith('studiesWorkspace.aiAnalyze.error'));
            } finally {
                toastError.mockRestore();
            }
        });

        it('handles AI analysis network exception', async () => {
            const toastError = jest.spyOn(toast, 'error').mockImplementation(() => 'toast');
            try {
                render(<StudyNoteEditorPage />);
                fireEvent.click(screen.getByTitle('common.edit'));
                const contentInput = screen.getByTestId('rich-markdown-editor');
                fireEvent.change(contentInput, { target: { value: 'Something' } });
                (global.fetch as jest.Mock) = jest.fn().mockRejectedValue(new Error('Network error'));
                fireEvent.click(screen.getByTitle('studiesWorkspace.aiAnalyze.button'));
                const fullOption = await screen.findByText('studiesWorkspace.aiAnalyze.full');
                fireEvent.click(fullOption);
                await waitFor(() => expect(toastError).toHaveBeenCalledWith('studiesWorkspace.aiAnalyze.error'));
            } finally {
                toastError.mockRestore();
            }
        });

        it('hands changed body text and its opening to the editing session', () => {
            render(<StudyNoteEditorPage />);
            fireEvent.click(screen.getByTitle('common.edit'));
            const input = screen.getByTestId('rich-markdown-editor') as HTMLTextAreaElement;
            const opening = input.value;
            fireEvent.change(input, { target: { value: 'Changed body' } });
            expect(mockStageNote).toHaveBeenLastCalledWith(expect.objectContaining({ content: 'Changed body' }),
                { action: { kind: 'study-note-field', field: 'content', opening } });
        });

        it('shows a refused save and leaves the edited body available', () => {
            const useNotes = jest.mocked(useStudyNotes);
            const collection = useNotes();
            const view = render(<StudyNoteEditorPage />);
            fireEvent.click(screen.getByTitle('common.edit'));
            const input = screen.getByTestId('rich-markdown-editor');
            fireEvent.change(input, { target: { value: 'Changed for error' } });
            useNotes.mockReturnValue({ ...collection, noteDelivery: new Map([['note-1', { pending: false, needsAttention: true }]]) });
            view.rerender(<StudyNoteEditorPage />);
            expect(screen.getByText('dataSync.phase.refused')).toBeInTheDocument();
            expect(input).toHaveValue('Changed for error');
        });

    });
});

/**
 * Three viewport bands, three different places the note's outline and properties live.
 * The band in the middle is the one that broke: the properties moved into the sheet
 * below `lg`, but the button that opens the sheet only existed below `sm`, so between
 * 640 and 1023px they were mounted with nothing able to reach them.
 */
describe('StudyNoteEditorPage — where the outline and properties are reachable from', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.useRealTimers();
        // Each test opens on a clean device: words typed in an earlier test were left in its storage, and the page
        // offers them back as unsaved text — an offer that, unanswered, holds the page from writing.
        window.localStorage.clear();
        (useRouter as jest.Mock).mockReturnValue(mockRouter);
        (useParams as jest.Mock).mockReturnValue(mockParams);
        (useSearchParams as jest.Mock).mockReturnValue(mockSearchParams);
        (useStudyNotes as jest.Mock).mockReturnValue({
            uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: mockNotes, noteDelivery: acceptedNoteDelivery(), loading: false,
            createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn(),
        });
        (useTags as jest.Mock).mockReturnValue({ tags: { requiredTags: [], customTags: [] } });
        (useStudyNoteShareLinks as jest.Mock).mockReturnValue({
            shareLinks: [], loading: false, deleteShareLink: jest.fn(),
        });
    });

    afterEach(() => {
        mockViewport.wide = true;
        mockViewport.roomy = true;
    });

    it('tablet width without a side panel can still open the sheet', () => {
        mockViewport.wide = false;
        mockViewport.roomy = true;

        render(<StudyNoteEditorPage />);

        const opener = screen.getByRole('button', { name: 'notePanel.outline' });
        expect(opener).toHaveAttribute('aria-haspopup', 'dialog');
        expect(screen.getByRole('dialog', { hidden: true })).toBeInTheDocument();
    });

    it('phone width opens the sheet from the sticky title line', () => {
        mockViewport.wide = false;
        mockViewport.roomy = false;

        render(<StudyNoteEditorPage />);

        const beacons = screen
            .getAllByRole('button', { hidden: true })
            .filter((b) => b.getAttribute('aria-haspopup') === 'dialog');
        expect(beacons.length).toBeGreaterThan(0);
    });

    // BUG-20261119-note-phone-more-menu-clipped: on a phone the More menu opened inside the folding row of controls,
    // which clipped everything below its own 44 px — Delete was rendered but nobody could see or tap it. jsdom has
    // no layout, so the contract is the clip itself: an open, settled row does not hide what hangs below it.
    it('phone width: the More menu hangs below an open row of controls that does not clip it', () => {
        mockViewport.wide = false;
        mockViewport.roomy = false;

        const { container } = render(<StudyNoteEditorPage />);

        const more = screen.getByTitle('common.more');
        fireEvent.click(more);
        expect(screen.getByText('common.delete')).toBeInTheDocument();
        const header = more.closest('header');
        expect(header).not.toBeNull();
        const clipping: Element[] = [];
        for (let node: Element | null = more.parentElement; node && node !== header; node = node.parentElement) {
            if (node.classList.contains('overflow-hidden')) clipping.push(node);
        }
        expect(clipping).toEqual([]);
        expect(container.querySelector('header')).toBe(header);
    });

    it('a wide screen has the panel and never mounts the sheet at all', () => {
        mockViewport.wide = true;
        mockViewport.roomy = true;

        render(<StudyNoteEditorPage />);

        expect(screen.queryByRole('dialog', { hidden: true })).not.toBeInTheDocument();
    });

    // The sermons built on the note stand at the top (the owner, 2026-11-30, board «Проповеди из заметки — наверх»,
    // variant C): the side panel's own section on a wide screen, one capsule in the header where there is no panel —
    // and only there, so the same sermons never sit in two places.
    describe('the sermons built on the note', () => {
        it('a wide screen lists them in the side panel and draws no capsule', () => {
            mockViewport.wide = true;
            mockViewport.roomy = true;

            render(<StudyNoteEditorPage />);

            expect(screen.getByTestId('sermons-built-on-note-stub')).toHaveTextContent('note-1');
            expect(screen.queryByTestId('sermons-built-on-note-menu-stub')).not.toBeInTheDocument();
        });

        it('a phone puts the capsule at the end of the title line, compact, its list hanging to the left', () => {
            mockViewport.wide = false;
            mockViewport.roomy = false;

            render(<StudyNoteEditorPage />);

            const capsule = screen.getByTestId('sermons-built-on-note-menu-stub');
            expect(capsule).toHaveTextContent('note-1');
            expect(capsule).toHaveAttribute('data-compact', 'true');
            expect(capsule).toHaveAttribute('data-align', 'right');
            // The title line: the one with Back and the title that opens the sheet — it stays while reading.
            const line = capsule.parentElement as HTMLElement;
            expect(within(line).getByRole('button', { name: 'common.back' })).toBeInTheDocument();
            expect(line.querySelector('[aria-haspopup="dialog"]')).not.toBeNull();
            // ...and the sheet holds no second copy of them.
            const sheet = screen.getByRole('dialog', { hidden: true });
            expect(within(sheet).queryByTestId('sermons-built-on-note-stub')).not.toBeInTheDocument();
            expect(screen.queryByTestId('sermons-built-on-note-stub')).not.toBeInTheDocument();
        });

        it('a tablet without the panel puts the capsule in the header row after the note kind', () => {
            mockViewport.wide = false;
            mockViewport.roomy = true;

            render(<StudyNoteEditorPage />);

            const capsule = screen.getByTestId('sermons-built-on-note-menu-stub');
            expect(capsule).toHaveAttribute('data-compact', 'false');
            expect(capsule).toHaveAttribute('data-align', 'left');
            expect(capsule.closest('header')).not.toBeNull();
            expect(screen.queryByTestId('sermons-built-on-note-stub')).not.toBeInTheDocument();
        });

        // Codex review, 2026-11-30: a dialog inside the capsule closed when a phone was turned on its side — the header
        // changes its form at 640 px and the capsule is mounted anew — taking the typed title and a paid cut with it.
        it('renders the new-sermon dialog once, outside the header and the panel, at every width', () => {
            mockSermonDialog.open = true;
            try {
                for (const [wide, roomy] of [[true, true], [false, true], [false, false]] as const) {
                    mockViewport.wide = wide;
                    mockViewport.roomy = roomy;
                    const { unmount } = render(<StudyNoteEditorPage />);
                    const dialogs = screen.getAllByTestId('sermon-dialog-stub');
                    expect(dialogs).toHaveLength(1);
                    expect(dialogs[0].closest('header')).toBeNull();
                    expect(dialogs[0].closest('aside')).toBeNull();
                    unmount();
                }
            } finally {
                mockSermonDialog.open = false;
            }
        });

        // Codex review, 2026-11-30: with the sermons first on the rail, a new note (nothing on the server to preach
        // from) advertised a section the open panel does not have.
        it('a new note names no sermons on the collapsed rail', () => {
            mockViewport.wide = true;
            mockViewport.roomy = true;
            window.localStorage.setItem('studyNote.sidePanelCollapsed', '1');
            (useParams as jest.Mock).mockReturnValue({ id: 'new' });
            (useStudyNotes as jest.Mock).mockReturnValue({
                uid: 'user-1', subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [], loading: false,
                confirmedCreationIds: new Set(), createNote: jest.fn(), updateNote: jest.fn(), deleteNote: jest.fn(),
            });

            render(<StudyNoteEditorPage />);

            expect(screen.getByRole('button', { name: 'notePanel.show' })).toBeInTheDocument();
            expect(screen.queryByRole('button', { name: 'notePanel.sermons' })).not.toBeInTheDocument();
        });

        it('editing on a phone keeps them in the capsule, not under the text with the passages and tags', () => {
            mockViewport.wide = false;
            mockViewport.roomy = false;

            render(<StudyNoteEditorPage />);
            fireEvent.click(screen.getByTitle('common.edit'));

            expect(screen.getByTestId('sermons-built-on-note-menu-stub')).toBeInTheDocument();
            expect(screen.queryByTestId('sermons-built-on-note-stub')).not.toBeInTheDocument();
        });
    });
});

describe('an analysis named by its page in Studies', () => {
    const updateNote = jest.fn();
    beforeEach(() => {
        jest.clearAllMocks();
        window.localStorage.clear();
        (useRouter as jest.Mock).mockReturnValue(mockRouter);
        (useParams as jest.Mock).mockReturnValue({ id: 'a1' });
        (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
        (useStudyNotes as jest.Mock).mockReturnValue({
            uid: 'user-1',
            subscribeNoteVersionTaken: mockSubscribeNoteVersionTaken, notes: [...mockNotes, { ...createMockNote('a1', 'Разбор · Еф 1:3–14'), type: 'analysis', content: '- Благословен Бог' }],
            loading: false,
            createNote: jest.fn(),
            updateNote,
            deleteNote: jest.fn(),
        });
        (useTags as jest.Mock).mockReturnValue({ tags: { requiredTags: [], customTags: [] } });
        (useStudyNoteShareLinks as jest.Mock).mockReturnValue({ shareLinks: [], loading: false, deleteShareLink: jest.fn() });
    });

    it('opens it over the list of analyses, never in the note editor', async () => {
        // A home row, the calendar, the arrows beside a note lead here; the editor would take its structure for words.
        render(<StudyNoteEditorPage />);
        await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/studies?tab=analyses&analysis=a1&mode=view'));
        expect(screen.queryByDisplayValue('Разбор · Еф 1:3–14')).not.toBeInTheDocument();
        expect(screen.queryByText('Разбор · Еф 1:3–14')).not.toBeInTheDocument();
        expect(updateNote).not.toHaveBeenCalled();
    });
});
