import { GroupSettlementStatus, PendingSettlementStatus } from '@prisma/client';
import { Check, Lock, Palette, Play, RotateCcw, ShieldCheck, Users, Wallet } from 'lucide-react';
import React, { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '~/components/ui/button';
import { Label } from '~/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select';
import { useTranslationWithUtils } from '~/hooks/useTranslationWithUtils';
import { ACCENT_COLOR_SWATCHES } from '~/lib/accentColors';
import { cn } from '~/lib/utils';
import { type RouterOutputs, api } from '~/utils/api';

type GroupDetails = NonNullable<RouterOutputs['group']['getGroupDetails']>;
type SettlementPlan = RouterOutputs['settlement']['getGroupSettlementPlan'];

interface GroupHostelSettingsProps {
  group: GroupDetails;
  settlementPlan?: SettlementPlan;
  isTreasurer: boolean;
  isArchived: boolean;
  onUpdated: () => Promise<void>;
}

const LOCKED_STATUSES: readonly PendingSettlementStatus[] = [
  PendingSettlementStatus.PENDING_PAYEE,
  PendingSettlementStatus.PENDING_TREASURER,
  PendingSettlementStatus.CONFIRMED,
];

const ACTIVE_STATUSES: readonly PendingSettlementStatus[] = [
  PendingSettlementStatus.PENDING_PAYEE,
  PendingSettlementStatus.PENDING_TREASURER,
];

export const GroupHostelSettings: React.FC<GroupHostelSettingsProps> = ({
  group,
  settlementPlan,
  isTreasurer,
  isArchived,
  onUpdated,
}) => {
  const { getCurrencyHelpersCached, displayName } = useTranslationWithUtils();

  const rostersQuery = api.participantGroup.list.useQuery(undefined, { enabled: isTreasurer });
  const setPayToMutation = api.group.setPayToAndOpenSettlement.useMutation();
  const reopenMutation = api.group.reopenExpenses.useMutation();
  const closeGroupMutation = api.group.closeGroup.useMutation();
  const updateHostelSettingsMutation = api.group.updateHostelSettings.useMutation();
  const importRostersMutation = api.participantGroup.importToExpenseGroup.useMutation();

  const [selectedPayToDraft, setSelectedPayToDraft] = useState<number | null>(null);
  const [selectedTreasurerDraft, setSelectedTreasurerDraft] = useState<number | null>(null);
  const [selectedRosterIds, setSelectedRosterIds] = useState<string[]>([]);

  const selectedPayToId = selectedPayToDraft ?? group.payToUserId ?? null;
  const selectedTreasurerId = selectedTreasurerDraft ?? group.treasurerId;

  const pendings = settlementPlan?.pendingSettlements ?? [];
  const hasLockedSettlements = pendings.some((p) => LOCKED_STATUSES.includes(p.status));
  const hasActivePendings = pendings.some((p) => ACTIVE_STATUSES.includes(p.status));
  const hasRemainingTransfers = (settlementPlan?.transfers ?? []).some(
    (transfer) => 0n < transfer.owedAmount,
  );

  const spentByUserId = new Map(
    group.memberSpentTotals.map((entry) => [entry.userId, entry] as const),
  );

  const formatSpentHint = (userId: number) => {
    const entry = spentByUserId.get(userId);
    if (!entry || 0 === entry.byCurrency.length) {
      return 'Spent 0';
    }
    const formatted = entry.byCurrency
      .map((item) => getCurrencyHelpersCached(item.currency).toUIString(item.amount))
      .join(' + ');
    return `Spent ${formatted}`;
  };

  if (!isTreasurer) {
    const treasurerMember = group.groupUsers.find((gu) => gu.userId === group.treasurerId)?.user;
    const payToMember = group.groupUsers.find((gu) => gu.userId === group.payToUserId)?.user;

    return (
      <div className="liquid-row mt-5 space-y-2 rounded-2xl p-4 text-xs text-slate-300">
        <div className="flex items-center justify-between">
          <span className="text-slate-400">Cycle Status</span>
          <span className="font-semibold text-slate-100">{group.settlementStatus}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-slate-400">Treasurer</span>
          <span className="font-medium text-slate-100">
            {treasurerMember ? displayName(treasurerMember) : `User #${group.treasurerId}`}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-slate-400">Pay-To Recipient</span>
          <span className="font-medium text-slate-100">
            {payToMember ? displayName(payToMember) : 'Not selected yet'}
          </span>
        </div>
      </div>
    );
  }

  const handleOpenSettlement = async () => {
    if (null === selectedPayToId) {
      toast.error('Select a Pay-To recipient first');
      return;
    }
    try {
      await setPayToMutation.mutateAsync({
        groupId: group.id,
        payToUserId: selectedPayToId,
      });
      setSelectedPayToDraft(null);
      toast.success('Settlement cycle opened');
      await onUpdated();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to open settlement');
    }
  };

  const handleReopenExpenses = async () => {
    try {
      await reopenMutation.mutateAsync({ groupId: group.id });
      toast.success('Group reopened for adding bills');
      await onUpdated();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to reopen expenses');
    }
  };

  const handleCloseGroup = async () => {
    try {
      await closeGroupMutation.mutateAsync({ groupId: group.id });
      toast.success('Group closed');
      await onUpdated();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to close group');
    }
  };

  const handleAccentChange = async (accentColor: string) => {
    if (accentColor === group.accentColor || isArchived) {
      return;
    }
    try {
      await updateHostelSettingsMutation.mutateAsync({
        groupId: group.id,
        accentColor,
      });
      toast.success('Accent color updated');
      await onUpdated();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to update accent color');
    }
  };

  const handleTransferTreasurer = async () => {
    if (selectedTreasurerId === group.treasurerId) {
      return;
    }
    try {
      await updateHostelSettingsMutation.mutateAsync({
        groupId: group.id,
        treasurerId: selectedTreasurerId,
      });
      setSelectedTreasurerDraft(null);
      toast.success('Treasurer role transferred');
      await onUpdated();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to transfer treasurer');
    }
  };

  const handleImportRosters = async () => {
    if (0 === selectedRosterIds.length) {
      return;
    }
    try {
      const result = await importRostersMutation.mutateAsync({
        groupId: group.id,
        participantGroupIds: selectedRosterIds,
      });
      setSelectedRosterIds([]);
      toast.success(
        0 < result.addedCount
          ? `Imported ${result.addedCount} new member${1 === result.addedCount ? '' : 's'}`
          : 'All roster members were already in this group',
      );
      await onUpdated();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to import rosters');
    }
  };

  const toggleRoster = (rosterId: string) => {
    setSelectedRosterIds((prev) =>
      prev.includes(rosterId) ? prev.filter((id) => id !== rosterId) : [...prev, rosterId],
    );
  };

  return (
    <div className="mt-6 space-y-5 border-t border-white/[0.1] pt-5">
      <div className="flex items-center gap-2 text-sm font-semibold text-sky-300">
        <ShieldCheck className="h-4 w-4" />
        Treasurer Hostel Controls
      </div>

      {/* Manual Pay-To & Open Settlement */}
      <div className="liquid-row space-y-3 rounded-2xl p-4">
        <div className="flex items-center justify-between gap-2">
          <Label className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <Wallet className="h-3.5 w-3.5 text-amber-400" />
            Manual Pay-To Recipient
          </Label>
          {hasLockedSettlements ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/15 px-2 py-0.5 text-[10px] font-medium text-amber-200">
              <Lock className="h-2.5 w-2.5" />
              Locked
            </span>
          ) : null}
        </div>

        <Select
          value={null !== selectedPayToId ? String(selectedPayToId) : undefined}
          onValueChange={(value) => setSelectedPayToDraft(Number(value))}
          disabled={isArchived || hasLockedSettlements}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Choose who collects & distributes..." />
          </SelectTrigger>
          <SelectContent>
            {group.groupUsers.map(({ user: member }) => (
              <SelectItem key={member.id} value={String(member.id)}>
                {displayName(member)} · {formatSpentHint(member.id)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <p className="text-[11px] text-slate-400">
          Member spent totals (excluding settlements) are shown as a read-only hint. Pay-To is
          always chosen manually and locks once settlements begin.
        </p>

        <div className="flex flex-wrap gap-2 pt-1">
          {GroupSettlementStatus.SETTLING !== group.settlementStatus ? (
            <Button
              type="button"
              size="sm"
              className="gap-1.5"
              disabled={isArchived || null === selectedPayToId || setPayToMutation.isPending}
              loading={setPayToMutation.isPending}
              onClick={handleOpenSettlement}
            >
              <Play className="h-3.5 w-3.5" />
              Open Settlement
            </Button>
          ) : null}

          {GroupSettlementStatus.OPEN !== group.settlementStatus ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="gap-1.5"
              disabled={isArchived || hasActivePendings || reopenMutation.isPending}
              loading={reopenMutation.isPending}
              onClick={handleReopenExpenses}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reopen Expenses
            </Button>
          ) : null}

          {GroupSettlementStatus.SETTLING === group.settlementStatus ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="gap-1.5 border-emerald-400/35 text-emerald-300 hover:bg-emerald-400/15"
              disabled={
                isArchived ||
                hasActivePendings ||
                hasRemainingTransfers ||
                closeGroupMutation.isPending
              }
              loading={closeGroupMutation.isPending}
              onClick={handleCloseGroup}
            >
              <Check className="h-3.5 w-3.5" />
              Close Group
            </Button>
          ) : null}
        </div>
        {hasActivePendings ? (
          <p className="text-[11px] text-amber-300">
            Resolve active pending settlements before reopening expenses or closing the group.
          </p>
        ) : null}
      </div>

      {/* Import Saved Participant Groups */}
      <div className="liquid-row space-y-3 rounded-2xl p-4">
        <Label className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
          <Users className="h-3.5 w-3.5 text-sky-400" />
          Import Saved Rosters
        </Label>
        {0 < (rostersQuery.data?.length ?? 0) ? (
          <>
            <div className="flex flex-wrap gap-1.5">
              {(rostersQuery.data ?? []).map((roster) => {
                const selected = selectedRosterIds.includes(roster.id);
                return (
                  <button
                    key={roster.id}
                    type="button"
                    disabled={isArchived}
                    onClick={() => toggleRoster(roster.id)}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                      selected
                        ? 'border-sky-400/45 bg-sky-400/20 text-sky-100'
                        : 'border-white/[0.1] bg-white/[0.04] text-slate-300 hover:bg-white/[0.08]',
                    )}
                  >
                    {selected ? <Check className="h-3 w-3 text-sky-300" /> : null}
                    {roster.name} ({roster.members.length})
                  </button>
                );
              })}
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={
                isArchived || 0 === selectedRosterIds.length || importRostersMutation.isPending
              }
              loading={importRostersMutation.isPending}
              onClick={handleImportRosters}
            >
              Import Selected ({selectedRosterIds.length})
            </Button>
          </>
        ) : (
          <p className="text-xs text-slate-400">No saved rosters found yet.</p>
        )}
      </div>

      {/* Accent Color & Transfer Treasurer */}
      <div className="liquid-row space-y-4 rounded-2xl p-4">
        <div className="space-y-2">
          <Label className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <Palette className="h-3.5 w-3.5 text-sky-400" />
            Group Accent Color
          </Label>
          <div className="flex flex-wrap gap-1.5">
            {ACCENT_COLOR_SWATCHES.map((swatch) => {
              const active = group.accentColor.toLowerCase() === swatch.hex.toLowerCase();
              return (
                <button
                  key={swatch.hex}
                  type="button"
                  disabled={isArchived || updateHostelSettingsMutation.isPending}
                  onClick={() => void handleAccentChange(swatch.hex)}
                  aria-label={`Set accent color to ${swatch.name}`}
                  className={cn(
                    'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-all',
                    active
                      ? 'border-white/40 bg-white/[0.14] text-white'
                      : 'border-white/[0.1] bg-white/[0.04] text-slate-300 hover:bg-white/[0.08]',
                  )}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: swatch.hex }}
                  />
                  {swatch.name}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2 border-t border-white/[0.08] pt-3">
          <Label className="text-xs font-semibold text-slate-200">Transfer Treasurer Role</Label>
          <div className="flex items-center gap-2">
            <Select
              value={String(selectedTreasurerId)}
              onValueChange={(value) => setSelectedTreasurerDraft(Number(value))}
              disabled={isArchived}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {group.groupUsers.map(({ user: member }) => (
                  <SelectItem key={member.id} value={String(member.id)}>
                    {displayName(member)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={
                isArchived ||
                selectedTreasurerId === group.treasurerId ||
                updateHostelSettingsMutation.isPending
              }
              loading={updateHostelSettingsMutation.isPending}
              onClick={handleTransferTreasurer}
            >
              Transfer
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
