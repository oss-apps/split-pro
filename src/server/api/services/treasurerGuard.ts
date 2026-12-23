import { GroupSettlementStatus, type PrismaClient } from '@prisma/client';
import { TRPCError } from '@trpc/server';

import { db } from '~/server/db';

export const getEffectiveTreasurerId = (group: {
  treasurerId: number | null;
  userId: number;
}): number => group.treasurerId ?? group.userId;

export const assertGroupExpenseWritePermission = async (
  groupId: number,
  userId: number,
  database: Pick<PrismaClient, 'group'> = db,
): Promise<void> => {
  const group = await database.group.findUnique({
    where: { id: groupId },
    select: {
      userId: true,
      treasurerId: true,
      settlementStatus: true,
      archivedAt: true,
      groupUsers: { where: { userId }, select: { userId: true } },
    },
  });

  if (!group) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Group not found' });
  }

  const effectiveTreasurerId = getEffectiveTreasurerId(group);

  if (0 === group.groupUsers.length && userId !== effectiveTreasurerId) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'Not a group member' });
  }

  if (userId !== effectiveTreasurerId) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Only the group treasurer can modify group expenses',
    });
  }

  if (group.archivedAt) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Group is archived' });
  }

  if (GroupSettlementStatus.OPEN !== group.settlementStatus) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Group expenses can only be modified while the group is open',
    });
  }
};
