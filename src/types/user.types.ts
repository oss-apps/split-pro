import type { User } from '@prisma/client';

/** A `User` row as returned to other users: bank integration credentials are omitted. */
export type PublicUser = Omit<User, 'obapiProviderId' | 'bankingId'>;
