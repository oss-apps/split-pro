jest.mock('~/server/db', () => ({ db: {} }));
jest.mock('~/server/api/services/notificationService', () => ({
  sendPushNotificationToUsers: jest.fn().mockResolvedValue({ sentCount: 1 }),
  sendGroupSimplifyDebtsToggleNotification: jest.fn().mockResolvedValue(undefined),
}));

import {
  GroupSettlementStatus,
  PendingSettlementStatus,
  type PrismaClient,
  SplitType,
} from '@prisma/client';
import { type Session } from 'next-auth';

import { appRouter } from '~/server/api/root';
import {
  type BalanceViewRow,
  areAllNetBalancesZero,
  buildNativeSettlementExpenseData,
  computeHubAndSpokeTransfers,
  computeNetBalancesFromBalanceView,
  computeNetBalancesFromExpenses,
  summarizeHubAndSpokeTransfers,
} from '~/server/api/services/hostelSettlementService';
import { sendPushNotificationToUsers } from '~/server/api/services/notificationService';
import { createInnerTRPCContext } from '~/server/api/trpc';

const makeSession = (userId: number): Session => ({
  user: {
    id: userId,
    name: `User ${userId}`,
    email: `user${userId}@hostel.test`,
    currency: 'PKR',
    preferredLanguage: 'en',
    hiddenFriendIds: [],
  },
  expires: '2099-01-01T00:00:00.000Z',
});

interface SimulatedExpense {
  id: string;
  groupId: number;
  paidBy: number;
  addedBy: number;
  name: string;
  category: string;
  amount: bigint;
  splitType: SplitType;
  currency: string;
  fileKey: string | null;
  deletedAt: Date | null;
  expenseParticipants: { userId: number; amount: bigint }[];
}

