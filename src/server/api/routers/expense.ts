import { cronToBackend } from '~/lib/cron';
import {
  getNextRecurrenceDate,
  getRecurrenceSchedule,
} from '../services/recurrenceScheduleService';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { beforeCursor, searchablePaginationInput, toPage } from '~/utils/pagination';
import { expenseSearchWhere } from '~/utils/expenseSearch';

import { getUserBalances } from '~/server/api/services/balanceQuery';
import {
  balanceProcedure,
  createTRPCRouter,
  groupProcedure,
  protectedProcedure,
} from '~/server/api/trpc';
import { db } from '~/server/db';
import { BigMath, currencyConversion } from '~/utils/numbers';

import {
  type CreateExpense,
  arrayify,
  createCurrencyConversionSchema,
  createExpenseObjectSchema,
  createExpenseSchema,
  expenseAmountSchema,
  expenseParticipantSchema,
  getBatchCurrencyRatesSchema,
  getCurrencyRateSchema,
  refineExpense,
} from '~/types/expense.types';
import {
  assertExpenseGroupMembers,
  createExpense,
  deleteExpense,
  editExpense,
} from '../services/splitService';
import { currencyRateProvider } from '../services/currencyRateService';
import { commentProcedures } from '../services/commentService';
import { isCurrencyCode } from '~/lib/currency';
import { type PrismaClient, SplitType } from '@prisma/client';
import { DEFAULT_CATEGORY } from '~/lib/category';
import {
  assertGroupExpenseWritePermission,
  getEffectiveTreasurerId,
} from '../services/treasurerGuard';
import { getUserMap } from './user';

/**
 * Shared write path for creating/editing expenses, used by both the app
 * router's `addOrEditExpense` and the public API variant. Re-run permission
 * checks per expense and stop on the first failure.
 */
const upsertExpenses = async (
  expenses: CreateExpense[],
  userId: number,
  database: Pick<PrismaClient, 'expense' | 'expenseParticipant' | 'group'> = db,
) => {
  const results = [];
  // Expense writes must preserve input order and stop on the first validation/write failure.
  // oxlint-disable no-await-in-loop
  for (const input of expenses) {
    await validateExpenseWritePermission(input.expenseId, input.groupId, userId, database);
    if (input.splitType === SplitType.CURRENCY_CONVERSION) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'Invalid split type' });
    }

    if (!input.expenseId) {
      await assertExpenseGroupMembers(
        input.groupId,
        input.paidBy,
        input.participants.map((participant) => participant.userId),
      );
    }

    try {
      const expense = input.expenseId
        ? await editExpense(input, userId)
        : await createExpense(input, userId);

      results.push(expense);
    } catch (error) {
      if (error instanceof TRPCError) {
        throw error;
      }
      console.error(error);
      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Failed to create expense',
      });
    }
  }
  // oxlint-enable no-await-in-loop

  return results;
};

/**
 * Method record for `expenseRouter`, exported so the public API router
 * (`~/server/api/apiRouter`) can mount a curated subset of the same procedures
 * without duplicating them.
 */
