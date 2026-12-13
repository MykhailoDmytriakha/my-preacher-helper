import { startPageStand, waitingPageSaves, screen, fireEvent, type PageStand } from '@test-utils/keepMineWorldPage';
import ServiceOrderPage from '@/(pages)/(private)/care/orders/[id]/page';
import { act } from '@testing-library/react';
import '@testing-library/jest-dom';

let mockBrowser: any;
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: () => mockBrowser }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/hooks/useResolvedUid', () => ({ useResolvedUid: () => ({ uid: 'owner', isAuthLoading: false }) }));
jest.mock('@/services/firebaseAuth.service', () => ({ auth: { currentUser: null } }));
jest.mock('@/config/firebaseClientDb', () => ({ getClientDb: jest.fn() }));
jest.mock('@/services/storeAvailability.server', () => ({ storeRetryHeaders: () => ({}) }));
jest.mock('@/hooks/useRouteId', () => ({ useRouteId: () => 'order-x' }));
jest.mock('next/navigation', () => ({ useParams: () => ({ id: 'order-x' }), useRouter: () => ({ push: jest.fn(), replace: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/care/orders/order-x', useSearchParams: () => new URLSearchParams() }));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('@locales/i18n', () => ({ __esModule: true, default: { language: 'en', t: (key: string) => key } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('@/hooks/useUserSettings', () => ({ useUserSettings: () => ({ settings: { firstDayOfWeek: 'monday' } }) }));
jest.mock('@/components/FloatingTextScaleControls', () => ({ __esModule: true, default: () => null }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn(), warning: jest.fn() } }));

const day = '2026-11-12T12:00:00.000Z';
const resource = { collection: 'serviceOrders', id: 'order-x' };
const order = { userId: 'owner', title: 'Sunday', rank: 1000, createdAt: day, updatedAt: day,
  steps: [{ id: 'step', title: 'Opening', body: 'Opening' }] };
let stand: PageStand;
afterEach(() => { stand?.dispose(); });


/**
 * Another device deleted the step that this one edited offline (real pauses between edits). The page, the engine and the server
 * are real; the phone is a second device. The words must stay readable, «Keep mine» must not be offered as a working button, and
 * «Take saved» must leave the words reachable as a copy.
 */
const control = () => screen.getAllByLabelText('serviceOrders.stepWords')[0] as HTMLTextAreaElement;
async function typeAndLeave(words: string) {
  await act(async () => { fireEvent.focus(control()); fireEvent.change(control(), { target: { value: words } }); });
  await stand.settle();
  await act(async () => { fireEvent.blur(control()); });
  await stand.settle(); await stand.settle(1600); await stand.settle();
}
async function finish() { for (const ms of [0, 1600, 2000, 5000]) await stand.settle(ms); }
const texts = (label: string) => screen.queryAllByLabelText(label).map(element => element.textContent);
async function reach(timed: boolean) {
  stand = await startPageStand({ resource, value: { ...order, steps: [{ id: 'step', title: 'Opening', body: 'Opening' }, { id: 'other', title: 'Other', body: 'Other' }] } as never,
    setBrowser: browser => { mockBrowser = browser; }, page: () => <ServiceOrderPage /> });
  fireEvent.click(screen.getAllByRole('button', { name: 'serviceOrders.edit' })[0]);
  await stand.settle();
  stand.laptop.goOffline();
  await typeAndLeave('Words A');
  if (timed) await typeAndLeave('Words B');
  await waitingPageSaves(stand);
  await stand.phoneSaves(value => ({ ...value, steps: (value.steps as any[]).filter(step => step.id !== 'step') }));
  await act(async () => { await stand.laptop.goOnline(); });
  await finish();
}

describe.each([['untimed (one Save)', false], ['timed (two Saves after a real pause)', true]] as const)('service step deleted there, %s', (_name, timed) => {
  it('keeps the words readable with a copy button, and offers no «Keep mine» that cannot work', async () => {
    await reach(timed);
    const words = timed ? 'Words B' : 'Words A';
    expect(texts('dataSync.yourVersion').join('\n')).toContain(words);
    expect(screen.queryAllByRole('button', { name: /^(dataSync\.useLocalVersion|freshness\.conflictKeepMine|dataSync\.keepLocal)$/ })).toEqual([]);
    expect(screen.getAllByRole('button', { name: 'serviceOrders.copyRecoveredField' }).length).toBeGreaterThan(0);
    expect(((await stand.world.snapshot(resource)).value?.steps as any[]).map(step => step.id)).toEqual(['other']);
  });
});
