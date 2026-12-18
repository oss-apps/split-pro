/** @jest-environment jsdom */

import { useGroupSortStore } from '~/store/groupSortStore';

beforeEach(() => {
  localStorage.clear();
  useGroupSortStore.setState(useGroupSortStore.getInitialState(), true);
});

describe('useGroupSortStore', () => {
  it('should default to last activity, not reversed', () => {
    expect(useGroupSortStore.getState()).toMatchObject({ key: 'last_activity', reversed: false });
  });

  it('should persist the choice in localStorage', () => {
    useGroupSortStore.getState().setKey('name');
    useGroupSortStore.getState().setReversed(true);

    expect(JSON.parse(localStorage.getItem('group-sort') ?? '{}')).toEqual({
      state: { key: 'name', reversed: true },
      version: 0,
    });
  });

  it('should fall back to last activity for an unknown key', () => {
    useGroupSortStore.getState().setKey('amount');
    expect(useGroupSortStore.getState().key).toBe('last_activity');
  });

  it('should ignore an unknown key in stored data', async () => {
    localStorage.setItem(
      'group-sort',
      JSON.stringify({ state: { key: 'amount', reversed: 'yes' }, version: 0 }),
    );
    await useGroupSortStore.persist.rehydrate();
    expect(useGroupSortStore.getState()).toMatchObject({ key: 'last_activity', reversed: false });
  });

  it('should restore a valid stored choice', async () => {
    localStorage.setItem(
      'group-sort',
      JSON.stringify({ state: { key: 'balance', reversed: true }, version: 0 }),
    );
    await useGroupSortStore.persist.rehydrate();
    expect(useGroupSortStore.getState()).toMatchObject({ key: 'balance', reversed: true });
  });
});
