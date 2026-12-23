import { GroupSettlementStatus } from '@prisma/client';
import { TRPCClientError } from '@trpc/client';
import {
  HeartHandshakeIcon,
  Landmark,
  MessageSquare,
  RefreshCcwDot,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useTranslation } from 'next-i18next';
import Link from 'next/link';
import { useRouter } from 'next/router';
import React, { useCallback } from 'react';

import { type CurrencyCode } from '~/lib/currency';
import { useAddExpenseStore } from '~/store/addStore';
import { api } from '~/utils/api';

import { toast } from 'sonner';
import { useTranslationWithUtils } from '~/hooks/useTranslationWithUtils';
import { cronToBackend } from '~/lib/cron';
import { cn } from '~/lib/utils';
import { Button } from '../ui/button';
import { Input, MultilineInput } from '../ui/input';
import AddBankTransactions from './AddBankTransactions';
import { CategoryPicker } from './CategoryPicker';
import { CurrencyPicker } from './CurrencyPicker';
import { DateSelector } from './DateSelector';
import { EditRecurrenceDialog } from '../Expense/EditRecurrenceDialog';
import { RecurrenceInput } from './RecurrenceInput';
import { SelectUserOrGroup } from './SelectUserOrGroup';
import { PayerSelectionForm, SplitExpenseForm } from './SplitTypeSection';
import { UploadFile } from './UploadFile';
import { UserInput } from './UserInput';
import { CurrencyInput } from '../ui/currency-input';
import { CurrencyConversion } from '../Friend/CurrencyConversion';
import { currencyConversion } from '~/utils/numbers';
import { isExpression } from '~/utils/expression';
import { CurrencyConversionIcon } from '../ui/categoryIcons';
import { useSession } from 'next-auth/react';
import { isStringQueryParam } from '~/utils/queryParams';

