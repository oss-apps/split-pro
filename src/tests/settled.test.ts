/** @jest-environment jsdom */

import { useSettledVisibilityStore } from '~/store/settledVisibilityStore';
import { hasOutstandingBalance, partitionBySettled } from '~/utils/settled';

describe('hasOutstandingBalance', () => {
  it('is false for no balances', () => {
    expect(hasOutstandingBalance([])).toBe(false);
  });

  it('is false when every currency is zero', () => {
    expect(hasOutstandingBalance([{ amount: 0n }, { amount: 0n }])).toBe(false);
  });

  it('is true when any currency is non-zero, positive or negative', () => {
    expect(hasOutstandingBalance([{ amount: 0n }, { amount: -1n }])).toBe(true);
    expect(hasOutstandingBalance([{ amount: 250n }])).toBe(true);
  });
});

describe('partitionBySettled', () => {
  const entries = [
    { id: 1, balances: [{ amount: 500n }] },
    { id: 2, balances: [] },
    { id: 3, balances: [{ amount: 0n }] },
    { id: 4, balances: [{ amount: 0n }, { amount: -20n }] },
  ];

  it('splits entries by open balance and keeps their order', () => {
    const { outstanding, settled } = partitionBySettled(entries, (e) => e.balances);

    expect(outstanding.map((e) => e.id)).toEqual([1, 4]);
    expect(settled.map((e) => e.id)).toEqual([2, 3]);
  });

  it('returns empty lists for no entries', () => {
    expect(partitionBySettled([], () => [])).toEqual({ outstanding: [], settled: [] });
  });
});

describe('useSettledVisibilityStore', () => {
  beforeEach(() => {
    localStorage.clear();
    useSettledVisibilityStore.setState({ hideSettled: false });
  });

  it('shows settled entries by default', () => {
    expect(useSettledVisibilityStore.getState().hideSettled).toBe(false);
  });

  it('toggles and persists the choice in localStorage', () => {
    useSettledVisibilityStore.getState().toggleHideSettled();

    expect(useSettledVisibilityStore.getState().hideSettled).toBe(true);
    expect(JSON.parse(localStorage.getItem('settled-visibility') ?? '{}')).toMatchObject({
      state: { hideSettled: true },
    });

    useSettledVisibilityStore.getState().toggleHideSettled();
    expect(useSettledVisibilityStore.getState().hideSettled).toBe(false);
  });
});
