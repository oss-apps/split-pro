import { PrismaAdapter } from '@next-auth/prisma-adapter';
import { PrismaClient } from '@prisma/client';
import { type Adapter } from 'next-auth/adapters';

import { VERIFICATION_CODE_MAX_FAILED_ATTEMPTS } from '~/lib/verificationCode';
import { createDatabaseAdapter } from '~/server/databaseAdapter';
import {
  VERIFICATION_REQUESTS_PER_DAY,
  VERIFICATION_REQUESTS_PER_WINDOW,
  VERIFICATION_REQUEST_COOLDOWN_SECONDS,
  VERIFICATION_REQUEST_DAY_SECONDS,
  VERIFICATION_REQUEST_WINDOW_SECONDS,
  reserveVerificationRequest,
} from '~/server/verificationRequestLimit';
import { scopeVerificationToken, withVerificationTokenLimits } from '~/server/verificationTokens';
import { getTestDatabaseUrl } from '~/tests/helpers/testDatabase';

import { db } from './database';

const EMAIL = 'victim@example.com';
// What NextAuth passes to the adapter: sha256(code + secret).
const CODE = 'a'.repeat(64);
const WRONG = (index: number) => index.toString(16).padStart(64, 'f');

const adapterFor = (client: PrismaClient) =>
  withVerificationTokenLimits(PrismaAdapter(client), client);

const issue = async (adapter: Adapter, identifier = EMAIL, token = CODE, expiresInMs = 600_000) =>
  adapter.createVerificationToken!({
    identifier,
    token,
    expires: new Date(Date.now() + expiresInMs),
  });

const redeem = async (adapter: Adapter, token = CODE, identifier = EMAIL) =>
  adapter.useVerificationToken!({ identifier, token });

