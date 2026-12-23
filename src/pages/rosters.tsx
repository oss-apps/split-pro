import { ChevronRight, Plus, Search, Users } from 'lucide-react';
import Head from 'next/head';
import React, { useEffect, useState } from 'react';

import MainLayout from '~/components/Layout/MainLayout';
import { RosterDrawer } from '~/components/Rosters/RosterDrawer';
import { EntityAvatar } from '~/components/ui/avatar';
import { Button } from '~/components/ui/button';
import { Card, CardContent } from '~/components/ui/card';
import { Input } from '~/components/ui/input';
import { cn } from '~/lib/utils';
import { useAmbientStore } from '~/store/ambientStore';
import { type NextPageWithUser } from '~/types';
import { api } from '~/utils/api';
import { withI18nStaticProps } from '~/utils/i18n/server';

const MAX_ROSTER_MEMBERS = 50;

const capacityBarColor = (count: number) => {
  if (MAX_ROSTER_MEMBERS <= count) {
    return 'bg-rose-400';
  }
  if (40 <= count) {
    return 'bg-amber-400';
  }
  return 'bg-sky-400';
};

const RostersPage: NextPageWithUser = ({ user }) => {
  const setPreset = useAmbientStore((s) => s.setPreset);
  const rostersQuery = api.participantGroup.list.useQuery();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedRosterId, setSelectedRosterId] = useState<string | null>(null);
  const [filterText, setFilterText] = useState('');

  useEffect(() => {
    setPreset('default');
  }, [setPreset]);

  const rosters = rostersQuery.data ?? [];
  const activeRoster =
    null === selectedRosterId
      ? null
      : (rosters.find((item) => item.id === selectedRosterId) ?? null);

  const normalizedFilter = filterText.trim().toLowerCase();
  const visibleRosters = rosters.filter((roster) => {
    if ('' === normalizedFilter) {
      return true;
    }
    if (roster.name.toLowerCase().includes(normalizedFilter)) {
      return true;
    }
    return roster.members.some(
      ({ user: member }) =>
        (member.name ?? '').toLowerCase().includes(normalizedFilter) ||
        (member.email ?? '').toLowerCase().includes(normalizedFilter),
    );
  });

  const openCreateDrawer = () => {
    setSelectedRosterId(null);
    setDrawerOpen(true);
  };

  const openRosterDrawer = (rosterId: string) => {
    setSelectedRosterId(rosterId);
    setDrawerOpen(true);
  };

  return (
    <>
      <Head>
        <title>Saved Rosters</title>
      </Head>
      <MainLayout
        title="Rosters"
        loading={rostersQuery.isPending}
        actions={
          <Button size="sm" onClick={openCreateDrawer} className="gap-1.5">
            <Plus className="h-4 w-4" />
            New Roster
          </Button>
        }
      >
        <div className="mt-3 space-y-4">
          {0 === rosters.length ? (
            <Card className="mt-8">
              <CardContent className="flex flex-col items-center gap-4 px-6 py-10 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-3xl border border-sky-400/25 bg-sky-400/15 text-sky-300">
                  <Users className="h-7 w-7" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-lg font-semibold text-slate-100">No saved rosters yet</h2>
                  <p className="max-w-sm text-sm text-slate-400">
                    Create reusable hostel floor, wing, or mess rosters (up to 50 members each) so
                    any treasurer can import them into new expense groups in one tap.
                  </p>
                </div>
                <Button onClick={openCreateDrawer} className="mt-1 gap-1.5">
                  <Plus className="h-4 w-4" />
                  Create First Roster
                </Button>
              </CardContent>
            </Card>
          ) : (
            <>
              <Input
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Filter rosters or members..."
                rightIcon={<Search className="h-4 w-4 text-slate-400" />}
              />

              {0 === visibleRosters.length ? (
                <div className="liquid-row rounded-2xl p-6 text-center text-sm text-slate-400">
                  No rosters match &ldquo;{filterText}&rdquo;.
                </div>
              ) : (
                <div className="space-y-3">
                  {visibleRosters.map((roster) => {
                    const memberCount = roster.members.length;
                    const progressPercent = Math.min(
                      100,
                      Math.round((memberCount / MAX_ROSTER_MEMBERS) * 100),
                    );
                    const isMine = roster.createdById === user.id;

                    return (
                      <button
                        key={roster.id}
                        type="button"
                        onClick={() => openRosterDrawer(roster.id)}
                        className="liquid-row block w-full rounded-2xl p-4 text-left"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate text-base font-semibold text-slate-100">
                                {roster.name}
                              </span>
                              <span
                                className={cn(
                                  'rounded-full border px-2 py-0.5 text-[11px] font-medium',
                                  isMine
                                    ? 'border-sky-400/30 bg-sky-400/15 text-sky-300'
                                    : 'border-white/[0.1] bg-white/[0.06] text-slate-300',
                                )}
                              >
                                {isMine
                                  ? 'Created by you'
                                  : `By ${roster.createdBy.name ?? roster.createdBy.email ?? 'Member'}`}
                              </span>
                            </div>

                            {/* Avatar preview strip */}
                            <div className="flex items-center gap-1.5 pt-1">
                              {0 === memberCount ? (
                                <span className="text-xs text-slate-500">No members yet</span>
                              ) : (
                                <>
                                  <div className="flex -space-x-2">
                                    {roster.members.slice(0, 5).map(({ user: member }) => (
                                      <div
                                        key={member.id}
                                        className="rounded-full ring-2 ring-[#0b101b]"
                                      >
                                        <EntityAvatar entity={member} size={24} />
                                      </div>
                                    ))}
                                  </div>
                                  {5 < memberCount ? (
                                    <span className="pl-1 text-xs font-medium text-slate-400">
                                      +{memberCount - 5} more
                                    </span>
                                  ) : null}
                                </>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <span
                              className={cn(
                                'rounded-full border px-2.5 py-1 text-xs font-semibold',
                                MAX_ROSTER_MEMBERS <= memberCount
                                  ? 'border-rose-400/30 bg-rose-400/15 text-rose-300'
                                  : 'border-white/[0.12] bg-white/[0.06] text-slate-200',
                              )}
                            >
                              {memberCount} / {MAX_ROSTER_MEMBERS}
                            </span>
                            <ChevronRight className="h-4 w-4 text-slate-500" />
                          </div>
                        </div>

                        {/* Live capacity bar */}
                        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                          <div
                            className={cn(
                              'h-full rounded-full transition-all duration-300',
                              capacityBarColor(memberCount),
                            )}
                            style={{ width: `${progressPercent}%` }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        <RosterDrawer
          key={`${activeRoster?.id ?? 'new'}-${drawerOpen ? 'open' : 'closed'}`}
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
          roster={activeRoster}
          currentUserId={user.id}
        />
      </MainLayout>
    </>
  );
};

RostersPage.auth = true;

export const getStaticProps = withI18nStaticProps(['common']);

export default RostersPage;
