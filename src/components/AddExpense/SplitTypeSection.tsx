import { SplitType } from '@prisma/client';
import { clsx } from 'clsx';
import {
  BarChart2,
  Check,
  DollarSign,
  Equal,
  type LucideIcon,
  Percent,
  Plus,
  Search,
  Users,
  X,
} from 'lucide-react';
import React, {
  type ChangeEvent,
  type PropsWithChildren,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useTranslationWithUtils } from '~/hooks/useTranslationWithUtils';

import { type Participant, useAddExpenseStore } from '~/store/addStore';
import { api } from '~/utils/api';
import { BigMath } from '~/utils/numbers';

import { type TFunction, useTranslation } from 'next-i18next';
import type { CurrencyCode } from '~/lib/currency';
import { cn } from '~/lib/utils';
import { EntityAvatar } from '../ui/avatar';
import { CurrencyInput } from '../ui/currency-input';
import { AppDrawer, AppDrawerClose } from '../ui/drawer';
import { Input } from '../ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { Button } from '../ui/button';

export const PayerSelectionForm: React.FC<PropsWithChildren> = ({ children }) => {
  const { t } = useTranslationWithUtils();
  const isNegative = useAddExpenseStore((s) => s.isNegative);
  const paidBy = useAddExpenseStore((s) => s.paidBy);
  const participants = useAddExpenseStore((s) => s.participants);

  return (
    <AppDrawer
      trigger={children}
      title={t(`ui.expense.${isNegative ? 'received_by' : 'paid_by'}`)}
      className="h-[70vh]"
      shouldCloseOnAction
    >
      <div className="flex flex-col gap-6 overflow-auto">
        {participants.map((participant) => (
          <PayerRow key={participant.id} p={participant} isPaying={participant.id === paidBy?.id} />
        ))}
      </div>
    </AppDrawer>
  );
};

const PayerRow = ({ p, isPaying }: { p: Participant; isPaying: boolean }) => {
  const { displayName } = useTranslationWithUtils();
  const currentUser = useAddExpenseStore((s) => s.currentUser);
  const { setPaidBy } = useAddExpenseStore((s) => s.actions);

  const onClick = useCallback(() => setPaidBy(p), [p, setPaidBy]);

  return (
    <AppDrawerClose className="flex items-center justify-between px-2" onClick={onClick}>
      <div className="flex min-w-0 items-center gap-1">
        <EntityAvatar entity={p} size={30} />
        <p className="ml-4 truncate">{displayName(p, currentUser?.id)}</p>
      </div>
      {isPaying ? <Check className="h-6 w-6 text-cyan-500" /> : null}
    </AppDrawerClose>
  );
};

export const SplitExpenseForm: React.FC<
  PropsWithChildren<{
    allowedSplitTypes?: readonly SplitType[];
    onSave?: () => void;
    onOpenChange?: (open: boolean) => void;
    onTriggerClick?: () => void;
  }>
