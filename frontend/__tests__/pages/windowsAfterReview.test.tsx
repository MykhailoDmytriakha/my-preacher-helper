import { startPageStand, screen, fireEvent, type PageStand } from '@test-utils/keepMineWorldPage';
import ThemePage from '@/(pages)/(private)/care/questions/[themeId]/page';
import { UnsentWindowWords } from '@/components/UnsentWindowWords';
import { PREACH_DATE_SELECTION } from '@/data-engine/react.client';
import { act } from '@testing-library/react';
import { useState } from 'react';
import '@testing-library/jest-dom';
import { toast } from 'sonner';

let mockBrowser: any;
let mockThemeId = 'theme-x';

jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: () => mockBrowser }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/hooks/useResolvedUid', () => ({ useResolvedUid: () => ({ uid: 'owner', isAuthLoading: false }) }));
jest.mock('@/services/firebaseAuth.service', () => ({ auth: { currentUser: null } }));
jest.mock('@/config/firebaseClientDb', () => ({ getClientDb: jest.fn() }));
jest.mock('@/services/storeAvailability.server', () => ({ storeRetryHeaders: () => ({}) }));
jest.mock('next/navigation', () => ({
  useParams: () => ({ themeId: mockThemeId }),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  usePathname: () => `/care/questions/${mockThemeId}`,
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('@locales/i18n', () => ({ __esModule: true, default: { language: 'en', t: (key: string) => key } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('@/hooks/useUserSettings', () => ({ useUserSettings: () => ({ settings: { firstDayOfWeek: 'monday' } }) }));
jest.mock('@/components/FloatingTextScaleControls', () => ({ __esModule: true, default: () => null }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn(), warning: jest.fn() } }));
jest.mock('@/components/ui/RichMarkdownEditor', () => ({
  RichMarkdownEditor: ({ value, onChange, ownedBy }: any) => (
    <textarea aria-label="editor" value={ownedBy?.live() ?? value} onChange={event => (ownedBy?.emit ?? onChange)?.(event.target.value)} />
  ),
}));

import { finish } from '@test-utils/keptCopyScreen';

const day = '2026-11-12T12:00:00.000Z';
const themeResource = { collection: 'hardQuestionThemes', id: 'theme-x' };
const themeDoc = {
  userId: 'owner',
  title: 'Theme X',
  rank: 1000,
  createdAt: day,
  updatedAt: day,
  groups: [],
  bases: [{ id: 'b1', title: 'Basis 1', text: 'Opening text', scriptureRefs: ['John 1:1'] }],
};
const dbg = (..._args: unknown[]) => undefined;

let stand!: PageStand;
afterEach(() => {
  stand?.dispose();

  mockThemeId = 'theme-x';
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

describe('Area 5 — Commits 59b/57/63 (windows whose record vanished)', () => {
  it('5A-question-writes-into-deleted-theme: NewQuestionDialog open on theme -> phone deletes theme -> Save MUST NOT create a question pointing at the deleted theme', async () => {
    stand = await startPageStand({
      resource: themeResource,
      value: themeDoc as never,
      setBrowser: browser => { mockBrowser = browser; },
      page: () => <ThemePage />,
    });
    await stand.settle(1000);

    fireEvent.click(screen.getByRole('button', { name: 'hardQuestions.addQuestion' }));
    await stand.settle(300);

    const titleField = document.querySelector('#hq-new-question') as HTMLTextAreaElement;
    expect(titleField).toBeTruthy();
    act(() => {
      fireEvent.change(titleField, { target: { value: 'Question written while theme vanished' } });
    });
    await stand.settle(100);

    await stand.phone.open(themeResource);
    await stand.phone.remove(themeResource);
    await act(async () => { await stand.laptop.refresh(themeResource); });
    await finish(stand);

    expect(document.body.textContent).toContain('hardQuestions.theme.goneWhileTyping');
    expect(document.querySelector('[role=dialog]')).toBeTruthy();

    const form = document.querySelector('[role=dialog] form');
    expect(form).toBeTruthy();
    await act(async () => { fireEvent.submit(form!); });
    await finish(stand);

    const createdQuestions = [...stand.world.server.documents.entries()]
      .filter(([path]) => path.startsWith('hardQuestions/'))
      .map(([path, doc]) => ({ path, title: (doc as any).title, themeId: (doc as any).themeId }));

    dbg('5A after submit on deleted theme:', {
      dialogStillOpen: Boolean(document.querySelector('[role=dialog]')),
      createdQuestions,
      toastError: jest.mocked(toast.error).mock.calls,
      toastSuccess: jest.mocked(toast.success).mock.calls,
    });

    expect(createdQuestions.filter(q => q.themeId === 'theme-x')).toEqual([]);
    // The window has left the deleted theme (it says so itself): pressing «Save» writes the question without a theme, and says so truthfully.
  });

  it('5B-UnsentWindowWords-wrong-record: switching resource to another deleted sermon whose read fails MUST NOT keep showing the previous sermon words', async () => {
    let setSermonId!: (id: string) => void;
    function Harness() {
      const [id, setId] = useState('sermon-init');
      setSermonId = setId;
      return <UnsentWindowWords resource={{ collection: 'sermons', id }} />;
    }
    let rejectSecond!: (err: Error) => void;
    stand = await startPageStand({
      resource: { collection: 'sermons', id: 'sermon-init' },
      value: { userId: 'owner', title: 'Init', verse: 'John 1:1', date: '2026-11-12', thoughts: [], createdAt: day, updatedAt: day } as never,
      setBrowser: browser => { mockBrowser = browser; },
      page: () => <Harness />,
    });
    const spy = jest.spyOn(stand.laptop.engine, 'listUnsentFormWords')
      .mockResolvedValueOnce([{ scopeId: 'scope-a', slot: 'thought:1', words: ['Private draft from Sermon A'] }])
      .mockImplementationOnce(() => new Promise((_, reject) => { rejectSecond = reject; }));

    act(() => setSermonId('sermon-a'));
    await stand.settle(50);
    expect(document.body.textContent).toContain('Private draft from Sermon A');

    act(() => setSermonId('sermon-b'));
    await act(async () => { rejectSecond(new Error('storage error')); await Promise.resolve(); await Promise.resolve(); });
    await stand.settle(50);

    dbg('5B text on Sermon B:', { calls: spy.mock.calls.length, text: document.body.textContent });
    expect(document.body.textContent).not.toContain('Private draft from Sermon A');
  });

  it('5C-dialog-survives-theme-switch: NewBasisDialog open on Theme X -> route switches to existing Theme Y -> dialog MUST NOT stay open and write into Theme Y', async () => {
    let bump!: () => void;
    function Harness() {
      const [, setTick] = useState(0);
      bump = () => setTick(n => n + 1);
      return <ThemePage />;
    }
    stand = await startPageStand({
      resource: themeResource,
      value: themeDoc as never,
      setBrowser: browser => { mockBrowser = browser; },
      page: () => <Harness />,
    });
    await stand.settle(1000);

    fireEvent.click(screen.getByRole('button', { name: 'hardQuestions.theme.addBasis' }));
    await stand.settle(300);
    act(() => {
      fireEvent.change(document.querySelector('[role=dialog] input:not([type=hidden])') as HTMLInputElement, { target: { value: 'Basis intended for Theme X' } });
      fireEvent.change(document.querySelector('[role=dialog] textarea') as HTMLTextAreaElement, { target: { value: 'Body for Theme X' } });
      fireEvent.change(screen.getByPlaceholderText('hardQuestions.question.scripturePlaceholder'), { target: { value: 'John 3:16' } });
    });
    fireEvent.click(screen.getByRole('button', { name: 'hardQuestions.list.add' }));
    await stand.settle(100);

    const themeY = { collection: 'hardQuestionThemes', id: 'theme-y' };
    await stand.world.seed(themeY, { ...themeDoc, title: 'Theme Y', bases: [] } as never);
    mockThemeId = 'theme-y';
    act(() => bump());
    await stand.settle(1000);

    const dialogStillOpen = Boolean(document.querySelector('[role=dialog]'));
    let yBases: unknown = null;
    if (dialogStillOpen) {
      const form = document.querySelector('[role=dialog] form');
      await act(async () => { fireEvent.submit(form!); });
      await finish(stand);
      yBases = ((await stand.world.snapshot(themeY)).value as any)?.bases;
    }
    dbg('5C after switching theme-x -> theme-y:', {
      dialogStillOpen,
      hasThemeY: (document.body.textContent ?? '').includes('Theme Y'),
      yBases,
    });
    expect(dialogStillOpen).toBe(false);
  });

  it('5D-new-thought-and-preach-date-lost-when-sermon-deleted: listUnsentFormWords MUST return unsent words from new-thought (thoughts[]) and preach-date (preachDates[]) windows', async () => {
    const sermonRes = { collection: 'sermons', id: 'sermon-d' };
    const sermonValue = {
      userId: 'owner',
      createdAt: day,
      updatedAt: day,
      title: 'Opening Sermon',
      verse: 'John 1:1',
      date: '2026-11-12',
      thoughts: [{ id: 't1', text: 'Existing thought', tags: [], date: day }],
      preachDates: [{ id: 'pd1', date: '2026-11-12', church: { id: 'c1', name: 'Grace', city: 'Kyiv' }, status: 'planned', createdAt: day }],
      structure: { introduction: ['t1'], main: [], conclusion: [], ambiguous: [] },
      thoughtsBySection: { introduction: ['t1'], main: [], conclusion: [], ambiguous: [] },
    };

    stand = await startPageStand({
      resource: sermonRes,
      value: sermonValue as never,
      setBrowser: browser => { mockBrowser = browser; },
      page: () => <div />,
    });
    await stand.settle(200);

    const docEditor = await stand.laptop.open(sermonRes);

    // 1. Existing thought (control: single object selection)
    const editThoughtForm = docEditor.form('thought:t1', [['thoughts', { id: 't1' }], ['structure'], ['thoughtsBySection']]);
    await editThoughtForm.begin();
    await editThoughtForm.update(current => ({
      ...current,
      thoughts: ((current.thoughts as any[]) ?? []).map(t =>
        t.id === 't1' ? { ...t, text: 'Edited existing thought' } : t,
      ),
    }));

    // 2. New thought (EngineThoughtModal creation mode: array of objects selection [['thoughts'], ...])
    const newThoughtForm = docEditor.form('thought-create:t-new', [['thoughts'], ['structure'], ['thoughtsBySection']]);
    await newThoughtForm.begin();
    await newThoughtForm.update(current => ({
      ...current,
      thoughts: [
        ...((current.thoughts as any[]) ?? []),
        { id: 't-new', text: 'Brand new thought typed before sermon vanished', tags: [], date: day },
      ],
    }));

    // 3. Preach date (EnginePreachDateModal: array of objects selection PREACH_DATE_SELECTION)
    const dateForm = docEditor.form('preach-date:edit:pd1', PREACH_DATE_SELECTION);
    await dateForm.begin();
    await dateForm.update(current => ({
      ...current,
      preachDates: ((current.preachDates as any[]) ?? []).map(d =>
        d.id === 'pd1' ? { ...d, notes: 'Important preaching notes before sermon vanished', audience: 'Youth camp' } : d,
      ),
    }));

    // Phone deletes the sermon!
    await stand.phone.open(sermonRes);
    await stand.phone.remove(sermonRes);
    await act(async () => { await stand.laptop.refresh(sermonRes); });
    await finish(stand);

    const found = await stand.laptop.run(() => stand.laptop.engine.listUnsentFormWords(sermonRes));
    dbg('5D listUnsentFormWords after sermon deleted:', found);

    const allWords = found.flatMap(stage => stage.words).join('\n');
    expect(allWords).toContain('Edited existing thought');
    expect(allWords).toContain('Brand new thought typed before sermon vanished');
    expect(allWords).toContain('Important preaching notes before sermon vanished');
  });

  it('5E-occasionTopic-deleted-on-server-collection-refresh: checks whether removedOnServer detects deletion after collection refresh', async () => {
    const topicRes = { collection: 'occasionTopics', id: 'topic-1' };
    stand = await startPageStand({
      resource: topicRes,
      value: { userId: 'owner', name: 'My Topic', createdAt: day, updatedAt: day } as never,
      setBrowser: browser => { mockBrowser = browser; },
      page: () => <div />,
    });
    const before = await stand.laptop.run(() => stand.laptop.engine.refreshCollection('occasionTopics'));

    await stand.phone.open(topicRes);
    await stand.phone.remove(topicRes);

    const after = await stand.laptop.run(() => stand.laptop.engine.refreshCollection('occasionTopics'));
    const removedOnServer = Boolean(
      after.snapshots.some(row => row.resource.id === 'topic-1' && row.metadata?.deleted)
      || after.documents?.some(row => row.resource.id === 'topic-1' && row.acknowledged?.metadata?.deleted),
    );
    dbg('5E occasionTopics collection after phone delete + refresh:', {
      beforeSnapshots: before.snapshots.map(s => ({ id: s.resource.id, deleted: s.metadata?.deleted })),
      afterSnapshots: after.snapshots.map(s => ({ id: s.resource.id, deleted: s.metadata?.deleted })),
      afterDocuments: after.documents?.map(d => ({ id: d.resource.id, ackDeleted: d.acknowledged?.metadata?.deleted, valueNull: d.value === null })),
      removedOnServer,
      complete: after.complete,
    });
    expect(removedOnServer).toBe(true);
  });
});
