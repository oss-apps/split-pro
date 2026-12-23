import { GroupSettlementStatus, PendingSettlementStatus } from '@prisma/client';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { isCurrencyCode } from '~/lib/currency';
import {
  ACTIVE_PENDING_STATUSES,
  buildNativeSettlementExpenseData,
  computeHubAndSpokeTransfers,
  computeNetBalancesFromBalanceView,
  summarizeHubAndSpokeTransfers,
} from '~/server/api/services/hostelSettlementService';
import { sendPushNotificationToUsers } from '~/server/api/services/notificationService';
import { getEffectiveTreasurerId } from '~/server/api/services/treasurerGuard';
import { createTRPCRouter, groupBalanceProcedure, protectedProcedure } from '~/server/api/trpc';
import { getCurrencyHelpers } from '~/utils/numbers';

const settlementUserSelect = {
  id: true,
  name: true,
  email: true,
  image: true,
  bankName: true,
  accountTitle: true,
  accountNumber: true,
} as const;

const formatPushAmount = (currency: string, amount: bigint) => {
  const { toUIString } = getCurrencyHelpers({
    currency: isCurrencyCode(currency) ? currency : 'USD',
  });
  return toUIString(amount);
};

const notifyUsersSafely = async (
  userIds: number[],
  title: string,
  message: string,
  url: string,
) => {
  const uniqueIds = [...new Set(userIds)];
  if (0 === uniqueIds.length) {
    return;
  }

  try {
    await sendPushNotificationToUsers(uniqueIds, {
      title,
      message,
      data: { url },
    });
  } catch (error) {
    console.error('Failed to send hostel settlement push notification:', error);
  }
};

