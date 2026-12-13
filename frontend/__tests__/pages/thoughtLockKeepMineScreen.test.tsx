import { startPageStand, waitingPageSaves, screen, fireEvent, type PageStand } from '@test-utils/keepMineWorldPage';
import StructurePage from '@/(pages)/(private)/sermons/[id]/structure/page';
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
  usePathname: () => '/sermons/sermon-x/structure', useSearchParams: () => new URLSearchParams() }));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('@locales/i18n', () => ({ __esModule: true, default: { language: 'en', t: (key: string) => key } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn(), warning: jest.fn() } }));
jest.mock('@/hooks/useAiUsage', () => ({ useAiUsage: () => require('@test-utils/aiUsage').aiUsageStub() }));

const day = '2026-11-12T12:00:00.000Z';
const resource = { collection: 'sermons', id: 'sermon-x' };
const lists = { introduction: ['card'], main: [], conclusion: [], ambiguous: [] };
const sermon = { userId: 'owner', createdAt: day, updatedAt: day, title: 'Sermon', verse: 'John 1:1', date: '2026-11-12', structure: lists, thoughtsBySection: lists,
  outline: { introduction: [], main: [], conclusion: [] }, thoughts: [{ id: 'card', text: 'Words', tags: [], date: day, isLocked: false }] };
let stand: PageStand;
afterEach(() => { stand?.dispose(); });


/**
 * The lock of a thought on the real structure page with TWO waiting Saves: locked, a real pause, unlocked, a real pause; the phone
 * locks it; the connection returns. The question shows the latest own state and the phone's, «Keep mine» saves what is shown,
 * «Take saved» gives the phone's, nothing is offered again.
 */
const lockButton = () => screen.getByRole('button', { name: /^structure\.(lock|unlock)Thought$/ });
const isLocked = () => /unlock/.test(lockButton().getAttribute('aria-label') ?? lockButton().textContent ?? '');
const toggle = async () => { await act(async () => { fireEvent.click(lockButton()); }); await stand.settle(); await stand.settle(1600); await stand.settle(); };
const storedLock = async () => Boolean(((await stand.world.snapshot(resource)).value!.thoughts as any[])[0].isLocked);
const questions = () => ({
  mine: screen.queryAllByLabelText('dataSync.yourVersion').map(element => element.textContent),
  saved: screen.queryAllByLabelText('dataSync.storedVersion').map(element => element.textContent),
});
const asked = () => screen.queryAllByLabelText('dataSync.yourVersion').length > 0 || screen.queryAllByRole('button', { name: /^(dataSync\.useLocalVersion|freshness\.conflictKeepMine)$/ }).length > 0;
async function finish() { for (const ms of [0, 1600, 2000, 5000]) await stand.settle(ms); }
async function answer(choice: 'keep' | 'take') {
  const name = choice === 'keep' ? /^(dataSync\.useLocalVersion|freshness\.conflictKeepMine|dataSync\.keepLocal)$/ : /^(dataSync\.useStoredVersion|freshness\.conflictTakeTheirs|dataSync\.acceptRemote)$/;
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name })[0]); });
  const confirm = screen.queryByRole('button', { name: /^(common\.discard(Text|Changes)|dataSync\.confirmStoredField|dataSync\.confirmStoredFields)\.confirm$/ });
  if (confirm) await act(async () => { fireEvent.click(confirm); });
  await finish();
}
async function reach(second: boolean) {
  stand = await startPageStand({ resource, value: sermon as never, setBrowser: browser => { mockBrowser = browser; }, page: () => <TestProviders><StructurePage /></TestProviders> });
  await stand.settle(500);
  stand.laptop.goOffline();
  await toggle();                 // A: locked
  if (second) await toggle();     // B: unlocked again
  const queued = await waitingPageSaves(stand);
  await stand.phoneSaves(value => ({ ...value, thoughts: (value.thoughts as any[]).map(thought => ({ ...thought, isLocked: true })) }), { field: 'thought-lock', rowId: 'card' });
  await act(async () => { await stand.laptop.goOnline(); });
  await finish();
  return queued;
}

describe('thought lock, two own Saves (locked, a pause, unlocked, a pause; the phone locks it)', () => {
  it('shows the latest own state and the phone\'s, and «Keep mine» saves what is shown', async () => {
    const queued = await reach(true);
    expect(queued).toHaveLength(2);
    expect(asked()).toBe(true);
    expect(questions()).toEqual({ mine: ['Words · structure.unlocked'], saved: ['Words · structure.locked'] });
    await answer('keep');
    expect(await storedLock()).toBe(false);
    expect(asked()).toBe(false);
    expect(isLocked()).toBe(false);
    expect(await stand.world.questions()).toEqual([]);
    expect(await stand.laptop.run(() => stand.laptop.engine.listRecoverable())).toEqual([]);
  });
  it('«Take saved» gives the phone\'s state and offers nothing again', async () => {
    await reach(true);
    expect(questions()).toEqual({ mine: ['Words · structure.unlocked'], saved: ['Words · structure.locked'] });
    await answer('take');
    expect(await storedLock()).toBe(true);
    expect(isLocked()).toBe(true);
    expect(asked()).toBe(false);
    expect(await stand.world.questions()).toEqual([]);
    expect(await stand.laptop.run(() => stand.laptop.engine.listRecoverable())).toEqual([]);
  });
});
