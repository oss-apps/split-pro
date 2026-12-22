/** @jest-environment jsdom */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

import { CurrencyInput } from '~/components/ui/currency-input';

jest.mock('~/hooks/useTranslationWithUtils', () => {
  const { getCurrencyHelpers } = jest.requireActual('~/utils/numbers');

  return {
    useTranslationWithUtils: () => ({
      t: (key: string) => key,
      getCurrencyHelpersCached: (currency: string) => getCurrencyHelpers({ currency }),
    }),
  };
});

const renderCurrencyInput = (props: Partial<React.ComponentProps<typeof CurrencyInput>> = {}) => {
  const onValueChange = jest.fn();
  render(
    <CurrencyInput
      currency="USD"
      strValue=""
      onValueChange={onValueChange}
      placeholder="amount"
      {...props}
    />,
  );
  return { input: screen.getByPlaceholderText('amount'), onValueChange };
};

describe('CurrencyInput', () => {
  it('keeps the numeric keyboard while still evaluating expressions', () => {
    const { input, onValueChange } = renderCurrencyInput({ allowExpressions: true });

    expect(input).toHaveAttribute('inputmode', 'decimal');

    fireEvent.change(input, { target: { value: '12+3' } });

    expect(onValueChange).toHaveBeenCalledWith({ strValue: '12+3', bigIntValue: 1500n });
  });
});
