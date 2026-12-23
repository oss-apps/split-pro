/**
 * @jest-environment jsdom
 */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import { HideSettledToggle, SettledAccordion } from '~/components/Expense/SettledEntries';
import { useSettledVisibilityStore } from '~/store/settledVisibilityStore';
import { renderWithProviders } from '~/tests/helpers/render';

beforeEach(() => {
  localStorage.clear();
  useSettledVisibilityStore.setState({ hideSettled: false });
});

describe('HideSettledToggle', () => {
  it('switches between hiding and showing settled entries', async () => {
    const user = userEvent.setup();
    renderWithProviders(<HideSettledToggle />);

    const hide = screen.getByRole('button', { name: 'Hide settled' });
    expect(hide).toHaveAttribute('aria-pressed', 'false');

    await user.click(hide);

    expect(useSettledVisibilityStore.getState().hideSettled).toBe(true);
    expect(screen.getByRole('button', { name: 'Show settled' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});

describe('SettledAccordion', () => {
  it('renders nothing without settled entries', () => {
    renderWithProviders(
      <SettledAccordion count={0}>
        <div>Trip</div>
      </SettledAccordion>,
    );

    expect(screen.queryByRole('button', { name: /Settled up/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Trip')).not.toBeInTheDocument();
  });

  it('keeps settled entries collapsed behind a counted section', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <SettledAccordion count={2}>
        <div>Trip</div>
        <div>Flat</div>
      </SettledAccordion>,
    );

    const trigger = screen.getByRole('button', { name: 'Settled up (2)' });
    expect(screen.queryByText('Trip')).not.toBeInTheDocument();

    await user.click(trigger);

    expect(screen.getByText('Trip')).toBeInTheDocument();
    expect(screen.getByText('Flat')).toBeInTheDocument();
  });
});
