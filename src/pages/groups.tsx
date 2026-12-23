import { PlusIcon } from '@heroicons/react/24/solid';
import { useTranslation } from 'next-i18next';
import Head from 'next/head';
import { useEffect, useMemo } from 'react';
import { BalanceEntry } from '~/components/Expense/BalanceEntry';
import { HideSettledToggle, SettledAccordion } from '~/components/Expense/SettledEntries';
import { CreateGroup } from '~/components/group/CreateGroup';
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
import { useSettledVisibilityStore } from '~/store/settledVisibilityStore';
import { partitionBySettled } from '~/utils/settled';

// Helper to transform balances object to array format
function transformBalances(balances: Record<string, bigint>) {
  return Object.entries(balances)
    .filter(([, amount]) => 0n !== amount)
    .map(([currency, amount]) => ({ currency, amount }));
}

const BalancePage: NextPageWithUser = () => {
  const { t } = useTranslation();
  const groupQuery = api.group.getAllGroupsWithBalances.useQuery();
  const archivedGroupQuery = api.group.getAllGroupsWithBalances.useQuery({ getArchived: true });
  const setGroupDefaultCurrency = useCurrencyPreferenceStore((s) => s.setGroupDefaultCurrency);

  useEffect(() => {
    groupQuery.data?.forEach(({ id, defaultCurrency }) => {
      if (isCurrencyCode(defaultCurrency)) {
        setGroupDefaultCurrency(id, defaultCurrency);
      }
    });
  }, [groupQuery.data, setGroupDefaultCurrency]);

  const hideSettled = useSettledVisibilityStore((s) => s.hideSettled);
  const groups = groupQuery.data ?? [];
  const { outstanding: outstandingGroups, settled: settledGroups } = hideSettled
    ? partitionBySettled(groups, (g) => transformBalances(g.balances))
    : { outstanding: groups, settled: [] };

  const actions = useMemo(
    () => (
      <div className="flex items-center">
        <HideSettledToggle />
        <CreateGroup>
          <Button variant="ghost" size="icon" aria-label={t('group_details.create_group.title')}>
            <PlusIcon />
          </Button>
        </CreateGroup>
      </div>
    ),
    [t],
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
              {outstandingGroups.map((g) => (
                <BalanceEntry
                  key={g.id}
                  id={g.id}
                  entity={g}
                  balances={transformBalances(g.balances)}
                />
              ))}

              {/* Settled Groups Accordion, only when settled entries are hidden */}
              <SettledAccordion count={settledGroups.length}>
                {settledGroups.map((g) => (
                  <BalanceEntry key={g.id} id={g.id} entity={g} />
                ))}
              </SettledAccordion>

              {/* Archived Groups Accordion */}
              {archivedGroupQuery.data && archivedGroupQuery.data.length > 0 && (
                <Accordion type="single" collapsible className="w-full">
                  <AccordionItem value="archived-groups">
                    <AccordionTrigger className="text-left text-sm text-gray-400">
                      {t('group_details.group_info.archived')} ({archivedGroupQuery.data.length})
                    </AccordionTrigger>
                    <AccordionContent>
                      <div className="mt-7 flex flex-col gap-8">
                        {archivedGroupQuery.data.map((g) => (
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
