/** @jest-environment jsdom */

import { PendingSettlementStatus } from '@prisma/client';
import { screen } from '@testing-library/react';
import React from 'react';

const mockListMyQueue = jest.fn();

jest.mock('~/utils/api', () => ({
  api: {
    settlement: {
      listMyQueue: {
        useQuery: (...args: unknown[]) => mockListMyQueue(...args),
      },
    },
  },
}));

import { renderWithProviders } from '~/tests/helpers/render';
import { createMockRouter } from '~/tests/helpers/router';

import MainLayout from './MainLayout';

describe('MainLayout', () => {
  beforeEach(() => {
    mockListMyQueue.mockReturnValue({ data: [], isPending: false });
  });

  it('marks the active navigation section for nested routes and exposes hostel tabs', () => {
    renderWithProviders(
      <MainLayout title="Overview">
        <p>Content</p>
      </MainLayout>,
      {
        router: createMockRouter({ pathname: '/groups/[groupId]', asPath: '/groups/7' }),
      },
    );
    expect(screen.getByText('Content')).toBeInTheDocument();
    screen.getAllByRole('link', { name: 'Groups' }).forEach((link) => {
      expect(link).toHaveAttribute('href', '/groups');
      expect(link).toHaveAttribute('aria-current', 'page');
    });
    screen.getAllByRole('link', { name: 'Rosters' }).forEach((link) => {
      expect(link).toHaveAttribute('href', '/rosters');
      expect(link).not.toHaveAttribute('aria-current');
    });
    screen.getAllByRole('link', { name: 'Pending' }).forEach((link) => {
      expect(link).toHaveAttribute('href', '/pending');
    });
  });

  it('displays the live Pending badge only for settlements requiring the current user action', () => {
    // Default test session user id is 1.
    mockListMyQueue.mockReturnValue({
      data: [
        // Needs user 1 action as payee
        {
          id: '1',
          status: PendingSettlementStatus.PENDING_PAYEE,
          payerId: 2,
          payeeId: 1,
          treasurerId: 3,
        },
        // Needs user 1 action as treasurer
        {
          id: '2',
          status: PendingSettlementStatus.PENDING_TREASURER,
          payerId: 2,
          payeeId: 3,
          treasurerId: 1,
        },
        // Waiting on someone else (user 1 is payer)
        {
          id: '3',
          status: PendingSettlementStatus.PENDING_PAYEE,
          payerId: 1,
          payeeId: 2,
          treasurerId: 3,
        },
        // Already confirmed
        {
          id: '4',
          status: PendingSettlementStatus.CONFIRMED,
          payerId: 2,
          payeeId: 1,
          treasurerId: 1,
        },
      ],
      isPending: false,
    });

    renderWithProviders(
      <MainLayout title="Pending">
        <p>Queue</p>
      </MainLayout>,
      {
        router: createMockRouter({ pathname: '/pending', asPath: '/pending' }),
      },
    );

    expect(screen.getByTestId('pending-nav-badge')).toHaveTextContent('2');
    expect(screen.getByTestId('pending-nav-badge-desktop')).toHaveTextContent('2');
  });
});