describe('sign-in verification codes', () => {
  const adapter = adapterFor(db);

  it('stores the identifier-scoped hash and redeems it exactly once', async () => {
    await issue(adapter);

    expect(await db.verificationToken.findMany()).toEqual([
      expect.objectContaining({
        identifier: EMAIL,
        token: scopeVerificationToken(EMAIL, CODE),
        failedAttempts: 0,
      }),
    ]);
    await expect(redeem(adapter)).resolves.toEqual({
      identifier: EMAIL,
      token: scopeVerificationToken(EMAIL, CODE),
      expires: expect.any(Date),
    });
    await expect(redeem(adapter)).resolves.toBeNull();
  });

  it('lets two addresses hold the same code independently', async () => {
    await issue(adapter, 'a@example.com');
    await issue(adapter, 'b@example.com');

    await expect(redeem(adapter, CODE, 'a@example.com')).resolves.not.toBeNull();
    await expect(redeem(adapter, CODE, 'b@example.com')).resolves.not.toBeNull();
  });

  it('only accepts a code for the address it was issued to', async () => {
    await issue(adapter, 'a@example.com');

    await expect(redeem(adapter, CODE, 'b@example.com')).resolves.toBeNull();
    await expect(redeem(adapter, CODE, 'a@example.com')).resolves.not.toBeNull();
  });

  it('rejects a missing identifier without touching other rows', async () => {
    await issue(adapter);

    await expect(
      adapter.useVerificationToken!({ identifier: undefined as unknown as string, token: CODE }),
    ).resolves.toBeNull();
    expect(await db.verificationToken.count()).toBe(1);
  });

  it('returns expired codes for NextAuth to reject and removes them', async () => {
    await issue(adapter, EMAIL, CODE, -1_000);

    const used = await redeem(adapter);
    expect(used?.expires.valueOf()).toBeLessThan(Date.now());
    expect(await db.verificationToken.count()).toBe(0);
  });

  describe('one active code per address', () => {
    it('invalidates earlier codes when a new one is issued', async () => {
      await issue(adapter, EMAIL, WRONG(1));
      await issue(adapter, EMAIL, CODE);

      expect(await db.verificationToken.count({ where: { identifier: EMAIL } })).toBe(1);
      await expect(redeem(adapter, WRONG(1))).resolves.toBeNull();
      await expect(redeem(adapter, CODE)).resolves.not.toBeNull();
    });

    it('survives drawing the very same code twice', async () => {
      await issue(adapter);
      await expect(issue(adapter)).resolves.toBeDefined();

      expect(await db.verificationToken.count()).toBe(1);
    });

    it('does not touch other addresses', async () => {
      await issue(adapter, 'other@example.com');
      await issue(adapter);
      await issue(adapter, EMAIL, WRONG(1));

      await expect(redeem(adapter, CODE, 'other@example.com')).resolves.not.toBeNull();
    });

    it('starts a new code with a fresh attempt budget', async () => {
      await issue(adapter, EMAIL, WRONG(99));
      await redeem(adapter, WRONG(1));
      await issue(adapter);

      expect(await db.verificationToken.findFirst()).toMatchObject({ failedAttempts: 0 });
    });
  });

  describe('failed guesses', () => {
    const guessWrong = async (times: number) => {
      for (let index = 0; index < times; index += 1) {
        // oxlint-disable-next-line no-await-in-loop -- guesses are deliberately sequential
        await expect(redeem(adapter, WRONG(index))).resolves.toBeNull();
      }
    };

    it('still accepts the right code after fewer than the maximum wrong guesses', async () => {
      await issue(adapter);
      await guessWrong(VERIFICATION_CODE_MAX_FAILED_ATTEMPTS - 1);

      await expect(redeem(adapter)).resolves.not.toBeNull();
    });

    it('counts every wrong guess on the stored code', async () => {
      await issue(adapter);
      await guessWrong(3);

      expect(await db.verificationToken.findFirst()).toMatchObject({ failedAttempts: 3 });
    });

    it('deletes the code after the maximum wrong guesses and then rejects the right code', async () => {
      await issue(adapter);
      await guessWrong(VERIFICATION_CODE_MAX_FAILED_ATTEMPTS);

      expect(await db.verificationToken.count()).toBe(0);
      await expect(redeem(adapter)).resolves.toBeNull();
    });

    it('rejects the right code if a lock-out row was left behind', async () => {
      await issue(adapter);
      await db.verificationToken.updateMany({
        data: { failedAttempts: VERIFICATION_CODE_MAX_FAILED_ATTEMPTS },
      });

      await expect(redeem(adapter)).resolves.toBeNull();
      expect(await db.verificationToken.count()).toBe(0);
    });

    it('does not count guesses for one address against another', async () => {
      await issue(adapter, 'other@example.com');
      await issue(adapter);
      await guessWrong(VERIFICATION_CODE_MAX_FAILED_ATTEMPTS);

      await expect(redeem(adapter, CODE, 'other@example.com')).resolves.not.toBeNull();
    });

    describe('in parallel', () => {
      // The suite's shared client is limited to one connection, which would serialise the requests.
      const url = new URL(getTestDatabaseUrl());
      url.searchParams.set('connection_limit', '20');
      const parallelDb = new PrismaClient({ adapter: createDatabaseAdapter(url.toString()) });
      const parallelAdapter = adapterFor(parallelDb);

      afterAll(() => parallelDb.$disconnect());

      it('never compares more concurrent guesses than the attempt budget', async () => {
        // Count how many guesses get as far as being compared with the stored code.
        let compared = 0;
        const countingClient = {
          $transaction: parallelDb.$transaction.bind(parallelDb),
          verificationToken: {
            create: parallelDb.verificationToken.create.bind(parallelDb.verificationToken),
            deleteMany: parallelDb.verificationToken.deleteMany.bind(parallelDb.verificationToken),
            updateMany: parallelDb.verificationToken.updateMany.bind(parallelDb.verificationToken),
            findUnique: (args: Parameters<typeof parallelDb.verificationToken.findUnique>[0]) => {
              compared += 1;
              return parallelDb.verificationToken.findUnique(args);
            },
          },
        } as unknown as PrismaClient;
        const countingAdapter = adapterFor(countingClient);
        await issue(adapter);

        const results = await Promise.all(
          Array.from({ length: 40 }, (_, index) => redeem(countingAdapter, WRONG(index))),
        );

        expect(results.every((result) => null === result)).toBe(true);
        expect(compared).toBe(VERIFICATION_CODE_MAX_FAILED_ATTEMPTS);
        expect(await db.verificationToken.count()).toBe(0);
        await expect(redeem(adapter)).resolves.toBeNull();
      });

      it('lets exactly one of many concurrent right guesses through', async () => {
        await issue(adapter);

        const results = await Promise.all(
          Array.from({ length: VERIFICATION_CODE_MAX_FAILED_ATTEMPTS }, () =>
            redeem(parallelAdapter),
          ),
        );

        expect(results.filter(Boolean)).toHaveLength(1);
      });

      it('counts concurrent wrong guesses exactly', async () => {
        await issue(adapter);

        await Promise.all(
          Array.from({ length: VERIFICATION_CODE_MAX_FAILED_ATTEMPTS - 1 }, (_, index) =>
            redeem(parallelAdapter, WRONG(index)),
          ),
        );

        expect(await db.verificationToken.findFirst()).toMatchObject({
          failedAttempts: VERIFICATION_CODE_MAX_FAILED_ATTEMPTS - 1,
        });
        await expect(redeem(adapter)).resolves.not.toBeNull();
      });
    });
  });
});

