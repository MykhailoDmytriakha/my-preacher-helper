import { startPageStand, screen, fireEvent, type PageStand } from '@test-utils/keepMineWorldPage';
import BasisPage from '@/(pages)/(private)/care/questions/[themeId]/basis/[basisId]/page';
import { act, render } from '@testing-library/react';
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

import { finish } from '@test-utils/keptCopyScreen';

const day = '2026-11-12T12:00:00.000Z';
const resource = { collection: 'hardQuestionThemes', id: 'theme-x' };
const basis = (id: string, title: string) => ({ id, title, text: `Text of ${title}`, scriptureRefs: ['John 1:1'] });
const theme = { userId: 'owner', title: 'Theme', rank: 1000, createdAt: day, updatedAt: day, groups: [], bases: [basis('b1', 'First basis'), basis('b2', 'Second basis')] };
let stand: PageStand;
afterEach(() => { stand?.dispose(); });

import { DataEngineProvider } from '@/data-engine/react.client';

const orphan = () => screen.queryAllByRole('status').find(element => element.textContent?.includes('hardQuestions.draft.orphan'));
const typeInWindow = (title: string, text: string) => act(() => {
  fireEvent.change(document.querySelector('[role=dialog] input:not([type=hidden])') as HTMLInputElement, { target: { value: title } });
  fireEvent.change(document.querySelector('[role=dialog] textarea') as HTMLTextAreaElement, { target: { value: text } });
});
const bases = async () => ((await stand.world.snapshot(resource)).value!.bases as any[]).map(item => [item.id, item.title, item.text]);
async function reach(wait: number) {
  stand = await startPageStand({ resource, value: theme as never, setBrowser: browser => { mockBrowser = browser; }, page: () => <BasisPage /> });
  await stand.settle(1000);
  fireEvent.click(screen.getByRole('button', { name: 'hardQuestions.basis.actions' }));
  fireEvent.click(await screen.findByText('hardQuestions.basis.editBasis'));
  await stand.settle(300);
  typeInWindow('My title B', 'My text B');
  await stand.settle(wait);
}
const deletedThere = () => stand.phoneSaves(value => ({ ...value, bases: (value.bases as any[]).filter(item => item.id !== 'b1') }));

/**
 * Words typed in the window of a basis, not sent, while the other device deletes the basis. The window goes (the page says the basis
 * is gone), but what was typed stays on the screen to copy, and one button adds the basis again with those words.
 */
describe('basis window: words typed and not sent while the basis is deleted on the other device', () => {
  it.each([
    ['at once, online', 100, false],
    ['after the stage reached the device, online', 1600, false],
    ['at once, the news arrives after offline', 100, true],
    ['after the stage reached the device, the news arrives after offline', 1600, true],
  ])('%s: the words stay on the screen and one button returns the basis', async (_name, wait, offline) => {
    await reach(wait);
    if (offline) stand.laptop.goOffline();
    await deletedThere();
    if (offline) await act(async () => { await stand.laptop.goOnline(); });
    await finish(stand);
    // The window may still be open with its words and a question, or closed by the page: either way no word is gone.
    const shown = orphan();
    if (shown) expect(shown.textContent).toContain('My title B');
    else expect(document.body.textContent).toContain('My text B');
    if (shown) {
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'hardQuestions.draft.bringBackBasis' })); });
      await finish(stand);
      expect(await bases()).toEqual([['b2', 'Second basis', 'Text of Second basis'], ['b1', 'My title B', 'My text B']]);
      expect(orphan()).toBeUndefined();
      // The basis is back, so nothing is open any more: the window that went with it must not return with a warning after a success.
      expect(document.querySelector('[role=dialog]')).toBeNull();
    }
  });

  it('after a reload the words are still offered, and the button returns the basis', async () => {
    await reach(1600);
    await deletedThere();
    await finish(stand);
    stand.unmount();
    await stand.laptop.reload();
    mockBrowser = { engine: stand.laptop.engine, dispose: () => undefined, editorId: mockBrowser.editorId };
    await act(async () => { stand.laptop.run(() => render(<DataEngineProvider><BasisPage /></DataEngineProvider>)); await stand.world.settle(); });
    await finish(stand);
    const shown = orphan();
    expect(shown?.textContent).toContain('My title B');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'hardQuestions.draft.bringBackBasis' })); });
    await finish(stand);
    expect(await bases()).toEqual([['b2', 'Second basis', 'Text of Second basis'], ['b1', 'My title B', 'My text B']]);
  });
});
