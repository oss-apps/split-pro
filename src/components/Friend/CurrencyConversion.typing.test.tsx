/** @jest-environment jsdom */

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import { getCurrencyHelpers } from '~/utils/numbers';

const mockHelpers = new Map<string, ReturnType<typeof getCurrencyHelpers>>();

jest.mock('~/hooks/useTranslationWithUtils', () => ({
  useTranslationWithUtils: () => ({
    t: (key: string) => key,
    getCurrencyHelpersCached: (currency: string) => {
      const helpers = mockHelpers.get(currency) ?? getCurrencyHelpers({ currency });
      mockHelpers.set(currency, helpers);
      return helpers;
    },
  }),
}));

jest.mock('~/utils/api', () => {
  const queryResult = { isPending: false, data: { rate: 1 } };
  return { api: { expense: { getCurrencyRate: { useQuery: () => queryResult } } } };
});

jest.mock('~/store/addStore', () => ({
  useAddExpenseStore: (selector: (state: unknown) => unknown) =>
    selector({ currency: 'EUR', actions: { setCurrency: jest.fn() } }),
}));

jest.mock('../ui/drawer', () => ({
  AppDrawer: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
}));

jest.mock('../AddExpense/CurrencyPicker', () => ({ CurrencyPicker: () => null }));
jest.mock('../AddExpense/DateSelector', () => ({ DateSelector: () => null }));

import { CurrencyConversion } from './CurrencyConversion';

describe('CurrencyConversion converted amount field', () => {
  it('does not pad zeros while typing, and shows all decimals otherwise', async () => {
    const user = userEvent.setup();
    render(
      <CurrencyConversion amount={4050n} currency="USD" onSubmit={jest.fn()}>
        <button>Open conversion</button>
      </CurrencyConversion>,
    );
    const source = screen.getByRole('textbox', { name: 'currency_conversion.amount_aria_label' });
    const target = screen.getByRole('textbox', {
      name: 'currency_conversion.converted_amount_aria_label',
    });
    expect(source).toHaveValue('40.50');
    expect(target).toHaveDisplayValue(/^\s*40\.50$/);

    await user.clear(target);
    await user.type(target, '120');
    expect(target).toHaveDisplayValue(/^\s*120$/);

    await user.tab();
    expect(target).toHaveDisplayValue(/^\s*120\.00$/);
    expect(source).toHaveDisplayValue(/^\s*120\.00$/);
  });
});
