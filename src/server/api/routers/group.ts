import { TRPCError } from '@trpc/server';
import { nanoid } from 'nanoid';
import { z } from 'zod';

import { computeMemberTotals, currenciesByUse } from '~/lib/groupStatistics';
import { simplifyDebts } from '~/lib/simplify';
import { NON_SPENDING_SPLIT_TYPES } from '~/lib/splitTypes';
import {
  balanceProcedure,
  createTRPCRouter,
  groupBalanceProcedure,
  groupProcedure,
  protectedProcedure,
} from '~/server/api/trpc';
import { sendGroupSimplifyDebtsToggleNotification } from '~/server/api/services/notificationService';
import { GroupSettlementStatus, SplitType } from '@prisma/client';
import {
  defaultSplitInputSchema,
  deserializeDefaultSplit,
  parseSerializedDefaultSplit,
  serializeDefaultSplit,
} from '~/lib/defaultSplit';
import {
  ACTIVE_PENDING_STATUSES,
  LOCKED_PAYTO_PENDING_STATUSES,
  areAllNetBalancesZero,
} from '~/server/api/services/hostelSettlementService';
import { getEffectiveTreasurerId } from '~/server/api/services/treasurerGuard';

const accentColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Accent color must be a valid 6-digit hex color');

const bankUserSelect = {
  id: true,
  name: true,
  email: true,
  image: true,
  bankName: true,
  accountTitle: true,
  accountNumber: true,
} as const;

/**
 * Method record for `groupRouter`, exported so the public API router
 * (`~/server/api/apiRouter`) can mount a curated subset of the same procedures
 * without duplicating them.
 */
