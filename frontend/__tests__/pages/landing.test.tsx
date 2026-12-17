import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { signInWithEmailAndPassword } from 'firebase/auth';
import React from 'react';

import LandingPage from '@/(pages)/page';
import '@testing-library/jest-dom';
import { signInWithGoogle } from '@/services/firebaseAuth.service';
import { capturePendingReferral } from '@/services/referral.client';

const mockPush = jest.fn();
const mockReplace = jest.fn();

// Mock necessary components or hooks used by the landing page
jest.mock('@/components/landing/LoginOptions', () => ({
  onGoogleLogin,
  onTestLogin,
}: {
  onGoogleLogin: () => void;
  onTestLogin: () => void;
}) => (
  <div data-testid="login-options">
    <button type="button" onClick={onGoogleLogin}>Mock Google Login</button>
    <button type="button" onClick={onTestLogin}>Mock Test Login</button>
  </div>
));
jest.mock('@/components/landing/FeatureCards', () => () => <div data-testid="feature-cards">Mocked Feature Cards</div>);
jest.mock('@/components/navigation/LanguageSwitcher', () => () => <div data-testid="language-switcher">Mocked Language Switcher</div>);

// Mock PublicRoute
jest.mock('@/components/PublicRoute', () => ({ children }: { children: React.ReactNode }) => <div>{children}</div>);

// Mock the useAuth hook
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: null,
    loading: false,
    loginWithGoogle: jest.fn(),
    loginAsGuest: jest.fn(),
    loginWithEmailAndPassword: jest.fn()
  }),
}));

// Mock the new AuthProvider useAuth
jest.mock('@/providers/AuthProvider', () => ({
  useAuth: () => ({
    user: null,
    loading: false,
    isAuthenticated: false,
  }),
}));

// Mock the router
jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
  }),
}));

// Mock i18n
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key, // Simple mock return the key
    i18n: {
      language: 'en',
      changeLanguage: jest.fn()
    }
  }),
}));

// Mock locales/i18n
jest.mock('@locales/i18n', () => ({}), { virtual: true });

// Mock Firebase auth service
jest.mock('@/services/firebaseAuth.service', () => ({
  signInWithGoogle: jest.fn(),
  signInAsGuest: jest.fn(),
  auth: {},
}));
jest.mock('@/services/referral.client', () => ({
  capturePendingReferral: jest.fn(),
}));

// Mock Firebase auth
jest.mock('firebase/auth', () => ({
  signInWithEmailAndPassword: jest.fn(),
}));

describe('Landing Page UI Smoke Test', () => {
  const mockSignInWithGoogle = signInWithGoogle as jest.MockedFunction<typeof signInWithGoogle>;
  const mockSignInWithEmailAndPassword = signInWithEmailAndPassword as jest.MockedFunction<typeof signInWithEmailAndPassword>;
  const mockCapturePendingReferral = capturePendingReferral as jest.MockedFunction<typeof capturePendingReferral>;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockSignInWithGoogle.mockResolvedValue(null);
    mockSignInWithEmailAndPassword.mockResolvedValue({} as Awaited<ReturnType<typeof signInWithEmailAndPassword>>);

    render(<LandingPage />);
    // Wait for any potential loading states to resolve
    await waitFor(() => {
      expect(screen.queryByRole('progressbar', { hidden: true })).not.toBeInTheDocument();
    });
  });

  it('renders the main heading', async () => {
    // Page has multiple h1 (hero + header); assert at least one contains the key
    await waitFor(() => {
      const headings = screen.getAllByRole('heading', { level: 1 });
      expect(headings.some((h) => h.textContent?.includes('landing.title'))).toBe(true);
    });
  });

  it('captures the referral query on the pre-auth landing page', () => {
    expect(mockCapturePendingReferral).toHaveBeenCalledWith(window.location.search, undefined);
  });

  it('renders the welcome text', async () => {
    // Welcome text lives in a badge/span, not necessarily an h2
    await waitFor(() => {
      expect(screen.getByText('landing.welcome')).toBeInTheDocument();
    });
  });

  it('renders the subtitle text', async () => {
    // Check for the subtitle paragraph text
    await waitFor(() => {
      const subtitle = screen.getByText('landing.subtitle');
      expect(subtitle).toBeInTheDocument();
    });
  });

  it('renders the Login Options component area', async () => {
    // Check if the mocked component is rendered
    await waitFor(() => {
      expect(screen.getByTestId('login-options')).toBeInTheDocument();
    });
  });

  it('renders the Feature Cards component area', async () => {
    // Check if the mocked component is rendered
    await waitFor(() => {
      expect(screen.getByTestId('feature-cards')).toBeInTheDocument();
    });
  });

  it('renders the Language Switcher component area', async () => {
    // Check if the mocked component is rendered
    await waitFor(() => {
      expect(screen.getByTestId('language-switcher')).toBeInTheDocument();
    });
  });

  it('routes Google login to the dashboard', async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Mock Google Login' }));

    await waitFor(() => {
      expect(mockSignInWithGoogle).toHaveBeenCalled();
      expect(mockPush).toHaveBeenCalledWith('/dashboard');
    });
  });

  // BUG-20260919-test-account-password-in-production-bundle: the credentials exist only in a
  // build that enabled the test login; anywhere else the handler has nothing to sign in with.
  it('signs in with nothing when this build did not enable the test login', async () => {
    const env = process.env as Record<string, string | undefined>;
    delete env.NEXT_PUBLIC_ENABLE_TEST_LOGIN;
    fireEvent.click(screen.getByRole('button', { name: 'Mock Test Login' }));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mockSignInWithEmailAndPassword).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('routes test login to the dashboard', async () => {
    const env = process.env as Record<string, string | undefined>;
    env.NEXT_PUBLIC_ENABLE_TEST_LOGIN = 'true';
    // The password comes from frontend/.env.local through the build (utils/testLogin.ts).
    env.NEXT_PUBLIC_TEST_LOGIN_PASSWORD = 'password-from-env-local';
    fireEvent.click(screen.getByRole('button', { name: 'Mock Test Login' }));

    await waitFor(() => {
      expect(mockSignInWithEmailAndPassword).toHaveBeenCalledWith(
        {},
        'testuser@example.com',
        'password-from-env-local'
      );
      expect(mockPush).toHaveBeenCalledWith('/dashboard');
    });
    delete env.NEXT_PUBLIC_ENABLE_TEST_LOGIN;
    delete env.NEXT_PUBLIC_TEST_LOGIN_PASSWORD;
  });

  // Add more checks for other essential elements like headers, footers, specific sections if applicable
});
