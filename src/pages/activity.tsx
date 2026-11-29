import { SplitType } from '@prisma/client';
import { type inferRouterOutputs } from '@trpc/server';
import { type ExpenseRouter } from '~/server/api/routers/expense';
import Head from 'next/head';
import Link from 'next/link';
import { InfiniteScroll } from '~/components/InfiniteScroll';
import { SearchInput } from '~/components/SearchInput';
import { keepPreviousSearchData, useSearch } from '~/hooks/useSearch';
import { flattenPages, nextPageParam } from '~/utils/pagination';
import MainLayout from '~/components/Layout/MainLayout';
import { EntityAvatar } from '~/components/ui/avatar';
import { type NextPageWithUser } from '~/types';
import { api } from '~/utils/api';
import { type TFunction } from 'next-i18next';
import { useTranslationWithUtils } from '~/hooks/useTranslationWithUtils';
import { withI18nStaticProps } from '~/utils/i18n/server';
import { RefreshCcwDot } from 'lucide-react';
import { RecurringExpenseIndicator } from '~/components/Expense/RecurringExpenseIndicator';
import { Button } from '~/components/ui/button';
import React from 'react';

function getPaymentString(
  currentUserId: number,
  amount: bigint,
  paidBy: number,
  expenseUserAmt: bigint,
  isSettlement: boolean,
  t: TFunction,
  toUIString: (value: bigint) => string,
  isDeleted?: boolean,
) {
  if (isDeleted) {
    return null;
  } else if (0n === expenseUserAmt) {
    return <div className="text-sm text-gray-400">{t('ui.not_involved')}</div>;
  } else if (isSettlement) {
    return (
      <div
        className={`${currentUserId === paidBy ? 'text-emerald-500' : 'text-orange-500'} text-sm`}
      >
        {t(currentUserId === paidBy ? 'activity.you_paid_amount' : 'activity.you_received_amount', {
          amount: toUIString(amount),
        })}
      </div>
    );
  } else {
    return (
      <div
        className={`${(currentUserId === paidBy) !== amount < 0n ? 'text-emerald-500' : 'text-orange-500'} text-sm`}
      >
        {t(
          (currentUserId === paidBy) !== amount < 0n
            ? 'ui.expense.statements.you_lent_amount'
            : 'ui.expense.statements.you_owe_amount',
          {
            amount: toUIString(expenseUserAmt),
          },
        )}
      </div>
    );
  }
}

type ActivityEntry = inferRouterOutputs<ExpenseRouter>['getAllExpenses']['items'][number];

const ActivityItem = React.memo(
  ({ entry: e, currentUserId }: { entry: ActivityEntry; currentUserId: number }) => {
    const { displayName, t, toUIDate, getCurrencyHelpersCached } = useTranslationWithUtils();
    const { toUIString } = getCurrencyHelpersCached(e.expense.currency);

    return (
      <Link
        href={`/expenses/${e.expenseId}`}
        key={e.expenseId}
        className="group/expense flex gap-2 [contain-intrinsic-size:auto_72px] [content-visibility:auto]"
      >
        <div className="mt-1">
          <EntityAvatar entity={e.expense.paidByUser} size={30} />
        </div>
        <div>
          {e.expense.deletedByUser ? (
            <p className="text-red-500 opacity-70">
              {t('activity.user_deleted_expense', {
                actor: e.expense.deletedByUser.id === currentUserId ? 'you' : 'other',
                user: displayName(e.expense.deletedByUser),
                expense: e.expense.name,
              })}
            </p>
          ) : (
            <p className="text-gray-300">
              {t(
                e.expense.paidByUser.id === currentUserId
                  ? e.expense.amount > 0n
                    ? 'activity.you_paid_for_expense'
                    : 'activity.you_received_for_expense'
                  : e.expense.amount > 0n
                    ? 'activity.user_paid_for_expense'
                    : 'activity.user_received_for_expense',
                {
                  user: displayName(e.expense.paidByUser),
                  amount: toUIString(e.expense.amount),
                  expense: e.expense.name,
                },
              )}
            </p>
          )}

          {getPaymentString(
            currentUserId,
            e.expense.amount,
            e.expense.paidBy,
            e.amount,
            e.expense.splitType === SplitType.SETTLEMENT,
            t,
            toUIString,
            !!e.expense.deletedBy,
          )}
          <p className="flex items-center gap-1 text-xs text-gray-500">
            {toUIDate(e.expense.expenseDate)}
            {null !== e.expense.recurrenceId && <RecurringExpenseIndicator />}
          </p>
        </div>
      </Link>
    );
  },
);

const ActivityList = React.memo(
  ({ items, currentUserId }: { items: ActivityEntry[]; currentUserId: number }) => (
    <>
      {items.map((entry) => (
        <ActivityItem key={entry.expenseId} entry={entry} currentUserId={currentUserId} />
      ))}
    </>
  ),
);

const ActivityPage: NextPageWithUser = ({ user }) => {
  const { t } = useTranslationWithUtils();
  const { value: searchValue, setValue: setSearchValue, search, isSearchPending } = useSearch();
  const expensesQuery = api.expense.getAllExpenses.useInfiniteQuery(
    { search },
    { getNextPageParam: nextPageParam, placeholderData: keepPreviousSearchData({}) },
  );
  const expenseItems = React.useMemo(() => flattenPages(expensesQuery.data), [expensesQuery.data]);

  const actions = React.useMemo(
    () => (
      <Link href="/recurring">
        <Button variant="ghost" size="sm">
          <RefreshCcwDot className="size-6" />
        </Button>
      </Link>
    ),
    [],
  );

  return (
    <>
      <Head>
        <title>{t('navigation.activity')}</title>
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <MainLayout title={t('navigation.activity')} actions={actions}>
        <div className="flex flex-col gap-4">
          <SearchInput
            isLoading={
              isSearchPending || (expensesQuery.isFetching && !expensesQuery.isFetchingNextPage)
            }
            value={searchValue}
            onChange={setSearchValue}
          />
          {!expensesQuery.isError && !expensesQuery.isPending && !expenseItems.length ? (
            <div className="mt-[30vh] text-center text-gray-400">{t('ui.no_activity')}</div>
          ) : null}
          <ActivityList items={expenseItems} currentUserId={user.id} />
          <InfiniteScroll
            hasNextPage={expensesQuery.hasNextPage}
            isFetching={expensesQuery.isFetching}
            isError={expensesQuery.isError}
            onLoadMore={
              expensesQuery.isError && !expensesQuery.isFetchNextPageError
                ? expensesQuery.refetch
                : expensesQuery.fetchNextPage
            }
          />
        </div>
      </MainLayout>
    </>
  );
};

ActivityPage.auth = true;

export const getStaticProps = withI18nStaticProps(['common']);

export default ActivityPage;