export const groupMethods = {
  create: protectedProcedure
    .input(
      z.object({
        name: z.string().min(1),
        treasurerId: z.number().int().positive().optional(),
        payToUserId: z.number().int().positive().nullable().optional(),
        accentColor: accentColorSchema.optional(),
        participantGroupIds: z.array(z.string().min(1)).optional(),
        memberIds: z.array(z.number().int().positive()).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const effectiveTreasurerId = input.treasurerId ?? ctx.session.user.id;
        const payToUserId = input.payToUserId ?? null;

        let rosterMemberIds: number[] = [];
        const uniqueParticipantGroupIds = [...new Set(input.participantGroupIds ?? [])];
        if (0 < uniqueParticipantGroupIds.length) {
          const rosters = await tx.participantGroup.findMany({
            where: { id: { in: uniqueParticipantGroupIds } },
            select: {
              id: true,
              members: { select: { userId: true } },
            },
          });

          if (rosters.length !== uniqueParticipantGroupIds.length) {
            throw new TRPCError({
              code: 'NOT_FOUND',
              message: 'One or more participant groups were not found',
            });
          }

          rosterMemberIds = rosters.flatMap((roster) =>
            roster.members.map((member) => member.userId),
          );
        }

        const uniqueMemberIds = [
          ...new Set([
            ctx.session.user.id,
            effectiveTreasurerId,
            ...(null !== payToUserId ? [payToUserId] : []),
            ...rosterMemberIds,
            ...(input.memberIds ?? []),
          ]),
        ];

        const nonCreatorIds = uniqueMemberIds.filter((userId) => userId !== ctx.session.user.id);
        if (0 < nonCreatorIds.length) {
          const existingCount = await tx.user.count({
            where: { id: { in: nonCreatorIds }, deletedAt: null },
          });
          if (existingCount !== nonCreatorIds.length) {
            throw new TRPCError({
              code: 'BAD_REQUEST',
              message: 'One or more users were not found',
            });
          }
        }

        const group = await tx.group.create({
          data: {
            name: input.name,
            publicId: nanoid(),
            userId: ctx.session.user.id,
            treasurerId: effectiveTreasurerId,
            payToUserId,
            ...(undefined !== input.accentColor ? { accentColor: input.accentColor } : {}),
          },
        });

        await tx.groupUser.createMany({
          data: uniqueMemberIds.map((userId) => ({
            groupId: group.id,
            userId,
          })),
          skipDuplicates: true,
        });

        return group;
      }),
    ),

  getAllGroups: protectedProcedure.query(async ({ ctx }) => {
    const groups = await ctx.db.groupUser.findMany({
      where: {
        userId: ctx.session.user.id,
      },
      include: {
        group: {
          include: {
            groupUsers: {
              include: {
                user: true,
              },
            },
            groupDefaultSplit: true,
          },
        },
      },
    });

    return groups.map((groupUser) =>
      Object.assign(groupUser, {
        group: {
          ...groupUser.group,
          treasurerId: getEffectiveTreasurerId(groupUser.group),
          defaultSplit: groupUser.group.groupDefaultSplit
            ? parseSerializedDefaultSplit(
                groupUser.group.groupDefaultSplit.splitType,
                groupUser.group.groupDefaultSplit.shares,
              )
            : null,
        },
      }),
    );
  }),

  getAllGroupsWithBalances: balanceProcedure
    .input(z.object({ getArchived: z.boolean() }).optional())
    .query(async ({ ctx, input }) => {
      const groups = await ctx.db.groupUser.findMany({
        where: {
          userId: ctx.session.user.id,
          group: {
            archivedAt: input?.getArchived ? { not: null } : null,
          },
        },
        include: {
          group: {
            include: {
              groupBalances: {
                where: { userId: ctx.session.user.id },
              },
              // We can sort by group balance view instead
              expenses: {
                orderBy: {
                  createdAt: 'desc',
                },
                take: 1,
              },
            },
          },
        },
      });

      const sortedGroupsByLatestExpense = groups.sort((a, b) => {
        const aDate = a.group.expenses[0]?.createdAt ?? new Date(0);
        const bDate = b.group.expenses[0]?.createdAt ?? new Date(0);
        return bDate.getTime() - aDate.getTime();
      });

      const groupsWithBalances = sortedGroupsByLatestExpense.map((g) => {
        const balances: Record<string, bigint> = {};

        for (const balance of g.group.groupBalances) {
          balances[balance.currency] = (balances[balance.currency] ?? 0n) + balance.amount;
        }

        return Object.assign(g.group, { balances });
      });

      return groupsWithBalances;
    }),

  joinGroup: protectedProcedure
    .input(z.object({ groupId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const group = await ctx.db.group.findFirst({
        where: {
          publicId: input.groupId,
        },
      });

      if (!group) {
        throw new Error('Group not found');
      }

      await ctx.db.groupUser.create({
        data: {
          groupId: group.id,
          userId: ctx.session.user.id,
        },
      });

      await ctx.db.groupDefaultSplit.deleteMany({ where: { groupId: group.id } });

      return group;
    }),

  getGroupDetails: groupBalanceProcedure.query(async ({ input, ctx }) => {
    const [group, spentByMember] = await Promise.all([
      ctx.db.group.findUnique({
        where: {
          id: input.groupId,
        },
        include: {
          expenses: {
            where: {
              deletedBy: null,
              OR: [
                { splitType: { not: SplitType.CURRENCY_CONVERSION } },
                { conversionToId: { not: null } },
              ],
            },
            orderBy: [{ expenseDate: 'asc' }, { id: 'asc' }],
            take: 1,
            select: { createdAt: true },
          },
          groupUsers: {
            include: {
              user: true,
            },
          },
          treasurer: {
            select: bankUserSelect,
          },
          payToUser: {
            select: bankUserSelect,
          },
          groupBalances: true,
          groupDefaultSplit: true,
        },
      }),
      ctx.db.expense.groupBy({
        by: ['paidBy', 'currency'],
        _sum: { amount: true },
        where: {
          groupId: input.groupId,
          deletedAt: null,
          deletedBy: null,
          splitType: { notIn: [...NON_SPENDING_SPLIT_TYPES] },
        },
      }),
    ]);

    if (!group) {
      return group;
    }

    if (group.simplifyDebts) {
      group.groupBalances = simplifyDebts(group.groupBalances);
    }

    const defaultSplit =
      group.groupDefaultSplit &&
      parseSerializedDefaultSplit(
        group.groupDefaultSplit.splitType,
        group.groupDefaultSplit.shares,
      );

    const spentMap = new Map<
      number,
      { totalSpent: bigint; byCurrency: { currency: string; amount: bigint }[] }
    >();
    group.groupUsers.forEach(({ userId }) => {
      spentMap.set(userId, { totalSpent: 0n, byCurrency: [] });
    });

    spentByMember.forEach((row) => {
      // oxlint-disable-next-line no-underscore-dangle -- Prisma's generated aggregate API uses the `_sum` field name.
      const amount = row._sum.amount ?? 0n;
      const entry = spentMap.get(row.paidBy) ?? { totalSpent: 0n, byCurrency: [] };
      entry.totalSpent += amount;
      entry.byCurrency.push({ currency: row.currency, amount });
      spentMap.set(row.paidBy, entry);
    });

    const memberSpentTotals = [...spentMap.entries()]
      .map(([userId, { totalSpent, byCurrency }]) => ({
        userId,
        totalSpent,
        byCurrency,
      }))
      .sort((a, b) =>
        b.totalSpent > a.totalSpent ? 1 : b.totalSpent < a.totalSpent ? -1 : a.userId - b.userId,
      );

    return {
      ...group,
      treasurerId: getEffectiveTreasurerId(group),
      defaultSplit,
      memberSpentTotals,
    };
  }),

  getGroupTotals: groupProcedure.query(async ({ input, ctx }) => {
    const totals = await ctx.db.expense.groupBy({
      by: 'currency',
      _sum: {
        amount: true,
      },
      where: {
        groupId: input.groupId,
        deletedAt: null,
        splitType: { notIn: [...NON_SPENDING_SPLIT_TYPES] },
      },
    });

    return totals;
  }),

  getGroupMemberTotals: groupProcedure.query(async ({ input, ctx }) => {
    const expenses = await ctx.db.expense.findMany({
      where: {
        groupId: input.groupId,
        deletedAt: null,
        splitType: { notIn: [...NON_SPENDING_SPLIT_TYPES] },
      },
      select: {
        paidBy: true,
        currency: true,
        amount: true,
        expenseParticipants: { select: { userId: true, amount: true } },
      },
    });

    const totals = computeMemberTotals(expenses);
    const groupUsers = await ctx.db.groupUser.findMany({
      where: { groupId: input.groupId },
      select: { userId: true },
    });
    // Current members are always listed; former members only when they have expenses.
    const userIds = new Set([
      ...groupUsers.map(({ userId }) => userId),
      ...totals.map((total) => total.userId),
    ]);
    const users = await ctx.db.user.findMany({
      where: { id: { in: [...userIds] } },
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
        deletedAt: true,
        bankName: true,
        accountTitle: true,
        accountNumber: true,
      },
    });

    return {
      currencies: currenciesByUse(expenses),
      members: users.map((user) => ({
        user,
        totals: totals
          .filter((total) => total.userId === user.id)
          .map(({ currency, paid, share }) => ({ currency, paid, share })),
      })),
    };
  }),

  addMembers: groupProcedure
    .input(z.object({ userIds: z.array(z.number()) }))
    .mutation(async ({ input, ctx }) => {
      const groupUsers = await ctx.db.groupUser.createMany({
        data: input.userIds.map((userId) => ({
          groupId: input.groupId,
          userId,
        })),
      });

      await ctx.db.groupDefaultSplit.deleteMany({ where: { groupId: input.groupId } });

      return groupUsers;
    }),

  toggleSimplifyDebts: groupProcedure
    .input(z.object({ groupId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const group = await ctx.db.group.findUnique({
        where: {
          id: input.groupId,
        },
      });

      if (!group) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' });
      }

      if (group.archivedAt) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'Cannot toggle simplify debts for archived groups',
        });
      }

      const isInGroup = await ctx.db.groupUser.findFirst({
        where: {
          groupId: input.groupId,
          userId: ctx.session.user.id,
        },
      });

      if (!isInGroup) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'Only group members can toggle Simplify Debts',
        });
      }

      const simplifyDebtsInv = !group.simplifyDebts;

      await ctx.db.group.update({
        where: {
          id: input.groupId,
        },
        data: {
          simplifyDebts: simplifyDebtsInv,
        },
      });

      // Send notifications asynchronously
      void sendGroupSimplifyDebtsToggleNotification(
        input.groupId,
        ctx.session.user.id,
        simplifyDebtsInv,
      );

      return simplifyDebts;
    }),

  leaveGroup: groupProcedure
    .input(z.object({ groupId: z.number(), userId: z.number().optional() }))
    .mutation(async ({ input, ctx }) => {
      const userId = input.userId ?? ctx.session.user.id;

      const group = await ctx.db.group.findUnique({
        where: {
          id: input.groupId,
        },
      });
      if (!group) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' });
      }

      if (group.userId !== ctx.session.user.id && userId !== ctx.session.user.id) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'Only group creator can remove someone from the group',
        });
      }

      const groupBalances = await ctx.db.balanceView.findMany({
        where: { groupId: input.groupId },
      });

      const finalGroupBalances = group.simplifyDebts ? simplifyDebts(groupBalances) : groupBalances;

      if (finalGroupBalances.some((b) => b.userId === userId && 0n !== b.amount)) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'User has a non-zero balance in this group',
        });
      }

      const groupUser = await ctx.db.groupUser.delete({
        where: {
          groupId_userId: {
            groupId: input.groupId,
            userId,
          },
        },
      });

      await ctx.db.groupDefaultSplit.deleteMany({ where: { groupId: input.groupId } });

      return groupUser;
    }),

  upsertDefaultSplit: groupProcedure
    .input(
      z.object({
        groupId: z.number(),
        defaultSplit: defaultSplitInputSchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const parsed = deserializeDefaultSplit(input.defaultSplit);
      if (!parsed) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Malformed default split' });
      }

      const serialized = serializeDefaultSplit(parsed);

      const groupDefaultSplit = await ctx.db.groupDefaultSplit.upsert({
        where: { groupId: input.groupId },
        create: {
          groupId: input.groupId,
          splitType: serialized.splitType,
          shares: serialized.shares,
        },
        update: {
          splitType: serialized.splitType,
          shares: serialized.shares,
        },
      });

      return {
        splitType: groupDefaultSplit.splitType,
        shares: serialized.shares,
      };
    }),

  clearDefaultSplit: groupProcedure
    .input(z.object({ groupId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      await ctx.db.groupDefaultSplit.deleteMany({ where: { groupId: input.groupId } });
      return true;
    }),

  updateGroupDetails: groupProcedure
    .input(
      z.object({
        name: z.string().min(1),
        image: z.string().nullable().optional(),
        defaultCurrency: z.string().nullable().optional(),
        groupId: z.number(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const group = await ctx.db.group.findUnique({
        where: {
          id: input.groupId,
        },
      });

      if (!group) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' });
      }

      const updatedGroup = await ctx.db.group.update({
        where: {
          id: input.groupId,
        },
        data: {
          name: input.name,
          image: input.image,
          defaultCurrency: input.defaultCurrency,
        },
      });

      return updatedGroup;
    }),

  updateHostelSettings: groupProcedure
    .input(
      z.object({
        groupId: z.number(),
        accentColor: accentColorSchema.optional(),
        treasurerId: z.number().int().positive().optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      if (undefined === input.accentColor && undefined === input.treasurerId) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'At least one of accentColor or treasurerId must be provided',
        });
      }

      const group = await ctx.db.group.findUnique({
        where: { id: input.groupId },
        select: {
          id: true,
          userId: true,
          treasurerId: true,
          archivedAt: true,
        },
      });

      if (!group) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' });
      }

      if (ctx.session.user.id !== getEffectiveTreasurerId(group)) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Only the group treasurer can update hostel settings',
        });
      }

      if (group.archivedAt) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Cannot update an archived group' });
      }

      if (undefined !== input.treasurerId) {
        const targetMember = await ctx.db.groupUser.findUnique({
          where: {
            groupId_userId: {
              groupId: input.groupId,
              userId: input.treasurerId,
            },
          },
          select: { userId: true },
        });

        if (!targetMember) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'New treasurer must be a member of the group',
          });
        }
      }

      return ctx.db.group.update({
        where: { id: input.groupId },
        data: {
          ...(undefined !== input.accentColor ? { accentColor: input.accentColor } : {}),
          ...(undefined !== input.treasurerId ? { treasurerId: input.treasurerId } : {}),
        },
      });
    }),

  setPayToAndOpenSettlement: groupProcedure
    .input(
      z.object({
        groupId: z.number(),
        payToUserId: z.number().int().positive(),
      }),
    )
    .mutation(async ({ input, ctx }) =>
      ctx.db.$transaction(async (tx) => {
        const group = await tx.group.findUnique({
          where: { id: input.groupId },
          select: {
            id: true,
            userId: true,
            treasurerId: true,
            payToUserId: true,
            settlementStatus: true,
            archivedAt: true,
          },
        });

        if (!group) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' });
        }

        if (ctx.session.user.id !== getEffectiveTreasurerId(group)) {
          throw new TRPCError({
            code: 'FORBIDDEN',
            message: 'Only the group treasurer can set the Pay-To recipient and open settlements',
          });
        }

        if (group.archivedAt) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Cannot modify an archived group' });
        }

        const targetMember = await tx.groupUser.findUnique({
          where: {
            groupId_userId: {
              groupId: input.groupId,
              userId: input.payToUserId,
            },
          },
          select: { userId: true },
        });

        if (!targetMember) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Pay-To recipient must be a member of the group',
          });
        }

        const isKeepingSamePayTo = group.payToUserId === input.payToUserId;
        if (!isKeepingSamePayTo) {
          const [lockedPendingCount, settlementExpenseCount] = await Promise.all([
            tx.pendingSettlement.count({
              where: {
                groupId: input.groupId,
                status: { in: [...LOCKED_PAYTO_PENDING_STATUSES] },
              },
            }),
            tx.expense.count({
              where: {
                groupId: input.groupId,
                deletedAt: null,
                splitType: SplitType.SETTLEMENT,
              },
            }),
          ]);

          if (0 < lockedPendingCount || 0 < settlementExpenseCount) {
            throw new TRPCError({
              code: 'BAD_REQUEST',
              message:
                'Cannot change Pay-To recipient after pending or confirmed settlements exist in this group',
            });
          }
        }

        return tx.group.update({
          where: { id: input.groupId },
          data: {
            payToUserId: input.payToUserId,
            settlementStatus: GroupSettlementStatus.SETTLING,
          },
        });
      }),
    ),

  reopenExpenses: groupProcedure
    .input(z.object({ groupId: z.number() }))
    .mutation(async ({ input, ctx }) =>
      ctx.db.$transaction(async (tx) => {
        const group = await tx.group.findUnique({
          where: { id: input.groupId },
          select: {
            id: true,
            userId: true,
            treasurerId: true,
            settlementStatus: true,
            archivedAt: true,
          },
        });

        if (!group) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' });
        }

        if (ctx.session.user.id !== getEffectiveTreasurerId(group)) {
          throw new TRPCError({
            code: 'FORBIDDEN',
            message: 'Only the group treasurer can reopen expenses',
          });
        }

        if (group.archivedAt) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Cannot modify an archived group' });
        }

        const activePendingCount = await tx.pendingSettlement.count({
          where: {
            groupId: input.groupId,
            status: { in: [...ACTIVE_PENDING_STATUSES] },
          },
        });

        if (0 < activePendingCount) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Cannot reopen expenses while pending settlements are in progress',
          });
        }

        return tx.group.update({
          where: { id: input.groupId },
          data: { settlementStatus: GroupSettlementStatus.OPEN },
        });
      }),
    ),

  closeGroup: groupProcedure
    .input(z.object({ groupId: z.number() }))
    .mutation(async ({ input, ctx }) =>
      ctx.db.$transaction(async (tx) => {
        const group = await tx.group.findUnique({
          where: { id: input.groupId },
          select: {
            id: true,
            userId: true,
            treasurerId: true,
            settlementStatus: true,
            archivedAt: true,
          },
        });

        if (!group) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' });
        }

        if (ctx.session.user.id !== getEffectiveTreasurerId(group)) {
          throw new TRPCError({
            code: 'FORBIDDEN',
            message: 'Only the group treasurer can close the group',
          });
        }

        if (group.archivedAt) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Cannot modify an archived group' });
        }

        const [activePendingCount, balanceRows] = await Promise.all([
          tx.pendingSettlement.count({
            where: {
              groupId: input.groupId,
              status: { in: [...ACTIVE_PENDING_STATUSES] },
            },
          }),
          tx.balanceView.findMany({
            where: { groupId: input.groupId },
            select: { userId: true, currency: true, amount: true },
          }),
        ]);

        if (0 < activePendingCount) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Cannot close group while pending settlements are in progress',
          });
        }

        if (!areAllNetBalancesZero(balanceRows)) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Cannot close group while non-zero member balances remain',
          });
        }

        return tx.group.update({
          where: { id: input.groupId },
          data: { settlementStatus: GroupSettlementStatus.CLOSED },
        });
      }),
    ),

  toggleArchive: groupProcedure
    .input(z.object({ groupId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const group = await ctx.db.group.findUnique({
        where: {
          id: input.groupId,
        },
        include: {
          groupBalances: true,
        },
      });

      if (!group) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' });
      }

      // Check if user is a member of the group
      const isInGroup = await ctx.db.groupUser.findFirst({
        where: {
          groupId: input.groupId,
          userId: ctx.session.user.id,
        },
      });

      if (!isInGroup) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'Only group members can archive/unarchive the group',
        });
      }

      const isArchiving = !group.archivedAt;

      // Only check balances when archiving (not when unarchiving)
      if (isArchiving) {
        if (group?.simplifyDebts) {
          group.groupBalances = simplifyDebts(group.groupBalances);
        }

        const balanceWithNonZero = group.groupBalances.find((b) => 0n !== b.amount);

        if (balanceWithNonZero) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message:
              'Cannot archive group with outstanding balances. All balances must be settled first.',
          });
        }
      }

      const updatedGroup = await ctx.db.group.update({
        where: {
          id: input.groupId,
        },
        data: {
          archivedAt: isArchiving ? new Date() : null,
        },
      });

      return updatedGroup;
    }),

  delete: groupProcedure
    .input(z.object({ groupId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const group = await ctx.db.group.findUnique({
        where: {
          id: input.groupId,
        },
        include: {
          groupBalances: true,
        },
      });

      if (group?.userId !== ctx.session.user.id) {
        throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Only creator can delete the group' });
      }

      if (group?.simplifyDebts) {
        group.groupBalances = simplifyDebts(group.groupBalances);
      }

      const balanceWithNonZero = group?.groupBalances.find((b) => 0n !== b.amount);

      if (balanceWithNonZero) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'You have a non-zero balance in this group',
        });
      }

      await ctx.db.group.delete({
        where: {
          id: input.groupId,
        },
      });

      return group;
    }),
};

export const groupRouter = createTRPCRouter(groupMethods);

export type GroupRouter = typeof groupRouter;
