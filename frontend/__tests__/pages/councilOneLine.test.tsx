import { startPageStand, screen, fireEvent, type PageStand } from '@test-utils/keepMineWorldPage';
import CouncilDetailPage from '@/(pages)/(private)/care/council/[id]/page';
import { act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { everyField, initial } from '@test-utils/newDocumentFields';
import { playStories, type OpenPage } from '@test-utils/pageLineStories';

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


let stand: PageStand | undefined;
afterEach(() => { stand?.dispose(); stand = undefined; jest.restoreAllMocks(); });
const named = (name: string) => everyField.find(field => field.name === name)!;
const resource = { collection: 'councils', id: 'council-x' };
/** While a council is prepared its page has no window: both fields are typed on the page. */
async function open(): Promise<OpenPage> {
  stand = await startPageStand({ resource, value: initial.councils, setBrowser: browser => { mockBrowser = browser; }, page: () => <CouncilDetailPage /> });
  const look = async () => { const edit = screen.queryByRole('button', { name: 'council.topic.edit' }); if (edit) { fireEvent.click(edit); await stand!.settle(); } };
  await look();
  const place = (name: string, placeholder: string) => {
    const control = () => screen.getByPlaceholderText(placeholder) as HTMLInputElement;
    return { field: named(name), shown: () => control().value, edit: async (words: string) => {
      act(() => { fireEvent.change(control(), { target: { value: words } }); }); await stand!.settle(1600);
    } };
  };
  return { stand, look, other: named('the title of a council'), page: place('the title of a council section', 'council.detail.newTopicPlaceholder'),
    window: place('the words of a council question', 'council.topic.questionPlaceholder') };
}

// Two compared fields of one page are answered together: the second one goes on as a copy with its own question.
playStories(open, ({ phone, clock }) => phone === 'both' && clock === 'unknown');
