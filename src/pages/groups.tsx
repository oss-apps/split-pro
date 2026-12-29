import { PlusIcon } from '@heroicons/react/24/solid';
import { useTranslation } from 'next-i18next';
import Head from 'next/head';
import { useEffect, useMemo } from 'react';
import { BalanceEntry } from '~/components/Expense/BalanceEntry';
import { CreateGroup } from '~/components/group/CreateGroup';
import { GroupSortMenu } from '~/components/group/GroupSortMenu';
import MainLayout from '~/components/Layout/MainLayout';
import { Button } from '~/components/ui/button';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '~/components/ui/accordion';
import { type NextPageWithUser } from '~/types';
import { api } from '~/utils/api';
import { withI18nStaticProps } from '~/utils/i18n/server';
import { useCurrencyPreferenceStore } from '~/store/currencyPreferenceStore';
import { isCurrencyCode } from '~/lib/currency';
import { sortGroups } from '~/lib/groupSort';
import { useGroupSortStore } from '~/store/groupSortStore';

// Helper to transform balances object to array format
function transformBalances(balances: Record<string, bigint>) {
  return Object.entries(balances)
    .filter(([, amount]) => 0n !== amount)
    .map(([currency, amount]) => ({ currency, amount }));
}

const BalancePage: NextPageWithUser = ({ user }) => {
  const { t, i18n } = useTranslation();
  const groupQuery = api.group.getAllGroupsWithBalances.useQuery();
  const archivedGroupQuery = api.group.getAllGroupsWithBalances.useQuery({ getArchived: true });
  const setGroupDefaultCurrency = useCurrencyPreferenceStore((s) => s.setGroupDefaultCurrency);
  const sortKey = useGroupSortStore((s) => s.key);
  const sortReversed = useGroupSortStore((s) => s.reversed);

  /* The balance sort compares one currency and never converts: the default currency from the
     account settings, else the currency last used for an expense. */
  const sortCurrency = isCurrencyCode(user.defaultCurrency) ? user.defaultCurrency : user.currency;

  const sortOptions = {
    key: sortKey,
    reversed: sortReversed,
    locale: i18n.language,
    currency: sortCurrency,
  };
  const groups = groupQuery.data && sortGroups(groupQuery.data, sortOptions);
  const archivedGroups =
    archivedGroupQuery.data && sortGroups(archivedGroupQuery.data, sortOptions);

  useEffect(() => {
    groupQuery.data?.forEach(({ id, defaultCurrency }) => {
      if (isCurrencyCode(defaultCurrency)) {
        setGroupDefaultCurrency(id, defaultCurrency);
      }
    });
  }, [groupQuery.data, setGroupDefaultCurrency]);

  const actions = useMemo(
    () => (
      <div className="flex items-center">
        <GroupSortMenu currency={sortCurrency} />
        <CreateGroup>
          <Button variant="ghost" size="icon" aria-label={t('group_details.create_group.title')}>
            <PlusIcon className="h-6 w-6" />
          </Button>
        </CreateGroup>
      </div>
    ),
    [t, sortCurrency],
  );

  return (
    <>
      <Head>
        <title>{t('navigation.groups')}</title>
      </Head>
      <MainLayout title={t('navigation.groups')} actions={actions} loading={groupQuery.isPending}>
        <div className="mt-7 flex flex-col gap-8 pb-36">
          {0 === groupQuery.data?.length ? (
            <div className="mt-[30vh] flex flex-col items-center justify-center gap-20">
              <CreateGroup>
                <Button>
                  <PlusIcon className="mr-2 h-4 w-4" />
                  {t('actions.create')}
                </Button>
              </CreateGroup>
            </div>
          ) : (
            <>
              {/* Active Groups */}
              {groups?.map((g) => (
                <BalanceEntry
                  key={g.id}
                  id={g.id}
                  entity={g}
                  balances={transformBalances(g.balances)}
                />
              ))}

              {/* Archived Groups Accordion */}
              {archivedGroups && archivedGroups.length > 0 && (
                <Accordion type="single" collapsible className="w-full">
                  <AccordionItem value="archived-groups">
                    <AccordionTrigger className="text-left text-sm text-gray-400">
                      {t('group_details.group_info.archived')} ({archivedGroups.length})
                    </AccordionTrigger>
                    <AccordionContent>
                      <div className="mt-7 flex flex-col gap-8">
                        {archivedGroups.map((g) => (
                          <BalanceEntry key={g.id} id={g.id} entity={g} />
                        ))}
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              )}
            </>
          )}
        </div>
      </MainLayout>
    </>
  );
};

BalancePage.auth = true;

export const getStaticProps = withI18nStaticProps(['common']);

export default BalancePage;
