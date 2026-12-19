import { startPageStand, screen, fireEvent, type PageStand } from '@test-utils/keepMineWorldPage';
import { everyField, initial } from '@test-utils/newDocumentFields';
import { playStories, type OpenPage } from '@test-utils/pageLineStories';
import GroupDetailPage from '@/(pages)/(private)/groups/[id]/page';
import { act } from '@testing-library/react';

let mockBrowser: any;
jest.mock('@/data-engine/browser.client', () => ({ createBrowserDataEngine: () => mockBrowser }));
jest.mock('@/providers/AuthProvider', () => ({ useAuth: () => ({ user: { uid: 'owner' }, loading: false }) }));
jest.mock('@/hooks/useResolvedUid', () => ({ useResolvedUid: () => ({ uid: 'owner', isAuthLoading: false }) }));
jest.mock('@/services/firebaseAuth.service', () => ({ auth: { currentUser: null } }));
jest.mock('@/config/firebaseClientDb', () => ({ getClientDb: jest.fn() }));
jest.mock('@/services/storeAvailability.server', () => ({ storeRetryHeaders: () => ({}) }));
jest.mock('@/hooks/useRouteId', () => ({ useRouteId: () => 'group-x' }));
jest.mock('next/navigation', () => ({ useParams: () => ({ id: 'group-x' }), useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  usePathname: () => '/groups/group-x', useSearchParams: () => new URLSearchParams() }));
jest.mock('@locales/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key, language: 'en' }) }));
jest.mock('@locales/i18n', () => ({ __esModule: true, default: { language: 'en', t: (key: string) => key } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('@/hooks/useSeries', () => ({ useSeries: () => ({ series: [] }) }));
jest.mock('@/hooks/useUserSettings', () => ({ useUserSettings: () => ({ settings: { firstDayOfWeek: 'sunday' } }) }));
jest.mock('react-day-picker/dist/style.css', () => ({}));
jest.mock('@/hooks/useStickyOffsets', () => ({ ...jest.requireActual('@/hooks/useStickyOffsets'),
  useStickyOffsets: () => ({ setHeaderRef: jest.fn(), navHeight: 65, belowHeader: 65 }) }));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('@/components/ui/RichMarkdownEditor', () => ({
  RichMarkdownEditor: ({ value, onChange, ownedBy, editable = true }: any) =>
    <textarea aria-label="editor" value={ownedBy?.live() ?? value} readOnly={!editable} onChange={event => (ownedBy?.emit ?? onChange)?.(event.target.value)} />,
}));


let stand: PageStand | undefined;
afterEach(() => { stand?.dispose(); stand = undefined; jest.restoreAllMocks(); });
const named = (name: string) => everyField.find(field => field.name === name)!;
const meetingPlace = everyField.find(field => field.collection === 'groups' && field.path === 'meetingDates.id:meeting.location')!;
const resource = { collection: 'groups', id: 'group-x' };
const inBlock = () => document.getElementById('block-title') as HTMLInputElement | null;
const openBlock = async () => {
  if (inBlock()) return;
  fireEvent.click(screen.getAllByRole('button').find(button => /^1/.test(button.textContent ?? ''))!);
  await stand!.settle();
};
async function open(): Promise<OpenPage> {
  stand = await startPageStand({ resource, value: { ...initial.groups, meetingDates: meetingPlace.opening!.meetingDates }, setBrowser: browser => { mockBrowser = browser; }, page: () => <GroupDetailPage /> });
  await openBlock();
  const location = () => screen.getByPlaceholderText('workspaces.groups.meetings.location') as HTMLInputElement;
  return { stand, look: openBlock, other: named('the notes of a step'),
    page: { field: named('the title of a block'), shown: () => inBlock()?.value ?? 'closed',
      edit: async words => { await openBlock(); act(() => { fireEvent.change(inBlock()!, { target: { value: words } }); }); await stand!.settle(1600); } },
    window: { field: meetingPlace, shown: () => location().value,
      edit: async words => { act(() => { fireEvent.change(location(), { target: { value: words } }); }); await stand!.settle(1600); } } };
}
playStories(open);
