/** @jest-environment jsdom */

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { User } from 'next-auth';
import React from 'react';

import GroupsPage from '~/pages/groups';
import { useGroupSortStore } from '~/store/groupSortStore';
import { renderWithProviders } from '~/tests/helpers/render';
import { createMockRouter } from '~/tests/helpers/router';

const user: User = {
  id: 1,
  name: 'Alex',
  email: 'alex@example.test',
  image: '',
  currency: 'USD',
  defaultCurrency: 'EUR',
  preferredLanguage: 'en',
  hiddenFriendIds: [],
};

const group = (
  id: number,
  name: string,
  createdAt: string,
  lastExpenseAt: string | null,
  balances: Record<string, bigint> = {},
) => ({
  id,
  name,
  image: null,
  defaultCurrency: null,
  createdAt: new Date(createdAt),
  expenses: lastExpenseAt ? [{ createdAt: new Date(lastExpenseAt) }] : [],
  balances,
});

// Server order: latest expense first.
const activeGroups = [
  group(1, 'Climbing', '2024-07-01', '2026-11-02', { EUR: -500n }),
  group(2, 'Apartment', '2026-01-05', '2026-10-01', { USD: 900n }),
  group(3, 'Bike club', '2025-09-10', '2026-09-15', { EUR: 2000n }),
];
const archivedGroups = [
  group(4, 'Zermatt 2023', '2023-01-01', '2023-02-01'),
  group(5, 'Alps 2022', '2022-01-01', '2022-02-01'),
];

jest.mock('~/utils/api', () => ({
  api: {
    group: {
      getAllGroupsWithBalances: {
        useQuery: (input?: { getArchived: boolean }) => ({
          data: input?.getArchived ? archivedGroups : activeGroups,
          isPending: false,
        }),
      },
      create: { useMutation: () => ({ mutateAsync: jest.fn() }) },
    },
    useUtils: () => ({ group: { getAllGroupsWithBalances: { refetch: jest.fn() } } }),
  },
}));
jest.mock('~/components/Layout/MainLayout', () => ({
  __esModule: true,
  default: ({ actions, children }: { actions: React.ReactNode; children: React.ReactNode }) => (
    <>
      {actions}
      {children}
    </>
  ),
}));
jest.mock('~/components/ui/avatar', () => ({ EntityAvatar: () => null }));
// Its inline store selector loops without the React Compiler, which Jest does not run.
jest.mock('~/components/Expense/ConvertibleBalance', () => ({ ConvertibleBalance: () => null }));
jest.mock('~/utils/i18n/server', () => ({ withI18nStaticProps: () => () => ({ props: {} }) }));

const renderPage = (pageUser: User = user) =>
  renderWithProviders(<GroupsPage user={pageUser} />, {
    router: createMockRouter({ pathname: '/groups' }),
  });

const groupLinks = (container: HTMLElement) =>
  within(container)
    .getAllByRole('link')
    .map((link) => link.getAttribute('href'));

describe('groups page sorting', () => {
  beforeEach(() => {
    useGroupSortStore.setState(useGroupSortStore.getInitialState(), true);
  });

  it('keeps the server order by default', () => {
    const { container } = renderPage();
    expect(groupLinks(container)).toEqual(['/groups/1', '/groups/2', '/groups/3']);
  });

  it('sorts active and archived groups by name', async () => {
    useGroupSortStore.setState({ key: 'name' });
    const { container } = renderPage();
    await userEvent.setup().click(screen.getByRole('button', { name: /Archived/ }));
    expect(groupLinks(container)).toEqual([
      '/groups/2',
      '/groups/3',
      '/groups/1',
      '/groups/5',
      '/groups/4',
    ]);
  });

  it('sorts by balance in the default currency from the account settings', () => {
    useGroupSortStore.setState({ key: 'balance', reversed: true });
    const { container } = renderPage();
    // EUR, most owed first: 1 (-5.00), 3 (+20.00); 2 has USD only and stays last.
    expect(groupLinks(container)).toEqual(['/groups/1', '/groups/3', '/groups/2']);
    expect(screen.getByRole('button', { name: 'Sort groups' })).toBeInTheDocument();
  });

  it('falls back to the last used currency without a default currency', () => {
    useGroupSortStore.setState({ key: 'balance' });
    const { container } = renderPage({ ...user, defaultCurrency: null });
    // USD: 2 (+9.00); 1 and 3 have EUR only and keep their order at the end.
    expect(groupLinks(container)).toEqual(['/groups/2', '/groups/1', '/groups/3']);
  });
});