> = ({ children, allowedSplitTypes, onSave, onOpenChange, onTriggerClick }) => {
  const { t } = useTranslation();
  const splitType = useAddExpenseStore((s) => s.splitType);
  const { setSplitType } = useAddExpenseStore((s) => s.actions);
  const canSplitScreenClosed = useAddExpenseStore((s) => s.canSplitScreenClosed);
  const splitScreenOpen = useAddExpenseStore((s) => s.splitScreenOpen);

  const { setSplitScreenOpen } = useAddExpenseStore((s) => s.actions);

  const handleOpenChange = useCallback(
    (open: boolean) => {
      setSplitScreenOpen(open);
      onOpenChange?.(open);
    },
    [onOpenChange, setSplitScreenOpen],
  );

  const splitProps = useMemo(() => {
    const allSplitProps = getSplitProps(t);
    if (!allowedSplitTypes || 0 === allowedSplitTypes.length) {
      return allSplitProps;
    }

    return allSplitProps.filter((props) => allowedSplitTypes.includes(props.splitType));
  }, [allowedSplitTypes, t]);

  const onTabChange = useCallback(
    (value: string) => {
      const selectedSplitType = splitProps.find((props) => props.splitType === value)?.splitType;
      if (selectedSplitType) {
        setSplitType(selectedSplitType);
      }
    },
    [setSplitType, splitProps],
  );

  const activeSplitType = splitProps.some((props) => props.splitType === splitType)
    ? splitType
    : (splitProps[0]?.splitType ?? SplitType.EQUAL);

  useEffect(() => {
    if (activeSplitType !== splitType) {
      setSplitType(activeSplitType);
    }
  }, [activeSplitType, setSplitType, splitType]);

  return (
    <AppDrawer
      trigger={children}
      onTriggerClick={onTriggerClick}
      title={t(
        `expense_details.add_expense_details.split_type_section.types.${activeSplitType.toLowerCase()}.title`,
      )}
      className="h-[85vh] lg:h-[70vh]"
      shouldCloseOnAction
      dismissible={canSplitScreenClosed}
      actionTitle={t('actions.save')}
      actionOnClick={onSave}
      actionDisabled={!canSplitScreenClosed}
      open={splitScreenOpen}
      onOpenChange={handleOpenChange}
    >
      <Tabs value={activeSplitType} className="mx-auto mt-5 w-full" onValueChange={onTabChange}>
        <TabsList className="w-full justify-between">
          {splitProps.map(({ splitType: itemSplitType, iconComponent: Icon }) => (
            <TabsTrigger key={itemSplitType} value={itemSplitType} className="text-xs">
              <Icon className="h-5 w-5" />
            </TabsTrigger>
          ))}
        </TabsList>
        {splitProps.map((props) => (
          <TabsContent key={props.splitType} value={props.splitType}>
            <SplitSection {...props} />
          </TabsContent>
        ))}
      </Tabs>
    </AppDrawer>
  );
};

interface SplitSectionPropsBase {
  splitType: SplitType;
  iconComponent: LucideIcon;
  prefix: string;
  isBoolean?: boolean;
  isCurrency?: boolean;
  fmtSummartyText: (
    amount: bigint,
    totalShares: bigint,
    toUIString: (val: unknown, signed?: boolean) => string,
  ) => string;
}

interface BooleanSplitSectionProps extends SplitSectionPropsBase {
  isBoolean: true;
  fmtShareText: null;
  step: null;
}

interface NumericSplitSectionProps extends SplitSectionPropsBase {
  fmtShareText: (share: bigint) => string;
  step: number | null;
}

interface CurrencySplitSectionProps extends SplitSectionPropsBase {
  isCurrency: true;
  fmtShareText: (share: bigint, toUIString: (val: unknown) => string) => string;
  step: number | null;
}

type SplitSectionProps =
  | BooleanSplitSectionProps
  | NumericSplitSectionProps
  | CurrencySplitSectionProps;

const getSplitProps = (t: TFunction): SplitSectionProps[] => [
  {
    splitType: SplitType.EQUAL,
    iconComponent: Equal,
    prefix: '',
    isBoolean: true,
    fmtSummartyText: (amount, totalShares, toUIString) =>
      `${totalShares > 0 ? toUIString(amount / totalShares) : 0} ${t('expense_details.add_expense_details.split_type_section.types.equal.per_person')}`,
    fmtShareText: null,
    step: null,
  },
  {
    splitType: SplitType.PERCENTAGE,
    iconComponent: Percent,
    prefix: '%',
    fmtSummartyText: (amount, totalShares) => {
      const remainingPercentage = 10000n - totalShares;
      return `${t('expense_details.add_expense_details.split_type_section.types.percentage.remaining')} ${Number(remainingPercentage) / 100}%`;
    },
    fmtShareText: (share) => (Number(share) / 100).toString(),
    step: null,
  },
  {
    splitType: SplitType.EXACT,
    iconComponent: DollarSign,
    prefix: '',
    isCurrency: true,
    fmtSummartyText: (amount, totalShares, toUIString) =>
      `${t('expense_details.add_expense_details.split_type_section.types.exact.remaining')} ${toUIString(amount - totalShares, true)}`,
    fmtShareText: (share, toUIString) => toUIString(share),
    step: null,
  },
  {
    splitType: SplitType.SHARE,
    iconComponent: BarChart2,
    prefix: t('expense_details.add_expense_details.split_type_section.types.share.shares'),
    fmtSummartyText: (_amount, totalShares) =>
      `${t('expense_details.add_expense_details.split_type_section.types.share.total_shares')} ${Number(totalShares) / 100}`,
    fmtShareText: (share) => (Number(share) / 100).toString(),
    step: 1,
  },
  {
    splitType: SplitType.ADJUSTMENT,
    iconComponent: Plus,
    isCurrency: true,
    prefix: '',
    fmtSummartyText: (amount, totalShares, toUIString) =>
      `${t('expense_details.add_expense_details.split_type_section.types.adjustment.remaining_to_split_equally')}: ${toUIString(amount - totalShares, true)}`,
    fmtShareText: (share, toUIString) => toUIString(share),
    step: null,
  },
];