describe('sign-in code request limit', () => {
  const reserve = (identifier = EMAIL) => reserveVerificationRequest(db, identifier);

  const shiftLimitRow = (seconds: { lastRequest?: number; window?: number; day?: number }) =>
    db.$executeRaw`
      UPDATE "VerificationRequestLimit" SET
        "lastRequestAt" = "lastRequestAt" - make_interval(secs => ${seconds.lastRequest ?? 0}::int),
        "windowStart" = "windowStart" - make_interval(secs => ${seconds.window ?? 0}::int),
        "dayStart" = "dayStart" - make_interval(secs => ${seconds.day ?? 0}::int)
      WHERE "identifier" = ${EMAIL}`;

  const limitRow = () => db.verificationRequestLimit.findUnique({ where: { identifier: EMAIL } });

  /** One allowed request per simulated hour, so only the daily cap can refuse it. */
  const requestOncePerHour = async (times: number) => {
    for (let index = 0; index < times; index += 1) {
      // oxlint-disable-next-line no-await-in-loop -- requests are deliberately sequential
      await expect(reserve()).resolves.toBe(true);
      // oxlint-disable-next-line no-await-in-loop
      await shiftLimitRow({
        lastRequest: VERIFICATION_REQUEST_WINDOW_SECONDS,
        window: VERIFICATION_REQUEST_WINDOW_SECONDS,
      });
    }
  };

  const passCooldown = () => shiftLimitRow({ lastRequest: VERIFICATION_REQUEST_COOLDOWN_SECONDS });

  it('allows the first request', async () => {
    await expect(reserve()).resolves.toBe(true);
    expect(
      await db.verificationRequestLimit.findUnique({ where: { identifier: EMAIL } }),
    ).toMatchObject({ requestCount: 1 });
  });

  it('refuses a second request within the cooldown', async () => {
    await reserve();

    await expect(reserve()).resolves.toBe(false);
    expect(
      await db.verificationRequestLimit.findUnique({ where: { identifier: EMAIL } }),
    ).toMatchObject({ requestCount: 1 });
  });

  it('allows another request once the cooldown has passed', async () => {
    await reserve();
    await passCooldown();

    await expect(reserve()).resolves.toBe(true);
  });

  it('refuses requests beyond the per-window limit, even after the cooldown', async () => {
    for (let index = 0; index < VERIFICATION_REQUESTS_PER_WINDOW; index += 1) {
      // oxlint-disable-next-line no-await-in-loop -- requests are deliberately sequential
      await expect(reserve()).resolves.toBe(true);
      // oxlint-disable-next-line no-await-in-loop
      await passCooldown();
    }

    await expect(reserve()).resolves.toBe(false);
  });

  it('starts a new window once the old one has passed', async () => {
    await db.verificationRequestLimit.create({
      data: {
        identifier: EMAIL,
        windowStart: new Date(),
        requestCount: VERIFICATION_REQUESTS_PER_WINDOW,
        dayStart: new Date(),
        dayCount: VERIFICATION_REQUESTS_PER_WINDOW,
        lastRequestAt: new Date(),
      },
    });
    await shiftLimitRow({
      lastRequest: VERIFICATION_REQUEST_COOLDOWN_SECONDS,
      window: VERIFICATION_REQUEST_WINDOW_SECONDS,
    });

    await expect(reserve()).resolves.toBe(true);
    expect(
      await db.verificationRequestLimit.findUnique({ where: { identifier: EMAIL } }),
    ).toMatchObject({ requestCount: 1, dayCount: VERIFICATION_REQUESTS_PER_WINDOW + 1 });
  });

  it('refuses requests beyond the daily cap, even after the hourly window has reset', async () => {
    await requestOncePerHour(VERIFICATION_REQUESTS_PER_DAY);

    await expect(reserve()).resolves.toBe(false);
    expect(await limitRow()).toMatchObject({ dayCount: VERIFICATION_REQUESTS_PER_DAY });
  });

  it('does not change anything when a request is refused by the daily cap', async () => {
    await requestOncePerHour(VERIFICATION_REQUESTS_PER_DAY);
    const before = await limitRow();

    await expect(reserve()).resolves.toBe(false);
    expect(await limitRow()).toEqual(before);
  });

  it('starts a new day once the old one has passed', async () => {
    await requestOncePerHour(VERIFICATION_REQUESTS_PER_DAY);
    await shiftLimitRow({ day: VERIFICATION_REQUEST_DAY_SECONDS });

    await expect(reserve()).resolves.toBe(true);
    expect(await limitRow()).toMatchObject({ requestCount: 1, dayCount: 1 });
  });

  it('keeps addresses independent', async () => {
    await reserve('other@example.com');

    await expect(reserve()).resolves.toBe(true);
  });

  it('lets only one of many concurrent requests through', async () => {
    const url = new URL(getTestDatabaseUrl());
    url.searchParams.set('connection_limit', '20');
    const parallelDb = new PrismaClient({ adapter: createDatabaseAdapter(url.toString()) });
    try {
      const results = await Promise.all(
        Array.from({ length: 20 }, () => reserveVerificationRequest(parallelDb, EMAIL)),
      );

      expect(results.filter(Boolean)).toHaveLength(1);
    } finally {
      await parallelDb.$disconnect();
    }
  });
});
