jest.mock('~/server/db', () => ({ db: {} }));
jest.mock('~/server/api/services/splitService', () => ({
  assertExpenseGroupMembers: jest.fn().mockResolvedValue(undefined),
  createExpense: jest.fn().mockResolvedValue({ id: 'exp-created' }),
  editExpense: jest.fn().mockResolvedValue({ id: 'exp-edited' }),
  deleteExpense: jest.fn().mockResolvedValue(undefined),
}));

import { GroupSettlementStatus, type PrismaClient, SplitType } from '@prisma/client';
import { type Session } from 'next-auth';

import { appRouter } from '~/server/api/root';
import { validateExpenseWritePermission } from '~/server/api/routers/expense';
import { createInnerTRPCContext } from '~/server/api/trpc';

import { createExpense, deleteExpense, editExpense } from '~/server/api/services/splitService';

interface MockGroupRecord {
  id: number;
  userId: number;
  treasurerId: number | null;
  settlementStatus: GroupSettlementStatus;
  archivedAt: Date | null;
  memberIds: number[];
}

interface MockExpenseRecord {
  id: string;
  groupId: number | null;
  addedBy: number;
  participantIds: number[];
}

interface MockRecurrenceRecord {
  id: number;
  job: { jobid: bigint; jobname: string };
  expense: MockExpenseRecord;
}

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

const makeMockDb = (state: {
  groups?: MockGroupRecord[];
  expenses?: MockExpenseRecord[];
  recurrences?: MockRecurrenceRecord[];
}) => {
  const groups = new Map((state.groups ?? []).map((group) => [group.id, group]));
  const expenses = new Map((state.expenses ?? []).map((expense) => [expense.id, expense]));
  const recurrences = new Map(
    (state.recurrences ?? []).map((recurrence) => [recurrence.id, recurrence]),
  );

  const mockDb = {
    user: {
      findUnique: jest.fn(({ where }: { where: { id: number } }) =>
        Promise.resolve({ id: where.id, deletedAt: null }),
      ),
    },
    group: {
      findUnique: jest.fn(
        ({
          where,
          select,
        }: {
          where: { id: number };
          select?: { groupUsers?: { where?: { userId?: number } } };
        }) => {
          const group = groups.get(where.id);
          if (!group) {
            return Promise.resolve(null);
          }
          const filterUserId = select?.groupUsers?.where?.userId;
          const groupUsers =
            undefined !== filterUserId
              ? group.memberIds.filter((id) => id === filterUserId).map((userId) => ({ userId }))
              : group.memberIds.map((userId) => ({ userId }));

          return Promise.resolve({
            id: group.id,
            userId: group.userId,
            treasurerId: group.treasurerId,
            settlementStatus: group.settlementStatus,
            archivedAt: group.archivedAt,
            groupUsers,
          });
        },
      ),
    },
    expense: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) => {
        const expense = expenses.get(where.id);
        return Promise.resolve(
          expense ? { id: expense.id, groupId: expense.groupId, addedBy: expense.addedBy } : null,
        );
      }),
    },
    expenseParticipant: {
      findUnique: jest.fn(
        ({ where }: { where: { expenseId_userId: { expenseId: string; userId: number } } }) => {
          const expense = expenses.get(where.expenseId_userId.expenseId);
          if (!expense || !expense.participantIds.includes(where.expenseId_userId.userId)) {
            return Promise.resolve(null);
          }
          return Promise.resolve({
            expenseId: expense.id,
            userId: where.expenseId_userId.userId,
            amount: 500n,
          });
        },
      ),
    },
    expenseRecurrence: {
      findUnique: jest.fn(
        ({
          where,
          include,
        }: {
          where: { id: number };
          include?: {
            expense?: {
              select?: {
                expenseParticipants?: { where?: { userId?: number } };
              };
            };
          };
        }) => {
          const recurrence = recurrences.get(where.id);
          if (!recurrence) {
            return Promise.resolve(null);
          }
          const filterUserId = include?.expense?.select?.expenseParticipants?.where?.userId;
          const expenseParticipants =
            undefined !== filterUserId
              ? recurrence.expense.participantIds
                  .filter((id) => id === filterUserId)
                  .map((userId) => ({ userId }))
              : recurrence.expense.participantIds.map((userId) => ({ userId }));

          return Promise.resolve({
            id: recurrence.id,
            job: recurrence.job,
            expense: [
              {
                id: recurrence.expense.id,
                groupId: recurrence.expense.groupId,
                addedBy: recurrence.expense.addedBy,
                expenseParticipants,
              },
            ],
          });
        },
      ),
      delete: jest.fn().mockResolvedValue({}),
    },
    $executeRaw: jest.fn().mockResolvedValue(1),
  };

  return mockDb as unknown as PrismaClient & typeof mockDb;
};

