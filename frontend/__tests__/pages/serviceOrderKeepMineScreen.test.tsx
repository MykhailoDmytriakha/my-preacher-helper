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
 * «Keep my changes» on the real service order page with successive edits (typed, left the field, typed again, sometimes left it again;
 * every pause is real), field by field. The page, the engine and the server are real; the phone is a second device.
 */
interface Field { name: string; place: string; opening: string; words: (kind: string) => string; read: (value: any) => string; write: (value: any, words: string) => any }
const fields: Field[] = [
  { name: 'step words', place: 'serviceOrders.stepWords', opening: 'Opening', words: kind => `Words ${kind}`, read: value => value.steps[0].body,
    write: (value, words) => ({ ...value, steps: value.steps.map((step: any) => ({ ...step, body: words })) }) },
  { name: 'step title', place: 'serviceOrders.stepTitle', opening: 'Opening', words: kind => `Title ${kind}`, read: value => value.steps[0].title,
    write: (value, words) => ({ ...value, steps: value.steps.map((step: any) => ({ ...step, title: words })) }) },
  { name: 'order title', place: 'serviceOrders.orderTitle', opening: 'Sunday', words: kind => `Order ${kind}`, read: value => value.title,
    write: (value, words) => ({ ...value, title: words }) },
];
const control = (field: Field) => screen.getByLabelText(field.place) as HTMLInputElement;
const shown = (field: Field) => control(field).value;
/** Type words and leave the field: that is what saves them on this page. Settle first, then the pause. */
async function typeAndLeave(field: Field, words: string) {
  await act(async () => { fireEvent.focus(control(field)); fireEvent.change(control(field), { target: { value: words } }); });
  await stand.settle();
  await act(async () => { fireEvent.blur(control(field)); });
  await stand.settle(); await stand.settle(1600); await stand.settle();
}
const typeOnly = async (field: Field, words: string) => { await act(async () => { fireEvent.focus(control(field)); fireEvent.change(control(field), { target: { value: words } }); }); await stand.settle(); };
const stored = async (field: Field) => field.read((await stand.world.snapshot(resource)).value);
const questions = () => ({
  mine: screen.queryAllByLabelText('dataSync.yourVersion').map(element => element.textContent),
  saved: screen.queryAllByLabelText('dataSync.storedVersion').map(element => element.textContent),
});
const asked = () => screen.queryAllByLabelText('dataSync.yourVersion').length > 0;
async function finish() { for (const ms of [0, 1600, 2000, 5000]) await stand.settle(ms); }
async function answer(choice: 'keep' | 'take') {
  const name = choice === 'keep' ? /^(dataSync\.useLocalVersion|freshness\.conflictKeepMine|dataSync\.keepLocal)$/ : /^(dataSync\.useStoredVersion|freshness\.conflictTakeTheirs|dataSync\.acceptRemote)$/;
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name })[0]); });
  const confirm = screen.queryByRole('button', { name: /^(common\.discardText|dataSync\.confirmStoredField|dataSync\.confirmStoredFields)\.confirm$/ });
  if (confirm) await act(async () => { fireEvent.click(confirm); });
  await finish();
}
type Variant = 'both saved' | 'A saved, B being typed' | 'C typed while the question is open';
async function reach(field: Field, variant: Variant) {
  stand = await startPageStand({ resource, value: order as never, setBrowser: browser => { mockBrowser = browser; }, page: () => <ServiceOrderPage /> });
  fireEvent.click(screen.getByRole('button', { name: 'serviceOrders.edit' }));
  await stand.settle();
  stand.laptop.goOffline();
  await typeAndLeave(field, field.words('A'));
  if (variant === 'A saved, B being typed') await typeOnly(field, field.words('B'));
  else await typeAndLeave(field, field.words('B'));
  const queued = await waitingPageSaves(stand);
  await stand.phoneSaves(value => field.write(value, field.words('P')));
  await act(async () => { await stand.laptop.goOnline(); });
  await finish();
  if (variant === 'C typed while the question is open') { await typeOnly(field, field.words('C')); }
  return { queued, mine: variant === 'C typed while the question is open' ? field.words('C') : field.words('B') };
}

describe.each(fields)('service order $name', field => {
  describe.each(['both saved', 'A saved, B being typed', 'C typed while the question is open'] as Variant[])('%s', variant => {
    it('checks every waiting Save, shows the latest own words and P, and «Keep mine» saves exactly what is shown', async () => {
      const { queued, mine } = await reach(field, variant);
      // A real pause after leaving this field adds a second Save to the checkpoint, even when only one reached the journal.
      expect(queued).toHaveLength(variant === 'A saved, B being typed' ? 1 : 2);
      expect(asked()).toBe(true);
      expect(questions()).toMatchObject({ mine: [mine], saved: [field.words('P')] });
      await answer('keep');
      expect(await stored(field)).toBe(mine);
      expect(shown(field)).toBe(mine);
      expect(asked()).toBe(false);
      expect(await stand.world.questions()).toEqual([]);
    });

    it('«Take saved» gives P and offers nothing of the answered field again', async () => {
      await reach(field, variant);
      expect(questions()).toMatchObject({ saved: [field.words('P')] });
      await answer('take');
      expect(await stored(field)).toBe(field.words('P'));
      expect(shown(field)).toBe(field.words('P'));
      expect(asked()).toBe(false);
      expect(await stand.world.questions()).toEqual([]);
      const recoverable = await stand.laptop.run(() => stand.laptop.engine.listRecoverable());
      expect(recoverable).toEqual([]);
    });
  });
});
