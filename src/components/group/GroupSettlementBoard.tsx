import NumberFlow from '@number-flow/react';
import { GroupSettlementStatus } from '@prisma/client';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Lock,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import React, { useState } from 'react';

import { SettleDrawer, type SettleTransferTarget } from '~/components/Settlement/SettleDrawer';
import { EntityAvatar } from '~/components/ui/avatar';
import { Button } from '~/components/ui/button';
import { useTranslationWithUtils } from '~/hooks/useTranslationWithUtils';
import { CURRENCIES, parseCurrencyCode } from '~/lib/currency';
import { cn } from '~/lib/utils';
import { type RouterOutputs } from '~/utils/api';

type SettlementPlan = RouterOutputs['settlement']['getGroupSettlementPlan'];
type TransferItem = SettlementPlan['transfers'][number];

interface GroupSettlementBoardProps {
  groupId: number;
  currentUserId: number;
  plan?: SettlementPlan;
  isArchived: boolean;
}

const bigIntToDisplayNumber = (amount: bigint, currency: string): number => {
  const code = parseCurrencyCode(currency);
  const digits = CURRENCIES[code].decimalDigits;
  const negative = 0n > amount;
  const abs = negative ? -amount : amount;
  if (0 === digits) {
    return Number(negative ? -abs : abs);
  }
  const divisor = 10n ** BigInt(digits);
  const major = abs / divisor;
  const minor = (abs % divisor).toString().padStart(digits, '0');
  return Number(`${negative ? '-' : ''}${major.toString()}.${minor}`);
};

const cyclePhaseMeta = (status: GroupSettlementStatus) => {
  switch (status) {
    case GroupSettlementStatus.OPEN:
      return {
        label: 'Adding Bills',
        className: 'border-sky-400/35 bg-sky-400/15 text-sky-200',
      };
    case GroupSettlementStatus.SETTLING:
      return {
        label: 'Settling Open',
        className: 'border-amber-400/40 bg-amber-400/15 text-amber-200',
      };
    case GroupSettlementStatus.CLOSED:
      return {
        label: 'Closed',
        className: 'border-emerald-400/40 bg-emerald-400/15 text-emerald-200',
      };
    default:
      return {
        label: 'Adding Bills',
        className: 'border-sky-400/35 bg-sky-400/15 text-sky-200',
      };
  }
};