const sampleGroupExpenseInput = (groupId: number, paidBy = 2) => ({
  name: 'Hostel Dinner',
  currency: 'PKR',
  amount: 2000n,
  splitType: SplitType.EQUAL,
  groupId,
  paidBy,
  participants: [
    { userId: 2, amount: 1000n },
    { userId: 3, amount: -1000n },
  ],
  category: 'food',
});

describe('treasurer-only expense permissions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('group expense creation, editing, deletion, conversion, and recurrences', () => {
    it('allows the effective treasurer to create and edit group expenses with any group member as paidBy when group is OPEN', async () => {
      const mockDb = makeMockDb({
        groups: [
          {
            id: 10,
            userId: 1,
            treasurerId: 4,
            settlementStatus: GroupSettlementStatus.OPEN,
            archivedAt: null,
            memberIds: [1, 2, 3, 4],
          },
        ],
        expenses: [
          {
            id: 'exp-1',
            groupId: 10,
            addedBy: 1,
            participantIds: [2, 3],
          },
        ],
      });

      const treasurerCaller = appRouter.createCaller(
        createInnerTRPCContext({ session: makeSession(4), db: mockDb }),
      );

      // Treasurer logs an expense paid by member 2 and split between members 2 and 3.
      await treasurerCaller.expense.addOrEditExpense(sampleGroupExpenseInput(10, 2));
      expect(createExpense).toHaveBeenCalledTimes(1);

      // Treasurer can edit an existing group expense even when they were not addedBy or a participant.
      await treasurerCaller.expense.addOrEditExpense({
        ...sampleGroupExpenseInput(10, 2),
        expenseId: 'exp-1',
      });
      expect(editExpense).toHaveBeenCalledTimes(1);

      // Treasurer can delete an existing group expense.
      await treasurerCaller.expense.deleteExpense({ expenseId: 'exp-1' });
      expect(deleteExpense).toHaveBeenCalledWith('exp-1', 4);
    });

    it('falls back to group.userId as effective treasurer when treasurerId is null', async () => {
      const mockDb = makeMockDb({
        groups: [
          {
            id: 11,
            userId: 1,
            treasurerId: null,
            settlementStatus: GroupSettlementStatus.OPEN,
            archivedAt: null,
            memberIds: [1, 2],
          },
        ],
      });

      await expect(
        validateExpenseWritePermission(undefined, 11, 1, mockDb),
      ).resolves.toBeUndefined();

      await expect(validateExpenseWritePermission(undefined, 11, 2, mockDb)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    });

    it('rejects non-treasurer group members with FORBIDDEN across create, edit, delete, conversion, and recurrence writes', async () => {
      const mockDb = makeMockDb({
        groups: [
          {
            id: 10,
            userId: 1,
            treasurerId: 4,
            settlementStatus: GroupSettlementStatus.OPEN,
            archivedAt: null,
            memberIds: [1, 2, 3, 4],
          },
        ],
        expenses: [
          {
            id: 'exp-1',
            groupId: 10,
            addedBy: 2,
            participantIds: [2, 3],
          },
        ],
        recurrences: [
          {
            id: 99,
            job: { jobid: 7n, jobname: 'recurrence_99' },
            expense: {
              id: 'exp-1',
              groupId: 10,
              addedBy: 2,
              participantIds: [2, 3],
            },
          },
        ],
      });

      // Member 2 is a group member, participant, and addedBy, but NOT the current treasurer (4).
      const memberCaller = appRouter.createCaller(
        createInnerTRPCContext({ session: makeSession(2), db: mockDb }),
      );
      // Original creator 1 also loses expense write rights after treasurer transfer to 4.
      const formerTreasurerCaller = appRouter.createCaller(
        createInnerTRPCContext({ session: makeSession(1), db: mockDb }),
      );

      await expect(
        memberCaller.expense.addOrEditExpense(sampleGroupExpenseInput(10, 2)),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });

      await expect(
        formerTreasurerCaller.expense.addOrEditExpense(sampleGroupExpenseInput(10, 2)),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });

      await expect(
        memberCaller.expense.addOrEditExpense({
          ...sampleGroupExpenseInput(10, 2),
          expenseId: 'exp-1',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });

      await expect(
        memberCaller.expense.deleteExpense({ expenseId: 'exp-1' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });

      await expect(
        memberCaller.expense.addOrEditCurrencyConversion({
          amount: 1000n,
          rate: 0.9,
          from: 'USD',
          to: 'EUR',
          senderId: 2,
          receiverId: 3,
          groupId: 10,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });

      await expect(
        memberCaller.expense.deleteRecurrence({ recurrenceId: 99 }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });

      await expect(
        memberCaller.expense.updateRecurrence({
          recurrenceId: 99,
          cronExpression: '0 0 1 * *',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });

      expect(createExpense).not.toHaveBeenCalled();
      expect(editExpense).not.toHaveBeenCalled();
      expect(deleteExpense).not.toHaveBeenCalled();
    });

    it.each([GroupSettlementStatus.SETTLING, GroupSettlementStatus.CLOSED])(
      'blocks treasurer writes with BAD_REQUEST when group settlementStatus is %s',
      async (settlementStatus) => {
        const mockDb = makeMockDb({
          groups: [
            {
              id: 20,
              userId: 1,
              treasurerId: 1,
              settlementStatus,
              archivedAt: null,
              memberIds: [1, 2, 3],
            },
          ],
          expenses: [
            {
              id: 'exp-20',
              groupId: 20,
              addedBy: 1,
              participantIds: [1, 2],
            },
          ],
          recurrences: [
            {
              id: 101,
              job: { jobid: 8n, jobname: 'recurrence_101' },
              expense: {
                id: 'exp-20',
                groupId: 20,
                addedBy: 1,
                participantIds: [1, 2],
              },
            },
          ],
        });

        const treasurerCaller = appRouter.createCaller(
          createInnerTRPCContext({ session: makeSession(1), db: mockDb }),
        );

        await expect(
          treasurerCaller.expense.addOrEditExpense(sampleGroupExpenseInput(20, 2)),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

        await expect(
          treasurerCaller.expense.addOrEditExpense({
            ...sampleGroupExpenseInput(20, 2),
            expenseId: 'exp-20',
          }),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

        await expect(
          treasurerCaller.expense.deleteExpense({ expenseId: 'exp-20' }),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

        await expect(
          treasurerCaller.expense.deleteRecurrence({ recurrenceId: 101 }),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

        await expect(
          treasurerCaller.expense.updateRecurrence({
            recurrenceId: 101,
            cronExpression: '0 0 1 * *',
          }),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      },
    );
  });

  describe('non-group 1-on-1 friend expenses', () => {
    it('keeps 1-on-1 friend expenses working normally for participants', async () => {
      const mockDb = makeMockDb({
        expenses: [
          {
            id: 'friend-exp-1',
            groupId: null,
            addedBy: 2,
            participantIds: [2, 3],
          },
        ],
      });

      const friendCaller = appRouter.createCaller(
        createInnerTRPCContext({ session: makeSession(3), db: mockDb }),
      );

      await friendCaller.expense.addOrEditExpense({
        name: 'Coffee',
        currency: 'PKR',
        amount: 600n,
        splitType: SplitType.EQUAL,
        groupId: null,
        paidBy: 3,
        participants: [
          { userId: 3, amount: 300n },
          { userId: 2, amount: -300n },
        ],
        category: 'food',
      });
      expect(createExpense).toHaveBeenCalledTimes(1);

      await friendCaller.expense.addOrEditExpense({
        expenseId: 'friend-exp-1',
        name: 'Coffee Updated',
        currency: 'PKR',
        amount: 600n,
        splitType: SplitType.EQUAL,
        groupId: null,
        paidBy: 2,
        participants: [
          { userId: 2, amount: 300n },
          { userId: 3, amount: -300n },
        ],
        category: 'food',
      });
      expect(editExpense).toHaveBeenCalledTimes(1);

      await friendCaller.expense.deleteExpense({ expenseId: 'friend-exp-1' });
      expect(deleteExpense).toHaveBeenCalledWith('friend-exp-1', 3);
    });
  });
});
