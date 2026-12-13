import { startPageStand, screen, fireEvent, type PageStand } from '@test-utils/keepMineWorldPage';
import BasisPage from '@/(pages)/(private)/care/questions/[themeId]/basis/[basisId]/page';
import { act } from '@testing-library/react';
import '@testing-library/jest-dom';

let mockBrowser: any;
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: () => mockBrowser }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/hooks/useResolvedUid', () => ({ useResolvedUid: () => ({ uid: 'owner', isAuthLoading: false }) }));
jest.mock('@/services/firebaseAuth.service', () => ({ auth: { currentUser: null } }));
jest.mock('@/config/firebaseClientDb', () => ({ getClientDb: jest.fn() }));
jest.mock('@/services/storeAvailability.server', () => ({ storeRetryHeaders: () => ({}) }));
jest.mock('next/navigation', () => ({ useParams: () => ({ themeId: 'theme-x', basisId: 'b1' }), useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  usePathname: () => '/care/questions/theme-x/basis/b1', useSearchParams: () => new URLSearchParams() }));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('@locales/i18n', () => ({ __esModule: true, default: { language: 'en', t: (key: string) => key } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('@/hooks/useUserSettings', () => ({ useUserSettings: () => ({ settings: { firstDayOfWeek: 'monday' } }) }));
jest.mock('@/components/FloatingTextScaleControls', () => ({ __esModule: true, default: () => null }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn(), warning: jest.fn() } }));
jest.mock('@/components/ui/RichMarkdownEditor', () => ({
  RichMarkdownEditor: ({ value, onChange, ownedBy }: any) => <textarea aria-label="editor" value={ownedBy?.live() ?? value} onChange={event => (ownedBy?.emit ?? onChange)?.(event.target.value)} />,
}));

import { finish, openLastCopy, readScreen, takeSaved } from '@test-utils/keptCopyScreen';

const day = '2026-11-12T12:00:00.000Z';
const resource = { collection: 'hardQuestionThemes', id: 'theme-x' };
const basis = (id: string, title: string) => ({ id, title, text: `Text of ${title}`, scriptureRefs: ['John 1:1'] });
const theme = { userId: 'owner', title: 'Theme', rank: 1000, createdAt: day, updatedAt: day, groups: [], bases: [basis('b1', 'First basis'), basis('b2', 'Second basis')] };
let stand: PageStand;
afterEach(() => { stand?.dispose(); });

/**
 * The basis of a theme was edited here and removed on the other device. «Use saved version» says the words stay in «Unsaved changes»,
 * and the page that has no basis left still OFFERS that copy, named by the basis's words; opening it returns the basis.
 */
it('basis of a theme removed on the other device: tells the truth, offers the copy on the page that is left, returns the basis', async () => {
  stand = await startPageStand({ resource, value: theme as never, setBrowser: browser => { mockBrowser = browser; }, page: () => <BasisPage /> });
  await stand.settle(1000);
  stand.laptop.goOffline();
  fireEvent.click(screen.getByRole('button', { name: 'hardQuestions.basis.actions' }));
  fireEvent.click(await screen.findByText('hardQuestions.basis.editBasis'));
  await stand.settle(300);
  const text = document.querySelector('[role=dialog] textarea') as HTMLTextAreaElement;
  const title = document.querySelector('[role=dialog] input[type=text], [role=dialog] input:not([type])') as HTMLInputElement;
  act(() => { fireEvent.change(title, { target: { value: 'My title B' } }); fireEvent.change(text, { target: { value: 'My text B' } }); });
  await stand.settle(100);
  await act(async () => { fireEvent.click([...document.querySelectorAll('[role=dialog] button')].find(button => (button as HTMLButtonElement).type === 'submit')!); });
  await stand.settle(1600);
  await stand.phoneSaves(value => ({ ...value, bases: (value.bases as any[]).filter(item => item.id !== 'b1') }));
  await act(async () => { await stand.laptop.goOnline(); });
  await finish(stand);
  const bases = async () => ((await stand.world.snapshot(resource)).value!.bases as any[]).map(item => [item.id, item.title, item.text]);

  const confirmation = await takeSaved(stand);
  expect(confirmation).toContain('dataSync.confirmDeletedItem.title');
  expect(confirmation).not.toContain('common.discardText');
  expect(await bases()).toEqual([['b2', 'Second basis', 'Text of Second basis']]);
  expect(document.body.textContent).toContain('hardQuestions.basis.gone');
  expect(readScreen().picker).toEqual(['dataSync.chooseRecovery', 'dataSync.keptCopy.bases']);
  const picked = await openLastCopy(stand);
  expect(picked.preview).toBe('My title B\nMy text B');
  expect(await bases()).toEqual([['b2', 'Second basis', 'Text of Second basis'], ['b1', 'My title B', 'My text B']]);
});
