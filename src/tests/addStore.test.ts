import { SplitType, type User } from '@prisma/client';

import { allocateReceiptItems } from '~/lib/receiptSplit';
import {
  type AddExpenseState,
  type Participant,
  calculateParticipantSplit,
  calculateSplitShareBasedOnAmount,
  initSplitShares,
  useAddExpenseStore,
} from '~/store/addStore';
import { createExpenseSchema } from '~/types/expense.types';
import { expenseInput } from '~/tests/helpers/databaseFactories';
import { shuffleArray } from '~/utils/array';
import { getCurrencyHelpers } from '~/utils/numbers';

// Mock dependencies
jest.mock('~/utils/array', () => ({
  shuffleArray: jest.fn(<T>(arr: T[]): T[] => arr), // No shuffling for predictable tests
}));

// Create mock users for testing
const createMockUser = (id: number, name: string, email: string): User => ({
  id,
  name,
  email,
  currency: 'USD',
  defaultCurrency: null,
  deletedAt: null,
  emailVerified: null,
  image: null,
  preferredLanguage: 'en',
  obapiProviderId: null,
  bankingId: null,
  hiddenFriendIds: [],
});

const user1: User = createMockUser(1, 'Alice', 'alice@example.com');
const user2: User = createMockUser(2, 'Bob', 'bob@example.com');
const user3: User = createMockUser(3, 'Charlie', 'charlie@example.com');

describe('receipt splits', () => {
  const { actions } = useAddExpenseStore.getState();

  beforeEach(() => {
    actions.resetState();
    actions.setPaidBy(user1);
    actions.setParticipants([user1, user2, user3]);
  });

  it('cancels a shared item and its matching discount before rounding', () => {
    const shares = allocateReceiptItems(
      [
        { amount: 101n, assignees: [1, 2] },
        { amount: -101n, assignees: [1, 2] },
        { amount: 1001n, assignees: [2, 3] },
      ],
      [3, 2, 1],
    );
    expect(shares).toEqual({ 1: 0n, 2: 501n, 3: 500n });

    actions.setAmount(1001n);
    actions.applySplitPreset(SplitType.EXACT, shares);
    expect(useAddExpenseStore.getState().canSplitScreenClosed).toBe(true);
    expect(useAddExpenseStore.getState().participants.map(({ amount }) => amount)).toEqual([
      1001n,
      -501n,
      -500n,
    ]);
  });

  it('keeps the active upload locked against overlapping work and stale completion', () => {
    const first = actions.startFileUpload()!;
    expect(actions.startFileUpload()).toBeUndefined();

    actions.resetState();
    expect(first.signal.aborted).toBe(true);
    const second = actions.startFileUpload();
    actions.finishFileUpload(first);
    expect(useAddExpenseStore.getState().fileUpload).toBe(second);

    actions.finishFileUpload(second!);
    expect(useAddExpenseStore.getState().fileUpload).toBeUndefined();
  });
});

// Create participants with initial amounts
const createParticipants = (users: User[], amounts: bigint[] = []): Participant[] =>
  users.map((user, index) => ({
    ...user,
    amount: amounts[index] ?? 0n,
  }));

// Helper to create split shares structure
const createSplitShares = (participants: Participant[], splitType: SplitType, shares: bigint[]) => {
  const splitShares: Record<number, Record<SplitType, bigint | undefined>> = {};

  participants.forEach((participant, index) => {
    splitShares[participant.id] = initSplitShares();
    splitShares[participant.id]![splitType] = shares[index] ?? 0n;
  });

  return splitShares;
};