const RosterQuickPickBar: React.FC<{
  participants: Participant[];
  splitType: SplitType;
  amount: bigint;
  onApplyMemberIds: (memberIds: Set<number>) => void;
}> = ({ participants, onApplyMemberIds }) => {
  const rostersQuery = api.participantGroup.list.useQuery();
  const participantIdSet = new Set(participants.map((p) => p.id));

  const matchingRosters = (rostersQuery.data ?? [])
    .map((roster) => {
      const matchedIds = roster.members
        .map((m) => m.userId)
        .filter((id) => participantIdSet.has(id));
      return { id: roster.id, name: roster.name, matchedIds };
    })
    .filter((roster) => 0 < roster.matchedIds.length);

  if (0 === matchingRosters.length) {
    return null;
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
        <Users className="h-3.5 w-3.5 text-sky-400" />
        Quick-pick Saved Roster
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {matchingRosters.map((roster) => (
          <button
            key={roster.id}
            type="button"
            onClick={() => onApplyMemberIds(new Set(roster.matchedIds))}
            className="shrink-0 rounded-full border border-sky-400/30 bg-sky-400/12 px-3 py-1 text-xs font-medium text-sky-100 transition-colors hover:bg-sky-400/22"
          >
            {roster.name}{' '}
            <span className="text-[10px] text-sky-300/80">({roster.matchedIds.length})</span>
          </button>
        ))}
      </div>
    </div>
  );
};

