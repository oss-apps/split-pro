import { PendingSettlementStatus } from '@prisma/client';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Image as ImageIcon,
  Search,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { motion } from 'motion/react';
import Head from 'next/head';
import Link from 'next/link';
import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';

import MainLayout from '~/components/Layout/MainLayout';
import { SettlementStepper } from '~/components/Settlement/SettlementStepper';
import { EntityAvatar } from '~/components/ui/avatar';
import { Button } from '~/components/ui/button';
import { AppDrawer } from '~/components/ui/drawer';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { useTranslationWithUtils } from '~/hooks/useTranslationWithUtils';
import { parseCurrencyCode } from '~/lib/currency';
import { cn } from '~/lib/utils';
import { useAmbientStore } from '~/store/ambientStore';
import { type NextPageWithUser } from '~/types';
import { type RouterOutputs, api } from '~/utils/api';
import { withI18nStaticProps } from '~/utils/i18n/server';
import { toImageSrc } from '~/utils/imageUpload';

type QueueTab = 'action' | 'waiting' | 'history';
type QueueItem = RouterOutputs['settlement']['listMyQueue'][number];

const isHistoryStatus = (status: PendingSettlementStatus) =>
  PendingSettlementStatus.CONFIRMED === status ||
  PendingSettlementStatus.REJECTED === status ||
  PendingSettlementStatus.CANCELED === status;

const needsUserAction = (item: QueueItem, userId: number) =>
  (PendingSettlementStatus.PENDING_PAYEE === item.status && item.payeeId === userId) ||
  (PendingSettlementStatus.PENDING_TREASURER === item.status && item.treasurerId === userId);

const getStatusBadge = (status: PendingSettlementStatus) => {
  switch (status) {
    case PendingSettlementStatus.PENDING_PAYEE:
      return {
        label: 'Awaiting Pay-To',
        className: 'border-amber-400/30 bg-amber-400/15 text-amber-200',
      };
    case PendingSettlementStatus.PENDING_TREASURER:
      return {
        label: 'Awaiting Treasurer',
        className: 'border-sky-400/30 bg-sky-400/15 text-sky-200',
      };
    case PendingSettlementStatus.CONFIRMED:
      return {
        label: 'Confirmed',
        className: 'border-emerald-400/30 bg-emerald-400/15 text-emerald-200',
      };
    case PendingSettlementStatus.REJECTED:
      return {
        label: 'Rejected',
        className: 'border-rose-400/30 bg-rose-400/15 text-rose-200',
      };
    case PendingSettlementStatus.CANCELED:
    default:
      return {
        label: 'Canceled',
        className: 'border-white/[0.14] bg-white/[0.06] text-slate-300',
      };
  }
};

