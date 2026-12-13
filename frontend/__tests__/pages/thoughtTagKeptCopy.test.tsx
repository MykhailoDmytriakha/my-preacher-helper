import { startPageStand, screen, fireEvent, type PageStand } from '@test-utils/keepMineWorldPage';
import SermonDetailPage from '@/(pages)/(private)/sermons/[id]/page';
import { act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { TestProviders } from '@test-utils/test-providers';

let mockBrowser: any;
jest.mock('@/hooks/useTags', () => ({ useTags: () => ({ allTags: [{ name: 'custom', color: '#336699' }], loading: false }) }));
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

async function finish() { for (const ms of [0, 1600, 2000, 5000]) await settle(ms); }

import { openLastCopy, readScreen, takeSaved } from '@test-utils/keptCopyScreen';

/**
 * Only a tag of a thought was changed here, and the other device deleted the thought. «Use saved version» still says the thought stays
 * in «Unsaved changes», and opening that copy returns the thought with its tag.
 */
it('tag of a thought deleted on the other device: the question before «Use saved version» tells the truth, opening the copy returns the tag', async () => {
  stand = await startPageStand({ resource, value: sermon as never, setBrowser: b => { mockBrowser = b; }, page: () => <TestProviders><SermonDetailPage /></TestProviders> });
  await settle(1000);
  stand.laptop.goOffline();
  await openThought();
  fireEvent.click(screen.getAllByRole('button', { name: 'thought.addTagAria' })[0]);
  await settle(100);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'buttons.save' })); });
  await settle(1600);
  await stand.phoneSaves(value => ({ ...value, thoughts: (value.thoughts as any[]).filter(thought => thought.id !== 'card'),
    structure: { ...(value.structure as object), introduction: ['other'] }, thoughtsBySection: { ...(value.thoughtsBySection as object), introduction: ['other'] } }), { field: 'thought-text', rowId: 'card' });
  await act(async () => { await stand.laptop.goOnline(); });
  await finish();
  const thoughts = async () => ((await stand.world.snapshot(resource)).value!.thoughts as any[]).map(thought => [thought.id, thought.tags]);

  const confirmation = await takeSaved(stand);
  expect(confirmation).toContain('dataSync.confirmDeletedItem.title');
  expect(confirmation).not.toContain('common.discardText');
  expect(await thoughts()).toEqual([['other', []]]);
  expect(readScreen().picker).toEqual(['dataSync.chooseRecovery', 'dataSync.keptCopy.thoughts']);
  await openLastCopy(stand);
  expect(await thoughts()).toEqual([['other', []], ['card', ['custom']]]);
});
