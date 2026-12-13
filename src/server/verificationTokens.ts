import { type PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';
import { type Adapter } from 'next-auth/adapters';

/**
 * NextAuth stores `sha256(token + secret)` in `VerificationToken.token`, which has a global
 * unique constraint and does not include the identifier. With random 36^5 tokens a clash was very
 * unlikely, but 6-digit codes (10^6 values) can clash between different users, and the failed
 * insert would happen after the email was already sent.
 *
 * Scoping the stored value to the identifier removes cross-user clashes without a schema
 * migration.
 */
export const scopeVerificationToken = (identifier: string, hashedToken: string) =>
  createHash('sha256').update(`${identifier}:${hashedToken}`).digest('hex');

type VerificationTokenClient = Pick<PrismaClient, 'verificationToken'>;

/**
 * Wraps the adapter's verification token methods so that stored tokens are scoped to the
 * identifier (see {@link scopeVerificationToken}).
 *
 * Other codes issued to the same identifier stay valid. Only a row holding the very same code is
 * replaced, because the same identifier drawing the same 6-digit code twice would otherwise violate
 * the unique constraint.
 *
 * Rows created before this wrapper was introduced were stored unscoped and can no longer be
 * redeemed; those users simply request a new code.
 */
export const withScopedVerificationTokens = (
  adapter: Adapter,
  { verificationToken }: VerificationTokenClient,
): Adapter => {
  const { createVerificationToken, useVerificationToken } = adapter;

  if (!createVerificationToken || !useVerificationToken) {
    throw new Error('Adapter is missing verification token support.');
  }

  return {
    ...adapter,
    createVerificationToken: async ({ identifier, token, expires }) => {
      const scopedToken = scopeVerificationToken(identifier, token);

      await verificationToken.deleteMany({ where: { identifier, token: scopedToken } });

      return createVerificationToken({ identifier, token: scopedToken, expires });
    },
    useVerificationToken: ({ identifier, token }) =>
      useVerificationToken({ identifier, token: scopeVerificationToken(identifier, token) }),
  };
};