const SplitSection: React.FC<SplitSectionProps> = (props) => {
  const participants = useAddExpenseStore((s) => s.participants);
  const group = useAddExpenseStore((s) => s.group);
  const totalShares = useAddExpenseStore((s) =>
    s.participants.reduce(
      (acc, p) =>
        acc + (s.splitShares[p.id]?.[s.splitType] ?? (s.splitType === SplitType.EQUAL ? 1n : 0n)),
      0n,
    ),
  );
  const currency = useAddExpenseStore((s) => s.currency);
  const { t, getCurrencyHelpersCached, displayName } = useTranslationWithUtils();
  const { toUIString } = getCurrencyHelpersCached(currency);
  const amount = useAddExpenseStore((s) => s.amount);
  const canSplitScreenClosed = useAddExpenseStore((s) => s.canSplitScreenClosed);
  const splitShares = useAddExpenseStore((s) => s.splitShares);
  const { setSplitShare, splitRemainingAmount } = useAddExpenseStore((s) => s.actions);

  const [memberSearch, setMemberSearch] = useState('');

  const { fmtSummartyText, splitType, isBoolean } = props;
  const splitTarget = SplitType.PERCENTAGE === splitType ? 10000n : amount;

  const normalizedSearch = memberSearch.trim().toLowerCase();
  const visibleParticipants =
    '' === normalizedSearch
      ? participants
      : participants.filter((p) => {
          const nameText = displayName(p).toLowerCase();
          const emailText = (p.email ?? '').toLowerCase();
          return nameText.includes(normalizedSearch) || emailText.includes(normalizedSearch);
        });

  const handleSelectAll = useCallback(() => {
    participants.forEach((p) => {
      if (isBoolean) {
        setSplitShare(splitType, p.id, 1n);
      } else if (SplitType.SHARE === splitType) {
        setSplitShare(splitType, p.id, 100n);
      }
    });
  }, [participants, setSplitShare, splitType, isBoolean]);

  const handleClearAll = useCallback(() => {
    participants.forEach((p) => {
      setSplitShare(splitType, p.id, 0n);
    });
  }, [participants, setSplitShare, splitType]);

  const handleApplyRosterMemberIds = useCallback(
    (matchedIds: Set<number>) => {
      const matchedList = participants.filter((p) => matchedIds.has(p.id));
      const count = BigInt(matchedList.length);
      if (0n === count) {
        return;
      }

      if (isBoolean) {
        participants.forEach((p) => {
          setSplitShare(splitType, p.id, matchedIds.has(p.id) ? 1n : 0n);
        });
        return;
      }

      if (SplitType.SHARE === splitType) {
        participants.forEach((p) => {
          setSplitShare(splitType, p.id, matchedIds.has(p.id) ? 100n : 0n);
        });
        return;
      }

      if (SplitType.PERCENTAGE === splitType || SplitType.EXACT === splitType) {
        const target = SplitType.PERCENTAGE === splitType ? 10000n : amount;
        const baseShare = target / count;
        let remainder = target % count;
        participants.forEach((p) => {
          if (!matchedIds.has(p.id)) {
            setSplitShare(splitType, p.id, 0n);
            return;
          }
          const extra = 0n < remainder ? 1n : 0n;
          if (0n < remainder) {
            remainder -= 1n;
          }
          setSplitShare(splitType, p.id, baseShare + extra);
        });
        return;
      }

      participants.forEach((p) => {
        if (!matchedIds.has(p.id)) {
          setSplitShare(splitType, p.id, 0n);
        }
      });
    },
    [amount, isBoolean, participants, setSplitShare, splitType],
  );

  const onToggleBoolean = useCallback(
    (userId: number) => {
      setSplitShare(splitType, userId, 0n === splitShares[userId]?.[splitType] ? 1n : 0n);
    },
    [setSplitShare, splitType, splitShares],
  );

  return (
    <div className="mt-4 flex flex-col gap-4 px-2">
      <p
        className={cn(
          canSplitScreenClosed ? 'text-gray-300' : 'text-red-500',
          'wrap-break-words min-h-6 flex-1 text-center',
        )}
      >
        {fmtSummartyText(amount, totalShares, toUIString)}
      </p>
      {(SplitType.EXACT === splitType || SplitType.PERCENTAGE === splitType) && (
        <Button
          type="button"
          variant="outline"
          className="mx-auto w-fit"
          disabled={splitTarget <= totalShares || 0 === participants.length}
          onClick={splitRemainingAmount}
        >
          {t('expense_details.add_expense_details.split_type_section.split_remaining')}
        </Button>
      )}
      {!canSplitScreenClosed ? (
        <p role="alert" className="text-center text-xs text-red-500">
          {t('errors.invalid_split')}
        </p>
      ) : null}

      {/* Saved Roster quick-pick chips for group expenses */}
      {group ? (
        <RosterQuickPickBar
          participants={participants}
          splitType={splitType}
          amount={amount}
          onApplyMemberIds={handleApplyRosterMemberIds}
        />
      ) : null}

      {/* Fast member search & Select All / Clear controls */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[160px] flex-1">
          <Input
            value={memberSearch}
            onChange={(e) => setMemberSearch(e.target.value)}
            placeholder="Search members..."
            className="h-9 text-xs"
            rightIcon={<Search className="h-3.5 w-3.5 text-slate-400" />}
          />
        </div>
        {isBoolean || SplitType.SHARE === splitType ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="h-9 gap-1 px-2.5 text-xs"
            onClick={handleSelectAll}
          >
            <Check className="h-3.5 w-3.5" />
            Select All
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 gap-1 px-2.5 text-xs"
          onClick={handleClearAll}
        >
          <X className="h-3.5 w-3.5" />
          Clear
        </Button>
      </div>

      <div className="flex flex-col gap-2">
        {visibleParticipants.map((p) => (
          <ParticipantRow
            key={p.id}
            p={p}
            share={splitShares[p.id]?.[splitType]}
            currency={currency}
            onToggleBoolean={onToggleBoolean}
            {...props}
          />
        ))}
        {0 === visibleParticipants.length ? (
          <p className="py-4 text-center text-xs text-slate-400">
            No members match &ldquo;{memberSearch}&rdquo;.
          </p>
        ) : null}
      </div>
    </div>
  );
};

const ParticipantRow = ({
  p,
  prefix,
  isBoolean,
  isCurrency,
  share,
  currency,
  onToggleBoolean,
  splitType,
  fmtShareText,
  step,
}: {
  p: Participant;
  share?: bigint;
  currency: CurrencyCode;
  onToggleBoolean: (userId: number) => void;
} & SplitSectionProps) => {
  const { setSplitShare } = useAddExpenseStore((s) => s.actions);
  const onClick = useCallback(() => {
    if (isBoolean) {
      onToggleBoolean(p.id);
    }
  }, [isBoolean, onToggleBoolean, p.id]);

  const { getCurrencyHelpersCached } = useTranslationWithUtils();
  const { toUIString, toSafeBigInt } = getCurrencyHelpersCached(currency);
  const formattedShare = isCurrency || share ? (fmtShareText?.(share ?? 0n, toUIString) ?? '') : '';

  const [shareStr, setShareStr] = React.useState(formattedShare);
  const [previousShare, setPreviousShare] = React.useState(share);

  if (previousShare !== share) {
    setPreviousShare(share);
    setShareStr(formattedShare);
  }

  const onInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const { value, valueAsNumber } = e.target;
    const scaledPercentage = valueAsNumber * 100;
    const nextShare = !Number.isFinite(scaledPercentage)
      ? 0n
      : SplitType.PERCENTAGE === splitType
        ? BigInt(Math.round(Math.abs(scaledPercentage)))
        : BigMath.abs(toSafeBigInt(valueAsNumber));
    setShareStr(value);
    setPreviousShare(nextShare);
    setSplitShare(splitType, p.id, nextShare);
  };

  const onCurrencyInputValueChange = React.useCallback(
    ({ strValue, bigIntValue }: { strValue?: string; bigIntValue?: bigint }) => {
      if (strValue !== undefined) {
        setShareStr(strValue);
      }
      if (bigIntValue !== undefined) {
        setPreviousShare(bigIntValue);
        setSplitShare(splitType, p.id, bigIntValue);
      }
    },
    [p.id, setSplitShare, splitType],
  );

  return (
    <div
      key={p.id}
      className={clsx('flex items-center justify-between', isBoolean && 'cursor-pointer')}
      onClick={onClick}
    >
      <UserAndAmount user={p} currency={currency} />
      {isBoolean ? (
        0n !== share ? (
          <Check className="h-6 w-6 text-cyan-500" />
        ) : null
      ) : isCurrency ? (
        <div className="flex w-1/2 items-center gap-1">
          <CurrencyInput
            strValue={shareStr}
            currency={currency}
            className="ml-2 text-right"
            onValueChange={onCurrencyInputValueChange}
          />
        </div>
      ) : (
        <div className="flex items-center gap-1">
          <p className="text-xs">{prefix}</p>
          <Input
            type="number"
            value={shareStr}
            inputMode="decimal"
            className="ml-2 w-20 text-lg"
            placeholder="0"
            min={0}
            step={step ?? 0.01}
            onChange={onInputChange}
          />
        </div>
      )}
    </div>
  );
};

export const UserAndAmount: React.FC<{ user: Participant; currency: CurrencyCode }> = ({
  user,
  currency,
}) => {
  const canSplitScreenClosed = useAddExpenseStore((s) => s.canSplitScreenClosed);
  const paidBy = useAddExpenseStore((s) => s.paidBy);
  const amount = useAddExpenseStore((s) => s.amount);
  const currentUser = useAddExpenseStore((s) => s.currentUser);

  const { getCurrencyHelpersCached, displayName } = useTranslationWithUtils();
  const { toUIString } = getCurrencyHelpersCached(currency);

  const shareAmount = paidBy?.id === user.id ? (user.amount ?? 0n) - amount : user.amount;

  return (
    <div className="flex h-11 min-w-0 flex-1 items-center gap-2">
      <EntityAvatar entity={user} size={30} />
      <div className="flex min-w-0 flex-col">
        <p className="truncate">{displayName(user, currentUser?.id)}</p>
        <p
          className={cn(
            canSplitScreenClosed || 'hidden',
            'max-w-18 truncate text-sm text-gray-400',
          )}
        >
          {paidBy && 0n < (shareAmount ?? 0n) ? '-' : ''} {toUIString(shareAmount)}
        </p>
      </div>
    </div>
  );
};
