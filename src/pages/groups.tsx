import { PlusIcon } from '@heroicons/react/24/solid';
import { GroupSettlementStatus } from '@prisma/client';
import { useTranslation } from 'next-i18next';
import Head from 'next/head';
import { useEffect, useMemo } from 'react';

import { BalanceEntry } from '~/components/Expense/BalanceEntry';
import { CreateGroup } from '~/components/group/CreateGroup';
import MainLayout from '~/components/Layout/MainLayout';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '~/components/ui/accordion';
import { Button } from '~/components/ui/button';
import { isCurrencyCode } from '~/lib/currency';
import { cn } from '~/lib/utils';
import { useAmbientStore } from '~/store/ambientStore';
import { useCurrencyPreferenceStore } from '~/store/currencyPreferenceStore';
import { type NextPageWithUser } from '~/types';
import { api } from '~/utils/api';
import { withI18nStaticProps } from '~/utils/i18n/server';

// Helper to transform balances object to array format
function transformBalances(balances: Record<string, bigint>) {
  return Object.entries(balances)
    .filter(([, amount]) => 0n !== amount)
    .map(([currency, amount]) => ({ currency, amount }));
}

const phaseBadge = (status: GroupSettlementStatus) => {
  switch (status) {
    case GroupSettlementStatus.OPEN:
      return { label: 'Adding Bills', cls: 'border-sky-400/30 bg-sky-400/15 text-sky-200' };
    case GroupSettlementStatus.SETTLING:
      return { label: 'Settling Open', cls: 'border-amber-400/35 bg-amber-400/15 text-amber-200' };
    case GroupSettlementStatus.CLOSED:
      return { label: 'Closed', cls: 'border-emerald-400/35 bg-emerald-400/15 text-emerald-200' };
    default:
      return { label: 'Adding Bills', cls: 'border-sky-400/30 bg-sky-400/15 text-sky-200' };
  }
};

const BalancePage: NextPageWithUser = () => {
  const { t } = useTranslation();
  const setPreset = useAmbientStore((s) => s.setPreset);
  const groupQuery = api.group.getAllGroupsWithBalances.useQuery();
  const archivedGroupQuery = api.group.getAllGroupsWithBalances.useQuery({ getArchived: true });
  const setGroupDefaultCurrency = useCurrencyPreferenceStore((s) => s.setGroupDefaultCurrency);

  useEffect(() => {
    setPreset('default');
  }, [setPreset]);

  useEffect(() => {
    groupQuery.data?.forEach(({ id, defaultCurrency }) => {
      if (isCurrencyCode(defaultCurrency)) {
        setGroupDefaultCurrency(id, defaultCurrency);
      }
    });
  }, [groupQuery.data, setGroupDefaultCurrency]);

  const actions = useMemo(
    () => (
      <CreateGroup>
        <Button variant="ghost" size="icon" aria-label={t('group_details.create_group.title')}>
          <PlusIcon />
        </Button>
      </CreateGroup>
    ),
    [t],
  );

  return (
    <>
      <Head>
        <title>{t('navigation.groups')}</title>
      </Head>
      <MainLayout title={t('navigation.groups')} actions={actions} loading={groupQuery.isPending}>
        <div className="mt-4 flex flex-col gap-3 pb-36">
          {0 === groupQuery.data?.length ? (
            <div className="liquid-surface mt-[20vh] flex flex-col items-center justify-center gap-6 rounded-3xl p-10 text-center">
              <p className="text-sm text-slate-400">
                Create your first hostel expense group to track shared bills and settle via a single
                Pay-To hub.
              </p>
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
              {groupQuery.data?.map((g) => {
                const badge = phaseBadge(g.settlementStatus);
                return (
                  <div key={g.id} className="liquid-row rounded-2xl p-3.5">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: g.accentColor }}
                        />
                        Hostel Group
                      </span>
                      <span
                        className={cn(
                          'rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                          badge.cls,
                        )}
                      >
                        {badge.label}
                      </span>
                    </div>
                    <BalanceEntry id={g.id} entity={g} balances={transformBalances(g.balances)} />
                  </div>
                );
              })}

              {/* Archived Groups Accordion */}
              {archivedGroupQuery.data && archivedGroupQuery.data.length > 0 && (
                <Accordion type="single" collapsible className="mt-4 w-full">
                  <AccordionItem value="archived-groups" className="border-white/[0.08]">
                    <AccordionTrigger className="text-left text-sm text-slate-400">
                      {t('group_details.group_info.archived')} ({archivedGroupQuery.data.length})
                    </AccordionTrigger>
                    <AccordionContent>
                      <div className="mt-3 flex flex-col gap-3">
                        {archivedGroupQuery.data.map((g) => (
                          <div key={g.id} className="liquid-row rounded-2xl p-3.5 opacity-75">
                            <BalanceEntry
                              id={g.id}
                              entity={g}
                              balances={transformBalances(g.balances)}
                            />
                          </div>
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

export const getStaticProps = withI18nStaticProps(['common', 'currencies']);

export default BalancePage;