interface SimulatedPending {
  id: string;
  groupId: number;
  payerId: number;
  payeeId: number;
  amount: bigint;
  currency: string;
  status: PendingSettlementStatus;
  proofFileKey: string | null;
  rejectionNote: string | null;
  payeeConfirmedAt: Date | null;
  treasurerConfirmedAt: Date | null;
  expenseId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface SimulatedGroup {
  id: number;
  name: string;
  userId: number;
  treasurerId: number | null;
  payToUserId: number | null;
  settlementStatus: GroupSettlementStatus;
  accentColor: string;
  archivedAt: Date | null;
  memberIds: number[];
}

/**
 * Mirrors PostgreSQL `prisma/views/public/BalanceView.sql` exactly in BigInt
 * so tests can prove that confirmed settlements zero out BalanceView net balances.
 */
const simulateBalanceView = (
  expenses: readonly SimulatedExpense[],
  groupId: number,
): BalanceViewRow[] => {
  const pairTotals = new Map<string, { a: number; b: number; currency: string; net: bigint }>();

  expenses
    .filter((expense) => expense.groupId === groupId && null === expense.deletedAt)
    .forEach((expense) => {
      expense.expenseParticipants
        .filter((ep) => ep.userId !== expense.paidBy)
        .forEach((ep) => {
          const a = ep.userId < expense.paidBy ? ep.userId : expense.paidBy;
          const b = ep.userId < expense.paidBy ? expense.paidBy : ep.userId;
          const sign = ep.userId < expense.paidBy ? 1n : -1n;
          const key = `${a}:${b}:${expense.currency}`;
          const existing = pairTotals.get(key) ?? { a, b, currency: expense.currency, net: 0n };
          existing.net += ep.amount * sign;
          pairTotals.set(key, existing);
        });
    });

  return [...pairTotals.values()].flatMap(({ a, b, currency, net }) => [
    { userId: a, currency, amount: net },
    { userId: b, currency, amount: -net },
  ]);
};

const createMockHostelDb = (initial: {
  groups: SimulatedGroup[];
  expenses?: SimulatedExpense[];
  pendings?: SimulatedPending[];
}) => {
  const groups = new Map(initial.groups.map((g) => [g.id, { ...g }]));
  const expenses: SimulatedExpense[] = [...(initial.expenses ?? [])];
  const pendings = new Map((initial.pendings ?? []).map((p) => [p.id, { ...p }]));
  let nextPendingSeq = 1;
  let nextExpenseSeq = 1;

  const userProfile = (id: number) => ({
    id,
    name: `User ${id}`,
    email: `user${id}@hostel.test`,
    image: null,
    bankName: `Bank ${id}`,
    accountTitle: `Title ${id}`,
    accountNumber: `ACC-${id}`,
  });

  const enrichPending = (p: SimulatedPending) => {
    const group = groups.get(p.groupId)!;
    return {
      ...p,
      group: {
        id: group.id,
        name: group.name,
        userId: group.userId,
        treasurerId: group.treasurerId,
        payToUserId: group.payToUserId,
        settlementStatus: group.settlementStatus,
        accentColor: group.accentColor,
        archivedAt: group.archivedAt,
      },
      payer: userProfile(p.payerId),
      payee: userProfile(p.payeeId),
    };
  };

  const tx = {
    user: {
      findUnique: jest.fn(({ where }: { where: { id: number } }) =>
        Promise.resolve({ id: where.id, deletedAt: null }),
      ),
    },
    group: {
      findUnique: jest.fn(({ where }: { where: { id: number } }) => {
        const group = groups.get(where.id);
        if (!group) {
          return Promise.resolve(null);
        }
        return Promise.resolve({
          ...group,
          payToUser: null !== group.payToUserId ? userProfile(group.payToUserId) : null,
          groupUsers: group.memberIds.map((userId) => ({
            groupId: group.id,
            userId,
            user: userProfile(userId),
          })),
        });
      }),
      update: jest.fn(
        ({ where, data }: { where: { id: number }; data: Partial<SimulatedGroup> }) => {
          const group = groups.get(where.id)!;
          Object.assign(group, data);
          return Promise.resolve({ ...group });
        },
      ),
    },
    groupUser: {
      findFirst: jest.fn(({ where }: { where: { groupId: number; userId: number } }) => {
        const group = groups.get(where.groupId);
        return Promise.resolve(
          group?.memberIds.includes(where.userId)
            ? { groupId: where.groupId, userId: where.userId }
            : null,
        );
      }),
      findUnique: jest.fn(
        ({ where }: { where: { groupId_userId: { groupId: number; userId: number } } }) => {
          const { groupId, userId } = where.groupId_userId;
          const group = groups.get(groupId);
          return Promise.resolve(group?.memberIds.includes(userId) ? { groupId, userId } : null);
        },
      ),
    },
    balanceView: {
      findMany: jest.fn(({ where }: { where: { groupId: number } }) =>
        Promise.resolve(simulateBalanceView(expenses, where.groupId)),
      ),
    },
    expense: {
      count: jest.fn(
        ({ where }: { where: { groupId: number; deletedAt?: null; splitType?: SplitType } }) => {
          const matching = expenses.filter(
            (e) =>
              e.groupId === where.groupId &&
              (undefined === where.deletedAt || e.deletedAt === where.deletedAt) &&
              (undefined === where.splitType || e.splitType === where.splitType),
          );
          return Promise.resolve(matching.length);
        },
      ),
      create: jest.fn(
        ({
          data,
        }: {
          data: {
            groupId: number;
            paidBy: number;
            addedBy: number;
            name: string;
            category: string;
            amount: bigint;
            splitType: SplitType;
            currency: string;
            fileKey: string | null;
            expenseParticipants: { create: { userId: number; amount: bigint }[] };
          };
        }) => {
          const created: SimulatedExpense = {
            id: `settlement-exp-${nextExpenseSeq++}`,
            groupId: data.groupId,
            paidBy: data.paidBy,
            addedBy: data.addedBy,
            name: data.name,
            category: data.category,
            amount: data.amount,
            splitType: data.splitType,
            currency: data.currency,
            fileKey: data.fileKey,
            deletedAt: null,
            expenseParticipants: data.expenseParticipants.create,
          };
          expenses.push(created);
          return Promise.resolve(created);
        },
      ),
    },
    pendingSettlement: {
      count: jest.fn(
        ({ where }: { where: { groupId: number; status?: { in: PendingSettlementStatus[] } } }) => {
          const matching = [...pendings.values()].filter(
            (p) =>
              p.groupId === where.groupId &&
              (!where.status?.in || where.status.in.includes(p.status)),
          );
          return Promise.resolve(matching.length);
        },
      ),
      findMany: jest.fn(
        ({
          where,
        }: {
          where?: {
            groupId?: number;
            status?: { in: PendingSettlementStatus[] };
            OR?: (
              | { payerId: number }
              | { payeeId: number }
              | { group: { treasurerId: number } }
              | { group: { treasurerId: null; userId: number } }
            )[];
          };
        } = {}) => {
          const matching = [...pendings.values()].filter((p) => {
            if (undefined !== where?.groupId && p.groupId !== where.groupId) {
              return false;
            }
            if (where?.status?.in && !where.status.in.includes(p.status)) {
              return false;
            }
            if (where?.OR) {
              const group = groups.get(p.groupId)!;
              return where.OR.some((clause) => {
                if ('payerId' in clause) {
                  return p.payerId === clause.payerId;
                }
                if ('payeeId' in clause) {
                  return p.payeeId === clause.payeeId;
                }
                if (null === clause.group.treasurerId) {
                  return null === group.treasurerId && group.userId === clause.group.userId;
                }
                return group.treasurerId === clause.group.treasurerId;
              });
            }
            return true;
          });
          return Promise.resolve(matching.map(enrichPending));
        },
      ),
      findUnique: jest.fn(({ where }: { where: { id: string } }) => {
        const p = pendings.get(where.id);
        return Promise.resolve(p ? enrichPending(p) : null);
      }),
      findUniqueOrThrow: jest.fn(({ where }: { where: { id: string } }) => {
        const p = pendings.get(where.id);
        if (!p) {
          return Promise.reject(new Error('Not found'));
        }
        return Promise.resolve(enrichPending(p));
      }),
      create: jest.fn(
        ({
          data,
        }: {
          data: {
            groupId: number;
            payerId: number;
            payeeId: number;
            amount: bigint;
            currency: string;
            status: PendingSettlementStatus;
            proofFileKey: string | null;
          };
        }) => {
          const now = new Date('2026-12-23T11:00:00Z');
          const created: SimulatedPending = {
            id: `ps-${nextPendingSeq++}`,
            groupId: data.groupId,
            payerId: data.payerId,
            payeeId: data.payeeId,
            amount: data.amount,
            currency: data.currency,
            status: data.status,
            proofFileKey: data.proofFileKey,
            rejectionNote: null,
            payeeConfirmedAt: null,
            treasurerConfirmedAt: null,
            expenseId: null,
            createdAt: now,
            updatedAt: now,
          };
          pendings.set(created.id, created);
          return Promise.resolve({ ...created });
        },
      ),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: { id: string; status?: PendingSettlementStatus; expenseId?: null };
          data: Partial<SimulatedPending>;
        }) => {
          const p = pendings.get(where.id);
          if (!p) {
            return Promise.resolve({ count: 0 });
          }
          if (undefined !== where.status && p.status !== where.status) {
            return Promise.resolve({ count: 0 });
          }
          if (null === where.expenseId && null !== p.expenseId) {
            return Promise.resolve({ count: 0 });
          }
          Object.assign(p, data);
          return Promise.resolve({ count: 1 });
        },
      ),
      update: jest.fn(
        ({ where, data }: { where: { id: string }; data: Partial<SimulatedPending> }) => {
          const p = pendings.get(where.id)!;
          Object.assign(p, data);
          return Promise.resolve({ ...p });
        },
      ),
    },
  };

  const mockDb = {
    ...tx,
    $transaction: jest.fn(<T>(callback: (client: typeof tx) => Promise<T>) => callback(tx)),
  };

  return {
    mockDb: mockDb as unknown as PrismaClient & typeof mockDb,
    groups,
    expenses,
    pendings,
  };
};

