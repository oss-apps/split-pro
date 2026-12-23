import { PendingSettlementStatus, SplitType } from '@prisma/client';

import { DEFAULT_CATEGORY } from '~/lib/category';
import { type StatisticsExpense, computeMemberTotals } from '~/lib/groupStatistics';

export const ACTIVE_PENDING_STATUSES = [
  PendingSettlementStatus.PENDING_PAYEE,
  PendingSettlementStatus.PENDING_TREASURER,
] as const satisfies readonly PendingSettlementStatus[];

export const LOCKED_PAYTO_PENDING_STATUSES = [
  PendingSettlementStatus.PENDING_PAYEE,
  PendingSettlementStatus.PENDING_TREASURER,
  PendingSettlementStatus.CONFIRMED,
] as const satisfies readonly PendingSettlementStatus[];

export interface BalanceViewRow {
  userId: number;
  currency: string;
  amount: bigint;
}

export interface UserNetBalance {
  userId: number;
  currency: string;
  netAmount: bigint;
}

export interface ActivePendingTransfer {
  payerId: number;
  payeeId: number;
  currency: string;
  amount: bigint;
  status: PendingSettlementStatus;
}

export interface HubSpokeTransfer {
  fromUserId: number;
  toUserId: number;
  currency: string;
  owedAmount: bigint;
  pendingAmount: bigint;
  remainingAmount: bigint;
}

export interface HubSpokeCurrencySummary {
  currency: string;
  totalIncomingOwed: bigint;
  totalIncomingPending: bigint;
  totalIncomingRemaining: bigint;
  totalPayoutOwed: bigint;
  totalPayoutPending: bigint;
  totalPayoutRemaining: bigint;
}

const transferKey = (payerId: number, payeeId: number, currency: string) =>
  `${payerId}:${payeeId}:${currency}`;

const userCurrencyKey = (userId: number, currency: string) => `${userId}:${currency}`;

/**
 * Sums BalanceView rows into a net balance per `(userId, currency)` strictly in BigInt.
 * Positive `netAmount` means the user is owed money; negative means the user owes money.
 */
export const computeNetBalancesFromBalanceView = (
  balanceRows: readonly BalanceViewRow[],
): UserNetBalance[] => {
  const totals = new Map<string, UserNetBalance>();

  balanceRows.forEach((row) => {
    const key = userCurrencyKey(row.userId, row.currency);
    const existing = totals.get(key);
    if (existing) {
      existing.netAmount += row.amount;
      return;
    }
    totals.set(key, {
      userId: row.userId,
      currency: row.currency,
      netAmount: row.amount,
    });
  });

  return [...totals.values()];
};

/**
 * Computes net balances (`paid - share`) per `(userId, currency)` directly from expenses
 * (including confirmed `SplitType.SETTLEMENT` expenses), strictly in BigInt.
 */
export const computeNetBalancesFromExpenses = (
  expenses: readonly StatisticsExpense[],
): UserNetBalance[] =>
  computeMemberTotals([...expenses]).map(({ userId, currency, paid, share }) => ({
    userId,
    currency,
    netAmount: paid - share,
  }));

/**
 * Returns true when every user's net balance in every currency is strictly `0n`.
 */
export const areAllNetBalancesZero = (balanceRows: readonly BalanceViewRow[]): boolean =>
  computeNetBalancesFromBalanceView(balanceRows).every((entry) => 0n === entry.netAmount);

/**
 * Aggregates active pending settlements (`PENDING_PAYEE` and `PENDING_TREASURER`)
 * by `(payerId, payeeId, currency)` strictly in BigInt.
 */
export const computeActivePendingTotals = (
  pendingSettlements: readonly ActivePendingTransfer[],
): Map<string, bigint> => {
  const totals = new Map<string, bigint>();

  pendingSettlements
    .filter((settlement) =>
      (ACTIVE_PENDING_STATUSES as readonly PendingSettlementStatus[]).includes(settlement.status),
    )
    .forEach((settlement) => {
      const key = transferKey(settlement.payerId, settlement.payeeId, settlement.currency);
      totals.set(key, (totals.get(key) ?? 0n) + settlement.amount);
    });

  return totals;
};

