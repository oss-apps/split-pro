import type { Prisma } from '@prisma/client';

/**
 * Bank integration credentials stored on `User`. `obapiProviderId` holds the
 * Plaid access token or GoCardless requisition ID and must never leave the
 * server for anyone but its owner's own server-side use. Omit these whenever a
 * query returns a `User` row (or relation) that the caller may not own.
 */
export const PRIVATE_USER_FIELDS_OMIT = {
  obapiProviderId: true,
  bankingId: true,
} as const satisfies Prisma.UserOmit;
