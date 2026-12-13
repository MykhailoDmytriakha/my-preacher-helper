import { startPageStand, screen, fireEvent, type PageStand } from '@test-utils/keepMineWorldPage';
import CouncilDetailPage from '@/(pages)/(private)/care/council/[id]/page';
import { act } from '@testing-library/react';
import '@testing-library/jest-dom';

let mockBrowser: any;
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: () => mockBrowser }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/hooks/useResolvedUid', () => ({ useResolvedUid: () => ({ uid: 'owner', isAuthLoading: false }) }));
jest.mock('@/services/firebaseAuth.service', () => ({ auth: { currentUser: null } }));
jest.mock('@/config/firebaseClientDb', () => ({ getClientDb: jest.fn() }));
jest.mock('@/services/storeAvailability.server', () => ({ storeRetryHeaders: () => ({}) }));
jest.mock('@/hooks/useRouteId', () => ({ useRouteId: () => 'council-x' }));
jest.mock('next/navigation', () => ({ useParams: () => ({ id: 'council-x' }), useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  usePathname: () => '/care/council/council-x', useSearchParams: () => new URLSearchParams() }));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('@locales/i18n', () => ({ __esModule: true, default: { language: 'en', t: (key: string) => key } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('@/hooks/useUserSettings', () => ({ useUserSettings: () => ({ settings: { firstDayOfWeek: 'monday' } }) }));
jest.mock('@/hooks/useCouncilsRead', () => ({ useCouncilsRead: () => ({ councils: [], loading: false, error: null, refresh: jest.fn() }) }));
jest.mock('@/components/FloatingTextScaleControls', () => ({ __esModule: true, default: () => null }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn(), warning: jest.fn() } }));
jest.mock('@/components/ui/RichMarkdownEditor', () => ({
  RichMarkdownEditor: ({ value, onChange, ownedBy }: any) => <textarea aria-label="editor" value={ownedBy?.live() ?? value} onChange={event => (ownedBy?.emit ?? onChange)?.(event.target.value)} />,
}));

import { finish, openLastCopy, readScreen, takeSaved } from '@test-utils/keptCopyScreen';

const day = '2026-11-12T12:00:00.000Z';
const resource = { collection: 'councils', id: 'council-x' };
const topic = (id: string, title: string) => ({ id, title, kind: 'decision', summary: '', questions: [{ id: `q-${id}`, question: `Question of ${title}` }], options: [] });
const council = { userId: 'owner', title: 'Council', status: 'preparing', date: day, createdAt: day, updatedAt: day, topics: [topic('topic', 'Opening'), topic('second', 'Second')] };
let stand: PageStand;
afterEach(() => { stand?.dispose(); });

/**
 * A section of a council with several fields written here is deleted on the other device. «Use saved version» says the words stay in
 * «Unsaved changes», the copy there is named and previewed by the section's words (both fields), and opening it returns the section.
 */
describe('council: a section deleted on the other device after this one wrote in it', () => {
  it('tells the truth, names the copy by the section, and returns every written field when it is opened', async () => {
    stand = await startPageStand({ resource, value: council as never, setBrowser: browser => { mockBrowser = browser; }, page: () => <CouncilDetailPage /> });
    fireEvent.click(screen.getAllByRole('button', { name: 'council.topic.edit' })[0]);
    await stand.settle();
    stand.laptop.goOffline();
    const title = () => screen.getAllByPlaceholderText('council.detail.newTopicPlaceholder')[0] as HTMLInputElement;
    const ask = () => screen.getAllByPlaceholderText('council.topic.questionPlaceholder')[0] as HTMLInputElement;
    act(() => { fireEvent.change(title(), { target: { value: 'Title A' } }); });
    await stand.settle(1600);
    act(() => { fireEvent.change(title(), { target: { value: 'Title B' } }); });
    await stand.settle(1600);
    act(() => { fireEvent.change(ask(), { target: { value: 'Question B' } }); });
    await stand.settle(1600);
    await stand.phoneSaves(value => ({ ...value, topics: (value.topics as any[]).filter(item => item.id !== 'topic') }), { field: 'council-topic-title', rowId: 'topic' });
    await act(async () => { await stand.laptop.goOnline(); });
    await finish(stand);

    const confirmation = await takeSaved(stand);
    expect(confirmation).toContain('dataSync.confirmDeletedItem.title');
    expect(confirmation).not.toContain('common.discardText');
    expect(((await stand.world.snapshot(resource)).value!.topics as any[]).map(item => item.id)).toEqual(['second']);

    expect(readScreen().picker).toEqual(['dataSync.chooseRecovery', 'dataSync.keptCopy.topics']);
    const picked = await openLastCopy(stand);
    expect(picked.preview).toBe('Title B\nQuestion B');
    const topics = (await stand.world.snapshot(resource)).value!.topics as any[];
    expect(topics.find(item => item.id === 'topic')).toMatchObject({ title: 'Title B', questions: [{ question: 'Question B' }] });
    expect(topics.find(item => item.id === 'second')).toMatchObject({ title: 'Second' });
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});
