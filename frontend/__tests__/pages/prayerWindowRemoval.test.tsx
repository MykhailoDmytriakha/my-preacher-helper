import { startPageStand, screen, fireEvent, type PageStand } from '@test-utils/keepMineWorldPage';
import PrayerPage from '@/(pages)/(private)/prayers/[id]/page';
import { act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { toast } from 'sonner';

let mockBrowser: any;
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: () => mockBrowser }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/hooks/useResolvedUid', () => ({ useResolvedUid: () => ({ uid: 'owner', isAuthLoading: false }) }));
jest.mock('@/services/firebaseAuth.service', () => ({ auth: { currentUser: null } }));
jest.mock('@/config/firebaseClientDb', () => ({ getClientDb: jest.fn() }));
jest.mock('@/services/storeAvailability.server', () => ({ storeRetryHeaders: () => ({}) }));
jest.mock('next/navigation', () => ({ useParams: () => ({ id: 'prayer-x' }), useRouter: () => ({ push: jest.fn(), replace: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/prayers/prayer-x', useSearchParams: () => new URLSearchParams() }));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('@locales/i18n', () => ({ __esModule: true, default: { language: 'en', t: (key: string) => key } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('@/hooks/useUserSettings', () => ({ useUserSettings: () => ({ settings: { firstDayOfWeek: 'monday' } }) }));
jest.mock('@/components/FloatingTextScaleControls', () => ({ __esModule: true, default: () => null }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn(), warning: jest.fn() } }));

const day = '2026-11-12T12:00:00.000Z';
const resource = { collection: 'prayerRequests', id: 'prayer-x' };
const prayer = { userId: 'owner', title: 'Healing', description: 'Opening', status: 'active', updates: [], createdAt: day, updatedAt: day };
let stand: PageStand;
afterEach(() => { stand?.dispose(); });
const finish = async () => { for (const ms of [0, 1600, 2000, 5000]) await stand.settle(ms); };

const open = async (name: string) => { fireEvent.click(screen.getByRole('button', { name })); await stand.settle(300); };
const dump = (what: string) => require('fs').appendFileSync('/tmp/pr-2.txt', JSON.stringify({ what, dialog: document.querySelector('[role=dialog]')?.textContent?.slice(0, 200) ?? null, inputs: [...document.querySelectorAll('textarea,input')].map(x => (x as HTMLInputElement).value), body: document.body.textContent!.slice(0, 200) }) + '\n');
const deletedThere = async () => {
  await stand.phone.open(resource);
  await stand.phone.remove(resource);
  await act(async () => { await stand.laptop.refresh(resource); });
  await finish();
};
it.each(['prayer.actions.addUpdate', 'prayer.actions.edit', 'prayer.actions.markAnswered'])('window %s open with typed words, the prayer is deleted on the other device', async button => {
  stand = await startPageStand({ resource, value: prayer as never, setBrowser: browser => { mockBrowser = browser; }, page: () => <PrayerPage /> });
  await stand.settle(500);
  await open(button);
  const input = [...document.querySelectorAll('[role=dialog] textarea')].pop() as HTMLTextAreaElement;
  act(() => { fireEvent.change(input, { target: { value: 'My words B' } }); });
  await stand.settle(100);
  await deletedThere();
  // The window stays with the words, and the page says why.
  const stillThere = [...document.querySelectorAll('[role=dialog] textarea')].map(field => (field as HTMLTextAreaElement).value);
  expect(stillThere).toContain('My words B');
  expect(document.body.textContent).toContain('prayer.detail.goneWhileEditing');
  // «Save» on a record that is gone: nothing is written, no half record, no «saved»; the window keeps its words and the person is told why.
  const form = document.querySelector('[role=dialog] form');
  // The answer window has no form: its «Save» is its last button.
  if (form) await act(async () => { fireEvent.submit(form); });
  else await act(async () => { fireEvent.click([...document.querySelectorAll('[role=dialog] button')].at(-1)!); });
  await finish();
  const server = await stand.world.snapshot(resource);
  expect(server.metadata?.deleted).toBe(true);
  expect(server.value).toBeNull();
  expect([...document.querySelectorAll('[role=dialog] textarea')].map(field => (field as HTMLTextAreaElement).value)).toContain('My words B');
  expect(JSON.stringify(jest.mocked(toast.error).mock.calls)).toContain('prayer.detail.goneCannotSave');
  expect(jest.mocked(toast.success)).not.toHaveBeenCalled();
  // The page behind the window offers nothing that writes to the gone prayer.
  expect(screen.getAllByRole('button').filter(candidate => !candidate.closest('[role=dialog]') && /prayer\.actions\./.test(candidate.textContent ?? ''))
    .every(candidate => candidate.matches(':disabled'))).toBe(true);
});
