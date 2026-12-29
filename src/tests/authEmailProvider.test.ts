import { type Account, type User } from 'next-auth';

import {
  VERIFICATION_CODE_LENGTH,
  VERIFICATION_CODE_MAX_AGE_SECONDS,
  VERIFICATION_CODE_MAX_FAILED_ATTEMPTS,
  VERIFICATION_REQUEST_LIMITED_ERROR,
} from '~/lib/verificationCode';
import { authOptions } from '~/server/auth';
import { reserveVerificationRequest } from '~/server/verificationRequestLimit';
import { scopeVerificationToken } from '~/server/verificationTokens';

jest.mock('~/env', () => ({
  env: {
    NODE_ENV: 'test',
    EMAIL_SERVER_HOST: 'smtp.example.com',
    FROM_EMAIL: 'noreply@example.com',
    NEXTAUTH_URL: 'https://splitpro.example.com',
    DISABLE_EMAIL_SIGNUP: false,
  },
}));

jest.mock('~/server/db', () => {
  const verificationToken = {
    create: jest.fn((query: unknown) => query),
    deleteMany: jest.fn((query: unknown) => query),
    updateMany: jest.fn(),
    findUnique: jest.fn(),
  };
  return {
    db: {
      verificationToken,
      user: { findUnique: jest.fn() },
      $transaction: jest.fn((queries: unknown[]) => Promise.resolve(queries)),
    },
  };
});

jest.mock('~/server/verificationRequestLimit', () => ({
  reserveVerificationRequest: jest.fn(),
}));

jest.mock('~/server/mailer', () => ({ mailServerConfig: {}, sendSignUpEmail: jest.fn() }));

jest.mock('~/utils/api', () => ({ getBaseUrl: () => 'https://splitpro.example.com' }));

const { db } = jest.requireMock<{
  db: {
    verificationToken: Record<'create' | 'deleteMany' | 'updateMany' | 'findUnique', jest.Mock>;
    user: { findUnique: jest.Mock };
    $transaction: jest.Mock;
  };
}>('~/server/db');
const mockReserve = jest.mocked(reserveVerificationRequest);
const { env: mockEnv } = jest.requireMock<{ env: { DISABLE_EMAIL_SIGNUP: boolean } }>('~/env');

const getEmailProviderOptions = () => {
  const provider = authOptions.providers.find(({ id }) => 'email' === id);
  const options = provider?.options as
    | { maxAge?: number; generateVerificationToken?: () => string }
    | undefined;
  if (!options) {
    throw new Error('Email provider is not registered');
  }
  return options;
};

describe('NextAuth email provider wiring', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockEnv.DISABLE_EMAIL_SIGNUP = false;
  });

  it('limits the lifetime of the token', () => {
    expect(getEmailProviderOptions().maxAge).toBe(VERIFICATION_CODE_MAX_AGE_SECONDS);
  });

  it('issues numeric codes of the configured length', () => {
    const { generateVerificationToken } = getEmailProviderOptions();

    expect(generateVerificationToken?.()).toMatch(new RegExp(`^\\d{${VERIFICATION_CODE_LENGTH}}$`));
  });

  describe('adapter', () => {
    const expires = new Date('2030-01-01T00:00:00.000Z');

    it('replaces earlier codes of the identifier with the scoped new one in one transaction', async () => {
      await authOptions.adapter?.createVerificationToken?.({
        identifier: 'a@example.com',
        token: 'hashed',
        expires,
      });

      expect(db.$transaction).toHaveBeenCalledTimes(1);
      expect(db.verificationToken.deleteMany).toHaveBeenCalledWith({
        where: { identifier: 'a@example.com' },
      });
      expect(db.verificationToken.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            identifier: 'a@example.com',
            token: scopeVerificationToken('a@example.com', 'hashed'),
            expires,
          },
        }),
      );
    });

    it('reserves an attempt before comparing the scoped value', async () => {
      db.verificationToken.updateMany.mockResolvedValue({ count: 1 });
      db.verificationToken.findUnique.mockResolvedValue(null);
      db.verificationToken.deleteMany.mockResolvedValue({ count: 0 });

      await expect(
        authOptions.adapter?.useVerificationToken?.({
          identifier: 'a@example.com',
          token: 'hashed',
        }),
      ).resolves.toBeNull();

      expect(db.verificationToken.updateMany).toHaveBeenCalledWith({
        where: {
          identifier: 'a@example.com',
          failedAttempts: { lt: VERIFICATION_CODE_MAX_FAILED_ATTEMPTS },
        },
        data: { failedAttempts: { increment: 1 } },
      });
      expect(db.verificationToken.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            identifier_token: {
              identifier: 'a@example.com',
              token: scopeVerificationToken('a@example.com', 'hashed'),
            },
          },
        }),
      );
    });

    it('does not compare the code once no attempt is left', async () => {
      db.verificationToken.updateMany.mockResolvedValue({ count: 0 });
      db.verificationToken.deleteMany.mockResolvedValue({ count: 1 });

      await expect(
        authOptions.adapter?.useVerificationToken?.({
          identifier: 'a@example.com',
          token: 'hashed',
        }),
      ).resolves.toBeNull();

      expect(db.verificationToken.findUnique).not.toHaveBeenCalled();
      expect(db.verificationToken.deleteMany).toHaveBeenCalledWith({
        where: { identifier: 'a@example.com' },
      });
    });
  });

  describe('signIn callback', () => {
    const signIn = (verificationRequest: boolean) =>
      authOptions.callbacks!.signIn!({
        user: { id: 'a@example.com', email: 'a@example.com' } as unknown as User,
        account: { provider: 'email', type: 'email' } as Account,
        email: verificationRequest ? { verificationRequest } : undefined,
      });

    it('allows a code request within the limit', async () => {
      mockReserve.mockResolvedValue(true);

      await expect(signIn(true)).resolves.toBe(true);
      expect(mockReserve).toHaveBeenCalledWith(db, 'a@example.com');
    });

    it('refuses a throttled code request before any e-mail is sent', async () => {
      mockReserve.mockResolvedValue(false);

      await expect(signIn(true)).resolves.toBe(
        `https://splitpro.example.com/auth/signin?error=${VERIFICATION_REQUEST_LIMITED_ERROR}`,
      );
    });

    it('does not count the sign-in that redeems a code', async () => {
      await expect(signIn(false)).resolves.toBe(true);
      expect(mockReserve).not.toHaveBeenCalled();
    });

    it('does not count requests refused because sign-up is disabled', async () => {
      mockEnv.DISABLE_EMAIL_SIGNUP = true;
      db.user.findUnique.mockResolvedValue(null);

      await expect(signIn(true)).resolves.toBe(
        'https://splitpro.example.com/auth/signin?error=SignupDisabled',
      );
      expect(mockReserve).not.toHaveBeenCalled();
    });
  });
});
