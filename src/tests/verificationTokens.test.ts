import { type PrismaClient } from '@prisma/client';
import { type Adapter, type VerificationToken } from 'next-auth/adapters';

import { scopeVerificationToken, withScopedVerificationTokens } from '~/server/verificationTokens';

/**
 * In-memory stand-in for the Prisma adapter and table: `token` is globally unique, a row is
 * deleted when used, and an unknown token yields `null`, like the real `VerificationToken` model.
 */
const createFakeStore = () => {
  const rows: VerificationToken[] = [];

  const adapter = {
    createVerificationToken: (data: VerificationToken) => {
      if (rows.some(({ token }) => token === data.token)) {
        return Promise.reject(new Error('Unique constraint failed on the fields: (`token`)'));
      }
      rows.push(data);
      return Promise.resolve(data);
    },
    useVerificationToken: ({ identifier, token }: { identifier: string; token: string }) => {
      const index = rows.findIndex((row) => row.identifier === identifier && row.token === token);
      return Promise.resolve(-1 === index ? null : (rows.splice(index, 1)[0] ?? null));
    },
  } as unknown as Adapter;

  const prisma = {
    verificationToken: {
      deleteMany: ({ where }: { where: { identifier: string; token: string } }) => {
        const kept = rows.filter(
          (row) => row.identifier !== where.identifier || row.token !== where.token,
        );
        const count = rows.length - kept.length;
        rows.splice(0, rows.length, ...kept);
        return Promise.resolve({ count });
      },
    },
  } as unknown as Pick<PrismaClient, 'verificationToken'>;

  return { rows, adapter, prisma };
};

const inOneHour = () => new Date(Date.now() + 60 * 60 * 1000);

// What NextAuth passes to the adapter: sha256(code + secret), independent of the identifier.
const HASHED_CODE = 'a'.repeat(64);
const OTHER_HASHED_CODE = 'b'.repeat(64);

const issue = (adapter: Adapter, identifier: string, token = HASHED_CODE) =>
  adapter.createVerificationToken?.({ identifier, token, expires: inOneHour() });

const redeem = (adapter: Adapter, identifier: string, token = HASHED_CODE) =>
  adapter.useVerificationToken?.({ identifier, token });

describe('scopeVerificationToken', () => {
  it('is deterministic', () => {
    expect(scopeVerificationToken('a@example.com', HASHED_CODE)).toBe(
      scopeVerificationToken('a@example.com', HASHED_CODE),
    );
  });

  it('differs per identifier and per token', () => {
    const base = scopeVerificationToken('a@example.com', HASHED_CODE);

    expect(scopeVerificationToken('b@example.com', HASHED_CODE)).not.toBe(base);
    expect(scopeVerificationToken('a@example.com', OTHER_HASHED_CODE)).not.toBe(base);
  });
});

describe('withScopedVerificationTokens', () => {
  it('throws when the adapter has no verification token support', () => {
    const { prisma } = createFakeStore();

    expect(() => withScopedVerificationTokens({}, prisma)).toThrow(
      'Adapter is missing verification token support.',
    );
  });

  describe('two users drawing the same code (10^6 codes repeat)', () => {
    it('control: the unwrapped adapter rejects the second user', async () => {
      const { adapter } = createFakeStore();
      await issue(adapter, 'a@example.com');

      await expect(issue(adapter, 'b@example.com')).rejects.toThrow('Unique constraint');
    });

    it('lets both hold the code at once and redeem it independently', async () => {
      const { adapter, prisma } = createFakeStore();
      const wrapped = withScopedVerificationTokens(adapter, prisma);

      await issue(wrapped, 'a@example.com');
      await expect(issue(wrapped, 'b@example.com')).resolves.toBeDefined();

      await expect(redeem(wrapped, 'a@example.com')).resolves.toMatchObject({
        identifier: 'a@example.com',
      });
      await expect(redeem(wrapped, 'b@example.com')).resolves.toMatchObject({
        identifier: 'b@example.com',
      });
    });
  });

  describe('storage', () => {
    it('stores the identifier-scoped token instead of the raw hash', async () => {
      const { rows, adapter, prisma } = createFakeStore();

      await issue(withScopedVerificationTokens(adapter, prisma), 'a@example.com');

      expect(rows.map(({ identifier, token }) => ({ identifier, token }))).toEqual([
        {
          identifier: 'a@example.com',
          token: scopeVerificationToken('a@example.com', HASHED_CODE),
        },
      ]);
    });
  });

  describe('redeeming', () => {
    it('only works for the identifier the code was issued to', async () => {
      const { adapter, prisma } = createFakeStore();
      const wrapped = withScopedVerificationTokens(adapter, prisma);
      await issue(wrapped, 'a@example.com');

      await expect(redeem(wrapped, 'b@example.com')).resolves.toBeNull();
    });

    it('is single use', async () => {
      const { adapter, prisma } = createFakeStore();
      const wrapped = withScopedVerificationTokens(adapter, prisma);
      await issue(wrapped, 'a@example.com');

      await expect(redeem(wrapped, 'a@example.com')).resolves.not.toBeNull();
      await expect(redeem(wrapped, 'a@example.com')).resolves.toBeNull();
    });

    it('rejects a wrong code', async () => {
      const { adapter, prisma } = createFakeStore();
      const wrapped = withScopedVerificationTokens(adapter, prisma);
      await issue(wrapped, 'a@example.com');

      await expect(redeem(wrapped, 'a@example.com', OTHER_HASHED_CODE)).resolves.toBeNull();
    });
  });

  describe('issuing another code to the same identifier', () => {
    it('keeps earlier codes valid, so others cannot invalidate a pending code by requesting more', async () => {
      const { adapter, prisma } = createFakeStore();
      const wrapped = withScopedVerificationTokens(adapter, prisma);

      await issue(wrapped, 'a@example.com', HASHED_CODE);
      await issue(wrapped, 'a@example.com', OTHER_HASHED_CODE);

      await expect(redeem(wrapped, 'a@example.com', HASHED_CODE)).resolves.not.toBeNull();
      await expect(redeem(wrapped, 'a@example.com', OTHER_HASHED_CODE)).resolves.not.toBeNull();
    });

    it('survives drawing the very same code twice (replaces that row instead of failing)', async () => {
      const { rows, adapter, prisma } = createFakeStore();
      const wrapped = withScopedVerificationTokens(adapter, prisma);

      await issue(wrapped, 'a@example.com');
      await expect(issue(wrapped, 'a@example.com')).resolves.toBeDefined();

      expect(rows).toHaveLength(1);
    });

    it('does not touch other identifiers’ rows when replacing', async () => {
      const { rows, adapter, prisma } = createFakeStore();
      const wrapped = withScopedVerificationTokens(adapter, prisma);

      await issue(wrapped, 'b@example.com');
      await issue(wrapped, 'a@example.com');
      await issue(wrapped, 'a@example.com');

      expect(rows.map(({ identifier }) => identifier).sort()).toEqual([
        'a@example.com',
        'b@example.com',
      ]);
    });
  });
});
