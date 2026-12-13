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
async function finish() { for (const ms of [0, 1600, 2000, 5000]) await settle(ms); }

import { openLastCopy, readScreen, takeSaved } from '@test-utils/keptCopyScreen';

const dated = { ...sermon, preachDates: [{ id: 'first', date: '2026-12-20', status: 'planned', church: { id: 'c1', name: 'Grace Church', city: '' }, notes: 'Opening note', createdAt: '2026-11-01T10:00:00.000Z' }] };

/**
 * A note was written in the window of a preaching date, and the other device deleted that date. «Use saved version» says the words
 * stay in «Unsaved changes»; the copy there is named by the date (its day, church and note) and opening it returns the date.
 */
it('preaching date with a note deleted on the other device: tells the truth, names the copy by the date, returns it when opened', async () => {
  stand = await startPageStand({ resource, value: dated as never, setBrowser: b => { mockBrowser = b; }, page: () => <TestProviders><SermonDetailPage /></TestProviders> });
  await settle(1000);
  stand.laptop.goOffline();
  fireEvent.click(screen.getByRole('button', { name: /Grace Church/ }));
  await settle(300);
  fireEvent.click(screen.getAllByRole('button', { name: /^common\.edit$/ }).at(-1)!);
  await settle(300);
  act(() => { fireEvent.change(screen.getByPlaceholderText('calendar.notesPlaceholder'), { target: { value: 'My note B' } }); });
  await settle(100);
  await act(async () => { fireEvent.click([...document.querySelectorAll('[role=dialog] button')].find(button => /save/i.test(button.textContent ?? ''))!); });
  await settle(1600);
  await stand.phoneSaves(value => ({ ...value, preachDates: [] }));
  await act(async () => { await stand.laptop.goOnline(); });
  await finish();
  const dates = async () => ((await stand.world.snapshot(resource)).value!.preachDates as any[]).map(row => [row.id, row.notes]);

  const confirmation = await takeSaved(stand);
  expect(confirmation).toContain('dataSync.confirmDeletedItem.title');
  expect(confirmation).not.toContain('common.discardChanges');
  expect(await dates()).toEqual([]);
  expect(readScreen().picker).toEqual(['dataSync.chooseRecovery', 'dataSync.keptCopy.preachDates']);
  const picked = await openLastCopy(stand);
  expect(picked.preview).toBe('2026-12-20\nGrace Church\nMy note B');
  expect(await dates()).toEqual([['first', 'My note B']]);
});
