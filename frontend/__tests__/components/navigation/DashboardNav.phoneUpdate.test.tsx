import { act, fireEvent, render, screen, within } from '@testing-library/react';

import DashboardNav from '@/components/navigation/DashboardNav';
import { __resetPageReloadingForTests, setPageReloading } from '@/utils/pageReloading';
import { reloadPage } from '@/utils/reloadPage';

let mockNewer = false;
let mockOnline = true;
let mockIPad = false;
let mockHeader: { content: React.ReactNode; compact: string } | null = null;
let mockFolded = false;
jest.mock('@/hooks/useNewerBuildReady', () => ({ useNewerBuildReady: () => mockNewer }));
jest.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => mockOnline }));
jest.mock('@/hooks/useIPadStandalonePwa', () => ({ useIPadStandalonePwa: () => mockIPad }));
jest.mock('@/utils/reloadPage', () => ({ reloadPage: jest.fn() }));
jest.mock('@/components/navigation/shellHeader', () => ({
  usePublishedShellHeader: () => mockHeader,
  useShellHeaderCollapse: () => ({ rowRef: { current: null }, collapsed: mockFolded, expand: jest.fn() }),
}));

jest.mock('@locales/i18n', () => ({}));
jest.mock('@/hooks/useShellPathname', () => ({ useShellPathname: () => '/sermons' }));
jest.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null, handleLogout: jest.fn() }) }));
jest.mock('@/hooks/useFeedback', () => ({ useFeedback: () => ({ showFeedbackModal: false, handleFeedbackClick: jest.fn(), closeFeedbackModal: jest.fn(), handleSubmitFeedback: jest.fn() }) }));
jest.mock('@/components/usage/UsageGraceIndicator', () => ({
  UsageGraceController: ({ children }: { children: (model: null) => React.ReactNode }) => children(null),
  UsageGraceIndicator: () => null,
}));
jest.mock('@/components/navigation/OfflineIndicator', () => ({ OfflineIndicator: () => null }));
jest.mock('@/components/navigation/UserProfileDropdown', () => () => null);
jest.mock('@/components/navigation/LanguageSwitcher', () => () => null);
jest.mock('@/components/navigation/ThemeModeToggle', () => () => null);
jest.mock('@/components/navigation/FeedbackModal', () => () => null);
jest.mock('@/hooks/useSermonRead', () => ({ useSermonRead: () => ({ sermon: null }), sermonIsMissing: () => false }));

/** The phone's part of the header: the controls' row and whatever stands under it. */
const phone = () => screen.getByTestId('mobile-navigation-controls').parentElement as HTMLElement;
const row = () => within(screen.getByTestId('mobile-navigation-controls'));
const update = () => row().queryByTestId('phone-update-button');
const menu = () => row().queryByRole('button', { name: /openMenu|open menu/i });
const desktopUpdate = () => screen.queryByTestId('app-update-button');

describe('a new version on a phone', () => {
  const wide = window.innerWidth;
  afterAll(() => { window.innerWidth = wide; });
  beforeEach(() => {
    // The menu closes itself on a wide window.
    window.innerWidth = 360;
    mockNewer = true;
    mockOnline = true;
    mockIPad = false;
    mockHeader = null;
    mockFolded = false;
    jest.mocked(reloadPage).mockClear();
    act(() => __resetPageReloadingForTests());
  });

  it('leaves the menu alone while there is no update', () => {
    mockNewer = false;
    render(<DashboardNav />);
    expect(menu()).toBeInTheDocument();
    expect(update()).toBeNull();
  });

  it('takes the place of the menu, in its size, and adds no row under it; a wide screen keeps its own button', () => {
    mockNewer = false;
    const { rerender } = render(<DashboardNav />);
    const size = ['h-12', 'w-12'];
    expect(menu()).toHaveClass(...size);
    mockNewer = true;
    rerender(<DashboardNav />);
    expect(update()).toHaveClass(...size);
    expect(menu()).toBeNull();
    expect(phone().children[1]).toBeEmptyDOMElement();
    expect(within(phone()).queryByTestId('app-update-button')).toBeNull();
    expect(desktopUpdate()).toBeInTheDocument();
    fireEvent.click(update()!);
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it.each([[false, 'h-12'], [true, 'h-9']])("stands in the menu's place in a page's own header too (folded: %s)", (folded, height) => {
    mockHeader = { content: <p>Ruth</p>, compact: 'Ruth 1' };
    mockFolded = folded;
    render(<DashboardNav />);
    expect(update()).toHaveClass(height);
    expect(menu()).toBeNull();
  });

  it('gives the menu back while there is no connection, and takes the place again when it returns', () => {
    mockOnline = false;
    const { rerender } = render(<DashboardNav />);
    expect(menu()).toBeInTheDocument();
    expect(update()).toBeNull();
    mockOnline = true;
    rerender(<DashboardNav />);
    expect(update()).toBeInTheDocument();
  });

  it('holds the place while the page reloads, and gives the menu back with the update inside when the page stayed', () => {
    render(<DashboardNav />);
    act(() => setPageReloading(true));
    expect(update()).toHaveAttribute('aria-busy', 'true');
    act(() => setPageReloading(false));
    expect(update()).toBeNull();
    fireEvent.click(menu()!);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /updateAvailable\.action|update the app/i }));
    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not touch a menu that is open: the update comes when it is closed', () => {
    mockNewer = false;
    const { rerender } = render(<DashboardNav />);
    fireEvent.click(menu()!);
    mockNewer = true;
    rerender(<DashboardNav />);
    const dialog = screen.getByRole('dialog');
    expect(update()).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /updateAvailable|update the app/i })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: /close/i }));
    expect(update()).toBeInTheDocument();
  });

  it("keeps the menu in an iPad's home-screen app, where the reload button has always had its row", () => {
    mockIPad = true;
    render(<DashboardNav />);
    expect(menu()).toBeInTheDocument();
    expect(update()).toBeNull();
    expect(within(phone()).getByTestId('app-update-button')).toBeInTheDocument();
  });
});