export const settlementRouter = createTRPCRouter({
  getGroupSettlementPlan: groupBalanceProcedure.query(async ({ ctx, input }) => {
    const [group, balanceRows, pendingSettlements] = await Promise.all([
      ctx.db.group.findUnique({
        where: { id: input.groupId },
        select: {
          id: true,
          name: true,
          userId: true,
          treasurerId: true,
          payToUserId: true,
          settlementStatus: true,
          accentColor: true,
          payToUser: {
            select: settlementUserSelect,
          },
          groupUsers: {
            include: {
              user: {
                select: settlementUserSelect,
              },
            },
          },
        },
      }),
      ctx.db.balanceView.findMany({
        where: { groupId: input.groupId },
        select: { userId: true, currency: true, amount: true },
      }),
      ctx.db.pendingSettlement.findMany({
        where: { groupId: input.groupId },
        include: {
          payer: { select: settlementUserSelect },
          payee: { select: settlementUserSelect },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    ]);

    if (!group) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' });
    }

    const effectiveTreasurerId = getEffectiveTreasurerId(group);
    const memberById = new Map(group.groupUsers.map((gu) => [gu.userId, gu.user]));
    const netBalances = computeNetBalancesFromBalanceView(balanceRows);

    const rawTransfers =
      null !== group.payToUserId
        ? computeHubAndSpokeTransfers(netBalances, group.payToUserId, pendingSettlements)
        : [];

    const transfers = rawTransfers.map((transfer) => ({
      ...transfer,
      direction:
        transfer.toUserId === group.payToUserId ? ('INCOMING' as const) : ('PAYOUT' as const),
      fromUser: memberById.get(transfer.fromUserId) ?? null,
      toUser: memberById.get(transfer.toUserId) ?? null,
    }));

    const summary =
      null !== group.payToUserId
        ? summarizeHubAndSpokeTransfers(rawTransfers, group.payToUserId)
        : [];

    return {
      groupId: group.id,
      groupName: group.name,
      settlementStatus: group.settlementStatus,
      accentColor: group.accentColor,
      treasurerId: effectiveTreasurerId,
      payToUserId: group.payToUserId,
      payToUser: group.payToUser,
      transfers,
      summary,
      pendingSettlements,
    };
  }),

  listMyQueue: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const rows = await ctx.db.pendingSettlement.findMany({
      where: {
        OR: [
          { payerId: userId },
          { payeeId: userId },
          { group: { treasurerId: userId } },
          { group: { treasurerId: null, userId } },
        ],
      },
      include: {
        group: {
          select: {
            id: true,
            name: true,
            userId: true,
            treasurerId: true,
            payToUserId: true,
            settlementStatus: true,
            accentColor: true,
          },
        },
        payer: { select: settlementUserSelect },
        payee: { select: settlementUserSelect },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    return rows.map((row) =>
      Object.assign(row, {
        groupName: row.group.name,
        treasurerId: getEffectiveTreasurerId(row.group),
      }),
    );
  }),

  initiate: protectedProcedure
    .input(
      z.object({
        groupId: z.number().int().positive(),
        payeeId: z.number().int().positive(),
        amount: z.bigint().positive(),
        currency: z.string().trim().min(1),
        proofFileKey: z
          .string()
          .trim()
          .transform((value) => ('' === value ? null : value))
          .nullable()
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const payerId = ctx.session.user.id;
      const actorName = ctx.session.user.name ?? ctx.session.user.email ?? 'A member';

      const { settlement, groupName } = await ctx.db.$transaction(async (tx) => {
        const group = await tx.group.findUnique({
          where: { id: input.groupId },
          select: {
            id: true,
            name: true,
            userId: true,
            treasurerId: true,
            payToUserId: true,
            settlementStatus: true,
            archivedAt: true,
            groupUsers: {
              where: { userId: { in: [payerId, input.payeeId] } },
              select: { userId: true },
            },
          },
        });

        if (!group) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' });
        }

        const memberIds = new Set(group.groupUsers.map((gu) => gu.userId));
        if (!memberIds.has(payerId)) {
          throw new TRPCError({ code: 'FORBIDDEN', message: 'Not a group member' });
        }

        if (group.archivedAt) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Group is archived' });
        }

        if (
          GroupSettlementStatus.SETTLING !== group.settlementStatus ||
          null === group.payToUserId
        ) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Group is not currently accepting settlements',
          });
        }

        if (payerId === input.payeeId) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Cannot settle with yourself' });
        }

        if (!memberIds.has(input.payeeId)) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Payee is not a member of the group',
          });
        }

        const [balanceRows, activePendings] = await Promise.all([
          tx.balanceView.findMany({
            where: { groupId: input.groupId },
            select: { userId: true, currency: true, amount: true },
          }),
          tx.pendingSettlement.findMany({
            where: {
              groupId: input.groupId,
              status: { in: [...ACTIVE_PENDING_STATUSES] },
            },
            select: {
              payerId: true,
              payeeId: true,
              currency: true,
              amount: true,
              status: true,
            },
          }),
        ]);

        const transfers = computeHubAndSpokeTransfers(
          computeNetBalancesFromBalanceView(balanceRows),
          group.payToUserId,
          activePendings,
        );

        const matchingTransfer = transfers.find(
          (transfer) =>
            transfer.fromUserId === payerId &&
            transfer.toUserId === input.payeeId &&
            transfer.currency === input.currency,
        );

        if (!matchingTransfer) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Transfer does not match a valid hub-and-spoke settlement direction',
          });
        }

        if (0n >= input.amount || input.amount > matchingTransfer.remainingAmount) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Settlement amount exceeds the remaining unsettled balance',
          });
        }

        const created = await tx.pendingSettlement.create({
          data: {
            groupId: input.groupId,
            payerId,
            payeeId: input.payeeId,
            amount: input.amount,
            currency: input.currency,
            status: PendingSettlementStatus.PENDING_PAYEE,
            proofFileKey: input.proofFileKey ?? null,
          },
        });

        return { settlement: created, groupName: group.name };
      });

      void notifyUsersSafely(
        [input.payeeId],
        groupName,
        `${actorName} submitted a payment of ${formatPushAmount(input.currency, input.amount)} for your confirmation.`,
        `/groups/${input.groupId}`,
      );

      return settlement;
    }),

  confirmReceived: protectedProcedure
    .input(z.object({ settlementId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const actorId = ctx.session.user.id;
      const actorName = ctx.session.user.name ?? ctx.session.user.email ?? 'Payee';

      const { updated, autoConfirmed, effectiveTreasurerId, groupName } = await ctx.db.$transaction(
        async (tx) => {
          const settlement = await tx.pendingSettlement.findUnique({
            where: { id: input.settlementId },
            include: {
              group: {
                select: {
                  id: true,
                  name: true,
                  userId: true,
                  treasurerId: true,
                  archivedAt: true,
                },
              },
            },
          });

          if (!settlement) {
            throw new TRPCError({ code: 'NOT_FOUND', message: 'Pending settlement not found' });
          }

          if (settlement.payeeId !== actorId) {
            throw new TRPCError({
              code: 'FORBIDDEN',
              message: 'Only the payee can confirm receipt of this payment',
            });
          }

          if (settlement.group.archivedAt) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: 'Group is archived' });
          }

          if (PendingSettlementStatus.PENDING_PAYEE !== settlement.status) {
            throw new TRPCError({
              code: 'BAD_REQUEST',
              message: 'Settlement is not awaiting payee confirmation',
            });
          }

          const treasurerId = getEffectiveTreasurerId(settlement.group);
          const now = new Date();

          if (settlement.payeeId === treasurerId) {
            const claimed = await tx.pendingSettlement.updateMany({
              where: {
                id: settlement.id,
                status: PendingSettlementStatus.PENDING_PAYEE,
                expenseId: null,
              },
              data: {
                status: PendingSettlementStatus.CONFIRMED,
                payeeConfirmedAt: now,
                treasurerConfirmedAt: now,
              },
            });

            if (1 !== claimed.count) {
              throw new TRPCError({
                code: 'BAD_REQUEST',
                message: 'Settlement was already processed',
              });
            }

            const expense = await tx.expense.create({
              data: buildNativeSettlementExpenseData({
                groupId: settlement.groupId,
                payerId: settlement.payerId,
                payeeId: settlement.payeeId,
                amount: settlement.amount,
                currency: settlement.currency,
                addedBy: treasurerId,
                proofFileKey: settlement.proofFileKey,
              }),
            });

            const confirmed = await tx.pendingSettlement.update({
              where: { id: settlement.id },
              data: { expenseId: expense.id },
            });

            return {
              updated: confirmed,
              autoConfirmed: true,
              effectiveTreasurerId: treasurerId,
              groupName: settlement.group.name,
            };
          }

          const claimed = await tx.pendingSettlement.updateMany({
            where: {
              id: settlement.id,
              status: PendingSettlementStatus.PENDING_PAYEE,
            },
            data: {
              status: PendingSettlementStatus.PENDING_TREASURER,
              payeeConfirmedAt: now,
            },
          });

          if (1 !== claimed.count) {
            throw new TRPCError({
              code: 'BAD_REQUEST',
              message: 'Settlement was already processed',
            });
          }

          const awaitingTreasurer = await tx.pendingSettlement.findUniqueOrThrow({
            where: { id: settlement.id },
          });

          return {
            updated: awaitingTreasurer,
            autoConfirmed: false,
            effectiveTreasurerId: treasurerId,
            groupName: settlement.group.name,
          };
        },
      );

      if (autoConfirmed) {
        void notifyUsersSafely(
          [updated.payerId],
          groupName,
          `Your settlement of ${formatPushAmount(updated.currency, updated.amount)} was confirmed.`,
          `/groups/${updated.groupId}`,
        );
      } else {
        void notifyUsersSafely(
          [effectiveTreasurerId],
          groupName,
          `${actorName} confirmed receipt of ${formatPushAmount(updated.currency, updated.amount)}. Ready for treasurer approval.`,
          `/groups/${updated.groupId}`,
        );
      }

      return updated;
    }),

  treasurerConfirm: protectedProcedure
    .input(z.object({ settlementId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const actorId = ctx.session.user.id;

      const { updated, groupName } = await ctx.db.$transaction(async (tx) => {
        const settlement = await tx.pendingSettlement.findUnique({
          where: { id: input.settlementId },
          include: {
            group: {
              select: {
                id: true,
                name: true,
                userId: true,
                treasurerId: true,
                archivedAt: true,
              },
            },
          },
        });

        if (!settlement) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Pending settlement not found' });
        }

        const effectiveTreasurerId = getEffectiveTreasurerId(settlement.group);
        if (effectiveTreasurerId !== actorId) {
          throw new TRPCError({
            code: 'FORBIDDEN',
            message: 'Only the group treasurer can give final settlement confirmation',
          });
        }

        if (settlement.group.archivedAt) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Group is archived' });
        }

        if (PendingSettlementStatus.PENDING_TREASURER !== settlement.status) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Settlement is not awaiting treasurer confirmation',
          });
        }

        const now = new Date();
        const claimed = await tx.pendingSettlement.updateMany({
          where: {
            id: settlement.id,
            status: PendingSettlementStatus.PENDING_TREASURER,
            expenseId: null,
          },
          data: {
            status: PendingSettlementStatus.CONFIRMED,
            treasurerConfirmedAt: now,
          },
        });

        if (1 !== claimed.count) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Settlement was already confirmed or modified',
          });
        }

        const expense = await tx.expense.create({
          data: buildNativeSettlementExpenseData({
            groupId: settlement.groupId,
            payerId: settlement.payerId,
            payeeId: settlement.payeeId,
            amount: settlement.amount,
            currency: settlement.currency,
            addedBy: effectiveTreasurerId,
            proofFileKey: settlement.proofFileKey,
          }),
        });

        const confirmed = await tx.pendingSettlement.update({
          where: { id: settlement.id },
          data: { expenseId: expense.id },
        });

        return { updated: confirmed, groupName: settlement.group.name };
      });

      void notifyUsersSafely(
        [updated.payerId],
        groupName,
        `Your settlement of ${formatPushAmount(updated.currency, updated.amount)} was approved by the treasurer.`,
        `/groups/${updated.groupId}`,
      );

      return updated;
    }),

  cancel: protectedProcedure
    .input(z.object({ settlementId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const settlement = await tx.pendingSettlement.findUnique({
          where: { id: input.settlementId },
        });

        if (!settlement) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Pending settlement not found' });
        }

        if (settlement.payerId !== ctx.session.user.id) {
          throw new TRPCError({
            code: 'FORBIDDEN',
            message: 'Only the payer can cancel this pending settlement',
          });
        }

        if (PendingSettlementStatus.PENDING_PAYEE !== settlement.status) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Only settlements awaiting payee confirmation can be canceled',
          });
        }

        const claimed = await tx.pendingSettlement.updateMany({
          where: {
            id: settlement.id,
            status: PendingSettlementStatus.PENDING_PAYEE,
          },
          data: {
            status: PendingSettlementStatus.CANCELED,
          },
        });

        if (1 !== claimed.count) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Settlement was already processed',
          });
        }

        return tx.pendingSettlement.findUniqueOrThrow({ where: { id: settlement.id } });
      }),
    ),

  reject: protectedProcedure
    .input(
      z.object({
        settlementId: z.string().min(1),
        rejectionNote: z
          .string()
          .trim()
          .max(500)
          .transform((value) => ('' === value ? null : value))
          .nullable()
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const actorId = ctx.session.user.id;

      const { updated, groupName } = await ctx.db.$transaction(async (tx) => {
        const settlement = await tx.pendingSettlement.findUnique({
          where: { id: input.settlementId },
          include: {
            group: {
              select: {
                id: true,
                name: true,
                userId: true,
                treasurerId: true,
              },
            },
          },
        });

        if (!settlement) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Pending settlement not found' });
        }

        const effectiveTreasurerId = getEffectiveTreasurerId(settlement.group);

        if (PendingSettlementStatus.PENDING_PAYEE === settlement.status) {
          if (settlement.payeeId !== actorId) {
            throw new TRPCError({
              code: 'FORBIDDEN',
              message: 'Only the payee can reject a settlement awaiting payee confirmation',
            });
          }
        } else if (PendingSettlementStatus.PENDING_TREASURER === settlement.status) {
          if (effectiveTreasurerId !== actorId) {
            throw new TRPCError({
              code: 'FORBIDDEN',
              message:
                'Only the group treasurer can reject a settlement awaiting treasurer approval',
            });
          }
        } else {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Settlement cannot be rejected in its current status',
          });
        }

        const claimed = await tx.pendingSettlement.updateMany({
          where: {
            id: settlement.id,
            status: settlement.status,
          },
          data: {
            status: PendingSettlementStatus.REJECTED,
            rejectionNote: input.rejectionNote ?? null,
          },
        });

        if (1 !== claimed.count) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Settlement was already processed',
          });
        }

        const rejected = await tx.pendingSettlement.findUniqueOrThrow({
          where: { id: settlement.id },
        });

        return { updated: rejected, groupName: settlement.group.name };
      });

      const reasonSuffix = updated.rejectionNote ? `: ${updated.rejectionNote}` : '.';
      void notifyUsersSafely(
        [updated.payerId],
        groupName,
        `Your settlement of ${formatPushAmount(updated.currency, updated.amount)} was rejected${reasonSuffix}`,
        `/groups/${updated.groupId}`,
      );

      return updated;
    }),
});

export type SettlementRouter = typeof settlementRouter;
