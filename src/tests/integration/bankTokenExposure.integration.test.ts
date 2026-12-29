import { appRouter } from '~/server/api/root';
import { bankTransactionService } from '~/server/api/services/bankTransactions/bankTransactionService';
import { createInnerTRPCContext } from '~/server/api/trpc';
import { whichBankConnectionConfigured } from '~/server/bankTransactionHelper';

import { db } from './database';
import { expenseInput, testGroup, testUser } from './factories';
import { callerFor, sessionFor } from './trpc';

// No provider is configured in tests; individual cases opt into one.
jest.mock('~/server/bankTransactionHelper', () => ({
  isBankConnectionConfigured: () => false,
  whichBankConnectionConfigured: jest.fn(() => null),
}));

const PROVIDER_TOKEN = 'access-sandbox-victim-token';
const BANKING_ID = 'VICTIM_BANK_ID';

const serialize = (value: unknown) =>
  JSON.stringify(value, (_key, v: unknown) => ('bigint' === typeof v ? v.toString() : v));

const expectNoBankFields = (value: unknown) => {
  const json = serialize(value);
  expect(json).not.toContain(PROVIDER_TOKEN);
  expect(json).not.toContain(BANKING_ID);
  expect(json).not.toContain('obapiProviderId');
  expect(json).not.toContain('bankingId');
};

describe('bank credentials of other users', () => {
  const linkBank = (userId: number) =>
    db.user.update({
      where: { id: userId },
      data: { obapiProviderId: PROVIDER_TOKEN, bankingId: BANKING_ID },
    });

  it('are not returned by inviteFriend for an unrelated e-mail address', async () => {
    const attacker = await testUser('Attacker');
    const victim = await testUser('Victim');
    await db.user.update({ where: { id: victim.id }, data: { email: 'victim@example.test' } });
    await linkBank(victim.id);

    const invited = await callerFor(attacker.id).user.inviteFriend({
      email: 'victim@example.test',
    });

    expect(invited.id).toBe(victim.id);
    expectNoBankFields(invited);
  });

  it('are not returned by friend, group or expense procedures', async () => {
    const attacker = await testUser('Attacker');
    const victim = await testUser('Victim');
    await linkBank(victim.id);
    const group = await testGroup(attacker.id, [victim.id]);
    const caller = callerFor(attacker.id);
    const [expense] = await caller.expense.addOrEditExpense(
      expenseInput(victim.id, attacker.id, { groupId: group.id }),
    );
    expect(expense).toBeDefined();

    expectNoBankFields(await caller.user.getFriends());
    expectNoBankFields(await caller.user.getFriend({ friendId: victim.id }));
    expectNoBankFields(await caller.group.getAllGroups());
    expectNoBankFields(await caller.group.getGroupDetails({ groupId: group.id }));
    expectNoBankFields(await caller.expense.getExpenseDetails({ expenseId: expense!.id }));
    expectNoBankFields(
      await caller.expense.getExpensesWithFriend({ friendId: victim.id, limit: 10 }),
    );
    expectNoBankFields(await caller.expense.getGroupExpenses({ groupId: group.id, limit: 10 }));
  });

  it('are not returned by getBalances', async () => {
    const attacker = await testUser('Attacker');
    const victim = await testUser('Victim');
    await linkBank(victim.id);
    const caller = callerFor(attacker.id);
    await caller.expense.addOrEditExpense(expenseInput(victim.id, attacker.id));

    const { balances } = await caller.expense.getBalances();

    expect(balances.map(({ friend }) => friend.id)).toEqual([victim.id]);
    expectNoBankFields(balances);
  });

  it('exchangePublicToken stores the access token without returning it', async () => {
    const user = await testUser('Owner');
    jest.mocked(whichBankConnectionConfigured).mockReturnValueOnce('PLAID');
    const getProvider = jest.spyOn(bankTransactionService, 'getProvider').mockReturnValue({
      exchangePublicToken: () =>
        Promise.resolve({ accessToken: PROVIDER_TOKEN, itemId: 'item-sandbox' }),
    } as unknown as ReturnType<typeof bankTransactionService.getProvider>);

    const result = await callerFor(user.id).bankTransactions.exchangePublicToken('public-sandbox');

    expect(result).toBeUndefined();
    const stored = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.obapiProviderId).toBe(PROVIDER_TOKEN);

    getProvider.mockRestore();
  });

  it('cannot be planted on the caller account through updateUserDetail', async () => {
    const attacker = await testUser('Attacker');

    await callerFor(attacker.id).user.updateUserDetail({
      // @ts-expect-error obapiProviderId is no longer accepted from clients
      obapiProviderId: PROVIDER_TOKEN,
    });

    const stored = await db.user.findUniqueOrThrow({ where: { id: attacker.id } });
    expect(stored.obapiProviderId).toBeNull();
  });

  it('getTransactions uses only the caller session token, never a client-supplied one', async () => {
    const getTransactions = jest
      .spyOn(bankTransactionService, 'getTransactions')
      .mockResolvedValue(undefined);
    const attacker = await testUser('Attacker');

    await callerFor(attacker.id).bankTransactions.getTransactions(
      // @ts-expect-error getTransactions no longer takes an input
      PROVIDER_TOKEN,
    );
    expect(getTransactions).not.toHaveBeenCalled();

    const session = sessionFor(attacker.id);
    session.user.obapiProviderId = 'access-sandbox-attacker-own-token';
    const caller = appRouter.createCaller(createInnerTRPCContext({ session, db }));
    // @ts-expect-error getTransactions no longer takes an input
    await caller.bankTransactions.getTransactions(PROVIDER_TOKEN);
    expect(getTransactions).toHaveBeenCalledWith(attacker.id, 'access-sandbox-attacker-own-token');

    getTransactions.mockRestore();
  });
});
