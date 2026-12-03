/** @jest-environment jsdom */

import { SplitType } from '@prisma/client';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import { SplitExpenseForm } from '~/components/AddExpense/SplitTypeSection';
import { useAddExpenseStore } from '~/store/addStore';
import { renderWithProviders } from '~/tests/helpers/render';
import { createTestUser } from '~/tests/helpers/user';

const participants = [
  createTestUser({ id: 1, name: 'Alice' }),
  createTestUser({ id: 2, name: 'Bob' }),
  createTestUser({ id: 3, name: 'Charlie' }),
];

const prepareSplit = (amount: bigint, shares: bigint[]) => {
  const { actions } = useAddExpenseStore.getState();
  actions.setParticipants(participants);
  actions.setAmount(amount);
  actions.setSplitType(SplitType.EXACT);
  shares.forEach((share, index) => {
    actions.setSplitShare(SplitType.EXACT, participants[index]!.id, share);
  });
  return actions;
};

const exactShares = () => {
  const state = useAddExpenseStore.getState();
  return state.participants.map((p) => state.splitShares[p.id]?.EXACT ?? 0n);
};

describe('splitRemainingAmount', () => {
  it.each([
    [3600n, [1000n, 1200n, 800n], [1200n, 1400n, 1000n]],
    [3001n, [1000n, 1000n, 1000n], [1001n, 1000n, 1000n]],
    [3002n, [1000n, 1000n, 1000n], [1001n, 1001n, 1000n]],
    [100n, [], [34n, 33n, 33n]],
    [600n, [300n], [400n, 100n, 100n]],
    [9007199254740993003n, [9007199254740993000n], [9007199254740993001n, 1n, 1n]],
  ])('distributes %s exactly without losing existing shares', (amount, shares, expected) => {
    const actions = prepareSplit(amount, shares);
    actions.splitRemainingAmount();
    expect(exactShares()).toEqual(expected);
    expect(exactShares().reduce((sum, share) => sum + share, 0n)).toBe(amount);
    expect(useAddExpenseStore.getState().canSplitScreenClosed).toBe(true);
    actions.splitRemainingAmount();
    expect(exactShares()).toEqual(expected);
  });

  it.each([3000n, 2999n])('does not change zero or negative remainders', (amount) => {
    const actions = prepareSplit(amount, [1000n, 1000n, 1000n]);
    actions.splitRemainingAmount();
    expect(exactShares()).toEqual([1000n, 1000n, 1000n]);
  });

  it('does nothing without participants or outside exact mode', () => {
    const actions = prepareSplit(100n, []);
    actions.setSplitType(SplitType.EQUAL);
    actions.splitRemainingAmount();
    expect(exactShares()).toEqual([0n, 0n, 0n]);
    actions.setParticipants([]);
    actions.setSplitType(SplitType.EXACT);
    expect(() => actions.splitRemainingAmount()).not.toThrow();
  });

  it('supports refunds and preserves other split modes', () => {
    const actions = prepareSplit(-3600n, [1000n, 1200n, 800n]);
    actions.setSplitShare(SplitType.PERCENTAGE, 1, 5000n);
    actions.splitRemainingAmount();
    expect(exactShares()).toEqual([1200n, 1400n, 1000n]);
    expect(useAddExpenseStore.getState().isNegative).toBe(true);
    expect(useAddExpenseStore.getState().splitShares[1]?.PERCENTAGE).toBe(5000n);
  });

  it('updates the visible currency inputs and enables saving', async () => {
    const user = userEvent.setup();
    const actions = prepareSplit(3601n, [1000n, 1200n, 800n]);
    actions.setSplitScreenOpen(true);
    renderWithProviders(
      <SplitExpenseForm>
        <button>Split</button>
      </SplitExpenseForm>,
    );

    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Split remaining equally' }));
    expect(screen.getByDisplayValue('$12.01')).toBeVisible();
    expect(screen.getByDisplayValue('$14')).toBeVisible();
    expect(screen.getByDisplayValue('$10')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Split remaining equally' })).toBeDisabled();
  });
});