export const GroupSettlementBoard: React.FC<GroupSettlementBoardProps> = ({
  groupId,
  currentUserId,
  plan,
  isArchived,
}) => {
  const { getCurrencyHelpersCached } = useTranslationWithUtils();
  const [activeTransfer, setActiveTransfer] = useState<SettleTransferTarget | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  if (!plan) {
    return null;
  }

  const phase = cyclePhaseMeta(plan.settlementStatus);
  const isPayToViewer = null !== plan.payToUserId && plan.payToUserId === currentUserId;
  const isSettling = GroupSettlementStatus.SETTLING === plan.settlementStatus && !isArchived;

  // Compute current user's net hub-and-spoke balance per currency strictly in BigInt.
  const myNetByCurrency = new Map<string, bigint>();
  plan.transfers.forEach((transfer) => {
    if (transfer.fromUserId === currentUserId) {
      myNetByCurrency.set(
        transfer.currency,
        (myNetByCurrency.get(transfer.currency) ?? 0n) - transfer.owedAmount,
      );
    } else if (transfer.toUserId === currentUserId) {
      myNetByCurrency.set(
        transfer.currency,
        (myNetByCurrency.get(transfer.currency) ?? 0n) + transfer.owedAmount,
      );
    }
  });

  const primaryNetEntry = [...myNetByCurrency.entries()][0] ?? null;
  const primaryCurrency = primaryNetEntry?.[0] ?? plan.summary[0]?.currency ?? 'USD';
  const primaryNetAmount = primaryNetEntry?.[1] ?? 0n;

  // Overall settlement progress strictly in BigInt.
  const totalOwedAll = plan.transfers.reduce((sum, t) => sum + t.owedAmount, 0n);
  const totalPendingAll = plan.transfers.reduce((sum, t) => sum + t.pendingAmount, 0n);
  const totalRemainingAll = plan.transfers.reduce((sum, t) => sum + t.remainingAmount, 0n);
  const confirmedCount = plan.pendingSettlements.filter((p) => 'CONFIRMED' === p.status).length;
  const progressPercent =
    0n === totalOwedAll
      ? GroupSettlementStatus.OPEN === plan.settlementStatus && 0 === confirmedCount
        ? 0
        : 100
      : Number(((totalOwedAll - totalRemainingAll) * 100n) / totalOwedAll);

  const incomingTransfers = plan.transfers.filter((t) => 'INCOMING' === t.direction);
  const payoutTransfers = plan.transfers.filter((t) => 'PAYOUT' === t.direction);

  const handleOpenSettle = (transfer: TransferItem) => {
    setActiveTransfer({
      fromUserId: transfer.fromUserId,
      toUserId: transfer.toUserId,
      currency: transfer.currency,
      owedAmount: transfer.owedAmount,
      pendingAmount: transfer.pendingAmount,
      remainingAmount: transfer.remainingAmount,
      toUser: transfer.toUser,
    });
    setDrawerOpen(true);
  };

  const renderTransferRow = (transfer: TransferItem) => {
    const helper = getCurrencyHelpersCached(transfer.currency);
    const fromName =
      transfer.fromUserId === currentUserId
        ? 'You'
        : (transfer.fromUser?.name ?? transfer.fromUser?.email ?? `User #${transfer.fromUserId}`);
    const toName =
      transfer.toUserId === currentUserId
        ? 'You'
        : (transfer.toUser?.name ?? transfer.toUser?.email ?? `User #${transfer.toUserId}`);
    const counterparty =
      transfer.fromUserId === currentUserId ? transfer.toUser : transfer.fromUser;
    const isIncoming = 'INCOMING' === transfer.direction;
    const canSettle =
      isSettling && transfer.fromUserId === currentUserId && 0n < transfer.remainingAmount;

    return (
      <div
        key={`${transfer.fromUserId}-${transfer.toUserId}-${transfer.currency}`}
        className="liquid-row flex flex-col gap-3 rounded-2xl p-3.5 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex min-w-0 items-center gap-3">
          <EntityAvatar entity={counterparty} size={36} />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-medium text-slate-100">
              {isIncoming ? (
                <ArrowDownLeft className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              ) : (
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              )}
              <span className="truncate">
                {fromName} → {toName}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-400">
              <span>Owed {helper.toUIString(transfer.owedAmount)}</span>
              {0n < transfer.pendingAmount ? (
                <span className="text-amber-300">
                  Pending {helper.toUIString(transfer.pendingAmount)}
                </span>
              ) : null}
              <span className="font-semibold text-slate-200">
                Remaining {helper.toUIString(transfer.remainingAmount)}
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2">
          {canSettle ? (
            <Button size="sm" onClick={() => handleOpenSettle(transfer)}>
              Settle
            </Button>
          ) : GroupSettlementStatus.OPEN === plan.settlementStatus &&
            transfer.fromUserId === currentUserId ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-[11px] text-slate-400">
              <Lock className="h-3 w-3" />
              Treasurer is still adding bills
            </span>
          ) : 0n === transfer.remainingAmount && 0n < transfer.pendingAmount ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/15 px-2.5 py-1 text-[11px] font-medium text-amber-200">
              <Clock className="h-3 w-3" />
              Awaiting confirmation
            </span>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Bento Hero Balance Card */}
      <div className="liquid-surface rounded-3xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{
                backgroundColor: plan.accentColor,
                boxShadow: `0 0 12px ${plan.accentColor}`,
              }}
            />
            <span className="text-xs font-medium tracking-wide text-slate-400 uppercase">
              Your Hub Balance
            </span>
          </div>
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold',
              phase.className,
            )}
          >
            {phase.label}
          </span>
        </div>

        <div className="mt-3 flex flex-wrap items-baseline justify-between gap-3">
          <div>
            {0n === primaryNetAmount ? (
              <div className="flex items-center gap-2 text-2xl font-bold text-emerald-300 sm:text-3xl">
                <CheckCircle2 className="h-6 w-6" />
                Settled Up
              </div>
            ) : (
              <div
                className={cn(
                  'text-3xl font-bold tracking-tight sm:text-4xl',
                  0n < primaryNetAmount ? 'text-emerald-300' : 'text-rose-300',
                )}
              >
                <NumberFlow
                  value={bigIntToDisplayNumber(primaryNetAmount, primaryCurrency)}
                  format={{
                    style: 'currency',
                    currency: parseCurrencyCode(primaryCurrency),
                    signDisplay: 'exceptZero',
                  }}
                />
              </div>
            )}
            <p className="mt-1 text-xs text-slate-400">
              {0n < primaryNetAmount
                ? 'You are owed in this cycle'
                : 0n > primaryNetAmount
                  ? 'You owe toward the Pay-To hub'
                  : 'Zero net balance across this group'}
            </p>
          </div>

          <div className="flex flex-col items-end gap-1 text-xs">
            {plan.payToUser ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.12] bg-white/[0.06] px-3 py-1 text-slate-200">
                <Wallet className="h-3.5 w-3.5 text-amber-300" />
                Pay-To: {plan.payToUser.name ?? plan.payToUser.email}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.04] px-3 py-1 text-slate-400">
                <ShieldCheck className="h-3.5 w-3.5 text-sky-400" />
                Pay-To not selected yet
              </span>
            )}
          </div>
        </div>

        {/* Live Settlement Progress Bar */}
        <div className="mt-4 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Cycle Settlement Progress</span>
            <span className="font-semibold text-slate-200">{progressPercent}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${progressPercent}%`,
                backgroundColor:
                  100 === progressPercent ? '#34d399' : plan.accentColor || '#38bdf8',
              }}
            />
          </div>
          {0n < totalPendingAll ? (
            <p className="text-[11px] text-amber-300">
              Pending confirmations in progress — balances update once treasurer confirms.
            </p>
          ) : null}
        </div>
      </div>

      {/* Hub-and-Spoke Transfer List */}
      {null !== plan.payToUserId ? (
        <div className="space-y-3">
          {0 === plan.transfers.length ? (
            <div className="liquid-row rounded-2xl p-4 text-center text-xs text-slate-400">
              All hub-and-spoke balances are settled.
            </div>
          ) : isPayToViewer ? (
            <>
              <div className="space-y-2">
                <div className="flex items-center justify-between px-1 text-xs font-semibold text-slate-300">
                  <span>Incoming from Mates</span>
                  <span className="text-slate-400">{incomingTransfers.length}</span>
                </div>
                {0 === incomingTransfers.length ? (
                  <div className="liquid-row rounded-2xl p-3 text-xs text-slate-500">
                    No incoming transfers remaining.
                  </div>
                ) : (
                  <div className="space-y-2">{incomingTransfers.map(renderTransferRow)}</div>
                )}
              </div>

              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between px-1 text-xs font-semibold text-slate-300">
                  <span>Payouts to Other Buyers</span>
                  <span className="text-slate-400">{payoutTransfers.length}</span>
                </div>
                {0 === payoutTransfers.length ? (
                  <div className="liquid-row rounded-2xl p-3 text-xs text-slate-500">
                    No payouts owed to other buyers.
                  </div>
                ) : (
                  <div className="space-y-2">{payoutTransfers.map(renderTransferRow)}</div>
                )}
              </div>
            </>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between px-1 text-xs font-semibold text-slate-300">
                <span>Hub-and-Spoke Settlement Plan</span>
                <span className="text-slate-400">{plan.transfers.length} transfers</span>
              </div>
              {plan.transfers.map(renderTransferRow)}
            </div>
          )}
        </div>
      ) : (
        <div className="liquid-row flex items-center gap-2 rounded-2xl p-3.5 text-xs text-slate-400">
          <Lock className="h-4 w-4 shrink-0 text-sky-400" />
          <span>
            {GroupSettlementStatus.OPEN === plan.settlementStatus
              ? 'Treasurer is still adding bills. Hub-and-spoke settlement transfers will unlock once the treasurer selects a Pay-To recipient in Group Settings.'
              : 'Select a Pay-To recipient in Group Settings to view hub-and-spoke transfers.'}
          </span>
        </div>
      )}

      <SettleDrawer
        key={`${activeTransfer?.fromUserId ?? 'none'}-${activeTransfer?.toUserId ?? 'none'}-${activeTransfer?.currency ?? ''}-${drawerOpen ? 'open' : 'closed'}`}
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        groupId={groupId}
        transfer={activeTransfer}
        isPayeeAlsoTreasurer={activeTransfer?.toUserId === plan.treasurerId}
      />
    </div>
  );
};
