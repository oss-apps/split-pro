import { Prisma, type PrismaClient } from '@prisma/client';

/** Minimum time between two sign-in code e-mails to the same address. */
export const VERIFICATION_REQUEST_COOLDOWN_SECONDS = 60;
/** Length of the fixed window in which at most {@link VERIFICATION_REQUESTS_PER_WINDOW} codes are sent. */
export const VERIFICATION_REQUEST_WINDOW_SECONDS = 60 * 60;
export const VERIFICATION_REQUESTS_PER_WINDOW = 5;
/** Length of the fixed window in which at most {@link VERIFICATION_REQUESTS_PER_DAY} codes are sent. */
export const VERIFICATION_REQUEST_DAY_SECONDS = 24 * 60 * 60;
export const VERIFICATION_REQUESTS_PER_DAY = 10;

const COOLDOWN = Prisma.raw(`interval '${VERIFICATION_REQUEST_COOLDOWN_SECONDS} seconds'`);
const WINDOW = Prisma.raw(`interval '${VERIFICATION_REQUEST_WINDOW_SECONDS} seconds'`);
const DAY = Prisma.raw(`interval '${VERIFICATION_REQUEST_DAY_SECONDS} seconds'`);

/**
 * Records a sign-in code request for `identifier` and returns whether it may be sent.
 *
 * Limits per address: one code every 60 seconds, 5 per hour and 10 per day (fixed windows that
 * start with the first request after the previous window ended). With 5 guesses per code
 * (`VERIFICATION_CODE_MAX_FAILED_ATTEMPTS`) an attacker gets at most 50 guesses per address
 * per day, about 18,000 a year, or under 2% of the 10^6 codes; the owner would also receive every
 * one of those e-mails.
 *
 * A single `INSERT … ON CONFLICT DO UPDATE … WHERE` statement checks and counts atomically, so
 * concurrent requests cannot exceed the limit. Refused requests change nothing, so hammering an
 * address does not extend its owner's wait.
 */
export const reserveVerificationRequest = async (
  client: Pick<PrismaClient, '$queryRaw'>,
  identifier: string,
): Promise<boolean> => {
  const rows = await client.$queryRaw<{ identifier: string }[]>`
    INSERT INTO "VerificationRequestLimit" AS l
      ("identifier", "windowStart", "requestCount", "dayStart", "dayCount", "lastRequestAt")
    VALUES (${identifier}, now(), 1, now(), 1, now())
    ON CONFLICT ("identifier") DO UPDATE SET
      "windowStart" = CASE WHEN l."windowStart" <= now() - ${WINDOW}
        THEN now() ELSE l."windowStart" END,
      "requestCount" = CASE WHEN l."windowStart" <= now() - ${WINDOW}
        THEN 1 ELSE l."requestCount" + 1 END,
      "dayStart" = CASE WHEN l."dayStart" <= now() - ${DAY}
        THEN now() ELSE l."dayStart" END,
      "dayCount" = CASE WHEN l."dayStart" <= now() - ${DAY}
        THEN 1 ELSE l."dayCount" + 1 END,
      "lastRequestAt" = now()
    WHERE l."lastRequestAt" <= now() - ${COOLDOWN}
      AND (
        l."windowStart" <= now() - ${WINDOW}
        OR l."requestCount" < ${VERIFICATION_REQUESTS_PER_WINDOW}
      )
      AND (
        l."dayStart" <= now() - ${DAY}
        OR l."dayCount" < ${VERIFICATION_REQUESTS_PER_DAY}
      )
    RETURNING "identifier"`;

  return 0 < rows.length;
};
