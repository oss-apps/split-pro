import { zodResolver } from '@hookform/resolvers/zod';
import Avatar from 'boring-avatars';
import { Check, Search, ShieldCheck, Users, Wallet } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { type TFunction, useTranslation } from 'next-i18next';
import { useRouter } from 'next/router';
import React, { useCallback, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';

import { AppDrawer } from '~/components/ui/drawer';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select';
import { ACCENT_COLOR_SWATCHES, DEFAULT_ACCENT_COLOR } from '~/lib/accentColors';
import { cn } from '~/lib/utils';
import { api } from '~/utils/api';

import { Form, FormControl, FormField, FormItem, FormMessage } from '../ui/form';

const groupSchema = (t: TFunction) =>
  z.object({
    name: z
      .string({
        error: (issue) => (undefined === issue.input ? t('errors.name_required') : undefined),
      })
      .min(1, { message: t('errors.name_required') }),
  });

type CreateGroupFormValues = z.infer<ReturnType<typeof groupSchema>>;

interface MemberOption {
  id: number;
  name: string;
  email?: string | null;
}

const PAY_TO_LATER_VALUE = '__later__';

export const CreateGroup: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { t } = useTranslation();
  const { data: session } = useSession();
  const currentUserId = session?.user?.id;
  const currentUserName = session?.user?.name ?? session?.user?.email ?? 'You';

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [accentColor, setAccentColor] = useState<string>(DEFAULT_ACCENT_COLOR);
  const [selectedRosterIds, setSelectedRosterIds] = useState<string[]>([]);
  const [selectedMemberIds, setSelectedMemberIds] = useState<number[]>([]);
  const [treasurerId, setTreasurerId] = useState<number | null>(null);
  const [payToUserId, setPayToUserId] = useState<number | null>(null);
  const [memberSearch, setMemberSearch] = useState('');

  const createGroup = api.group.create.useMutation(undefined);
  const rostersQuery = api.participantGroup.list.useQuery(undefined, { enabled: drawerOpen });
  const friendsQuery = api.user.getFriends.useQuery(undefined, { enabled: drawerOpen });
  const discoverableQuery = api.user.getDiscoverableUsers.useQuery(undefined, {
    enabled: drawerOpen,
  });
  const utils = api.useUtils();

  const groupForm = useForm<CreateGroupFormValues>({
    resolver: zodResolver(groupSchema(t)),
    defaultValues: { name: '' },
  });
  const groupName = useWatch({ control: groupForm.control, name: 'name' });

  const router = useRouter();

  const knownUsersMap = new Map<number, MemberOption>();
  if (undefined !== currentUserId) {
    knownUsersMap.set(currentUserId, {
      id: currentUserId,
      name: `${currentUserName} (You)`,
      email: session?.user?.email ?? null,
    });
  }
  (friendsQuery.data ?? []).forEach((friend) => {
    if (!knownUsersMap.has(friend.id) && !friend.deletedAt) {
      knownUsersMap.set(friend.id, {
        id: friend.id,
        name: friend.name ?? friend.email ?? `User #${friend.id}`,
        email: friend.email,
      });
    }
  });
  (discoverableQuery.data ?? []).forEach((u) => {
    if (!knownUsersMap.has(u.id)) {
      knownUsersMap.set(u.id, {
        id: u.id,
        name: u.name ?? `User #${u.id}`,
        email: null,
      });
    }
  });
  (rostersQuery.data ?? []).forEach((roster) => {
    roster.members.forEach(({ user: member }) => {
      if (!knownUsersMap.has(member.id) && !member.deletedAt) {
        knownUsersMap.set(member.id, {
          id: member.id,
          name: member.name ?? member.email ?? `User #${member.id}`,
          email: member.email,
        });
      }
    });
  });

  const rosterMemberIds = (rostersQuery.data ?? [])
    .filter((roster) => selectedRosterIds.includes(roster.id))
    .flatMap((roster) => roster.members.map((member) => member.userId));

  const effectiveTreasurerId = treasurerId ?? currentUserId ?? null;
  const deduplicatedMemberIds = [
    ...new Set([
      ...(undefined !== currentUserId ? [currentUserId] : []),
      ...(null !== effectiveTreasurerId ? [effectiveTreasurerId] : []),
      ...(null !== payToUserId ? [payToUserId] : []),
      ...rosterMemberIds,
      ...selectedMemberIds,
    ]),
  ];

  const allUserOptions = [...knownUsersMap.values()].sort((a, b) => {
    if (a.id === currentUserId) {
      return -1;
    }
    if (b.id === currentUserId) {
      return 1;
    }
    return a.name.localeCompare(b.name);
  });

  const normalizedSearch = memberSearch.trim().toLowerCase();
  const contactOptions = allUserOptions.filter((option) => {
    if (option.id === currentUserId) {
      return false;
    }
    if ('' === normalizedSearch) {
      return true;
    }
    return (
      option.name.toLowerCase().includes(normalizedSearch) ||
      (option.email ?? '').toLowerCase().includes(normalizedSearch)
    );
  });

  const resetHostelFields = useCallback(() => {
    groupForm.reset({ name: '' });
    setAccentColor(DEFAULT_ACCENT_COLOR);
    setSelectedRosterIds([]);
    setSelectedMemberIds([]);
    setTreasurerId(null);
    setPayToUserId(null);
    setMemberSearch('');
  }, [groupForm]);

  const onGroupSubmit = useCallback(
    async (values: CreateGroupFormValues) => {
      try {
        const payload = {
          name: values.name,
          ...(DEFAULT_ACCENT_COLOR !== accentColor ? { accentColor } : {}),
          ...(null !== treasurerId && treasurerId !== currentUserId ? { treasurerId } : {}),
          ...(null !== payToUserId ? { payToUserId } : {}),
          ...(0 < selectedRosterIds.length ? { participantGroupIds: selectedRosterIds } : {}),
          ...(0 < selectedMemberIds.length ? { memberIds: selectedMemberIds } : {}),
        };

        await createGroup.mutateAsync(payload, {
          onSuccess: (data) => {
            utils.group.getAllGroupsWithBalances.refetch().catch(console.error);
            router
              .push(`/groups/${data.id}`)
              .then(() => {
                setDrawerOpen(false);
                resetHostelFields();
              })
              .catch(console.error);
          },
        });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Failed to create group');
      }
    },
    [
      accentColor,
      createGroup,
      currentUserId,
      payToUserId,
      resetHostelFields,
      router,
      selectedMemberIds,
      selectedRosterIds,
      treasurerId,
      utils.group.getAllGroupsWithBalances,
    ],
  );

  const handleOpenChange = useCallback(
    (openVal: boolean) => {
      if (openVal !== drawerOpen) {
        setDrawerOpen(openVal);
        if (!openVal) {
          resetHostelFields();
        }
      }
    },
    [drawerOpen, resetHostelFields],
  );

  const handleLeftActionClick = useCallback(() => {
    setDrawerOpen(false);
    resetHostelFields();
  }, [resetHostelFields]);

  const handleActionClick = useCallback(async () => {
    await groupForm.handleSubmit(onGroupSubmit)();
  }, [groupForm, onGroupSubmit]);

  const toggleRoster = (rosterId: string) => {
    setSelectedRosterIds((prev) =>
      prev.includes(rosterId) ? prev.filter((id) => id !== rosterId) : [...prev, rosterId],
    );
  };

  const toggleMember = (userId: number) => {
    setSelectedMemberIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );
  };

  const avatarColors = React.useMemo(
    () => [accentColor, '#1e293b', '#0f172a', '#e2e8f0', '#38bdf8'],
    [accentColor],
  );

  return (
    <AppDrawer
      open={drawerOpen}
      onOpenChange={handleOpenChange}
      trigger={children}
      leftAction={t('actions.cancel')}
      leftActionOnClick={handleLeftActionClick}
      title={t('group_details.create_group.title')}
      className="h-[85vh]"
      dialogClassName="sm:max-w-xl"
      actionTitle={t('actions.submit')}
      actionOnClick={handleActionClick}
      actionDisabled={createGroup.isPending}
    >
      <div className="w-full space-y-5 pb-4">
        <Form {...groupForm}>
          <form
            onSubmit={groupForm.handleSubmit(onGroupSubmit)}
            className="mt-2 flex w-full items-start gap-4"
          >
            <div
              className="shrink-0 rounded-full p-0.5"
              style={{ boxShadow: `0 0 0 2px ${accentColor}66` }}
            >
              <Avatar
                size={48}
                name={groupName || 'Hostel'}
                variant="bauhaus"
                colors={avatarColors}
              />
            </div>
            <FormField
              control={groupForm.control}
              name="name"
              render={({ field: formField }) => (
                <FormItem className="w-full">
                  <FormControl>
                    <Input
                      placeholder={t('group_details.create_group.group_name_placeholder')}
                      className="w-full py-2 text-base"
                      {...formField}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </form>
        </Form>

        {/* Curated Liquid Glass Accent Swatches */}
        <div className="space-y-2">
          <Label className="text-xs font-medium text-slate-300">Accent Color</Label>
          <div className="flex flex-wrap gap-2">
            {ACCENT_COLOR_SWATCHES.map((swatch) => {
              const selected = accentColor === swatch.hex;
              return (
                <button
                  key={swatch.hex}
                  type="button"
                  onClick={() => setAccentColor(swatch.hex)}
                  aria-label={`Select ${swatch.name} accent color`}
                  aria-pressed={selected}
                  className={cn(
                    'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-all',
                    selected
                      ? 'border-white/40 bg-white/[0.14] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]'
                      : 'border-white/[0.1] bg-white/[0.04] text-slate-300 hover:bg-white/[0.08]',
                  )}
                >
                  <span
                    className="h-3 w-3 rounded-full"
                    style={{
                      backgroundColor: swatch.hex,
                      boxShadow: selected ? `0 0 8px ${swatch.hex}` : undefined,
                    }}
                  />
                  {swatch.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* Saved Participant Groups (multi-select frosted chips) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
              <Users className="h-3.5 w-3.5 text-sky-400" />
              Import Saved Rosters
            </Label>
            <span className="rounded-full border border-sky-400/25 bg-sky-400/10 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300">
              {deduplicatedMemberIds.length} total member
              {1 === deduplicatedMemberIds.length ? '' : 's'}
            </span>
          </div>

          {0 < (rostersQuery.data?.length ?? 0) ? (
            <div className="flex flex-wrap gap-2">
              {(rostersQuery.data ?? []).map((roster) => {
                const active = selectedRosterIds.includes(roster.id);
                return (
                  <button
                    key={roster.id}
                    type="button"
                    onClick={() => toggleRoster(roster.id)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors',
                      active
                        ? 'border-sky-400/45 bg-sky-400/20 text-sky-100'
                        : 'border-white/[0.1] bg-white/[0.04] text-slate-300 hover:bg-white/[0.08]',
                    )}
                  >
                    {active ? <Check className="h-3 w-3 text-sky-300" /> : null}
                    <span>{roster.name}</span>
                    <span className="text-[10px] text-slate-400">({roster.members.length})</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              No saved rosters yet. You can create reusable hostel rosters in the Rosters tab.
            </p>
          )}
        </div>

        {/* Optional Individual Members */}
        {0 < allUserOptions.length - 1 ? (
          <div className="space-y-2">
            <Label
              htmlFor="create-group-member-search"
              className="text-xs font-medium text-slate-300"
            >
              Add Individual Members (Optional)
            </Label>
            <Input
              id="create-group-member-search"
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
              placeholder="Search friends or users..."
              rightIcon={<Search className="h-4 w-4 text-slate-400" />}
            />
            {0 < contactOptions.length ? (
              <div className="max-h-32 space-y-1.5 overflow-y-auto pr-1">
                {contactOptions.slice(0, 20).map((option) => {
                  const selected =
                    selectedMemberIds.includes(option.id) || rosterMemberIds.includes(option.id);
                  const fromRoster =
                    rosterMemberIds.includes(option.id) && !selectedMemberIds.includes(option.id);

                  return (
                    <button
                      key={option.id}
                      type="button"
                      disabled={fromRoster}
                      onClick={() => toggleMember(option.id)}
                      className={cn(
                        'liquid-row flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-left text-xs',
                        selected ? 'border-sky-400/40 bg-sky-400/15' : '',
                      )}
                    >
                      <span className="truncate font-medium text-slate-200">{option.name}</span>
                      <span className="shrink-0 text-[11px] text-sky-300">
                        {fromRoster ? 'In roster' : selected ? 'Selected' : 'Add'}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Treasurer & Optional Pay-To Person */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
              <ShieldCheck className="h-3.5 w-3.5 text-sky-400" />
              Treasurer
            </Label>
            <Select
              value={null !== effectiveTreasurerId ? String(effectiveTreasurerId) : undefined}
              onValueChange={(value) => setTreasurerId(Number(value))}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Select treasurer" />
              </SelectTrigger>
              <SelectContent>
                {allUserOptions.map((option) => (
                  <SelectItem key={option.id} value={String(option.id)}>
                    {option.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
              <Wallet className="h-3.5 w-3.5 text-amber-400" />
              Pay-To Person (Optional)
            </Label>
            <Select
              value={null !== payToUserId ? String(payToUserId) : PAY_TO_LATER_VALUE}
              onValueChange={(value) =>
                setPayToUserId(PAY_TO_LATER_VALUE === value ? null : Number(value))
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Choose later" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={PAY_TO_LATER_VALUE}>Choose later in Group Settings</SelectItem>
                {allUserOptions.map((option) => (
                  <SelectItem key={option.id} value={String(option.id)}>
                    {option.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[11px] leading-snug text-slate-400">
              You can also select the Pay-To recipient in Group Settings after all bills are added.
            </p>
          </div>
        </div>
      </div>
    </AppDrawer>
  );
};
