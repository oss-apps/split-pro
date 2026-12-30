import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { DEFAULT_GROUP_SORT_KEY, type GroupSortKey, isGroupSortKey } from '~/lib/groupSort';

interface GroupSortState {
  key: GroupSortKey;
  reversed: boolean;
  setKey: (key: string) => void;
  setReversed: (reversed: boolean) => void;
}

export const useGroupSortStore = create<GroupSortState>()(
  persist(
    (set) => ({
      key: DEFAULT_GROUP_SORT_KEY,
      reversed: false,
      setKey: (key) => set({ key: isGroupSortKey(key) ? key : DEFAULT_GROUP_SORT_KEY }),
      setReversed: (reversed) => set({ reversed }),
    }),
    {
      // A sort order is a lasting display choice, so it survives closing the app.
      name: 'group-sort',
      storage: createJSONStorage(() => localStorage),
      partialize: ({ key, reversed }) => ({ key, reversed }),
      merge: (persisted, current) => {
        const { key, reversed } = (persisted ?? {}) as Partial<GroupSortState>;
        return {
          ...current,
          key: isGroupSortKey(key) ? key : current.key,
          reversed: 'boolean' === typeof reversed ? reversed : current.reversed,
        };
      },
    },
  ),
);
