import { PendingSettlementStatus } from '@prisma/client';
import { CheckCircle2, Clock } from 'lucide-react';
import Head from 'next/head';
import Link from 'next/link';
import React, { useEffect } from 'react';

import MainLayout from '~/components/Layout/MainLayout';
import { Button } from '~/components/ui/button';
import { Card, CardContent } from '~/components/ui/card';
import { useAmbientStore } from '~/store/ambientStore';
import { type NextPageWithUser } from '~/types';
import { api } from '~/utils/api';
import { withI18nStaticProps } from '~/utils/i18n/server';

const PendingPage: NextPageWithUser = ({ user }) => {
  const setPreset = useAmbientStore((s) => s.setPreset);
  const queueQuery = api.settlement.listMyQueue.useQuery();

  const items = queueQuery.data ?? [];
  const actionRequiredCount = items.filter(
    (item) =>
      (PendingSettlementStatus.PENDING_PAYEE === item.status && item.payeeId === user.id) ||
      (PendingSettlementStatus.PENDING_TREASURER === item.status && item.treasurerId === user.id),
  ).length;

  useEffect(() => {
    setPreset(0 < actionRequiredCount ? 'pending' : 'settled');
  }, [actionRequiredCount, setPreset]);

  return (
    <>
      <Head>
        <title>Pending Settlements</title>
      </Head>
      <MainLayout title="Pending" loading={queueQuery.isPending}>
        <Card className="mt-6">
          <CardContent className="flex flex-col items-center gap-4 px-6 py-10 text-center">
            <div
              className={
                0 < actionRequiredCount
                  ? 'flex h-14 w-14 items-center justify-center rounded-3xl border border-amber-400/30 bg-amber-400/15 text-amber-300'
                  : 'flex h-14 w-14 items-center justify-center rounded-3xl border border-emerald-400/30 bg-emerald-400/15 text-emerald-300'
              }
            >
              {0 < actionRequiredCount ? (
                <Clock className="h-7 w-7" />
              ) : (
                <CheckCircle2 className="h-7 w-7" />
              )}
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-semibold text-slate-100">
                {0 < actionRequiredCount
                  ? `${actionRequiredCount} pending settlement${1 === actionRequiredCount ? '' : 's'} need your action`
                  : 'You are all caught up'}
              </h2>
              <p className="max-w-sm text-sm text-slate-400">
                The full 3-step Pending Settlements approval queue is being wired up next. Your
                active settlements across hostel groups will appear here.
              </p>
            </div>
            <Button asChild variant="secondary" className="mt-1">
              <Link href="/groups">Browse Groups</Link>
            </Button>
          </CardContent>
        </Card>
      </MainLayout>
    </>
  );
};

PendingPage.auth = true;

export const getStaticProps = withI18nStaticProps(['common']);

export default PendingPage;
