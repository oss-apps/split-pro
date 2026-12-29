import { type PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';
import { type Adapter } from 'next-auth/adapters';

import { VERIFICATION_CODE_MAX_FAILED_ATTEMPTS } from '~/lib/verificationCode';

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

type VerificationTokenClient = Pick<PrismaClient, 'verificationToken' | '$transaction'>;

/**
 * Replaces the adapter's verification token methods so that a 6-digit code cannot be brute-forced
 * through `/api/auth/callback/email` (typed code and magic link both end up here):
 *
 * - Stored tokens are scoped to the identifier (see {@link scopeVerificationToken}).
 * - One active code per identifier: issuing a code deletes the identifier's earlier codes, so
 *   requesting many codes does not multiply an attacker's odds.
 * - Every guess first reserves one of {@link VERIFICATION_CODE_MAX_FAILED_ATTEMPTS} attempts with a
 *   single conditional `UPDATE … SET failedAttempts = failedAttempts + 1 WHERE failedAttempts < max`.
 *   Postgres serialises concurrent updates of a row and re-checks the condition, so parallel
 *   requests cannot evaluate more guesses than there are attempts. Only a guess holding an attempt
 *   is compared with the stored code; once all attempts are used up the identifier's codes are
 *   deleted and a new code has to be requested.
 *
 * Rows created before this wrapper was introduced were stored unscoped and can no longer be
 * redeemed; those users simply request a new code.
 */
export const withVerificationTokenLimits = (
  adapter: Adapter,
  client: VerificationTokenClient,
): Adapter => {
  const { verificationToken } = client;

  const deleteAll = (identifier: string) => verificationToken.deleteMany({ where: { identifier } });

  return {
    ...adapter,
    createVerificationToken: async ({ identifier, token, expires }) => {
      const scopedToken = scopeVerificationToken(identifier, token);

      const [, created] = await client.$transaction([
        deleteAll(identifier),
        verificationToken.create({
          data: { identifier, token: scopedToken, expires },
          select: { identifier: true, token: true, expires: true },
        }),
      ]);

      return created;
    },
    useVerificationToken: async ({ identifier, token }) => {
      // NextAuth passes the raw `email` query parameter, which may be missing.
      if (!identifier) {
        return null;
      }

      const { count: reserved } = await verificationToken.updateMany({
        where: { identifier, failedAttempts: { lt: VERIFICATION_CODE_MAX_FAILED_ATTEMPTS } },
        data: { failedAttempts: { increment: 1 } },
      });

      if (0 === reserved) {
        // No code, or its attempts are used up: make sure none can be redeemed later.
        await deleteAll(identifier);
        return null;
      }

      const scopedToken = scopeVerificationToken(identifier, token);
      const match = await verificationToken.findUnique({
        where: { identifier_token: { identifier, token: scopedToken } },
        select: { identifier: true, token: true, expires: true },
      });

      if (match) {
        // Only one concurrent request may redeem the code.
        const { count: consumed } = await verificationToken.deleteMany({
          where: { identifier, token: scopedToken },
        });
        return 1 === consumed ? match : null;
      }

      await verificationToken.deleteMany({
        where: { identifier, failedAttempts: { gte: VERIFICATION_CODE_MAX_FAILED_ATTEMPTS } },
      });
      return null;
    },
  };
};