export const expenseMethods = {
  ...commentProcedures,
  getRecurrencePreview: protectedProcedure
    .input(z.object({ cronExpression: z.string().transform(cronToBackend) }))
    .query(async ({ input }) => {
      const [setting] = await db.$queryRaw<{ timeZone: string }[]>`
        SELECT current_setting('cron.timezone') AS "timeZone"
      `;
      const timeZone = setting!.timeZone;
      const schedule = getRecurrenceSchedule(input.cronExpression);
      return { timeZone, schedule, nextRun: getNextRecurrenceDate(schedule, timeZone) };
    }),
  getCumulatedBalances: balanceProcedure.query(async ({ ctx }) => {
    const cumulatedBalances = await ctx.db.balanceView.groupBy({
      by: ['currency'],
      _sum: { amount: true },
      where: { userId: ctx.session.user.id, amount: { not: 0 } },
      orderBy: { _sum: { amount: 'desc' } },
    });

    // oxlint-disable no-underscore-dangle -- Prisma's generated aggregate API uses the `_sum` field name.
    const youOwe = cumulatedBalances
      .filter((b) => b._sum.amount && 0 > b._sum.amount)
      .map((b) => ({ currency: b.currency, amount: b._sum.amount! }))
      .reverse();
    // oxlint-enable no-underscore-dangle

    // oxlint-disable no-underscore-dangle -- Prisma's generated aggregate API uses the `_sum` field name.
    const youGet = cumulatedBalances
      .filter((b) => b._sum.amount && 0 < b._sum.amount)
      .map((b) => ({ currency: b.currency, amount: b._sum.amount! }));
    // oxlint-enable no-underscore-dangle

    return { youOwe, youGet };
  }),

  getBalances: balanceProcedure.query(async ({ ctx }) => {
    const processedBalances = (await getUserBalances(ctx.db, ctx.session.user.id)).filter(
      (balance) => !ctx.session.user.hiddenFriendIds.includes(balance.friendId),
    );

    // Group by friendId and fetch user details
    const friendIds = [...new Set([...processedBalances].map((b) => b.friendId))];
    const userMap = await getUserMap(friendIds, ctx.db);

    // Aggregate by (friendId, currency) since same pair can appear in multiple groups
    const aggregated = processedBalances
      .filter((b) => 0n !== b.amount)
      .reduce<Map<string, { friendId: number; currency: string; amount: bigint }>>(
        (acc, { friendId, currency, amount }) => {
          const key = `${friendId}-${currency}`;
          const existing = acc.get(key);
          if (existing) {
            existing.amount += amount;
          } else {
            acc.set(key, { friendId, currency, amount });
          }
          return acc;
        },
        new Map(),
      );

    const balancesByFriend = [...aggregated.values()].reduce<
      Record<number, { currency: string; amount: bigint }[]>
    >((acc, { friendId, currency, amount }) => {
      if (!acc[friendId]) {
        acc[friendId] = [];
      }
      acc[friendId].push({ currency, amount });
      return acc;
    }, {});

    friendIds.forEach((friendId) => {
      if (!balancesByFriend[friendId]) {
        balancesByFriend[friendId] = [];
      }
    });

    const balances = Object.entries(balancesByFriend)
      .map(([friendId, currencies]) => ({
        friendId: Number(friendId),
        currencies,
        friend: userMap[Number(friendId)]!,
        maxAmount: currencies.reduce(
          (max, curr) => (BigMath.abs(curr.amount) > BigMath.abs(max) ? curr.amount : max),
          0n,
        ),
      }))
      .sort((a, b) => Number(BigMath.abs(b.maxAmount) - BigMath.abs(a.maxAmount)));

    return { balances };
  }),

  addOrEditExpense: protectedProcedure
    .input(arrayify(createExpenseSchema))
    .mutation(async ({ input: expenses, ctx }) =>
      upsertExpenses(expenses, ctx.session.user.id, ctx.db),
    ),

  addOrEditCurrencyConversion: protectedProcedure
    .input(createCurrencyConversionSchema)
    .mutation(async ({ input, ctx }) => {
      const { amount, rate, from, to, senderId, receiverId, groupId, expenseId } = input;
      await validateExpenseWritePermission(expenseId, groupId, ctx.session.user.id, ctx.db);

      if (!isCurrencyCode(from) || !isCurrencyCode(to)) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Invalid currency code' });
      }

      await assertExpenseGroupMembers(groupId, senderId, [senderId, receiverId]);

      const amountTo = currencyConversion({ from, to, amount, rate });
      if (!expenseAmountSchema.safeParse(amountTo).success) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Converted amount is out of range' });
      }
      const name = `${from} → ${to} @ ${rate}`;

      const conversionFrom = {
        expenseId,
        name,
        currency: from,
        amount,
        paidBy: senderId,
        splitType: SplitType.CURRENCY_CONVERSION,
        category: DEFAULT_CATEGORY,
        participants: [
          { userId: senderId, amount },
          { userId: receiverId, amount: -amount },
        ],
        groupId,
        expenseDate: new Date(),
      };

      const conversionTo = {
        ...conversionFrom,
        expenseId: undefined,
        currency: to,
        amount: amountTo,
        paidBy: receiverId,
        participants: [
          { userId: senderId, amount: -amountTo },
          { userId: receiverId, amount: amountTo },
        ],
      };

      let res = null;

      if (!expenseId) {
        res = await createExpense(conversionTo, ctx.session.user.id, conversionFrom);
      } else {
        res = await editExpense(conversionFrom, ctx.session.user.id, conversionTo);
      }

      if (!res) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Failed to upsert currency conversion record',
        });
      }
    }),

  getExpensesWithFriend: protectedProcedure
    .input(searchablePaginationInput.extend({ friendId: z.number() }))
    .query(async ({ input, ctx }) => {
      const expenses = await db.expense.findMany({
        take: input.limit + 1,
        where: {
          ...beforeCursor(input.cursor, 'expenseDate'),
          AND: [
            expenseSearchWhere(input.search),
            {
              expenseParticipants: {
                some: {
                  userId: input.friendId,
                  amount: {
                    not: 0n,
                  },
                },
              },
            },
            {
              expenseParticipants: {
                some: {
                  userId: ctx.session.user.id,
                  amount: {
                    not: 0n,
                  },
                },
              },
            },
            {
              OR: [
                {
                  paidBy: ctx.session.user.id,
                },
                {
                  paidBy: input.friendId,
                },
              ],
            },
            {
              deletedBy: null,
            },
            {
              OR: [
                {
                  NOT: {
                    splitType: SplitType.CURRENCY_CONVERSION,
                  },
                },
                {
                  NOT: {
                    conversionToId: null,
                  },
                },
              ],
            },
          ],
        },
        orderBy: [{ expenseDate: 'desc' }, { id: 'desc' }],
        include: {
          expenseParticipants: {
            where: {
              OR: [
                {
                  userId: ctx.session.user.id,
                },
                {
                  userId: input.friendId,
                },
              ],
            },
          },
          paidByUser: true,
          conversionTo: true,
          group: {
            select: {
              id: true,
              name: true,
              simplifyDebts: true,
            },
          },
        },
      });

      return toPage(expenses, input.limit, (expense) => ({
        date: expense.expenseDate,
        id: expense.id,
      }));
    }),

  getGroupExpenses: groupProcedure
    .input(searchablePaginationInput.extend({ groupId: z.number() }))
    .query(async ({ input, ctx }) => {
      const expenses = await ctx.db.expense.findMany({
        take: input.limit + 1,
        where: {
          AND: [beforeCursor(input.cursor, 'expenseDate'), expenseSearchWhere(input.search)],
          groupId: input.groupId,
          deletedBy: null,
          OR: [
            {
              NOT: {
                splitType: SplitType.CURRENCY_CONVERSION,
              },
            },
            {
              NOT: {
                conversionToId: null,
              },
            },
          ],
        },
        orderBy: [{ expenseDate: 'desc' }, { id: 'desc' }],
        include: {
          expenseParticipants: true,
          paidByUser: true,
          deletedByUser: true,
          conversionTo: true,
        },
      });

      return toPage(expenses, input.limit, (expense) => ({
        date: expense.expenseDate,
        id: expense.id,
      }));
    }),

  getExpenseDetails: protectedProcedure
    .input(z.object({ expenseId: z.string() }))
    .query(async ({ input, ctx }) => {
      const expense = await db.expense.findUnique({
        where: {
          id: input.expenseId,
        },
        include: {
          expenseParticipants: {
            include: {
              user: true,
            },
          },
          expenseNotes: {
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            include: {
              createdBy: {
                select: { id: true, name: true, email: true, image: true, deletedAt: true },
              },
            },
          },
          addedByUser: true,
          paidByUser: true,
          deletedByUser: true,
          updatedByUser: true,
          group: true,
          recurrence: {
            include: {
              job: {
                select: {
                  schedule: true,
                  command: true,
                },
              },
            },
          },
          conversionTo: {
            include: {
              expenseParticipants: {
                include: {
                  user: true,
                },
              },
            },
          },
        },
      });

      if (
        expense &&
        expense.addedBy !== ctx.session.user.id &&
        expense.paidBy !== ctx.session.user.id &&
        !expense.expenseParticipants.some(
          (participant) => participant.userId === ctx.session.user.id,
        )
      ) {
        const membership =
          null === expense.groupId
            ? null
            : await db.groupUser.findUnique({
                where: {
                  groupId_userId: { groupId: expense.groupId, userId: ctx.session.user.id },
                },
              });
        if (!membership) {
          throw new TRPCError({ code: 'UNAUTHORIZED', message: 'You cannot view this expense' });
        }
      }

      if (expense && expense.groupId !== null) {
        const missingGroupMembers = await db.group.findUnique({
          where: {
            id: expense.groupId,
          },
          include: {
            groupUsers: {
              include: {
                user: true,
              },
              where: {
                userId: {
                  notIn: expense.expenseParticipants.map((ep) => ep.userId),
                },
              },
            },
          },
        });
        missingGroupMembers?.groupUsers.forEach((gu) => {
          expense.expenseParticipants.push({
            userId: gu.user.id,
            expenseId: expense.id,
            user: gu.user,
            amount: 0n,
          });
        });
      }

      if (expense?.recurrence?.job.schedule) {
        expense.recurrence.job.schedule = expense.recurrence.job.schedule.replaceAll('$', 'L');
      }

      return expense;
    }),

  getAllExpenses: protectedProcedure
    .input(searchablePaginationInput.prefault({}))
    .query(async ({ ctx, input }) => {
      const expenses = await db.expenseParticipant.findMany({
        take: input.limit + 1,
        where: {
          expense: {
            AND: [beforeCursor(input.cursor, 'createdAt'), expenseSearchWhere(input.search)],
          },
          userId: ctx.session.user.id,
        },
        orderBy: [{ expense: { createdAt: 'desc' } }, { expenseId: 'desc' }],
        include: {
          expense: {
            include: {
              paidByUser: {
                select: {
                  name: true,
                  deletedAt: true,
                  email: true,
                  image: true,
                  id: true,
                },
              },
              deletedByUser: {
                select: {
                  name: true,
                  deletedAt: true,
                  email: true,
                  image: true,
                  id: true,
                },
              },
            },
          },
        },
      });

      return toPage(expenses, input.limit, (item) => ({
        date: item.expense.createdAt,
        id: item.expenseId,
      }));
    }),

  getRecurringExpenses: protectedProcedure.query(async ({ ctx }) => {
    const recurrences = await db.expenseRecurrence.findMany({
      include: {
        job: true,
        expense: {
          take: 1,
          orderBy: { createdAt: 'desc' },
          where: {
            deletedBy: null,
            expenseParticipants: {
              some: {
                userId: ctx.session.user.id,
              },
            },
            recurrenceId: { not: null },
          },
          include: {
            addedByUser: {
              select: {
                name: true,
                deletedAt: true,
                email: true,
                image: true,
                id: true,
              },
            },
          },
        },
      },
    });

    return recurrences
      .filter((r) => r.expense.length > 0)
      .map((r) => Object.assign(r, { expense: r.expense[0]! }));
  }),

  deleteRecurrence: protectedProcedure
    .input(z.object({ recurrenceId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const recurrence = await ctx.db.expenseRecurrence.findUnique({
        where: { id: input.recurrenceId },
        include: {
          job: true,
          expense: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: {
              id: true,
              groupId: true,
              addedBy: true,
              expenseParticipants: {
                where: { userId: ctx.session.user.id },
                select: { userId: true },
              },
            },
          },
        },
      });

      const linkedExpense = recurrence?.expense[0];
      if (!recurrence || !linkedExpense) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Recurrence not found' });
      }

      if (null !== linkedExpense.groupId) {
        await assertGroupExpenseWritePermission(linkedExpense.groupId, ctx.session.user.id, ctx.db);
      } else if (
        0 === linkedExpense.expenseParticipants.length &&
        linkedExpense.addedBy !== ctx.session.user.id
      ) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Recurrence not found' });
      }

      // Unschedule the cron job
      await ctx.db.$executeRaw`SELECT cron.unschedule(${recurrence.job.jobname})`;

      // Delete the recurrence (cascade nulls recurrenceId on expenses)
      await ctx.db.expenseRecurrence.delete({ where: { id: input.recurrenceId } });
    }),

  updateRecurrence: protectedProcedure
    .input(
      z.object({ recurrenceId: z.number(), cronExpression: z.string().transform(cronToBackend) }),
    )
    .mutation(async ({ input, ctx }) => {
      const recurrence = await ctx.db.expenseRecurrence.findUnique({
        where: { id: input.recurrenceId },
        include: {
          job: true,
          expense: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: {
              id: true,
              groupId: true,
              addedBy: true,
              expenseParticipants: {
                where: { userId: ctx.session.user.id },
                select: { userId: true },
              },
            },
          },
        },
      });

      const linkedExpense = recurrence?.expense[0];
      if (!recurrence || !linkedExpense) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Recurrence not found' });
      }

      if (null !== linkedExpense.groupId) {
        await assertGroupExpenseWritePermission(linkedExpense.groupId, ctx.session.user.id, ctx.db);
      } else if (
        0 === linkedExpense.expenseParticipants.length &&
        linkedExpense.addedBy !== ctx.session.user.id
      ) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Recurrence not found' });
      }

      // Use cron.alter_job to update the schedule
      await ctx.db
        .$executeRaw`SELECT cron.alter_job(${recurrence.job.jobid}, schedule := ${getRecurrenceSchedule(input.cronExpression)})`;
    }),

  deleteExpense: protectedProcedure
    .input(z.object({ expenseId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const expense = await ctx.db.expense.findUnique({
        where: { id: input.expenseId },
        select: { groupId: true },
      });

      if (!expense) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Expense not found' });
      }
      await validateExpenseWritePermission(
        input.expenseId,
        expense.groupId,
        ctx.session.user.id,
        ctx.db,
      );

      await deleteExpense(input.expenseId, ctx.session.user.id);
    }),

  getCurrencyRate: protectedProcedure.input(getCurrencyRateSchema).query(async ({ input }) => {
    const { from, to, date } = input;

    if (!isCurrencyCode(from) || !isCurrencyCode(to)) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'Invalid currency code' });
    }

    const rate = await currencyRateProvider.getCurrencyRate(from, to, date);

    return { rate };
  }),

  getBatchCurrencyRates: protectedProcedure
    .input(getBatchCurrencyRatesSchema)
    .query(async ({ input }) => {
      const { from, to, date } = input;

      const firstFrom = from[0];
      if (undefined === firstFrom) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Missing from currency code' });
      }

      if (!isCurrencyCode(firstFrom) || !from.every(isCurrencyCode) || !isCurrencyCode(to)) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Invalid currency code' });
      }

      const rates = new Map<string, number>();

      // Get the first rate to precache rates for the target currency
      const rate = await currencyRateProvider.getCurrencyRate(firstFrom, to, date);
      rates.set(firstFrom, rate);

      if (from.length > 1) {
        // Fetch rates for remaining currencies and return as map
        await Promise.all(
          from.slice(1).map(async (currency) => {
            const r = await currencyRateProvider.getCurrencyRate(currency, to, date);
            rates.set(currency, r);
          }),
        );
      }

      return { rates };
    }),
};

