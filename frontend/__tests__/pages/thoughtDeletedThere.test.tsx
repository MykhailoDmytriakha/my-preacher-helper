import { startPageStand, screen, fireEvent, type PageStand } from '@test-utils/keepMineWorldPage';
import SermonDetailPage from '@/(pages)/(private)/sermons/[id]/page';
import { act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { TestProviders } from '@test-utils/test-providers';

let mockBrowser: any;
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: () => mockBrowser }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/hooks/useResolvedUid', () => ({ useResolvedUid: () => ({ uid: 'owner', isAuthLoading: false }) }));
jest.mock('@/services/firebaseAuth.service', () => ({ auth: { currentUser: null } }));
jest.mock('@services/firebaseAuth.service', () => ({ auth: { currentUser: null } }));
jest.mock('@/config/firebaseClientDb', () => ({ getClientDb: jest.fn() }));
jest.mock('@/services/storeAvailability.server', () => ({ storeRetryHeaders: () => ({}) }));
jest.mock('@/hooks/useRouteId', () => ({ useRouteId: () => 'sermon-x' }));
jest.mock('next/navigation', () => ({ useParams: () => ({ id: 'sermon-x' }), useRouter: () => ({ push: jest.fn(), replace: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/sermons/sermon-x', useSearchParams: () => ({ get: () => null }) }));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('@locales/i18n', () => ({ __esModule: true, default: { language: 'en', t: (key: string) => key } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn(), warning: jest.fn() } }));
jest.mock('@components/AudioRecorder', () => ({ AudioRecorder: () => null }));
jest.mock('@/hooks/useAiUsage', () => ({ useAiUsage: () => require('@test-utils/aiUsage').aiUsageStub() }));

jest.mock('@tiptap/react', () => {
  const actual = jest.requireActual<typeof import('@tiptap/react')>('@tiptap/react');
  return { ...actual, useEditor: (...args: Parameters<typeof actual.useEditor>) => {
    const editor = actual.useEditor(...args);
    if (editor) mockEditors.add(editor);
    return editor;
  } };
});
const mockEditors = new Set<import('@tiptap/core').Editor>();

const day = '2026-11-12T12:00:00.000Z';
const resource = { collection: 'sermons', id: 'sermon-x' };
const lists = { introduction: ['card', 'other'], main: [], conclusion: [], ambiguous: [] };
const sermon = { userId: 'owner', createdAt: day, updatedAt: day, title: 'Opening', verse: 'John 1:1', date: '2026-11-12', structure: lists, thoughtsBySection: lists,
  thoughts: ['card', 'other'].map(id => ({ id, text: 'Opening', tags: [], date: day })) };


let stand: PageStand;
afterEach(() => { stand?.dispose(); });
const settle = (ms = 0) => stand.settle(ms);
const modalEditor = () => [...mockEditors].reverse().find(editor => !editor.isDestroyed && document.querySelector('[role=dialog]')?.contains(editor.view.dom))!;
async function openThought() {
  fireEvent.click(screen.getAllByLabelText('thought.optionsMenuLabel')[0]);
  await settle();
  fireEvent.click(screen.getAllByText('common.edit').find(element => element.closest('[role=menu]') || element.tagName === 'BUTTON')!);
  await settle(300);
  expect(document.querySelector('[role=dialog]')).toBeTruthy();
}
const typeInThought = (words: string) => { const editor = modalEditor(); act(() => { editor.view.dispatch(editor.state.tr.insertText(words, 1, editor.state.doc.content.size - 1)); }); };
async function saveThought(words: string) {
  await openThought();
  typeInThought(words);
  await settle(100);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'buttons.save' })); });
  await settle(1600);
}

async function finish() { for (const ms of [0, 1600, 2000, 5000]) await settle(ms); }
const side = (kind: 'your' | 'stored') => screen.queryAllByLabelText(new RegExp(`^dataSync\\.${kind}(Field)?Version$`)).map(element => element.textContent);

