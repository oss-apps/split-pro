/** @jest-environment jsdom */

import { fireEvent, screen, waitFor } from '@testing-library/react';
import { type ClientSafeProvider, signIn } from 'next-auth/react';
import { toast } from 'sonner';

import { VERIFICATION_REQUEST_LIMITED_ERROR } from '~/lib/verificationCode';
import SignInPage from '~/pages/auth/signin';
import { renderWithProviders } from '~/tests/helpers/render';

jest.mock('next-auth/react', () => ({
  ...jest.requireActual<object>('next-auth/react'),
  signIn: jest.fn(),
  getProviders: jest.fn(),
}));
jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));
jest.mock('~/server/auth', () => ({ getServerAuthSession: jest.fn() }));
jest.mock('~/utils/i18n/server', () => ({ customServerSideTranslations: jest.fn() }));
jest.mock('~/components/LanguageSelector', () => ({ LanguageSelector: () => null }));

const mockSignIn = jest.mocked(signIn);

const emailProvider = {
  id: 'email',
  name: 'Email',
  type: 'email',
  signinUrl: '/api/auth/signin/email',
  callbackUrl: '/api/auth/callback/email',
} as ClientSafeProvider;

// JSDOM has no ResizeObserver, which `input-otp` uses on the verification step.
class ResizeObserverStub {
  observe = jest.fn();
  unobserve = jest.fn();
  disconnect = jest.fn();
}

const submitEmail = (email: string) => {
  renderWithProviders(
    <SignInPage error="" feedbackEmail="" providers={[emailProvider]} oauthAutoRedirect={false} />,
    { session: null },
  );
  fireEvent.change(screen.getByPlaceholderText('Enter your email'), { target: { value: email } });
  fireEvent.click(screen.getByRole('button', { name: 'Send magic link' }));
};

describe('sign-in page, e-mail code request', () => {
  beforeAll(() => {
    window.ResizeObserver = ResizeObserverStub;
    document.elementFromPoint = jest.fn(() => null);
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('requests the code for the normalised address and shows the code step', async () => {
    mockSignIn.mockResolvedValue({ error: null, status: 200, ok: true, url: '/' });

    submitEmail('  Friend@Example.com ');

    await waitFor(() =>
      expect(mockSignIn).toHaveBeenCalledWith('email', {
        email: 'friend@example.com',
        callbackUrl: undefined,
        redirect: false,
      }),
    );
    expect(await screen.findByText(/We have sent an email with the OTP/)).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('returns to the form with an explanation when the address is throttled', async () => {
    mockSignIn.mockResolvedValue({
      error: VERIFICATION_REQUEST_LIMITED_ERROR,
      status: 200,
      ok: true,
      url: null,
    });

    submitEmail('friend@example.com');

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('Too many sign-in codes'),
        expect.anything(),
      ),
    );
    expect(await screen.findByRole('button', { name: 'Send magic link' })).toBeInTheDocument();
  });
});
