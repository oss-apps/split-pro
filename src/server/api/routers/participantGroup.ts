import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { getEffectiveTreasurerId } from '~/server/api/services/treasurerGuard';
import { createTRPCRouter, protectedProcedure } from '~/server/api/trpc';

export const MAX_PARTICIPANT_GROUP_MEMBERS = 50;

const participantGroupInclude = {
  createdBy: {
    select: {
      id: true,
      name: true,
      email: true,
      image: true,
    },
  },
  members: {
    orderBy: { userId: 'asc' as const },
    include: {
      user: {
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
      },
    },
  },
};

export const participantGroupRouter = createTRPCRouter({
  list: protectedProcedure.query(async ({ ctx }) =>
    ctx.db.participantGroup.findMany({
      include: participantGroupInclude,
      orderBy: [{ name: 'asc' }, { createdAt: 'desc' }],
    }),
  ),

  getById: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const group = await ctx.db.participantGroup.findUnique({
        where: { id: input.id },
        include: participantGroupInclude,
      });

      if (!group) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Participant group not found' });
      }

      return group;
    }),

  create: protectedProcedure
    .input(
      z.object({
        name: z.string().trim().min(1).max(100),
        memberIds: z
          .array(z.number().int().positive())
          .max(MAX_PARTICIPANT_GROUP_MEMBERS)
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const uniqueMemberIds = [...new Set(input.memberIds ?? [])];

      if (0 < uniqueMemberIds.length) {
        const existingCount = await ctx.db.user.count({
          where: { id: { in: uniqueMemberIds }, deletedAt: null },
        });
        if (existingCount !== uniqueMemberIds.length) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'One or more users were not found',
          });
        }
      }

      return ctx.db.participantGroup.create({
        data: {
          name: input.name,
          createdById: ctx.session.user.id,
          members:
            0 < uniqueMemberIds.length
              ? {
                  create: uniqueMemberIds.map((userId) => ({ userId })),
                }
              : undefined,
        },
        include: participantGroupInclude,
      });
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.string().min(1),
        name: z.string().trim().min(1).max(100),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.db.participantGroup.findUnique({
        where: { id: input.id },
        select: { id: true, createdById: true },
      });

      if (!existing) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Participant group not found' });
      }

      if (existing.createdById !== ctx.session.user.id) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Only the creator can update this participant group',
        });
      }

      return ctx.db.participantGroup.update({
        where: { id: input.id },
        data: { name: input.name },
        include: participantGroupInclude,
      });
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.db.participantGroup.findUnique({
        where: { id: input.id },
        select: { id: true, createdById: true },
      });

      if (!existing) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Participant group not found' });
      }

      if (existing.createdById !== ctx.session.user.id) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Only the creator can delete this participant group',
        });
      }

      await ctx.db.participantGroup.delete({ where: { id: input.id } });

      return { id: input.id };
    }),

  addMembers: protectedProcedure
    .input(
      z
        .object({
          participantGroupId: z.string().min(1),
          userIds: z.array(z.number().int().positive()).optional(),
          emails: z.array(z.string().trim().email()).optional(),
        })
        .refine((data) => 0 < (data.userIds?.length ?? 0) || 0 < (data.emails?.length ?? 0), {
          message: 'At least one userId or email is required',
        }),
    )
    .mutation(async ({ ctx, input }) =>
      ctx.db.$transaction(async (tx) => {
        const participantGroup = await tx.participantGroup.findUnique({
          where: { id: input.participantGroupId },
          select: {
            id: true,
            createdById: true,
            members: { select: { userId: true } },
          },
        });

        if (!participantGroup) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Participant group not found' });
        }

        if (participantGroup.createdById !== ctx.session.user.id) {
          throw new TRPCError({
            code: 'FORBIDDEN',
            message: 'Only the creator can add members to this participant group',
          });
        }

        const uniqueInputUserIds = [...new Set(input.userIds ?? [])];
        if (0 < uniqueInputUserIds.length) {
          const existingCount = await tx.user.count({
            where: { id: { in: uniqueInputUserIds }, deletedAt: null },
          });
          if (existingCount !== uniqueInputUserIds.length) {
            throw new TRPCError({
              code: 'BAD_REQUEST',
              message: 'One or more users were not found',
            });
          }
        }

        const uniqueEmails = [...new Set((input.emails ?? []).map((email) => email.toLowerCase()))];
        const emailUsers = await Promise.all(
          uniqueEmails.map((email) =>
            tx.user.upsert({
              where: { email },
              update: {},
              create: {
                email,
                name: email.split('@')[0],
              },
              select: { id: true },
            }),
          ),
        );

        const existingMemberIds = new Set(participantGroup.members.map((member) => member.userId));
        const newUniqueUserIds = [
          ...new Set([...uniqueInputUserIds, ...emailUsers.map((user) => user.id)]),
        ].filter((userId) => !existingMemberIds.has(userId));

        if (existingMemberIds.size + newUniqueUserIds.length > MAX_PARTICIPANT_GROUP_MEMBERS) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: `A participant group can have at most ${MAX_PARTICIPANT_GROUP_MEMBERS} members`,
          });
        }

        if (0 < newUniqueUserIds.length) {
          await tx.participantGroupMember.createMany({
            data: newUniqueUserIds.map((userId) => ({
              participantGroupId: input.participantGroupId,
              userId,
            })),
            skipDuplicates: true,
          });
        }

        return tx.participantGroup.findUniqueOrThrow({
          where: { id: input.participantGroupId },
          include: participantGroupInclude,
        });
      }),
    ),

  removeMember: protectedProcedure
    .input(
      z.object({
        participantGroupId: z.string().min(1),
        userId: z.number().int().positive(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.db.participantGroup.findUnique({
        where: { id: input.participantGroupId },
        select: { id: true, createdById: true },
      });

      if (!existing) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Participant group not found' });
      }

      if (existing.createdById !== ctx.session.user.id) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Only the creator can remove members from this participant group',
        });
      }

      const result = await ctx.db.participantGroupMember.deleteMany({
        where: {
          participantGroupId: input.participantGroupId,
          userId: input.userId,
        },
      });

      return { removed: 0 < result.count };
    }),

  importToExpenseGroup: protectedProcedure
    .input(
      z.object({
        groupId: z.number().int().positive(),
        participantGroupIds: z.array(z.string().min(1)).min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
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
          message: 'Only the group treasurer can import members into this group',
        });
      }

      if (group.archivedAt) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Group is archived' });
      }

      const uniqueParticipantGroupIds = [...new Set(input.participantGroupIds)];
      const rosters = await ctx.db.participantGroup.findMany({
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

      const uniqueUserIds = [
        ...new Set(rosters.flatMap((roster) => roster.members.map((member) => member.userId))),
      ];

      const result = await ctx.db.$transaction(async (tx) => {
        const created =
          0 < uniqueUserIds.length
            ? await tx.groupUser.createMany({
                data: uniqueUserIds.map((userId) => ({
                  groupId: input.groupId,
                  userId,
                })),
                skipDuplicates: true,
              })
            : { count: 0 };

        if (0 < created.count) {
          await tx.groupDefaultSplit.deleteMany({ where: { groupId: input.groupId } });
        }

        return created;
      });

      return { addedCount: result.count };
    }),
});

export type ParticipantGroupRouter = typeof participantGroupRouter;