/**
 * Another device deleted the thought whose text this one edited offline (real pauses between Saves). The sermon page, the engine and
 * the server are real; the phone is a second device.
 */
describe.each([['untimed (one Save)', false], ['timed (two Saves after a real pause)', true]] as const)('thought deleted there, %s', (_name, timed) => {
  async function reach(recreated = false) {
    stand = await startPageStand({ resource, value: sermon as never, setBrowser: b => { mockBrowser = b; }, page: () => <TestProviders><SermonDetailPage /></TestProviders> });
    await settle(1000);
    stand.laptop.goOffline();
    await saveThought('Words A');
    if (timed) await saveThought('Words B');
    if (recreated) {
      await stand.phoneSaves(value => ({ ...value, thoughts: (value.thoughts as typeof sermon.thoughts)
        .map(item => item.id === 'card' ? { ...item, text: 'Phone replacement', date: '2026-12-01T00:00:00.000Z' } : item) }),
      { field: 'thought-text', rowId: 'card' });
    } else await stand.phoneSaves(value => ({ ...value, thoughts: (value.thoughts as any[]).filter(thought => thought.id !== 'card'),
      structure: { ...(value.structure as object), introduction: ['other'] }, thoughtsBySection: { ...(value.thoughtsBySection as object), introduction: ['other'] } }), { field: 'thought-text', rowId: 'card' });
    await act(async () => { await stand.laptop.goOnline(); });
    await finish();
  }
  it.each([false, true])('keeps the latest words recoverable without overwriting another thought (replaced=%s)', async recreated => {
    await reach(recreated);
    const words = timed ? 'Words B' : 'Words A';
    const keep = screen.queryAllByRole('button', { name: /^(dataSync\.useLocalVersion|freshness\.conflictKeepMine|dataSync\.keepLocal|dataSync\.keepDraft)$/ });
    expect(side('your').join('\n')).toContain(words);
    expect(keep.every(button => (button as HTMLButtonElement).disabled)).toBe(true);
    const take = screen.getAllByRole('button', { name: /^(dataSync\.useStoredVersion|freshness\.conflictTakeTheirs|dataSync\.acceptRemote)$/ })[0];
    await act(async () => { fireEvent.click(take); });
    expect(screen.getByText('dataSync.confirmDeletedItem.description')).toBeVisible();
    expect(screen.queryByText('common.discardText.description')).toBeNull();
    const confirm = screen.getByRole('button', { name: 'dataSync.confirmDeletedItem.confirm' });
    await act(async () => { fireEvent.click(confirm); });
    await finish();
    const saved = async () => (await stand.world.snapshot(resource)).value!.thoughts as typeof sermon.thoughts;
    expect((await saved()).map(thought => thought.id)).toEqual(recreated ? ['card', 'other'] : ['other']);
    expect(side('your')).toEqual([]);
    const recoverable = await stand.laptop.run(() => stand.laptop.engine.listRecoverable());
    expect(JSON.stringify(recoverable)).toContain(words);
    // The list of unsent changes names the copy by the words themselves, and opening it brings the thought back.
    const select = document.querySelector('select')!;
    expect(select.options).toHaveLength(2);
    expect(select.options[1].textContent).toContain('dataSync.keptCopy.thoughts');
    await act(async () => { fireEvent.change(select, { target: { value: select.options[1].value } }); });
    expect(document.body.textContent).toContain(words);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'dataSync.recover' })); });
    await finish();
    const recovered = await saved();
    if (recreated) {
      expect(recovered.map(thought => [thought.id, thought.text])).toEqual([
        ['card', 'Phone replacement'], ['other', 'Opening'], [expect.any(String), words],
      ]);
      expect(new Set(recovered.map(item => item.id)).size).toBe(3);
    } else expect(recovered.map(thought => [thought.id, thought.text])).toEqual([['other', 'Opening'], ['card', words]]);
    expect(await stand.world.questions()).toEqual([]);
  });
});