export const expenseRouter = createTRPCRouter(expenseMethods);

const validateEditExpensePermission = async (
  expenseId: string,
  userId: number,
  database: Pick<PrismaClient, 'expense' | 'expenseParticipant'> = db,
): Promise<void> => {
  const [expenseParticipant, addedBy] = await Promise.all([
    database.expenseParticipant.findUnique({
      where: {
        expenseId_userId: {
          expenseId,
          userId,
        },
      },
    }),
    database.expense.findUnique({ where: { id: expenseId }, select: { addedBy: true } }),
  ]);

  if (!expenseParticipant && userId !== addedBy?.addedBy) {
    throw new TRPCError({
      code: 'UNAUTHORIZED',
      message: 'You are not the participant of the expense',
    });
  }
};

/**
 * Checks that the user may write the expense into `groupId`.
 * For group expenses, enforces that the caller is the group's effective treasurer
 * and the group is OPEN and not archived.
 */
export const validateExpenseWritePermission = async (
  expenseId: string | undefined,
  groupId: number | null,
  userId: number,
  database: Pick<PrismaClient, 'expense' | 'expenseParticipant' | 'group'> = db,
): Promise<void> => {
  if (expenseId) {
    const expense = await database.expense.findUnique({
      where: { id: expenseId },
      select: { groupId: true },
    });

    if (!expense) {
      throw new TRPCError({
        code: 'UNAUTHORIZED',
        message: 'You are not the participant of the expense',
      });
    }

    if (null !== expense.groupId) {
      const existingGroup = await database.group.findUnique({
        where: { id: expense.groupId },
        select: {
          userId: true,
          treasurerId: true,
          groupUsers: { where: { userId }, select: { userId: true } },
        },
      });
      const isTreasurer =
        null !== existingGroup && userId === getEffectiveTreasurerId(existingGroup);
      const isGroupMember = null !== existingGroup && 0 < existingGroup.groupUsers.length;

      if (!isTreasurer && !isGroupMember) {
        await validateEditExpensePermission(expenseId, userId, database);
      }

      // An ungrouped expense may be assigned to a group; a grouped expense keeps its group.
      if (expense.groupId !== groupId) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Cannot move an expense to another group',
        });
      }
    } else {
      await validateEditExpensePermission(expenseId, userId, database);
    }
  }

  if (null === groupId) {
    return;
  }

  await assertGroupExpenseWritePermission(groupId, userId, database);
};

