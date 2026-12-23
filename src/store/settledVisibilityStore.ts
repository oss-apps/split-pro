import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

interface SettledVisibilityState {
  hideSettled: boolean;
  toggleHideSettled: () => void;
}

/** Whether settled friends and groups are moved out of the main lists. Kept per device. */
export const useSettledVisibilityStore = create<SettledVisibilityState>()(
  persist(
    (set) => ({
      hideSettled: false,
      toggleHideSettled: () => set((state) => ({ hideSettled: !state.hideSettled })),
    }),
    {
      name: 'settled-visibility',
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
