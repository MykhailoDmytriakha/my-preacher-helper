import { startPageStand, screen, fireEvent, type PageStand } from '@test-utils/keepMineWorldPage';
import ThemePage from '@/(pages)/(private)/care/questions/[themeId]/page';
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
jest.mock('next/navigation', () => ({ useParams: () => ({ themeId: 'theme-x' }), useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  usePathname: () => '/care/questions/theme-x', useSearchParams: () => new URLSearchParams() }));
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
const theme = { userId: 'owner', title: 'Theme', rank: 1000, createdAt: day, updatedAt: day, groups: [], bases: [] };
let stand: PageStand;
afterEach(() => { stand?.dispose(); });
const typed = () => [...document.querySelectorAll('[role=dialog] input, [role=dialog] textarea')].map(field => (field as HTMLInputElement).value);

/**
 * A new basis typed in its window on the theme page, and the theme is deleted on the other device. The window lived only in the page's
 * branch of an existing theme: the page used to turn into «not found» and take the words with it.
 */
it('new basis window open with typed words, the theme is deleted on the other device: the words stay in the window, with the reason', async () => {
  stand = await startPageStand({ resource, value: theme as never, setBrowser: browser => { mockBrowser = browser; }, page: () => <ThemePage /> });
  await stand.settle(1000);
  fireEvent.click(screen.getByRole('button', { name: 'hardQuestions.theme.addBasis' }));
  await stand.settle(300);
  act(() => {
    fireEvent.change(document.querySelector('[role=dialog] input:not([type=hidden])') as HTMLInputElement, { target: { value: 'My new basis' } });
    fireEvent.change(document.querySelector('[role=dialog] textarea') as HTMLTextAreaElement, { target: { value: 'My basis text' } });
  });
  await stand.settle(100);
  await stand.phone.open(resource);
  await stand.phone.remove(resource);
  await act(async () => { await stand.laptop.refresh(resource); });
  await finish(stand);
  expect(typed()).toEqual(expect.arrayContaining(['My new basis', 'My basis text']));
  expect(document.body.textContent).toContain('hardQuestions.theme.goneWhileTyping');
  act(() => { fireEvent.change(screen.getByPlaceholderText('hardQuestions.question.scripturePlaceholder'), { target: { value: 'John 3:16' } }); });
  fireEvent.click(screen.getByRole('button', { name: 'hardQuestions.list.add' }));
  await stand.settle(100);
  const server = async () => stand.world.snapshot(resource);
  const form = document.querySelector('[role=dialog] form');
  if (form) await act(async () => { fireEvent.submit(form); }); else await act(async () => { fireEvent.click([...document.querySelectorAll('[role=dialog] button')].at(-1)!); });
  await finish(stand);
  // «Save» on a theme that is gone writes nothing and says it could not; the window keeps its words.
  expect((await server()).metadata?.deleted).toBe(true);
  expect((await server()).value).toBeNull();
  expect(typed()).toEqual(expect.arrayContaining(['My new basis', 'My basis text']));
  expect(JSON.stringify(jest.mocked(toast.error).mock.calls)).toContain('hardQuestions.theme.goneCannotSave');
  expect(jest.mocked(toast.success)).not.toHaveBeenCalled();
  // Behind the window the page offers nothing that writes to the gone theme.
  const behind = screen.getAllByRole('button').filter(candidate => !candidate.closest('[role=dialog]') && /hardQuestions\.(theme\.addBasis|addQuestion)/.test(candidate.textContent ?? ''));
  expect(behind.length).toBeGreaterThan(0);
  expect(behind.every(candidate => candidate.matches(':disabled'))).toBe(true);
});

/** «New group» and «+ Question» of a theme deleted on the other device: «Save» writes nothing (no group, no question pointing at the theme). */
it.each([['new group', 'hardQuestions.theme.actions']])('%s window: «Save» on a deleted theme writes nothing and keeps the words', async (name, opener) => {
  stand = await startPageStand({ resource, value: theme as never, setBrowser: browser => { mockBrowser = browser; }, page: () => <ThemePage /> });
  await stand.settle(1000);
  fireEvent.click(screen.getByRole('button', { name: opener }));
  if (name === 'new group') fireEvent.click(await screen.findByText('hardQuestions.dialogs.newGroup'));
  await stand.settle(300);
  const field = (document.querySelector('[role=dialog] input:not([type=hidden])') ?? document.querySelector('[role=dialog] textarea')) as HTMLInputElement;
  act(() => { fireEvent.change(field, { target: { value: 'Words for a gone theme' } }); });
  await stand.settle(100);
  await stand.phone.open(resource);
  await stand.phone.remove(resource);
  await act(async () => { await stand.laptop.refresh(resource); });
  await finish(stand);
  const form = document.querySelector('[role=dialog] form');
  await act(async () => { fireEvent.submit(form!); });
  await finish(stand);
  expect(typed()).toContain('Words for a gone theme');
  expect(JSON.stringify(jest.mocked(toast.error).mock.calls)).toContain('hardQuestions.theme.goneCannotSave');
  expect(jest.mocked(toast.success)).not.toHaveBeenCalled();
  expect([...stand.world.server.documents.keys()].filter(path => path.startsWith('hardQuestions/'))).toEqual([]);
  expect(((await stand.world.snapshot(resource)).value as { groups?: unknown[] } | null)).toBeNull();
});

/**
 * «+ Question» typed on a theme that is then deleted on the other device: the reason stands in the window itself, the deleted theme is no
 * longer chosen (nor offered), the words stay, and «Save» writes the question without a theme only when the person presses it.
 */
it('new question window says in itself that its theme is gone, no longer chooses that theme, and keeps the words', async () => {
  stand = await startPageStand({ resource, value: theme as never, setBrowser: browser => { mockBrowser = browser; }, page: () => <ThemePage /> });
  await stand.settle(1000);
  fireEvent.click(screen.getByRole('button', { name: 'hardQuestions.addQuestion' }));
  await stand.settle(300);
  act(() => { fireEvent.change(document.querySelector('#hq-new-question') as HTMLTextAreaElement, { target: { value: 'Words for a gone theme' } }); });
  await stand.settle(100);
  const chosen = () => (document.querySelector('[role=dialog] select') as HTMLSelectElement | null)?.value;
  expect(chosen()).toBe('theme-x');
  await stand.phone.open(resource);
  await stand.phone.remove(resource);
  await act(async () => { await stand.laptop.refresh(resource); });
  await finish(stand);
  const dialog = document.querySelector('[role=dialog]') as HTMLElement;
  expect(dialog.textContent).toContain('hardQuestions.dialogs.themeGone');
  expect(chosen()).toBe('');
  expect([...dialog.querySelectorAll('select option')].map(option => (option as HTMLOptionElement).value)).not.toContain('theme-x');
  expect((document.querySelector('#hq-new-question') as HTMLTextAreaElement).value).toBe('Words for a gone theme');
  await act(async () => { fireEvent.submit(dialog.querySelector('form')!); });
  await finish(stand);
  const written = [...stand.world.server.documents.entries()].filter(([path]) => path.startsWith('hardQuestions/'));
  expect(written.map(([, document_]) => (document_ as { themeId?: string }).themeId)).not.toContain('theme-x');
});