/**
 * Computes hub-and-spoke transfers per currency routed through `payToUserId`,
 * enriched with active pending and remaining BigInt amounts.
 */
export const computeHubAndSpokeTransfers = (
  netBalances: readonly UserNetBalance[],
  payToUserId: number,
  pendingSettlements: readonly ActivePendingTransfer[] = [],
): HubSpokeTransfer[] => {
  const pendingTotals = computeActivePendingTotals(pendingSettlements);

  return netBalances
    .filter((entry) => entry.userId !== payToUserId && 0n !== entry.netAmount)
    .map((entry) => {
      const isIncoming = 0n > entry.netAmount;
      const fromUserId = isIncoming ? entry.userId : payToUserId;
      const toUserId = isIncoming ? payToUserId : entry.userId;
      const owedAmount = isIncoming ? -entry.netAmount : entry.netAmount;
      const pendingAmount =
        pendingTotals.get(transferKey(fromUserId, toUserId, entry.currency)) ?? 0n;
      const remainingAmount = owedAmount > pendingAmount ? owedAmount - pendingAmount : 0n;

      return {
        fromUserId,
        toUserId,
        currency: entry.currency,
        owedAmount,
        pendingAmount,
        remainingAmount,
      };
    })
    .sort((a, b) => {
      const currencyCmp = a.currency.localeCompare(b.currency);
      if (0 !== currencyCmp) {
        return currencyCmp;
      }
      const aIncoming = a.toUserId === payToUserId ? 0 : 1;
      const bIncoming = b.toUserId === payToUserId ? 0 : 1;
      if (aIncoming !== bIncoming) {
        return aIncoming - bIncoming;
      }
      if (b.owedAmount !== a.owedAmount) {
        return b.owedAmount > a.owedAmount ? 1 : -1;
      }
      if (a.fromUserId !== b.fromUserId) {
        return a.fromUserId - b.fromUserId;
      }
      return a.toUserId - b.toUserId;
    });
};

/**
 * Summarizes incoming (members -> payTo) vs payout (payTo -> net buyers) totals per currency.
 */
export const summarizeHubAndSpokeTransfers = (
  transfers: readonly HubSpokeTransfer[],
  payToUserId: number,
): HubSpokeCurrencySummary[] => {
  const summaries = new Map<string, HubSpokeCurrencySummary>();

  transfers.forEach((transfer) => {
    const summary = summaries.get(transfer.currency) ?? {
      currency: transfer.currency,
      totalIncomingOwed: 0n,
      totalIncomingPending: 0n,
      totalIncomingRemaining: 0n,
      totalPayoutOwed: 0n,
      totalPayoutPending: 0n,
      totalPayoutRemaining: 0n,
    };

    if (transfer.toUserId === payToUserId) {
      summary.totalIncomingOwed += transfer.owedAmount;
      summary.totalIncomingPending += transfer.pendingAmount;
      summary.totalIncomingRemaining += transfer.remainingAmount;
    } else {
      summary.totalPayoutOwed += transfer.owedAmount;
      summary.totalPayoutPending += transfer.pendingAmount;
      summary.totalPayoutRemaining += transfer.remainingAmount;
    }

    summaries.set(transfer.currency, summary);
  });

  return [...summaries.values()].sort((a, b) => a.currency.localeCompare(b.currency));
};

/**
 * Builds the exact Prisma `expense.create` payload for a native SplitPro `SETTLEMENT` row
 * matching `src/lib/settlement.ts` and `BalanceView.sql` sign conventions.
 */
export const buildNativeSettlementExpenseData = ({
  groupId,
  payerId,
  payeeId,
  amount,
  currency,
  addedBy,
  proofFileKey,
  name = 'Settle up',
}: {
  groupId: number;
  payerId: number;
  payeeId: number;
  amount: bigint;
  currency: string;
  addedBy: number;
  proofFileKey?: string | null;
  name?: string;
}) => ({
  groupId,
  paidBy: payerId,
  addedBy,
  name,
  category: DEFAULT_CATEGORY,
  amount,
  splitType: SplitType.SETTLEMENT,
  currency,
  fileKey: proofFileKey ?? null,
  expenseParticipants: {
    create: [
      { userId: payerId, amount },
      { userId: payeeId, amount: -amount },
    ],
  },
});