export const AddOrEditExpensePage: React.FC<{
  enableSendingInvites: boolean;
  expenseId?: string;
  bankConnectionEnabled: boolean;
  recurrence?: { id: number; schedule: string };
}> = ({ enableSendingInvites, expenseId, bankConnectionEnabled, recurrence }) => {
  const [initialComment, setInitialComment] = React.useState('');
  const [showInitialComment, setShowInitialComment] = React.useState(false);
  const showFriends = useAddExpenseStore((s) => s.showFriends);
  const amount = useAddExpenseStore((s) => s.amount);
  const isNegative = useAddExpenseStore((s) => s.isNegative);
  const participants = useAddExpenseStore((s) => s.participants);
  const group = useAddExpenseStore((s) => s.group);
  const currency = useAddExpenseStore((s) => s.currency);
  const category = useAddExpenseStore((s) => s.category);
  const description = useAddExpenseStore((s) => s.description);
  const isFileUploading = useAddExpenseStore((s) => s.isFileUploading);
  const amtStr = useAddExpenseStore((s) => s.amountStr);
  const expenseDate = useAddExpenseStore((s) => s.expenseDate);
  const isExpenseSettled = useAddExpenseStore((s) => s.canSplitScreenClosed);
  const paidBy = useAddExpenseStore((s) => s.paidBy);
  const splitType = useAddExpenseStore((s) => s.splitType);
  const fileKey = useAddExpenseStore((s) => s.fileKey);
  const currentUser = useAddExpenseStore((s) => s.currentUser);
  const splitShares = useAddExpenseStore((s) => s.splitShares);
  const transactionId = useAddExpenseStore((s) => s.transactionId);
  const cronExpression = useAddExpenseStore((s) => s.cronExpression);
  const multipleTransactions = useAddExpenseStore((s) => s.multipleTransactions);
  const [previousCurrency, setPreviousCurrency] = React.useState<CurrencyCode | null>(null);

  const { t, displayName, generateSplitDescription, getCurrencyHelpersCached } =
    useTranslationWithUtils();

  const {
    setCurrency,
    setCategory,
    setDescription,
    setAmount,
    setAmountStr,
    resetState,
    setExpenseDate,
    setMultipleTransactions,
    setIsTransactionLoading,
    setSingleTransaction,
    setCronExpression,
  } = useAddExpenseStore((s) => s.actions);

  const apiUtils = api.useUtils();
  const addExpenseMutation = api.expense.addOrEditExpense.useMutation({
    onSuccess: () => apiUtils.expense.invalidate(),
  });
  const updateProfile = api.user.updateUserDetail.useMutation();
  const { update } = useSession();

  const onCurrencyPick = useCallback(
    (newCurrency: CurrencyCode | null) => {
      if (!newCurrency) {
        return;
      }

      updateProfile.mutate({ currency: newCurrency });

      if (isExpression(amtStr)) {
        // The new currency has a different minor-unit scale; update the amount and splits from the expression.
        const result = getCurrencyHelpersCached(newCurrency).evaluateExpressionInput(amtStr);
        setAmountStr(result.strValue);
        setAmount(result.bigIntValue);
        setPreviousCurrency(null);
      } else {
        setPreviousCurrency(currency);
      }
      setCurrency(newCurrency);
    },
    [
      amtStr,
      currency,
      getCurrencyHelpersCached,
      setAmount,
      setAmountStr,
      setCurrency,
      updateProfile,
    ],
  );

  const router = useRouter();

  const onUpdateAmount = useCallback(
    ({ strValue, bigIntValue }: { strValue?: string; bigIntValue?: bigint }) => {
      if (strValue !== undefined) {
        setAmountStr(strValue);
      }
      if (bigIntValue !== undefined) {
        setAmount(bigIntValue);
      }
      setPreviousCurrency(null);
    },
    [setAmount, setAmountStr],
  );

  const addExpense = useCallback(async () => {
    if (!paidBy) {
      return;
    }

    if (0n === amount) {
      return;
    }

    setMultipleTransactions([]);
    setIsTransactionLoading(false);

    const sign = isNegative ? -1n : 1n;

    try {
      await addExpenseMutation.mutateAsync(
        [
          {
            name: description,
            initialComment: expenseId ? undefined : initialComment,
            currency,
            amount: amount * sign,
            groupId: group?.id ?? null,
            splitType,
            participants: participants.map((p) => ({
              userId: p.id,
              amount: (p.amount ?? 0n) * sign,
            })),
            paidBy: paidBy.id,
            category,
            fileKey,
            expenseDate,
            expenseId,
            transactionId,
            cronExpression: cronExpression ? cronToBackend(cronExpression) : undefined,
          },
        ],
        {
          onSuccess: (d) => {
            if (d) {
              if (multipleTransactions.length > 0) {
                const allTransactions = [...multipleTransactions];
                const transactionToAdd = allTransactions.pop();
                if (transactionToAdd) {
                  setMultipleTransactions(allTransactions);
                  setSingleTransaction(transactionToAdd);
                  setInitialComment('');
                  setShowInitialComment(false);
                }
                return;
              } else {
                const id = d.length > 0 ? d[0]?.id : expenseId;

                let navPromise: () => Promise<any> = () => Promise.resolve(true);

                const { friendId, groupId } = router.query;

                if (isStringQueryParam(friendId) && friendId && !groupId) {
                  navPromise = () => router.push(`/balances/${friendId}/expenses/${id}`);
                } else if (isStringQueryParam(groupId) && groupId) {
                  navPromise = () => router.push(`/groups/${groupId}/expenses/${id}`);
                } else {
                  navPromise = () => router.push(`/expenses/${id}?keepAdding=1`);
                }

                if (expenseId) {
                  navPromise = async () => router.back();
                }

                navPromise()
                  .then(() =>
                    update((session: any) => ({
                      ...session,
                      user: {
                        ...(session?.user ?? {}),
                        currency,
                      },
                    })),
                  )
                  .catch(console.error);
              }
            }
          },
        },
      );
    } catch (error) {
      console.error(error);
      if (error instanceof TRPCClientError && error.data?.zodError) {
        toast.error(t('errors.expense_invalid_input'));
      } else if (error instanceof Error) {
        toast.error(error.message);
      } else {
        toast.error(t('errors.expense_submission_failed'));
      }
    }
  }, [
    initialComment,
    description,
    currency,
    isNegative,
    amount,
    participants,
    category,
    expenseDate,
    expenseId,
    router,
    addExpenseMutation,
    group,
    paidBy,
    splitType,
    fileKey,
    setMultipleTransactions,
    transactionId,
    setIsTransactionLoading,
    cronExpression,
    multipleTransactions,
    setSingleTransaction,
    t,
    update,
  ]);

  const handleDescriptionChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setDescription(e.target.value ?? '');
    },
    [setDescription],
  );

  const clearTransaction = useCallback(() => {
    resetState();
    setInitialComment('');
    setShowInitialComment(false);
    setMultipleTransactions([]);
  }, [resetState, setMultipleTransactions]);

  const onConvertAmount: React.ComponentProps<typeof CurrencyConversion>['onSubmit'] = useCallback(
    ({ amount: absAmount, rate }) => {
      if (!previousCurrency) {
        return;
      }

      const targetAmount =
        (absAmount >= 0n ? 1n : -1n) *
        currencyConversion({
          amount: absAmount,
          rate,
          from: previousCurrency,
          to: currency,
        });
      setAmount(targetAmount);
      setAmountStr(getCurrencyHelpersCached(currency).toUIString(targetAmount, false, true));
      setPreviousCurrency(null);
    },
    [setAmount, setAmountStr, currency, getCurrencyHelpersCached, previousCurrency],
  );

  const currencyConversionComponent = React.useMemo(() => {
    if (currency === previousCurrency || previousCurrency === null || !amount || 0n === amount) {
      return null;
    }

    return (
      <CurrencyConversion
        onSubmit={onConvertAmount}
        amount={amount}
        currency={previousCurrency}
        editingTargetCurrency={currency}
      >
        <Button size="icon" variant="secondary" className="size-8">
          <CurrencyConversionIcon className="size-4" />
        </Button>
      </CurrencyConversion>
    );
  }, [amount, currency, onConvertAmount, previousCurrency]);

  const onBackButtonPress = useCallback(() => {
    router.back();
  }, [router]);

  const effectiveGroupTreasurerId = group ? (group.treasurerId ?? group.userId) : null;
  const isNonTreasurerGroup =
    null !== effectiveGroupTreasurerId &&
    undefined !== currentUser?.id &&
    effectiveGroupTreasurerId !== currentUser.id;
  const isLockedGroupStatus =
    Boolean(group) &&
    (GroupSettlementStatus.OPEN !== group?.settlementStatus || null !== group?.archivedAt);
  const isGroupWriteBlocked = isNonTreasurerGroup || isLockedGroupStatus;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <Button variant="ghost" className="text-primary px-0" onClick={onBackButtonPress}>
          {t('actions.cancel')}
        </Button>
        <div className="text-center">
          {expenseId ? t('actions.edit_expense') : t('actions.add_expense')}
        </div>
        <Button
          variant="ghost"
          className="text-primary px-0"
          disabled={
            isGroupWriteBlocked ||
            addExpenseMutation.isPending ||
            !amount ||
            '' === description ||
            isFileUploading ||
            !isExpenseSettled
          }
          onClick={addExpense}
        >
          {t('actions.save')}
        </Button>{' '}
      </div>
      {isGroupWriteBlocked ? (
        <div
          role="alert"
          className="liquid-surface flex items-start gap-3 rounded-2xl border-amber-400/35 bg-amber-400/10 p-3.5 text-xs text-amber-100"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          <div>
            <p className="font-semibold text-amber-200">
              {isNonTreasurerGroup ? 'Treasurer Only' : 'Group Bills Locked'}
            </p>
            <p className="mt-0.5 text-amber-100/80">
              {isNonTreasurerGroup
                ? 'Only this group’s treasurer can add or edit expenses.'
                : 'This group is no longer in Adding Bills (OPEN) status. Ask the treasurer to reopen expenses in Group Settings.'}
            </p>
          </div>
        </div>
      ) : null}
      <UserInput isEditing={Boolean(expenseId)} />
      {showFriends || (1 === participants.length && !group) ? (
        <SelectUserOrGroup enableSendingInvites={enableSendingInvites} />
      ) : (
        <>
          <div className="mt-4 grid grid-cols-[73px_minmax(0,1fr)] gap-2 sm:mt-10">
            <CategoryPicker category={category} onCategoryPick={setCategory} />
            <Input
              placeholder={t('expense_details.add_expense_details.description_placeholder')}
              value={description}
              onChange={handleDescriptionChange}
              className="text-lg placeholder:text-sm"
              autoFocus
            />
          </div>
          <div className="grid grid-cols-[73px_minmax(0,1fr)] gap-2">
            <CurrencyPicker currentCurrency={currency} onCurrencyPick={onCurrencyPick} />
            <CurrencyInput
              placeholder={t('expense_details.add_expense_details.amount_placeholder')}
              currency={currency}
              strValue={amtStr}
              allowExpressions
              allowNegative
              hideSymbol
              onValueChange={onUpdateAmount}
              rightIcon={currencyConversionComponent}
            />
          </div>
          {!expenseId && (
            <div className="grid h-20 grid-cols-[73px_minmax(0,1fr)] items-start gap-2">
              <button
                type="button"
                className="ring-offset-background flex h-10 w-full items-center justify-center rounded-md focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:outline-hidden"
                aria-label={t('comments.initial_label')}
                title={t('comments.initial_label')}
                aria-expanded={showInitialComment}
                aria-controls="initial-expense-comment"
                onClick={() => setShowInitialComment(!showInitialComment)}
              >
                <MessageSquare
                  className={cn(
                    'size-6',
                    showInitialComment || initialComment.trim() ? 'text-primary' : 'text-gray-300',
                  )}
                />
              </button>
              {showInitialComment && (
                <MultilineInput
                  id="initial-expense-comment"
                  aria-label={t('comments.initial_label')}
                  value={initialComment}
                  onChange={(event) => setInitialComment(event.target.value)}
                  maxLength={5000}
                  placeholder={t('comments.initial_placeholder')}
                  autoFocus
                />
              )}
            </div>
          )}
          <div className="h-[180px]">
            {amount && '' !== description ? (
              <>
                <div className="flex flex-col items-center justify-center text-sm text-gray-400 sm:mt-4 sm:flex-row">
                  <p>{t(`ui.expense.${isNegative ? 'received_by' : 'paid_by'}`)}</p>
                  <PayerSelectionForm>
                    <Button
                      variant="ghost"
                      className="text-primary h-8 max-w-full min-w-0 justify-start px-1.5 py-0 text-base sm:max-w-none"
                    >
                      <span className="max-w-full truncate">
                        {paidBy?.id === currentUser?.id
                          ? t(`ui.expense.${isNegative ? 'recipient' : 'payer'}.current_user`)
                          : displayName(paidBy)}
                      </span>
                    </Button>
                  </PayerSelectionForm>
                  <p>{t('ui.and')} </p>
                  <SplitExpenseForm>
                    <Button variant="ghost" className="text-primary h-8 px-1.5 py-0 text-base">
                      {generateSplitDescription(
                        splitType,
                        participants,
                        splitShares,
                        paidBy,
                        currentUser,
                        isNegative,
                      )}
                    </Button>
                  </SplitExpenseForm>
                </div>

                <div className="mt-4 flex items-start justify-between sm:mt-10">
                  <DateSelector
                    mode="single"
                    required
                    selected={expenseDate}
                    onSelect={setExpenseDate}
                  />
                  <div className="flex items-center gap-4">
                    <UploadFile />
                    <Button
                      className="min-w-[100px]"
                      size="sm"
                      loading={addExpenseMutation.isPending || isFileUploading}
                      disabled={
                        isGroupWriteBlocked ||
                        addExpenseMutation.isPending ||
                        !amount ||
                        '' === description ||
                        isFileUploading ||
                        !isExpenseSettled
                      }
                      onClick={addExpense}
                    >
                      {t('actions.save')}
                    </Button>
                  </div>
                </div>
              </>
            ) : null}
          </div>
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 lg:px-0">
            <div className="justify-self-start">
              {!recurrence && (
                <RecurrenceInput>
                  <Button variant="ghost" size="sm">
                    <RefreshCcwDot
                      className={cn(
                        cronExpression && 'text-primary',
                        (!amtStr || !description) && 'invisible',
                        'size-6',
                      )}
                    />
                    <span className="sr-only">{t('recurrence.toggle_options')}</span>
                  </Button>
                </RecurrenceInput>
              )}
              {expenseId && recurrence && (
                <EditRecurrenceDialog
                  recurrenceId={recurrence.id}
                  currentSchedule={cronExpression || recurrence.schedule}
                  onScheduleChange={setCronExpression}
                >
                  <Button variant="ghost" size="sm">
                    <RefreshCcwDot className="text-primary size-6" />
                    <span className="sr-only">{t('recurrence.toggle_options')}</span>
                  </Button>
                </EditRecurrenceDialog>
              )}
            </div>
            <SponsorUs />
            <div className="flex gap-2 justify-self-end">
              <AddBankTransactions bankConnectionEnabled={bankConnectionEnabled}>
                <Button
                  variant="ghost"
                  className="hover:text-foreground/80 items-center justify-between px-2"
                >
                  <Landmark
                    className={cn(transactionId ? 'text-primary' : 'text-white-500', 'h-6 w-6')}
                  />
                </Button>
              </AddBankTransactions>
              <Button
                variant="ghost"
                className={cn('px-2', transactionId ? 'text-red-500' : 'invisible')}
                disabled={!transactionId}
                onClick={clearTransaction}
              >
                <X className="h-6 w-6" />
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

const SponsorUs = () => {
  const { t } = useTranslation();
  return (
    <div className="flex justify-center">
      <Link href="https://github.com/sponsors/krokosik" target="_blank" className="mx-auto">
        <Button
          variant="outline"
          className="text-md hover:text-foreground/80 justify-between rounded-full border-pink-500"
        >
          <div className="flex items-center gap-4">
            <HeartHandshakeIcon className="h-5 w-5 text-pink-500" />
            {t('expense_details.add_expense_details.sponsor_us')}
          </div>
        </Button>
      </Link>
    </div>
  );
};
