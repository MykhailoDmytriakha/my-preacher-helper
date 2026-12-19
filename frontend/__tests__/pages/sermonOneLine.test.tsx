import { startPageStand, screen, fireEvent, type PageStand } from '@test-utils/keepMineWorldPage';
import SermonDetailPage from '@/(pages)/(private)/sermons/[id]/page';
import { act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { everyField, initial } from '@test-utils/newDocumentFields';
import { playStories, type OpenPage } from '@test-utils/pageLineStories';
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


let stand: PageStand | undefined;
afterEach(() => { mockEditors.clear(); stand?.dispose(); stand = undefined; jest.restoreAllMocks(); });
const named = (name: string) => everyField.find(field => field.name === name)!;
const resource = { collection: 'sermons', id: 'sermon-x' };
const modalEditor = () => [...mockEditors].reverse().find(editor => !editor.isDestroyed && document.querySelector('[role=dialog]')?.contains(editor.view.dom))!;
/** The title is renamed on the page, the text of a thought is saved by its window. */
async function open(): Promise<OpenPage> {
  stand = await startPageStand({ resource, value: initial.sermons, setBrowser: browser => { mockBrowser = browser; }, page: () => <TestProviders><SermonDetailPage /></TestProviders> });
  await stand.settle(1000);
  const closeWindow = async () => { if (document.querySelector('[role=dialog]')) { fireEvent.click(screen.getAllByRole('button', { name: 'buttons.cancel' })[0]); await stand!.settle(300); } };
  return { stand, other: named('the verse of a sermon'),
    page: { field: named('the title of a sermon'), shown: () => screen.getByRole('heading', { level: 1 }).textContent!.trim(), edit: async words => {
      await closeWindow();
      fireEvent.click(screen.getAllByTitle('common.edit')[0]);
      await stand!.settle();
      act(() => { fireEvent.change(screen.getByLabelText('common.editTitleInput'), { target: { value: words } }); });
      await stand!.settle(100);
      await act(async () => { fireEvent.click(screen.getByTitle('common.save')); });
      await stand!.settle(1600);
    } },
    window: { field: named('the text of a thought saved by its window'), shown: () => /Thought|Words \d/.exec(screen.getAllByTestId('sermon-thoughts-container').map(list => list.textContent).join(' ') ?? '')?.[0] ?? 'nothing',
      edit: async words => {
        fireEvent.click(screen.getAllByLabelText('thought.optionsMenuLabel')[0]);
        await stand!.settle();
        fireEvent.click(screen.getAllByText('common.edit').find(element => element.closest('[role=menu]') || element.tagName === 'BUTTON')!);
        await stand!.settle(300);
        const editor = modalEditor();
        act(() => { editor.view.dispatch(editor.state.tr.insertText(words, 1, editor.state.doc.content.size - 1)); });
        await stand!.settle(100);
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'buttons.save' })); });
        await stand!.settle(1600);
      } } };
}

// This page is heavy: an ordinary run asks every question once, half of them over a reload.
playStories(open, undefined, ({ phone, clock, choice, reload }) => phone !== 'neither' && clock === 'unknown'
  && reload === (choice === 'keep' ? 'while asked' : 'no'));
