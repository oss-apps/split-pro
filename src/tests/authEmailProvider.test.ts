import {
  VERIFICATION_CODE_LENGTH,
  VERIFICATION_CODE_MAX_AGE_SECONDS,
} from '~/lib/verificationCode';
import { authOptions } from '~/server/auth';
import { scopeVerificationToken } from '~/server/verificationTokens';

jest.mock('~/env', () => ({
  env: {
    NODE_ENV: 'test',
    EMAIL_SERVER_HOST: 'smtp.example.com',
    FROM_EMAIL: 'noreply@example.com',
    NEXTAUTH_URL: 'https://splitpro.example.com',
  },
}));

jest.mock('~/server/db', () => ({ db: { verificationToken: { deleteMany: jest.fn() } } }));

jest.mock('~/server/mailer', () => ({ mailServerConfig: {}, sendSignUpEmail: jest.fn() }));

jest.mock('~/utils/api', () => ({ getBaseUrl: () => 'https://splitpro.example.com' }));

jest.mock('@next-auth/prisma-adapter', () => {
  const createVerificationToken = jest.fn();
  const useVerificationToken = jest.fn();
  return {
    mockCreateVerificationToken: createVerificationToken,
    mockUseVerificationToken: useVerificationToken,
    PrismaAdapter: () => ({ createVerificationToken, useVerificationToken }),
  };
});

const { mockCreateVerificationToken, mockUseVerificationToken } = jest.requireMock<{
  mockCreateVerificationToken: jest.Mock;
  mockUseVerificationToken: jest.Mock;
}>('@next-auth/prisma-adapter');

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
  it('limits the lifetime of the token', () => {
    expect(getEmailProviderOptions().maxAge).toBe(VERIFICATION_CODE_MAX_AGE_SECONDS);
  });

  it('issues numeric codes of the configured length', () => {
    const { generateVerificationToken } = getEmailProviderOptions();

    expect(generateVerificationToken?.()).toMatch(new RegExp(`^\\d{${VERIFICATION_CODE_LENGTH}}$`));
  });

  describe('adapter', () => {
    const expires = new Date('2030-01-01T00:00:00.000Z');

    it('stores verification tokens scoped to the identifier', async () => {
      await authOptions.adapter?.createVerificationToken?.({
        identifier: 'a@example.com',
        token: 'hashed',
        expires,
      });

      expect(mockCreateVerificationToken).toHaveBeenCalledWith({
        identifier: 'a@example.com',
        token: scopeVerificationToken('a@example.com', 'hashed'),
        expires,
      });
    });

    it('looks verification tokens up by the scoped value', async () => {
      await authOptions.adapter?.useVerificationToken?.({
        identifier: 'a@example.com',
        token: 'hashed',
      });

      expect(mockUseVerificationToken).toHaveBeenCalledWith({
        identifier: 'a@example.com',
        token: scopeVerificationToken('a@example.com', 'hashed'),
      });
    });
  });
});