describe('calculateParticipantSplit', () => {
  describe('Edge cases', () => {
    it('should return participants unchanged when amount is 0', () => {
      const participants = createParticipants([user1, user2, user3]);
      const splitShares = createSplitShares(participants, SplitType.EQUAL, [1n, 1n, 1n]);

      const state: Partial<AddExpenseState> = {
        amount: 0n,
        participants,
        splitType: SplitType.EQUAL,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      expect(result.participants).toEqual(participants);
      expect(result.canSplitScreenClosed).toBe(true);
    });
    it('should handle empty participants array', () => {
      const state: Partial<AddExpenseState> = {
        amount: 10000n,
        participants: [],
        splitType: SplitType.EQUAL,
        splitShares: {},
        paidBy: undefined,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      expect(result.participants).toEqual([]);
      expect(result.canSplitScreenClosed).toBe(false);
    });
  });

  describe('SplitType.EQUAL', () => {
    it('should split amount equally among all participants', () => {
      const participants = createParticipants([user1, user2, user3]);
      const splitShares = createSplitShares(participants, SplitType.EQUAL, [1n, 1n, 1n]);

      const state: Partial<AddExpenseState> = {
        amount: 30000n,
        participants,
        splitType: SplitType.EQUAL,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      // Each person should owe $100 (10000n), but payer gets the difference
      expect(result.participants[0]?.amount).toBe(20000n); // Payer: -10000n + 30000n = 20000n
      expect(result.participants[1]?.amount).toBe(-10000n); // Owes $100
      expect(result.participants[2]?.amount).toBe(-10000n); // Owes $100
      expect(result.canSplitScreenClosed).toBe(true);
    });

    it('should exclude participants with 0 share from equal split', () => {
      const participants = createParticipants([user1, user2, user3]);
      const splitShares = createSplitShares(participants, SplitType.EQUAL, [1n, 1n, 0n]);

      const state: Partial<AddExpenseState> = {
        amount: 20000n,
        participants,
        splitType: SplitType.EQUAL,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      // Only first two participants split the cost
      expect(result.participants[0]?.amount).toBe(10000n); // Payer: -10000n + 20000n = 10000n
      expect(result.participants[1]?.amount).toBe(-10000n); // Owes $100
      expect(result.participants[2]?.amount).toBe(0n); // Excluded from split
    });

    it('should allow one non-payer to owe the full amount', () => {
      const participants = createParticipants([user1, user2]);
      const splitShares = createSplitShares(participants, SplitType.EQUAL, [0n, 1n]);

      const state: Partial<AddExpenseState> = {
        amount: 10000n,
        participants,
        splitType: SplitType.EQUAL,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      expect(result.participants[0]?.amount).toBe(10000n);
      expect(result.participants[1]?.amount).toBe(-10000n);
      expect(result.canSplitScreenClosed).toBe(true);
    });

    it('should mark a multi-person self-only split as incomplete', () => {
      const participants = createParticipants([user1, user2]);
      const splitShares = createSplitShares(participants, SplitType.EQUAL, [1n, 0n]);

      const state: Partial<AddExpenseState> = {
        amount: 10000n,
        participants,
        splitType: SplitType.EQUAL,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      expect(result.participants[0]?.amount).toBe(0n);
      expect(result.participants[1]?.amount).toBe(0n);
      expect(result.canSplitScreenClosed).toBe(false);
    });

    it('should mark equal split incomplete when every share is disabled', () => {
      const participants = createParticipants([user1, user2]);
      const splitShares = createSplitShares(participants, SplitType.EQUAL, [0n, 0n]);

      const state: Partial<AddExpenseState> = {
        amount: 10000n,
        participants,
        splitType: SplitType.EQUAL,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      expect(result.canSplitScreenClosed).toBe(false);
    });

    it('should handle uneven division with penny adjustment', () => {
      const participants = createParticipants([user1, user2, user3]);
      const splitShares = createSplitShares(participants, SplitType.EQUAL, [1n, 1n, 1n]);

      const state: Partial<AddExpenseState> = {
        amount: 10001n,
        participants,
        splitType: SplitType.EQUAL,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      // Should distribute the extra penny
      const totalOwed = result.participants.reduce((sum, p) => sum + (p.amount ?? 0n), 0n);
      expect(totalOwed).toBe(0n); // Total should always balance      // Payer should get the remainder
      expect(result.participants[0]?.amount).toBeGreaterThanOrEqual(6667n);
    });

    it('should handle single participant as payer', () => {
      const participants = createParticipants([user1]);
      const splitShares = createSplitShares(participants, SplitType.EQUAL, [1n]);

      const state: Partial<AddExpenseState> = {
        amount: 10000n,
        participants,
        splitType: SplitType.EQUAL,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      expect(result.participants[0]?.amount).toBe(0n); // Payer pays and owes nothing
      expect(result.canSplitScreenClosed).toBe(true);
    });
  });

  describe('SplitType.PERCENTAGE', () => {
    it('should split amount by percentage', () => {
      const participants = createParticipants([user1, user2, user3]);
      const splitShares = createSplitShares(participants, SplitType.PERCENTAGE, [
        5000n /* Lines 153-154 omitted */,
        3000n /* Lines 154-155 omitted */,
        2000n /* Lines 155-156 omitted */,
      ]);

      const state: Partial<AddExpenseState> = {
        amount: 10000n,
        participants,
        splitType: SplitType.PERCENTAGE,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      expect(result.participants[0]?.amount).toBe(5000n); // Payer: -5000n + 10000n = 5000n
      expect(result.participants[1]?.amount).toBe(-3000n); // Owes 30%
      expect(result.participants[2]?.amount).toBe(-2000n); // Owes 20%
      expect(result.canSplitScreenClosed).toBe(true);
    });

    it('should mark incomplete when percentages do not sum to 100%', () => {
      const participants = createParticipants([user1, user2, user3]);
      const splitShares = createSplitShares(participants, SplitType.PERCENTAGE, [
        4000n /* Lines 175-176 omitted */,
        3000n /* Lines 176-177 omitted */,
        2000n /* Lines 177-178 omitted */,
      ]);

      const state: Partial<AddExpenseState> = {
        amount: 10000n,
        participants,
        splitType: SplitType.PERCENTAGE,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      expect(result.canSplitScreenClosed).toBe(false);
    });

    it('should handle 0% share participants', () => {
      const participants = createParticipants([user1, user2, user3]);
      const splitShares = createSplitShares(participants, SplitType.PERCENTAGE, [
        7000n /* Lines 194-195 omitted */,
        3000n /* Lines 195-196 omitted */,
        0n /* Lines 196-197 omitted */,
      ]);

      const state: Partial<AddExpenseState> = {
        amount: 10000n,
        participants,
        splitType: SplitType.PERCENTAGE,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      expect(result.participants[0]?.amount).toBe(3000n); // Payer: -7000n + 10000n
      expect(result.participants[1]?.amount).toBe(-3000n);
      expect(result.participants[2]?.amount).toBe(0n); // No share
    });
  });

  describe('SplitType.SHARE', () => {
    it('should split amount by shares', () => {
      const participants = createParticipants([user1, user2, user3]);
      const splitShares = createSplitShares(participants, SplitType.SHARE, [
        200n /* Lines 217-218 omitted */,
        100n /* Lines 218-219 omitted */,
        100n /* Lines 219-220 omitted */,
      ]);

      const state: Partial<AddExpenseState> = {
        amount: 12000n,
        participants,
        splitType: SplitType.SHARE,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      expect(result.participants[0]?.amount).toBe(6000n); // Payer: -6000n + 12000n = 6000n (50%)
      expect(result.participants[1]?.amount).toBe(-3000n); // 25%
      expect(result.participants[2]?.amount).toBe(-3000n); // 25%
      expect(result.canSplitScreenClosed).toBe(true);
    });

    it('should handle participants with 0 shares', () => {
      const participants = createParticipants([user1, user2, user3]);
      const splitShares = createSplitShares(participants, SplitType.SHARE, [
        300n /* Lines 239-240 omitted */,
        100n /* Lines 240-241 omitted */,
        0n /* Lines 241-242 omitted */,
      ]);

      const state: Partial<AddExpenseState> = {
        amount: 8000n,
        participants,
        splitType: SplitType.SHARE,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      expect(result.participants[0]?.amount).toBe(2000n); // Payer: -6000n + 8000n (75%)
      expect(result.participants[1]?.amount).toBe(-2000n); // 25%
      expect(result.participants[2]?.amount).toBe(0n); // No shares
    });

    it('should mark incomplete when no shares are assigned', () => {
      const participants = createParticipants([user1, user2, user3]);
      const splitShares = createSplitShares(participants, SplitType.SHARE, [0n, 0n, 0n]);

      const state: Partial<AddExpenseState> = {
        amount: 10000n,
        participants,
        splitType: SplitType.SHARE,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      expect(result.canSplitScreenClosed).toBe(false);
    });
  });

  describe('SplitType.EXACT', () => {
    it('should assign exact amounts to participants', () => {
      const participants = createParticipants([user1, user2, user3]);
      const splitShares = createSplitShares(participants, SplitType.EXACT, [
        4000n /* Lines 277-278 omitted */,
        3000n /* Lines 278-279 omitted */,
        3000n /* Lines 279-280 omitted */,
      ]);

      const state: Partial<AddExpenseState> = {
        amount: 10000n,
        participants,
        splitType: SplitType.EXACT,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      expect(result.participants[0]?.amount).toBe(6000n); // Payer: -4000n + 10000n
      expect(result.participants[1]?.amount).toBe(-3000n);
      expect(result.participants[2]?.amount).toBe(-3000n);
      expect(result.canSplitScreenClosed).toBe(true);
    });

    it('should mark incomplete when exact amounts do not sum to total', () => {
      const participants = createParticipants([user1, user2, user3]);
      const splitShares = createSplitShares(participants, SplitType.EXACT, [
        4000n /* Lines 299-300 omitted */,
        3000n /* Lines 300-301 omitted */,
        2000n /* Lines 301-302 omitted */,
      ]);

      const state: Partial<AddExpenseState> = {
        amount: 10000n,
        participants,
        splitType: SplitType.EXACT,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      expect(result.canSplitScreenClosed).toBe(false);
    });

    it('should handle undefined exact amounts as 0', () => {
      const participants = createParticipants([user1, user2, user3]);
      const splitShares = createSplitShares(participants, SplitType.EXACT, [
        10000n /* Lines 318-319 omitted */,
        0n /* Lines 319-320 omitted */,
        0n /* Lines 320-321 omitted */,
      ]);

      const state: Partial<AddExpenseState> = {
        amount: 10000n,
        participants,
        splitType: SplitType.EXACT,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      expect(result.participants[0]?.amount).toBe(0n); // Payer: -10000n + 10000n
      expect(result.participants[1]?.amount).toBe(0n);
      expect(result.participants[2]?.amount).toBe(0n);
    });
  });

  describe('SplitType.ADJUSTMENT', () => {
    it('should distribute remaining amount equally after adjustments', () => {
      const participants = createParticipants([user1, user2, user3]);
      const splitShares = createSplitShares(participants, SplitType.ADJUSTMENT, [
        1000n /* Lines 341-342 omitted */,
        -500n /* Lines 342-343 omitted */,
        0n /* Lines 343-344 omitted */,
      ]);

      const state: Partial<AddExpenseState> = {
        amount: 15000n,
        participants,
        splitType: SplitType.ADJUSTMENT,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      // Remaining after adjustments: 15000n - 1000n - (-500n) - 0n = 14500n
      // Split equally: 14500n / 3 = ~4833n each
      const baseShare = (15000n - 1000n - -500n - 0n) / 3n; // 4833n

      expect(result.participants[0]?.amount).toBe(9166n); // Payer adjustment (adjusted for rounding)
      expect(result.participants[1]?.amount).toBe(-(baseShare - 500n));
      expect(result.participants[2]?.amount).toBe(-baseShare);
    });

    it('should mark incomplete when adjustments exceed total amount', () => {
      const participants = createParticipants([user1, user2, user3]);
      const splitShares = createSplitShares(participants, SplitType.ADJUSTMENT, [
        8000n /* Lines 366-367 omitted */,
        5000n /* Lines 367-368 omitted */,
        0n,
      ]);

      const state: Partial<AddExpenseState> = {
        amount: 10000n,
        participants,
        splitType: SplitType.ADJUSTMENT,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      expect(result.canSplitScreenClosed).toBe(false);
    });
  });

  describe('Payer scenarios', () => {
    it('should handle different payers correctly', () => {
      const participants = createParticipants([user1, user2, user3]);
      const splitShares = createSplitShares(participants, SplitType.EQUAL, [1n, 1n, 1n]);

      const state: Partial<AddExpenseState> = {
        amount: 30000n,
        participants,
        splitType: SplitType.EQUAL,
        splitShares,
        paidBy: user2,
        expenseDate: new Date('2024-01-01'),
      };

      // Test with user2 as payer
      const result = calculateParticipantSplit(state as AddExpenseState);

      expect(result.participants[0]?.amount).toBe(-10000n); // Owes
      expect(result.participants[1]?.amount).toBe(20000n); // Payer: -10000n + 30000n
      expect(result.participants[2]?.amount).toBe(-10000n); // Owes
    });

    it('should handle when payer is not in participants list', () => {
      const participants = createParticipants([user1, user2, user3]);
      const splitShares = createSplitShares(participants, SplitType.EQUAL, [1n, 1n, 1n]);

      const externalPayer = createMockUser(4, 'David', 'david@example.com');

      const state: Partial<AddExpenseState> = {
        amount: 30000n,
        participants,
        splitType: SplitType.EQUAL,
        splitShares,
        paidBy: externalPayer,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      // All participants should owe their share but total balances to 0 due to penny adjustment
      expect(result.participants[0]?.amount).toBe(0n);
      expect(result.participants[1]?.amount).toBe(0n);
      expect(result.participants[2]?.amount).toBe(0n);
    });
  });

  describe('Balance verification', () => {
    it('should always maintain balance (total amounts sum to 0)', () => {
      const participants = createParticipants([user1, user2, user3]);
      const splitShares = createSplitShares(participants, SplitType.PERCENTAGE, [
        4000n, // 40%
        3500n, // 35%
        2500n, // 25%
      ]);

      const state: Partial<AddExpenseState> = {
        amount: 12345n,
        participants,
        splitType: SplitType.PERCENTAGE,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      const totalAmount = result.participants.reduce((sum, p) => sum + (p.amount ?? 0n), 0n);

      expect(totalAmount).toBe(0n);
    });

    it('should handle penny adjustments correctly', () => {
      const participants = createParticipants([user1, user2]);
      const splitShares = createSplitShares(participants, SplitType.EQUAL, [1n, 1n]);

      const state: Partial<AddExpenseState> = {
        amount: 1n,
        participants,
        splitType: SplitType.EQUAL,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      const result = calculateParticipantSplit(state as AddExpenseState);

      // One participant should get the penny
      const totalAmount = result.participants.reduce((sum, p) => sum + (p.amount ?? 0n), 0n);

      expect(totalAmount).toBe(0n);
      expect(result.participants.some((p) => -1n === p.amount)).toBe(true);
    });
  });
});

describe('calculateSplitShareBasedOnAmount', () => {
  describe('SplitType.EQUAL', () => {
    it('should set equal shares for participants with non-zero amounts', () => {
      const participants = createParticipants([user1, user2, user3], [5000n, 5000n, 0n]);
      const splitShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        splitShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(10000n, participants, SplitType.EQUAL, splitShares, user1);

      expect(splitShares[user1.id]![SplitType.EQUAL]).toBe(1n);
      expect(splitShares[user2.id]![SplitType.EQUAL]).toBe(1n);
      expect(splitShares[user3.id]![SplitType.EQUAL]).toBe(0n); // Zero amount
    });
  });

  describe('SplitType.PERCENTAGE', () => {
    it('should calculate percentage shares for regular participants', () => {
      const participants = createParticipants([user1, user2, user3], [-3000n, -2000n, -5000n]);
      const splitShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        splitShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(10000n, participants, SplitType.PERCENTAGE, splitShares);

      expect(splitShares[user1.id]![SplitType.PERCENTAGE]).toBe(3000n); // 30%
      expect(splitShares[user2.id]![SplitType.PERCENTAGE]).toBe(2000n); // 20%
      expect(splitShares[user3.id]![SplitType.PERCENTAGE]).toBe(5000n); // 50%
    });

    it('should calculate percentage shares when payer is specified', () => {
      const participants = createParticipants([user1, user2, user3], [8000n, -3000n, -5000n]);
      const splitShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        splitShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(
        10000n,
        participants,
        SplitType.PERCENTAGE,
        splitShares,
        user1,
      );

      // User1 is payer: paid 10000n but their amount is 8000n, so they owe 2000n (20%)
      expect(splitShares[user1.id]![SplitType.PERCENTAGE]).toBe(2000n); // 20%
      expect(splitShares[user2.id]![SplitType.PERCENTAGE]).toBe(3000n); // 30%
      expect(splitShares[user3.id]![SplitType.PERCENTAGE]).toBe(5000n); // 50%
    });

    it('should handle zero amount', () => {
      const participants = createParticipants([user1, user2, user3], [-3000n, -2000n, -5000n]);
      const splitShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        splitShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(0n, participants, SplitType.PERCENTAGE, splitShares);

      expect(splitShares[user1.id]![SplitType.PERCENTAGE]).toBe(0n);
      expect(splitShares[user2.id]![SplitType.PERCENTAGE]).toBe(0n);
      expect(splitShares[user3.id]![SplitType.PERCENTAGE]).toBe(0n);
    });
  });

  describe('SplitType.SHARE', () => {
    it.each([
      {
        scenario: 'the payer received the penny',
        amount: 7793n,
        balances: [4675n, -4675n],
        shares: [200n, 300n],
      },
      {
        scenario: 'the other participant received the penny',
        amount: 7793n,
        balances: [4676n, -4676n],
        shares: [200n, 300n],
      },
      {
        scenario: 'two participants received pennies',
        amount: 12002n,
        balances: [6001n, -3001n, -3000n],
        shares: [200n, 100n, 100n],
      },
      {
        scenario: 'a participant has no share',
        amount: 7793n,
        balances: [4675n, -4675n, 0n],
        shares: [200n, 300n, 0n],
      },
      {
        scenario: 'the payer has no share',
        amount: 7793n,
        balances: [7793n, -3118n, -4675n],
        shares: [0n, 200n, 300n],
      },
      {
        scenario: 'the payer has a zero net balance',
        amount: 7793n,
        balances: [0n, 0n],
        shares: [100n, 0n],
      },
      {
        scenario: 'penny-sized costs must remain positive',
        amount: 2n,
        balances: [1n, -1n],
        shares: [100n, 100n],
      },
    ])('recovers a simple ratio when $scenario (#727)', ({ amount, balances, shares }) => {
      const participants = createParticipants(
        [user1, user2, user3].slice(0, balances.length),
        balances,
      );
      const splitShares = createSplitShares(participants, SplitType.SHARE, []);

      calculateSplitShareBasedOnAmount(amount, participants, SplitType.SHARE, splitShares, user1);

      expect(
        participants.map((participant) => splitShares[participant.id]?.[SplitType.SHARE]),
      ).toEqual(shares);
      expect(participants.map((participant) => participant.amount)).toEqual(balances);
    });

    it('falls back to the exact ratio for a large search (#727)', () => {
      const costs = Array.from({ length: 1000 }, (_, index) => 1000000000000n + BigInt(index));
      const participants = createParticipants(
        costs.map((_, index) =>
          createMockUser(index + 1, `User ${index}`, `user${index}@example.com`),
        ),
        costs.map((cost) => -cost),
      );
      const splitShares = createSplitShares(participants, SplitType.SHARE, []);

      calculateSplitShareBasedOnAmount(
        costs.reduce((sum, cost) => sum + cost, 0n),
        participants,
        SplitType.SHARE,
        splitShares,
      );

      expect(
        participants.map((participant) => splitShares[participant.id]?.[SplitType.SHARE]),
      ).toEqual(costs.map((cost) => cost * 100n));
    });

    it('should calculate share values based on participant amounts', () => {
      const participants = createParticipants([user1, user2, user3], [-6000n, -3000n, -3000n]);
      const splitShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        splitShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(12000n, participants, SplitType.SHARE, splitShares);

      // Shares should be proportional: 6000:3000:3000 = 2:1:1
      // Multiplied by 100 and normalized
      expect(splitShares[user1.id]![SplitType.SHARE]).toBe(200n); // 2 shares * 100
      expect(splitShares[user2.id]![SplitType.SHARE]).toBe(100n); // 1 share * 100
      expect(splitShares[user3.id]![SplitType.SHARE]).toBe(100n); // 1 share * 100
    });

    it('should handle payer in share calculation', () => {
      const participants = createParticipants([user1, user2, user3], [6000n, -3000n, -3000n]);
      const splitShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        splitShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(12000n, participants, SplitType.SHARE, splitShares, user1);

      // User1 is payer: paid 12000n but their amount is 6000n, so they owe 6000n
      // Shares: 6000:3000:3000 = 2:1:1
      expect(splitShares[user1.id]![SplitType.SHARE]).toBe(200n);
      expect(splitShares[user2.id]![SplitType.SHARE]).toBe(100n);
      expect(splitShares[user3.id]![SplitType.SHARE]).toBe(100n);
    });

    it('should handle zero amount', () => {
      const participants = createParticipants([user1, user2, user3], [-6000n, -3000n, -3000n]);
      const splitShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        splitShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(0n, participants, SplitType.SHARE, splitShares);

      expect(splitShares[user1.id]![SplitType.SHARE]).toBe(0n);
      expect(splitShares[user2.id]![SplitType.SHARE]).toBe(0n);
      expect(splitShares[user3.id]![SplitType.SHARE]).toBe(0n);
    });
  });

  describe('SplitType.EXACT', () => {
    it('should set exact amounts for regular participants', () => {
      const participants = createParticipants([user1, user2, user3], [-4000n, -3000n, -3000n]);
      const splitShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        splitShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(10000n, participants, SplitType.EXACT, splitShares);

      expect(splitShares[user1.id]![SplitType.EXACT]).toBe(4000n);
      expect(splitShares[user2.id]![SplitType.EXACT]).toBe(3000n);
      expect(splitShares[user3.id]![SplitType.EXACT]).toBe(3000n);
    });

    it('should handle payer in exact calculation', () => {
      const participants = createParticipants([user1, user2, user3], [6000n, -3000n, -3000n]);
      const splitShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        splitShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(10000n, participants, SplitType.EXACT, splitShares, user1);

      // User1 is payer: paid 10000n but their amount is 6000n, so they owe 4000n
      expect(splitShares[user1.id]![SplitType.EXACT]).toBe(4000n);
      expect(splitShares[user2.id]![SplitType.EXACT]).toBe(3000n);
      expect(splitShares[user3.id]![SplitType.EXACT]).toBe(3000n);
    });

    it('should handle zero amounts', () => {
      const participants = createParticipants([user1, user2, user3], [0n, 0n, 0n]);
      const splitShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        splitShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(10000n, participants, SplitType.EXACT, splitShares);

      expect(splitShares[user1.id]![SplitType.EXACT]).toBe(0n);
      expect(splitShares[user2.id]![SplitType.EXACT]).toBe(0n);
      expect(splitShares[user3.id]![SplitType.EXACT]).toBe(0n);
    });
  });

  describe('SplitType.ADJUSTMENT', () => {
    it('should handle payer in adjustment calculation', () => {
      const participants = createParticipants([user1, user2, user3], [-9500n, -4500n, -5000n]);
      const splitShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        splitShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(
        15000n,
        participants,
        SplitType.ADJUSTMENT,
        splitShares,
        user1,
      );

      expect(splitShares[user1.id]![SplitType.ADJUSTMENT]).toBe(1000n);
      expect(splitShares[user2.id]![SplitType.ADJUSTMENT]).toBe(0n);
      expect(splitShares[user3.id]![SplitType.ADJUSTMENT]).toBe(500n);
    });

    it('should handle participants with zero amounts', () => {
      const participants = createParticipants([user1, user2, user3], [0n, -5000n, 0n]);
      const splitShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        splitShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(5000n, participants, SplitType.ADJUSTMENT, splitShares);

      // Only user2 has non-zero amount, so equal share = 5000n / 1 = 5000n
      // User2 owes 5000n vs 5000n = 0n adjustment
      expect(splitShares[user1.id]![SplitType.ADJUSTMENT]).toBe(-5000n); // 0 - 5000n
      expect(splitShares[user2.id]![SplitType.ADJUSTMENT]).toBe(0n); // 5000n - 5000n
      expect(splitShares[user3.id]![SplitType.ADJUSTMENT]).toBe(-5000n); // 0 - 5000n
    });
  });

  describe('Edge cases', () => {
    it('should handle empty participants array', () => {
      const participants: Participant[] = [];
      const splitShares: Record<number, Record<SplitType, bigint | undefined>> = {};

      calculateSplitShareBasedOnAmount(10000n, participants, SplitType.EQUAL, splitShares);

      // Should not throw an error and splitShares should remain empty
      expect(Object.keys(splitShares)).toHaveLength(0);
    });

    it('should handle when one participant owes entire amount', () => {
      const participants = createParticipants([user1, user2], [10000n, -10000n]);
      const splitShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        splitShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(10000n, participants, SplitType.EQUAL, splitShares, user1);

      expect(splitShares[user1.id]![SplitType.EQUAL]).toBe(0n);
      expect(splitShares[user2.id]![SplitType.EQUAL]).toBe(1n);
    });

    it('should handle self-payment (no money flow) scenario', () => {
      const participants = createParticipants([user1, user2, user3], [0n, 0n, 0n]);
      const splitShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        splitShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(10000n, participants, SplitType.EQUAL, splitShares, user1);

      expect(splitShares[user1.id]![SplitType.EQUAL]).toBe(1n);
      expect(splitShares[user2.id]![SplitType.EQUAL]).toBe(0n);
      expect(splitShares[user3.id]![SplitType.EQUAL]).toBe(0n);
    });

    it('should handle undefined paidBy', () => {
      const participants = createParticipants([user1, user2], [-5000n, -5000n]);
      const splitShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        splitShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(
        10000n,
        participants,
        SplitType.PERCENTAGE,
        splitShares,
        undefined,
      );

      expect(splitShares[user1.id]![SplitType.PERCENTAGE]).toBe(5000n);
      expect(splitShares[user2.id]![SplitType.PERCENTAGE]).toBe(5000n);
    });

    it('should handle all split types with same data', () => {
      const participants = createParticipants([user1, user2], [-6000n, -4000n]);

      Object.values(SplitType).forEach((splitType) => {
        if (splitType === SplitType.SETTLEMENT) {
          return;
        } // Skip settlement as it's not implemented

        const splitShares: Record<number, Record<SplitType, bigint | undefined>> = {};
        participants.forEach((p) => {
          splitShares[p.id] = initSplitShares();
        });

        // Should not throw for any split type
        expect(() => {
          calculateSplitShareBasedOnAmount(10000n, participants, splitType, splitShares);
        }).not.toThrow();
      });
    });
  });
});

// Integration tests for function reversibility
describe('Function Reversibility Tests', () => {
  describe('calculateParticipantSplit -> calculateSplitShareBasedOnAmount', () => {
    it('should properly reverse EQUAL split', () => {
      const participants = createParticipants([user1, user2, user3]);
      const originalShares = [1n, 1n, 1n];
      const splitShares = createSplitShares(participants, SplitType.EQUAL, originalShares);

      const state: Partial<AddExpenseState> = {
        amount: 15000n,
        participants,
        splitType: SplitType.EQUAL,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      // Apply split calculation
      const splitResult = calculateParticipantSplit(state as AddExpenseState);

      // Reverse the calculation
      const reversedShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        reversedShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(
        15000n,
        splitResult.participants,
        SplitType.EQUAL,
        reversedShares,
        user1,
      );

      // Check if we got back the original shares
      expect(reversedShares[user1.id]![SplitType.EQUAL]).toBe(originalShares[0]);
      expect(reversedShares[user2.id]![SplitType.EQUAL]).toBe(originalShares[1]);
      expect(reversedShares[user3.id]![SplitType.EQUAL]).toBe(originalShares[2]);
    });

    it('should properly reverse PERCENTAGE split', () => {
      const participants = createParticipants([user1, user2, user3]);
      const originalShares = [5000n, 3000n, 2000n]; // 50%, 30%, 20%
      const splitShares = createSplitShares(participants, SplitType.PERCENTAGE, originalShares);

      const state: Partial<AddExpenseState> = {
        amount: 20000n,
        participants,
        splitType: SplitType.PERCENTAGE,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      // Apply split calculation
      const splitResult = calculateParticipantSplit(state as AddExpenseState);

      // Reverse the calculation
      const reversedShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        reversedShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(
        20000n,
        splitResult.participants,
        SplitType.PERCENTAGE,
        reversedShares,
        user1,
      );

      // Check if we got back the original percentage shares
      expect(reversedShares[user1.id]![SplitType.PERCENTAGE]).toBe(originalShares[0]);
      expect(reversedShares[user2.id]![SplitType.PERCENTAGE]).toBe(originalShares[1]);
      expect(reversedShares[user3.id]![SplitType.PERCENTAGE]).toBe(originalShares[2]);
    });

    it('should properly reverse SHARE split', () => {
      const participants = createParticipants([user1, user2, user3]);
      const originalShares = [400n, 200n, 200n]; // 2:1:1 ratio
      const splitShares = createSplitShares(participants, SplitType.SHARE, originalShares);

      const state: Partial<AddExpenseState> = {
        amount: 16000n,
        participants,
        splitType: SplitType.SHARE,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      // Apply split calculation
      const splitResult = calculateParticipantSplit(state as AddExpenseState);

      // Reverse the calculation
      const reversedShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        reversedShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(
        16000n,
        splitResult.participants,
        SplitType.SHARE,
        reversedShares,
        user1,
      );

      // Check if we got back proportional shares (should maintain the 2:1:1 ratio)
      const ratio1 = Number(reversedShares[user1.id]![SplitType.SHARE]) / Number(originalShares[0]);
      const ratio2 = Number(reversedShares[user2.id]![SplitType.SHARE]) / Number(originalShares[1]);
      const ratio3 = Number(reversedShares[user3.id]![SplitType.SHARE]) / Number(originalShares[2]);

      // All ratios should be approximately equal (accounting for rounding)
      expect(Math.abs(ratio1 - ratio2)).toBeLessThan(0.1);
      expect(Math.abs(ratio2 - ratio3)).toBeLessThan(0.1);
    });

    it('should properly reverse EXACT split', () => {
      const participants = createParticipants([user1, user2, user3]);
      const originalShares = [6000n, 4000n, 2000n];
      const splitShares = createSplitShares(participants, SplitType.EXACT, originalShares);

      const state: Partial<AddExpenseState> = {
        amount: 12000n,
        participants,
        splitType: SplitType.EXACT,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      // Apply split calculation
      const splitResult = calculateParticipantSplit(state as AddExpenseState);

      // Reverse the calculation
      const reversedShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        reversedShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(
        12000n,
        splitResult.participants,
        SplitType.EXACT,
        reversedShares,
        user1,
      );

      // Check if we got back the original exact amounts
      expect(reversedShares[user1.id]![SplitType.EXACT]).toBe(originalShares[0]);
      expect(reversedShares[user2.id]![SplitType.EXACT]).toBe(originalShares[1]);
    });

    it('should handle ADJUSTMENT split reversal (known to have bugs)', () => {
      const participants = createParticipants([user1, user2, user3]);
      const originalShares = [1000n, 0n, 500n]; // Various adjustments
      const splitShares = createSplitShares(participants, SplitType.ADJUSTMENT, originalShares);

      const state: Partial<AddExpenseState> = {
        amount: 12300n,
        participants,
        splitType: SplitType.ADJUSTMENT,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      // Apply split calculation
      const splitResult = calculateParticipantSplit(state as AddExpenseState);

      // Reverse the calculation
      const reversedShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        reversedShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(
        12300n,
        splitResult.participants,
        SplitType.ADJUSTMENT,
        reversedShares,
        user1,
      );

      expect(reversedShares[user1.id]![SplitType.ADJUSTMENT]).toBe(originalShares[0]);
      expect(reversedShares[user2.id]![SplitType.ADJUSTMENT]).toBe(originalShares[1]);
      expect(reversedShares[user3.id]![SplitType.ADJUSTMENT]).toBe(originalShares[2]);
    });

    it('should handle edge case with zero amounts', () => {
      const participants = createParticipants([user1, user2, user3]);
      const originalShares = [1n, 1n, 0n]; // One participant excluded
      const splitShares = createSplitShares(participants, SplitType.EQUAL, originalShares);

      const state: Partial<AddExpenseState> = {
        amount: 10000n,
        participants,
        splitType: SplitType.EQUAL,
        splitShares,
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
      };

      // Apply split calculation
      const splitResult = calculateParticipantSplit(state as AddExpenseState);

      // Reverse the calculation
      const reversedShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        reversedShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(
        10000n,
        splitResult.participants,
        SplitType.EQUAL,
        reversedShares,
        user1,
      );

      // Check if we preserved the zero share
      expect(reversedShares[user1.id]![SplitType.EQUAL]).toBe(originalShares[0]);
      expect(reversedShares[user2.id]![SplitType.EQUAL]).toBe(originalShares[1]);
      expect(reversedShares[user3.id]![SplitType.EQUAL]).toBe(originalShares[2]);
    });

    it('should handle external payer scenario', () => {
      const participants = createParticipants([user1, user2, user3]);
      const originalShares = [1n, 1n, 1n];
      const splitShares = createSplitShares(participants, SplitType.EQUAL, originalShares);
      const externalPayer = createMockUser(4, 'External', 'external@example.com');

      const state: Partial<AddExpenseState> = {
        amount: 15000n,
        participants,
        splitType: SplitType.EQUAL,
        splitShares,
        paidBy: externalPayer,
        expenseDate: new Date('2024-01-01'),
      };

      // Apply split calculation with external payer
      const splitResult = calculateParticipantSplit(state as AddExpenseState);

      // Reverse the calculation
      const reversedShares: Record<number, Record<SplitType, bigint | undefined>> = {};
      participants.forEach((p) => {
        reversedShares[p.id] = initSplitShares();
      });

      calculateSplitShareBasedOnAmount(
        15000n,
        splitResult.participants,
        SplitType.EQUAL,
        reversedShares,
        externalPayer,
      );

      // With external payer, all participants have 0 amounts due to balance adjustment
      // So reversed shares should all be 0
      expect(reversedShares[user1.id]![SplitType.EQUAL]).toBe(0n);
      expect(reversedShares[user2.id]![SplitType.EQUAL]).toBe(0n);
      expect(reversedShares[user3.id]![SplitType.EQUAL]).toBe(0n);
    });
  });
});

describe('useAddExpenseStore share preservation on reopen (#727)', () => {
  const { actions } = useAddExpenseStore.getState();

  beforeEach(() => {
    actions.resetState();
  });

  it.each([
    {
      scenario: 'an evenly divisible 2:3 split',
      amount: 10000n,
      shares: [200n, 300n],
      expectedShares: [200n, 300n],
    },
    {
      scenario: 'the reported 77.93 expense split 2:3',
      amount: 7793n,
      shares: [200n, 300n],
      expectedShares: [200n, 300n],
    },
    {
      scenario: 'a 2:3 split requiring penny rounding',
      amount: 10001n,
      shares: [200n, 300n],
      expectedShares: [200n, 300n],
    },
    {
      scenario: 'a non-reduced 4:6 split',
      amount: 10000n,
      shares: [400n, 600n],
      expectedShares: [200n, 300n],
    },
  ])('recovers $scenario on reopen', ({ amount, shares, expectedShares }) => {
    actions.setCurrentUser(user1);
    actions.setParticipants(createParticipants([user1, user2]));
    actions.setExpenseDate(new Date('2024-01-01'));
    actions.setAmount(amount);
    actions.setSplitType(SplitType.SHARE);
    [user1, user2].forEach((user, index) => {
      actions.setSplitShare(SplitType.SHARE, user.id, shares[index] ?? 0n);
    });

    // Saving sends only monetary balances, not the entered share counts.
    const state = useAddExpenseStore.getState();
    const savedExpense = {
      amount: state.amount,
      splitType: state.splitType,
      expenseDate: state.expenseDate,
      participants: state.participants.map((participant) => ({
        userId: participant.id,
        amount: participant.amount!,
      })),
    };
    expect(
      savedExpense.participants.reduce((sum, participant) => sum + participant.amount, 0n),
    ).toBe(0n);

    // Leaving the page clears the draft. Reload in the same order as pages/add.tsx.
    actions.resetState();
    actions.setPaidBy(user1);
    actions.setAmount(savedExpense.amount);
    actions.setParticipants(
      createParticipants(
        savedExpense.participants.map(
          (participant) => [user1, user2].find((user) => user.id === participant.userId)!,
        ),
        savedExpense.participants.map((participant) => participant.amount),
      ),
      savedExpense.splitType,
    );
    actions.setExpenseDate(savedExpense.expenseDate);

    // Saving and reopening again should not cause the recovered ratio to drift.
    Array.from({ length: 3 }).forEach(() => {
      const reopened = useAddExpenseStore.getState();
      expect(
        reopened.participants.reduce((sum, participant) => sum + participant.amount!, 0n),
      ).toBe(0n);
      // SHARE inputs use hundredths: 200n and 300n display as 2 and 3 shares.
      expect(
        [user1, user2].map((user) => reopened.splitShares[user.id]?.[SplitType.SHARE]),
      ).toEqual(expectedShares);
      actions.setParticipants(reopened.participants, reopened.splitType);
    });
  });
});

// Regression test for #658: editing a negative expense must preserve the sign
describe('useAddExpenseStore sign preservation on edit (#658)', () => {
  const { toUIString } = getCurrencyHelpers({ locale: 'en-US', currency: 'USD' });
  const { actions } = useAddExpenseStore.getState();

  beforeEach(() => {
    actions.resetState();
  });

  it('loads a negative expense with the minus sign visible in amountStr', () => {
    actions.setAmount(-20000n);
    actions.setAmountStr(toUIString(-20000n, true, true));

    const state = useAddExpenseStore.getState();
    expect(state.amountStr).toBe('-200.00');
    expect(state.isNegative).toBe(true);
    expect(state.amount).toBe(20000n);
  });

  it('preserves the sign when the user edits digits without removing the minus', () => {
    actions.setAmount(-20000n);
    actions.setAmountStr(toUIString(-20000n, true, true));

    // Simulate the user changing -200.00 to -200.01 via the input
    actions.setAmountStr('-200.01');
    actions.setAmount(-20001n);

    const state = useAddExpenseStore.getState();
    expect(state.amountStr).toBe('-200.01');
    expect(state.isNegative).toBe(true);
    expect(state.amount).toBe(20001n);
  });

  it('flips the sign when the user deletes the minus and edits the value', () => {
    actions.setAmount(-20000n);
    actions.setAmountStr(toUIString(-20000n, true, true));

    // Simulate the user deleting the minus and changing the value to 200.01
    actions.setAmountStr('200.01');
    actions.setAmount(20001n);

    const state = useAddExpenseStore.getState();
    expect(state.amountStr).toBe('200.01');
    expect(state.isNegative).toBe(false);
    expect(state.amount).toBe(20001n);
  });
});

describe('editing percentage expenses (#764)', () => {
  const { actions } = useAddExpenseStore.getState();

  beforeEach(() => {
    actions.resetState();
    // Exercise the seeded penny allocation used when creating and reopening expenses.
    jest.mocked(shuffleArray).mockImplementation(jest.requireActual('~/utils/array').shuffleArray);
  });
  afterEach(() => {
    actions.resetState();
    jest.mocked(shuffleArray).mockImplementation(() => undefined);
  });

  it.each([
    { amount: 1100n, label: '11.00' },
    { amount: 11n, label: '0.11 (fractional-cent shares)' },
  ])('allows reopening and correcting a 70/30 split of $label', ({ amount }) => {
    const participants = createParticipants([user1, user2]);
    const created = calculateParticipantSplit({
      amount,
      participants,
      splitType: SplitType.PERCENTAGE,
      splitShares: createSplitShares(participants, SplitType.PERCENTAGE, [7000n, 3000n]),
      paidBy: user1,
      expenseDate: new Date('2024-01-01'),
      isNegative: false,
    });
    expect(created.canSplitScreenClosed).toBe(true);
    const savedBalances = created.participants.map((participant) => participant.amount);

    // Editing reconstructs percentages from the persisted monetary balances.
    useAddExpenseStore.setState({
      amount,
      paidBy: user1,
      expenseDate: created.expenseDate,
    });
    actions.setParticipants(created.participants, SplitType.PERCENTAGE);

    const reopened = useAddExpenseStore.getState();
    expect(reopened.canSplitScreenClosed).toBe(true);
    expect(
      reopened.participants.reduce(
        (total, participant) => total + (reopened.splitShares[participant.id]?.PERCENTAGE ?? 0n),
        0n,
      ),
    ).toBe(10000n);

    // Re-enter the original percentages using the same actions as the split form.
    actions.setSplitShare(SplitType.PERCENTAGE, user1.id, 7000n);
    actions.setSplitShare(SplitType.PERCENTAGE, user2.id, 3000n);
    const corrected = useAddExpenseStore.getState();
    expect(corrected.canSplitScreenClosed).toBe(true);
    expect(corrected.splitShares[user1.id]?.PERCENTAGE).toBe(7000n);
    expect(corrected.splitShares[user2.id]?.PERCENTAGE).toBe(3000n);
    expect(corrected.participants.map((participant) => participant.amount)).toEqual(savedBalances);

    actions.setParticipants(corrected.participants, SplitType.PERCENTAGE);
    expect(useAddExpenseStore.getState().canSplitScreenClosed).toBe(true);
    expect(
      useAddExpenseStore.getState().participants.map((participant) => participant.amount),
    ).toEqual(savedBalances);
  });
});

describe('server validation of client splits', () => {
  it('accepts persisted zero IDs from seeded databases', () => {
    expect(createExpenseSchema.safeParse(expenseInput(0, 1, { groupId: 0 })).success).toBe(true);
  });

  it.each([-1, 0.5, 2_147_483_648])('rejects invalid account ID %s', (id) => {
    expect(createExpenseSchema.safeParse(expenseInput(id, 1)).success).toBe(false);
  });

  it.each([
    [SplitType.EQUAL, [1n, 1n, 1n]],
    [SplitType.SHARE, [1n, 2n, 3n]],
    [SplitType.PERCENTAGE, [3333n, 3333n, 3334n]],
    [SplitType.EXACT, [34n, 33n, 33n]],
    [SplitType.ADJUSTMENT, [1n, 2n, 3n]],
  ] as const)(
    'accepts rounded %s splits and refunds produced by the client',
    (splitType, shares) => {
      const participants = createParticipants([user1, user2, user3]);
      const result = calculateParticipantSplit({
        amount: 100n,
        participants,
        splitType,
        splitShares: createSplitShares(participants, splitType, [...shares]),
        paidBy: user1,
        expenseDate: new Date('2024-01-01'),
        isNegative: false,
      });
      expect(result.canSplitScreenClosed).toBe(true);
      [1n, -1n].forEach((sign) => {
        expect(
          createExpenseSchema.safeParse(
            expenseInput(user1.id, user2.id, {
              amount: 100n * sign,
              splitType,
              participants: result.participants.map((p) => ({
                userId: p.id,
                amount: (p.amount ?? 0n) * sign,
              })),
            }),
          ).success,
        ).toBe(true);
      });
    },
  );
});
