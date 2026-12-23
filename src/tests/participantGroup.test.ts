jest.mock('~/server/db', () => ({ db: {} }));

import { GroupSettlementStatus, type PrismaClient, SplitType } from '@prisma/client';
import { type Session } from 'next-auth';

import { appRouter } from '~/server/api/root';
import { MAX_PARTICIPANT_GROUP_MEMBERS } from '~/server/api/routers/participantGroup';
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

interface RosterState {
  id: string;
  name: string;
  createdById: number;
  memberIds: Set<number>;
}

const createInMemoryDb = (initialRosters: RosterState[] = []) => {
  const rosters = new Map(initialRosters.map((roster) => [roster.id, roster]));
  let nextEmailUserId = 1000;
  const emailToUserId = new Map<string, number>();
  const expenseGroups = new Map<
    number,
    {
      id: number;
      name: string;
      publicId: string;
      userId: number;
      treasurerId: number | null;
      payToUserId: number | null;
      settlementStatus: GroupSettlementStatus;
      accentColor: string;
      archivedAt: Date | null;
      simplifyDebts: boolean;
      memberIds: Set<number>;
    }
  >();

  const formatRoster = (roster: RosterState) => ({
    id: roster.id,
    name: roster.name,
    createdById: roster.createdById,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    createdBy: {
      id: roster.createdById,
      name: `User ${roster.createdById}`,
      email: null,
      image: null,
    },
    members: [...roster.memberIds].map((userId) => ({
      participantGroupId: roster.id,
      userId,
      user: {
        id: userId,
        name: `User ${userId}`,
        email: `user${userId}@hostel.test`,
        image: null,
        deletedAt: null,
        bankName: null,
        accountTitle: null,
        accountNumber: null,
      },
    })),
  });

  const groupUserCreateMany = jest.fn(
    ({ data }: { data: { groupId: number; userId: number }[]; skipDuplicates?: boolean }) => {
      let count = 0;
      data.forEach(({ groupId, userId }) => {
        const group = expenseGroups.get(groupId);
        if (group && !group.memberIds.has(userId)) {
          group.memberIds.add(userId);
          count += 1;
        }
      });
      return Promise.resolve({ count });
    },
  );

  const participantGroupMemberCreateMany = jest.fn(
    ({ data }: { data: { participantGroupId: string; userId: number }[] }) => {
      let count = 0;
      data.forEach(({ participantGroupId, userId }) => {
        const roster = rosters.get(participantGroupId);
        if (roster && !roster.memberIds.has(userId)) {
          roster.memberIds.add(userId);
          count += 1;
        }
      });
      return Promise.resolve({ count });
    },
  );

  const tx = {
    user: {
      findUnique: jest.fn(({ where }: { where: { id: number } }) =>
        Promise.resolve({ id: where.id, deletedAt: null }),
      ),
      count: jest.fn(({ where }: { where: { id: { in: number[] } } }) =>
        Promise.resolve(where.id.in.length),
      ),
      upsert: jest.fn(({ where }: { where: { email: string } }) => {
        const existing = emailToUserId.get(where.email);
        if (undefined !== existing) {
          return Promise.resolve({ id: existing });
        }
        nextEmailUserId += 1;
        emailToUserId.set(where.email, nextEmailUserId);
        return Promise.resolve({ id: nextEmailUserId });
      }),
      update: jest.fn(({ where, data }: { where: { id: number }; data: Record<string, unknown> }) =>
        Promise.resolve({ id: where.id, ...data }),
      ),
    },
    participantGroup: {
      findMany: jest.fn(({ where }: { where?: { id?: { in: string[] } } } = {}) => {
        const list = [...rosters.values()].filter(
          (roster) => !where?.id?.in || where.id.in.includes(roster.id),
        );
        return Promise.resolve(list.map(formatRoster));
      }),
      findUnique: jest.fn(({ where }: { where: { id: string } }) => {
        const roster = rosters.get(where.id);
        return Promise.resolve(roster ? formatRoster(roster) : null);
      }),
      findUniqueOrThrow: jest.fn(({ where }: { where: { id: string } }) => {
        const roster = rosters.get(where.id);
        if (!roster) {
          return Promise.reject(new Error('Not found'));
        }
        return Promise.resolve(formatRoster(roster));
      }),
      create: jest.fn(
        ({
          data,
        }: {
          data: {
            name: string;
            createdById: number;
            members?: { create: { userId: number }[] };
          };
        }) => {
          const id = `pg-${rosters.size + 1}`;
          const roster: RosterState = {
            id,
            name: data.name,
            createdById: data.createdById,
            memberIds: new Set((data.members?.create ?? []).map((m) => m.userId)),
          };
          rosters.set(id, roster);
          return Promise.resolve(formatRoster(roster));
        },
      ),
      update: jest.fn(({ where, data }: { where: { id: string }; data: { name: string } }) => {
        const roster = rosters.get(where.id)!;
        roster.name = data.name;
        return Promise.resolve(formatRoster(roster));
      }),
      delete: jest.fn(({ where }: { where: { id: string } }) => {
        rosters.delete(where.id);
        return Promise.resolve({ id: where.id });
      }),
    },
    participantGroupMember: {
      createMany: participantGroupMemberCreateMany,
      deleteMany: jest.fn(
        ({ where }: { where: { participantGroupId: string; userId: number } }) => {
          const roster = rosters.get(where.participantGroupId);
          const existed = roster?.memberIds.delete(where.userId) ?? false;
          return Promise.resolve({ count: existed ? 1 : 0 });
        },
      ),
    },
    group: {
      create: jest.fn(
        ({
          data,
        }: {
          data: {
            name: string;
            publicId: string;
            userId: number;
            treasurerId?: number | null;
            payToUserId?: number | null;
            accentColor?: string;
          };
        }) => {
          const id = expenseGroups.size + 1;
          const group = {
            id,
            name: data.name,
            publicId: data.publicId,
            userId: data.userId,
            treasurerId: data.treasurerId ?? null,
            payToUserId: data.payToUserId ?? null,
            settlementStatus: GroupSettlementStatus.OPEN,
            accentColor: data.accentColor ?? '#38bdf8',
            archivedAt: null,
            simplifyDebts: false,
            memberIds: new Set<number>(),
          };
          expenseGroups.set(id, group);
          return Promise.resolve(group);
        },
      ),
      findUnique: jest.fn(({ where }: { where: { id: number } }) => {
        const group = expenseGroups.get(where.id);
        return Promise.resolve(group ?? null);
      }),
      update: jest.fn(
        ({ where, data }: { where: { id: number }; data: Record<string, unknown> }) => {
          const group = expenseGroups.get(where.id)!;
          Object.assign(group, data);
          return Promise.resolve(group);
        },
      ),
    },
    groupUser: {
      createMany: groupUserCreateMany,
      findFirst: jest.fn(({ where }: { where: { groupId: number; userId: number } }) => {
        const group = expenseGroups.get(where.groupId);
        return Promise.resolve(
          group?.memberIds.has(where.userId)
            ? { groupId: where.groupId, userId: where.userId }
            : null,
        );
      }),
      findUnique: jest.fn(
        ({ where }: { where: { groupId_userId: { groupId: number; userId: number } } }) => {
          const { groupId, userId } = where.groupId_userId;
          const group = expenseGroups.get(groupId);
          return Promise.resolve(group?.memberIds.has(userId) ? { groupId, userId } : null);
        },
      ),
    },
    groupDefaultSplit: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
  };

  const mockDb = {
    ...tx,
    $transaction: jest.fn(<T>(callback: (client: typeof tx) => Promise<T>) => callback(tx)),
  };

  return {
    mockDb: mockDb as unknown as PrismaClient & typeof mockDb,
    rosters,
    expenseGroups,
    groupUserCreateMany,
    participantGroupMemberCreateMany,
  };
};