describe('hostelSettlementService (pure BigInt hub-and-spoke math)', () => {
  it('computes mixed-buyer transfers with minor-buyer netting and zeroes all net balances after native SETTLEMENT expenses', () => {
    // 4 hostel members:
    // U1 (Pay-To) buys 4000n equally for [1,2,3,4] -> shares 1000 each
    // U2 (minor buyer) buys 800n equally for [1,2,3,4] -> shares 200 each (net = -1000 + 600 = -400n)
    // U3 (major external buyer) buys 6000n equally for [1,2,3,4] -> shares 1500 each (net = -1000 - 200 + 4500 = +3300n)
    // U4 (non-buyer): net = -1000 - 200 - 1500 = -2700n
    // U1 (Pay-To): net = +3000 - 200 - 1500 = +1300n? Wait: +3000 - 200 - 1500 = +1300n;
    // Actually: check sum of nets: U1(+1300) + U2(-1900) + U3(+3300) + U4(-2700) = 0n!
    // Wait: U2 = -1000 + 600 - 1500 = -1900n!
    const baseExpenses: SimulatedExpense[] = [
      {
        id: 'e1',
        groupId: 1,
        paidBy: 1,
        addedBy: 1,
        name: 'Groceries',
        category: 'food',
        amount: 4000n,
        splitType: SplitType.EQUAL,
        currency: 'PKR',
        fileKey: null,
        deletedAt: null,
        expenseParticipants: [
          { userId: 1, amount: 3000n },
          { userId: 2, amount: -1000n },
          { userId: 3, amount: -1000n },
          { userId: 4, amount: -1000n },
        ],
      },
      {
        id: 'e2',
        groupId: 1,
        paidBy: 2,
        addedBy: 1,
        name: 'Milk & Tea',
        category: 'food',
        amount: 800n,
        splitType: SplitType.EQUAL,
        currency: 'PKR',
        fileKey: null,
        deletedAt: null,
        expenseParticipants: [
          { userId: 1, amount: -200n },
          { userId: 2, amount: 600n },
          { userId: 3, amount: -200n },
          { userId: 4, amount: -200n },
        ],
      },
      {
        id: 'e3',
        groupId: 1,
        paidBy: 3,
        addedBy: 1,
        name: 'Gas Cylinder',
        category: 'utilities',
        amount: 6000n,
        splitType: SplitType.EQUAL,
        currency: 'PKR',
        fileKey: null,
        deletedAt: null,
        expenseParticipants: [
          { userId: 1, amount: -1500n },
          { userId: 2, amount: -1500n },
          { userId: 3, amount: 4500n },
          { userId: 4, amount: -1500n },
        ],
      },
    ];

    const balanceViewRows = simulateBalanceView(baseExpenses, 1);
    const netFromView = computeNetBalancesFromBalanceView(balanceViewRows);
    const netFromExpenses = computeNetBalancesFromExpenses(baseExpenses);

    // Both calculation methods must agree identically per user.
    const byUser = (list: { userId: number; netAmount: bigint }[]) =>
      Object.fromEntries(list.map((entry) => [entry.userId, entry.netAmount]));
    expect(byUser(netFromView)).toEqual({ 1: 1300n, 2: -1900n, 3: 3300n, 4: -2700n });
    expect(byUser(netFromExpenses)).toEqual({ 1: 1300n, 2: -1900n, 3: 3300n, 4: -2700n });

    // Route all transfers through Pay-To user 1.
    const transfers = computeHubAndSpokeTransfers(netFromView, 1);
    expect(transfers).toEqual([
      {
        fromUserId: 4,
        toUserId: 1,
        currency: 'PKR',
        owedAmount: 2700n,
        pendingAmount: 0n,
        remainingAmount: 2700n,
      },
      {
        fromUserId: 2,
        toUserId: 1,
        currency: 'PKR',
        owedAmount: 1900n,
        pendingAmount: 0n,
        remainingAmount: 1900n,
      },
      {
        fromUserId: 1,
        toUserId: 3,
        currency: 'PKR',
        owedAmount: 3300n,
        pendingAmount: 0n,
        remainingAmount: 3300n,
      },
    ]);

    expect(summarizeHubAndSpokeTransfers(transfers, 1)).toEqual([
      {
        currency: 'PKR',
        totalIncomingOwed: 4600n,
        totalIncomingPending: 0n,
        totalIncomingRemaining: 4600n,
        totalPayoutOwed: 3300n,
        totalPayoutPending: 0n,
        totalPayoutRemaining: 3300n,
      },
    ]);

    // Apply every hub-and-spoke transfer as a native SplitPro SETTLEMENT expense.
    const settledExpenses: SimulatedExpense[] = [
      ...baseExpenses,
      ...transfers.map((transfer, index) => {
        const data = buildNativeSettlementExpenseData({
          groupId: 1,
          payerId: transfer.fromUserId,
          payeeId: transfer.toUserId,
          amount: transfer.owedAmount,
          currency: transfer.currency,
          addedBy: 1,
        });
        return {
          id: `s-${index}`,
          groupId: data.groupId,
          paidBy: data.paidBy,
          addedBy: data.addedBy,
          name: data.name,
          category: data.category,
          amount: data.amount,
          splitType: data.splitType,
          currency: data.currency,
          fileKey: data.fileKey,
          deletedAt: null,
          expenseParticipants: data.expenseParticipants.create,
        };
      }),
    ];

    const finalBalanceRows = simulateBalanceView(settledExpenses, 1);
    expect(areAllNetBalancesZero(finalBalanceRows)).toBe(true);
    expect(
      computeNetBalancesFromExpenses(settledExpenses).every((entry) => 0n === entry.netAmount),
    ).toBe(true);
  });

  it('subtracts only PENDING_PAYEE and PENDING_TREASURER from remainingAmount and clamps at 0n', () => {
    const netBalances = [{ userId: 2, currency: 'PKR', netAmount: -1000n }];
    const transfers = computeHubAndSpokeTransfers(netBalances, 1, [
      {
        payerId: 2,
        payeeId: 1,
        currency: 'PKR',
        amount: 400n,
        status: PendingSettlementStatus.PENDING_PAYEE,
      },
      {
        payerId: 2,
        payeeId: 1,
        currency: 'PKR',
        amount: 350n,
        status: PendingSettlementStatus.PENDING_TREASURER,
      },
      {
        payerId: 2,
        payeeId: 1,
        currency: 'PKR',
        amount: 999n,
        status: PendingSettlementStatus.REJECTED,
      },
      {
        payerId: 2,
        payeeId: 1,
        currency: 'PKR',
        amount: 999n,
        status: PendingSettlementStatus.CANCELED,
      },
      {
        payerId: 2,
        payeeId: 1,
        currency: 'PKR',
        amount: 999n,
        status: PendingSettlementStatus.CONFIRMED,
      },
    ]);

    expect(transfers).toEqual([
      {
        fromUserId: 2,
        toUserId: 1,
        currency: 'PKR',
        owedAmount: 1000n,
        pendingAmount: 750n,
        remainingAmount: 250n,
      },
    ]);
  });
});

