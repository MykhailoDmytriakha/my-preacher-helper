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

/**
 * Words typed in the window of a thought and not sent, while the whole sermon is deleted on the other device: the page says «not found»,
 * and the window used to take its words with it. They stay on the device, and the page now shows them to copy.
 */
it.each([[0, false], [1600, false], [100, true]])('thought window typed %i ms (offline %s), the whole sermon is deleted on the other device: the words are offered', async (wait, offline) => {
  stand = await startPageStand({ resource, value: sermon as never, setBrowser: b => { mockBrowser = b; }, page: () => <TestProviders><SermonDetailPage /></TestProviders> });
  await settle(1000);
  if (offline) stand.laptop.goOffline();
  await openThought();
  act(() => { const editor = modalEditor(); editor.view.dispatch(editor.state.tr.insertText('My words B', 1, editor.state.doc.content.size - 1)); });
  await settle(wait);
  await stand.phone.open(resource);
  await stand.phone.remove(resource);
  if (offline) await act(async () => { await stand.laptop.goOnline(); }); else await act(async () => { await stand.laptop.refresh(resource); });
  await finish();
  expect(document.body.textContent).toContain('sermon.notFound');
  expect(document.body.textContent).toContain('dataSync.unsentWindowWords');
  expect(document.body.textContent).toContain('My words B');
  expect(screen.getByRole('button', { name: 'dataSync.unsentWindowWordsCopy' })).toBeInTheDocument();
});