describe('participantGroup router', () => {
  it('enforces max 50 members on create and deduplicates memberIds', async () => {
    const { mockDb } = createInMemoryDb();
    const caller = appRouter.createCaller(
      createInnerTRPCContext({ session: makeSession(1), db: mockDb }),
    );

    const fiftyOneIds = Array.from({ length: MAX_PARTICIPANT_GROUP_MEMBERS + 1 }, (_, i) => i + 1);
    await expect(
      caller.participantGroup.create({ name: 'Too Large', memberIds: fiftyOneIds }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    const fiftyIds = Array.from({ length: MAX_PARTICIPANT_GROUP_MEMBERS }, (_, i) => i + 1);
    const created = await caller.participantGroup.create({
      name: 'Block A',
      memberIds: fiftyIds,
    });
    expect(created.members).toHaveLength(50);

    const deduped = await caller.participantGroup.create({
      name: 'Deduped',
      memberIds: [1, 2, 2, 3, 3, 3],
    });
    expect(deduped.members.map((m) => m.userId)).toEqual([1, 2, 3]);
  });

  it('enforces max 50 members across batched addMembers inside a transaction', async () => {
    const initialMembers = Array.from({ length: 30 }, (_, i) => i + 1);
    const { mockDb, participantGroupMemberCreateMany } = createInMemoryDb([
      {
        id: 'pg-floor-1',
        name: 'Floor 1',
        createdById: 1,
        memberIds: new Set(initialMembers),
      },
    ]);
    const caller = appRouter.createCaller(
      createInnerTRPCContext({ session: makeSession(1), db: mockDb }),
    );

    // Batch 1: add 18 new unique members + 2 already-existing duplicates -> total 48 (allowed).
    const afterBatch1 = await caller.participantGroup.addMembers({
      participantGroupId: 'pg-floor-1',
      userIds: [1, 2, ...Array.from({ length: 18 }, (_, i) => 31 + i)],
    });
    expect(afterBatch1.members).toHaveLength(48);

    // Batch 2: adding 3 new unique members would reach 51 -> rejected with BAD_REQUEST.
    await expect(
      caller.participantGroup.addMembers({
        participantGroupId: 'pg-floor-1',
        userIds: [49, 50, 51],
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    // Batch 3: adding 1 by userId + 1 by email reaches exactly 50 -> allowed.
    const afterBatch3 = await caller.participantGroup.addMembers({
      participantGroupId: 'pg-floor-1',
      userIds: [49],
      emails: ['new-resident@hostel.test'],
    });
    expect(afterBatch3.members).toHaveLength(50);

    // Batch 4: adding 1 more member (even by email) reaches 51 -> rejected with BAD_REQUEST.
    const callCountBefore = participantGroupMemberCreateMany.mock.calls.length;
    await expect(
      caller.participantGroup.addMembers({
        participantGroupId: 'pg-floor-1',
        emails: ['overflow@hostel.test'],
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(participantGroupMemberCreateMany.mock.calls.length).toBe(callCountBefore);
  });

  it('restricts update, delete, addMembers, and removeMember to createdById while allowing all signed-in users to list', async () => {
    const { mockDb } = createInMemoryDb([
      {
        id: 'pg-1',
        name: 'Wing B',
        createdById: 1,
        memberIds: new Set([1, 2]),
      },
    ]);
    const otherCaller = appRouter.createCaller(
      createInnerTRPCContext({ session: makeSession(2), db: mockDb }),
    );

    const listed = await otherCaller.participantGroup.list();
    expect(listed).toHaveLength(1);

    await expect(
      otherCaller.participantGroup.update({ id: 'pg-1', name: 'Renamed' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(
      otherCaller.participantGroup.addMembers({ participantGroupId: 'pg-1', userIds: [3] }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(
      otherCaller.participantGroup.removeMember({ participantGroupId: 'pg-1', userId: 2 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(otherCaller.participantGroup.delete({ id: 'pg-1' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('allows only the expense group treasurer to snapshot-import participant groups with deduplication', async () => {
    const { mockDb, expenseGroups, groupUserCreateMany } = createInMemoryDb([
      { id: 'pg-1', name: 'Wing A', createdById: 1, memberIds: new Set([2, 3]) },
      { id: 'pg-2', name: 'Wing B', createdById: 1, memberIds: new Set([3, 4]) },
    ]);

    const creatorCaller = appRouter.createCaller(
      createInnerTRPCContext({ session: makeSession(1), db: mockDb }),
    );
    const createdGroup = await creatorCaller.group.create({
      name: 'Mess Oct',
      treasurerId: 5,
      payToUserId: 6,
      accentColor: '#22c55e',
      participantGroupIds: ['pg-1'],
      memberIds: [2, 7],
    });
    // Creator(1), treasurer(5), payTo(6), pg-1(2,3), memberIds(2,7) -> 6 unique members.
    expect([...expenseGroups.get(createdGroup.id)!.memberIds].sort((a, b) => a - b)).toEqual([
      1, 2, 3, 5, 6, 7,
    ]);

    // Non-treasurer (even original creator 1) cannot import rosters into the group.
    await expect(
      creatorCaller.participantGroup.importToExpenseGroup({
        groupId: createdGroup.id,
        participantGroupIds: ['pg-2'],
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // Treasurer (5) imports pg-1 + pg-2 -> only user 4 is newly added via skipDuplicates.
    const treasurerCaller = appRouter.createCaller(
      createInnerTRPCContext({ session: makeSession(5), db: mockDb }),
    );
    const imported = await treasurerCaller.participantGroup.importToExpenseGroup({
      groupId: createdGroup.id,
      participantGroupIds: ['pg-1', 'pg-2'],
    });
    expect(imported.addedCount).toBe(1);
    expect(groupUserCreateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );

    // Treasurer can update accentColor and transfer treasurerId to an existing member; non-treasurer cannot.
    await expect(
      creatorCaller.group.updateHostelSettings({
        groupId: createdGroup.id,
        accentColor: '#f97316',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(
      treasurerCaller.group.updateHostelSettings({
        groupId: createdGroup.id,
        treasurerId: 999,
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    const updatedGroup = await treasurerCaller.group.updateHostelSettings({
      groupId: createdGroup.id,
      accentColor: '#f97316',
      treasurerId: 2,
    });
    expect(updatedGroup.accentColor).toBe('#f97316');
    expect(updatedGroup.treasurerId).toBe(2);

    // Signed-in user can save their own bank details.
    const bankRes = await treasurerCaller.user.updateBankDetails({
      bankName: '  Meezan Bank ',
      accountTitle: 'Ali Raza',
      accountNumber: '  ',
    });
    expect(bankRes).toEqual({
      id: 5,
      bankName: 'Meezan Bank',
      accountTitle: 'Ali Raza',
      accountNumber: null,
    });
  });

  it('returns hostel metadata, member bank details, and BigInt memberSpentTotals excluding settlements from getGroupDetails', async () => {
    const expenseGroupBy = jest.fn().mockResolvedValue([
      { paidBy: 2, currency: 'PKR', _sum: { amount: 150000n } },
      { paidBy: 1, currency: 'PKR', _sum: { amount: 50000n } },
    ]);

    const mockDb = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 1, deletedAt: null }),
      },
      groupUser: {
        findFirst: jest.fn().mockResolvedValue({ groupId: 42, userId: 1 }),
      },
      group: {
        findUnique: jest.fn().mockResolvedValue({
          id: 42,
          publicId: 'pub-42',
          name: 'Hostel Mess',
          image: null,
          userId: 1,
          treasurerId: null,
          payToUserId: 2,
          settlementStatus: GroupSettlementStatus.OPEN,
          accentColor: '#38bdf8',
          defaultCurrency: 'PKR',
          createdAt: new Date('2026-01-01T00:00:00Z'),
          updatedAt: new Date('2026-01-01T00:00:00Z'),
          splitwiseGroupId: null,
          simplifyDebts: false,
          archivedAt: null,
          expenses: [],
          groupUsers: [
            {
              groupId: 42,
              userId: 1,
              user: {
                id: 1,
                name: 'Treasurer',
                bankName: 'HBL',
                accountTitle: 'Treasurer',
                accountNumber: '1111',
              },
            },
            {
              groupId: 42,
              userId: 2,
              user: {
                id: 2,
                name: 'Top Spender',
                bankName: 'Meezan',
                accountTitle: 'Top Spender',
                accountNumber: '2222',
              },
            },
            {
              groupId: 42,
              userId: 3,
              user: {
                id: 3,
                name: 'Member 3',
                bankName: null,
                accountTitle: null,
                accountNumber: null,
              },
            },
          ],
          treasurer: null,
          payToUser: {
            id: 2,
            name: 'Top Spender',
            email: null,
            image: null,
            bankName: 'Meezan',
            accountTitle: 'Top Spender',
            accountNumber: '2222',
          },
          groupBalances: [],
          groupDefaultSplit: null,
        }),
      },
      expense: {
        groupBy: expenseGroupBy,
      },
    } as unknown as PrismaClient;

    const caller = appRouter.createCaller(
      createInnerTRPCContext({ session: makeSession(1), db: mockDb }),
    );
    const details = await caller.group.getGroupDetails({ groupId: 42 });

    expect(expenseGroupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          groupId: 42,
          splitType: { notIn: expect.arrayContaining([SplitType.SETTLEMENT]) },
        }),
      }),
    );
    expect(details).toMatchObject({
      treasurerId: 1,
      payToUserId: 2,
      settlementStatus: GroupSettlementStatus.OPEN,
      accentColor: '#38bdf8',
      memberSpentTotals: [
        { userId: 2, totalSpent: 150000n, byCurrency: [{ currency: 'PKR', amount: 150000n }] },
        { userId: 1, totalSpent: 50000n, byCurrency: [{ currency: 'PKR', amount: 50000n }] },
        { userId: 3, totalSpent: 0n, byCurrency: [] },
      ],
    });
    expect(details?.groupUsers[1]?.user).toMatchObject({
      bankName: 'Meezan',
      accountTitle: 'Top Spender',
      accountNumber: '2222',
    });
  });
});
