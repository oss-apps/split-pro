/** @jest-environment jsdom */

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import { useGroupSortStore } from '~/store/groupSortStore';
import { renderWithProviders } from '~/tests/helpers/render';

import { GroupSortMenu } from './GroupSortMenu';

describe('GroupSortMenu', () => {
  it('shows every sort option with the balance currency and last activity selected', async () => {
    const user = userEvent.setup();
    renderWithProviders(<GroupSortMenu currency="EUR" />);

    await user.click(screen.getByRole('button', { name: 'Sort groups' }));

    expect(screen.getAllByRole('radio').map((radio) => radio.getAttribute('value'))).toEqual([
      'last_activity',
      'name',
      'created',
      'balance',
    ]);
    expect(screen.getByRole('radio', { name: 'Last activity' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Name' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Date created' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Balance (EUR)' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Reverse order' })).not.toBeChecked();
  });

  it('names the menu and its options after the heading', async () => {
    const user = userEvent.setup();
    renderWithProviders(<GroupSortMenu currency="EUR" />);

    await user.click(screen.getByRole('button', { name: 'Sort groups' }));

    expect(screen.getByRole('dialog', { name: 'Sort groups' })).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Sort groups' })).toBeInTheDocument();
  });

  it('stores the chosen key and direction', async () => {
    const user = userEvent.setup();
    renderWithProviders(<GroupSortMenu currency="USD" />);

    await user.click(screen.getByRole('button', { name: 'Sort groups' }));
    await user.click(screen.getByRole('radio', { name: 'Balance (USD)' }));
    await user.click(screen.getByRole('switch', { name: 'Reverse order' }));

    expect(useGroupSortStore.getState()).toMatchObject({ key: 'balance', reversed: true });
  });
});