describe('3-step PendingSettlement router & Pay-To lifecycle', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (sendPushNotificationToUsers as jest.Mock).mockResolvedValue({ sentCount: 1 });
  });

  const baseTwoBuyerExpenses = (): SimulatedExpense[] => [
    {
      id: 'exp-a',
      groupId: 10,
      paidBy: 2, // Pay-To user (not treasurer!)
      addedBy: 1,
      name: 'Mess Supplies',
      category: 'food',
      amount: 3000n,
      splitType: SplitType.EQUAL,
      currency: 'PKR',
      fileKey: null,
      deletedAt: null,
      expenseParticipants: [
        { userId: 1, amount: -1000n },
        { userId: 2, amount: 2000n },
        { userId: 3, amount: -1000n },
      ],
    },
  ];

  it('executes full 3-step workflow (initiate -> confirmReceived -> treasurerConfirm), prevents double-settlement and double-confirm, and closes group once zeroed', async () => {
    // Treasurer = 1, Pay-To = 2, Payer = 3 (and Treasurer 1 also owes 1000n to Pay-To 2)
    const { mockDb, expenses, groups } = createMockHostelDb({
      groups: [
        {
          id: 10,
          name: 'Hostel Mess Nov',
          userId: 1,
          treasurerId: 1,
          payToUserId: null,
          settlementStatus: GroupSettlementStatus.OPEN,
          accentColor: '#38bdf8',
          archivedAt: null,
          memberIds: [1, 2, 3],
        },
      ],
      expenses: baseTwoBuyerExpenses(),
    });

    const treasurerCaller = appRouter.createCaller(
      createInnerTRPCContext({ session: makeSession(1), db: mockDb }),
    );
    const payToCaller = appRouter.createCaller(
      createInnerTRPCContext({ session: makeSession(2), db: mockDb }),
    );
    const memberCaller = appRouter.createCaller(
      createInnerTRPCContext({ session: makeSession(3), db: mockDb }),
    );

    // Non-treasurer cannot set Pay-To.
    await expect(
      memberCaller.group.setPayToAndOpenSettlement({ groupId: 10, payToUserId: 2 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // Cannot initiate before SETTLING.
    await expect(
      memberCaller.settlement.initiate({
        groupId: 10,
        payeeId: 2,
        amount: 1000n,
        currency: 'PKR',
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    // Treasurer sets Pay-To = 2 and enters SETTLING.
    await treasurerCaller.group.setPayToAndOpenSettlement({ groupId: 10, payToUserId: 2 });
    expect(groups.get(10)).toMatchObject({
      payToUserId: 2,
      settlementStatus: GroupSettlementStatus.SETTLING,
    });

    // Step 1: Member 3 initiates partial settlement of 600n to Pay-To 2.
    const ps1 = await memberCaller.settlement.initiate({
      groupId: 10,
      payeeId: 2,
      amount: 600n,
      currency: 'PKR',
      proofFileKey: 'proofs/u3-1.webp',
    });
    expect(ps1.status).toBe(PendingSettlementStatus.PENDING_PAYEE);
    // Must NOT create any native Expense row yet.
    expect(expenses).toHaveLength(1);
    expect(sendPushNotificationToUsers).toHaveBeenCalledWith(
      [2],
      expect.objectContaining({ title: 'Hostel Mess Nov' }),
    );

    // Double-settlement prevention: only 400n remains for (3 -> 2), so 500n is rejected.
    await expect(
      memberCaller.settlement.initiate({
        groupId: 10,
        payeeId: 2,
        amount: 500n,
        currency: 'PKR',
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    // Wrong direction (Pay-To 2 paying Member 3 when 3 owes 2) is rejected.
    await expect(
      payToCaller.settlement.initiate({
        groupId: 10,
        payeeId: 3,
        amount: 100n,
        currency: 'PKR',
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    // Changing Pay-To is blocked while a pending settlement exists, and reopenExpenses is blocked.
    await expect(
      treasurerCaller.group.setPayToAndOpenSettlement({ groupId: 10, payToUserId: 3 }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(treasurerCaller.group.reopenExpenses({ groupId: 10 })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });

    // Wrong actor cannot confirm receipt.
    await expect(
      treasurerCaller.settlement.confirmReceived({ settlementId: ps1.id }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // Step 2: Payee 2 confirms receipt -> moves to PENDING_TREASURER (not CONFIRMED because treasurer is 1 != 2).
    const afterStep2 = await payToCaller.settlement.confirmReceived({ settlementId: ps1.id });
    expect(afterStep2.status).toBe(PendingSettlementStatus.PENDING_TREASURER);
    expect(afterStep2.payeeConfirmedAt).toBeInstanceOf(Date);
    expect(afterStep2.expenseId).toBeNull();
    expect(expenses).toHaveLength(1);
    expect(sendPushNotificationToUsers).toHaveBeenLastCalledWith(
      [1],
      expect.objectContaining({ title: 'Hostel Mess Nov' }),
    );

    // Payer cannot cancel after payee confirmed.
    await expect(memberCaller.settlement.cancel({ settlementId: ps1.id })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });

    // Non-treasurer cannot perform Step 3.
    await expect(
      payToCaller.settlement.treasurerConfirm({ settlementId: ps1.id }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // Step 3: Treasurer 1 confirms -> atomically creates native SETTLEMENT expense & links expenseId.
    const afterStep3 = await treasurerCaller.settlement.treasurerConfirm({ settlementId: ps1.id });
    expect(afterStep3.status).toBe(PendingSettlementStatus.CONFIRMED);
    expect(afterStep3.treasurerConfirmedAt).toBeInstanceOf(Date);
    expect(afterStep3.expenseId).toBeTruthy();
    expect(expenses).toHaveLength(2);
    expect(expenses[1]).toMatchObject({
      groupId: 10,
      paidBy: 3,
      addedBy: 1,
      amount: 600n,
      splitType: SplitType.SETTLEMENT,
      currency: 'PKR',
      fileKey: 'proofs/u3-1.webp',
      expenseParticipants: [
        { userId: 3, amount: 600n },
        { userId: 2, amount: -600n },
      ],
    });

    // Double-confirmation guard rejects a second call without creating another Expense.
    await expect(
      treasurerCaller.settlement.treasurerConfirm({ settlementId: ps1.id }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(expenses).toHaveLength(2);

    // Now zero active pendings exist -> treasurer can reopenExpenses, cannot change payToUserId (confirmed settlement exists),
    // CAN re-enter SETTLING with the SAME payToUserId = 2!
    await treasurerCaller.group.reopenExpenses({ groupId: 10 });
    expect(groups.get(10)?.settlementStatus).toBe(GroupSettlementStatus.OPEN);

    await expect(
      treasurerCaller.group.setPayToAndOpenSettlement({ groupId: 10, payToUserId: 3 }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    await treasurerCaller.group.setPayToAndOpenSettlement({ groupId: 10, payToUserId: 2 });
    expect(groups.get(10)?.settlementStatus).toBe(GroupSettlementStatus.SETTLING);

    // Cannot close group while balances remain non-zero.
    await expect(treasurerCaller.group.closeGroup({ groupId: 10 })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });

    // Settle remaining 400n from member 3 and 1000n from treasurer 1 to pay-to 2.
    const ps2 = await memberCaller.settlement.initiate({
      groupId: 10,
      payeeId: 2,
      amount: 400n,
      currency: 'PKR',
    });
    await payToCaller.settlement.confirmReceived({ settlementId: ps2.id });
    await treasurerCaller.settlement.treasurerConfirm({ settlementId: ps2.id });

    const ps3 = await treasurerCaller.settlement.initiate({
      groupId: 10,
      payeeId: 2,
      amount: 1000n,
      currency: 'PKR',
    });
    await payToCaller.settlement.confirmReceived({ settlementId: ps3.id });
    await treasurerCaller.settlement.treasurerConfirm({ settlementId: ps3.id });

    // All balances are now 0n and zero active pendings remain -> closeGroup succeeds!
    const closed = await treasurerCaller.group.closeGroup({ groupId: 10 });
    expect(closed.settlementStatus).toBe(GroupSettlementStatus.CLOSED);
  });

  it('auto-confirms atomically inside confirmReceived when payeeId === effectiveTreasurerId (same-person shortcut) and tolerates push errors', async () => {
    // Treasurer = 1 AND Pay-To = 1
    const { mockDb, expenses } = createMockHostelDb({
      groups: [
        {
          id: 20,
          name: 'Room 101',
          userId: 1,
          treasurerId: null, // Fallback to userId = 1
          payToUserId: 1,
          settlementStatus: GroupSettlementStatus.SETTLING,
          accentColor: '#38bdf8',
          archivedAt: null,
          memberIds: [1, 2],
        },
      ],
      expenses: [
        {
          id: 'exp-room',
          groupId: 20,
          paidBy: 1,
          addedBy: 1,
          name: 'Internet',
          category: 'utilities',
          amount: 2000n,
          splitType: SplitType.EQUAL,
          currency: 'PKR',
          fileKey: null,
          deletedAt: null,
          expenseParticipants: [
            { userId: 1, amount: 1000n },
            { userId: 2, amount: -1000n },
          ],
        },
      ],
    });

    // Simulate notification transport failure — must NEVER fail settlement writes.
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    (sendPushNotificationToUsers as jest.Mock).mockRejectedValue(new Error('VAPID offline'));

    try {
      const treasurerPayeeCaller = appRouter.createCaller(
        createInnerTRPCContext({ session: makeSession(1), db: mockDb }),
      );
      const payerCaller = appRouter.createCaller(
        createInnerTRPCContext({ session: makeSession(2), db: mockDb }),
      );

      const ps = await payerCaller.settlement.initiate({
        groupId: 20,
        payeeId: 1,
        amount: 1000n,
        currency: 'PKR',
      });

      // Same-person shortcut: confirmReceived skips PENDING_TREASURER and commits CONFIRMED + native Expense.
      const confirmed = await treasurerPayeeCaller.settlement.confirmReceived({
        settlementId: ps.id,
      });
      expect(confirmed.status).toBe(PendingSettlementStatus.CONFIRMED);
      expect(confirmed.payeeConfirmedAt).toBeInstanceOf(Date);
      expect(confirmed.treasurerConfirmedAt).toBeInstanceOf(Date);
      expect(confirmed.expenseId).toBeTruthy();
      expect(expenses).toHaveLength(2);
      expect(sendPushNotificationToUsers).toHaveBeenLastCalledWith(
        [2],
        expect.objectContaining({ title: 'Room 101' }),
      );

      // Settlement plan now shows 0 transfers and group can close cleanly.
      const plan = await payerCaller.settlement.getGroupSettlementPlan({ groupId: 20 });
      expect(plan.transfers).toEqual([]);
      expect(plan.payToUser?.bankName).toBe('Bank 1');

      const queue = await treasurerPayeeCaller.settlement.listMyQueue();
      expect(queue).toHaveLength(1);
      expect(queue[0]?.treasurerId).toBe(1);
      expect(queue[0]?.groupName).toBe('Room 101');
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('supports cancel by payer (only in PENDING_PAYEE) and reject by payee or treasurer with strict role checks', async () => {
    const { mockDb, expenses } = createMockHostelDb({
      groups: [
        {
          id: 30,
          name: 'Floor 2',
          userId: 1,
          treasurerId: 1,
          payToUserId: 2,
          settlementStatus: GroupSettlementStatus.SETTLING,
          accentColor: '#38bdf8',
          archivedAt: null,
          memberIds: [1, 2, 3],
        },
      ],
      expenses: [
        {
          id: 'exp-f2',
          groupId: 30,
          paidBy: 2,
          addedBy: 1,
          name: 'Dinner',
          category: 'food',
          amount: 3000n,
          splitType: SplitType.EQUAL,
          currency: 'PKR',
          fileKey: null,
          deletedAt: null,
          expenseParticipants: [
            { userId: 1, amount: -1000n },
            { userId: 2, amount: 2000n },
            { userId: 3, amount: -1000n },
          ],
        },
      ],
    });

    const treasurerCaller = appRouter.createCaller(
      createInnerTRPCContext({ session: makeSession(1), db: mockDb }),
    );
    const payeeCaller = appRouter.createCaller(
      createInnerTRPCContext({ session: makeSession(2), db: mockDb }),
    );
    const payerCaller = appRouter.createCaller(
      createInnerTRPCContext({ session: makeSession(3), db: mockDb }),
    );

    // 1. Cancel by payer succeeds; non-payer gets FORBIDDEN.
    const psCancel = await payerCaller.settlement.initiate({
      groupId: 30,
      payeeId: 2,
      amount: 500n,
      currency: 'PKR',
    });
    await expect(
      payeeCaller.settlement.cancel({ settlementId: psCancel.id }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const canceled = await payerCaller.settlement.cancel({ settlementId: psCancel.id });
    expect(canceled.status).toBe(PendingSettlementStatus.CANCELED);

    // 2. Reject in PENDING_PAYEE: treasurer gets FORBIDDEN, payee succeeds.
    const psPayeeReject = await payerCaller.settlement.initiate({
      groupId: 30,
      payeeId: 2,
      amount: 1000n,
      currency: 'PKR',
    });
    await expect(
      treasurerCaller.settlement.reject({ settlementId: psPayeeReject.id, rejectionNote: 'No' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const rejectedByPayee = await payeeCaller.settlement.reject({
      settlementId: psPayeeReject.id,
      rejectionNote: 'Screenshot unreadable',
    });
    expect(rejectedByPayee.status).toBe(PendingSettlementStatus.REJECTED);
    expect(rejectedByPayee.rejectionNote).toBe('Screenshot unreadable');

    // 3. Reject in PENDING_TREASURER: payee gets FORBIDDEN, treasurer succeeds.
    const psTreasurerReject = await payerCaller.settlement.initiate({
      groupId: 30,
      payeeId: 2,
      amount: 1000n,
      currency: 'PKR',
    });
    await payeeCaller.settlement.confirmReceived({ settlementId: psTreasurerReject.id });
    await expect(
      payeeCaller.settlement.reject({ settlementId: psTreasurerReject.id }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const rejectedByTreasurer = await treasurerCaller.settlement.reject({
      settlementId: psTreasurerReject.id,
      rejectionNote: 'Wrong account',
    });
    expect(rejectedByTreasurer.status).toBe(PendingSettlementStatus.REJECTED);
    expect(rejectedByTreasurer.rejectionNote).toBe('Wrong account');

    // Zero native settlement expenses were created by canceled/rejected rows.
    expect(expenses).toHaveLength(1);
  });
});