/**
 * JSON has no BigInt or Date type, so the public API additionally accepts
 * plain JSON numbers (and numeric strings, for amounts beyond
 * `Number.MAX_SAFE_INTEGER`) and coerces them before validation by the shared
 * `createExpenseSchema` rules.
 */
const apiAmountSchema = z
  .union([z.bigint(), z.number().int().safe(), z.string().regex(/^-?\d+$/)])
  .transform((value) => BigInt(value))
  .pipe(expenseAmountSchema);

const apiDateSchema = z
  .union([z.date(), z.string().datetime({ offset: true })])
  .transform((value) => new Date(value));

const apiCreateExpenseSchema = createExpenseObjectSchema
  .extend({
    amount: apiAmountSchema,
    participants: z.array(expenseParticipantSchema.extend({ amount: apiAmountSchema })).min(1),
    expenseDate: apiDateSchema.optional(),
  })
  .superRefine(refineExpense);

/**
 * API-only variant of `addOrEditExpense` mounted in the public API router.
 * Accepts a JSON array body (plain JSON or a superjson envelope) and runs the
 * exact same write path and permission checks as the app procedure.
 */
export const addOrEditExpenseApiProcedure = protectedProcedure
  .input(z.array(apiCreateExpenseSchema))
  .mutation(async ({ input: expenses, ctx }) =>
    upsertExpenses(expenses, ctx.session.user.id, ctx.db),
  );

export type ExpenseRouter = typeof expenseRouter;
