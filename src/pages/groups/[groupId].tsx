import { clsx } from 'clsx';
import {
  Archive,
  BarChartHorizontal,
  ChevronLeft,
  DoorOpen,
  Info,
  Merge,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { type GetServerSideProps } from 'next';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { InfiniteScroll } from '~/components/InfiniteScroll';
import { SearchInput } from '~/components/SearchInput';
import { flattenPages, nextPageParam } from '~/utils/pagination';
import { BalanceList } from '~/components/Expense/BalanceList';
import { ExpenseList } from '~/components/Expense/ExpenseList';
import AddMembers from '~/components/group/AddMembers';
import GroupMemberTotals from '~/components/group/GroupMemberTotals';
import GroupMyBalance from '~/components/group/GroupMyBalance';
import NoMembers from '~/components/group/NoMembers';
import { EntityActions, SettleUpButton } from '~/components/Layout/EntityActions';
import MainLayout from '~/components/Layout/MainLayout';
import { SettleUpDrawer, type SettleUpInitial } from '~/components/Settlement/SettleUpDrawer';
import { EntityAvatar } from '~/components/ui/avatar';
import { Button } from '~/components/ui/button';
import { AppDrawer } from '~/components/ui/drawer';
import { Label } from '~/components/ui/label';
import { SimpleConfirmationDialog } from '~/components/SimpleConfirmationDialog';
import { DefaultSplitSettings } from '~/components/DefaultSplit/DefaultSplitSettings';
import { Switch } from '~/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '~/components/ui/tabs';
import { UpdateName } from '~/components/Account/UpdateDetails';
import { CurrencyPicker } from '~/components/AddExpense/CurrencyPicker';
import { env } from '~/env';
import { keepPreviousSearchData, useSearch } from '~/hooks/useSearch';
import { useTranslationWithUtils } from '~/hooks/useTranslationWithUtils';
import { deserializeDefaultSplit } from '~/lib/defaultSplit';
import { isCurrencyCode, parseCurrencyCode } from '~/lib/currency';
import { db } from '~/server/db';
import { type NextPageWithUser } from '~/types';
import { api } from '~/utils/api';
import { customServerSideTranslations } from '~/utils/i18n/server';
import { useCurrencyPreferenceStore } from '~/store/currencyPreferenceStore';
import { isStringQueryParam } from '~/utils/queryParams';

const BalancePage: NextPageWithUser<{
  enableSendingInvites: boolean;
}> = ({ user, enableSendingInvites }) => {
  const { displayName, toUIDate, t, getCurrencyHelpersCached } = useTranslationWithUtils();
  const router = useRouter();
  const groupId = isStringQueryParam(router.query.groupId)
    ? parseInt(router.query.groupId)
    : Number.NaN;

  const setGroupDefaultCurrency = useCurrencyPreferenceStore((s) => s.setGroupDefaultCurrency);

  const groupDetailQuery = api.group.getGroupDetails.useQuery(
    { groupId },
    { enabled: router.isReady && Boolean(groupId) },
  );
  const groupTotalQuery = api.group.getGroupTotals.useQuery(
    { groupId },
    { enabled: router.isReady && Boolean(groupId) },
  );
  const { value: searchValue, setValue: setSearchValue, search, isSearchPending } = useSearch();
  const expensesQuery = api.expense.getGroupExpenses.useInfiniteQuery(
    { groupId, search },
    {
      getNextPageParam: nextPageParam,
      enabled: router.isReady && Boolean(groupId),
      placeholderData: keepPreviousSearchData({ groupId }),
    },
  );
  const expenseItems = flattenPages(expensesQuery.data);
  const deleteGroupMutation = api.group.delete.useMutation();
  const leaveGroupMutation = api.group.leaveGroup.useMutation();
  const toggleArchiveMutation = api.group.toggleArchive.useMutation();
  const toggleSimplifyDebtsMutation = api.group.toggleSimplifyDebts.useMutation();
  const updateGroupDetailsMutation = api.group.updateGroupDetails.useMutation();
  const upsertDefaultSplitMutation = api.group.upsertDefaultSplit.useMutation();
  const clearDefaultSplitMutation = api.group.clearDefaultSplit.useMutation();

  const [settleUpOpen, setSettleUpOpen] = useState(false);
  const [settleUpInitial, setSettleUpInitial] = useState<SettleUpInitial | undefined>(undefined);

  /* Next reuses this component when only `groupId` changes (back/forward between groups), so
     reset the drawer and the previous group's prefill can't be saved into the new group.
     `Object.is` because `groupId` is NaN before the router is ready, and NaN !== NaN. */
  const [prevGroupId, setPrevGroupId] = useState(groupId);
  if (!Object.is(prevGroupId, groupId)) {
    setPrevGroupId(groupId);
    setSettleUpOpen(false);
    setSettleUpInitial(undefined);
  }

  const onSettleUpOpenChange = useCallback((open: boolean) => {
    setSettleUpOpen(open);
    if (!open) {
      setSettleUpInitial(undefined);
    }
  }, []);

  const onSettleBalance = useCallback((initial: SettleUpInitial) => {
    setSettleUpInitial(initial);
    setSettleUpOpen(true);
  }, []);

  const isAdmin = groupDetailQuery.data?.userId === user.id;
  const isArchived = Boolean(groupDetailQuery.data?.archivedAt);
  const canDeleteOrArchive =
    groupDetailQuery.data?.userId === user.id &&
    !groupDetailQuery.data?.groupBalances.find((bal) => 0n !== bal.amount);
  const canLeave = !groupDetailQuery.data?.groupBalances.find(
    (bal) => 0n !== bal.amount && bal.userId === user.id,
  );

  const onGroupDelete = useCallback(() => {
    deleteGroupMutation.mutate(
      { groupId },
      {
        onSuccess: () => {
          router.replace('/groups').catch(console.error);
        },
        onError: (e) => {
          toast.error(t('errors.something_went_wrong'));
          console.error(e);
        },
      },
    );
  }, [groupId, deleteGroupMutation, router, t]);

  const onGroupLeave = useCallback(
    (userId?: number) => {
      leaveGroupMutation.mutate(
        { groupId, userId },
        {
          onSuccess: () => {
            if (!userId) {
              router.replace('/groups').catch(console.error);
            } else {
              groupDetailQuery.refetch().catch(console.error);
            }
          },
          onError: (e) => {
            toast.error(t('errors.something_went_wrong'));
            console.error(e);
          },
        },
      );
    },
    [groupId, leaveGroupMutation, groupDetailQuery, router, t],
  );

  useEffect(() => {
    if (isCurrencyCode(groupDetailQuery.data?.defaultCurrency)) {
      setGroupDefaultCurrency(groupId, groupDetailQuery.data.defaultCurrency);
    }
  }, [groupDetailQuery.data?.defaultCurrency, setGroupDefaultCurrency, groupId]);

  return (
    <>
      <Head>
        <title>
          {groupDetailQuery.data?.name} | {t('group_details.title')}
        </title>
      </Head>
      <MainLayout
        title={
          <div className="flex items-center">
            <Button variant="ghost" onClick={() => router.replace(`/groups`)} className="mr-2 p-0">
              <ChevronLeft className="h-6 w-6" />
            </Button>
            <p className="text-lg">{groupDetailQuery.data?.name}</p>
          </div>
        }
        actions={
          <div className="flex gap-2">
            <AppDrawer
              title={t('group_details.group_statistics.title')}
              trigger={<BarChartHorizontal className="h-6 w-6" />}
              className="h-[85vh]"
            >
              <>
                <p className="font-semibold">
                  {t('group_details.group_statistics.total_expenses')}
                </p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {/* oxlint-disable no-underscore-dangle -- Prisma's generated aggregate API uses the `_sum` field name. */}
                  {groupTotalQuery.data?.map((total, index, arr) =>
                    null != total._sum.amount ? (
                      <Fragment key={total.currency}>
                        <div className="flex flex-wrap gap-1">
                          {getCurrencyHelpersCached(total.currency).toUIString(total._sum.amount)}
                        </div>
                        {index < arr.length - 1 ? <span>+</span> : null}
                      </Fragment>
                    ) : null,
                  )}
                  {/* oxlint-enable no-underscore-dangle */}
                </div>
                {groupDetailQuery.data?.expenses[0] && (
                  <div className="mt-8">
                    <p className="font-semibold">
                      {t('group_details.group_statistics.first_expense')}
                    </p>
                    <p>
                      {toUIDate(groupDetailQuery.data.expenses[0].createdAt, {
                        year: true,
                      })}
                    </p>
                  </div>
                )}
                <GroupMemberTotals
                  groupId={groupId}
                  defaultCurrency={groupDetailQuery.data?.defaultCurrency}
                />
              </>
            </AppDrawer>
            <AppDrawer
              title={t('group_details.group_info.title')}
              trigger={<Info className="h-6 w-6" />}
              className="h-[85vh]"
            >
              <>
                <div className="flex items-center justify-between">
                  <div className="text-primary text-xl font-semibold">
                    {groupDetailQuery.data?.name ?? ''}
                  </div>
                  <UpdateName
                    className="mr-2 size-5"
                    defaultName={groupDetailQuery.data?.name ?? ''}
                    defaultImage={groupDetailQuery.data?.image ?? null}
                    onNameSubmit={async (values) => {
                      try {
                        await updateGroupDetailsMutation.mutateAsync({
                          groupId,
                          name: values.name,
                          image: values.image,
                        });
                        toast.success(t('group_details.messages.group_name_updated'), {
                          duration: 1500,
                        });
                        await groupDetailQuery.refetch();
                      } catch (error) {
                        toast.error(t('errors.group_name_update_failed'));
                        console.error(error);
                      }
                    }}
                  />
                </div>

                <p className="mt-5 font-semibold">{t('group_details.group_info.members')}</p>
                <div className="mt-2 flex flex-col gap-2">
                  {groupDetailQuery.data?.groupUsers.map((groupUser) => (
                    <div key={groupUser.userId} className="flex items-center justify-between">
                      <div className={clsx('flex items-center gap-2 rounded-md py-1.5')}>
                        <EntityAvatar entity={groupUser.user} />
                        <p>{displayName(groupUser.user)}</p>
                      </div>
                      {groupUser.userId === groupDetailQuery.data?.userId ? (
                        <p className="text-sm text-gray-400">{t('actors.owner')}</p>
                      ) : (
                        isAdmin &&
                        (() => {
                          const canLeaveMember = !groupDetailQuery.data?.groupBalances.find(
                            (b) => 0n !== b.amount && b.userId === groupUser.userId,
                          );

                          return (
                            <SimpleConfirmationDialog
                              title={
                                canLeaveMember
                                  ? t('group_details.group_info.remove_member_details.title')
                                  : ''
                              }
                              description={
                                canLeaveMember
                                  ? t('group_details.group_info.remove_member_details.can_remove')
                                  : t('group_details.group_info.remove_member_details.cant_remove')
                              }
                              hasPermission={canLeaveMember}
                              onConfirm={() => onGroupLeave(groupUser.userId)}
                              loading={leaveGroupMutation.isPending}
                              variant="destructive"
                            >
                              <Button
                                variant="ghost"
                                className="justify-start p-0 text-left text-red-500 hover:text-red-500 hover:opacity-90"
                              >
                                <X className="mr-2 h-5 w-5" />
                              </Button>
                            </SimpleConfirmationDialog>
                          );
                        })()
                      )}
                    </div>
                  ))}
                </div>

                <div className="mt-6">
                  <p className="font-semibold">
                    {t('group_details.group_info.default_balance_currency')}
                  </p>
                  <CurrencyPicker
                    className="mt-2"
                    currentCurrency={
                      groupDetailQuery.data?.defaultCurrency &&
                      isCurrencyCode(groupDetailQuery.data.defaultCurrency)
                        ? parseCurrencyCode(groupDetailQuery.data.defaultCurrency)
                        : null
                    }
                    allowClear
                    onCurrencyPick={(currency) => {
                      if (!groupDetailQuery.data) {
                        return;
                      }

                      updateGroupDetailsMutation.mutate(
                        {
                          groupId,
                          name: groupDetailQuery.data.name,
                          image: groupDetailQuery.data.image,
                          defaultCurrency: currency,
                        },
                        {
                          onSuccess: () => {
                            toast.success(
                              t('group_details.messages.default_balance_currency_updated'),
                            );
                            setGroupDefaultCurrency(groupId, currency);
                            void groupDetailQuery.refetch();
                          },
                          onError: () => {
                            toast.error(t('errors.setting_update_failed'));
                          },
                        },
                      );
                    }}
                  />
                </div>

                <div className="mt-6">
                  <p className="font-semibold">{t('group_details.group_info.default_split')}</p>
                  <div className="mt-2 flex items-center gap-2">
                    <DefaultSplitSettings
                      participants={
                        groupDetailQuery.data?.groupUsers.map((groupUser) => groupUser.user) ?? []
                      }
                      defaultSplit={groupDetailQuery.data?.defaultSplit}
                      triggerLabel={t('group_details.group_info.configure_default_split')}
                      disabled={isArchived || !groupDetailQuery.data}
                      onSave={(defaultSplit) => {
                        upsertDefaultSplitMutation.mutate(
                          { groupId, defaultSplit },
                          {
                            onSuccess: () => {
                              toast.success(t('group_details.messages.default_split_updated'));
                              void groupDetailQuery.refetch();
                            },
                            onError: () => {
                              toast.error(t('errors.setting_update_failed'));
                            },
                          },
                        );
                      }}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={
                        isArchived ||
                        !deserializeDefaultSplit(groupDetailQuery.data?.defaultSplit) ||
                        clearDefaultSplitMutation.isPending
                      }
                      onClick={() => {
                        clearDefaultSplitMutation.mutate(
                          { groupId },
                          {
                            onSuccess: () => {
                              toast.success(t('group_details.messages.default_split_cleared'));
                              void groupDetailQuery.refetch();
                            },
                            onError: () => {
                              toast.error(t('errors.setting_update_failed'));
                            },
                          },
                        );
                      }}
                    >
                      {t('expense_details.clear')}
                    </Button>
                  </div>
                </div>
              </>
              {groupDetailQuery.data?.createdAt && (
                <div className="mt-8">
                  <p className="font-semibold">{t('group_details.group_info.group_created')}</p>
                  <p>{toUIDate(groupDetailQuery.data.createdAt, { year: true })}</p>
                </div>
              )}
              <div className="mt-8">
                <p className="font-semibold">{t('group_details.group_info.actions')}</p>
                <div className="child:h-7 mt-2 flex flex-col gap-4">
                  <Label className="flex cursor-pointer items-center justify-between">
                    <p className="flex items-center">
                      <Merge className="mr-2 size-4" />{' '}
                      {t('group_details.group_info.simplify_debts')}
                    </p>
                    <Switch
                      id="simplify-debts"
                      disabled={isArchived}
                      checked={groupDetailQuery.data?.simplifyDebts ?? false}
                      onCheckedChange={() => {
                        toggleSimplifyDebtsMutation.mutate(
                          { groupId },
                          {
                            onSuccess: () => {
                              void groupDetailQuery.refetch();
                            },
                            onError: () => {
                              toast.error(t('errors.setting_update_failed'));
                            },
                          },
                        );
                      }}
                    />
                  </Label>
                  <Label className="flex cursor-pointer items-center justify-between">
                    <p className="flex items-center">
                      <Archive className="mr-2 size-4" />{' '}
                      {t('group_details.group_info.archive_group')}
                    </p>
                    <Switch
                      id="archive-group"
                      checked={groupDetailQuery.data?.archivedAt !== null}
                      onCheckedChange={() => {
                        toggleArchiveMutation.mutate(
                          { groupId },
                          {
                            onSuccess: () => {
                              void groupDetailQuery.refetch();
                            },
                            onError: (error) => {
                              toast.error(error.message);
                            },
                          },
                        );
                      }}
                    />
                  </Label>
                  {isAdmin ? (
                    <SimpleConfirmationDialog
                      title={
                        canDeleteOrArchive
                          ? t('group_details.group_info.delete_group_details.title')
                          : ''
                      }
                      description={
                        canDeleteOrArchive
                          ? t('group_details.group_info.delete_group_details.can_delete')
                          : t('group_details.group_info.delete_group_details.cant_delete')
                      }
                      hasPermission={canDeleteOrArchive}
                      onConfirm={onGroupDelete}
                      loading={deleteGroupMutation.isPending}
                      variant="destructive"
                    >
                      <Button
                        variant="ghost"
                        className="justify-start p-0 text-left text-red-500 hover:text-red-500 hover:opacity-90"
                      >
                        <Trash2 className="mr-2 size-4" />{' '}
                        {t('group_details.group_info.delete_group')}
                      </Button>
                    </SimpleConfirmationDialog>
                  ) : (
                    <SimpleConfirmationDialog
                      title={
                        canLeave ? t('group_details.group_info.leave_group_details.title') : ''
                      }
                      description={
                        canLeave
                          ? t('group_details.group_info.leave_group_details.can_leave')
                          : t('group_details.group_info.leave_group_details.cant_leave')
                      }
                      hasPermission={canLeave}
                      onConfirm={onGroupLeave}
                      loading={leaveGroupMutation.isPending}
                      variant="destructive"
                    >
                      <Button
                        variant="ghost"
                        className="justify-start p-0 text-left text-red-500 hover:text-red-500 hover:opacity-90"
                      >
                        <DoorOpen className="mr-2 h-5 w-5" />{' '}
                        {t('group_details.group_info.leave_group')}
                      </Button>
                    </SimpleConfirmationDialog>
                  )}
                </div>
              </div>
            </AppDrawer>
          </div>
        }
        header={
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => router.replace(`/groups`)} className="mr-2 p-0">
              <ChevronLeft className="h-6 w-6" />
            </Button>
            <EntityAvatar entity={groupDetailQuery.data} size={30} />
            <p className="text-lg">{groupDetailQuery.data?.name}</p>
          </div>
        }
        loading={groupDetailQuery.isPending}
      >
        {1 === groupDetailQuery.data?.groupUsers.length &&
        !searchValue &&
        !isSearchPending &&
        !expensesQuery.isFetching &&
        !expensesQuery.isError &&
        !expenseItems.length ? (
          <div className="h-[85vh]">
            <NoMembers group={groupDetailQuery.data} enableSendingInvites={enableSendingInvites} />
          </div>
        ) : (
          <div className="transition-discrete starting:opacity-0">
            <div className="mb-4">
              {isArchived && (
                <div className="mb-4 flex justify-center gap-2 overflow-y-auto pb-4">
                  <p>
                    {t('group_details.group_info.archived')} {t('ui.on')}{' '}
                    {toUIDate(groupDetailQuery.data!.archivedAt!)}
                  </p>
                </div>
              )}
              <GroupMyBalance
                userId={user.id}
                groupBalances={groupDetailQuery.data?.groupBalances}
                users={groupDetailQuery.data?.groupUsers.map((gu) => gu.user)}
                groupId={groupId}
              />
            </div>
            <EntityActions
              className="mb-4 flex justify-center gap-2 overflow-y-auto border-b pb-4"
              addExpenseHref={`/add?groupId=${groupId}`}
              addExpenseDisabled={isArchived}
              settleUp={
                groupDetailQuery.data ? (
                  <SettleUpDrawer
                    context={{
                      kind: 'group',
                      groupId,
                      members: groupDetailQuery.data.groupUsers.map((gu) => gu.user),
                      balances: groupDetailQuery.data.groupBalances,
                      defaultCurrency: groupDetailQuery.data.defaultCurrency,
                    }}
                    open={settleUpOpen}
                    onOpenChange={onSettleUpOpenChange}
                    initial={settleUpInitial}
                    trigger={<SettleUpButton disabled={isArchived} />}
                  />
                ) : (
                  <SettleUpButton disabled />
                )
              }
              extra={
                <AddMembers
                  group={groupDetailQuery.data}
                  enableSendingInvites={enableSendingInvites}
                >
                  <Button size="sm" responsiveIcon variant="secondary" disabled={isArchived}>
                    <UserPlus className="size-4 text-gray-400" /> {t('group_details.add_members')}
                  </Button>
                </AddMembers>
              }
            />
            <Tabs defaultValue="expenses">
              <TabsList className="mx-auto grid w-full max-w-96 grid-cols-2">
                <TabsTrigger value="expenses">{t('group_details.tabs.expenses')}</TabsTrigger>
                <TabsTrigger value="balances">{t('group_details.tabs.balances')}</TabsTrigger>
              </TabsList>
              <TabsContent value="expenses">
                <SearchInput
                  isLoading={
                    isSearchPending ||
                    (expensesQuery.isFetching && !expensesQuery.isFetchingNextPage)
                  }
                  value={searchValue}
                  onChange={setSearchValue}
                  className="mb-2"
                />
                <ExpenseList
                  userId={user.id}
                  expenses={expenseItems}
                  contactId={groupId}
                  isLoading={expensesQuery.isPending || expensesQuery.isError}
                  isGroup
                />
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
              </TabsContent>
              <TabsContent value="balances">
                <BalanceList
                  groupBalances={groupDetailQuery.data?.groupBalances}
                  users={groupDetailQuery.data?.groupUsers.map((gu) => gu.user)}
                  onSettle={isArchived ? undefined : onSettleBalance}
                />
              </TabsContent>
            </Tabs>
          </div>
        )}
      </MainLayout>
    </>
  );
};

BalancePage.auth = true;

export default BalancePage;

export const getServerSideProps: GetServerSideProps = async (context) => {
  const group = await db.group.findFirst({
    where: {
      id: Number(context.query.groupId),
    },
  });

  if (!group) {
    return {
      redirect: {
        destination: '/groups',
        permanent: false,
      },
    };
  }

  return {
    props: {
      ...(await customServerSideTranslations(context.locale, ['common', 'currencies'])),
      enableSendingInvites: env.ENABLE_SENDING_INVITES,
    },
  };
};
