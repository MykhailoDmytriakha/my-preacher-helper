import { startPageStand, screen, fireEvent, type PageStand } from '@test-utils/keepMineWorldPage';
import ThemePage from '@/(pages)/(private)/care/questions/[themeId]/page';
import { act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { everyField, writeEdit } from '@test-utils/newDocumentFields';
import { playStories, type OpenPage } from '@test-utils/pageLineStories';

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

let stand: PageStand | undefined;
afterEach(() => { stand?.dispose(); stand = undefined; jest.restoreAllMocks(); });
const named = (name: string) => everyField.find(field => field.name === name)!;
const resource = { collection: 'hardQuestionThemes', id: 'theme-x' };
const dialog = () => document.querySelector<HTMLElement>('[role=dialog]');
async function save(words: string) {
  act(() => { fireEvent.change(dialog()!.querySelector('input:not([type=hidden])')!, { target: { value: words } }); });
  await stand!.settle(300);
  await act(async () => { fireEvent.submit(dialog()!.querySelector('form')!); });
  await stand!.settle(1600);
}
/** A group is renamed in a window of its own, saved at once. The title of the theme is saved by the theme's window. */
async function open(): Promise<OpenPage> {
  const group = named('the title of a group of questions');
  stand = await startPageStand({ resource, value: group.opening!, setBrowser: browser => { mockBrowser = browser; }, page: () => <ThemePage /> });
  await stand.settle(1000);
  const rename = () => screen.getAllByRole('button', { name: 'hardQuestions.theme.renameGroup' })[0];
  return { stand, other: named('the words of a basis'),
    review: async () => {
      const button = dialog() ? null : screen.queryByRole('button', { name: 'dataSync.versionComparison' });
      if (button) { await act(async () => { fireEvent.click(button); }); await stand!.settle(500); }
    },
    page: { field: group, shown: () => /(group|Words \d)/.exec(rename().closest('section, div[data-group-id], [data-group-id]')?.textContent ?? '')?.[0] ?? 'nothing',
      edit: async words => { fireEvent.click(rename()); await stand!.settle(300); await save(words); } },
    window: { field: named('the title of a theme'), shown: () => screen.getAllByRole('heading', { level: 1 })[0].textContent!.trim(),
      edit: async words => {
        fireEvent.click(screen.getByRole('button', { name: 'hardQuestions.theme.actions' }));
        fireEvent.click(await screen.findByText('hardQuestions.theme.edit'));
        await stand!.settle(300);
        await save(words);
      } } };
}

playStories(open);

/** With words typed since, the window offers «keep mine» alone. */
it('words typed in the window while its question is open outlive the answer', async () => {
  const { window, review } = await open();
  jest.spyOn(stand!.laptop.clock, 'capture').mockReturnValue(undefined);
  stand!.laptop.goOffline();
  await window.edit('Words 1');
  await stand!.phone.open(resource);
  for (const name of ['the title of a theme', 'the introduction of a theme']) {
    await stand!.phone.run(() => writeEdit(stand!.phone, stand!.phone.editors.get('hardQuestionThemes/theme-x')!, named(name), 8));
    await stand!.settle(1500);
  }
  await act(async () => { await stand!.laptop.goOnline(); });
  for (const ms of [0, 1600, 2000, 5000]) await stand!.settle(ms);
  await review!();
  const intro = () => dialog()?.querySelector('textarea') as HTMLTextAreaElement | null;
  act(() => { fireEvent.change(intro()!, { target: { value: 'Typed while asked' } }); });
  await stand!.settle(300);
  const button = screen.getAllByRole('button', { name: /^(dataSync\.useLocalVersion|freshness\.conflictKeepMine|dataSync\.keepLocal)$/ })[0];
  await act(async () => { fireEvent.click(button); });
  for (const ms of [0, 1600, 2000, 5000]) await stand!.settle(ms);
  const server = (await stand!.world.snapshot(resource)).value!;
  expect([server.title, server.intro, intro()?.value]).toEqual(['Words 1', 'Typed while asked', 'Typed while asked']);
});
