import { Mail, Plus, Search, Trash2, UserMinus, UserPlus, Users, X } from 'lucide-react';
import React, { useState } from 'react';
import { toast } from 'sonner';

import { EntityAvatar } from '~/components/ui/avatar';
import { Button } from '~/components/ui/button';
import { AppDrawer } from '~/components/ui/drawer';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { cn } from '~/lib/utils';
import { type RouterOutputs, api } from '~/utils/api';

const MAX_ROSTER_MEMBERS = 50;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type RosterItem = RouterOutputs['participantGroup']['list'][number];

interface RosterDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roster: RosterItem | null;
  currentUserId: number;
}

interface CandidateUser {
  id: number;
  name: string | null;
  email?: string | null;
  image: string | null;
}

const capacityBarColor = (count: number) => {
  if (MAX_ROSTER_MEMBERS <= count) {
    return 'bg-rose-400';
  }
  if (40 <= count) {
    return 'bg-amber-400';
  }
  return 'bg-sky-400';
};

export const RosterDrawer: React.FC<RosterDrawerProps> = ({
  open,
  onOpenChange,
  roster,
  currentUserId,
}) => {
  const utils = api.useUtils();
  const isCreateMode = null === roster;
  const isCreator = isCreateMode || roster.createdById === currentUserId;

  const friendsQuery = api.user.getFriends.useQuery(undefined, { enabled: open && isCreator });
  const discoverableQuery = api.user.getDiscoverableUsers.useQuery(undefined, {
    enabled: open && isCreator,
  });

  const createMutation = api.participantGroup.create.useMutation();
  const updateMutation = api.participantGroup.update.useMutation();
  const deleteMutation = api.participantGroup.delete.useMutation();
  const addMembersMutation = api.participantGroup.addMembers.useMutation();
  const removeMemberMutation = api.participantGroup.removeMember.useMutation();

  const [name, setName] = useState(roster?.name ?? '');
  const [searchTerm, setSearchTerm] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [selectedUserIds, setSelectedUserIds] = useState<number[]>([]);
  const [queuedEmails, setQueuedEmails] = useState<string[]>([]);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const existingMemberIds = new Set((roster?.members ?? []).map((m) => m.userId));
  const currentCount = isCreateMode
    ? selectedUserIds.length + queuedEmails.length
    : existingMemberIds.size + selectedUserIds.length + queuedEmails.length;
  const remainingSlots = Math.max(0, MAX_ROSTER_MEMBERS - currentCount);

  const candidateUsersMap = new Map<number, CandidateUser>();
  (friendsQuery.data ?? []).forEach((friend) => {
    candidateUsersMap.set(friend.id, {
      id: friend.id,
      name: friend.name,
      email: friend.email,
      image: friend.image,
    });
  });
  (discoverableQuery.data ?? []).forEach((user) => {
    if (!candidateUsersMap.has(user.id)) {
      candidateUsersMap.set(user.id, {
        id: user.id,
        name: user.name,
        email: null,
        image: user.image,
      });
    }
  });

  const normalizedSearch = searchTerm.trim().toLowerCase();
  const availableCandidates = [...candidateUsersMap.values()].filter((candidate) => {
    if (existingMemberIds.has(candidate.id)) {
      return false;
    }
    if ('' === normalizedSearch) {
      return true;
    }
    const nameMatch = (candidate.name ?? '').toLowerCase().includes(normalizedSearch);
    const emailMatch = (candidate.email ?? '').toLowerCase().includes(normalizedSearch);
    return nameMatch || emailMatch;
  });

  const toggleCandidate = (userId: number) => {
    if (selectedUserIds.includes(userId)) {
      setSelectedUserIds((prev) => prev.filter((id) => id !== userId));
      return;
    }
    if (0 >= remainingSlots) {
      toast.error(`A roster can have at most ${MAX_ROSTER_MEMBERS} members`);
      return;
    }
    setSelectedUserIds((prev) => [...prev, userId]);
  };

  const handleQueueEmail = () => {
    const rawEntries = emailInput
      .split(/[\s,;]+/)
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => '' !== entry);

    if (0 === rawEntries.length) {
      return;
    }

    const invalidEmail = rawEntries.find((entry) => !EMAIL_RE.test(entry));
    if (invalidEmail) {
      toast.error(`Invalid email address: ${invalidEmail}`);
      return;
    }

    const existingEmails = new Set([
      ...queuedEmails,
      ...(roster?.members ?? [])
        .map((m) => m.user.email?.toLowerCase())
        .filter((email): email is string => Boolean(email)),
    ]);

    const newEmails = [...new Set(rawEntries)].filter((email) => !existingEmails.has(email));
    if (0 === newEmails.length) {
      toast.info('Email is already added');
      setEmailInput('');
      return;
    }

    if (newEmails.length > remainingSlots) {
      toast.error(
        `Only ${remainingSlots} slot${1 === remainingSlots ? '' : 's'} remaining (max ${MAX_ROSTER_MEMBERS})`,
      );
      return;
    }

    setQueuedEmails((prev) => [...prev, ...newEmails]);
    setEmailInput('');
  };

  const handleCreate = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      toast.error('Please enter a roster name');
      return;
    }

    if (selectedUserIds.length + queuedEmails.length > MAX_ROSTER_MEMBERS) {
      toast.error(`A roster can have at most ${MAX_ROSTER_MEMBERS} members`);
      return;
    }

    try {
      const created = await createMutation.mutateAsync({
        name: trimmedName,
        memberIds: selectedUserIds,
      });

      if (0 < queuedEmails.length) {
        await addMembersMutation.mutateAsync({
          participantGroupId: created.id,
          emails: queuedEmails,
        });
      }

      toast.success('Roster created');
      await utils.participantGroup.list.invalidate();
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to create roster');
    }
  };

  const handleRename = async () => {
    if (!roster) {
      return;
    }
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName === roster.name) {
      return;
    }

    try {
      await updateMutation.mutateAsync({ id: roster.id, name: trimmedName });
      toast.success('Roster renamed');
      await utils.participantGroup.list.invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to rename roster');
    }
  };

  const handleAddQueuedMembers = async () => {
    if (!roster || (0 === selectedUserIds.length && 0 === queuedEmails.length)) {
      return;
    }

    try {
      await addMembersMutation.mutateAsync({
        participantGroupId: roster.id,
        userIds: 0 < selectedUserIds.length ? selectedUserIds : undefined,
        emails: 0 < queuedEmails.length ? queuedEmails : undefined,
      });
      toast.success('Members added to roster');
      setSelectedUserIds([]);
      setQueuedEmails([]);
      await utils.participantGroup.list.invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to add members');
    }
  };

  const handleRemoveMember = async (userId: number) => {
    if (!roster) {
      return;
    }
    try {
      await removeMemberMutation.mutateAsync({
        participantGroupId: roster.id,
        userId,
      });
      toast.success('Member removed');
      await utils.participantGroup.list.invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to remove member');
    }
  };

  const handleDeleteRoster = async () => {
    if (!roster) {
      return;
    }
    try {
      await deleteMutation.mutateAsync({ id: roster.id });
      toast.success('Roster deleted');
      await utils.participantGroup.list.invalidate();
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to delete roster');
    }
  };

  const progressPercent = Math.min(100, Math.round((currentCount / MAX_ROSTER_MEMBERS) * 100));
  const isBusy =
    createMutation.isPending ||
    updateMutation.isPending ||
    deleteMutation.isPending ||
    addMembersMutation.isPending ||
    removeMemberMutation.isPending;

  return (
    <AppDrawer
      open={open}
      onOpenChange={onOpenChange}
      trigger={<span className="hidden" />}
      title={isCreateMode ? 'New Saved Roster' : roster.name}
      dialogClassName="sm:max-w-xl"
    >
      <div className="space-y-5 pb-4">
        {/* Capacity progress */}
        <div className="liquid-row rounded-2xl p-3.5">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-medium text-slate-300">
              <Users className="h-3.5 w-3.5 text-sky-400" />
              Roster Capacity
            </span>
            <span
              className={cn(
                'font-semibold',
                MAX_ROSTER_MEMBERS <= currentCount ? 'text-rose-400' : 'text-slate-100',
              )}
            >
              {currentCount} / {MAX_ROSTER_MEMBERS}
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
            <div
              className={cn(
                'h-full rounded-full transition-all duration-300',
                capacityBarColor(currentCount),
              )}
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <div className="mt-1.5 text-[11px] text-slate-400">
            {0 === remainingSlots
              ? 'Roster is at the 50-member maximum.'
              : `${remainingSlots} slot${1 === remainingSlots ? '' : 's'} remaining.`}
          </div>
        </div>

        {/* Name field (create or creator rename) */}
        {isCreator ? (
          <div className="space-y-1.5">
            <Label htmlFor="roster-name" className="text-xs font-medium text-slate-300">
              Roster Name
            </Label>
            <div className="flex items-center gap-2">
              <Input
                id="roster-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Block A — 2nd Floor"
                maxLength={100}
              />
              {!isCreateMode ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!name.trim() || name.trim() === roster.name || updateMutation.isPending}
                  loading={updateMutation.isPending}
                  onClick={handleRename}
                >
                  Rename
                </Button>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="text-xs text-slate-400">
            Created by{' '}
            <span className="font-medium text-slate-200">
              {roster.createdBy.name ?? roster.createdBy.email ?? 'Another member'}
            </span>
            . Only the creator can edit or delete this roster, but any treasurer can import it.
          </div>
        )}

        {/* Add members section (creator or create mode) */}
        {isCreator ? (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="roster-email" className="text-xs font-medium text-slate-300">
                Add by Email
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id="roster-email"
                  type="text"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  onKeyDown={(e) => {
                    if ('Enter' === e.key) {
                      e.preventDefault();
                      handleQueueEmail();
                    }
                  }}
                  placeholder="resident@hostel.edu (comma-separated for batch)"
                  disabled={0 === remainingSlots}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!emailInput.trim() || 0 === remainingSlots}
                  onClick={handleQueueEmail}
                  className="shrink-0 gap-1"
                >
                  <Mail className="h-3.5 w-3.5" />
                  Add
                </Button>
              </div>
            </div>

            {/* Queued selections */}
            {0 < selectedUserIds.length || 0 < queuedEmails.length ? (
              <div className="flex flex-wrap gap-1.5">
                {selectedUserIds.map((userId) => {
                  const candidate = candidateUsersMap.get(userId);
                  return (
                    <span
                      key={userId}
                      className="inline-flex items-center gap-1 rounded-full border border-sky-400/30 bg-sky-400/15 px-2.5 py-1 text-xs font-medium text-sky-200"
                    >
                      {candidate?.name ?? candidate?.email ?? `User #${userId}`}
                      <button
                        type="button"
                        onClick={() => toggleCandidate(userId)}
                        className="rounded-full p-0.5 hover:bg-white/10"
                        aria-label="Remove selection"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  );
                })}
                {queuedEmails.map((email) => (
                  <span
                    key={email}
                    className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-400/15 px-2.5 py-1 text-xs font-medium text-emerald-200"
                  >
                    {email}
                    <button
                      type="button"
                      onClick={() =>
                        setQueuedEmails((prev) => prev.filter((item) => item !== email))
                      }
                      className="rounded-full p-0.5 hover:bg-white/10"
                      aria-label={`Remove ${email}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}

            {/* Search existing users */}
            <div className="space-y-1.5">
              <Label htmlFor="roster-search" className="text-xs font-medium text-slate-300">
                Add Existing Members
              </Label>
              <Input
                id="roster-search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search friends or users..."
                rightIcon={<Search className="h-4 w-4 text-slate-400" />}
              />
              {0 < availableCandidates.length ? (
                <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                  {availableCandidates.slice(0, 30).map((candidate) => {
                    const isSelected = selectedUserIds.includes(candidate.id);
                    return (
                      <button
                        key={candidate.id}
                        type="button"
                        onClick={() => toggleCandidate(candidate.id)}
                        className={cn(
                          'liquid-row flex w-full items-center justify-between rounded-xl px-3 py-2 text-left',
                          isSelected ? 'border-sky-400/50 bg-sky-400/15' : '',
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <EntityAvatar entity={candidate} size={28} />
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium text-slate-100">
                              {candidate.name ?? candidate.email ?? `User #${candidate.id}`}
                            </div>
                            {candidate.email ? (
                              <div className="truncate text-xs text-slate-400">
                                {candidate.email}
                              </div>
                            ) : null}
                          </div>
                        </div>
                        <span className="shrink-0 text-xs font-medium text-sky-300">
                          {isSelected ? 'Selected' : <Plus className="h-4 w-4" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  {normalizedSearch
                    ? 'No matching users found — you can add them by email above.'
                    : 'Add hostel mates by email above or search existing contacts.'}
                </p>
              )}
            </div>

            {!isCreateMode && (0 < selectedUserIds.length || 0 < queuedEmails.length) ? (
              <Button
                type="button"
                className="w-full gap-2"
                onClick={handleAddQueuedMembers}
                disabled={addMembersMutation.isPending}
                loading={addMembersMutation.isPending}
              >
                <UserPlus className="h-4 w-4" />
                Add {selectedUserIds.length + queuedEmails.length} Member
                {1 === selectedUserIds.length + queuedEmails.length ? '' : 's'}
              </Button>
            ) : null}
          </div>
        ) : null}

        {/* Current members list (manage/view mode) */}
        {!isCreateMode ? (
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-300">
              Members ({roster.members.length})
            </div>
            {0 === roster.members.length ? (
              <div className="liquid-row rounded-xl px-3 py-4 text-center text-xs text-slate-400">
                No members in this roster yet.
              </div>
            ) : (
              <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                {roster.members.map(({ user }) => (
                  <div
                    key={user.id}
                    className="liquid-row flex items-center justify-between gap-3 rounded-xl px-3 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <EntityAvatar entity={user} size={30} />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-slate-100">
                          {user.name ?? user.email ?? `User #${user.id}`}
                        </div>
                        {user.email ? (
                          <div className="truncate text-xs text-slate-400">{user.email}</div>
                        ) : null}
                      </div>
                    </div>
                    {isCreator ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 shrink-0 text-slate-400 hover:text-rose-400"
                        disabled={removeMemberMutation.isPending}
                        onClick={() => handleRemoveMember(user.id)}
                        aria-label={`Remove ${user.name ?? user.email ?? 'member'}`}
                      >
                        <UserMinus className="h-4 w-4" />
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {/* Footer actions */}
        {isCreateMode ? (
          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleCreate}
              disabled={!name.trim() || isBusy}
              loading={createMutation.isPending || addMembersMutation.isPending}
            >
              Create Roster
            </Button>
          </div>
        ) : isCreator ? (
          <div className="border-t border-white/[0.08] pt-3">
            {confirmingDelete ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-rose-300">Delete this saved roster?</span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setConfirmingDelete(false)}
                  >
                    Keep
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={handleDeleteRoster}
                    loading={deleteMutation.isPending}
                  >
                    Confirm Delete
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="gap-1.5 text-rose-400 hover:text-rose-300"
                onClick={() => setConfirmingDelete(true)}
              >
                <Trash2 className="h-4 w-4" />
                Delete Roster
              </Button>
            )}
          </div>
        ) : null}
      </div>
    </AppDrawer>
  );
};