const PendingPage: NextPageWithUser = ({ user }) => {
  const { getCurrencyHelpersCached, toUIDate } = useTranslationWithUtils();
  const setPreset = useAmbientStore((s) => s.setPreset);
  const resetAmbient = useAmbientStore((s) => s.resetAmbient);

  const utils = api.useUtils();
  const queueQuery = api.settlement.listMyQueue.useQuery();
  const confirmReceivedMutation = api.settlement.confirmReceived.useMutation();
  const treasurerConfirmMutation = api.settlement.treasurerConfirm.useMutation();
  const cancelMutation = api.settlement.cancel.useMutation();
  const rejectMutation = api.settlement.reject.useMutation();

  const [activeTab, setActiveTab] = useState<QueueTab>('action');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<QueueItem | null>(null);
  const [rejectionNote, setRejectionNote] = useState('');

  const items = queueQuery.data ?? [];

  const actionItems = items.filter((item) => needsUserAction(item, user.id));
  const waitingItems = items.filter(
    (item) => !isHistoryStatus(item.status) && !needsUserAction(item, user.id),
  );
  const historyItems = items.filter((item) => isHistoryStatus(item.status));

  useEffect(() => {
    if (0 < actionItems.length) {
      setPreset('pending');
    } else if (0 === waitingItems.length) {
      setPreset('settled');
    } else {
      setPreset('default');
    }
    return () => {
      resetAmbient();
    };
  }, [actionItems.length, waitingItems.length, setPreset, resetAmbient]);

  const tabItems =
    'action' === activeTab ? actionItems : 'waiting' === activeTab ? waitingItems : historyItems;

  const trimmedSearch = searchQuery.trim().toLowerCase();
  const filteredItems =
    '' === trimmedSearch
      ? tabItems
      : tabItems.filter((item) => {
          const searchable = [
            item.groupName,
            item.payer.name ?? '',
            item.payer.email ?? '',
            item.payee.name ?? '',
            item.payee.email ?? '',
            item.currency,
            item.rejectionNote ?? '',
          ]
            .join(' ')
            .toLowerCase();
          return searchable.includes(trimmedSearch);
        });

  const invalidateSettlementQueries = async (groupId: number) => {
    await Promise.all([
      utils.settlement.listMyQueue.invalidate(),
      utils.settlement.getGroupSettlementPlan.invalidate({ groupId }),
      utils.group.getGroupDetails.invalidate({ groupId }),
      utils.group.getAllGroupsWithBalances.invalidate(),
    ]);
  };

  const handleConfirmReceived = async (item: QueueItem) => {
    setBusyId(item.id);
    try {
      const updated = await confirmReceivedMutation.mutateAsync({ settlementId: item.id });
      await invalidateSettlementQueries(item.groupId);
      if (PendingSettlementStatus.CONFIRMED === updated.status) {
        toast.success('Payment confirmed & settlement closed');
      } else {
        toast.success('Receipt confirmed — sent to treasurer for final close');
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to confirm receipt');
    } finally {
      setBusyId(null);
    }
  };

  const handleTreasurerConfirm = async (item: QueueItem) => {
    setBusyId(item.id);
    try {
      await treasurerConfirmMutation.mutateAsync({ settlementId: item.id });
      await invalidateSettlementQueries(item.groupId);
      toast.success('Settlement confirmed & posted to ledger');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to close settlement');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancel = async (item: QueueItem) => {
    setBusyId(item.id);
    try {
      await cancelMutation.mutateAsync({ settlementId: item.id });
      await invalidateSettlementQueries(item.groupId);
      toast.success('Pending settlement canceled');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to cancel settlement');
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenReject = (item: QueueItem) => {
    setRejectTarget(item);
    setRejectionNote('');
  };

  const handleSubmitReject = async () => {
    if (!rejectTarget) {
      return;
    }
    setBusyId(rejectTarget.id);
    try {
      await rejectMutation.mutateAsync({
        settlementId: rejectTarget.id,
        rejectionNote: rejectionNote.trim() || undefined,
      });
      await invalidateSettlementQueries(rejectTarget.groupId);
      toast.success('Settlement rejected');
      setRejectTarget(null);
      setRejectionNote('');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to reject settlement');
    } finally {
      setBusyId(null);
    }
  };

  const tabs: { id: QueueTab; label: string; count: number }[] = [
    { id: 'action', label: 'Action Needed', count: actionItems.length },
    { id: 'waiting', label: 'Waiting', count: waitingItems.length },
    { id: 'history', label: 'History', count: historyItems.length },
  ];

  const isAnyMutating =
    confirmReceivedMutation.isPending ||
    treasurerConfirmMutation.isPending ||
    cancelMutation.isPending ||
    rejectMutation.isPending;

  return (
    <>
      <Head>
        <title>Pending Settlements</title>
      </Head>
      <MainLayout title="Pending" loading={queueQuery.isPending}>
        <div className="mt-4 flex flex-col gap-4 pb-8">
          {/* Hero Summary + Segmented Controls */}
          <div className="liquid-surface rounded-3xl p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-medium tracking-wider text-slate-400 uppercase">
                  3-Step Approval Queue
                </p>
                <h2 className="mt-0.5 text-lg font-semibold text-slate-100">
                  {0 < actionItems.length
                    ? `${actionItems.length} item${1 === actionItems.length ? '' : 's'} need your action`
                    : 0 < waitingItems.length
                      ? `${waitingItems.length} transfer${1 === waitingItems.length ? '' : 's'} in progress`
                      : 'All settlements caught up'}
                </h2>
              </div>
              <div
                className={cn(
                  'flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border',
                  0 < actionItems.length
                    ? 'border-amber-400/35 bg-amber-400/15 text-amber-300'
                    : 'border-emerald-400/35 bg-emerald-400/15 text-emerald-300',
                )}
              >
                {0 < actionItems.length ? (
                  <Clock className="h-5 w-5" />
                ) : (
                  <CheckCircle2 className="h-5 w-5" />
                )}
              </div>
            </div>

            {/* Segmented Liquid Glass Tabs */}
            <div
              className="mt-4 grid grid-cols-3 gap-1 rounded-2xl border border-white/[0.1] bg-black/25 p-1"
              role="tablist"
              aria-label="Settlement queue filter"
            >
              {tabs.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveTab(tab.id)}
                    className={cn(
                      'relative flex items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs font-medium transition-colors',
                      isActive ? 'text-white' : 'text-slate-400 hover:text-slate-200',
                    )}
                  >
                    {isActive ? (
                      <motion.span
                        layoutId="pending-queue-tab"
                        transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                        className="absolute inset-0 rounded-xl border border-white/[0.18] bg-white/[0.12] shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]"
                      />
                    ) : null}
                    <span className="relative z-10 truncate">{tab.label}</span>
                    <span
                      className={cn(
                        'relative z-10 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums',
                        'action' === tab.id && 0 < tab.count
                          ? 'bg-amber-400/25 text-amber-200'
                          : isActive
                            ? 'bg-white/[0.16] text-white'
                            : 'bg-white/[0.06] text-slate-400',
                      )}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Fast Search Input */}
            <div className="relative mt-3">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by member, group, or currency..."
                className="h-9 pr-8 pl-9 text-xs"
                aria-label="Search pending settlements"
              />
              {'' !== searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-0.5 text-slate-400 hover:text-white"
                  aria-label="Clear search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          </div>

          {/* Queue List — lightweight .liquid-row cards for smooth 50-item scrolling */}
          {0 === filteredItems.length ? (
            <div className="liquid-row flex flex-col items-center gap-3 rounded-3xl px-6 py-10 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/[0.1] bg-white/[0.04] text-slate-400">
                {'action' === activeTab ? (
                  <CheckCircle2 className="h-6 w-6 text-emerald-400" />
                ) : (
                  <Clock className="h-6 w-6 text-slate-400" />
                )}
              </div>
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-200">
                  {'' !== trimmedSearch
                    ? 'No matching settlements found'
                    : 'action' === activeTab
                      ? 'Nothing waiting on you right now'
                      : 'waiting' === activeTab
                        ? 'No in-progress transfers'
                        : 'No settlement history yet'}
                </p>
                <p className="max-w-xs text-xs text-slate-400">
                  {'' !== trimmedSearch
                    ? 'Try clearing your search filter or switching tabs.'
                    : 'action' === activeTab
                      ? 'When a hostel mate pays you or a transfer needs treasurer approval, it will appear here.'
                      : 'Open a group to check your hub-and-spoke balances and start settling.'}
                </p>
              </div>
              {'' === trimmedSearch ? (
                <Button asChild variant="secondary" size="sm" className="mt-1">
                  <Link href="/groups">Browse Groups</Link>
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {filteredItems.map((item) => {
                const currencyHelper = getCurrencyHelpersCached(parseCurrencyCode(item.currency));
                const formattedAmount = currencyHelper.toUIString(item.amount);
                const badge = getStatusBadge(item.status);
                const payerName = item.payer.name ?? item.payer.email ?? `User #${item.payerId}`;
                const payeeName = item.payee.name ?? item.payee.email ?? `User #${item.payeeId}`;
                const proofSrc = toImageSrc(item.proofFileKey);
                const isRowBusy = busyId === item.id && isAnyMutating;

                const canCancel =
                  PendingSettlementStatus.PENDING_PAYEE === item.status && item.payerId === user.id;
                const canPayeeAct =
                  PendingSettlementStatus.PENDING_PAYEE === item.status && item.payeeId === user.id;
                const canTreasurerAct =
                  PendingSettlementStatus.PENDING_TREASURER === item.status &&
                  item.treasurerId === user.id;
                const isPayeeAlsoTreasurer = item.payeeId === item.treasurerId;

                return (
                  <div key={item.id} className="liquid-row flex flex-col gap-3 rounded-2xl p-4">
                    {/* Header: Group link + Status + Amount */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <Link
                          href={`/groups/${item.groupId}`}
                          className="inline-flex max-w-full items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white"
                        >
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: item.group.accentColor }}
                          />
                          <span className="truncate">{item.groupName}</span>
                          <ExternalLink className="h-3 w-3 shrink-0 text-slate-500" />
                        </Link>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <span
                            className={cn(
                              'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                              badge.className,
                            )}
                          >
                            {badge.label}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            {toUIDate(item.createdAt, { year: true })}
                          </span>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-base font-bold text-slate-100 tabular-nums">
                          {formattedAmount}
                        </p>
                        <p className="text-[10px] text-slate-400">{item.currency}</p>
                      </div>
                    </div>

                    {/* Transfer direction: Payer -> Payee */}
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <EntityAvatar entity={item.payer} size={24} />
                        <span className="truncate text-xs font-medium text-slate-200">
                          {payerName}
                          {item.payerId === user.id ? (
                            <span className="ml-1 text-[10px] text-sky-300">(You)</span>
                          ) : null}
                        </span>
                      </div>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                      <div className="flex min-w-0 items-center justify-end gap-2">
                        <span className="truncate text-right text-xs font-medium text-slate-200">
                          {payeeName}
                          {item.payeeId === user.id ? (
                            <span className="ml-1 text-[10px] text-emerald-300">(You)</span>
                          ) : null}
                        </span>
                        <EntityAvatar entity={item.payee} size={24} />
                      </div>
                    </div>

                    {/* 3-Node Visual Stepper */}
                    <SettlementStepper
                      status={item.status}
                      payeeConfirmed={null !== item.payeeConfirmedAt}
                    />

                    {/* Proof Preview & Rejection Note */}
                    {proofSrc ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2">
                        <div className="flex items-center gap-2 text-xs text-slate-300">
                          <ImageIcon className="h-3.5 w-3.5 text-sky-300" />
                          <span>Transfer proof attached</span>
                        </div>
                        <AppDrawer
                          trigger={
                            <span className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-white/[0.14] bg-white/[0.07] px-2.5 py-1 text-[11px] font-medium text-slate-100 hover:bg-white/[0.12]">
                              View Proof
                            </span>
                          }
                          title="Transfer Proof"
                          leftAction="Close"
                          className="h-[85vh]"
                        >
                          <div className="flex flex-col items-center gap-3 pb-6">
                            {/* oxlint-disable-next-line next/no-img-element */}
                            <img
                              src={proofSrc}
                              alt={`Transfer proof for ${formattedAmount}`}
                              className="max-h-[65vh] w-full rounded-2xl border border-white/[0.12] object-contain"
                            />
                            <a
                              href={proofSrc}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-300 hover:text-sky-200"
                            >
                              Open full image
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          </div>
                        </AppDrawer>
                      </div>
                    ) : null}

                    {PendingSettlementStatus.REJECTED === item.status && item.rejectionNote ? (
                      <div className="flex items-start gap-2 rounded-xl border border-rose-400/25 bg-rose-400/10 px-3 py-2 text-xs text-rose-200">
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" />
                        <div className="min-w-0">
                          <span className="font-semibold">Rejection reason: </span>
                          <span>{item.rejectionNote}</span>
                        </div>
                      </div>
                    ) : null}

                    {/* Contextual Action Buttons */}
                    {canPayeeAct ? (
                      <div className="flex items-center gap-2 pt-1">
                        <Button
                          size="sm"
                          className="flex-1 gap-1.5"
                          disabled={isRowBusy}
                          onClick={() => void handleConfirmReceived(item)}
                        >
                          {isPayeeAlsoTreasurer ? (
                            <ShieldCheck className="h-4 w-4" />
                          ) : (
                            <Check className="h-4 w-4" />
                          )}
                          {isPayeeAlsoTreasurer ? 'Confirm & Close' : 'Confirm Received'}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1.5 border-rose-400/30 text-rose-300 hover:bg-rose-500/15 hover:text-rose-200"
                          disabled={isRowBusy}
                          onClick={() => handleOpenReject(item)}
                        >
                          <XCircle className="h-4 w-4" />
                          Reject
                        </Button>
                      </div>
                    ) : null}

                    {canTreasurerAct ? (
                      <div className="flex items-center gap-2 pt-1">
                        <Button
                          size="sm"
                          className="flex-1 gap-1.5"
                          disabled={isRowBusy}
                          onClick={() => void handleTreasurerConfirm(item)}
                        >
                          <ShieldCheck className="h-4 w-4" />
                          Confirm & Close
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1.5 border-rose-400/30 text-rose-300 hover:bg-rose-500/15 hover:text-rose-200"
                          disabled={isRowBusy}
                          onClick={() => handleOpenReject(item)}
                        >
                          <XCircle className="h-4 w-4" />
                          Reject
                        </Button>
                      </div>
                    ) : null}

                    {canCancel ? (
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="text-[11px] text-slate-400">
                          Waiting for {payeeName} to confirm receipt
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1 text-xs"
                          disabled={isRowBusy}
                          onClick={() => void handleCancel(item)}
                        >
                          <X className="h-3.5 w-3.5" />
                          Cancel
                        </Button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Reject Settlement Drawer (optional reason note) */}
        <AppDrawer
          open={null !== rejectTarget}
          onOpenChange={(open) => {
            if (!open) {
              setRejectTarget(null);
              setRejectionNote('');
            }
          }}
          trigger={<span className="hidden" />}
          title="Reject Settlement"
          leftAction="Back"
          actionTitle="Reject"
          actionDisabled={rejectMutation.isPending}
          actionOnClick={() => void handleSubmitReject()}
          shouldCloseOnAction={false}
          className="h-[55vh]"
        >
          {rejectTarget ? (
            <div className="flex flex-col gap-4 py-2">
              <div className="rounded-2xl border border-rose-400/20 bg-rose-400/10 p-3 text-xs text-rose-200">
                Rejecting{' '}
                <span className="font-semibold text-white">
                  {getCurrencyHelpersCached(parseCurrencyCode(rejectTarget.currency)).toUIString(
                    rejectTarget.amount,
                  )}
                </span>{' '}
                from{' '}
                <span className="font-semibold text-white">
                  {rejectTarget.payer.name ?? rejectTarget.payer.email ?? 'Member'}
                </span>{' '}
                in <span className="font-semibold text-white">{rejectTarget.groupName}</span>. Their
                remaining balance will reopen so they can re-submit.
              </div>
              <div className="space-y-2">
                <Label htmlFor="rejection-note" className="text-xs text-slate-300">
                  Reason (optional)
                </Label>
                <Input
                  id="rejection-note"
                  value={rejectionNote}
                  onChange={(e) => setRejectionNote(e.target.value)}
                  maxLength={500}
                  placeholder="e.g., Transfer not received yet or wrong reference"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="flex-1"
                  onClick={() => {
                    setRejectTarget(null);
                    setRejectionNote('');
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  className="flex-1"
                  disabled={rejectMutation.isPending}
                  onClick={() => void handleSubmitReject()}
                >
                  {rejectMutation.isPending ? 'Rejecting...' : 'Confirm Reject'}
                </Button>
              </div>
            </div>
          ) : null}
        </AppDrawer>
      </MainLayout>
    </>
  );
};

PendingPage.auth = true;

export const getStaticProps = withI18nStaticProps(['common', 'currencies']);

export default PendingPage;
